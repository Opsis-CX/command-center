import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// WHO'S ON (sidebar item, /whos-on) — Becky 12/23
// One place to see: who is scheduled, who is signed into Five9 and Ready, what the rest of the day looks like,
// and whether the people coming up are certified for Cedar Park Overflow.
//   * Data: rpc whos_on_board(day). Five9 state: edge fn five9-status refreshes it (shared by everyone watching).
//   * Times are Eastern. Five9 is only expected for phone agents, and for LSA agents who are Overflow certified
//     (they back up Cedar Park calls, so they need to be Ready while they work messages).
// ============================================================

const POLL = 20000
const PHONES = 'Appointment Setting', LSA = 'LSA Chat'
const etParts = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
const clock = m => { const h = Math.floor(m / 60), x = m % 60; return `${h % 12 || 12}:${String(x).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
const etClock = ts => ts ? new Date(ts).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) : ''
const ago = (ts, now) => { const s = Math.max(0, Math.round((now - new Date(ts).getTime()) / 1000)); if (s < 60) return `${s}s`; const m = Math.floor(s / 60); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m` }
const shortTitle = t => String(t || '').replace(/^GarageCo:?\s*/, '')
const stateOf = s => !s || s === 'Signed out' ? 'out' : /not ready/i.test(s) ? 'not' : /ready/i.test(s) ? 'ready' : 'busy'
const TONE = { ready: ['var(--passed)', 'var(--passed-bg)'], busy: ['#1d4ed8', '#e6eefc'], not: ['#a15c00', '#fdf1dc'], out: ['var(--ink-soft)', 'var(--canvas)'], bad: ['var(--failed)', 'var(--failed-bg)'] }

// Cedar Park Overflow hours in Eastern (same as the Five9 campaign schedule). Closed days go straight to Broccoli.
// Weekdays start at 8:30 AM (Becky, 12/28/2026); before that, calls belong to Broccoli.
const OVERFLOW_CLOSED = ['2026-12-25', '2027-01-01']
function overflowOpen(day, m) {
  if (OVERFLOW_CLOSED.includes(day)) return false
  const dow = new Date(day + 'T12:00:00').getDay()
  const [a, b] = dow === 0 ? [600, 840] : dow === 6 ? [480, 840] : [510, 1260]
  return m >= a && m < b
}

const Pill = ({ tone, children, title }) => <span title={title} style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', color: TONE[tone][0], background: TONE[tone][1] }}>{children}</span>
const Certified = ({ v }) => v === 'passed' ? <Pill tone="ready" title="Passed the Cedar Park Overflow certification">✓ Certified</Pill>
  : <Pill tone="bad" title={v === 'failed' ? 'Took the quiz and has not passed yet' : 'Has not passed the Cedar Park Overflow certification'}>{v === 'failed' ? 'Not passed yet' : 'Not certified'}</Pill>
const Face = ({ name, photo }) => photo ? <img src={photo} alt="" style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }} />
  : <span style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--teal)', color: '#fff', fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center', flexShrink: 0 }}>{String(name || '?').split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase()}</span>

const th = { textAlign: 'left', fontSize: 11.5, fontWeight: 700, color: 'var(--ink-soft)', padding: '8px 12px', whiteSpace: 'nowrap' }
const td = { padding: '10px 12px', fontSize: 13.5, borderTop: '1px solid var(--line)', verticalAlign: 'middle' }

// Live call counts from Five9, one count per call (transfers aren't counted again).
const add = l => l.reduce((a, x) => { Object.keys(x).forEach(k => { if (typeof x[k] === 'number') a[k] = (a[k] || 0) + x[k] }); return a }, {})
const dur = s => { s = Math.round(s); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s` }
const campName = n => String(n).replace(/^Web Leads - /, '').replace(/ - Inbound$/, '').replace(/^Lavin - All Leads$/, 'All Leads (Lavin)')
function LiveCalls({ tot, now }) {
  if (!tot?.totals) return <div className="card" style={{ padding: 16, color: 'var(--ink-soft)' }}>Getting today's calls from Five9…</div>
  const { out = [], inb: rawIn = [], queue = [] } = tot.totals
  // Waits come from the hourly call log, so a hang-up in the last hour or so shows "Pending" until the log catches up.
  const inb = rawIn.map(x => ({ ...x, wn: tot.waits?.[x.name]?.n || 0, ws: tot.waits?.[x.name]?.sum || 0 }))
  const longest = l => Math.max(0, ...l.map(x => tot.waits?.[x.name]?.max || 0))
  const wait = (x, l) => !x.abandon ? '—' : !x.wn ? 'Pending' : <>{dur(x.ws / x.wn)}{x.wn > 1 && <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--ink-soft)' }}> avg, longest {dur(longest(l))}</span>}</>
  const lead = /^(web leads|lavin)/i, over = /^cedar park - overflow/i
  const groups = [
    { t: 'Web leads: calls we made', kind: 'out', l: out.filter(x => lead.test(x.name)) },
    { t: 'Cedar Park Overflow: calls in', kind: 'over', l: inb.filter(x => over.test(x.name)), always: true },
    { t: 'Web leads: calls in', kind: 'in', l: inb.filter(x => lead.test(x.name)) },
    { t: 'Other calls we made', kind: 'out', l: out.filter(x => !lead.test(x.name)) },
    { t: 'Other calls in', kind: 'in', l: inb.filter(x => !lead.test(x.name) && !over.test(x.name)) },
  ].filter(g => g.l.length || g.always)
  const waiting = queue.reduce((a, q) => a + q.n, 0), old = now - new Date(tot.at) > 180000
  const cols = { out: [['Calls made', x => x.calls], ['Talked to someone', x => x.live], ['Voicemail', x => x.vm], ['Booked', x => x.booked]],
    in: [['Calls in', x => x.calls], ['Answered', x => x.calls - x.abandon], ['Hung up waiting', x => x.abandon], ['Time to abandon', wait], ['Booked', x => x.booked]],
    over: [['Calls in', x => x.calls], ['Answered by us', x => x.calls - x.abandon - x.third], ['Went to Broccoli', x => x.third], ['Hung up waiting', x => x.abandon], ['Time to abandon', wait], ['Sent to Andy or Cedar Park', x => x.brand], ['Booked', x => x.bookedOnly]] }
  return <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
    <div style={{ padding: '12px 16px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><span style={{ fontWeight: 700 }}>Calls today, live</span>
      <Pill tone={waiting ? 'bad' : 'ready'}>{waiting ? `${waiting} waiting now: ${queue.map(q => `${q.skill} (${q.n})`).join(', ')}` : 'No one waiting'}</Pill>
      <span style={{ marginLeft: 'auto', fontSize: 12.5, color: old ? 'var(--failed)' : 'var(--ink-soft)' }}>Updated {ago(tot.at, now)} ago</span></div>
    {groups.map(g => { const c = cols[g.kind], sum = { calls: 0, live: 0, booked: 0, bookedOnly: 0, vm: 0, abandon: 0, third: 0, brand: 0, test: 0, wn: 0, ws: 0, ...add(g.l) }
      return <table key={g.t} style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', minWidth: 620 }}><thead><tr style={{ background: 'var(--canvas)' }}><th style={{ ...th, width: '28%', color: 'var(--ink)', fontSize: 13 }}>{g.t}</th>{c.map(([h]) => <th key={h} style={{ ...th, whiteSpace: 'normal' }}>{h}</th>)}</tr></thead><tbody>
        {g.l.length > 1 && [...g.l].sort((a, b) => b.calls - a.calls).map(x => <tr key={x.name}><td style={{ ...td, padding: '7px 12px' }}>{campName(x.name)}</td>{c.map(([h, f]) => <td key={h} style={{ ...td, padding: '7px 12px' }}>{f(x, [x])}</td>)}</tr>)}
        <tr style={{ fontWeight: 700 }}><td style={{ ...td, padding: '8px 12px' }}>{g.l.length > 1 ? 'Total' : g.l[0] && g.kind !== 'over' ? campName(g.l[0].name) : 'Today'}</td>{c.map(([h, f]) => <td key={h} style={{ ...td, padding: '8px 12px' }}>{f(sum, g.l)}</td>)}</tr>
      </tbody></table> })}
    <div style={{ padding: '8px 16px 12px', fontSize: 12.5, color: 'var(--ink-soft)' }}>A call shows up once it ends and the agent picks an outcome. Test calls are left out. Time to abandon is how long callers waited before hanging up; it updates hourly{tot.waits_at ? ` (last at ${new Date(tot.waits_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })})` : ''}.</div>
  </div>
}

export default function WhosOnBoard() {
  const [which, setWhich] = useState('today')
  const [d, setD] = useState(null)
  const [tot, setTot] = useState(null)   // live Five9 call totals
  const [err, setErr] = useState('')
  const [now, setNow] = useState(Date.now())
  const [open, setOpen] = useState(null)   // person whose status history is showing
  const busy = useRef(false)
  const day = useMemo(() => { const x = etParts(); if (which === 'tomorrow') x.setDate(x.getDate() + 1); return iso(x) }, [which, Math.floor(now / 60000)]) // eslint-disable-line

  const load = useCallback(async (withFive9) => {
    if (busy.current) return
    busy.current = true
    try {
      if (withFive9) await supabase.functions.invoke('five9-status', { body: {} }).catch(() => {})
      const [{ data, error }, t] = await Promise.all([supabase.rpc('whos_on_board', { p_day: day }), supabase.rpc('whos_on_totals')])
      if (!t.error) setTot(t.data)
      if (error) setErr(error.message); else { setErr(''); setD(data) }
    } finally { busy.current = false }
  }, [day])
  useEffect(() => {
    load(false).then(() => load(which === 'today'))
    const t = setInterval(() => { if (!document.hidden) load(which === 'today') }, POLL)
    const vis = () => { if (!document.hidden) load(which === 'today') }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [load, which])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [])

  const v = useMemo(() => {
    if (!d || d.day !== day) return null
    const et = etParts(), m = which === 'today' ? et.getHours() * 60 + et.getMinutes() : -1
    // back-to-back intervals on the same schedule become one stretch
    const runs = []
    for (const c of d.claims) {
      const s = mins(c.s), e = mins(c.e) || 1440
      const last = runs.filter(r => r.pid === c.pid && r.sid === c.sid).pop()
      if (last && last.e === s) { last.e = e; last.claims.push({ ...c, sm: s, em: e }) }
      else runs.push({ pid: c.pid, sid: c.sid, name: c.name, photo: c.photo, title: c.title, kind: c.kind, s, e, claims: [{ ...c, sm: s, em: e }] })
    }
    const f9 = {}; d.status.forEach(s => { f9[s.pid || s.name] = s })
    const cert = id => d.overflow[id] || null
    const onNow = runs.filter(r => r.s <= m && m < r.e)
    const rows = onNow.map(r => {
      const c = r.claims.find(x => x.sm <= m && m < x.em)
      const st = f9[r.pid]; const k = stateOf(st?.state)
      const needs = r.kind === PHONES || (r.kind === LSA && cert(r.pid) === 'passed')
      return { ...r, c, st, k, needs, agent: r.kind === PHONES || r.kind === LSA, cert: cert(r.pid) }
    })
    const extra = d.status.filter(s => stateOf(s.state) !== 'out' && !onNow.some(r => r.pid && r.pid === s.pid))
      .map(s => ({ pid: s.pid, name: s.name, photo: s.photo, st: s, k: stateOf(s.state), extra: true, agent: !s.ops, cert: cert(s.pid) }))
    // Ops = scheduled for something other than phones or chats, signed into Five9 as support, or running a task timer.
    const task = {}; (d.tasks || []).forEach(t => { task[t.pid] = t })
    const everyone = rows.concat(extra)
    const agents = everyone.filter(r => r.agent)
    const ops = everyone.filter(r => !r.agent)
      .concat((d.tasks || []).filter(t => t.ops && !everyone.some(r => r.pid === t.pid)).map(t => ({ pid: t.pid, name: t.name, photo: t.photo, k: 'out', extra: true })))
      .map(r => ({ ...r, task: task[r.pid] })).sort((a, b) => (a.extra ? 1 : 0) - (b.extra ? 1 : 0) || a.name.localeCompare(b.name))
    const later = runs.filter(r => r.s > m).sort((a, b) => a.s - b.s)
    // half-hour outlook
    const first = Math.min(overflowOpen(day, 480) ? 480 : 510, ...runs.filter(r => r.kind === PHONES || r.kind === LSA).map(r => r.s)), end = 1260
    const slots = []
    for (let t = Math.max(first, m >= 0 ? Math.floor(m / 30) * 30 : first); t < end; t += 30) {
      const at = k => runs.filter(r => r.kind === k && r.s <= t && t < r.e)
      const ph = at(PHONES), ls = at(LSA)
      const spots = k => d.open.filter(o => o.kind === k && mins(o.s) <= t && t < mins(o.e)).reduce((a, o) => a + o.n, 0)
      const ok = overflowOpen(day, t), p = ph.filter(r => cert(r.pid) === 'passed'), l = ls.filter(r => cert(r.pid) === 'passed')
      slots.push({ t, ph, ls, phOpen: spots(PHONES), lsOpen: spots(LSA), cp: !ok ? 'closed' : p.length ? (p.length + l.length > 1 ? 'full' : 'one') : l.length ? 'lsa' : 'none', cpWho: [...p, ...l].map(r => r.name) })
    }
    const stretch = (test) => { const out = []; slots.forEach(s => { if (!test(s)) return; const x = out[out.length - 1]; if (x && x.e === s.t) x.e = s.t + 30; else out.push({ s: s.t, e: s.t + 30 }) }); return out }
    const ready = rows.concat(extra).filter(r => r.k === 'ready')
    const alerts = []
    if (which === 'today') {
      rows.forEach(r => {
        if (r.agent && !['checked_in', 'completed'].includes(r.c?.status) && m - r.s >= 5 && !r.claims.some(x => x.status === 'checked_in')) alerts.push(`${r.name} is scheduled for ${shortTitle(r.title)} now and hasn't checked in.`)
        if (!r.needs || r.c?.brk) return
        if (r.k === 'out') alerts.push(`${r.name} isn't signed into Five9${r.kind === LSA ? ', so Cedar Park calls can\'t reach them' : ''}.`)
        else if (r.k === 'not' && now - new Date(r.st.since) > 180000) alerts.push(`${r.name} has been Not Ready in Five9 for ${ago(r.st.since, now)}.`)
      })
      if (overflowOpen(day, m) && !rows.concat(extra).some(r => r.cert === 'passed' && (r.k === 'ready' || r.k === 'busy'))) alerts.unshift('No one certified for Overflow is Ready. Cedar Park calls are going to Broccoli.')
    }
    stretch(s => s.cp === 'none').forEach(g => alerts.push(`No one certified for Overflow is scheduled ${clock(g.s)}–${clock(g.e)}.`))
    stretch(s => s.ph.length === 0 && s.phOpen > 0).forEach(g => alerts.push(`No one is scheduled for phones ${clock(g.s)}–${clock(g.e)}.`))
    return { m, rows, extra, agents, ops, later, slots, alerts, ready, onCall: rows.concat(extra).filter(r => r.k === 'busy'), not: rows.concat(extra).filter(r => r.k === 'not') }
  }, [d, day, which, now])

  if (err && !d) return <div className="card" style={{ padding: 16, color: 'var(--failed)' }}>The Live Dashboard couldn't load: {err}</div>
  if (!v) return <div className="card" style={{ padding: 16 }}>Loading who's on…</div>
  const fresh = d.five9?.at ? now - new Date(d.five9.at) : Infinity
  const history = open ? d.log.filter(l => (open.pid && l.pid === open.pid) || l.name === open.name) : []
  const tile = (n, label, tone) => <div className="card" style={{ padding: '12px 16px', flex: '1 1 130px' }}><div style={{ fontSize: 26, fontWeight: 800, color: tone ? TONE[tone][0] : 'var(--ink)' }}>{n}</div><div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{label}</div></div>
  const five9Cell = r => {
    if (r.k === 'out') return r.needs ? <Pill tone="bad">Not signed in</Pill> : <span style={{ color: 'var(--ink-soft)' }}>—</span>
    return <button onClick={() => setOpen(open && open.name === r.name ? null : r)} title="See today's Five9 status changes" style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', font: 'inherit' }}>
      <Pill tone={r.k}>{r.st.state}{r.st.reason ? ` · ${r.st.reason}` : ''}</Pill> <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{ago(r.st.since, now)}</span></button>
  }
  const callsOf = r => { const a = tot?.totals?.agents?.find(x => r.pid && tot.pids?.[x.username] === r.pid); return a ? <>{a.calls}{a.booked > 0 && <span style={{ color: 'var(--passed)', fontWeight: 600 }}> · {a.booked} booked</span>}</> : <span style={{ color: 'var(--ink-soft)' }}>{r.st && tot ? 0 : '—'}</span> }
  const whoCells = r => <>
    <td style={td}><span style={{ display: 'flex', gap: 9, alignItems: 'center', fontWeight: 600 }}><Face {...r} />{r.name}</span></td>
    <td style={td}>{r.extra ? <span style={{ color: 'var(--ink-soft)' }}>Not scheduled now</span> : <>{shortTitle(r.title)}<div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>until {clock(r.e)}</div></>}</td>
    <td style={td}>{r.extra ? '—' : r.c?.brk ? <Pill tone="not">On break</Pill> : r.c?.status === 'checked_in' ? <Pill tone="ready">Yes, {etClock(r.c.in)}</Pill> : r.c?.status === 'completed' ? 'Checked out' : <Pill tone="bad">No</Pill>}</td></>
  const historyRow = r => open && open.name === r.name && <tr><td colSpan={6} style={{ ...td, background: 'var(--canvas)', fontSize: 12.5 }}><b>Five9 today:</b> {history.length ? history.map(h => `${etClock(h.at)} ${h.state}${h.reason ? ` (${h.reason})` : ''}`).join('  →  ') : 'No changes recorded yet.'}</td></tr>
  const CP = { full: ['Covered', 'ready'], one: ['1 person', 'ready'], lsa: ['LSA only', 'not'], none: ['No one', 'bad'], closed: ['Closed', 'out'] }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className={'btn ' + (which === 'today' ? 'btn-primary' : 'btn-ghost')} onClick={() => setWhich('today')}>Today</button>
        <button className={'btn ' + (which === 'tomorrow' ? 'btn-primary' : 'btn-ghost')} onClick={() => setWhich('tomorrow')}>Tomorrow</button>
        {which === 'today' && <span style={{ marginLeft: 'auto', fontSize: 12.5, color: fresh > 120000 ? 'var(--failed)' : 'var(--ink-soft)' }}>
          {d.five9?.error ? `Five9 status isn't updating: ${d.five9.error}` : d.listening && !d.five9?.own_login ? `Five9 status is paused while ${d.listening.who} is live listening. Last updated ${etClock(d.five9?.at)}.`
            : d.five9?.at ? `Five9 updated ${ago(d.five9.at, now)} ago` : 'Getting Five9 status…'} · Eastern time</span>}
      </div>

      {v.alerts.length > 0 && <div className="card" style={{ padding: '12px 16px', borderLeft: '4px solid var(--failed)' }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>Needs attention</div>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.6 }}>{v.alerts.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}

      {which === 'today' && <>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {tile(v.ready.length, 'Ready in Five9', 'ready')}{tile(v.onCall.length, 'On a call or wrapping up', 'busy')}{tile(v.not.length, 'Not Ready', 'not')}
          {tile(v.rows.filter(r => r.agent).length, 'Agents scheduled now')}{tile(v.ready.filter(r => r.cert === 'passed').length, 'Ready and Overflow certified', 'ready')}
        </div>
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <div style={{ padding: '12px 16px', fontWeight: 700 }}>Right now: Agents</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr>{['Person', 'Scheduled', 'Checked in', 'Five9', 'Calls today', 'Cedar Park Overflow'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead><tbody>
            {v.agents.map((r, i) => <React.Fragment key={i}><tr>
              {whoCells(r)}
              <td style={td}>{five9Cell(r)}</td>
              <td style={td}>{callsOf(r)}</td>
              <td style={td}><Certified v={r.cert} /></td></tr>
              {historyRow(r)}
            </React.Fragment>)}
            {!v.agents.length && <tr><td style={td} colSpan={6}>No agents are scheduled or signed into Five9 right now.</td></tr>}
          </tbody></table></div>
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <div style={{ padding: '12px 16px', fontWeight: 700 }}>Right now: Ops</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr>{['Person', 'Scheduled', 'Checked in', 'Task', 'Time on task', 'Five9'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead><tbody>
            {v.ops.map((r, i) => <React.Fragment key={i}><tr>
              {whoCells(r)}
              <td style={td}>{r.task ? <><span style={{ fontWeight: 600 }}>{r.task.task || 'On a task'}</span>{r.task.client && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{r.task.client}</div>}</> : <span style={{ color: 'var(--ink-soft)' }}>No task running</span>}</td>
              <td style={{ ...td, whiteSpace: 'nowrap' }}>{r.task ? <span title={`Started ${etClock(r.task.at)}`}>{ago(r.task.at, now)}</span> : <span style={{ color: 'var(--ink-soft)' }}>—</span>}</td>
              <td style={td}>{five9Cell(r)}</td></tr>
              {historyRow(r)}
            </React.Fragment>)}
            {!v.ops.length && <tr><td style={td} colSpan={6}>No one in ops is scheduled or running a task right now.</td></tr>}
          </tbody></table></div>
      </>}

      {which === 'today' && <LiveCalls tot={tot} now={now} />}

      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <div style={{ padding: '12px 16px', fontWeight: 700 }}>{which === 'today' ? 'Coming up today' : 'Scheduled tomorrow'}</div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr>{['Time', 'Person', 'Schedule', 'Cedar Park Overflow'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead><tbody>
          {v.later.map((r, i) => <tr key={i}><td style={{ ...td, whiteSpace: 'nowrap' }}>{clock(r.s)}–{clock(r.e)}</td><td style={td}><span style={{ display: 'flex', gap: 9, alignItems: 'center', fontWeight: 600 }}><Face {...r} />{r.name}</span></td><td style={td}>{shortTitle(r.title)}</td>
            <td style={td}>{r.kind === PHONES || r.kind === LSA ? <Certified v={d.overflow[r.pid]} /> : <span style={{ color: 'var(--ink-soft)' }}>—</span>}</td></tr>)}
          {!v.later.length && <tr><td style={td} colSpan={4}>No one else is scheduled{which === 'today' ? ' today' : ''}.</td></tr>}
        </tbody></table></div>

      {v.slots.length > 0 && <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <div style={{ padding: '12px 16px 4px', fontWeight: 700 }}>What to expect</div>
        <div style={{ padding: '0 16px 8px', fontSize: 12.5, color: 'var(--ink-soft)' }}>Usual calls = average inbound calls that hour on the last four {new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' })}s. Cedar Park Overflow started 12/23, so it isn't in that average yet.</div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr>{['Time', 'Phones', 'LSA chats', 'Overflow coverage', 'Usual calls'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead><tbody>
          {v.slots.map(s => { const names = (l, o) => <>{l.map(r => r.name.split(' ')[0]).join(', ') || (o ? '' : <span style={{ color: 'var(--ink-soft)' }}>—</span>)}{o > 0 && <span style={{ color: 'var(--failed)', fontWeight: 600 }}>{l.length ? ' + ' : ''}{o} open</span>}</>
            const hr = s.t % 60 === 0 || s === v.slots[0]
            return <tr key={s.t}><td style={{ ...td, padding: '7px 12px', whiteSpace: 'nowrap' }}>{clock(s.t)}</td><td style={{ ...td, padding: '7px 12px' }}>{names(s.ph, s.phOpen)}</td><td style={{ ...td, padding: '7px 12px' }}>{names(s.ls, s.lsOpen)}</td>
              <td style={{ ...td, padding: '7px 12px' }}><Pill tone={CP[s.cp][1]} title={s.cpWho.join(', ')}>{CP[s.cp][0]}</Pill></td><td style={{ ...td, padding: '7px 12px' }}>{hr ? (d.usual[Math.floor(s.t / 60)] ?? 0) : ''}</td></tr> })}
        </tbody></table></div>}

    </div>
  )
}
