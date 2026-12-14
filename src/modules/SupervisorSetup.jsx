// ============================================================
//  SUPERVISOR SETUP (Brittney 12/4, STAGING)
//  Admin settings → Configuration → Supervisor. Per workspace (Opsis CX or a client picked in Workspace).
//  Every setting starts at how the Supervisor page works today, and nothing changes for a workspace until someone
//  saves — so GarageCo's Supervisor page stays the same unless a change is saved for GarageCo.
//  Each part has its own box (supervisor.setup_*); the server only saves parts the person has the box for.
//  Data: supervisor_cfg_get / supervisor_cfg_save / supervisor_cfg_reset / supervisor_history.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useWorkspace, OPSIS_CX } from '../lib/workspace'
import { opsPerm } from '../lib/permissions'

export const SUP_SECTIONS = [['storm', 'Storm / emergency switch', 'Storm switch'], ['live', 'Live calls', 'Live calls'], ['agents', 'CSR table', 'CSRs'],
  ['lines', 'Phone lines', 'Phone lines'], ['recent', 'Latest calls', 'Latest calls'], ['blocked', 'Blocked numbers', 'Blocked numbers']]
export const SUP_COLS = [['state', 'Status'], ['calls_in', 'In'], ['calls_out', 'Out'], ['handled', 'Handled'], ['intent', 'Intent'], ['booked', 'Booked'], ['intent_rate', 'Intent rate'],
  ['book_decision', 'Book / decision'], ['book_all', 'Book / all'], ['avg_talk', 'Avg talk'], ['avg_acw', 'Avg wrap-up'], ['logged_secs', 'Logged in']]
const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]
const ROLES = [['admin', 'Portal admins'], ['manager', 'Managers'], ['rm', 'RMs (their brand)'], ['gm', 'GMs (their location)']]

// today's page, written out — what a workspace gets until someone saves
export function supTodays() {
  return {
    name: '', refresh_secs: 30, range: 'today',
    roles: { admin: true, manager: true, rm: true, gm: true },
    sections: SUP_SECTIONS.map(s => ({ key: s[0], on: true, label: '' })),
    modes: { listen: true, whisper: true, barge: true }, links: true, chime: true,
    cols: Object.fromEntries(SUP_COLS.map(c => [c[0], true])), btn_not_ready: true, btn_logout: true, confirm_logout: true, wrap_secs: '', notready_secs: '',
    show_test: true, missed_red: true, recent_count: 12, recent_fields: { outcome: true, talk: true, source: true },
    storm_message: '', storm_max_days: '', block_days: '', allow_block: true,
  }
}
export function supMerge(saved) {
  const d = supTodays()
  if (!saved) return d
  const secs = (Array.isArray(saved.sections) ? saved.sections : []).filter(x => x && d.sections.some(y => y.key === x.key)).map(x => ({ ...d.sections.find(y => y.key === x.key), ...x }))
  d.sections.forEach(y => { if (!secs.some(x => x.key === y.key)) secs.push(y) })
  return { ...d, ...saved, sections: secs, roles: { ...d.roles, ...(saved.roles || {}) }, modes: { ...d.modes, ...(saved.modes || {}) },
    cols: { ...d.cols, ...(saved.cols || {}) }, recent_fields: { ...d.recent_fields, ...(saved.recent_fields || {}) } }
}

const PART_OF = { name: 'basics', refresh_secs: 'basics', range: 'basics', roles: 'roles', sections: 'sections', modes: 'live', links: 'live', chime: 'live',
  cols: 'agents', btn_not_ready: 'agents', btn_logout: 'agents', confirm_logout: 'agents', wrap_secs: 'agents', notready_secs: 'agents',
  show_test: 'lines', missed_red: 'lines', recent_count: 'lines', recent_fields: 'lines', storm_message: 'storm', storm_max_days: 'storm', block_days: 'storm', allow_block: 'storm' }
const input = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--card)', color: 'var(--ink)' }
const lab = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }
const card = { padding: 18, margin: 0 }
const h2 = { margin: '0 0 2px', fontSize: 17, fontWeight: 800 }
const sub = { margin: '0 0 10px', fontSize: 13 }
const chk = { display: 'grid', gridTemplateColumns: '17px 1fr', gap: 8, alignItems: 'center', minHeight: 32, fontSize: 14 }
const FS = { border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 10 }
const num = (label, value, onChange, hint) => (
  <label style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8, alignItems: 'center', fontSize: 13.5 }}>{label}
    <input style={input} value={value ?? ''} placeholder={hint} inputMode="numeric" onChange={e => onChange(e.target.value.replace(/[^\d]/g, ''))} /></label>)

export default function SupervisorSetup() {
  const { id, list, set, name } = useWorkspace({ local: true })
  const ws = id || OPSIS_CX
  const wsName = id ? name : 'Opsis CX'
  const can = Object.fromEntries(['basics', 'roles', 'sections', 'live', 'agents', 'lines', 'storm', 'history', 'reset'].map(k => [k, opsPerm('supervisor.setup_' + k)]))
  const canOpen = opsPerm('supervisor.setup')
  const [saved, setSaved] = useState(undefined)
  const [draft, setDraft] = useState(null)
  const [parts, setParts] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [hist, setHist] = useState(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    setSaved(undefined); setDraft(null); setHist(null)
    supabase.rpc('supervisor_cfg_get', { p_client: ws }).then(({ data, error }) => {
      if (!live) return
      if (error) { setMsg({ kind: 'err', text: error.message }); setSaved(null); setDraft(supMerge(null)); return }
      setSaved(data || null); setDraft(supMerge(data || null)); setParts(new Set())
    })
    return () => { live = false }
  }, [ws, tick])

  if (!canOpen) return <div className="page"><div className="card" style={{ padding: 18 }}>You don't have the "Open Supervisor setup" box. An administrator can check it for your role in Access &amp; Permissions.</div></div>
  if (!draft) return <div className="page"><p className="page-sub">Loading Supervisor setup…</p></div>

  const dirty = parts.size > 0
  const upd = (patch) => { setDraft(d => ({ ...d, ...patch })); setParts(p => new Set([...p, ...Object.keys(patch).map(k => PART_OF[k]).filter(Boolean)])) }
  const sec = (k, patch) => upd({ sections: draft.sections.map(s => (s.key === k ? { ...s, ...patch } : s)) })
  const move = (i, dl) => { const a = draft.sections.slice(), j = i + dl; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; upd({ sections: a }) }

  async function save() {
    setBusy(true); setMsg(null)
    const cfg = { ...draft, refresh_secs: Number(draft.refresh_secs) || 30, recent_count: Number(draft.recent_count) || 12 }
    const { error } = await supabase.rpc('supervisor_cfg_save', { p_ws: ws, p_cfg: cfg, p_parts: [...parts] })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: `Saved for ${wsName}. The Supervisor page picks it up the next time it loads.` }); setTick(t => t + 1)
  }
  async function reset() {
    if (!window.confirm(`Go back to today's Supervisor page for ${wsName}? This removes every saved Supervisor setting for this workspace.`)) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('supervisor_cfg_reset', { p_ws: ws })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: `Back to today's Supervisor page for ${wsName}.` }); setTick(t => t + 1)
  }
  async function showHistory() {
    const { data, error } = await supabase.rpc('supervisor_history', { p_ws: ws })
    setHist(error ? [] : (data || []))
    if (error) setMsg({ kind: 'err', text: error.message })
  }
  const lock = (k) => <span className="page-sub" style={{ fontSize: 12, fontWeight: 600 }}>{can[k] ? '' : '🔒 View only — needs its setup box'}</span>

  return (
    <div className="page" style={{ maxWidth: 1150 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 12 }}>
        <div>
          <h1 className="page-title" style={{ margin: '0 0 2px' }}>Supervisor</h1>
          <p className="page-sub" style={{ margin: 0 }}>What the Supervisor page shows and lets people do, for the workspace you pick.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={lab}>Workspace
            <select style={{ ...input, height: 44 }} value={id || ''} onChange={e => { if (dirty && !window.confirm('You have changes that are not saved. Leave them?')) return; set(e.target.value) }}>
              <option value="">Opsis CX</option>{(list || []).map(w => <option key={w.client_id} value={w.client_id}>{w.name}</option>)}
            </select></label>
          <a className="btn btn-ghost" href={id ? `/opsis-qa?client=${id}#v=supervisor` : "/w/supervisor"} target="_blank" rel="noreferrer" style={{ height: 44, display: 'inline-flex', alignItems: 'center' }}>Preview</a>
          {can.history && <button type="button" className="btn btn-ghost" style={{ height: 44 }} onClick={showHistory}>History</button>}
          <button type="button" className="btn btn-ghost" style={{ height: 44 }} disabled={!dirty || busy} onClick={() => { setDraft(supMerge(saved)); setParts(new Set()) }}>Discard</button>
          <button type="button" className="btn btn-primary" style={{ height: 44 }} disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      <div className="card" style={{ padding: '12px 16px', marginBottom: 14, background: '#FFF7E6', borderColor: '#F1D9A6', color: '#5C3D00', fontSize: 13.5 }}>
        {saved ? <>Saved settings are in use for <b>{wsName}</b>.</> : <><b>Nothing saved = today's page.</b> {wsName} sees the Supervisor page exactly as it is now until someone saves here.</>}
        {saved && can.reset && <button type="button" className="btn btn-ghost" style={{ marginLeft: 8, minHeight: 32 }} onClick={reset} disabled={busy}>Back to today's page</button>}
      </div>
      {msg && <div className="card" role="status" style={{ padding: '10px 14px', marginBottom: 14, fontWeight: 600, color: msg.kind === 'err' ? '#8A2A1B' : '#14623F' }}>{msg.text}</div>}
      {hist && <div className="card" style={{ padding: 14, marginBottom: 14, fontSize: 13 }}>
        <b>History</b> <button type="button" className="btn btn-ghost" style={{ minHeight: 28, marginLeft: 6 }} onClick={() => setHist(null)}>Close</button>
        {hist.length === 0 ? <div className="page-sub">No changes yet.</div> : hist.map((h, i) => <div key={i} className="page-sub">{new Date(h.changed_at).toLocaleString()} · {h.who} · {(h.parts || []).join(', ')}</div>)}
      </div>}

      <div style={{ display: 'grid', gap: 14 }}>
        <section className="card" style={card}>
          <h2 style={h2}>Basics {lock('basics')}</h2><p className="page-sub" style={sub}>Name, refresh and what the CSR table opens on.</p>
          <fieldset disabled={!can.basics} style={{ ...FS, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            <label style={lab}>Page name<input style={input} value={draft.name} placeholder="Supervisor" onChange={e => upd({ name: e.target.value })} /></label>
            <label style={lab}>Refresh every<select style={input} value={draft.refresh_secs} onChange={e => upd({ refresh_secs: Number(e.target.value) })}>{[15, 30, 60, 120].map(s => <option key={s} value={s}>{s < 60 ? `${s} seconds` : `${s / 60} minute${s > 60 ? 's' : ''}`}</option>)}</select></label>
            <label style={lab}>CSR table opens on<select style={input} value={draft.range} onChange={e => upd({ range: e.target.value })}>{RANGES.map(r => <option key={r[0]} value={r[0]}>{r[1]}</option>)}</select></label>
          </fieldset>
        </section>

        <section className="card" style={card}>
          <h2 style={h2}>Who in the client's portal sees this page {lock('roles')}</h2><p className="page-sub" style={sub}>Opsis staff are controlled by their Access &amp; Permissions boxes, not this.</p>
          <fieldset disabled={!can.roles} style={{ ...FS, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            {ROLES.map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={!!draft.roles[k]} onChange={e => upd({ roles: { ...draft.roles, [k]: e.target.checked } })} style={{ margin: 0 }} />{l}</label>)}
          </fieldset>
        </section>

        <section className="card" style={card}>
          <h2 style={h2}>Sections {lock('sections')}</h2><p className="page-sub" style={sub}>Turn each part on or off, rename it, and set the order.</p>
          <fieldset disabled={!can.sections} style={FS}>
            {draft.sections.map((s, i) => { const def = SUP_SECTIONS.find(x => x[0] === s.key); return (
              <div key={s.key} style={{ display: 'grid', gridTemplateColumns: '17px minmax(150px, 1fr) minmax(160px, 1.2fr) auto', gap: 10, alignItems: 'center', border: '1px solid var(--line)', borderRadius: 9, padding: '6px 10px' }}>
                <input type="checkbox" checked={s.on} onChange={e => sec(s.key, { on: e.target.checked })} aria-label={def[1] + ' on'} style={{ margin: 0 }} />
                <span style={{ fontWeight: 600, fontSize: 14 }}>{def[1]}</span>
                <input style={{ ...input, height: 36, minWidth: 0 }} value={s.label} placeholder={def[2]} onChange={e => sec(s.key, { label: e.target.value })} aria-label={'Name shown for ' + def[1]} />
                <span style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn btn-ghost" style={{ width: 36, height: 36, padding: 0 }} disabled={i === 0} onClick={() => move(i, -1)} aria-label={'Move ' + def[1] + ' up'}>↑</button>{' '}
                  <button type="button" className="btn btn-ghost" style={{ width: 36, height: 36, padding: 0 }} disabled={i === draft.sections.length - 1} onClick={() => move(i, 1)} aria-label={'Move ' + def[1] + ' down'}>↓</button>
                </span>
              </div>) })}
          </fieldset>
        </section>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
          <section className="card" style={card}>
            <h2 style={h2}>Live calls {lock('live')}</h2><p className="page-sub" style={sub}>What this workspace offers. People still need their own boxes to use each one.</p>
            <fieldset disabled={!can.live} style={FS}>
              {[['listen', 'Listen'], ['whisper', 'Whisper'], ['barge', 'Barge']].map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={!!draft.modes[k]} onChange={e => upd({ modes: { ...draft.modes, [k]: e.target.checked } })} style={{ margin: 0 }} />{l}</label>)}
              <label style={chk}><input type="checkbox" checked={!!draft.links} onChange={e => upd({ links: e.target.checked })} style={{ margin: 0 }} />TV links</label>
              <label style={chk}><input type="checkbox" checked={!!draft.chime} onChange={e => upd({ chime: e.target.checked })} style={{ margin: 0 }} />Alert chime starts on</label>
              <p className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>When an alert fires (long wait, CSR asking for help) is set per line in Phone setup.</p>
            </fieldset>
          </section>

          <section className="card" style={card}>
            <h2 style={h2}>CSR table {lock('agents')}</h2><p className="page-sub" style={sub}>Columns, buttons and what gets flagged.</p>
            <fieldset disabled={!can.agents} style={FS}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '4px 12px' }}>
                {SUP_COLS.map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={draft.cols[k] !== false} onChange={e => upd({ cols: { ...draft.cols, [k]: e.target.checked } })} style={{ margin: 0 }} />{l}</label>)}
              </div>
              <label style={chk}><input type="checkbox" checked={!!draft.btn_not_ready} onChange={e => upd({ btn_not_ready: e.target.checked })} style={{ margin: 0 }} />Not ready button</label>
              <label style={chk}><input type="checkbox" checked={!!draft.btn_logout} onChange={e => upd({ btn_logout: e.target.checked })} style={{ margin: 0 }} />Log out button</label>
              <label style={chk}><input type="checkbox" checked={!!draft.confirm_logout} onChange={e => upd({ confirm_logout: e.target.checked })} style={{ margin: 0 }} />Ask before logging someone out</label>
              {num('Flag wrap-up longer than (seconds)', draft.wrap_secs, v => upd({ wrap_secs: v }), '60')}
              {num('Flag Not ready longer than (seconds)', draft.notready_secs, v => upd({ notready_secs: v }), 'Off')}
            </fieldset>
          </section>

          <section className="card" style={card}>
            <h2 style={h2}>Phone lines &amp; latest calls {lock('lines')}</h2><p className="page-sub" style={sub}>What the lines and recent-calls cards show.</p>
            <fieldset disabled={!can.lines} style={FS}>
              <label style={chk}><input type="checkbox" checked={!!draft.show_test} onChange={e => upd({ show_test: e.target.checked })} style={{ margin: 0 }} />Show test lines (no number connected)</label>
              <label style={chk}><input type="checkbox" checked={!!draft.missed_red} onChange={e => upd({ missed_red: e.target.checked })} style={{ margin: 0 }} />Missed calls in red</label>
              {num('Latest calls to show', draft.recent_count, v => upd({ recent_count: v }), '12')}
              {[['outcome', 'Outcome'], ['talk', 'Talk time'], ['source', 'Caller source']].map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={!!draft.recent_fields[k]} onChange={e => upd({ recent_fields: { ...draft.recent_fields, [k]: e.target.checked } })} style={{ margin: 0 }} />{l}</label>)}
            </fieldset>
          </section>

          <section className="card" style={card}>
            <h2 style={h2}>Storm switch &amp; blocked numbers {lock('storm')}</h2><p className="page-sub" style={sub}>Defaults for closing lines and blocking spam.</p>
            <fieldset disabled={!can.storm} style={FS}>
              <label style={lab}>Default closed-line message<input style={input} value={draft.storm_message} placeholder="Leave blank to use the line's own message" onChange={e => upd({ storm_message: e.target.value })} /></label>
              {num('Longest a closure can last (days)', draft.storm_max_days, v => upd({ storm_max_days: v }), 'No limit')}
              {num('Default block length (days)', draft.block_days, v => upd({ block_days: v }), 'Forever')}
              <label style={chk}><input type="checkbox" checked={!!draft.allow_block} onChange={e => upd({ allow_block: e.target.checked })} style={{ margin: 0 }} />Allow blocking a number from this page</label>
            </fieldset>
          </section>
        </div>
      </div>
    </div>
  )
}
