// ============================================================
//  CLIENT DASHBOARD SETUP (Brittney 12/3, STAGING)
//  Admin settings → Configuration → Client dashboard. Per workspace; Opsis CX also per project (Overall /
//  each project / Everything else — a project uses Overall until it gets its own). Turn any number on or off,
//  set goals and where On track / Watch / Needs attention start, add your own numbers from what the AI tags
//  on every call, pick the trend lines, and turn sections on/off and reorder them. Every save is logged.
//  Permission: client_dash.setup (its own checkbox, unchecked for every role; Owners can always).
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { opsPerm } from '../lib/permissions'
import {
  useClientDash, cfgFor, fullCatalog, SECTION_INFO, CUSTOM_FIELDS, CUSTOM_BASES, stepName,
} from '../lib/clientDash'

const blank = (x) => x === null || x === undefined || x === ''
const input = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--card)', color: 'var(--ink)' }
const th = { padding: '10px 8px', borderBottom: '1px solid var(--line)', whiteSpace: 'nowrap' }
const td = { padding: '8px', borderBottom: '1px solid var(--line)', verticalAlign: 'middle' }

function Switch({ on, disabled, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ width: 46, height: 26, borderRadius: 999, border: 0, padding: 3, cursor: disabled ? 'not-allowed' : 'pointer', flex: '0 0 auto',
        background: on ? 'var(--accent)' : 'var(--line)', opacity: disabled ? .5 : 1 }}>
      <span style={{ display: 'block', width: 20, height: 20, borderRadius: 999, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transform: on ? 'translateX(20px)' : 'none', transition: 'transform .15s' }} />
    </button>
  )
}
// a part of the page someone can see but has no box to change (12/3): everything inside is disabled
function Lock({ can, children }) {
  return <fieldset disabled={!can} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, opacity: can ? 1 : .75 }}>
    {!can && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 8px' }}>You can see this but don't have the box to change it.</div>}
    {children}
  </fieldset>
}
const PART_OF = { name: 'basics', period_days: 'basics', compare: 'basics', overall: 'basics', metrics: 'numbers', sections: 'sections', trend: 'sections' }
const toDraft = (c) => ({ name: c.name || '', period_days: c.period_days || 7, overall: c.overall, compare: c.compare, trend: [...(c.trend || [])], sections: c.sections.map(s => ({ ...s })), metrics: c.metrics.map(m => ({ ...m })) })
const numOrNull = (v) => (blank(v) ? null : Number(v))
function watchText(c, m) {
  if (!c?.better || (blank(m.ok) && blank(m.bad))) return '—'
  if (blank(m.ok) || blank(m.bad)) return 'In between'
  return c.better === 'higher' ? `${m.bad}–${m.ok}` : `${m.ok}–${m.bad}`
}

export default function ClientDashboardSetup() {
  const { ws, wsName, info, err, reload } = useClientDash(null)
  const [scope, setScope] = useState('overall')
  const [draft, setDraft] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [hist, setHist] = useState([])
  const [adding, setAdding] = useState(false)
  const [parts, setParts] = useState(() => new Set())

  const cat = useMemo(() => fullCatalog(info), [info])
  const catBy = useMemo(() => Object.fromEntries(cat.map(c => [c.key, c])), [cat])
  const cfg = useMemo(() => (info ? cfgFor(info, scope) : null), [info, scope])
  const usesOverall = scope !== 'overall' && cfg && !cfg.own

  useEffect(() => { if (cfg) { setDraft(toDraft(cfg)); setDirty(false); setParts(new Set()) } }, [cfg])
  useEffect(() => {
    if (!info) return
    if (!opsPerm('client_dash.setup_history')) { setHist([]); return }
    supabase.rpc('client_dash_history', { p_ws: ws, p_scope: scope }).then(({ data }) => setHist(data || []))
  }, [ws, scope, info])

  if (err) return <div className="page"><div className="card" style={{ padding: 18, color: '#8A2A1B' }}>Couldn't load: {err}</div></div>
  if (!info || !draft) return <div className="page"><p className="page-sub">Loading Client dashboard setup…</p></div>
  if (!info.can_setup) return <div className="page"><div className="card" style={{ padding: 18 }}>You don't have permission to set up the Client dashboard. An administrator can check "Set up the Client dashboard" for your role in Access &amp; permissions.</div></div>

  const set = (patch) => { setDraft(d => ({ ...d, ...patch })); setDirty(true); setParts(p => new Set([...p, ...Object.keys(patch).map(k => PART_OF[k]).filter(Boolean)])) }
  const can = { basics: opsPerm('client_dash.setup_basics'), numbers: opsPerm('client_dash.setup_numbers'), sections: opsPerm('client_dash.setup_sections'),
    add: opsPerm('client_dash.custom_add'), remove: opsPerm('client_dash.custom_remove'), projects: opsPerm('client_dash.setup_projects'), history: opsPerm('client_dash.setup_history') }
  const setM = (key, patch) => set({ metrics: draft.metrics.map(m => (m.key === key ? { ...m, ...patch } : m)) })
  const moveSec = (i, d) => { const s = draft.sections.slice(), j = i + d; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; set({ sections: s }) }
  const pickScope = (k) => { if (k === scope) return; if (dirty && !window.confirm('You have changes that are not saved. Leave them?')) return; setScope(k); setMsg(null); setAdding(false) }

  async function save(useOverall) {
    setBusy(true); setMsg(null)
    const payload = useOverall ? null : {
      name: draft.name.trim() || 'Client dashboard', period_days: Number(draft.period_days) || 7, overall: draft.overall, compare: !!draft.compare,
      trend: draft.trend, sections: draft.sections,
      metrics: draft.metrics.map(m => ({ key: m.key, show: !!m.show, goal: numOrNull(m.goal), ok: numOrNull(m.ok), bad: numOrNull(m.bad) })),
    }
    const { error } = await supabase.rpc('client_dash_save', { p_ws: ws, p_scope: scope, p_cfg: payload, p_parts: useOverall ? null : [...parts] })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: useOverall ? 'This project now uses the Overall settings.' : 'Saved. The Client dashboard uses these settings now.' })
    setDirty(false); setParts(new Set()); reload()
  }
  async function removeCustom(c) {
    if (!window.confirm(`Remove “${c.label}”? It leaves every project's dashboard.`)) return
    const { error } = await supabase.rpc('client_dash_custom_delete', { p_ws: ws, p_key: c.key })
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: `Removed “${c.label}”.` }); reload()
  }

  const scopeHelp = scope === 'overall'
    ? (info.opsis ? 'The "All projects" view. Projects without their own settings use these too.' : 'Settings for this workspace’s dashboard.')
    : scope === 'other' ? 'Calls from brands that aren’t assigned to a project.' : 'Only this project. Changes here don’t affect the others.'

  return (
    <div className="page" style={{ maxWidth: 1240 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, marginBottom: 14 }}>
        <div>
          <Link to="/w/overview" style={{ fontSize: 13, fontWeight: 600 }}>← Back to Client dashboard</Link>
          <h1 className="page-title" style={{ margin: '6px 0 2px' }}>Client dashboard setup</h1>
          <p className="page-sub" style={{ margin: 0 }}>For <b>{wsName}</b> only.{info.opsis ? ' Each project can have its own settings.' : ''} Change the workspace from your picture (top right) → Workspace.</p>
        </div>
        {!usesOverall && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-ghost" disabled={!dirty || busy} onClick={() => { setDraft(toDraft(cfg)); setDirty(false); setParts(new Set()) }}>Discard</button>
            <button type="button" className="btn btn-primary" disabled={!dirty || busy} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        )}
      </div>
      {msg && <div className="card" role="status" style={{ padding: '10px 14px', marginBottom: 14, fontWeight: 600, color: msg.kind === 'err' ? '#8A2A1B' : '#14623F' }}>{msg.text}</div>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        {info.scopes.length > 1 && (
          <nav aria-label="Settings for" className="card" style={{ flex: '1 1 220px', maxWidth: 270, padding: 10, margin: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--ink-soft)', padding: '6px 8px' }}>Settings for</div>
            {info.scopes.map(s => {
              const on = s.key === scope, own = !!info.configs?.[s.key]
              return (
                <button key={s.key} type="button" onClick={() => pickScope(s.key)} aria-current={on ? 'true' : undefined}
                  style={{ minHeight: 44, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 10px', borderRadius: 8, border: 0, cursor: 'pointer', font: 'inherit', fontSize: 14, fontWeight: 600, background: on ? 'var(--accent)' : 'transparent', color: on ? '#fff' : 'var(--ink)' }}>
                  <span>{s.name}</span><span style={{ fontSize: 11.5, opacity: .85 }}>{s.key === 'overall' ? 'All projects' : own ? 'Own settings' : 'Uses Overall'}</span>
                </button>
              )
            })}
          </nav>
        )}

        <div style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {usesOverall ? (
            <section className="card" style={{ padding: 18, margin: 0 }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 800 }}>{info.scopes.find(s => s.key === scope)?.name}</h2>
              <p className="page-sub" style={{ margin: '0 0 12px' }}>This uses the Overall settings. Give it its own if its goals or numbers should be different.</p>
              {can.projects ? <button type="button" className="btn btn-primary" onClick={() => save(false)} disabled={busy}>Give it its own settings</button>
                : <p className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>You don't have the box to give a project its own settings.</p>}
            </section>
          ) : (
            <>
              <section className="card" style={{ padding: 18, margin: 0 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                  <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>Basics · {info.scopes.find(s => s.key === scope)?.name}</h2>
                  {scope !== 'overall' && can.projects && <button type="button" className="btn btn-ghost" onClick={() => { if (window.confirm('Remove this project’s own settings and use Overall?')) save(true) }}>Use Overall instead</button>}
                </div>
                <p className="page-sub" style={{ margin: '0 0 14px', fontSize: 13 }}>{scopeHelp}</p>
                <Lock can={can.basics}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>Dashboard name
                    <input style={input} value={draft.name} onChange={e => set({ name: e.target.value })} /></label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>Default time period
                    <select style={input} value={draft.period_days} onChange={e => set({ period_days: Number(e.target.value) })}>
                      {[1, 7, 14, 30, 60, 90].map(d => <option key={d} value={d}>{d === 1 ? 'Today' : `Last ${d} days`}</option>)}
                    </select></label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>Compare to
                    <select style={input} value={draft.compare ? 'yes' : 'no'} onChange={e => set({ compare: e.target.value === 'yes' })}>
                      <option value="yes">The period before</option><option value="no">Don't compare</option>
                    </select></label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>Overall status is
                    <select style={input} value={draft.overall} onChange={e => set({ overall: e.target.value })}>
                      <option value="worst">The worst of the numbers</option><option value="most">Most of the numbers</option>
                    </select></label>
                </div>
                </Lock>
              </section>

              <section className="card" style={{ padding: 18, margin: 0 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Numbers</h2>
                    <p className="page-sub" style={{ margin: '2px 0 0', fontSize: 13 }}>Turn each on or off and set where the status changes. The brand and project tables use the same numbers.</p>
                  </div>
                  {can.add && <button type="button" className="btn btn-ghost" onClick={() => setAdding(a => !a)} style={{ minHeight: 44 }}>{adding ? 'Close' : '+ Add a number'}</button>}
                </div>
                {adding && <AddNumber ws={ws} days={draft.period_days} onDone={(t) => { setAdding(false); setMsg({ kind: 'ok', text: t }); reload() }} />}
                <Lock can={can.numbers}>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse', fontSize: 14 }}>
                    <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '.05em' }}>
                      <th style={th}>Show</th><th style={th}>Number</th><th style={th}>Better when</th><th style={th}>Goal</th>
                      <th style={{ ...th, color: '#14623F' }}>On track at</th><th style={{ ...th, color: '#7A4B00' }}>Watch</th><th style={{ ...th, color: '#8A2A1B' }}>Needs attention at</th><th style={th}></th>
                    </tr></thead>
                    <tbody>
                      {draft.metrics.map(m => {
                        const c = catBy[m.key]; if (!c) return null
                        const na = !!c.needs && m.key !== 'speed_to_lead', judged = !!c.better
                        const sign = c.better === 'lower' ? '≤' : '≥', bsign = c.better === 'lower' ? '>' : '<'
                        return (
                          <tr key={m.key} style={{ opacity: m.show ? 1 : .7 }}>
                            <td style={td}><Switch on={!!m.show} onChange={v => setM(m.key, { show: v })} label={(m.show ? 'Hide ' : 'Show ') + c.label} /></td>
                            <td style={td}>
                              <div style={{ fontWeight: 700 }}>{c.label}{c.custom && <span style={{ fontSize: 11, fontWeight: 700, color: '#3B3F9E', background: '#E8E9FB', padding: '2px 8px', borderRadius: 999, marginLeft: 6 }}>Custom</span>}</div>
                              <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{c.sub}{c.needs ? ` · needs ${c.needs.charAt(0).toLowerCase() + c.needs.slice(1)}${na ? ' (not available yet)' : ''}` : ''}</div>
                            </td>
                            <td style={td}>{c.better === 'higher' ? 'Higher' : c.better === 'lower' ? 'Lower' : '—'}</td>
                            {judged ? (
                              <>
                                <td style={td}><input aria-label={c.label + ' goal'} type="number" step="any" style={{ ...input, width: 84 }} value={m.goal ?? ''} onChange={e => setM(m.key, { goal: e.target.value })} /></td>
                                <td style={td}><span style={{ marginRight: 4 }}>{sign}</span><input aria-label={c.label + ' on track at'} type="number" step="any" style={{ ...input, width: 84 }} value={m.ok ?? ''} onChange={e => setM(m.key, { ok: e.target.value })} /></td>
                                <td style={{ ...td, color: '#7A4B00', fontWeight: 600 }}>{watchText(c, m)}</td>
                                <td style={td}><span style={{ marginRight: 4 }}>{bsign}</span><input aria-label={c.label + ' needs attention at'} type="number" step="any" style={{ ...input, width: 84 }} value={m.bad ?? ''} onChange={e => setM(m.key, { bad: e.target.value })} /></td>
                              </>
                            ) : <td style={{ ...td, color: 'var(--ink-soft)' }} colSpan={4}>Count only, no status</td>}
                            <td style={td}>{c.custom && can.remove && <button type="button" className="btn btn-ghost" style={{ minHeight: 36 }} onClick={() => removeCustom(c)} aria-label={'Remove ' + c.label}>Remove</button>}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                </Lock>
              </section>

              <section className="card" style={{ padding: 18, margin: 0 }}>
                <h2 style={{ margin: '0 0 2px', fontSize: 17, fontWeight: 800 }}>Daily trend lines</h2>
                <p className="page-sub" style={{ margin: '0 0 10px', fontSize: 13 }}>Which numbers the Daily trend section charts.</p>
                <Lock can={can.sections}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px' }}>
                  {cat.filter(c => !c.needs).map(c => (
                    <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, minHeight: 32 }}>
                      <input type="checkbox" checked={draft.trend.includes(c.key)} onChange={e => set({ trend: e.target.checked ? [...draft.trend, c.key] : draft.trend.filter(k => k !== c.key) })} />{c.label}
                    </label>
                  ))}
                </div>
                </Lock>
              </section>

              <section className="card" style={{ padding: 18, margin: 0 }}>
                <h2 style={{ margin: '0 0 2px', fontSize: 17, fontWeight: 800 }}>Sections</h2>
                <p className="page-sub" style={{ margin: '0 0 8px', fontSize: 13 }}>Turn parts of the page on or off and move them up or down.</p>
                <Lock can={can.sections}>
                {draft.sections.map((s, i) => {
                  const [nm, sub] = SECTION_INFO[s.key]
                  return (
                    <div key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 4px', borderTop: '1px solid var(--line)' }}>
                      <Switch on={s.on} onChange={v => set({ sections: draft.sections.map(x => (x.key === s.key ? { ...x, on: v } : x)) })} label={(s.on ? 'Hide ' : 'Show ') + nm} />
                      <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{nm}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{sub}</div></div>
                      <button type="button" className="btn btn-ghost" style={{ width: 44, height: 44, padding: 0 }} disabled={i === 0} onClick={() => moveSec(i, -1)} aria-label={'Move ' + nm + ' up'}>↑</button>
                      <button type="button" className="btn btn-ghost" style={{ width: 44, height: 44, padding: 0 }} disabled={i === draft.sections.length - 1} onClick={() => moveSec(i, 1)} aria-label={'Move ' + nm + ' down'}>↓</button>
                    </div>
                  )
                })}
                </Lock>
              </section>
            </>
          )}

          {can.history && <section className="card" style={{ padding: 18, margin: 0 }}>
            <h2 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 800 }}>Change history</h2>
            {hist.length === 0 ? <p className="page-sub" style={{ margin: 0, fontSize: 13 }}>No changes yet. Every save is logged here with who made it.</p>
              : hist.map((h, i) => <div key={i} style={{ fontSize: 13, padding: '6px 0', borderTop: i ? '1px solid var(--line)' : 0 }}><b>{h.by_name}</b> · {h.action === 'save' ? 'saved settings' : h.action} · {new Date(h.changed_at).toLocaleString()}</div>)}
          </section>}
        </div>
      </div>
    </div>
  )
}

function AddNumber({ ws, days, onDone }) {
  const [label, setLabel] = useState('')
  const [field, setField] = useState('fee_obj')
  const [value, setValue] = useState('')
  const [base, setBase] = useState('opp')
  const [show, setShow] = useState('pct')
  const [better, setBetter] = useState('lower')
  const [opts, setOpts] = useState(null)
  const [prev, setPrev] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const f = CUSTOM_FIELDS.find(x => x[0] === field)
  const list = f?.[2] ? (opts?.[f[2]] || []) : null

  useEffect(() => { supabase.rpc('client_dash_options', { p_ws: ws }).then(({ data }) => setOpts(data || {})) }, [ws])
  useEffect(() => { if (list && !list.includes(value)) setValue(list[0] || '') }, [field, opts]) // eslint-disable-line react-hooks/exhaustive-deps
  const def = { field, value: f?.[2] ? value : null, base, show, better }
  useEffect(() => {
    if (f?.[2] && !value) { setPrev(null); return }
    let live = true
    supabase.rpc('client_dash_custom_preview', { p_ws: ws, p_def: def, p_days: days || 7 }).then(({ data, error }) => { if (live) setPrev(error ? { err: error.message } : data) })
    return () => { live = false }
  }, [ws, field, value, base, show, days]) // eslint-disable-line react-hooks/exhaustive-deps

  async function add() {
    setBusy(true); setErr(null)
    const { error } = await supabase.rpc('client_dash_custom_save', { p_ws: ws, p_key: null, p_label: label, p_def: def })
    setBusy(false)
    if (error) return setErr(error.message)
    onDone(`Added “${label.trim()}”. It's on for every project now. Set its goal below and Save, or turn it off anywhere in Numbers.`)
  }
  const lab = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }
  const baseWord = CUSTOM_BASES.find(b => b[0] === base)?.[1].toLowerCase()
  return (
    <div style={{ border: '1px solid var(--line)', background: 'var(--bg-soft, var(--bg))', borderRadius: 12, padding: 16, marginBottom: 14 }}>
      <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 800 }}>Add a number</h3>
      <p className="page-sub" style={{ margin: '0 0 12px', fontSize: 13 }}>Built from what the AI already tags on every call in this workspace. Check the preview before you add it.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
        <label style={lab}>Name<input style={input} value={label} onChange={e => setLabel(e.target.value)} placeholder="Fee objections" /></label>
        <label style={lab}>Count calls where
          <select style={input} value={field} onChange={e => setField(e.target.value)}>{CUSTOM_FIELDS.map(x => <option key={x[0]} value={x[0]}>{x[1]}</option>)}</select></label>
        {list && <label style={lab}>Which one
          <select style={input} value={value} onChange={e => setValue(e.target.value)}>
            {list.length === 0 && <option value="">{opts ? 'None in the last 90 days' : 'Loading…'}</option>}
            {list.map(v => <option key={v} value={v}>{f[2] === 'step' ? stepName(v) : v}</option>)}
          </select></label>}
        <label style={lab}>Out of
          <select style={input} value={base} onChange={e => setBase(e.target.value)}>{CUSTOM_BASES.map(b => <option key={b[0]} value={b[0]}>{b[1]}</option>)}</select></label>
        <label style={lab}>Show as
          <select style={input} value={show} onChange={e => setShow(e.target.value)}><option value="pct">A percent</option><option value="count">A count</option></select></label>
        <label style={lab}>Better when
          <select style={input} value={better} onChange={e => setBetter(e.target.value)}><option value="lower">Lower</option><option value="higher">Higher</option><option value="none">Neither (no status)</option></select></label>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 14 }}>
        <span style={{ fontSize: 13.5 }} aria-live="polite"><b>Preview:</b>{' '}
          {!prev ? '…' : prev.err ? prev.err : show === 'count'
            ? `${prev.hits.toLocaleString()} ${baseWord} in the last ${days || 7} days`
            : prev.n ? `${(100 * prev.hits / prev.n).toFixed(1)}% of ${baseWord} in the last ${days || 7} days (${prev.hits} of ${prev.n})` : `no ${baseWord} in the last ${days || 7} days`}
        </span>
        <button type="button" className="btn btn-primary" disabled={busy || !label.trim() || (f?.[2] && !value)} onClick={add}>{busy ? 'Adding…' : 'Add it'}</button>
      </div>
      {err && <div role="alert" style={{ color: '#8A2A1B', fontWeight: 600, marginTop: 8 }}>{err}</div>}
    </div>
  )
}
