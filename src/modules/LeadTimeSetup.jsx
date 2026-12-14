import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// BOOKING LEAD TIME SETUP (Admin settings → Configuration → Booking lead time), Brittney 12/7.
// The page is unchanged. Server: lead_time_settings / lead_time_settings_save(p_cfg) (box lead_time.setup_edit),
// applied by qa_lead_time_report_cc — Command Center only. Turned off for Opsis CX (Tools & plans), so this page and
// its boxes only show once a workspace turns the tab on (hiddenTabs).
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, fontWeight: 400, background: 'var(--surface)', color: 'var(--ink)', width: '100%', boxSizing: 'border-box' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12 })
const clone = (x) => JSON.parse(JSON.stringify(x))
const DEF = { sections: { tiles: true, brands: true, locations: true, weekly: true }, cols: { le1: true, d2_3: true, comm: true, install: true, maint: true }, green: 1.5, amber: 3, est_min: 5, weeks: 8 }
const SECTIONS = [['tiles', 'Summary tiles', 'Residential service days, same or next day, orders'], ['brands', 'By brand', 'One row per brand'], ['locations', 'Residential service by location', 'By the branch that took the order'], ['weekly', 'Week by week', 'Residential service, weeks starting Monday']]
const COLS = [['le1', 'Same / next day'], ['d2_3', '2–3 days'], ['comm', 'Commercial service'], ['install', 'Install / replace: call to free estimate'], ['maint', 'Maintenance']]
const norm = (c) => ({ ...DEF, ...(c || {}), sections: { ...DEF.sections, ...((c || {}).sections || {}) }, cols: { ...DEF.cols, ...((c || {}).cols || {}) } })

function Pick({ label, value, onChange, opts, fmt, disabled }) {
  const list = [...new Set([...opts, value])].sort((a, b) => a - b)
  return (
    <label style={fld}>{label}
      <select style={sel} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
        {list.map(n => <option key={n} value={n}>{fmt(n)}</option>)}
      </select>
    </label>
  )
}

export default function LeadTimeSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const canEdit = can('lead_time.setup_edit'), canHist = can('lead_time.setup_history')
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('lead_time_settings').select('cfg').eq('id', true).maybeSingle()
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data?.cfg); setSaved(c); setCfg(clone(c))
  }, [])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved)
  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }))
  const setIn = (g, k, v) => setCfg(c => ({ ...c, [g]: { ...c[g], [k]: v } }))
  const loadHist = async () => {
    const { data } = await supabase.from('lead_time_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('lead_time_settings_save', { p_cfg: cfg })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data); setSaved(c); setCfg(clone(c))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open Booking lead time.' })
    if (hist) loadHist()
  }
  const changed = (h) => Object.keys({ ...(h.before || {}), ...(h.after || {}) }).filter(k => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k])).join(', ') || 'no change'
  const dis = !canEdit
  const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Booking lead time</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canHist && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          {canEdit && <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Booking lead time stays exactly as it looks today, and everything here starts at today's numbers. Whether a workspace has the tab at all is set in Tools & plans. These settings apply inside Command Center only. GarageCo's portal keeps today's page untouched.
      </div>
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change Booking lead time settings” box.</div>}
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.kind === 'err' ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}

      {hist && (
        <div style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>History</h2>
          {hist.length === 0 && <div className="page-sub">No changes yet.</div>}
          {hist.map(h => <div key={h.id} style={{ fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 6 }}>{new Date(h.changed_at).toLocaleString()} — changed {changed(h)}</div>)}
        </div>
      )}

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Sections on the page</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
          {SECTIONS.map(([k, t, d]) => (
            <label key={k} style={opt}><input type="checkbox" disabled={dis} checked={cfg.sections[k] !== false} onChange={e => setIn('sections', k, e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span><b style={{ fontSize: 13.5 }}>{t}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{d}</span></span></label>
          ))}
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Columns in the brand table</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
          {COLS.map(([k, t]) => (
            <label key={k} style={opt}><input type="checkbox" disabled={dis} checked={cfg.cols[k] !== false} onChange={e => setIn('cols', k, e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span><b style={{ fontSize: 13.5 }}>{t}</b></span></label>
          ))}
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Colors and rules</h2>
        <div className="page-sub" style={{ fontSize: 12.5 }}>Lower is better. Business days only, so a Friday call for a Monday appointment is 1 day.</div>
        <div style={grid(220)}>
          <Pick label="Green at or under" value={cfg.green} onChange={v => set('green', v)} opts={[1, 1.5, 2]} fmt={days} disabled={dis} />
          <Pick label="Amber up to (red above)" value={cfg.amber} onChange={v => set('amber', v)} opts={[2, 3, 5]} fmt={days} disabled={dis} />
          <Pick label="Show install / replace only with at least" value={cfg.est_min} onChange={v => set('est_min', v)} opts={[3, 5, 10]} fmt={n => `${n} estimates`} disabled={dis} />
          <Pick label="Week by week shows the last" value={cfg.weeks} onChange={v => set('weeks', v)} opts={[4, 8, 12]} fmt={n => `${n} weeks`} disabled={dis} />
        </div>
      </div>
    </div>
  )
}
