// ============================================================
//  SupervisorLive — the Supervisor page for new portals (Becky 12/17): what is happening RIGHT NOW.
//  Modeled on Five9 Supervisor: My views (custom widget views per supervisor) · Agents · Queues (ACD status) ·
//  Campaigns · Live calls. Storm / emergency closure lives in Phone setup; TV links live on the Wallboard.
//  Silent monitoring: Monitor an agent and you silently join every call they take until you stop (Listen /
//  Whisper / Barge switchable). Data: sup_now (every 5 s), views: sup_views_get / sup_views_set.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useVoice } from '../lib/voice'
import { cxControl, startMonitor } from '../lib/cx'
import CxLiveBoard from './CxLiveBoard'
import SupervisorWallboard from '../modules/SupervisorWallboard'

const TEAL = 'var(--gd, #00728A)'
const LINE = 'light-dark(#E2E8EC, #1B2C33)'
const MUTED = 'light-dark(#5B6B73, #9DB2BA)'
const SOFT = 'light-dark(#F3F6F8, #0E1E24)'
const RED = 'light-dark(#B42318, #ff9b8f)'
const AMBER = 'light-dark(#8A5A00, #e5b04a)'
const GREEN = 'light-dark(#0F7B5C, #3DD6A3)'
const S = {
  card: { background: 'light-dark(#fff, #0A181D)', color: 'light-dark(#0B1A20, #E6F1F5)', border: `1px solid ${LINE}`, borderRadius: 16, padding: '16px 18px' },
  h2: { fontSize: 21, fontWeight: 800, margin: 0 },
  h3: { fontSize: 15.5, fontWeight: 800, margin: 0 },
  sub: { color: MUTED, fontSize: 13, margin: 0 },
  btn: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', color: 'inherit', borderRadius: 10, padding: '7px 12px', fontWeight: 700, cursor: 'pointer', minHeight: 36, fontFamily: 'inherit', fontSize: 13.5 },
  sm: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', color: 'inherit', borderRadius: 8, padding: '3px 9px', fontWeight: 700, cursor: 'pointer', minHeight: 30, fontFamily: 'inherit', fontSize: 12.5 },
  pri: { border: 0, background: TEAL, color: '#fff', borderRadius: 10, padding: '7px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 36, fontFamily: 'inherit', fontSize: 13.5 },
  link: { border: 0, background: 'none', color: TEAL, fontWeight: 700, cursor: 'pointer', padding: '4px 6px', fontFamily: 'inherit', fontSize: 13.5 },
  in: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', borderRadius: 10, padding: '7px 10px', minHeight: 36, fontSize: 14, fontFamily: 'inherit', color: 'inherit' },
  th: { textAlign: 'left', fontSize: 12, color: MUTED, fontWeight: 700, padding: '9px 10px', borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap', background: SOFT },
  thn: { textAlign: 'right', fontSize: 12, color: MUTED, fontWeight: 700, padding: '9px 10px', borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap', background: SOFT },
  td: { padding: '10px', borderBottom: `1px solid ${LINE}`, verticalAlign: 'middle', fontSize: 14 },
  tdn: { padding: '10px', borderBottom: `1px solid ${LINE}`, verticalAlign: 'middle', fontSize: 14, textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  pill: { display: 'inline-flex', alignItems: 'center', gap: 5, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' },
  tabs: { display: 'flex', gap: 2, borderBottom: `1px solid ${LINE}`, overflowX: 'auto', marginBottom: 14 },
  tab: { border: 0, background: 'none', padding: '11px 14px 9px', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', color: MUTED, borderBottom: '3px solid transparent', fontFamily: 'inherit', whiteSpace: 'nowrap' },
  tabOn: { color: 'light-dark(#0B1A20, #E6F1F5)', borderBottomColor: TEAL },
}
const STATE = {
  on_call: ['On a call', 'light-dark(#E1F3FA, #0E2730)', TEAL],
  ringing: ['Ringing', 'light-dark(#E1F3FA, #0E2730)', TEAL],
  ready: ['Ready', 'light-dark(#E3F6EF, #0D2A22)', GREEN],
  wrap: ['Wrapping up', 'light-dark(#EDE9FE, #1a1339)', 'light-dark(#6D28D9, #b79cf5)'],
  not_ready: ['Not ready', 'light-dark(#FFF4DE, #2b2210)', AMBER],
  offline: ['Logged out', SOFT, MUTED],
}
const mmss = s => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)
const since = t => (t ? Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / 1000)) : null)
const pct = v => (v == null ? '—' : `${v}%`)
const uid = () => Math.random().toString(36).slice(2, 9)

// ---------------- data ----------------
function useNow(clientId) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [, tick] = useState(0)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('sup_now', clientId ? { p_client: clientId } : {})
    if (error) setErr(error.message); else { setD(data); setErr('') }
  }, [clientId])
  useEffect(() => { load(); const t = setInterval(load, 5000); const u = setInterval(() => tick(x => x + 1), 1000); return () => { clearInterval(t); clearInterval(u) } }, [load])
  return { d, err, load }
}

// ---------------- widgets ----------------
// value(d, filter) → [shown value, tone] ; filter = queue key "line_id|queue" or ''
const qOf = (d, f) => (f ? (d.queues || []).find(q => `${q.line_id}|${q.queue}` === f) : null)
const TILES = {
  active_agents: { label: 'Active agents', v: d => [d.totals.active_agents] },
  ready: { label: 'Ready for calls', v: (d, f) => [f ? qOf(d, f)?.ready ?? 0 : d.totals.ready, 'good'] },
  not_ready: { label: 'Not ready', v: d => [d.totals.not_ready, d.totals.not_ready > 0 ? 'warn' : null] },
  on_call: { label: 'On calls', v: (d, f) => [f ? qOf(d, f)?.on_call ?? 0 : d.totals.on_call] },
  wrap: { label: 'Wrapping up', v: d => [d.totals.wrap] },
  in_queue: { label: 'Calls in queue', v: (d, f) => { const n = f ? qOf(d, f)?.waiting ?? 0 : d.totals.in_queue; return [n, n > 0 ? 'bad' : 'good'] } },
  longest_wait: { label: 'Longest wait now', v: (d, f) => { const s = f ? qOf(d, f)?.longest : d.totals.longest_wait; return [s == null ? '—' : mmss(s), s > 120 ? 'bad' : s > 30 ? 'warn' : null] } },
  service_level: { label: 'Service level today', v: (d, f) => { const v = f ? qOf(d, f)?.sl : d.totals.service_level; return [pct(v), v == null ? null : v >= 80 ? 'good' : v >= 60 ? 'warn' : 'bad'] } },
  asa: { label: 'Avg speed of answer', v: (d, f) => [mmss(f ? qOf(d, f)?.asa : d.totals.asa)] },
  abandon_rate: { label: 'Abandon rate today', v: d => { const v = d.totals.abandon_rate; return [pct(v), v == null ? null : v <= 5 ? 'good' : v <= 10 ? 'warn' : 'bad'] } },
  abandoned: { label: 'Abandoned today', v: (d, f) => [f ? qOf(d, f)?.abandoned ?? 0 : d.totals.abandoned] },
  handled: { label: 'Calls handled today', v: (d, f) => [f ? qOf(d, f)?.answered ?? 0 : d.totals.handled] },
  aht: { label: 'Avg handle time', v: d => [mmss(d.totals.aht)] },
  callbacks: { label: 'Callbacks waiting', v: d => [d.totals.callbacks, d.totals.callbacks > 0 ? 'warn' : null] },
  voicemails: { label: 'New voicemails', v: d => [d.totals.voicemails, d.totals.voicemails > 0 ? 'warn' : null] },
}
const TABLES = { agents: 'Agents right now', queues: 'Queues (ACD status)', campaigns: 'Campaigns', live: 'Live calls' }
const QUEUE_OK = ['ready', 'on_call', 'in_queue', 'longest_wait', 'service_level', 'asa', 'abandoned', 'handled']
const DEFAULT_VIEWS = () => [{
  id: 'default', name: 'My view', widgets: [
    { id: uid(), type: 'active_agents' }, { id: uid(), type: 'ready' }, { id: uid(), type: 'not_ready' }, { id: uid(), type: 'on_call' },
    { id: uid(), type: 'in_queue' }, { id: uid(), type: 'longest_wait' }, { id: uid(), type: 'service_level' }, { id: uid(), type: 'abandon_rate' },
    { id: uid(), type: 'queues', size: 'full' }, { id: uid(), type: 'agents', size: 'full' },
  ],
}]
const TONE = { good: GREEN, warn: AMBER, bad: RED }

function Tile({ w, d, edit, onChange, onRemove, onMove }) {
  const t = TILES[w.type]
  const [v, tone] = t.v(d, w.filter || '')
  const q = qOf(d, w.filter)
  return (
    <div style={{ ...S.card, padding: '14px 16px', minHeight: 132, display: 'flex', flexDirection: 'column', position: 'relative', borderTop: tone ? `4px solid ${TONE[tone]}` : `1px solid ${LINE}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
        <b style={{ fontSize: 13.5 }}>{w.title || t.label}</b>
        {edit && <span style={{ display: 'flex', gap: 2 }}><button style={{ ...S.sm, minHeight: 24, padding: '0 6px' }} onClick={() => onMove(-1)} aria-label="Move left">←</button><button style={{ ...S.sm, minHeight: 24, padding: '0 6px' }} onClick={() => onMove(1)} aria-label="Move right">→</button><button style={{ ...S.sm, minHeight: 24, padding: '0 6px', color: RED }} onClick={onRemove} aria-label="Remove widget">✕</button></span>}
      </div>
      <div style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.1, margin: 'auto 0', textAlign: 'center', color: tone ? TONE[tone] : undefined, fontVariantNumeric: 'tabular-nums' }}>{v}</div>
      <div style={{ ...S.sub, textAlign: 'center', fontSize: 12.5 }}>{q ? `${q.line} · ${q.label}` : 'All queues'}</div>
      {edit && QUEUE_OK.includes(w.type) && (
        <select value={w.filter || ''} onChange={e => onChange({ ...w, filter: e.target.value })} style={{ ...S.in, marginTop: 6, minHeight: 30, fontSize: 12.5, padding: '3px 6px' }} aria-label="Queue">
          <option value="">All queues</option>{(d.queues || []).map(x => <option key={x.line_id + x.queue} value={`${x.line_id}|${x.queue}`}>{x.line} · {x.label}</option>)}
        </select>
      )}
    </div>
  )
}

// ---------------- tables ----------------
function AgentsTable({ d, monitor, onMonitor, onState, compact }) {
  const [busy, setBusy] = useState(null)
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>{['Agent', 'State', 'Time in state', 'Talking with', 'Handled today', 'Avg handle', 'Skills', ''].filter((_, i) => !compact || ![5, 6].includes(i)).map((h, i) => <th key={i} style={[2, 4, 5].includes(i) ? S.thn : S.th}>{h}</th>)}</tr></thead>
        <tbody>
          {(d.agents || []).length === 0 && <tr><td colSpan={8} style={{ ...S.td, color: MUTED, textAlign: 'center' }}>No agents on this account yet. Add them in Phone setup → Agents.</td></tr>}
          {(d.agents || []).map(a => {
            const [l, bg, fg] = STATE[a.state] || STATE.offline
            const watching = monitor?.agentId === a.id
            return (
              <tr key={a.id} style={watching ? { background: 'light-dark(#E1F3FA, #0E2730)' } : null}>
                <td style={{ ...S.td, fontWeight: 700 }}>{a.name}</td>
                <td style={S.td}><span style={{ ...S.pill, background: bg, color: fg }}>{l}{a.state === 'not_ready' && a.reason ? ` · ${a.reason}` : ''}</span></td>
                <td style={S.tdn}>{a.state === 'offline' ? '—' : mmss(since(a.since))}</td>
                <td style={S.td}>{a.call_with || <span style={{ color: MUTED }}>—</span>}</td>
                <td style={S.tdn}>{a.handled}</td>
                {!compact && <td style={S.tdn}>{mmss(a.aht)}</td>}
                {!compact && <td style={S.td}><span style={{ color: MUTED, fontSize: 12.5 }}>{(a.skills || []).map(s => { const [k, v] = s.split(':'); return `${k.replace(/\b\w/g, c => c.toUpperCase())} ${v}` }).join(' · ') || '—'}</span></td>}
                <td style={{ ...S.td, whiteSpace: 'nowrap', textAlign: 'right' }}>
                  {a.state !== 'offline' && (watching
                    ? <button style={{ ...S.sm, borderColor: RED, color: RED }} onClick={() => onMonitor(null)}>Stop monitoring</button>
                    : <button style={S.sm} title="Silently listen to every call this agent takes until you stop" onClick={() => onMonitor(a)}>🎧 Monitor</button>)}
                  {onState && !['offline', 'on_call', 'ringing'].includes(a.state) && <>
                    {a.state !== 'not_ready' && <button style={{ ...S.sm, marginLeft: 4 }} disabled={busy === a.id} onClick={async () => { setBusy(a.id); await onState(a, 'not_ready'); setBusy(null) }}>Not ready</button>}
                    <button style={{ ...S.sm, marginLeft: 4 }} disabled={busy === a.id} onClick={async () => { setBusy(a.id); await onState(a, 'offline'); setBusy(null) }}>Log out</button>
                  </>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
function QueuesTable({ d }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={S.th}>Queue</th><th style={S.th}>Skill</th>{['In queue', 'Longest wait', 'Agents', 'Ready', 'On calls', 'Offered today', 'Answered', 'Abandoned', 'Service level', 'Speed of answer'].map(h => <th key={h} style={S.thn}>{h}</th>)}</tr></thead>
        <tbody>
          {(d.queues || []).length === 0 && <tr><td colSpan={12} style={{ ...S.td, color: MUTED, textAlign: 'center' }}>No queues yet. Add a line in Phone setup.</td></tr>}
          {(d.queues || []).map(q => (
            <tr key={q.line_id + q.queue}>
              <td style={S.td}><b>{q.label}</b><div style={{ ...S.sub, fontSize: 12 }}>{q.line}</div></td>
              <td style={S.td}>{q.skill ? q.skill.replace(/\b\w/g, c => c.toUpperCase()) : <span style={{ color: MUTED }}>Anyone</span>}</td>
              <td style={{ ...S.tdn, fontWeight: 800, color: q.waiting ? RED : undefined }}>{q.waiting}</td>
              <td style={{ ...S.tdn, color: q.longest > 120 ? RED : q.longest > 30 ? AMBER : undefined, fontWeight: q.longest ? 700 : 400 }}>{q.longest == null ? '—' : mmss(q.longest)}</td>
              <td style={S.tdn}>{q.staffed}</td>
              <td style={{ ...S.tdn, color: q.ready ? GREEN : q.staffed ? RED : undefined, fontWeight: 700 }}>{q.ready}</td>
              <td style={S.tdn}>{q.on_call}</td><td style={S.tdn}>{q.offered}</td><td style={S.tdn}>{q.answered}</td>
              <td style={{ ...S.tdn, color: q.abandoned ? RED : undefined }}>{q.abandoned}</td>
              <td style={{ ...S.tdn, color: q.sl == null ? undefined : q.sl >= 80 ? GREEN : q.sl >= 60 ? AMBER : RED, fontWeight: 700 }}>{pct(q.sl)}</td>
              <td style={S.tdn}>{mmss(q.asa)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(d.queues || []).some(q => q.staffed && !q.ready && q.waiting) && <p style={{ ...S.sub, color: RED, fontWeight: 700, marginTop: 8 }}>A queue has callers waiting and nobody ready.</p>}
    </div>
  )
}
const CSTATE = { Open: GREEN, Running: GREEN, 'Emergency closed': RED, 'Closed (after hours)': MUTED, Paused: AMBER, Off: MUTED, 'No number yet': AMBER, Draft: MUTED }
function CampaignsTable({ d }) {
  const rows = d.campaigns || []
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>{['Campaign', 'Type', 'State', 'Mode', 'Current action'].map(h => <th key={h} style={S.th}>{h}</th>)}{['Agents ready', 'On calls', 'In queue', 'Today', 'Records ready'].map(h => <th key={h} style={S.thn}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={10} style={{ ...S.td, color: MUTED, textAlign: 'center' }}>No lines or campaigns yet.</td></tr>}
          {rows.map(c => {
            const inb = c.type === 'Inbound'
            const action = inb ? (c.state !== 'Open' ? '—' : c.waiting ? `${c.waiting} waiting` : c.on_calls ? 'Handling calls' : 'Waiting for calls') : c.action
            return (
              <tr key={c.id}>
                <td style={S.td}><b>{c.name}</b>{inb && c.number && <div style={{ ...S.sub, fontSize: 12 }}>{c.number}</div>}</td>
                <td style={S.td}>{c.type}</td>
                <td style={S.td}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: CSTATE[c.state] || 'inherit' }}><span style={{ width: 9, height: 9, borderRadius: 9, background: CSTATE[c.state] || MUTED }} />{c.state}</span></td>
                <td style={S.td}>{c.mode}</td>
                <td style={S.td}>{action}</td>
                <td style={S.tdn}>{c.agents_ready}</td><td style={S.tdn}>{c.on_calls}</td>
                <td style={{ ...S.tdn, color: c.waiting ? RED : undefined, fontWeight: c.waiting ? 800 : 400 }}>{inb ? c.waiting : '—'}</td>
                <td style={S.tdn}>{inb ? `${c.handled} handled · ${c.abandoned} abandoned` : `${c.attempts} dialed · ${c.contacted} reached`}</td>
                <td style={S.tdn}>{inb ? '—' : `${c.records_ready} of ${c.records_total}`}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// ---------------- silent monitoring (follow an agent) ----------------
function useMonitor(d) {
  const voice = useVoice()
  const [m, setM] = useState(null)             // { agentId, name, mode, callId, call, shared }
  const [err, setErr] = useState('')
  const busy = useRef(false)
  const leaveCall = useCallback(cur => {
    try { if (cur?.call) cur.call.disconnect(); else if (cur?.shared) voice?.hangUp() } catch { /* */ }
  }, [voice])
  const join = useCallback(async (cur, callId, label) => {
    if (busy.current) return
    busy.current = true; setErr('')
    try {
      if (voice?.monitorCall) { voice.monitorCall(callId, cur.mode, label); setM(x => x && { ...x, callId, shared: true, call: null }) }
      else { const call = await startMonitor(callId, cur.mode, () => setM(x => (x && x.callId === callId ? { ...x, callId: null, call: null } : x))); setM(x => x && { ...x, callId, call }) }
    } catch (e) { setErr(e.message) } finally { busy.current = false }
  }, [voice])
  // follow: when the agent picks up a new call, join it silently
  useEffect(() => {
    if (!m || !d) return
    const a = (d.agents || []).find(x => x.id === m.agentId)
    const callId = a?.call_id || null
    if (callId && callId !== m.callId) join(m, callId, `${a.name} · ${a.call_with || 'caller'}`)
    else if (!callId && m.callId) { leaveCall(m); setM(x => x && { ...x, callId: null, call: null, shared: false }) }
  }, [d, m, join, leaveCall])
  const start = a => { if (m) leaveCall(m); setM(a ? { agentId: a.id, name: a.name, mode: 'listen', callId: null } : null) }
  const mode = async md => { if (!m) return; setM({ ...m, mode: md }); if (m.callId) { try { await cxControl('monitor_mode', m.callId, { mode: md }) } catch (e) { setErr(e.message) } } }
  useEffect(() => () => { if (m) leaveCall(m) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return { m, err, start, mode }
}
function MonitorBar({ mon, d }) {
  const { m, err, start, mode } = mon
  if (!m) return null
  const a = (d?.agents || []).find(x => x.id === m.agentId)
  return (
    <div role="status" style={{ ...S.card, padding: '10px 14px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', borderColor: TEAL, background: 'light-dark(#E1F3FA, #0E2730)', position: 'sticky', top: 8, zIndex: 5 }}>
      <span style={{ fontSize: 20 }} aria-hidden="true">🎧</span>
      <div style={{ flex: '1 1 260px' }}>
        <b>Monitoring {m.name}</b>
        <div style={S.sub}>{m.callId ? `On a call with ${a?.call_with || 'a caller'} · ${m.mode === 'listen' ? 'listening silently, nobody hears you' : m.mode === 'whisper' ? 'whispering, only the agent hears you' : 'barged in, everyone hears you'}` : `Waiting for ${m.name.split(' ')[0]}’s next call. You’ll join it silently.`}</div>
        {err && <div style={{ color: RED, fontSize: 13 }}>{err}</div>}
      </div>
      <div style={{ display: 'flex', gap: 4 }}>
        {[['listen', 'Listen'], ['whisper', 'Whisper'], ['barge', 'Barge']].map(([k, l]) => <button key={k} onClick={() => mode(k)} style={{ ...S.sm, ...(m.mode === k ? { background: TEAL, color: '#fff', borderColor: TEAL } : {}) }}>{l}</button>)}
        <button onClick={() => start(null)} style={{ ...S.sm, borderColor: RED, color: RED }}>Stop</button>
      </div>
    </div>
  )
}

// ---------------- My views ----------------
function MyViews({ d, clientId, mon, onState }) {
  const [views, setViews] = useState(null)
  const [cur, setCur] = useState('default')
  const [edit, setEdit] = useState(false)
  const [adding, setAdding] = useState(false)
  const args = useMemo(() => (clientId ? { p_client: clientId } : {}), [clientId])
  useEffect(() => {
    supabase.rpc('sup_views_get', args).then(({ data }) => {
      const v = Array.isArray(data) && data.length ? data : DEFAULT_VIEWS()
      setViews(v)
      try { const k = localStorage.getItem('sup-view-' + (clientId || 'me')); if (k && v.some(x => x.id === k)) setCur(k); else setCur(v[0].id) } catch { setCur(v[0].id) }
    })
  }, [args, clientId])
  const save = useCallback(v => { setViews(v); supabase.rpc('sup_views_set', { ...args, p_views: v }) }, [args])
  if (!views) return <div style={S.card}>Loading your views…</div>
  const view = views.find(v => v.id === cur) || views[0]
  const setView = nv => save(views.map(v => (v.id === view.id ? nv : v)))
  const pick = id => { setCur(id); try { localStorage.setItem('sup-view-' + (clientId || 'me'), id) } catch { /* */ } }
  const ws = view.widgets || []
  const move = (i, dlt) => { const n = [...ws]; const j = i + dlt; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setView({ ...view, widgets: n }) }
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select value={view.id} onChange={e => pick(e.target.value)} style={{ ...S.in, fontWeight: 800, fontSize: 16 }} aria-label="View">{views.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
          {edit && <span style={{ ...S.pill, background: 'light-dark(#FFF4DE, #2b2210)', color: AMBER }}>Editing</span>}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {edit ? <>
            <button style={S.pri} onClick={() => setAdding(true)}>+ Add widget</button>
            <button style={S.btn} onClick={() => { const n = window.prompt('Rename this view', view.name); if (n?.trim()) setView({ ...view, name: n.trim() }) }}>Rename</button>
            <button style={S.btn} onClick={() => { const id = uid(); save([...views, { ...JSON.parse(JSON.stringify(view)), id, name: view.name + ' copy' }]); pick(id) }}>Duplicate</button>
            <button style={{ ...S.btn, color: RED }} disabled={views.length < 2} onClick={() => { if (!window.confirm(`Delete the “${view.name}” view?`)) return; const n = views.filter(v => v.id !== view.id); save(n); pick(n[0].id) }}>Delete</button>
            <button style={S.btn} onClick={() => { if (window.confirm('Put this view back to the standard widgets?')) setView({ ...view, widgets: DEFAULT_VIEWS()[0].widgets }) }}>Reset</button>
            <button style={S.pri} onClick={() => setEdit(false)}>Done</button>
          </> : <>
            <button style={S.btn} onClick={() => { const id = uid(); const n = window.prompt('Name your new view', 'New view'); if (!n?.trim()) return; save([...views, { id, name: n.trim(), widgets: [] }]); pick(id); setEdit(true) }}>+ New view</button>
            <button style={S.btn} onClick={() => setEdit(true)}>Customize</button>
          </>}
        </div>
      </div>
      {ws.length === 0 && <div style={{ ...S.card, textAlign: 'center', padding: 40 }}><b>This view is empty</b><p style={S.sub}>Click <b>+ Add widget</b> to choose what to watch.</p>{!edit && <button style={{ ...S.pri, marginTop: 10 }} onClick={() => { setEdit(true); setAdding(true) }}>+ Add widget</button>}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
        {ws.map((w, i) => TILES[w.type]
          ? <Tile key={w.id} w={w} d={d} edit={edit} onChange={nw => setView({ ...view, widgets: ws.map(x => (x.id === w.id ? nw : x)) })} onRemove={() => setView({ ...view, widgets: ws.filter(x => x.id !== w.id) })} onMove={dl => move(i, dl)} />
          : TABLES[w.type] ? (
            <div key={w.id} style={{ ...S.card, gridColumn: '1 / -1', padding: w.type === 'live' ? 0 : '14px 16px', overflow: 'hidden' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', marginBottom: w.type === 'live' ? 0 : 8, padding: w.type === 'live' ? '14px 16px 0' : 0 }}>
                <h3 style={S.h3}>{TABLES[w.type]}</h3>
                {edit && <span style={{ display: 'flex', gap: 2 }}><button style={{ ...S.sm, minHeight: 24, padding: '0 6px' }} onClick={() => move(i, -1)} aria-label="Move up">↑</button><button style={{ ...S.sm, minHeight: 24, padding: '0 6px' }} onClick={() => move(i, 1)} aria-label="Move down">↓</button><button style={{ ...S.sm, minHeight: 24, padding: '0 6px', color: RED }} onClick={() => setView({ ...view, widgets: ws.filter(x => x.id !== w.id) })} aria-label="Remove widget">✕</button></span>}
              </div>
              {w.type === 'agents' ? <AgentsTable d={d} monitor={mon.m} onMonitor={mon.start} onState={onState} compact />
                : w.type === 'queues' ? <QueuesTable d={d} /> : w.type === 'campaigns' ? <CampaignsTable d={d} />
                : <CxLiveBoard clientId={clientId} controls links={false} />}
            </div>
          ) : null)}
      </div>
      {adding && (
        <div role="dialog" aria-modal="true" aria-label="Add a widget" onMouseDown={e => { if (e.target === e.currentTarget) setAdding(false) }} style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(6,16,20,.5)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '6vh 12px', overflowY: 'auto' }}>
          <div style={{ ...S.card, width: '100%', maxWidth: 720 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}><h3 style={{ ...S.h3, fontSize: 18 }}>Add a widget</h3><button style={S.sm} onClick={() => setAdding(false)} aria-label="Close">✕</button></div>
            <div style={{ ...S.sub, fontWeight: 700, margin: '6px 0' }}>Numbers</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
              {Object.entries(TILES).map(([k, t]) => <button key={k} style={{ ...S.btn, textAlign: 'left' }} onClick={() => { setView({ ...view, widgets: [...ws, { id: uid(), type: k }] }); setAdding(false) }}>{t.label}</button>)}
            </div>
            <div style={{ ...S.sub, fontWeight: 700, margin: '14px 0 6px' }}>Tables</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
              {Object.entries(TABLES).map(([k, l]) => <button key={k} style={{ ...S.btn, textAlign: 'left' }} onClick={() => { setView({ ...view, widgets: [...ws, { id: uid(), type: k, size: 'full' }] }); setAdding(false) }}>{l}</button>)}
            </div>
            <p style={{ ...S.sub, marginTop: 12 }}>Tip: number widgets can follow one queue. Click Customize, then pick the queue under the number.</p>
          </div>
        </div>
      )}
    </>
  )
}

// ---------------- page ----------------
const PTABS = [['views', 'My views'], ['agents', 'Agents'], ['queues', 'Queues'], ['campaigns', 'Campaigns'], ['live', 'Live calls']]
export default function SupervisorLive({ clientId = null, brands = null, locations = null }) {
  const { d, err, load } = useNow(clientId)
  const mon = useMonitor(d)
  const [tab, setTab] = useState(() => { try { return localStorage.getItem('sup-tab') || 'views' } catch { return 'views' } })
  const go = k => { setTab(k); try { localStorage.setItem('sup-tab', k) } catch { /* */ } }
  const [actErr, setActErr] = useState('')
  const onState = async (a, state) => {
    setActErr('')
    const { error } = await supabase.rpc('sup_agent_set', { p_profile: a.id, p_state: state, p_client: clientId || null })
    if (error) setActErr(error.message); else load()
  }
  const t = d?.totals
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div><h2 style={S.h2}>Supervisor</h2><p style={S.sub}>What’s happening right now. Updates every 5 seconds{d?.at ? ` · last update ${new Date(d.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : ''}.</p></div>
        {t && <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13.5 }}>
          <span><b style={{ color: t.in_queue ? RED : undefined }}>{t.in_queue}</b> in queue</span>
          <span><b style={{ color: GREEN }}>{t.ready}</b> ready</span><span><b>{t.on_call}</b> on calls</span>
          <span><b style={{ color: t.not_ready ? AMBER : undefined }}>{t.not_ready}</b> not ready</span>
          <span>SL <b>{pct(t.service_level)}</b></span>
        </div>}
      </div>
      <MonitorBar mon={mon} d={d} />
      {(err || actErr) && <div style={{ ...S.card, color: RED, padding: '10px 14px' }}>{err || actErr}</div>}
      <div role="tablist" style={S.tabs}>{PTABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)} style={{ ...S.tab, ...(tab === k ? S.tabOn : {}) }}>{l}</button>)}</div>
      {!d ? <div style={S.card}>{err ? 'Couldn’t load.' : 'Loading…'}</div>
        : tab === 'views' ? <MyViews d={d} clientId={clientId} mon={mon} onState={onState} />
        : tab === 'agents' ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={S.card}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}><h3 style={S.h3}>Agents right now</h3><span style={S.sub}>🎧 Monitor silently joins every call the agent takes until you stop.</span></div>
              <AgentsTable d={d} monitor={mon.m} onMonitor={mon.start} onState={onState} /></div>
            <SupervisorWallboard clientId={clientId} brands={brands} locations={locations} section="supervisor" />
          </div>
        )
        : tab === 'queues' ? <div style={S.card}><h3 style={{ ...S.h3, marginBottom: 8 }}>Queues (ACD status)</h3><QueuesTable d={d} /></div>
        : tab === 'campaigns' ? <div style={S.card}><h3 style={{ ...S.h3, marginBottom: 8 }}>Campaigns</h3><CampaignsTable d={d} /><p style={{ ...S.sub, marginTop: 10 }}>Open, close or change a line in Phone setup. Emergency closure is in Phone setup → Hours & closures.</p></div>
        : <CxLiveBoard clientId={clientId} controls links={false} />}
    </div>
  )
}
