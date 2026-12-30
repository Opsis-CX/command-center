import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
//  HIRING DASHBOARD (Brittney 12/23) — the "Dashboard" button on the Hiring page.
//  Read-only numbers built from the same applicants the board shows, plus the
//  stage history (hiring_stage_events) for how far each person got and when.
//  Who sees it = whoever can open the Hiring page. Screened-out numbers only
//  show for people who may see screened-out applicants (hiring.screened).
// ============================================================

// How far along the pipeline each status is (screened-out statuses have no rank).
const RANK = {
  applied: 0, pending_review: 1, approved: 2, assessment_sent: 3, assessment_review: 4,
  assessment_passed: 5, rippling_invited: 5, onboarding: 5, rippling_awaiting_signature: 6,
  cert_assigned: 7, certifying: 8, cert_complete: 9, five9_pending: 9,
  mock_requested: 10, mock_scheduled: 10, mock_passed: 11, hired: 11,
}
const FUNNEL = [
  { rank: 0, label: 'Applied' },
  { rank: 1, label: 'Passed auto-screen' },
  { rank: 2, label: 'Approved' },
  { rank: 4, label: 'Assessment submitted' },
  { rank: 5, label: 'Assessment passed' },
  { rank: 7, label: 'Rippling signed' },
  { rank: 11, label: 'Hired' },
]
const RANGES = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time']]
const STUCK_DAYS = 3
const DAY = 86400000

const card = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: '14px 16px' }
const h3 = { fontSize: 14, fontWeight: 800, margin: '0 0 10px' }
const soft = { fontSize: 12, color: 'var(--ink-soft)' }

function Tile({ label, value, sub, tone }) {
  return (
    <div style={{ ...card, padding: '12px 14px' }}>
      <div style={soft}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, marginTop: 2, color: tone || 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      {sub && <div style={{ ...soft, marginTop: 2 }}>{sub}</div>}
    </div>
  )
}
function Bar({ label, n, max, color = 'var(--accent)', right, onClick }) {
  const pct = max ? Math.max(2, Math.round((n / max) * 100)) : 0
  return (
    <div onClick={onClick} style={{ display: 'grid', gridTemplateColumns: '170px 1fr 70px', alignItems: 'center', gap: 10, fontSize: 13, cursor: onClick ? 'pointer' : 'default', padding: '3px 0' }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      <span style={{ background: 'var(--canvas)', borderRadius: 6, height: 14, overflow: 'hidden' }}>
        {n > 0 && <span style={{ display: 'block', width: pct + '%', height: '100%', background: color, borderRadius: 6 }} />}
      </span>
      <span style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{right ?? n}</span>
    </div>
  )
}
const days = (ms) => { const d = ms / DAY; return d < 1 ? '<1 day' : `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'}` }

export default function HiringStats({ apps, columns, statusToColumn, statusLabel, screenedOut, canScreened, onOpen }) {
  const [range, setRange] = useState('30')
  const [events, setEvents] = useState([])
  const [evErr, setEvErr] = useState('')
  useEffect(() => {
    let alive = true
    ;(async () => {
      // stage history, paged (a few thousand rows at most)
      const all = []
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('hiring_stage_events').select('application_id, to_status, created_at, note')
          .order('created_at').range(from, from + 999)
        if (error) { if (alive) setEvErr(error.message); break }
        all.push(...(data || []))
        if (!data || data.length < 1000) break
      }
      if (alive) setEvents(all)
    })()
    return () => { alive = false }
  }, [])

  const s = useMemo(() => {
    const now = Date.now()
    const since = range === 'all' ? 0 : now - Number(range) * DAY
    const inRange = (iso) => iso && new Date(iso).getTime() >= since
    const isOut = (a) => screenedOut.includes(a.status)

    // per applicant: furthest rank reached, and when they first reached each status
    const evBy = {}
    for (const e of events) (evBy[e.application_id] = evBy[e.application_id] || []).push(e)
    const furthest = (a) => {
      let r = RANK[a.status] ?? 0
      for (const e of evBy[a.id] || []) r = Math.max(r, RANK[e.to_status] ?? 0)
      return r
    }
    const firstAt = (a, pred) => (evBy[a.id] || []).find(e => pred(e.to_status))?.created_at || null
    // when they entered the stage they're in now (latest event into it, else applied date)
    const enteredNow = (a) => {
      const ev = (evBy[a.id] || []).filter(e => e.to_status === a.status && !String(e.note || '').startsWith('Automated reminder sent'))
      return ev.length ? ev[ev.length - 1].created_at : a.created_at
    }

    const applied = apps.filter(a => inRange(a.created_at))
    // events in range, one per applicant per kind
    const reachedInRange = (pred) => {
      const ids = new Set()
      for (const e of events) if (pred(e.to_status) && inRange(e.created_at)) ids.add(e.application_id)
      return ids.size
    }
    const approvedN = reachedInRange(t => t === 'approved')
    const passedN = reachedInRange(t => t === 'assessment_passed')
    const signedN = reachedInRange(t => t === 'cert_assigned')
    const hiredN = reachedInRange(t => t === 'hired' || t === 'mock_passed')
    const onboardedN = apps.filter(a => inRange(a.onboarded_at)).length
    const outN = applied.filter(isOut).length

    // funnel for the people who applied in this window
    const funnel = FUNNEL.map(f => ({ ...f, n: applied.filter(a => furthest(a) >= f.rank).length }))

    // pipeline right now
    const active = apps.filter(a => !isOut(a))
    const byCol = columns.map(c => {
      const list = active.filter(a => statusToColumn[a.status] === c.key)
      return { ...c, n: list.length, hold: list.filter(a => a.on_hold).length }
    })

    // waiting too long: active, not on hold, not hired, sitting > STUCK_DAYS in their stage
    const stuck = active.filter(a => !a.on_hold && (RANK[a.status] ?? 0) < 11)
      .map(a => ({ a, at: enteredNow(a) }))
      .filter(x => now - new Date(x.at).getTime() > STUCK_DAYS * DAY)
      .sort((x, y) => new Date(x.at) - new Date(y.at))

    // applicants per week, last 12 weeks
    const weeks = []
    const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x }
    const thisMon = monday(new Date())
    for (let i = 11; i >= 0; i--) {
      const st = new Date(thisMon); st.setDate(st.getDate() - i * 7)
      const en = new Date(st); en.setDate(en.getDate() + 7)
      const w = apps.filter(a => { const t = new Date(a.created_at); return t >= st && t < en })
      weeks.push({ label: st.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' }), n: w.length, out: w.filter(isOut).length })
    }

    // why screened out (applied in range)
    const outBy = {}
    for (const a of applied.filter(isOut)) outBy[a.status] = (outBy[a.status] || 0) + 1
    const outRows = Object.entries(outBy).sort((x, y) => y[1] - x[1])

    // where applicants are from (applied in range)
    const st = {}
    for (const a of applied) { const k = (a.state || '').trim() || 'Unknown'; st[k] = (st[k] || 0) + 1 }
    const states = Object.entries(st).sort((x, y) => y[1] - x[1]).slice(0, 8)

    // average time applied → hired (hired in range)
    const hiredTimes = apps.map(a => {
      const at = firstAt(a, t => t === 'hired' || t === 'mock_passed')
      return at && inRange(at) ? new Date(at) - new Date(a.created_at) : null
    }).filter(x => x != null && x > 0)
    const avgHire = hiredTimes.length ? hiredTimes.reduce((x, y) => x + y, 0) / hiredTimes.length : null
    // average time to first review (pending → approved/denied), applied in range
    const reviewTimes = applied.map(a => {
      const at = firstAt(a, t => t === 'approved' || t === 'denied')
      return at ? new Date(at) - new Date(a.created_at) : null
    }).filter(x => x != null && x >= 0)
    const avgReview = reviewTimes.length ? reviewTimes.reduce((x, y) => x + y, 0) / reviewTimes.length : null

    return { applied: applied.length, approvedN, passedN, signedN, hiredN, onboardedN, outN, funnel, byCol, stuck, weeks, outRows, states, avgHire, avgReview, activeN: active.length, holdN: active.filter(a => a.on_hold).length }
  }, [apps, events, range, columns, statusToColumn, screenedOut])

  const rangeLabel = RANGES.find(r => r[0] === range)[1].toLowerCase()
  const maxCol = Math.max(1, ...s.byCol.map(c => c.n))
  const maxWeek = Math.max(1, ...s.weeks.map(w => w.n))
  const top = s.funnel[0].n || 1

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <select value={range} onChange={e => setRange(e.target.value)}
          style={{ padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }}>
          {RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <span style={soft}>Numbers below are for the {rangeLabel} unless they say “right now.”</span>
        {evErr && <span style={{ ...soft, color: 'var(--failed)' }}>Stage history didn’t load, so some numbers may be low. Refresh to try again.</span>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        <Tile label="New applicants" value={s.applied} sub={canScreened ? `${s.outN} screened out` : null} />
        <Tile label="Approved" value={s.approvedN} />
        <Tile label="Assessments passed" value={s.passedN} />
        <Tile label="Rippling signed" value={s.signedN} sub={`${s.onboardedN} welcome emails sent`} />
        <Tile label="Hired" value={s.hiredN} tone="light-dark(#047857, #34d399)" />
        <Tile label="Avg. time to first review" value={s.avgReview == null ? '—' : days(s.avgReview)} />
        <Tile label="Avg. applied → hired" value={s.avgHire == null ? '—' : days(s.avgHire)} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14 }}>
        <div style={card}>
          <h3 style={h3}>Pipeline right now <span style={{ ...soft, fontWeight: 500 }}>· {s.activeN} active{s.holdN ? ` · ⏸ ${s.holdN} on hold` : ''}</span></h3>
          {s.byCol.map(c => <Bar key={c.key} label={c.title} n={c.n} max={maxCol} right={c.hold ? `${c.n} (⏸${c.hold})` : c.n} />)}
        </div>

        <div style={card}>
          <h3 style={h3}>How far applicants got <span style={{ ...soft, fontWeight: 500 }}>· applied in the {rangeLabel}</span></h3>
          {s.funnel.map((f, i) => (
            <Bar key={f.rank} label={f.label} n={f.n} max={top} color="light-dark(#0d9488, #2dd4bf)"
              right={i === 0 ? f.n : `${f.n} · ${Math.round((f.n / top) * 100)}%`} />
          ))}
          <div style={{ ...soft, marginTop: 6 }}>Recent applicants may still be moving through, so later steps fill in over time.</div>
        </div>

        <div style={card}>
          <h3 style={h3}>Applicants per week <span style={{ ...soft, fontWeight: 500 }}>· last 12 weeks</span></h3>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 150, paddingTop: 16 }}>
            {s.weeks.map(w => (
              <div key={w.label} title={`Week of ${w.label}: ${w.n} applied${canScreened ? `, ${w.out} screened out` : ''}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end' }}>
                <span style={{ fontSize: 11, fontWeight: 700 }}>{w.n || ''}</span>
                <div style={{ width: '100%', maxWidth: 26, height: `${(w.n / maxWeek) * 100}%`, minHeight: w.n ? 3 : 0, background: 'var(--accent)', borderRadius: '5px 5px 0 0', position: 'relative', overflow: 'hidden' }}>
                  {canScreened && w.out > 0 && <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${(w.out / w.n) * 100}%`, background: 'light-dark(#fca5a5, #7f1d1d)' }} />}
                </div>
                <span style={{ fontSize: 10.5, color: 'var(--ink-soft)' }}>{w.label}</span>
              </div>
            ))}
          </div>
          {canScreened && <div style={{ ...soft, marginTop: 6 }}><span style={{ display: 'inline-block', width: 10, height: 10, background: 'light-dark(#fca5a5, #7f1d1d)', borderRadius: 2, marginRight: 5 }} />Screened out</div>}
        </div>

        <div style={card}>
          <h3 style={h3}>Where applicants are from <span style={{ ...soft, fontWeight: 500 }}>· top states</span></h3>
          {s.states.length === 0 ? <div style={soft}>No applicants in this window.</div>
            : s.states.map(([k, n]) => <Bar key={k} label={k} n={n} max={s.states[0][1]} />)}
        </div>

        {canScreened && <div style={card}>
          <h3 style={h3}>Why applicants were screened out</h3>
          {s.outRows.length === 0 ? <div style={soft}>Nobody screened out in this window.</div>
            : s.outRows.map(([k, n]) => <Bar key={k} label={statusLabel[k] || k} n={n} max={s.outRows[0][1]} color="light-dark(#f87171, #b91c1c)" />)}
        </div>}

        <div style={card}>
          <h3 style={h3}>Waiting more than {STUCK_DAYS} days <span style={{ ...soft, fontWeight: 500 }}>· right now, not on hold</span></h3>
          {s.stuck.length === 0 ? <div style={soft}>Nobody is stuck. 🎉</div> : (
            <div style={{ display: 'grid', gap: 4, maxHeight: 260, overflowY: 'auto' }}>
              {s.stuck.map(({ a, at }) => (
                <button key={a.id} onClick={() => onOpen(a)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, textAlign: 'left', border: '1px solid var(--line)', background: 'var(--canvas)', borderRadius: 8, padding: '6px 10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: 'var(--ink)' }}>
                  <span><b>{a.full_name}</b> <span style={soft}>· {statusLabel[a.status] || a.status}</span></span>
                  <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{days(Date.now() - new Date(at).getTime())}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
