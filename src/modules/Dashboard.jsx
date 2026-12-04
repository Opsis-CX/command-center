import { useEffect, useMemo, useState, useCallback, useRef, Fragment } from 'react'
import { useNavigate } from 'react-router-dom'
import { notifyChannelAdded } from '../lib/notify'
import { supabase } from '../lib/supabase'
import { useTerms } from '../lib/terms'

// ============================================================
// DASHBOARD (redesign 2026-11-04)
//   Tabs:  Overview (all permitted clients/projects — Owners + "Overview" checkbox)
//          Client / Project (pick a client, then a project — only the ones they may see)
//   Views: Operations · Staffing · Schedule · Activity (each its own checkbox)
// All numbers come from the dash_* database functions, which only ever return what the
// signed-in person may see (scope, views, and which employees: Owners all; Administrators
// agents + internal staff in scope; others agents in scope; plus people who report to them).
// Personal items (walk reminder, my intervals, unread) live on My Profile, not here.
// ============================================================

const CSS = `
.db-wrap { max-width: 1320px; }
.db-head { display: flex; align-items: flex-start; gap: 16px; margin-bottom: 18px; flex-wrap: wrap; }
.db-head h1 { margin: 0; font-size: 24px; font-weight: 800; }
.db-head p { margin: 2px 0 0; color: var(--ink-soft); font-size: 13.5px; }
.db-pills { display: inline-flex; background: var(--surface); border: 1px solid var(--line); border-radius: 999px; padding: 3px; gap: 2px; }
.db-pill { border: 0; background: transparent; border-radius: 999px; padding: 7px 18px; font: inherit; font-size: 13.5px; font-weight: 700; color: var(--ink); cursor: pointer; white-space: nowrap; }
.db-pill.on { background: var(--accent); color: var(--accent-ink); }
.db-views { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 16px 0 20px; }
.db-view { display: inline-flex; align-items: center; gap: 7px; border: 1px solid var(--line); background: var(--surface); border-radius: 999px; padding: 7px 15px; font: inherit; font-size: 13px; font-weight: 700; color: var(--ink); cursor: pointer; }
.db-view.on { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.db-sel { border: 1px solid var(--line); background: var(--surface); color: var(--ink); border-radius: 10px; padding: 8px 12px; font: inherit; font-size: 13.5px; font-weight: 600; min-width: 170px; }
.db-grid4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; margin-bottom: 16px; }
@media (max-width: 1050px) { .db-grid4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.db-kpi { background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 18px 18px; display: flex; gap: 14px; align-items: center; }
.db-kpi-ic { width: 46px; height: 46px; border-radius: 12px; display: grid; place-items: center; background: var(--accent-bg); color: var(--accent); flex: none; }
.db-kpi-v { font-size: 26px; font-weight: 800; line-height: 1.1; }
.db-kpi-l { font-size: 13px; font-weight: 600; color: var(--ink); margin-top: 2px; }
.db-kpi-d { font-size: 12px; font-weight: 700; margin-top: 3px; }
.db-card { background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 18px 20px; margin-bottom: 16px; min-width: 0; }
.db-card h3 { margin: 0 0 14px; font-size: 15px; font-weight: 800; display: flex; align-items: center; gap: 8px; }
.db-card h3 small { font-size: 12.5px; color: var(--ink-soft); font-weight: 500; }
.db-split { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 16px; }
@media (max-width: 1050px) { .db-split { grid-template-columns: 1fr; } }
.db-bar { display: grid; grid-template-columns: 92px 1fr 46px; align-items: center; gap: 12px; padding: 6px 0; font-size: 13px; }
.db-bar-track { height: 9px; background: var(--canvas); border-radius: 999px; overflow: hidden; }
.db-bar-fill { height: 100%; border-radius: 999px; }
.db-tbl { width: 100%; border-collapse: collapse; font-size: 13.5px; }
.db-tbl th { text-align: left; font-size: 12px; font-weight: 700; color: var(--ink-soft); padding: 9px 10px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.db-tbl td { padding: 11px 10px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.db-tbl tr.sub td { background: var(--canvas); font-size: 13px; }
.db-tbl tr.sub td:first-child { padding-left: 36px; color: var(--ink-soft); }
.db-tbl tr.tot td { font-weight: 800; background: color-mix(in srgb, var(--accent) 7%, var(--surface)); }
.db-tbl .num { text-align: right; font-variant-numeric: tabular-nums; }
.db-exp { border: 0; background: transparent; cursor: pointer; font: inherit; font-weight: 700; color: var(--ink); display: inline-flex; align-items: center; gap: 8px; padding: 0; }
.db-chev { width: 16px; display: inline-block; transition: transform .15s; color: var(--ink-soft); }
.db-badge { display: inline-block; min-width: 44px; text-align: center; font-weight: 800; font-size: 12.5px; padding: 3px 9px; border-radius: 999px; }
.db-att { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 13px; }
.db-att:last-child { border-bottom: 0; }
.db-empty { color: var(--ink-soft); font-size: 13.5px; padding: 18px 0; text-align: center; }
.db-cell { border-radius: 8px; padding: 6px 4px; text-align: center; font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums; }
.db-person { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--line); }
.db-av { width: 34px; height: 34px; border-radius: 50%; background: var(--accent-bg); color: var(--accent); display: grid; place-items: center; font-weight: 800; font-size: 12.5px; overflow: hidden; flex: none; }
.db-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.db-tbl-wrap { overflow-x: auto; }
`

// ---- small helpers ----
// color cutoffs come from Configuration → Dashboard (defaults 85 / 70)
const TH = { good: 85, warn: 70 }
const tone = (pct) => pct == null ? ['var(--canvas)', 'var(--ink-soft)'] : pct >= TH.good ? ['#DCFCE7', '#166534'] : pct >= TH.warn ? ['#FEF3C7', '#92400E'] : ['#FEE2E2', '#991B1B']
const barColor = (pct) => pct == null ? 'var(--line)' : pct >= TH.good ? '#16A34A' : pct >= TH.warn ? '#EAB308' : '#DC2626'
const Pct = ({ v }) => { const [bg, fg] = tone(v); return <span className="db-badge" style={{ background: bg, color: fg }}>{v == null ? '—' : `${v}%`}</span> }
const fmtDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })
const fmtDayParts = (d) => { const x = new Date(d + 'T12:00:00'); return [x.toLocaleDateString('en-US', { weekday: 'short' }), x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })] }
const fmtTime = (t) => { if (!t) return ''; const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const todayET = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA') }
const initials = (n) => (n || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()

// line icons (24×24, currentColor)
const I = {
  eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6', clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 6v6l4 2',
  ops: 'M3 3v18h18M8 16v-5M13 16V8M18 16v-3', staff: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  sched: 'M3 5h18v16H3zM16 3v4M8 3v4M3 10h18', act: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', fill: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  open: 'M3 5h18v16H3zM3 10h18M12 14v4M10 16h4', agents: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', cert: 'M12 2l7 4v6c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4',
  on: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 6v6l4 2', warn: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
  cal: 'M3 5h18v16H3zM16 3v4M8 3v4', search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3', chev: 'M9 18l6-6-6-6',
}
const Ico = ({ d, size = 20 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>

function Delta({ now, prev, unit = '', goodUp = true }) {
  if (now == null || prev == null) return null
  const diff = Number(now) - Number(prev)
  if (!diff) return <div className="db-kpi-d" style={{ color: 'var(--ink-soft)' }}>No change vs. prior period</div>
  const good = goodUp ? diff > 0 : diff < 0
  return <div className="db-kpi-d" style={{ color: good ? '#16A34A' : '#DC2626' }}>{diff > 0 ? '↑' : '↓'} {diff > 0 ? '+' : ''}{diff}{unit} vs. prior period</div>
}
function Kpi({ icon, value, label, children }) {
  return (
    <div className="db-kpi">
      <div className="db-kpi-ic"><Ico d={icon} size={22} /></div>
      <div style={{ minWidth: 0 }}><div className="db-kpi-v">{value ?? '—'}</div><div className="db-kpi-l">{label}</div>{children}</div>
    </div>
  )
}
const Loading = () => <div className="db-card"><div className="db-empty">Loading…</div></div>
const Err = ({ msg }) => <div className="db-card"><div className="db-empty" style={{ color: '#B91C1C' }}>{/not allowed/i.test(msg) ? "You don't have access to this view." : msg}</div></div>

// ============================================================
// part (Brittney 12/1, staging): the Schedule page shows this dashboard inside its tabs.
//   'staffing' → Schedule → Staffing tab: no page title, no Who's on view, plus the extra views the Schedule page
//                passes in (Fill rate, Insights) so everything about staffing is one page.
//   'whos_on'  → Schedule → Who's On tab: only the Who's on view.
export default function Dashboard({ part, extraViews = [], initialView, fallback = null }) {
  const T = useTerms()
  const [scope, setScope] = useState(null)
  const [tab, setTab] = useState(null)            // 'overview' | 'client'
  const [view, setView] = useState(null)          // 'operations' | 'staffing' | 'schedule' | 'activity'
  const [clientId, setClientId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [days, setDays] = useState(7)
  const [from, setFrom] = useState(todayET())
  const [actQ, setActQ] = useState('')   // "View tasks / activity" from Team Attendance pre-fills Activity search

  const [flags, setFlags] = useState({ nudge: true, open: true })   // Configuration → Alerts on/off
  const [, setSettingsTick] = useState(0)
  useEffect(() => {
    supabase.rpc('dash_settings').then(({ data }) => {
      if (!data) return
      TH.good = data.good_pct ?? 85; TH.warn = data.warn_pct ?? 70
      if (data.default_days) setDays(data.default_days)
      setSettingsTick(t => t + 1)
    })
  }, [])
  useEffect(() => { supabase.rpc('dash_alert_flags').then(({ data }) => { if (data) setFlags(data) }) }, [])
  useEffect(() => {
    supabase.rpc('dash_scope').then(({ data }) => {
      const s = data || {}
      setScope(s)
      const t = s.overview ? 'overview' : s.client_tab ? 'client' : null
      setTab(t)
      const keys = part === 'whos_on' ? ['whos_on'] : ['operations', 'staffing', 'schedule', 'activity']
      const avail = [...(t ? keys.filter(v => s.views?.[v]) : []), ...(part === 'staffing' ? extraViews.map(x => x.key) : [])]
      setView(avail.includes(initialView) ? initialView : (avail[0] || null))
      if (!s.overview && s.clients?.length) setClientId(s.clients[0].id)
    })
  }, [])

  if (!scope) return <div className="db-wrap"><style>{CSS}</style><p className="page-sub">Loading dashboard…</p></div>
  const extra = extraViews.find(x => x.key === view)
  if ((!view || (!tab && !extra)) && fallback) return fallback
  if (!view || (!tab && !extra)) return (
    <div className="db-wrap"><style>{CSS}</style>
      <div className="db-card"><div className="db-empty">The Dashboard isn't part of your access yet. Ask an administrator if you need it.</div></div>
    </div>
  )
  const client = scope.clients?.find(c => c.id === clientId)
  const filter = tab === 'overview' ? { c: null, p: null } : { c: clientId || null, p: projectId || null }
  const VIEWS = [
    ...[['operations', 'Operations', I.ops], ['staffing', 'Staffing', I.staff], ['schedule', part ? 'Coverage' : 'Schedule', I.sched], ['activity', 'Activity', I.act], ['whos_on', "Who's on", I.eye]]
      .filter(([k]) => tab && scope.views?.[k] && !(part === 'staffing' && k === 'whos_on')),
    ...(part === 'staffing' ? extraViews.map(x => [x.key, x.label, x.icon || I.ops]) : []),
  ]
  const embedded = !!part

  return (
    <div className="db-wrap">
      <style>{CSS}</style>
      <div className="db-head">
        <div style={{ flex: 1, minWidth: 260 }}>
          {!embedded && <h1>Dashboard</h1>}
          <p>{extra ? extra.sub : tab === 'overview' ? `Organization overview across all your ${T.clients.toLowerCase()} and ${T.projects.toLowerCase()}.` : `Everything for one ${T.client.toLowerCase()} — or one ${T.project.toLowerCase()}.`}</p>
        </div>
        {(view === 'operations' || view === 'schedule') && (
          <select className="db-sel" style={{ minWidth: 150 }} value={days} onChange={e => setDays(Number(e.target.value))} aria-label="Date range">
            <option value={7}>Next 7 days</option><option value={14}>Next 14 days</option>
          </select>
        )}
      </div>

      {!extra && <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div className="db-pills" role="tablist">
          {scope.overview && <button role="tab" className={'db-pill' + (tab === 'overview' ? ' on' : '')} onClick={() => setTab('overview')}>Overview</button>}
          {scope.client_tab && (scope.clients || []).length > 0 && <button role="tab" className={'db-pill' + (tab === 'client' ? ' on' : '')}
            onClick={() => { setTab('client'); if (!clientId && scope.clients?.length) setClientId(scope.clients[0].id) }}>{T.client} / {T.project}</button>}
        </div>
        {tab === 'client' && (
          <>
            <select className="db-sel" value={clientId} onChange={e => { setClientId(e.target.value); setProjectId('') }} aria-label={T.client}>
              {(scope.clients || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="db-sel" value={projectId} onChange={e => setProjectId(e.target.value)} aria-label={T.project}>
              <option value="">All {T.projects.toLowerCase()}</option>
              {(client?.projects || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </>
        )}
      </div>}

      {part !== 'whos_on' && VIEWS.length > 1 && <div className="db-views">
        <span className="page-sub" style={{ fontSize: 13, marginRight: 4 }}>View:</span>
        {VIEWS.map(([k, l, ic]) => <button key={k} className={'db-view' + (view === k ? ' on' : '')} onClick={() => setView(k)}><Ico d={ic} size={16} />{l}</button>)}
      </div>}
      {extra && extra.render()}

      {view === 'operations' && <Operations key={`o${tab}${filter.c}${filter.p}${days}`} f={filter} days={days} from={from} T={T} overview={tab === 'overview'} />}
      {view === 'staffing' && <Staffing key={`s${tab}${filter.c}${filter.p}`} f={filter} T={T} canNudge={!!scope.nudge && flags.nudge !== false} canCheck={!!scope.checkin}
        onViewActivity={scope.views?.activity ? (name) => { setActQ(name); setView('activity') } : null} />}
      {view === 'schedule' && <Schedule key={`c${tab}${filter.c}${filter.p}`} f={filter} days={days} from={from} setFrom={setFrom} T={T} canNudge={!!scope.alert_open && flags.open !== false} />}
      {view === 'whos_on' && <WhosOn key={`w${tab}${filter.c}${filter.p}`} f={filter} T={T} canNudge={!!scope.nudge && flags.nudge !== false} canCheck={!!scope.checkin}
        canTimeEdit={!!scope.time_edit} canTimeStop={!!scope.time_stop} canTimeDelete={!!scope.time_delete} overview={tab === 'overview'} />}
      {view === 'activity' && <Activity key={`a${tab}${filter.c}${filter.p}${actQ}`} f={filter} T={T} overview={tab === 'overview'} scope={scope} initialQ={actQ} />}
    </div>
  )
}

function useRpc(fn, args) {
  const [state, setState] = useState({ data: null, err: '' })
  const key = JSON.stringify(args)
  useEffect(() => {
    let alive = true
    setState({ data: null, err: '' })
    supabase.rpc(fn, args).then(({ data, error }) => { if (alive) setState({ data, err: error ? error.message : '' }) })
    return () => { alive = false }
  }, [fn, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return state
}

// Expandable client → project table rows
function useOpen() { const [open, setOpen] = useState({}); return [open, (id) => setOpen(o => ({ ...o, [id]: !o[id] }))] }

// ---------------------------- OPERATIONS ----------------------------
function Operations({ f, days, from, T, overview }) {
  const { data, err } = useRpc('dash_operations', { p_client: f.c, p_project: f.p, p_from: from, p_days: days })
  const [open, toggle] = useOpen()
  const navigate = useNavigate()
  if (err) return <Err msg={err} />
  if (!data) return <Loading />
  const k = data.kpis || {}
  const rows = data.rows || []
  return (
    <>
      <div className="db-grid4">
        <Kpi icon={I.fill} value={k.fill_rate != null ? `${k.fill_rate}%` : '—'} label="Overall fill rate"><Delta now={k.fill_rate} prev={k.fill_rate_prev} unit="%" /></Kpi>
        <Kpi icon={I.open} value={(k.open_spots ?? 0).toLocaleString()} label="Open spots to fill"><Delta now={k.open_spots} prev={k.open_spots_prev} goodUp={false} /></Kpi>
        <Kpi icon={I.agents} value={k.active_agents ?? 0} label="Active agents"><Delta now={k.active_agents} prev={k.active_agents_prev} /></Kpi>
        <Kpi icon={I.cert} value={k.certs_week ?? 0} label="Agent certifications"><div className="db-kpi-d" style={{ color: 'var(--ink-soft)' }}>passed in the last 7 days</div></Kpi>
      </div>

      <div className="db-split">
        <div className="db-card">
          <h3><Ico d={I.ops} size={18} />Fill rate — next {days} days <small>{overview ? `(all ${T.clients.toLowerCase()} & ${T.projects.toLowerCase()})` : ''}</small></h3>
          {(data.daily || []).every(d => !d.spots) ? <div className="db-empty">No intervals scheduled in this range.</div>
            : (data.daily || []).map(d => (
              <div key={d.date} className="db-bar">
                <span style={{ fontWeight: 600 }}>{fmtDay(d.date)}</span>
                <span className="db-bar-track"><span className="db-bar-fill" style={{ display: 'block', width: `${d.pct || 0}%`, background: barColor(d.pct) }} /></span>
                <span className="num" style={{ fontWeight: 700, textAlign: 'right' }}>{d.pct == null ? '—' : `${d.pct}%`}</span>
              </div>
            ))}
        </div>
        <div className="db-card">
          <h3><span style={{ color: '#D97706', display: 'inline-flex' }}><Ico d={I.warn} size={18} /></span>Needs attention <small>({(data.attention || []).length})</small></h3>
          {(data.attention || []).length === 0 ? <div className="db-empty">Nothing needs attention — nice. 🎉</div>
            : data.attention.map((a, i) => (
              <div key={i} className="db-att">
                <span style={{ color: '#DC2626', marginTop: 1 }}><Ico d={I.warn} size={16} /></span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>{a.client}{a.project ? ` – ${a.project}` : ''}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}><b style={{ color: '#DC2626' }}>{a.pct}%</b> fill rate ({fmtDay(a.date)}) · {a.open} open spot{a.open === 1 ? '' : 's'}</div>
                </div>
              </div>
            ))}
          {(data.attention || []).length > 0 && <button className="btn btn-ghost" style={{ marginTop: 10, fontSize: 12.5 }} onClick={() => navigate('/insights')}>Open schedule insights →</button>}
        </div>
      </div>

      <div className="db-card">
        <h3><Ico d={I.staff} size={18} />{T.client} &amp; {T.project} performance</h3>
        {rows.length === 0 ? <div className="db-empty">No scheduled work in this range.</div> : (
          <div className="db-tbl-wrap"><table className="db-tbl">
            <thead><tr><th>{T.client}</th><th className="num">{T.projects}</th><th className="num">Fill rate</th><th className="num">Open spots</th><th className="num">Active agents</th><th className="num">Spots scheduled</th></tr></thead>
            <tbody>
              {rows.map(r => {
                const id = r.client_id || 'internal', isOpen = open[id]
                return (
                  <Fragment key={id}>
                    <tr>
                      <td><button className="db-exp" onClick={() => toggle(id)} aria-expanded={!!isOpen}><span className="db-chev" style={{ transform: isOpen ? 'rotate(90deg)' : 'none' }}><Ico d={I.chev} size={15} /></span>{r.client}</button></td>
                      <td className="num">{(r.projects || []).length}</td><td className="num"><Pct v={r.pct} /></td>
                      <td className="num">{(r.open ?? 0).toLocaleString()}</td><td className="num">{r.agents ?? 0}</td><td className="num">{(r.spots ?? 0).toLocaleString()}</td>
                    </tr>
                    {isOpen && (r.projects || []).map(p => (
                      <tr key={id + (p.project_id || 'none')} className="sub">
                        <td>{p.name}</td><td className="num">—</td><td className="num"><Pct v={p.pct} /></td>
                        <td className="num">{(p.open ?? 0).toLocaleString()}</td><td className="num">{p.agents ?? 0}</td><td className="num">{(p.spots ?? 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  )
}

// ---------------------------- STAFFING ----------------------------
function Donut({ parts }) {
  const total = parts.reduce((s, p) => s + p.v, 0) || 1
  let acc = 0
  const stops = parts.map(p => { const a = acc; acc += p.v / total * 100; return `${p.c} ${a}% ${acc}%` }).join(', ')
  return (
    <div style={{ width: 170, height: 170, borderRadius: '50%', background: `conic-gradient(${stops})`, display: 'grid', placeItems: 'center', flex: 'none' }}>
      <div style={{ width: 118, height: 118, borderRadius: '50%', background: 'var(--surface)', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <div><div style={{ fontSize: 30, fontWeight: 800, lineHeight: 1 }}>{parts.reduce((s, p) => s + p.v, 0)}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600, marginTop: 4 }}>Total staff</div></div>
      </div>
    </div>
  )
}
function Staffing({ f, T, canNudge, canCheck, onViewActivity }) {
  const { data, err } = useRpc('dash_staffing', { p_client: f.c, p_project: f.p })
  const [open, toggle] = useOpen()
  if (err) return <Err msg={err} />
  if (!data) return <Loading />
  const t = data.totals || {}
  const parts = [{ l: 'Agents', v: t.agents || 0, c: 'var(--accent)' }, ...(data.can_internal ? [{ l: 'Internal', v: t.internal || 0, c: '#94A3B8' }] : [])]
  return (
    <>
      <div className="db-grid4">
        <Kpi icon={I.staff} value={t.total ?? 0} label="Total staff" />
        <Kpi icon={I.agents} value={t.agents ?? 0} label="Agents" />
        {data.can_internal ? <Kpi icon={I.staff} value={t.internal ?? 0} label="Internal staff" /> : <Kpi icon={I.open} value={t.open_spots ?? 0} label="Open spots (next 7 days)" />}
        <Kpi icon={I.on} value={t.on_now ?? 0} label="On now"><div className="db-kpi-d" style={{ color: '#16A34A' }}>● checked in right now</div></Kpi>
      </div>
      <div className="db-split" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.7fr)' }}>
        <div className="db-card">
          <h3>Staff by type</h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 22, flexWrap: 'wrap' }}>
            <Donut parts={parts} />
            <div style={{ display: 'grid', gap: 10, fontSize: 13.5 }}>
              {parts.map(p => <div key={p.l} style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span className="db-dot" style={{ background: p.c, width: 10, height: 10 }} /><b>{p.l}</b> {p.v} <span className="page-sub">({Math.round(p.v / ((t.total || 1)) * 100)}%)</span></div>)}
              {!data.can_internal && <div className="page-sub" style={{ fontSize: 12, maxWidth: 200 }}>Internal staff aren't shown at your access level.</div>}
            </div>
          </div>
        </div>
        <div className="db-card">
          <h3>Staffing by {T.client.toLowerCase()} &amp; {T.project.toLowerCase()}</h3>
          {(data.rows || []).length === 0 ? <div className="db-empty">Nobody is assigned here yet.</div> : (
            <div className="db-tbl-wrap"><table className="db-tbl">
              <thead><tr><th>{T.client} / {T.project}</th><th className="num">Assigned</th><th className="num">On now</th><th className="num">Utilization <span title="Spots filled vs. scheduled, next 7 days" style={{ cursor: 'help' }}>ⓘ</span></th></tr></thead>
              <tbody>
                {data.rows.map(r => {
                  const id = r.client_id || 'internal', isOpen = open[id]
                  return (
                    <Fragment key={id}>
                      <tr>
                        <td><button className="db-exp" onClick={() => toggle(id)}><span className="db-chev" style={{ transform: isOpen ? 'rotate(90deg)' : 'none' }}><Ico d={I.chev} size={15} /></span>{r.client} <span className="page-sub" style={{ fontWeight: 500 }}>({(r.projects || []).length})</span></button></td>
                        <td className="num">{r.assigned}</td><td className="num">{r.on_now}</td><td className="num"><Pct v={r.utilization} /></td>
                      </tr>
                      {isOpen && (r.projects || []).map(p => (
                        <tr key={id + (p.project_id || 'none')} className="sub"><td>{p.name}</td><td className="num">{p.assigned}</td><td className="num">{p.on_now}</td><td className="num"><Pct v={p.utilization} /></td></tr>
                      ))}
                    </Fragment>
                  )
                })}
              </tbody>
            </table></div>
          )}
        </div>
      </div>
      <TeamAttendance f={f} T={T} people={data.people || []} canNudge={canNudge} canCheck={canCheck} canInternal={data.can_internal} onViewActivity={onViewActivity} />
    </>
  )
}

// ---------------------------- SCHEDULE ----------------------------
function Schedule({ f, days, from, setFrom, T, canNudge }) {
  const { data, err } = useRpc('dash_schedule', { p_client: f.c, p_project: f.p, p_from: from, p_days: days })
  const [open, toggle] = useOpen()
  const [sub, setSub] = useState('overview')
  const [mode, setMode] = useState('filled')   // filled | open | pct
  if (err) return <Err msg={err} />
  if (!data) return <Loading />
  const dayList = data.days || []
  const cellVal = (c) => !c || !c.spots ? null : mode === 'open' ? c.spots - c.filled : mode === 'pct' ? Math.round(100 * c.filled / c.spots) : c.filled
  const cellBg = (c) => { if (!c || !c.spots) return 'transparent'; const p = 100 * c.filled / c.spots; return tone(Math.round(p))[0] }
  const total = Object.fromEntries(dayList.map(d => [d, (data.rows || []).reduce((a, r) => { const c = r.cells?.[d] || {}; return { spots: a.spots + (c.spots || 0), filled: a.filled + (c.filled || 0) } }, { spots: 0, filled: 0 })]))
  const isWeekend = (d) => [0, 6].includes(new Date(d + 'T12:00:00').getDay())
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        <div className="db-pills">
          <button className={'db-pill' + (sub === 'overview' ? ' on' : '')} style={{ padding: '6px 14px', fontSize: 13 }} onClick={() => setSub('overview')}>Schedule overview</button>
          <button className={'db-pill' + (sub === 'hour' ? ' on' : '')} style={{ padding: '6px 14px', fontSize: 13 }} onClick={() => setSub('hour')}>By hour</button>
          <button className={'db-pill' + (sub === 'open' ? ' on' : '')} style={{ padding: '6px 14px', fontSize: 13 }} onClick={() => setSub('open')}>Open intervals ({(data.open || []).length})</button>
        </div>
        {sub !== 'hour' && <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
          <button className="btn btn-ghost" style={{ padding: '6px 10px' }} onClick={() => setFrom(addDays(from, -days))} aria-label="Earlier">‹</button>
          <span style={{ fontWeight: 700, fontSize: 13.5, minWidth: 150, textAlign: 'center' }}>{fmtDayParts(data.from)[1]} – {fmtDayParts(data.to)[1]}</span>
          <button className="btn btn-ghost" style={{ padding: '6px 10px' }} onClick={() => setFrom(addDays(from, days))} aria-label="Later">›</button>
          {from !== todayET() && <button className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => setFrom(todayET())}>Today</button>}
        </div>}
        {sub === 'overview' && (
          <select className="db-sel" style={{ minWidth: 150 }} value={mode} onChange={e => setMode(e.target.value)} aria-label="Show">
            <option value="filled">Show: filled spots</option><option value="open">Show: open spots</option><option value="pct">Show: fill rate %</option>
          </select>
        )}
      </div>
      {sub === 'hour' ? <ByHour f={f} T={T} canNudge={canNudge} /> : sub === 'overview' ? (
        <div className="db-card">
          {(data.rows || []).length === 0 ? <div className="db-empty">Nothing scheduled in this range.</div> : (
            <div className="db-tbl-wrap"><table className="db-tbl" style={{ minWidth: 760 }}>
              <thead><tr><th>{T.client} / {T.project}</th>{dayList.map(d => { const [w, md] = fmtDayParts(d); return <th key={d} className="num" style={{ textAlign: 'center', color: isWeekend(d) ? '#B91C1C' : undefined }}>{w}<div style={{ fontWeight: 500 }}>{md}</div></th> })}</tr></thead>
              <tbody>
                {data.rows.map(r => {
                  const id = r.client_id || 'internal', isOpen = open[id]
                  return (
                    <Fragment key={id}>
                      <tr>
                        <td style={{ whiteSpace: 'nowrap' }}><button className="db-exp" onClick={() => toggle(id)}><span className="db-chev" style={{ transform: isOpen ? 'rotate(90deg)' : 'none' }}><Ico d={I.chev} size={15} /></span>{r.client} <span className="page-sub" style={{ fontWeight: 500 }}>({(r.projects || []).length})</span></button></td>
                        {dayList.map(d => { const c = r.cells?.[d]; const v = cellVal(c); return <td key={d}><div className="db-cell" style={{ background: cellBg(c) }} title={c?.spots ? `${c.filled} of ${c.spots} spots filled` : 'Nothing scheduled'}>{v == null ? '—' : mode === 'pct' ? `${v}%` : v}</div></td> })}
                      </tr>
                      {isOpen && (r.projects || []).map(p => (
                        <tr key={id + (p.project_id || 'none')} className="sub">
                          <td>{p.name}</td>
                          {dayList.map(d => { const c = p.cells?.[d]; const v = cellVal(c); return <td key={d}><div className="db-cell" style={{ background: cellBg(c), fontWeight: 600 }}>{v == null ? '—' : mode === 'pct' ? `${v}%` : v}</div></td> })}
                        </tr>
                      ))}
                    </Fragment>
                  )
                })}
                <tr className="tot"><td>Total</td>{dayList.map(d => { const c = total[d]; const v = cellVal(c); return <td key={d}><div className="db-cell">{v == null ? '—' : mode === 'pct' ? `${v}%` : v}</div></td> })}</tr>
              </tbody>
            </table></div>
          )}
          <div className="page-sub" style={{ fontSize: 12, marginTop: 10 }}>Colors show coverage: green {TH.good}%+, amber {TH.warn}–{TH.good - 1}%, red under {TH.warn}%. Hover a cell for filled vs. scheduled.</div>
        </div>
      ) : (
        <OpenIntervals open={data.open || []} T={T} canNudge={canNudge} />
      )}
    </>
  )
}

// ---------------------------- ACTIVITY ----------------------------
const ACTION_TEXT = { claimed: 'picked up an interval', released: 'released an interval', checked_in: 'checked in', checked_out: 'checked out', marked_no_show: 'was marked a no-show',
  assigned: 'was assigned an interval', unassigned: 'was unassigned from an interval', break_started: 'started a break', break_ended: 'ended a break', passed: 'passed a certification',
  nudged: 'was nudged to check in', open_alert: 'open-interval alert sent' }
const ACTION_ICON = { checked_in: I.on, checked_out: I.on, passed: I.cert, marked_no_show: I.warn }
function Activity({ f, T, overview, scope, initialQ = '' }) {
  const [clientF, setClientF] = useState('')
  const [projectF, setProjectF] = useState('')
  const [kind, setKind] = useState('')
  const [q, setQ] = useState(initialQ)
  const [debounced, setDebounced] = useState(initialQ)
  useEffect(() => { const h = setTimeout(() => setDebounced(q), 300); return () => clearTimeout(h) }, [q])
  const c = overview ? (clientF || null) : f.c, p = overview ? (projectF || null) : f.p
  const { data, err } = useRpc('dash_activity', { p_client: c, p_project: p, p_kind: kind || null, p_search: debounced || null, p_limit: 200 })
  const cl = (scope.clients || []).find(x => x.id === clientF)
  return (
    <div className="db-card">
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        {overview && (
          <>
            <select className="db-sel" value={clientF} onChange={e => { setClientF(e.target.value); setProjectF('') }} aria-label={T.client}>
              <option value="">All {T.clients.toLowerCase()}</option>{(scope.clients || []).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <select className="db-sel" value={projectF} onChange={e => setProjectF(e.target.value)} disabled={!clientF} aria-label={T.project}>
              <option value="">All {T.projects.toLowerCase()}</option>{(cl?.projects || []).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </>
        )}
        <select className="db-sel" value={kind} onChange={e => setKind(e.target.value)} aria-label="Activity type">
          <option value="">All activity types</option>
          <option value="claimed">Picked up intervals</option><option value="released">Released intervals</option>
          <option value="checked_in">Check-ins</option><option value="checked_out">Check-outs</option>
          <option value="marked_no_show">No-shows</option><option value="assigned">Assignments</option>
          <option value="nudged">Check-in nudges</option><option value="open_alert">Open-interval alerts</option>
          {overview && <option value="certification">Certifications</option>}
        </select>
        <div style={{ position: 'relative', flex: '1 1 220px' }}>
          <span style={{ position: 'absolute', left: 10, top: 9, color: 'var(--ink-soft)' }}><Ico d={I.search} size={16} /></span>
          <input className="db-sel" style={{ width: '100%', paddingLeft: 32, fontWeight: 400, boxSizing: 'border-box' }} placeholder="Search activity…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search activity" />
        </div>
      </div>
      {err ? <Err msg={err} /> : !data ? <div className="db-empty">Loading…</div> : data.length === 0 ? <div className="db-empty">No activity matches.</div> : (
        <div className="db-tbl-wrap"><table className="db-tbl">
          <thead><tr><th>Activity</th><th>{T.client} / {T.project}</th><th>Date &amp; time</th></tr></thead>
          <tbody>{data.map(a => (
            <tr key={a.id}>
              <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                <span style={{ color: a.action === 'marked_no_show' ? '#DC2626' : 'var(--accent)', display: 'inline-flex' }}><Ico d={ACTION_ICON[a.action] || I.staff} size={17} /></span>
                <span>{a.action === 'open_alert'
                  ? <><b>{a.actor || 'Someone'}</b> sent an open-interval alert{a.person ? ` to ${a.person}` : ''}</>
                  : a.action === 'nudged' ? <><b>{a.person || 'A team member'}</b> was nudged to check in{a.actor ? <> by <b>{a.actor}</b></> : null}</>
                  : <><b>{a.person || a.actor || 'Someone'}</b> {ACTION_TEXT[a.action] || a.action.replace(/_/g, ' ')}</>}
                  {a.what ? <span className="page-sub"> · {a.what}</span> : null}</span>
              </span></td>
              <td>{a.client || (a.kind === 'certification' ? 'Certifications' : 'Internal')}{a.project ? <span className="page-sub"> / {a.project}</span> : null}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{new Date(a.at).toLocaleString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}


// ---------------------------- actions: nudges + open-interval alerts ----------------------------
const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago` }
function Flash({ msg }) { return msg ? <div style={{ margin: '0 0 12px', padding: '8px 12px', borderRadius: 9, fontSize: 13, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#047857' : '#B91C1C' }}>{msg.text}</div> : null }

// Check-ins: people whose interval started but haven't checked in (Nudge / Check in), and
// people checked in right now (Check out). Actions need their own checkboxes; all logged.
function CheckIns({ f, T, canNudge, canCheck, tab: tabProp, onCounts, embedded, countsOnly }) {
  const [late, setLate] = useState(null)
  const [on, setOn] = useState(null)
  const [tabState, setTab] = useState('late')
  const tab = tabProp || tabState
  useEffect(() => { if (late && on && onCounts) onCounts({ late: late.length, on: on.length }) }, [late, on]) // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState(null)
  const [inAt, setInAt] = useState('in')   // 'in' (now) | 'in_at_start'
  const load = useCallback(() => {
    supabase.rpc('dash_not_checked_in', { p_client: f.c, p_project: f.p }).then(({ data }) => setLate(data || []))
    supabase.rpc('dash_on_now', { p_client: f.c, p_project: f.p }).then(({ data }) => setOn(data || []))
  }, [f.c, f.p])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  async function nudge(claims, label) {
    setBusy(label); setMsg(null)
    const { data, error } = await supabase.rpc('dash_nudge', { p_claims: claims })
    setBusy(null)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: data.sent ? `Nudged ${data.sent} ${data.sent === 1 ? 'person' : 'people'} — they got a notification and a push.${data.skipped ? ` ${data.skipped} skipped (nudged in the last 10 minutes).` : ''}` : 'Everyone here was nudged in the last 10 minutes.' })
    load()
  }
  async function check(claims, action, label, who) {
    setBusy(label); setMsg(null)
    const { data, error } = await supabase.rpc('dash_check', { p_claims: claims, p_action: action })
    setBusy(null)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const verb = action === 'out' ? 'Checked out' : 'Checked in'
    setMsg({ kind: data.done ? 'ok' : 'err', text: data.done ? `${verb} ${claims.length === 1 && who ? who : `${data.done} ${data.done === 1 ? 'person' : 'people'}`}${action === 'in_at_start' ? ' as of their interval start' : ''}. It's noted on their record that you did it from the Dashboard.`
      : `Nothing changed — ${action === 'out' ? 'they may already be checked out' : 'they may already be checked in'} (you also can't check yourself in or out here).` })
    load()
  }
  if (countsOnly) return null
  if (!late || !on) return embedded ? <div className="db-empty">Loading…</div> : null
  if (!embedded && !late.length && !on.length) return null
  const rows = tab === 'late' ? late : on
  const Wrap = embedded ? 'div' : 'div'
  return (
    <Wrap className={embedded ? '' : 'db-card'} style={!embedded && late.length ? { borderColor: '#FCD34D' } : embedded ? { marginTop: 8 } : undefined}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap', justifyContent: embedded ? 'flex-end' : undefined }}>
        {!embedded && <h3 style={{ margin: 0 }}><Ico d={I.on} size={18} />Check-ins</h3>}
        {!embedded && <div className="db-pills" style={{ marginRight: 'auto' }}>
          <button className={'db-pill' + (tab === 'late' ? ' on' : '')} style={{ padding: '5px 14px', fontSize: 12.5 }} onClick={() => { setTab('late'); setMsg(null) }}>
            {late.length ? <span style={{ color: tab === 'late' ? undefined : '#B45309' }}>⚠ </span> : null}Not checked in ({late.length})</button>
          <button className={'db-pill' + (tab === 'on' ? ' on' : '')} style={{ padding: '5px 14px', fontSize: 12.5 }} onClick={() => { setTab('on'); setMsg(null) }}>Checked in ({on.length})</button>
        </div>}
        {tab === 'late' && late.length > 0 && canCheck && (
          <select className="db-sel" style={{ minWidth: 0, fontSize: 12.5, padding: '6px 10px' }} value={inAt} onChange={e => setInAt(e.target.value)} aria-label="Check in as of">
            <option value="in">Check in as of: now</option><option value="in_at_start">Check in as of: interval start</option>
          </select>
        )}
        {tab === 'late' && canNudge && late.length > 1 && <button className="btn btn-primary" style={{ fontSize: 13 }} disabled={!!busy} onClick={() => nudge(late.map(r => r.claim_id), 'all')}>{busy === 'all' ? 'Nudging…' : `🔔 Nudge all ${late.length}`}</button>}
      </div>
      <Flash msg={msg} />
      {rows.length === 0 ? <div className="db-empty">{tab === 'late' ? 'Everyone who should be on has checked in. 🎉' : 'Nobody is checked in right now.'}</div> : (
        <div className="db-tbl-wrap"><table className="db-tbl">
          <thead><tr><th>Who</th><th>Interval</th><th>{T.client} / {T.project}</th>{tab === 'late' ? <><th>Late</th><th>Last nudged</th></> : <th>Checked in</th>}{(canNudge || canCheck) && <th />}</tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.claim_id}>
              <td style={{ fontWeight: 700 }}>{r.name}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtTime(r.start)} – {fmtTime(r.end)}<div className="page-sub" style={{ fontSize: 12 }}>{r.role || ''}</div></td>
              <td>{r.client || 'Internal'}{r.project ? <span className="page-sub"> · {r.project}</span> : null}</td>
              {tab === 'late' ? <>
                <td><span className="db-badge" style={{ background: r.minutes_late >= 15 ? '#FEE2E2' : '#FEF3C7', color: r.minutes_late >= 15 ? '#991B1B' : '#92400E' }}>{r.minutes_late} min</span></td>
                <td className="page-sub" style={{ fontSize: 12.5 }}>{r.last_nudged ? ago(r.last_nudged) : '—'}</td>
              </> : <td style={{ whiteSpace: 'nowrap' }}>{new Date(r.checked_in_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</td>}
              {(canNudge || canCheck) && (
                <td className="num" style={{ whiteSpace: 'nowrap' }}>
                  {tab === 'late' && canNudge && <button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '5px 12px' }} disabled={!!busy} onClick={() => nudge([r.claim_id], 'n' + r.claim_id)}>{busy === 'n' + r.claim_id ? '…' : '🔔 Nudge'}</button>}
                  {tab === 'late' && canCheck && <button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '5px 12px', marginLeft: 6 }} disabled={!!busy} onClick={() => check([r.claim_id], inAt, 'i' + r.claim_id, r.name)}>{busy === 'i' + r.claim_id ? '…' : '✓ Check in'}</button>}
                  {tab === 'on' && canCheck && <button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '5px 12px' }} disabled={!!busy} onClick={() => { if (window.confirm(`Check ${r.name} out now?`)) check([r.claim_id], 'out', 'o' + r.claim_id, r.name) }}>{busy === 'o' + r.claim_id ? '…' : '⏏ Check out'}</button>}
                </td>
              )}
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Wrap>
  )
}

// Open intervals: how many people are available, and alert them (one, several or all).
function OpenIntervals({ open, T, canNudge }) {
  const [avail, setAvail] = useState({})
  const [picked, setPicked] = useState(() => new Set())
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const ids = open.map(b => b.id)
  useEffect(() => {
    if (!ids.length) return
    supabase.rpc('dash_open_available', { p_blocks: ids }).then(({ data }) => setAvail(data || {}))
  }, [ids.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id) => setPicked(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  async function alert(blockIds) {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('dash_alert_open', { p_blocks: blockIds, p_note: note || null })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: data.people ? `Alerted ${data.people} available ${data.people === 1 ? 'person' : 'people'} about ${data.intervals} interval${data.intervals === 1 ? '' : 's'} — notification + push.` : 'Nobody new to alert — everyone available was already alerted in the last 2 hours (or nobody is free then).' })
    setPicked(new Set())
  }
  if (!open.length) return <div className="db-card"><div className="db-empty">Every interval in this range is filled. 🎉</div></div>
  const selected = [...picked]
  return (
    <div className="db-card">
      {canNudge && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
          <input className="db-sel" style={{ flex: '1 1 260px', fontWeight: 400 }} maxLength={140} placeholder="Optional note to include — e.g. Bonus tokens for this one!" value={note} onChange={e => setNote(e.target.value)} aria-label="Alert note" />
          <button className="btn btn-primary" style={{ fontSize: 13 }} disabled={busy || !selected.length} onClick={() => alert(selected)}>{busy ? 'Sending…' : `🔔 Alert available (${selected.length} selected)`}</button>
          <button className="btn btn-ghost" style={{ fontSize: 13 }} disabled={busy} onClick={() => alert(ids)}>Alert for all {ids.length}</button>
        </div>
      )}
      <Flash msg={msg} />
      <div className="db-tbl-wrap"><table className="db-tbl">
        <thead><tr>{canNudge && <th style={{ width: 28 }}><input type="checkbox" aria-label="Select all" checked={selected.length === ids.length} onChange={e => setPicked(e.target.checked ? new Set(ids) : new Set())} /></th>}
          <th>Date</th><th>Time</th><th>{T.client} / {T.project}</th><th>Role</th><th className="num">Open</th><th className="num">Available <span title="Assigned to this schedule, not working an overlapping interval, not already on it" style={{ cursor: 'help' }}>ⓘ</span></th>{canNudge && <th />}</tr></thead>
        <tbody>{open.map(b => (
          <tr key={b.id}>
            {canNudge && <td><input type="checkbox" checked={picked.has(b.id)} onChange={() => toggle(b.id)} aria-label="Select interval" /></td>}
            <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{fmtDay(b.date)}</td><td style={{ whiteSpace: 'nowrap' }}>{fmtTime(b.start)} – {fmtTime(b.end)}</td>
            <td>{b.client || 'Internal'}{b.project ? <span className="page-sub"> · {b.project}</span> : null}</td><td>{b.role || '—'}</td>
            <td className="num"><b style={{ color: '#DC2626' }}>{b.open}</b> <span className="page-sub">/ {b.spots}</span></td>
            <td className="num">{avail[b.id] ?? '…'}</td>
            {canNudge && <td className="num"><button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '5px 12px', whiteSpace: 'nowrap' }} disabled={busy || !avail[b.id]} onClick={() => alert([b.id])}>🔔 Alert</button></td>}
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  )
}

// ============================================================
// TEAM ATTENDANCE (Staffing, 2026-11-04) — today's check-ins for the selected scope.
// Tabs: On now · Late / missing · All staff. Filters: client/project, staff type, status, search.
// Each row's "View ▾" menu: profile, schedule, tasks/activity, check in/out, nudge, message —
// each shown only when it applies and the person may do it (the database checks again).
// ============================================================
const STATUS = {
  checked_in: ['Checked in', '#16A34A'], late: ['Late', '#DC2626'], scheduled: ['Scheduled', '#2563EB'],
  done: ['Done for today', '#64748B'], no_show: ['No-show', '#B91C1C'], off: ['Not scheduled today', '#94A3B8'],
}
const MI = {
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1', sched: 'M3 5h18v16H3zM16 3v4M8 3v4M3 10h18',
  tasks: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', in: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3',
  out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  msg: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
}
const ATT_CSS = `
.ta-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 50; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 14px 34px rgba(15,23,42,.16); padding: 6px; min-width: 210px; }
.ta-mi { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: transparent; padding: 8px 10px; border-radius: 8px; font: inherit; font-size: 13px; font-weight: 600; color: var(--ink); cursor: pointer; text-align: left; white-space: nowrap; }
.ta-mi:hover { background: var(--canvas); }
.ta-mi.warn { color: #B45309; }
.ta-view { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); border-radius: 999px; padding: 5px 10px 5px 12px; font: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer; }
.ta-view:hover { border-color: var(--accent); }
.ta-tab { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); border-radius: 999px; padding: 7px 14px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.ta-tab.on { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.ta-tab.warn:not(.on) { background: #FFF7ED; border-color: #FDBA74; color: #9A3412; }
.ta-f { display: grid; gap: 2px; border: 1px solid var(--line); border-radius: 10px; padding: 5px 10px; background: var(--surface); min-width: 150px; }
.ta-f span { font-size: 11px; color: var(--ink-soft); font-weight: 600; }
.ta-f select { border: 0; background: transparent; font: inherit; font-size: 13px; font-weight: 700; color: var(--ink); padding: 0; outline: none; }
`

async function openDm(personId, navigate) {
  const { data: u } = await supabase.auth.getUser()
  const me = u?.user?.id
  if (!me || me === personId) return
  const { data: mine } = await supabase.from('channel_members').select('channel_id, channels!inner(is_dm)').eq('profile_id', me)
  const dmIds = (mine || []).filter(r => r.channels?.is_dm).map(r => r.channel_id)
  if (dmIds.length) {
    const { data: mems } = await supabase.from('channel_members').select('channel_id, profile_id').in('channel_id', dmIds)
    const by = {}; (mems || []).forEach(m => { (by[m.channel_id] = by[m.channel_id] || new Set()).add(m.profile_id) })
    const hit = Object.entries(by).find(([, set]) => set.size === 2 && set.has(me) && set.has(personId))
    if (hit) return navigate(`/chat?channel=${hit[0]}`)
  }
  const { data: ps } = await supabase.from('profiles').select('id, full_name').in('id', [me, personId])
  const first = (id) => (ps || []).find(p => p.id === id)?.full_name?.split(' ')[0] || 'DM'
  const { data: ch, error } = await supabase.from('channels').insert({ name: `${first(me)} / ${first(personId)}`, is_dm: true, created_by: me }).select().single()
  if (error) return window.alert(error.message)
  await supabase.from('channel_members').insert([me, personId].map(pid => ({ channel_id: ch.id, profile_id: pid })))
  try { await notifyChannelAdded({ recipientIds: [personId], actorId: me, actorName: (ps || []).find(p => p.id === me)?.full_name, channelName: 'Direct message', isDm: true, channelId: ch.id }) } catch { /* not critical */ }
  navigate(`/chat?channel=${ch.id}`)
}

function RowMenu({ r, canNudge, canCheck, onViewActivity, onAct, busy }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const k = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  const go = (fn) => () => { setOpen(false); fn() }
  const items = [
    ['profile', 'View profile', () => navigate(`/profile/${r.person_id}`)],
    ['sched', 'View schedule', () => navigate(`/profile/${r.person_id}`)],
    ...(onViewActivity ? [['tasks', 'View tasks / activity', () => onViewActivity(r.name)]] : []),
    ...(canCheck && r.status === 'late' && r.claim_id ? [['in', 'Check in now', () => onAct('in', r)], ['in', 'Check in as of shift start', () => onAct('in_at_start', r)]] : []),
    ...(canCheck && r.status === 'checked_in' && r.claim_id ? [['out', 'Check out', () => { if (window.confirm(`Check ${r.name} out now?`)) onAct('out', r) }]] : []),
    ...(canNudge && r.status === 'late' && r.claim_id ? [['bell', 'Send nudge', () => onAct('nudge', r)]] : []),
    ['msg', 'Message', () => openDm(r.person_id, navigate)],
  ]
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <button className="ta-view" disabled={busy} onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Ico d={MI.eye} size={15} />View <span style={{ fontSize: 10, opacity: .7 }}>▾</span>
      </button>
      {open && (
        <div className="ta-menu" role="menu">
          {items.map(([ic, label, fn], i) => (
            <button key={i} className={'ta-mi' + (ic === 'bell' ? ' warn' : '')} role="menuitem" onClick={go(fn)}><Ico d={MI[ic]} size={16} />{label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

function TeamAttendance({ f, T, people, canNudge, canCheck, canInternal, onViewActivity }) {
  const [rows, setRows] = useState(null)
  const [tab, setTab] = useState(null)        // on | late | all
  const [cp, setCp] = useState('')            // "client:project" filter
  const [type, setType] = useState('')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [sortDir, setSortDir] = useState(1)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const load = useCallback(() => supabase.rpc('dash_attendance', { p_client: f.c, p_project: f.p }).then(({ data }) => setRows(data || [])), [f.c, f.p])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])

  // one row per person for "All staff" (their most relevant interval today), plus everyone not on today
  const allStaff = useMemo(() => {
    const best = {}
    for (const r of rows || []) if (!best[r.person_id] || r.sort < best[r.person_id].sort) best[r.person_id] = r
    const out = Object.values(best)
    for (const p of people) if (!best[p.id]) out.push({ person_id: p.id, name: p.name, avatar: p.avatar, type: p.type, title: p.title, status: 'off', sort: 9, where: p.where })
    return out
  }, [rows, people])
  if (!rows) return <Loading />
  const onNow = rows.filter(r => r.status === 'checked_in')
  const late = rows.filter(r => r.status === 'late' || r.status === 'no_show')
  const t = tab || (late.length ? 'late' : 'on')
  const base = t === 'on' ? onNow : t === 'late' ? late : allStaff
  const cpOpts = [...new Map(rows.filter(r => r.client || r.project).map(r => [`${r.client_id || ''}:${r.project_id || ''}`, `${r.client || 'Internal'}${r.project ? ' · ' + r.project : ''}`])).entries()]
  const ql = q.trim().toLowerCase()
  const shown = base.filter(r => (!cp || `${r.client_id || ''}:${r.project_id || ''}` === cp) && (!type || r.type === type) && (!status || r.status === status)
      && (!ql || `${r.name} ${r.title || ''} ${r.role || ''} ${r.client || ''} ${r.project || ''} ${r.where || ''}`.toLowerCase().includes(ql)))
    .sort((a, b) => sortDir * (a.name || '').localeCompare(b.name || ''))
  const visible = all ? shown : shown.slice(0, 8)
  const label = t === 'on' ? 'checked in' : t === 'late' ? 'late or missing' : 'staff'

  async function act(kind, r) {
    setBusy(true); setMsg(null)
    const { data, error } = kind === 'nudge' ? await supabase.rpc('dash_nudge', { p_claims: [r.claim_id] }) : await supabase.rpc('dash_check', { p_claims: [r.claim_id], p_action: kind })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const ok = kind === 'nudge' ? data.sent : data.done
    setMsg(ok ? { kind: 'ok', text: kind === 'nudge' ? `Nudged ${r.name} — notification + push sent.` : kind === 'out' ? `Checked ${r.name} out.` : `Checked ${r.name} in${kind === 'in_at_start' ? ' as of their shift start' : ''}. Noted on their record that you did it from the Dashboard.` }
      : { kind: 'err', text: kind === 'nudge' ? `${r.name} was nudged in the last few minutes.` : 'Nothing changed — they may already be checked in/out.' })
    load()
  }
  async function nudgeAll() {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('dash_nudge', { p_claims: late.filter(r => r.status === 'late').map(r => r.claim_id) })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: `Nudged ${data.sent} ${data.sent === 1 ? 'person' : 'people'}.${data.skipped ? ` ${data.skipped} skipped (nudged recently).` : ''}` }); load()
  }
  const lateNow = late.filter(r => r.status === 'late').length
  return (
    <div className="db-card">
      <style>{ATT_CSS}</style>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
        <span className="db-kpi-ic" style={{ width: 42, height: 42 }}><Ico d={I.staff} size={22} /></span>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>Team attendance</div>
          <div className="page-sub" style={{ fontSize: 13 }}>Manage today's check-ins, status and coverage{f.c ? ` for this ${T.client.toLowerCase()}${f.p ? ` and ${T.project.toLowerCase()}` : ''}` : ''}.</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className={'ta-tab' + (t === 'on' ? ' on' : '')} onClick={() => { setTab('on'); setStatus(''); setAll(false) }}>On now ({onNow.length})</button>
          <button className={'ta-tab warn' + (t === 'late' ? ' on' : '')} onClick={() => { setTab('late'); setStatus(''); setAll(false) }}>{late.length ? '⚠ ' : ''}Late / missing ({late.length})</button>
          <button className={'ta-tab' + (t === 'all' ? ' on' : '')} onClick={() => { setTab('all'); setStatus(''); setAll(false) }}>All staff ({allStaff.length})</button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12, alignItems: 'stretch' }}>
        {cpOpts.length > 1 && <label className="ta-f"><span>{T.client} / {T.project}</span>
          <select value={cp} onChange={e => setCp(e.target.value)}><option value="">All</option>{cpOpts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
        {canInternal && <label className="ta-f"><span>Staff type</span>
          <select value={type} onChange={e => setType(e.target.value)}><option value="">All staff</option><option value="agent">Agents</option><option value="internal">Internal</option></select></label>}
        <label className="ta-f"><span>Status</span>
          <select value={status} onChange={e => setStatus(e.target.value)}><option value="">Any</option>
            {[...new Set(base.map(r => r.status))].map(st => <option key={st} value={st}>{STATUS[st]?.[0] || st}</option>)}</select></label>
        <div style={{ position: 'relative', flex: '1 1 220px' }}>
          <span style={{ position: 'absolute', left: 12, top: 13, color: 'var(--ink-soft)' }}><Ico d={I.search} size={16} /></span>
          <input className="db-sel" style={{ width: '100%', height: '100%', paddingLeft: 36, fontWeight: 400, boxSizing: 'border-box' }} placeholder="Search people…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search people" />
        </div>
        {t === 'late' && canNudge && lateNow > 1 && <button className="btn btn-primary" style={{ fontSize: 13 }} disabled={busy} onClick={nudgeAll}>🔔 Nudge all {lateNow}</button>}
      </div>
      <Flash msg={msg} />

      {shown.length === 0 ? <div className="db-empty">{t === 'late' && !q && !cp && !type && !status ? 'Everyone who should be on has checked in. 🎉' : t === 'on' && !onNow.length ? 'Nobody is checked in right now.' : 'Nobody matches.'}</div> : (
        <div className="db-tbl-wrap" style={{ overflow: 'visible' }}><table className="db-tbl">
          <thead><tr>
            <th><button className="db-exp" style={{ fontSize: 12, color: 'var(--ink-soft)' }} onClick={() => setSortDir(d => -d)}>Employee {sortDir > 0 ? '↑' : '↓'}</button></th>
            <th>Role</th><th>{T.client} / {T.project}</th><th>Scheduled shift</th><th>Check-in time</th><th>Status</th><th className="num">Actions</th>
          </tr></thead>
          <tbody>{visible.map(r => {
            const [sl, sc] = STATUS[r.status] || [r.status, 'var(--ink-soft)']
            return (
              <tr key={(r.claim_id || 'p') + r.person_id}>
                <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                  <span className="db-av" style={{ width: 30, height: 30, fontSize: 11.5 }}>{r.avatar ? <img src={r.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initials(r.name)}</span>
                  <b>{r.name}</b></span></td>
                <td>{r.type === 'agent' ? 'Agent' : (r.title || 'Internal')}</td>
                <td>{r.claim_id ? <>{r.client || 'Internal'}{r.project ? <span className="page-sub"> · {r.project}</span> : null}</> : <span className="page-sub">{r.where || '—'}</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.start ? `${fmtTime(r.start)} – ${fmtTime(r.end)}` : <span className="page-sub">—</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.checked_in_at ? new Date(r.checked_in_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : <span className="page-sub">—</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 700, color: sc, fontSize: 13 }}>
                  <span className="db-dot" style={{ background: sc }} />{sl}{r.status === 'late' && r.minutes_late != null ? ` · ${r.minutes_late} min` : ''}</span>
                  {r.last_nudged && r.status === 'late' && <div className="page-sub" style={{ fontSize: 11.5 }}>nudged {ago(r.last_nudged)}</div>}</td>
                <td className="num"><RowMenu r={r} canNudge={canNudge} canCheck={canCheck} onViewActivity={onViewActivity} onAct={act} busy={busy} /></td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      {shown.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', marginTop: 12, gap: 10 }}>
          <span className="page-sub" style={{ fontSize: 12.5 }}>Showing {visible.length} of {shown.length} {label}</span>
          {shown.length > 8 && <button className="db-exp" style={{ marginLeft: 'auto', color: 'var(--accent)', fontSize: 13 }} onClick={() => setAll(v => !v)}>{all ? 'Show less ↑' : 'View full attendance →'}</button>}
        </div>
      )}
    </div>
  )
}


// ============================================================
// SCHEDULE → BY HOUR (2026-11-06; from Schedule insights): each client/project's day hour by hour —
// spots, coverage, who's on, open spots (🔔 alerts available people) — plus the day's Mix
// (by Scorecard tier, by role). Data: dash_by_hour (server-scoped, same visibility rules).
// ============================================================
const hourLabel = (h) => `${((h + 11) % 12) + 1}:00 ${h < 12 ? 'AM' : 'PM'}`
const TIER_COLOR = { 'Top Performer': '#015974', 'High Performer': '#0E7490', 'Developing Performer': '#38BDF8', 'Improvement Opportunity': '#F59E0B', 'Onboarding': '#A78BFA', 'Not Working': '#94A3B8', 'Unrated': '#CBD5E1', 'No tier': '#E2E8F0' }
function ByHour({ f, T, canNudge }) {
  const [day, setDay] = useState(todayET())
  const { data, err } = useRpc('dash_by_hour', { p_client: f.c, p_project: f.p, p_day: day })
  const [open, toggle] = useOpen()
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [pin, setPin] = useState(null)   // tapped hour (touch screens) — hover shows it on desktop
  async function alertHour(ids) {
    if (!ids?.length) return
    setBusy(true); setMsg(null)
    const { data: r, error } = await supabase.rpc('dash_alert_open', { p_blocks: ids, p_note: null })
    setBusy(false)
    setMsg(error ? { kind: 'err', text: error.message } : { kind: 'ok', text: r.people ? `Alerted ${r.people} available ${r.people === 1 ? 'person' : 'people'}.` : 'Nobody new to alert for that hour.' })
  }
  const longDay = new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const tiers = data?.tiers || [], roles = data?.roles || []
  const tierTotal = tiers.reduce((n, t) => n + t.people, 0) || 1, roleMax = Math.max(1, ...roles.map(r => r.people))
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
        <button className="btn btn-ghost" style={{ padding: '6px 10px' }} onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button>
        <span style={{ fontWeight: 700, fontSize: 13.5, minWidth: 120, textAlign: 'center' }}>{longDay}</span>
        <button className="btn btn-ghost" style={{ padding: '6px 10px' }} onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button>
        {day !== todayET() && <button className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => setDay(todayET())}>Today</button>}
      </div>
      <Flash msg={msg} />
      <style>{BH_CSS}</style>
      {err ? <Err msg={err} /> : !data ? <Loading /> : (
        <div className="db-split">
          <div>
            {(data.clients || []).length === 0 && <div className="db-card"><div className="db-empty">Nothing scheduled this day.</div></div>}
            {(data.clients || []).map((c, ci) => {
              const id = `${c.client_id || 'i'}|${c.project_id || 'n'}`, isOpen = open[id] ?? ci === 0
              return (
                <div key={id} className="db-card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={() => toggle(id)}>
                    <span className="db-chev" style={{ transform: isOpen ? 'rotate(90deg)' : 'none' }}><Ico d={I.chev} size={15} /></span>
                    <h3 style={{ margin: 0 }}>{c.client}</h3>{c.project && <span className="page-sub" style={{ fontSize: 13 }}>· {c.project}</span>}
                    <span style={{ marginLeft: 'auto' }}><Pct v={c.pct} /></span>
                  </div>
                  {isOpen && <div className="db-tbl-wrap" style={{ marginTop: 10, overflow: 'visible' }}><table className="db-tbl">
                    <thead><tr><th style={{ width: 90 }}>Hour</th><th>Spots</th><th>Coverage</th><th>Who's on</th><th className="num">Open</th></tr></thead>
                    <tbody>{c.hours.map(h => { const pct = h.spots ? Math.round(100 * h.filled / h.spots) : null; const named = h.people.filter(p => p.name), hidden = h.people.length - named.length
                      return (
                        <tr key={h.hour}>
                          <td style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{hourLabel(h.hour)}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{h.filled} of {h.spots}</td>
                          <td style={{ whiteSpace: 'nowrap' }}><span className="db-bar-track" style={{ display: 'inline-block', width: 120, verticalAlign: 'middle', marginRight: 8 }}><span className="db-bar-fill" style={{ display: 'block', width: `${pct || 0}%`, background: barColor(pct) }} /></span><Pct v={pct} /></td>
                          <td style={{ fontSize: 12.5 }}>
                            <div className={'bh-cell' + (pin === `${id}|${h.hour}` ? ' pinned' : '')} tabIndex={0} onClick={() => setPin(x => x === `${id}|${h.hour}` ? null : `${id}|${h.hour}`)}>
                              <span className="bh-names">{named.map(p => p.name).join(', ')}{hidden > 0 ? `${named.length ? ', ' : ''}${hidden} more` : ''}{!h.people.length && <span className="page-sub">—</span>}</span>
                              <HourPeek h={h} day={day} canNudge={canNudge} busy={busy} onAlert={() => alertHour(h.open_ids)} />
                            </div>
                          </td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>{h.open > 0 ? <><b style={{ color: pct >= TH.warn ? '#B45309' : '#DC2626' }}>{h.open}</b>{canNudge && <button className="btn btn-ghost" style={{ padding: '2px 8px', marginLeft: 6, fontSize: 12 }} disabled={busy} title="Alert available people about this hour's open spots" onClick={() => alertHour(h.open_ids)}>🔔</button>}</> : <span className="page-sub">—</span>}</td>
                        </tr>
                      ) })}</tbody>
                  </table></div>}
                </div>
              )
            })}
          </div>
          <div className="db-card" style={{ alignSelf: 'start' }}>
            <h3>Mix <small>— {longDay}</small></h3>
            <div style={{ fontSize: 12.5, fontWeight: 800, margin: '4px 0 6px' }}>By Scorecard tier</div>
            {tiers.length === 0 ? <div className="page-sub" style={{ fontSize: 12.5 }}>Nobody scheduled.</div> : <>
              <div style={{ display: 'flex', height: 20, borderRadius: 7, overflow: 'hidden' }}>{tiers.map(t => <span key={t.tier} title={`${t.tier}: ${t.people}`} style={{ width: `${100 * t.people / tierTotal}%`, background: TIER_COLOR[t.tier] || '#CBD5E1' }} />)}</div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 11.5, marginTop: 8 }}>{tiers.map(t => <span key={t.tier} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span className="db-dot" style={{ background: TIER_COLOR[t.tier] || '#CBD5E1', borderRadius: 3 }} />{t.tier} {t.people}</span>)}</div>
              <div style={{ marginTop: 12 }}>{tiers.filter(t => t.worked_pct != null).map(t => (
                <div key={t.tier} className="db-bar" style={{ gridTemplateColumns: '150px 1fr 46px' }}><span>{t.tier}</span><span className="db-bar-track"><span className="db-bar-fill" style={{ display: 'block', width: `${t.worked_pct}%`, background: barColor(t.worked_pct) }} /></span><b className="num" style={{ textAlign: 'right' }}>{t.worked_pct}%</b></div>
              ))}</div>
              <div className="page-sub" style={{ fontSize: 11.5, marginTop: 4 }}>How often each tier actually works the intervals it picks up (last 30 days)</div>
            </>}
            <div style={{ fontSize: 12.5, fontWeight: 800, margin: '16px 0 6px' }}>By role</div>
            {roles.length === 0 ? <div className="page-sub" style={{ fontSize: 12.5 }}>—</div> : roles.map(r => (
              <div key={r.role} className="db-bar" style={{ gridTemplateColumns: '150px 1fr 46px' }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.role}</span><span className="db-bar-track"><span className="db-bar-fill" style={{ display: 'block', width: `${100 * r.people / roleMax}%`, background: 'var(--accent)' }} /></span><b className="num" style={{ textAlign: 'right' }}>{r.people}</b></div>
            ))}
            <div className="page-sub" style={{ fontSize: 11.5, marginTop: 4 }}>People scheduled, by interval role</div>
          </div>
        </div>
      )}
    </>
  )
}

// ============================================================
// WHO'S ON (2026-11-06) — the old Who's On page + Time page in one view, organized by
// client → project. Who's scheduled today, status (in / break / late …), what task they're
// working on right now, hours tracked today; check in/out, adjust check-in, nudge, stop the
// task timer, edit/delete task time. Everything is checked again on the server.
// ============================================================
const elapsed = (iso) => { const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m` }
const hm = (mins) => { const m = Math.round(mins || 0); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m` }
const atET = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })
// "HH:MM today in Eastern" → ISO instant
function etToIso(dateStr, hhmm) {
  const guess = new Date(`${dateStr}T${hhmm}:00Z`)
  const asET = new Date(guess.toLocaleString('en-US', { timeZone: 'America/New_York' })), asUTC = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }))
  return new Date(guess.getTime() + (asUTC - asET)).toISOString()
}
const WO_STATUS = { checked_in: ['Checked in', '#16A34A'], break: ['On break', '#B45309'], late: ['Late', '#DC2626'], scheduled: ['Scheduled', '#2563EB'], done: ['Done', '#64748B'], no_show: ['No-show', '#B91C1C'], working: ['Working (no interval)', '#0E7490'] }

function WhosOn({ f, T, canNudge, canCheck, canTimeEdit, canTimeStop, canTimeDelete, overview }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [, setTick] = useState(0)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [open, toggle] = useOpen()
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [timeFor, setTimeFor] = useState(null)     // person row → Edit time modal
  const [adjustFor, setAdjustFor] = useState(null) // row → Adjust check-in modal
  const load = useCallback(() => supabase.rpc('dash_whos_on', { p_client: f.c, p_project: f.p }).then(({ data, error }) => { if (error) setErr(error.message); else { setErr(''); setData(data) } }), [f.c, f.p])
  useEffect(() => { load(); const a = setInterval(load, 30000), b = setInterval(() => setTick(t => t + 1), 30000); return () => { clearInterval(a); clearInterval(b) } }, [load])
  if (err) return <Err msg={err} />
  if (!data) return <Loading />
  const P = data.people || {}
  const rows = (data.rows || []).map(r => ({ ...r, st: r.status === 'checked_in' && r.break_started ? 'break' : r.status, person: P[r.person_id] || {} }))
  const onInterval = new Set(rows.map(r => r.person_id))
  const extra = Object.entries(P).filter(([id, p]) => !onInterval.has(id) && p.timer).map(([id, p]) => ({ person_id: id, person: p, st: 'working' }))
  const all = [...rows, ...extra]
  const ql = q.trim().toLowerCase()
  const shown = all.filter(r => (!status || r.st === status) && (!ql || `${r.person.name} ${r.person.timer?.task || ''} ${r.client || ''} ${r.project || ''} ${r.role || ''}`.toLowerCase().includes(ql)))
  const count = (st) => all.filter(r => r.st === st).length
  const working = all.filter(r => r.person.timer).length
  // group: client → project, then "Working, not on an interval"
  const groups = []
  for (const r of shown) {
    const key = r.st === 'working' ? 'zz-working' : `${r.client || 'Internal'}|${r.project || ''}`
    let g = groups.find(x => x.key === key)
    if (!g) { g = { key, title: r.st === 'working' ? 'Working, not on an interval' : (r.client || 'Internal'), sub: r.st === 'working' ? 'Running a task timer without an interval today' : r.project, rows: [] }; groups.push(g) }
    g.rows.push(r)
  }
  groups.sort((a, b) => a.key.localeCompare(b.key))

  async function run(fn, ok) {
    setBusy(true); setMsg(null)
    const { data: r, error } = await fn()
    setBusy(false)
    if (error) { setMsg({ kind: 'err', text: error.message }); return }
    setMsg({ kind: 'ok', text: typeof ok === 'function' ? ok(r) : ok }); load()
  }
  const act = (kind, r) => {
    if (kind === 'nudge') return run(() => supabase.rpc('dash_nudge', { p_claims: [r.claim_id] }), (x) => x.sent ? `Nudged ${r.person.name}.` : `${r.person.name} was nudged in the last few minutes.`)
    if (kind === 'stop') return run(() => supabase.rpc('dash_time_action', { p_entry: r.person.timer.entry_id, p_action: 'stop' }), `Stopped ${r.person.name}'s task timer.`)
    if (kind === 'out' && !window.confirm(`Check ${r.person.name} out now? This also ends any break and stops their task timer.`)) return
    return run(() => supabase.rpc('dash_check', { p_claims: [r.claim_id], p_action: kind }), (x) => x.done ? (kind === 'out' ? `Checked ${r.person.name} out.` : `Checked ${r.person.name} in${kind === 'in_at_start' ? ' as of their start time' : ''}.`) : 'Nothing changed.')
  }
  return (
    <div className="db-card">
      <style>{ATT_CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <span className="db-kpi-ic" style={{ width: 40, height: 40 }}><Ico d={I.eye} size={20} /></span>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>Who's on</div>
          <div className="page-sub" style={{ fontSize: 13 }}>Live check-ins, what everyone's working on, and their time today. Updates every 30 seconds.</div>
        </div>
        {[['checked_in', `● ${count('checked_in')} checked in`, '#16A34A'], ['break', `☕ ${count('break')} on break`, '#B45309'], ['late', `⚠ ${count('late')} late`, '#DC2626']].map(([k, l, c]) => (
          <button key={k} className={'ta-tab' + (status === k ? ' on' : '')} style={status === k ? undefined : { color: c }} onClick={() => setStatus(s => s === k ? '' : k)}>{l}</button>
        ))}
        <span className="ta-tab" style={{ cursor: 'default' }}>⏱ {working} working on a task</span>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <label className="ta-f"><span>Status</span><select value={status} onChange={e => setStatus(e.target.value)}><option value="">Everyone</option>
          {Object.entries(WO_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <div style={{ position: 'relative', flex: '1 1 240px' }}>
          <span style={{ position: 'absolute', left: 12, top: 13, color: 'var(--ink-soft)' }}><Ico d={I.search} size={16} /></span>
          <input className="db-sel" style={{ width: '100%', height: '100%', paddingLeft: 36, fontWeight: 400, boxSizing: 'border-box' }} placeholder="Search people, tasks, clients…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" />
        </div>
      </div>
      <Flash msg={msg} />
      {groups.length === 0 ? <div className="db-empty">{all.length ? 'Nobody matches.' : 'Nobody is scheduled today.'}</div> : groups.map((g, gi) => {
        const isOpen = open[g.key] ?? true
        return (
          <div key={g.key} style={{ marginTop: gi ? 14 : 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', padding: '6px 0' }} onClick={() => toggle(g.key)}>
              <span className="db-chev" style={{ transform: isOpen ? 'rotate(90deg)' : 'none' }}><Ico d={I.chev} size={15} /></span>
              <b style={{ fontSize: 15 }}>{g.title}</b>{g.sub && <span className="page-sub" style={{ fontSize: 13 }}>· {g.sub}</span>}
              <span className="page-sub" style={{ fontSize: 12.5, marginLeft: 'auto' }}>{g.rows.filter(r => r.st === 'checked_in' || r.st === 'break' || r.st === 'working').length} on{g.key === 'zz-working' ? '' : ` · ${g.rows.length} today`}</span>
            </div>
            {isOpen && <div className="db-tbl-wrap" style={{ overflow: 'visible' }}><table className="db-tbl" style={{ tableLayout: 'fixed' }}>
              <colgroup><col style={{ width: '20%' }} /><col style={{ width: '15%' }} /><col style={{ width: '17%' }} /><col style={{ width: '28%' }} /><col style={{ width: '8%' }} /><col style={{ width: '12%' }} /></colgroup>
              <thead><tr><th>Person</th><th>Interval</th><th>Status</th><th>Working on</th><th className="num">Today</th><th className="num">Actions</th></tr></thead>
              <tbody>{g.rows.map(r => { const [sl, sc] = WO_STATUS[r.st] || [r.st, 'var(--ink-soft)']
                return (
                  <tr key={(r.claim_id || 'w') + r.person_id}>
                    <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                      <span className="db-av" style={{ width: 30, height: 30, fontSize: 11.5 }}>{r.person.avatar ? <img src={r.person.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initials(r.person.name)}</span>
                      <span><b>{r.person.name}</b><div className="page-sub" style={{ fontSize: 11.5 }}>{r.person.type === 'agent' ? 'Agent' : (r.person.title || 'Internal')}</div></span></span></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.start ? <>{fmtTime(r.start)} – {fmtTime(r.end)}{r.role && <div className="page-sub" style={{ fontSize: 11.5 }}>{r.role}</div>}</> : <span className="page-sub">—</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}><span style={{ fontWeight: 700, color: sc, fontSize: 13 }}><span className="db-dot" style={{ background: sc, marginRight: 6 }} />{sl}</span>
                      <div className="page-sub" style={{ fontSize: 11.5 }}>{r.st === 'break' ? `for ${elapsed(r.break_started)}` : r.checked_in_at ? `in at ${atET(r.checked_in_at)}${r.checked_out_at ? ` · out ${atET(r.checked_out_at)}` : ''}` : r.st === 'late' ? `${r.minutes_late} min${r.last_nudged ? ` · nudged ${ago(r.last_nudged)}` : ''}` : ''}</div></td>
                    <td style={{ minWidth: 180 }}>{r.person.timer ? <><b style={{ fontSize: 13 }}>{r.person.timer.task || 'A task'}</b><div className="page-sub" style={{ fontSize: 11.5 }}>{r.person.timer.project ? `${r.person.timer.project} · ` : ''}<span style={{ color: '#16A34A', fontWeight: 700 }}>⏱ {elapsed(r.person.timer.started_at)}</span></div></> : <span className="page-sub">—</span>}</td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>{hm(r.person.today_min)}</td>
                    <td className="num"><WoMenu r={r} canNudge={canNudge} canCheck={canCheck} canTimeEdit={canTimeEdit} canTimeStop={canTimeStop} busy={busy} onAct={act} onEditTime={() => setTimeFor(r)} onAdjust={() => setAdjustFor(r)} /></td>
                  </tr>
                ) })}</tbody>
            </table></div>}
          </div>
        )
      })}
      {timeFor && <EditTimeModal r={timeFor} canDelete={canTimeDelete} onClose={() => { setTimeFor(null); load() }} />}
      {adjustFor && <AdjustCheckinModal r={adjustFor} onClose={() => setAdjustFor(null)} onSaved={(m) => { setAdjustFor(null); setMsg({ kind: 'ok', text: m }); load() }} onError={(m) => setMsg({ kind: 'err', text: m })} />}
    </div>
  )
}

function WoMenu({ r, canNudge, canCheck, canTimeEdit, canTimeStop, busy, onAct, onEditTime, onAdjust }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [open])
  const go = (fn) => () => { setOpen(false); fn() }
  const st = r.st
  const items = [
    ...(canCheck && r.claim_id && (st === 'late' || st === 'scheduled') ? [['in', 'Check in now', () => onAct('in', r)]] : []),
    ...(canCheck && r.claim_id && st === 'late' ? [['in', 'Check in as of start time', () => onAct('in_at_start', r)]] : []),
    ...(canCheck && r.claim_id && (st === 'checked_in' || st === 'break' || st === 'done') ? [['clock', 'Adjust check-in time…', onAdjust]] : []),
    ...(canCheck && r.claim_id && (st === 'checked_in' || st === 'break') ? [['out', 'Check out', () => onAct('out', r)]] : []),
    ...(canNudge && r.claim_id && st === 'late' ? [['bell', 'Send nudge', () => onAct('nudge', r)]] : []),
    ...(canTimeStop && r.person.timer ? [['stop', 'Stop task timer', () => onAct('stop', r)]] : []),
    ...(canTimeEdit ? [['clock', 'Edit task time…', onEditTime]] : []),
    ['msg', 'Message', () => openDm(r.person_id, navigate)],
    ['profile', 'View profile', () => navigate(`/profile/${r.person_id}`)],
  ]
  const IC = { ...MI, clock: I.clock, stop: 'M6 6h12v12H6z' }
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <button className="ta-view" disabled={busy} onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}>Manage <span style={{ fontSize: 10, opacity: .7 }}>▾</span></button>
      {open && <div className="ta-menu" role="menu">{items.map(([ic, label, fn], i) => <button key={i} className={'ta-mi' + (ic === 'bell' ? ' warn' : '')} role="menuitem" onClick={go(fn)}><Ico d={IC[ic]} size={16} />{label}</button>)}</div>}
    </div>
  )
}

function WoModal({ title, onClose, children, width = 560 }) {
  return (
    <div onMouseDown={e => { if (e.target === e.currentTarget) onClose() }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.42)', zIndex: 3000, display: 'grid', placeItems: 'center', padding: 14 }}>
      <div role="dialog" aria-label={title} style={{ width: `min(${width}px, 100%)`, maxHeight: '88vh', overflow: 'auto', background: 'var(--surface)', color: 'var(--ink)', borderRadius: 16, boxShadow: '0 24px 60px rgba(0,0,0,.25)' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '14px 20px', borderBottom: '1px solid var(--line)' }}><b style={{ fontSize: 16, flex: 1 }}>{title}</b><button className="btn btn-ghost" style={{ padding: '2px 8px' }} onClick={onClose} aria-label="Close">✕</button></div>
        <div style={{ padding: '16px 20px' }}>{children}</div>
      </div>
    </div>
  )
}

function AdjustCheckinModal({ r, onClose, onSaved, onError }) {
  const cur = r.checked_in_at ? new Date(r.checked_in_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' }) : String(r.start || '08:00').slice(0, 5)
  const [t, setT] = useState(cur)
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    const { error } = await supabase.rpc('dash_adjust_checkin', { p_claim: r.claim_id, p_at: etToIso(todayET(), t) })
    setBusy(false)
    if (error) return onError(error.message)
    onSaved(`${r.person.name}'s check-in time is now ${fmtTime(t + ':00')}. Noted on their record.`)
  }
  return (
    <WoModal title={`Adjust check-in · ${r.person.name}`} onClose={onClose} width={420}>
      <div className="page-sub" style={{ fontSize: 13, marginBottom: 10 }}>Interval {fmtTime(r.start)} – {fmtTime(r.end)}. Times are Eastern.</div>
      <label style={{ fontSize: 13, fontWeight: 700 }}>Checked in at<input type="time" className="db-sel" style={{ display: 'block', marginTop: 6, width: 160 }} value={t} onChange={e => setT(e.target.value)} /></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !t} onClick={save}>Save</button></div>
    </WoModal>
  )
}

function EditTimeModal({ r, canDelete, onClose }) {
  const [day, setDay] = useState(todayET())
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  const [edit, setEdit] = useState(null)   // { id, hours, date, note }
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => supabase.rpc('dash_time_entries', { p_person: r.person_id, p_day: day }).then(({ data, error }) => { if (error) setErr(error.message); else { setErr(''); setList(data || []) } }), [r.person_id, day])
  useEffect(() => { load() }, [load])
  async function act(e, action, extra = {}) {
    if (action === 'delete' && !window.confirm(`Delete ${hm(e.minutes)} on "${e.task || 'this task'}"? This can't be undone.`)) return
    setBusy(true)
    const { error } = await supabase.rpc('dash_time_action', { p_entry: e.id, p_action: action, p_minutes: extra.minutes ?? null, p_date: extra.date ?? null, p_note: extra.note ?? null })
    setBusy(false)
    if (error) return setErr(error.message)
    setEdit(null); load()
  }
  const total = (list || []).reduce((n, e) => n + (e.minutes || 0), 0)
  return (
    <WoModal title={`Task time · ${r.person.name}`} onClose={onClose} width={640}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
        <button className="btn btn-ghost" style={{ padding: '4px 9px' }} onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button>
        <b style={{ minWidth: 130, textAlign: 'center', fontSize: 13.5 }}>{new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</b>
        <button className="btn btn-ghost" style={{ padding: '4px 9px' }} onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button>
        <span className="page-sub" style={{ marginLeft: 'auto', fontSize: 13 }}>Total <b>{hm(total)}</b></span>
      </div>
      {err && <div style={{ background: '#FEF2F2', color: '#B91C1C', borderRadius: 9, padding: '8px 12px', fontSize: 13, marginBottom: 10 }}>{err}</div>}
      {!list ? <div className="db-empty">Loading…</div> : list.length === 0 ? <div className="db-empty">No task time this day.</div> : (
        <table className="db-tbl">
          <thead><tr><th>Task</th><th>Started</th><th className="num">Time</th><th className="num"></th></tr></thead>
          <tbody>{list.map(e => edit?.id === e.id ? (
            <tr key={e.id}><td colSpan={4}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{e.task || 'Task'}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <label style={{ fontSize: 12, fontWeight: 700 }}>Hours<input type="number" step="0.25" min="0.25" className="db-sel" style={{ display: 'block', width: 90, minWidth: 0 }} value={edit.hours} onChange={x => setEdit({ ...edit, hours: x.target.value })} /></label>
                <label style={{ fontSize: 12, fontWeight: 700 }}>Date<input type="date" className="db-sel" style={{ display: 'block', minWidth: 0 }} value={edit.date} onChange={x => setEdit({ ...edit, date: x.target.value })} /></label>
                <label style={{ fontSize: 12, fontWeight: 700, flex: 1 }}>Note<input className="db-sel" style={{ display: 'block', width: '100%', minWidth: 0, boxSizing: 'border-box' }} value={edit.note} onChange={x => setEdit({ ...edit, note: x.target.value })} /></label>
                <button className="btn btn-primary" disabled={busy} onClick={() => act(e, 'edit', { minutes: Math.round(parseFloat(edit.hours) * 60), date: edit.date, note: edit.note })}>Save</button>
                <button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
              </div>
            </td></tr>
          ) : (
            <tr key={e.id}>
              <td><b>{e.task || 'Task'}</b>{e.project && <div className="page-sub" style={{ fontSize: 11.5 }}>{e.project}</div>}{e.note && <div className="page-sub" style={{ fontSize: 11.5 }}>“{e.note}”</div>}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{atET(e.started_at)}</td>
              <td className="num" style={{ whiteSpace: 'nowrap' }}>{e.running ? <b style={{ color: '#16A34A' }}>⏱ {hm(e.minutes)}</b> : hm(e.minutes)}</td>
              <td className="num" style={{ whiteSpace: 'nowrap' }}>
                {e.running && <button className="btn btn-ghost" style={{ padding: '3px 9px', fontSize: 12 }} disabled={busy} onClick={() => act(e, 'stop')}>⏹ Stop</button>}
                <button className="btn btn-ghost" style={{ padding: '3px 9px', fontSize: 12, marginLeft: 4 }} disabled={busy} onClick={() => setEdit({ id: e.id, hours: String(Math.round((e.minutes / 60) * 100) / 100), date: String(e.started_at).slice(0, 10), note: e.note || '' })}>Edit</button>
                {canDelete && <button className="btn btn-ghost" style={{ padding: '3px 9px', fontSize: 12, marginLeft: 4, color: '#B91C1C' }} disabled={busy} onClick={() => act(e, 'delete')}>Delete</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </WoModal>
  )
}


// Hover (or tap) an hour's "Who's on" to see everyone assigned that hour: their interval and status.
const BH_CSS = `
.bh-cell { position: relative; cursor: default; outline: none; }
.bh-names { border-bottom: 1px dashed color-mix(in srgb, var(--ink-soft) 55%, transparent); }
.bh-peek { display: none; position: absolute; z-index: 40; top: calc(100% + 6px); left: -10px; width: 380px; max-width: 80vw; background: var(--surface); color: var(--ink);
  border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 16px 36px rgba(15,23,42,.18); padding: 12px 14px; text-align: left; }
.bh-cell:hover .bh-peek, .bh-cell:focus-within .bh-peek, .bh-cell.pinned .bh-peek { display: block; }
.bh-peek-row { display: flex; align-items: center; gap: 9px; padding: 6px 0; border-bottom: 1px solid var(--line); font-size: 12.5px; }
.bh-peek-row:last-of-type { border-bottom: 0; }
`
function HourPeek({ h, day, canNudge, busy, onAlert }) {
  const now = new Date()
  const today = todayET() === day
  const nowMin = today ? (() => { const t = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' })); return t.getHours() * 60 + t.getMinutes() })() : null
  const mins = (t) => { const [a, b] = String(t || '0:0').split(':').map(Number); return a * 60 + b }
  const statusOf = (p) => {
    if (p.status === 'no_show') return ['No-show', '#B91C1C']
    if (p.checked_out_at) return [`Done · ${atET(p.checked_in_at || p.checked_out_at)}–${atET(p.checked_out_at)}`, '#64748B']
    if (p.checked_in_at) return [`● In at ${atET(p.checked_in_at)}`, '#16A34A']
    if (day < todayET() || (today && nowMin >= mins(p.end))) return ['Never checked in', '#B91C1C']
    if (today && nowMin >= mins(p.start)) return [`Not checked in · ${nowMin - mins(p.start)} min`, '#DC2626']
    return ['Scheduled', '#2563EB']
  }
  return (
    <div className="bh-peek" role="tooltip" onClick={e => e.stopPropagation()}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
        <b style={{ fontSize: 13.5 }}>{hourLabel(h.hour)}</b>
        <span className="page-sub" style={{ fontSize: 12 }}>{h.filled} of {h.spots} spots filled</span>
      </div>
      {h.people.length === 0 ? <div className="page-sub" style={{ fontSize: 12.5, padding: '4px 0' }}>Nobody assigned yet.</div> : h.people.map((p, i) => {
        const [st, col] = statusOf(p)
        return (
          <div key={p.id + i} className="bh-peek-row">
            <span className="db-av" style={{ width: 26, height: 26, fontSize: 10.5 }}>{p.name ? initials(p.name) : '·'}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name || 'A team member'}</b>
              <span className="page-sub" style={{ fontSize: 11.5 }}>{fmtTime(p.start)} – {fmtTime(p.end)}{p.role ? ` · ${p.role}` : ''}</span>
            </span>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: col, whiteSpace: 'nowrap' }}>{st}</span>
          </div>
        )
      })}
      {h.open > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: '#B45309', flex: 1 }}>{h.open} open spot{h.open === 1 ? '' : 's'}</span>
          {canNudge && <button className="btn btn-ghost" style={{ padding: '3px 10px', fontSize: 12 }} disabled={busy} onClick={onAlert}>🔔 Alert available</button>}
        </div>
      )}
    </div>
  )
}
