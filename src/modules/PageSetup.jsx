import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// Shared Configuration page for simple page settings (12/7): checkbox groups + number pickers, a single-row
// <name>_settings table, <name>_settings_history and <name>_settings_save(p_cfg). Used by Price talk and Revenue.
// spec = { title, crumb, note, table, save, editBox, historyBox, defaults, groups: [{ key, title, sub, items: [[k, label, desc]] }],
//          picks: [{ key, label, opts, fmt }] }
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, fontWeight: 400, background: 'var(--surface)', color: 'var(--ink)', width: '100%', boxSizing: 'border-box' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const clone = (x) => JSON.parse(JSON.stringify(x))

export default function PageSetup({ spec }) {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const canEdit = can(spec.editBox), canHist = can(spec.historyBox)
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const norm = useCallback((c) => {
    const out = { ...spec.defaults, ...(c || {}) }
    for (const g of spec.groups) out[g.key] = { ...spec.defaults[g.key], ...((c || {})[g.key] || {}) }
    return out
  }, [spec])

  const load = useCallback(async () => {
    const { data, error } = await supabase.from(spec.table).select('cfg').eq('id', true).maybeSingle()
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data?.cfg); setSaved(c); setCfg(clone(c))
  }, [spec, norm])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved)
  const setIn = (g, k, v) => setCfg(c => ({ ...c, [g]: { ...c[g], [k]: v } }))
  const loadHist = async () => {
    const { data } = await supabase.from(spec.table + '_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc(spec.save, { p_cfg: cfg })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data); setSaved(c); setCfg(clone(c))
    setMsg({ kind: 'ok', text: `Saved. People see the change the next time they open ${spec.title}.` })
    if (hist) loadHist()
  }
  const changed = (h) => Object.keys({ ...(h.before || {}), ...(h.after || {}) }).filter(k => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k])).join(', ') || 'no change'
  const dis = !canEdit

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>{spec.crumb}</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>{spec.title}</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canHist && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          {canEdit && <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>{spec.note}</div>
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change {spec.title} settings” box.</div>}
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.kind === 'err' ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}

      {hist && (
        <div style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>History</h2>
          {hist.length === 0 && <div className="page-sub">No changes yet.</div>}
          {hist.map(h => <div key={h.id} style={{ fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 6 }}>{new Date(h.changed_at).toLocaleString()} — changed {changed(h)}</div>)}
        </div>
      )}

      {spec.groups.map(g => (
        <div key={g.key} style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{g.title}</h2>
          {g.sub && <div className="page-sub" style={{ fontSize: 12.5 }}>{g.sub}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>
            {g.items.map(([k, t, d]) => (
              <label key={k} style={opt}><input type="checkbox" disabled={dis} checked={cfg[g.key][k] !== false} onChange={e => setIn(g.key, k, e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span><b style={{ fontSize: 13.5 }}>{t}</b>{d && <><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{d}</span></>}</span></label>
            ))}
          </div>
          {g.key === spec.picksAfter && spec.picks?.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              {spec.picks.map(p => (
                <label key={p.key} style={fld}>{p.label}
                  <select style={sel} disabled={dis} value={cfg[p.key]} onChange={e => setCfg(c => ({ ...c, [p.key]: Number(e.target.value) }))}>
                    {[...new Set([...p.opts, cfg[p.key]])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{p.fmt(n)}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

const offNote = (name) => `${name} stays exactly as it looks today, and everything here starts at today's settings. Whether a workspace has the tab at all is set in Tools on/off. These settings apply inside Command Center only. GarageCo's portal keeps today's page untouched.`

export const PRICE_TALK_SPEC = {
  title: 'Price talk', crumb: 'Admin settings › Configuration › Call QA (AI)', note: offNote('Price talk'),
  table: 'pricetalk_settings', save: 'pricetalk_settings_save', editBox: 'pricetalk.setup_edit', historyBox: 'pricetalk.setup_history',
  defaults: { tiles: { none: true, asked: true, volunteered: true }, sections: { compare: true, infofirst: true, csrs: true, brands: true, list: true }, min_opps: 3, weeks: 8, page: 50 },
  groups: [
    { key: 'tiles', title: 'Numbers across the top', items: [['none', 'Price never came up'], ['asked', 'Customer asked about price'], ['volunteered', 'CSR brought up price first']] },
    { key: 'sections', title: 'Sections on the page', items: [['compare', 'Booking rate by how price came up', 'The four ways, side by side'], ['infofirst', 'Info before price, week by week', 'Info collected before giving a price'], ['csrs', 'By CSR', 'Each CSR’s numbers'], ['brands', 'By brand', 'Each brand’s numbers'], ['list', 'Calls list', 'Click a call to hear it']] },
  ],
  picksAfter: 'sections',
  picks: [
    { key: 'min_opps', label: 'By CSR shows CSRs with at least', opts: [3, 5, 10], fmt: n => `${n} opportunities` },
    { key: 'weeks', label: 'Info before price shows the last', opts: [4, 8, 12], fmt: n => `${n} weeks` },
    { key: 'page', label: 'Calls list shows', opts: [25, 50, 100], fmt: n => `${n} calls at a time` },
  ],
}

export const REVENUE_SPEC = {
  title: 'Revenue', crumb: 'Admin settings › Configuration › Call QA (AI)', note: offNote('Revenue'),
  table: 'revenue_settings', save: 'revenue_settings_save', editBox: 'revenue.setup_edit', historyBox: 'revenue.setup_history',
  defaults: { tiles: { booked: true, aov: true, ctrl: true, nc: true }, sections: { why: true, top: true, brands: true, jobs: true, segment: true, sales: true, excused: true }, top_n: 15 },
  groups: [
    { key: 'tiles', title: 'Numbers across the top', items: [['booked', 'Booked'], ['aov', 'Avg order value (AOV)'], ['ctrl', 'Controllable misses'], ['nc', 'Not controllable']] },
    { key: 'sections', title: 'Sections on the page', items: [['why', 'Why opportunities didn’t book', 'Controllable vs not, by reason'], ['top', 'Biggest controllable misses', 'The most costly calls to coach'], ['brands', 'By brand', 'Booked and missed dollars per brand'], ['jobs', 'By job type', 'Per kind of job'], ['segment', 'Residential vs commercial', 'Side by side'], ['sales', 'Sales vs service', 'Installs vs repairs'], ['excused', 'Calls that weren’t revenue opportunities', 'What was left out and why']] },
  ],
  picksAfter: 'sections',
  picks: [{ key: 'top_n', label: 'Biggest controllable misses shows', opts: [10, 15, 25], fmt: n => `${n} calls` }],
}
