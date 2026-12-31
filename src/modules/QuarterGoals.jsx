import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// QUARTERLY GOALS (Becky, 12/31/2026) — Q1 to Q4 goals for each person, shown on Team Goals.
//   • Three kinds: climb (a number moving to a target), hold (hit a weekly goal every week), steps (a checklist).
//   • Linked goals read the weekly numbers in team_goal_entries, so nobody types a number twice.
//   • A quarter is a draft that only administrators see until it's shared.
//   • All the math is in public.team_quarter_board(). Writes go through the team_quarter_* functions.
// ============================================================

const d8 = (s) => new Date(s + 'T12:00:00')
const short = (s) => d8(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const days = (a, b) => Math.round((d8(b) - d8(a)) / 86400000)
const num = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })
const withUnit = (g, v) => v == null ? '—' : `${num(v)}${g.unit || ''}`
const plain = (g, v) => g.unit === '%' ? withUnit(g, v) : num(v)   // the unit shows once, on the target
const first = (n) => { const f = (n || '').split(' ')[0]; return f === 'Breanna' ? 'Bre' : f }
const initials = (n) => (n || '').split(' ').map(x => x[0]).slice(0, 2).join('')

const AMBER = 'light-dark(#B45309, #f0b04a)'
const LOOK = {
  done: ['Done', 'var(--passed)'], on_track: ['On track', 'var(--accent)'], behind: ['Behind', AMBER],
  missed: ['Not met', 'var(--failed)'], waiting: ['No numbers yet', 'var(--ink-soft)'], upcoming: ['Not started', 'var(--ink-soft)'],
}
const ORDER = ['done', 'on_track', 'waiting', 'upcoming', 'behind', 'missed']

const CSS = `
.qg-qs{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}
.qg-q{text-align:left;font-family:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px;cursor:pointer;min-width:0}
.qg-q[aria-pressed=true]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}
.qg-people{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr));gap:14px;align-items:start}
.qg-goal{display:block;width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--line-soft);padding:12px 0 10px;font-family:inherit;color:var(--ink);cursor:pointer}
.qg-goal:hover .qg-t{text-decoration:underline}
.qg-q:focus-visible,.qg-goal:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.qg-in{border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13.5px;font-family:inherit;background:var(--canvas);color:var(--ink);width:100%;box-sizing:border-box}
.qg-l{font-size:12.5px;font-weight:600;display:block;margin-bottom:4px}
@media(max-width:640px){.qg-qs{grid-template-columns:repeat(2,1fr)}}
`

function Stack({ goals, height = 8 }) {
  const n = goals.length
  return (
    <div aria-hidden="true" style={{ display: 'flex', gap: 2, height, borderRadius: height, overflow: 'hidden', background: 'var(--line-soft)' }}>
      {n > 0 && ORDER.map(s => { const c = goals.filter(g => g.status === s).length; return c ? <div key={s} style={{ flex: c, background: LOOK[s][1], opacity: s === 'waiting' || s === 'upcoming' ? .35 : 1 }} /> : null })}
    </div>
  )
}

// One arc per goal: the ring fills in as each goal moves
function Ring({ goals, name }) {
  const R = 23, C = 2 * Math.PI * R, n = Math.max(goals.length, 1), gap = n > 1 ? 5 : 0, len = C / n - gap
  return (
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true" style={{ flex: 'none' }}>
      <g transform="rotate(-90 28 28)" fill="none" strokeWidth="5" strokeLinecap="butt">
        {goals.map((g, i) => {
          const p = Math.max(0, Math.min(1, Number(g.progress || 0))), off = -(i * (len + gap))
          return <g key={g.id}>
            <circle cx="28" cy="28" r={R} stroke="var(--line)" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={off} />
            {p > 0 && <circle cx="28" cy="28" r={R} stroke={LOOK[g.status][1]} strokeDasharray={`${len * p} ${C - len * p}`} strokeDashoffset={off} />}
          </g>
        })}
      </g>
      <text x="28" y="33" textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--ink)">{initials(name)}</text>
    </svg>
  )
}

function Bar({ g }) {
  const color = LOOK[g.status][1], pct = Math.round(Number(g.progress || 0) * 100)
  if (g.kind === 'hold') {
    const pts = (g.points || []).slice(-13)
    return (
      <div style={{ display: 'flex', gap: 3, margin: '8px 0 5px' }} aria-hidden="true">
        {Array.from({ length: 13 }, (_, i) => { const p = pts[i]; return <span key={i} title={p ? `Week of ${short(p.d)}: ${p.st === 'hit' ? 'hit' : 'missed'}` : ''} style={{ flex: 1, height: 9, borderRadius: 3, background: !p ? 'var(--line-soft)' : p.st === 'hit' ? 'var(--passed)' : 'var(--failed)' }} /> })}
      </div>
    )
  }
  const showToday = g.expected != null && Number(g.expected) > 0 && Number(g.expected) < 1 && g.status !== 'done'
  return (
    <div style={{ position: 'relative', height: 9, borderRadius: 9, background: 'var(--line-soft)', margin: '8px 0 5px' }} aria-hidden="true">
      <div style={{ width: `${pct}%`, height: '100%', borderRadius: 9, background: color, minWidth: pct > 0 ? 9 : 0 }} />
      {showToday && <div title="Where this should be today" style={{ position: 'absolute', left: `${Number(g.expected) * 100}%`, top: -3, height: 15, width: 2, background: 'var(--ink)' }} />}
    </div>
  )
}

function measure(g) {
  if (g.kind === 'steps') return `${g.steps.filter(s => s.done).length} of ${g.steps.length} steps done`
  if (g.kind === 'hold') return g.weeks ? `Hit ${g.hits} of ${g.weeks} reported` : 'Tracked every time it’s reported'
  if (g.current == null) return g.start == null ? `Target ${withUnit(g, g.target)}` : `Starting at ${plain(g, g.start)}, target ${withUnit(g, g.target)}`
  return `${plain(g, g.current)} now, target ${withUnit(g, g.target)}`
}

export default function QuarterGoals({ onWeekly }) {
  const [b, setB] = useState(null)
  const [q, setQ] = useState(null)
  const [open, setOpen] = useState(null)
  const [form, setForm] = useState(null)   // goal being added or edited
  const [err, setErr] = useState('')
  const [removed, setRemoved] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('team_quarter_board', { p_year: 2027 })
    if (error) { setErr(error.message || 'Could not load the goals.'); setB(x => x || { quarters: [], goals: [] }); return }
    setErr(''); setB(data)
    setQ(cur => cur || (data.quarters.find(x => data.today <= x.end)?.q ?? 4))
  }, [])
  useEffect(() => { load() }, [load])

  async function call(fn, args) {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setErr(error.message || 'Could not save. Try again.'); return { ok: false } }
    await load()
    return { ok: true, data }
  }

  if (!b) return <p className="page-sub">Loading…</p>
  const Q = b.quarters.find(x => x.q === q)
  if (!Q) return err ? <div role="alert" style={{ color: 'var(--failed)', fontSize: 13.5 }}>{err}</div> : null
  const goals = b.goals.filter(g => g.q === q)
  const people = []
  for (const g of goals) { let p = people.find(x => x.id === g.owner_id); if (!p) people.push(p = { id: g.owner_id, name: g.owner, goals: [] }); p.goals.push(g) }
  people.sort((x, y) => (y.id === b.me) - (x.id === b.me))
  const total = days(Q.start, Q.end) + 1, into = Math.max(0, Math.min(total, days(Q.start, b.today)))
  const when = b.today < Q.start ? `Starts ${days(b.today, Q.start) === 1 ? 'tomorrow' : 'in ' + days(b.today, Q.start) + ' days'}` : b.today > Q.end ? `Ended ${short(Q.end)}` : `${days(b.today, Q.end)} days left`
  const c = (s) => goals.filter(g => g.status === s).length
  const marks = [2, 7, 15, 25]

  return (
    <div>
      <style>{CSS}</style>

      {b.company && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}><span style={{ fontSize: 26, fontWeight: 700 }}>{num(b.company.signed)}</span> of {num(b.company.target)} new clients signed in 2027</div>
          <div style={{ position: 'relative', height: 10, borderRadius: 10, background: 'var(--line-soft)', margin: '12px 0 6px' }} aria-hidden="true">
            <div style={{ width: `${Math.min(100, b.company.signed * 100 / b.company.target)}%`, height: '100%', borderRadius: 10, background: 'var(--accent)' }} />
            {marks.slice(0, 3).map(m => <div key={m} style={{ position: 'absolute', left: `${m * 4}%`, top: -2, width: 2, height: 14, background: 'var(--ink-soft)' }} />)}
          </div>
          <div style={{ position: 'relative', height: 18, fontSize: 12, color: 'var(--ink-soft)' }}>
            {marks.map((m, i) => <span key={m} style={{ position: 'absolute', whiteSpace: 'nowrap', ...(i === 3 ? { right: 0 } : { left: `${m * 4}%`, transform: 'translateX(-50%)' }) }}>Q{i + 1}: {m}</span>)}
          </div>
        </div>
      )}

      <div className="qg-qs">
        {b.quarters.map(x => {
          const gs = b.goals.filter(g => g.q === x.q), dn = gs.filter(g => g.status === 'done').length
          return (
            <button key={x.q} type="button" className="qg-q" aria-pressed={x.q === q} onClick={() => { setQ(x.q); setOpen(null); setForm(null); setErr('') }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}><b style={{ fontSize: 18 }}>Q{x.q}</b><span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{short(x.start)} – {short(x.end)}</span></span>
              <span style={{ display: 'block', margin: '9px 0 7px' }}><Stack goals={gs} /></span>
              <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{gs.length ? `${dn} of ${gs.length} done${!x.shared ? ' · Draft' : ''}` : 'No goals yet'}</span>
            </button>
          )
        })}
      </div>

      {b.admin && !Q.shared && goals.length > 0 && (
        <div style={{ background: 'var(--accent-bg)', borderRadius: 10, padding: '11px 14px', fontSize: 13.5, marginBottom: 14, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: '1 1 300px' }}><b>Q{q} is a draft.</b> Only administrators can see it. Open any goal to change it, then share it with the team.</span>
          <button className="btn btn-primary" disabled={busy} onClick={() => call('team_quarter_share', { p_year: 2027, p_quarter: q, p_on: true })}>Share Q{q} with the team</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ flex: '1 1 320px' }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>Q{q} goals <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-soft)' }}>{when}</span></div>
          {goals.length > 0 && <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13, marginTop: 4 }}>
            {ORDER.filter(c).map(s => <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 9, height: 9, borderRadius: 9, background: LOOK[s][1], opacity: s === 'waiting' || s === 'upcoming' ? .45 : 1 }} />{c(s)} {LOOK[s][0].toLowerCase()}</span>)}
          </div>}
        </div>
        {b.admin && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {q > 1 && b.goals.some(g => g.q === q - 1 && g.status !== 'done') && <button className="btn btn-ghost" disabled={busy} onClick={() => call('team_quarter_carry', { p_year: 2027, p_to: q })}>Bring over unfinished Q{q - 1} goals</button>}
          {Q.shared && <button className="btn btn-ghost" disabled={busy} onClick={() => call('team_quarter_share', { p_year: 2027, p_quarter: q, p_on: false })}>Hide from team</button>}
          <button className="btn btn-primary" onClick={() => { setOpen(null); setForm({ q }) }}>Add a goal</button>
        </div>}
      </div>
      {into > 0 && into < total && goals.length > 0 && <p className="page-sub" style={{ fontSize: 12.5, margin: '-4px 0 12px' }}>The line across each bar is where the goal should be today.</p>}

      {err && <div role="alert" style={{ background: 'var(--failed-bg)', color: 'var(--failed)', borderRadius: 8, padding: '9px 12px', fontSize: 13.5, marginBottom: 12 }}>{err}</div>}
      {removed && <div role="status" style={{ background: 'var(--line-soft)', borderRadius: 8, padding: '9px 12px', fontSize: 13.5, marginBottom: 12 }}>Removed “{removed.title}.” <button className="btn btn-ghost" style={{ marginLeft: 8, fontSize: 12.5 }} onClick={async () => { const r = await call('team_quarter_goal_remove', { p_goal: removed.id, p_undo: true }); if (r.ok) setRemoved(null) }}>Undo</button></div>}

      {form && !form.id && <div className="card" style={{ marginBottom: 14 }}><GoalForm b={b} goal={form} busy={busy} onCancel={() => { setForm(null); setErr('') }} onSave={async (p) => { const r = await call('team_quarter_goal_save', { p }); if (r.ok) { setForm(null); setQ(p.q) } }} /></div>}

      {goals.length === 0 && !form && <div className="card"><p style={{ margin: 0, fontSize: 14 }}>{b.admin ? `No goals for Q${q} yet. Add them any time${q > 1 ? `, or bring over what’s unfinished from Q${q - 1}` : ''}.` : `The Q${q} goals aren’t shared yet.`}</p></div>}

      <div className="qg-people">
        {people.map(p => (
          <section key={p.id} className="card" style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10 }}>
              <Ring goals={p.goals} name={p.name} />
              <div><h2 style={{ margin: 0, fontSize: 17 }}>{first(p.name)}{p.id === b.me && <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--accent)', marginLeft: 8 }}>You</span>}</h2>
                <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{p.goals.filter(g => g.status === 'done').length} of {p.goals.length} done</div></div>
            </div>
            {p.goals.map(g => (
              <div key={g.id}>
                {form?.id === g.id ? <div style={{ borderTop: '1px solid var(--line-soft)', padding: '12px 0' }}><GoalForm b={b} goal={g} busy={busy} onCancel={() => { setForm(null); setErr('') }}
                  onSave={async (x) => { const r = await call('team_quarter_goal_save', { p: x }); if (r.ok) { setForm(null); setQ(x.q) } }}
                  onRemove={async () => { const r = await call('team_quarter_goal_remove', { p_goal: g.id }); if (r.ok) { setForm(null); setOpen(null); setRemoved(g) } }} /></div> : <>
                  <button type="button" className="qg-goal" aria-expanded={open === g.id} onClick={() => { setOpen(open === g.id ? null : g.id); setErr('') }}>
                    <span style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span className="qg-t" style={{ fontSize: 14, fontWeight: 600 }}>{g.title}</span>
                      <span style={{ fontSize: 12, fontWeight: 700, color: LOOK[g.status][1], whiteSpace: 'nowrap' }}>{LOOK[g.status][0]}</span>
                    </span>
                    <Bar g={g} />
                    <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{measure(g)}</span>
                  </button>
                  {open === g.id && <Detail g={g} b={b} busy={busy} call={call} onWeekly={onWeekly} onEdit={() => setForm(g)} />}
                </>}
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}

function Detail({ g, b, busy, call, onEdit, onWeekly }) {
  const [v, setV] = useState('')
  const [n, setN] = useState('')
  const typed = g.kind === 'climb' && !g.source_id
  async function save() {
    const r = await call('team_quarter_goal_update', { p_goal: g.id, p_value: typed && v !== '' ? Number(v) : null, p_note: n || null })
    if (r.ok) { setV(''); setN('') }
  }
  return (
    <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginBottom: 12, display: 'grid', gap: 11, fontSize: 13.5 }}>
      {g.detail && <div>{g.detail}</div>}
      <div style={{ color: 'var(--ink-soft)', fontSize: 12.5 }}>Due {short(g.due)}{g.carried ? ' · Brought over from last quarter' : ''}{g.source && <> · Follows the weekly goal “{g.source}” <button type="button" onClick={onWeekly} style={{ border: 0, background: 'none', color: 'var(--accent)', font: 'inherit', fontWeight: 600, cursor: 'pointer', padding: 0 }}>See weekly numbers</button></>}</div>
      {g.kind === 'steps' && <div style={{ display: 'grid', gap: 7 }}>
        {g.steps.map(s => {
          const late = !s.done && s.due && s.due < b.today
          return <label key={s.id} style={{ display: 'flex', gap: 9, alignItems: 'baseline', cursor: g.can_update ? 'pointer' : 'default' }}>
            <input type="checkbox" checked={!!s.done} disabled={!g.can_update || busy} onChange={e => call('team_quarter_goal_step', { p_goal: g.id, p_step: s.id, p_done: e.target.checked })} />
            <span style={{ flex: 1, textDecoration: s.done ? 'line-through' : 'none', color: s.done ? 'var(--ink-soft)' : 'var(--ink)' }}>{s.text}</span>
            {(s.done_at || s.due) && <span style={{ fontSize: 12, whiteSpace: 'nowrap', color: late ? 'var(--failed)' : 'var(--ink-soft)' }}>{s.done ? (s.done_at ? `Done ${short(s.done_at)}` : 'Done') : `${late ? 'Was due' : 'By'} ${short(s.due)}`}</span>}
          </label>
        })}
      </div>}
      {g.can_update && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        {typed && <div><label className="qg-l" htmlFor={'v' + g.id}>Where it is now{g.unit.trim() ? ` (${g.unit.trim()})` : ''}</label><input id={'v' + g.id} className="qg-in" style={{ width: 150, background: 'var(--surface)' }} type="number" min="0" step="any" inputMode="decimal" value={v} onChange={e => setV(e.target.value)} /></div>}
        <div style={{ flex: '1 1 170px' }}><label className="qg-l" htmlFor={'n' + g.id}>Note{typed ? ' (optional)' : ''}</label><input id={'n' + g.id} className="qg-in" style={{ background: 'var(--surface)' }} value={n} onChange={e => setN(e.target.value)} /></div>
        <button className="btn btn-primary" disabled={busy || (!n.trim() && !(typed && v !== ''))} onClick={save}>{typed ? 'Update' : 'Add note'}</button>
      </div>}
      {g.updates.length > 0 && <div style={{ display: 'grid', gap: 5 }}>
        {g.updates.map((u, i) => <div key={i} style={{ fontSize: 13, overflowWrap: 'anywhere' }}><span style={{ color: 'var(--ink-soft)' }}>{new Date(u.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })}, {first(u.by)}:</span> {u.value != null && <b>{withUnit(g, u.value)}</b>}{u.value != null && u.note ? '. ' : ''}{u.note}</div>)}
      </div>}
      {b.admin && <div><button className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={onEdit}>Edit goal</button></div>}
    </div>
  )
}

function GoalForm({ b, goal, busy, onSave, onCancel, onRemove }) {
  const isNew = !goal.id
  const [f, setF] = useState(() => ({
    q: goal.q, owner_id: goal.owner_id || '', title: goal.title || '', detail: goal.detail || '', kind: goal.kind || 'climb',
    start_set: goal.start_set ?? '', target: goal.kind === 'climb' ? goal.target ?? '' : '', op: goal.op || 'gte', unit: (goal.unit || '').trim(), source_id: goal.source_id || '',
    due: goal.due || '', steps: goal.steps?.length ? goal.steps : [{ text: '', due: '' }],
  }))
  const [sure, setSure] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const range = b.quarters.find(x => x.q === Number(f.q))
  const inRange = f.due && f.due > range.start && f.due <= range.end
  const weekly = (b.weekly || []).filter(w => f.kind === 'hold' ? w.kind !== 'progress' : w.kind !== 'yesno')
  const step = (i, k, val) => setF({ ...f, steps: f.steps.map((s, j) => j === i ? { ...s, [k]: val } : s) })
  const unitOut = f.unit === '%' || f.unit === '' ? f.unit : ' ' + f.unit
  const id = goal.id || 'new'
  return (
    <form onSubmit={e => { e.preventDefault(); onSave({ ...f, id: goal.id || null, year: 2027, q: Number(f.q), unit: unitOut, due: inRange ? f.due : null }) }} style={{ display: 'grid', gap: 12 }}>
      <b style={{ fontSize: 15 }}>{isNew ? 'Add a goal' : 'Edit goal'}</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 10 }}>
        <div><label className="qg-l" htmlFor={'o' + id}>Who</label><select id={'o' + id} className="qg-in" required value={f.owner_id} onChange={set('owner_id')}><option value="">Choose</option>{(b.people || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div><label className="qg-l" htmlFor={'q' + id}>Quarter</label><select id={'q' + id} className="qg-in" value={f.q} onChange={set('q')}>{[1, 2, 3, 4].map(x => <option key={x} value={x}>Q{x}</option>)}</select></div>
        <div><label className="qg-l" htmlFor={'du' + id}>Due</label><input id={'du' + id} className="qg-in" type="date" min={range.start} max={range.end} value={inRange ? f.due : range.end} onChange={set('due')} /></div>
      </div>
      <div><label className="qg-l" htmlFor={'t' + id}>Goal</label><input id={'t' + id} className="qg-in" required maxLength={160} value={f.title} onChange={set('title')} /></div>
      <div><label className="qg-l" htmlFor={'de' + id}>Details (optional)</label><textarea id={'de' + id} className="qg-in" rows={2} maxLength={600} value={f.detail} onChange={set('detail')} /></div>
      <div><label className="qg-l" htmlFor={'k' + id}>How we track it</label><select id={'k' + id} className="qg-in" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value, source_id: '' })}>
        <option value="climb">A number that moves to a target</option><option value="hold">Hit a weekly goal every week</option><option value="steps">A list of steps</option></select></div>
      {f.kind !== 'steps' && <div><label className="qg-l" htmlFor={'s' + id}>{f.kind === 'hold' ? 'Weekly goal' : 'Where the number comes from'}</label><select id={'s' + id} className="qg-in" required={f.kind === 'hold'} value={f.source_id} onChange={set('source_id')}>
        <option value="">{f.kind === 'hold' ? 'Choose' : 'The owner types it here'}</option>{weekly.map(w => <option key={w.id} value={w.id}>{w.owner}: {w.name} ({w.text})</option>)}</select></div>}
      {f.kind === 'climb' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))', gap: 10 }}>
        <div><label className="qg-l" htmlFor={'a' + id}>Starting at</label><input id={'a' + id} className="qg-in" type="number" step="any" placeholder="First report" value={f.start_set} onChange={set('start_set')} /></div>
        <div><label className="qg-l" htmlFor={'g' + id}>Target</label><input id={'g' + id} className="qg-in" type="number" step="any" required value={f.target} onChange={set('target')} /></div>
        <div><label className="qg-l" htmlFor={'u' + id}>Unit</label><input id={'u' + id} className="qg-in" maxLength={20} placeholder="%, days, calls" value={f.unit} onChange={set('unit')} /></div>
        <div><label className="qg-l" htmlFor={'p' + id}>Better is</label><select id={'p' + id} className="qg-in" value={f.op} onChange={set('op')}><option value="gte">Higher</option><option value="lte">Lower</option></select></div>
      </div>}
      {f.kind === 'steps' && <div style={{ display: 'grid', gap: 7 }}>
        <span className="qg-l" style={{ margin: 0 }}>Steps</span>
        {f.steps.map((s, i) => <div key={s.id || i} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <input className="qg-in" style={{ flex: '1 1 160px', width: 'auto' }} aria-label={`Step ${i + 1}`} maxLength={200} value={s.text} onChange={e => step(i, 'text', e.target.value)} />
          <input className="qg-in" style={{ width: 145 }} type="date" aria-label={`Step ${i + 1} due date`} value={s.due || ''} onChange={e => step(i, 'due', e.target.value)} />
          <button type="button" className="btn btn-ghost" aria-label={`Remove step ${i + 1}`} onClick={() => setF({ ...f, steps: f.steps.filter((_, j) => j !== i) })}>✕</button>
        </div>)}
        <div><button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => setF({ ...f, steps: [...f.steps, { text: '', due: '' }] })}>Add a step</button></div>
      </div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save goal'}</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        {onRemove && <button type="button" className="btn btn-ghost" disabled={busy} style={{ marginLeft: 'auto', color: 'var(--failed)' }} onClick={() => sure ? onRemove() : setSure(true)}>{sure ? 'Click again to remove' : 'Remove'}</button>}
      </div>
    </form>
  )
}
