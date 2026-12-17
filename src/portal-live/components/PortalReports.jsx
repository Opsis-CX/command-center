// ============================================================
//  PortalReports — Reporting for new portals (Becky 12/17), laid out like Five9's Standard Reports:
//  categories you open and close, each report with the question it answers. Run one for a date range,
//  sort any column, download CSV or print. Scheduled reports are saved now and send once email is connected.
//  Data: ov_report(client, key, start, end) → { cols: [[key, label, type]], rows: [...] }.
//  GarageCo keeps its own Reporting page; this only shows when the portal has modules turned on.
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

const TEAL = 'var(--gd, #00728A)'
const LINE = 'light-dark(#E2E8EC, #1B2C33)'
const MUTED = 'light-dark(#5B6B73, #9DB2BA)'
const SOFT = 'light-dark(#F3F6F8, #0E1E24)'
const INK = 'light-dark(#0B1A20, #E6F1F5)'
const CARD = 'light-dark(#fff, #0A181D)'
const RED = 'light-dark(#B42318, #ff9b8f)'
const S = {
  card: { background: CARD, color: INK, border: `1px solid ${LINE}`, borderRadius: 16, padding: '16px 18px', minWidth: 0 },
  btn: { border: `1px solid ${LINE}`, background: CARD, color: 'inherit', borderRadius: 10, padding: '7px 12px', fontWeight: 700, cursor: 'pointer', minHeight: 36, fontFamily: 'inherit', fontSize: 13.5 },
  pri: { border: 0, background: TEAL, color: '#fff', borderRadius: 10, padding: '7px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 36, fontFamily: 'inherit', fontSize: 13.5 },
  inp: { border: `1px solid ${LINE}`, background: CARD, color: 'inherit', borderRadius: 10, padding: '7px 10px', minHeight: 36, fontFamily: 'inherit', fontSize: 13.5 },
  th: { textAlign: 'left', fontSize: 12, color: MUTED, fontWeight: 700, padding: '8px 10px', borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap', background: SOFT, cursor: 'pointer', userSelect: 'none', position: 'sticky', top: 0 },
  td: { padding: '8px 10px', borderBottom: `1px solid ${LINE}`, fontSize: 13.5, whiteSpace: 'nowrap' },
}

// Report catalog — Five9's categories, each report with the question it answers.
const CATS = [
  ['Agent Reports', [
    ['agent_call_time', 'Agent Call Time', 'How much time did each agent spend talking, on hold and in after-call work?'],
    ['agent_dispo', 'Agent Disposition Report', 'How did each agent disposition their calls?'],
    ['agent_login', 'Agent Login / Logout', 'When did each agent log in and log out each day?'],
    ['agent_state', 'Agent State Details', 'How long was each agent Ready, on calls, in wrap-up and Not Ready?'],
    ['agent_reason', 'Agent Not Ready Reason Codes', 'Why were agents Not Ready, how often, and for how long?'],
    ['agent_occupancy', 'Agent Occupancy', 'What share of logged-in time was each agent busy with customers?'],
    ['agent_skill', 'Agent Calls by Skill', 'How many calls did each agent take in each queue, and how long did they last?'],
    ['agent_quality', 'Agent Quality Scorecard', 'How does each agent score on QA, first contact resolution, CSAT and sentiment?'],
  ]],
  ['Call Log Reports', [
    ['call_log', 'Call Log', 'What happened on every call, start to finish?'],
    ['inbound_log', 'Inbound Call Log', 'What happened on every inbound call?'],
    ['outbound_log', 'Manual Outbound Call Log', 'Which manual calls did agents place, and what happened?'],
    ['time_of_day', 'Calls by Time of Day', 'When do calls come in, and how well are they answered each hour?'],
    ['area_code', 'Calls by Area Code', 'Where are callers calling from?'],
  ]],
  ['IVR Reports', [
    ['ivr_paths', 'IVR Menu Choices', 'Which menu options do callers pick, and how many reach an agent?'],
  ]],
  ['ACD Queue Reports', [
    ['queue_qos', 'Queue Service Level (QoS)', 'What share of calls in each queue were answered within the target time?'],
    ['queue_qos_15', 'Service Level by 15-Minute Interval', 'How did service level hold up in each 15-minute interval?'],
    ['queue_qos_trend', 'Service Level Daily Trend', 'How is service level, speed of answer and abandon rate trending by day?'],
    ['queue_time', 'Queue Time Summary', 'How much time did callers spend waiting, talking and on hold in each queue?'],
  ]],
  ['Campaign Reports', [
    ['dispo_summary', 'Disposition Summary', 'What were the outcomes of the calls, and how long did each type take?'],
    ['dispo_trend', 'Disposition Trend', 'How have call outcomes changed day by day?'],
  ]],
  ['Contact Reports', [
    ['contacts', 'Contact History', 'Who called, how many times, and what happened last?'],
    ['repeat_callers', 'Repeat Callers', 'Which customers called more than once, and why?'],
  ]],
  ['DNC Reports', [
    ['dnc', 'Do-Not-Call Additions', 'Which numbers were added to the do-not-call list, and by whom?'],
  ]],
  ['Quality & Customer Reports', [
    ['qa_steps', 'QA Checklist Performance', 'Which checklist steps do agents complete or miss most?'],
    ['reason_sentiment', 'Contact Reason & Sentiment', 'Why do customers call, and how do they feel when the call ends?'],
    ['csat', 'Post-Call Survey (CSAT)', 'What did customers score each call in the survey?'],
  ]],
  ['Operational Summary', [
    ['peaks', 'Daily Peak Summary', 'What was the busiest hour each day, and how many callers waited at once?'],
    ['line_utilization', 'Line Utilization', 'How many calls were in progress at once, and how many agents were logged in?'],
  ]],
]
const ALL = CATS.flatMap(([cat, list]) => list.map(([key, name, q]) => ({ key, name, q, cat })))
const BY = Object.fromEntries(ALL.map(r => [r.key, r]))

const hms = s => {
  if (s == null) return '—'
  s = Math.round(Number(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`
}
const show = (v, t) => {
  if (v == null || v === '') return '—'
  if (t === 't') return hms(v)
  if (t === 'p') return `${v}%`
  if (t === 'd') return Number(v).toFixed(2)
  if (t === 'n') return Number(v).toLocaleString()
  return String(v)
}
const iso = d => d.toISOString().slice(0, 10)
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d) }

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}

function Chevron({ open }) {
  return <span style={{ display: 'inline-block', width: 14, transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .15s', color: MUTED }}>▸</span>
}

// ---------------- one report: run, sort, export ----------------
function ReportRun({ clientId, rep, start0, end0, onBack, onSchedule }) {
  const [start, setStart] = useState(start0)
  const [end, setEnd] = useState(end0)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sort, setSort] = useState(null)
  const [asc, setAsc] = useState(false)
  const [limit, setLimit] = useState(200)
  const [filter, setFilter] = useState('')

  const run = async () => {
    setBusy(true); setErr('')
    try {
      const d = await rpc('ov_report', { p_client: clientId, p_key: rep.key, p_start: start, p_end: end })
      setData(d); setSort(null); setLimit(200)
      rpc('ov_report_log', { p_client: clientId, p_key: rep.key, p_start: start, p_end: end, p_rows: (d?.rows || []).length }).catch(() => {})
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  useEffect(() => { run() }, [rep.key]) // eslint-disable-line

  const cols = data?.cols || []
  const rows = useMemo(() => {
    let r = data?.rows || []
    if (filter.trim()) { const f = filter.trim().toLowerCase(); r = r.filter(x => cols.some(([k]) => String(x[k] ?? '').toLowerCase().includes(f))) }
    if (!sort) return r
    const t = (cols.find(c => c[0] === sort) || [])[2]
    return [...r].sort((a, b) => {
      let x = a[sort], y = b[sort]
      if (x == null) return 1; if (y == null) return -1
      if (t) { x = Number(x); y = Number(y) } else { x = String(x).toLowerCase(); y = String(y).toLowerCase() }
      return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1)
    })
  }, [data, sort, asc, filter]) // eslint-disable-line

  const totals = useMemo(() => {
    const out = {}; let any = false
    cols.forEach(([k, , t]) => { if (t === 'n' || t === 't') { out[k] = rows.reduce((s, r) => s + (Number(r[k]) || 0), 0); any = true } })
    return any && rows.length > 1 ? out : null
  }, [rows, cols])

  const csv = () => {
    const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const lines = [cols.map(c => esc(c[1])).join(',')].concat(rows.map(r => cols.map(([k, , t]) => esc(t === 't' && r[k] != null ? hms(r[k]) : r[k])).join(',')))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
    a.download = `${rep.name.replace(/[^A-Za-z0-9 ]/g, '').replace(/ +/g, '-')}_${start}_to_${end}.csv`
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  const clickSort = k => { if (sort === k) setAsc(!asc); else { setSort(k); setAsc(!(cols.find(c => c[0] === k) || [])[2]) } }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={S.card}>
        <button style={{ ...S.btn, minHeight: 30, padding: '3px 10px', marginBottom: 10 }} onClick={onBack}>← All reports</button>
        <div style={{ fontSize: 12, color: MUTED, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em' }}>{rep.cat}</div>
        <h2 style={{ margin: '2px 0 2px', fontSize: 20 }}>{rep.name}</h2>
        <p style={{ margin: 0, color: MUTED, fontSize: 14 }}>{rep.q}</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 14 }}>
          <label style={{ fontSize: 13, color: MUTED }}>From <input type="date" style={S.inp} value={start} max={end} onChange={e => setStart(e.target.value)} /></label>
          <label style={{ fontSize: 13, color: MUTED }}>To <input type="date" style={S.inp} value={end} min={start} onChange={e => setEnd(e.target.value)} /></label>
          {[['Today', 0], ['7 days', 6], ['30 days', 29]].map(([l, n]) => (
            <button key={l} style={S.btn} onClick={() => { setStart(daysAgo(n)); setEnd(daysAgo(0)) }}>{l}</button>
          ))}
          <button style={S.pri} onClick={run} disabled={busy}>{busy ? 'Running…' : 'Run report'}</button>
          <span style={{ flex: 1 }} />
          <button style={S.btn} onClick={csv} disabled={!rows.length}>Download CSV</button>
          <button style={S.btn} onClick={() => window.print()} disabled={!rows.length}>Print</button>
          <button style={S.btn} onClick={() => onSchedule(rep.key)}>Schedule…</button>
        </div>
      </div>

      <div style={S.card}>
        {err ? <div style={{ color: RED, fontWeight: 700 }}>{err}</div>
          : !data ? <div style={{ color: MUTED }}>Running…</div>
          : <>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
              <b>{rows.length.toLocaleString()} row{rows.length === 1 ? '' : 's'}</b>
              <span style={{ color: MUTED, fontSize: 13 }}>Click a column header to sort.</span>
              <span style={{ flex: 1 }} />
              <input style={{ ...S.inp, width: 220 }} placeholder="Filter rows…" value={filter} onChange={e => setFilter(e.target.value)} />
            </div>
            {!rows.length ? <div style={{ color: MUTED, padding: '18px 0' }}>No data for these dates.</div> : (
              <div style={{ overflow: 'auto', maxHeight: '64vh', border: `1px solid ${LINE}`, borderRadius: 12 }}>
                <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                  <thead><tr>{cols.map(([k, l, t]) => (
                    <th key={k} style={{ ...S.th, textAlign: t ? 'right' : 'left' }} onClick={() => clickSort(k)}>
                      {l} <span style={{ opacity: sort === k ? 1 : 0.35 }}>{sort === k ? (asc ? '▲' : '▼') : '↕'}</span>
                    </th>))}</tr></thead>
                  <tbody>
                    {rows.slice(0, limit).map((r, i) => (
                      <tr key={i}>{cols.map(([k, , t]) => <td key={k} style={{ ...S.td, textAlign: t ? 'right' : 'left', fontVariantNumeric: t ? 'tabular-nums' : undefined }}>{show(r[k], t)}</td>)}</tr>
                    ))}
                    {totals && (
                      <tr style={{ background: SOFT, fontWeight: 800 }}>{cols.map(([k, , t], i) => (
                        <td key={k} style={{ ...S.td, textAlign: t ? 'right' : 'left' }}>{i === 0 ? 'Total' : k in totals ? show(totals[k], t) : ''}</td>))}</tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > limit && <div style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center' }}>
              <span style={{ color: MUTED, fontSize: 13 }}>Showing {limit.toLocaleString()} of {rows.length.toLocaleString()}. The CSV has every row.</span>
              <button style={S.btn} onClick={() => setLimit(limit + 500)}>Show more</button>
            </div>}
          </>}
      </div>
    </div>
  )
}

// ---------------- scheduled reports ----------------
function Scheduled({ clientId, preset, onClear }) {
  const [list, setList] = useState(null)
  const [rep, setRep] = useState(preset || ALL[0].key)
  const [every, setEvery] = useState('weekly')
  const [to, setTo] = useState('')
  const [days, setDays] = useState(7)
  const [err, setErr] = useState('')
  const load = () => rpc('ov_report_schedule', { p_client: clientId, p_action: 'list' }).then(setList).catch(e => setErr(e.message))
  useEffect(() => { load() }, []) // eslint-disable-line
  useEffect(() => { if (preset) setRep(preset) }, [preset])
  const add = async () => {
    setErr('')
    try { setList(await rpc('ov_report_schedule', { p_client: clientId, p_action: 'add', p_report: rep, p_every: every, p_to: to, p_days: Number(days) })); setTo(''); onClear() }
    catch (e) { setErr(e.message) }
  }
  const remove = async id => { try { setList(await rpc('ov_report_schedule', { p_client: clientId, p_action: 'remove', p_id: id })) } catch (e) { setErr(e.message) } }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={S.card}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Schedule a report</h3>
        <p style={{ margin: '4px 0 12px', color: MUTED, fontSize: 13.5 }}>Pick a report, how often it runs, and who gets it. Each run covers the days you choose, ending the day before it sends.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select style={{ ...S.inp, minWidth: 260 }} value={rep} onChange={e => setRep(e.target.value)}>
            {CATS.map(([cat, list]) => <optgroup key={cat} label={cat}>{list.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</optgroup>)}
          </select>
          <select style={S.inp} value={every} onChange={e => setEvery(e.target.value)}>
            <option value="daily">Every day</option><option value="weekly">Every Monday</option><option value="monthly">1st of the month</option>
          </select>
          <label style={{ fontSize: 13, color: MUTED }}>Covering <input type="number" min={1} max={92} style={{ ...S.inp, width: 70 }} value={days} onChange={e => setDays(e.target.value)} /> days</label>
          <input style={{ ...S.inp, minWidth: 260, flex: 1 }} placeholder="Email(s), separated by commas" value={to} onChange={e => setTo(e.target.value)} />
          <button style={S.pri} onClick={add}>Save schedule</button>
        </div>
        {err && <div style={{ color: RED, marginTop: 8, fontWeight: 700 }}>{err}</div>}
        <div style={{ marginTop: 10, color: RED, fontSize: 13, fontWeight: 700 }}>Awaiting email connection to complete — schedules are saved and will start sending once email is connected.</div>
      </div>
      <div style={S.card}>
        <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>Scheduled reports</h3>
        {!list ? <div style={{ color: MUTED }}>Loading…</div> : !list.length ? <div style={{ color: MUTED }}>Nothing scheduled yet.</div> : (
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr>{['Report', 'How often', 'Covers', 'Sends to', 'Created by', ''].map(h => <th key={h} style={{ ...S.th, cursor: 'default', position: 'static' }}>{h}</th>)}</tr></thead>
            <tbody>{list.map(s => (
              <tr key={s.id}>
                <td style={S.td}><b>{BY[s.report]?.name || s.report}</b></td>
                <td style={S.td}>{{ daily: 'Every day', weekly: 'Every Monday', monthly: '1st of the month' }[s.every] || s.every}</td>
                <td style={S.td}>{s.days} days</td>
                <td style={{ ...S.td, whiteSpace: 'normal' }}>{s.to}</td>
                <td style={S.td}>{s.by || '—'}</td>
                <td style={{ ...S.td, textAlign: 'right' }}><button style={{ ...S.btn, minHeight: 28, padding: '2px 10px' }} onClick={() => remove(s.id)}>Remove</button></td>
              </tr>))}</tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function Recent({ clientId, onOpen }) {
  const [list, setList] = useState(null)
  useEffect(() => { rpc('ov_report_recent', { p_client: clientId }).then(setList).catch(() => setList([])) }, [clientId])
  return (
    <div style={S.card}>
      <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>Recently run</h3>
      {!list ? <div style={{ color: MUTED }}>Loading…</div> : !list.length ? <div style={{ color: MUTED }}>No reports run yet. Open one from Standard Reports.</div> : (
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr>{['Report', 'Dates', 'Rows', 'Run by', 'When'].map(h => <th key={h} style={{ ...S.th, cursor: 'default', position: 'static' }}>{h}</th>)}</tr></thead>
          <tbody>{list.map((r, i) => (
            <tr key={i} style={{ cursor: 'pointer' }} onClick={() => BY[r.report] && onOpen(r.report, r.start, r.end)}>
              <td style={S.td}><b style={{ color: TEAL }}>{BY[r.report]?.name || r.report}</b></td>
              <td style={S.td}>{r.start} → {r.end}</td>
              <td style={{ ...S.td, textAlign: 'right' }}>{Number(r.rows || 0).toLocaleString()}</td>
              <td style={S.td}>{r.by || '—'}</td>
              <td style={S.td}>{new Date(r.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
            </tr>))}</tbody>
        </table>
      )}
    </div>
  )
}

// ---------------- page ----------------
export default function PortalReports({ clientId, start, end }) {
  const [tab, setTab] = useState('standard')
  const [open, setOpen] = useState(() => Object.fromEntries(CATS.map(([c], i) => [c, i < 2])))
  const [q, setQ] = useState('')
  const [run, setRun] = useState(null) // { key, start, end }
  const [schedFor, setSchedFor] = useState(null)
  const s0 = start || daysAgo(6), e0 = end || daysAgo(0)

  const match = r => !q.trim() || `${r[1]} ${r[2]}`.toLowerCase().includes(q.trim().toLowerCase())
  const tabs = [['standard', 'Standard Reports'], ['scheduled', 'Scheduled Reports'], ['recent', 'Recent Reports']]

  return (
    <div style={{ display: 'grid', gap: 14, color: INK }}>
      <div style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${LINE}` }}>
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => { setTab(k); setRun(null) }}
            style={{ border: 0, background: 'none', color: tab === k ? TEAL : MUTED, fontWeight: 800, fontSize: 14.5, padding: '10px 14px', cursor: 'pointer', fontFamily: 'inherit', borderBottom: `3px solid ${tab === k ? TEAL : 'transparent'}`, marginBottom: -1 }}>{l}</button>
        ))}
      </div>

      {tab === 'scheduled' ? <Scheduled clientId={clientId} preset={schedFor} onClear={() => setSchedFor(null)} />
        : tab === 'recent' && !run ? <Recent clientId={clientId} onOpen={(key, a, b) => setRun({ key, start: a, end: b })} />
        : run ? <ReportRun key={run.key + run.start + run.end} clientId={clientId} rep={BY[run.key]} start0={run.start} end0={run.end}
            onBack={() => setRun(null)} onSchedule={k => { setSchedFor(k); setRun(null); setTab('scheduled') }} />
        : (
          <div style={S.card}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
              <input style={{ ...S.inp, minWidth: 280, flex: 1, maxWidth: 420 }} placeholder="Search reports…" value={q} onChange={e => setQ(e.target.value)} />
              <span style={{ flex: 1 }} />
              <button style={S.btn} onClick={() => setOpen(Object.fromEntries(CATS.map(([c]) => [c, true])))}>Expand all</button>
              <button style={S.btn} onClick={() => setOpen(Object.fromEntries(CATS.map(([c]) => [c, false])))}>Collapse all</button>
            </div>
            {CATS.map(([cat, list]) => {
              const shown = list.filter(match)
              if (!shown.length) return null
              const isOpen = q.trim() ? true : open[cat]
              return (
                <div key={cat} style={{ borderTop: `1px solid ${LINE}` }}>
                  <button onClick={() => setOpen({ ...open, [cat]: !open[cat] })}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', border: 0, background: 'none', color: 'inherit', padding: '12px 4px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 15, fontWeight: 800, textAlign: 'left' }}>
                    <Chevron open={isOpen} />{cat}<span style={{ color: MUTED, fontWeight: 600, fontSize: 13 }}>({shown.length})</span>
                  </button>
                  {isOpen && (
                    <div style={{ paddingBottom: 8 }}>
                      {shown.map(([key, name, question]) => (
                        <div key={key} onClick={() => setRun({ key, start: s0, end: e0 })}
                          style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 320px) 1fr auto', gap: 14, alignItems: 'center', padding: '9px 10px 9px 26px', borderRadius: 10, cursor: 'pointer' }}
                          onMouseEnter={e => { e.currentTarget.style.background = SOFT }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>
                          <span style={{ color: TEAL, fontWeight: 700, fontSize: 14 }}>{name}</span>
                          <span style={{ color: MUTED, fontSize: 13.5 }}>{question}</span>
                          <span style={{ color: MUTED, fontSize: 13 }}>Run ›</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
    </div>
  )
}
