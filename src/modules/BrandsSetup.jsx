import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// BRANDS SETUP (Admin settings → Configuration → Brands, Call QA (AI)), Brittney 12/7.
// The Brands page is unchanged. Server: brands_settings / brands_settings_save(p_cfg) (box brands.setup_edit).
// Read by the Command Center embed (OpsisQAPortal → CFG.brandsCfg → opsisQaApp BCFG). GarageCo's portal is untouched.
// Turned off for Opsis CX (Tools & plans), so this page and its boxes only show once a workspace turns Brands on.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, fontWeight: 400, background: 'var(--surface)', color: 'var(--ink)', width: '100%', boxSizing: 'border-box' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12 })
const clone = (x) => JSON.parse(JSON.stringify(x))
const DEF = { cols: { calls: true, avg: true, change: true, rate: true, asknb: true }, green: 60, word: 'auto', sections: { why: true, tiles: true, weekly: true, steps: true, movers: true, reasons: true, efficiency: true, mood: true }, card_tile: true }
const COLS = [['calls', 'Inbound calls handled'], ['avg', 'Avg QA score'], ['change', 'Change'], ['rate', 'Booking rate'], ['asknb', 'Ask rate · not booked']]
const SECTIONS = [
  ['why', 'Why it’s trending', 'The AI-written summary'], ['tiles', 'Headline numbers', 'QA score, booking rate, booking ask rate'],
  ['weekly', 'Week by week', 'The trend chart'], ['steps', 'Call Flow Performance', 'How often CSRs did each step'],
  ['movers', 'Movers', 'CSRs who moved up or down'], ['reasons', 'Why customers didn’t book, what the CSR missed, what callers wanted', 'Click a reason to hear the calls'],
  ['efficiency', 'Call Center Efficiency', 'Each CSR’s phone activity'], ['mood', 'Caller mood', 'How callers felt'],
]
const norm = (c) => ({ ...DEF, ...(c || {}), cols: { ...DEF.cols, ...((c || {}).cols || {}) }, sections: { ...DEF.sections, ...((c || {}).sections || {}) } })

export default function BrandsSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const canEdit = can('brands.setup_edit'), canHist = can('brands.setup_history')
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('brands_settings').select('cfg').eq('id', true).maybeSingle()
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data?.cfg); setSaved(c); setCfg(clone(c))
  }, [])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved)
  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }))
  const setIn = (g, k, v) => setCfg(c => ({ ...c, [g]: { ...c[g], [k]: v } }))
  const loadHist = async () => {
    const { data } = await supabase.from('brands_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('brands_settings_save', { p_cfg: cfg })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data); setSaved(c); setCfg(clone(c))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open Brands.' })
    if (hist) loadHist()
  }
  const changed = (h) => Object.keys({ ...(h.before || {}), ...(h.after || {}) }).filter(k => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k])).join(', ') || 'no change'
  const dis = !canEdit
  const check = (g, k, t, d) => (
    <label key={k} style={opt}><input type="checkbox" disabled={dis} checked={cfg[g][k] !== false} onChange={e => setIn(g, k, e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
      <span><b style={{ fontSize: 13.5 }}>{t}</b>{d && <><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{d}</span></>}</span></label>
  )

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration › Call QA (AI)</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Brands</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canHist && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          {canEdit && <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Brands stays exactly as it looks today, and everything here starts at today's settings. Whether a workspace has the tab at all is set in Tools & plans. These settings apply inside Command Center only. GarageCo's portal keeps today's page untouched.
      </div>
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change Brands settings” box.</div>}
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.kind === 'err' ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}

      {hist && (
        <div style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>History</h2>
          {hist.length === 0 && <div className="page-sub">No changes yet.</div>}
          {hist.map(h => <div key={h.id} style={{ fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 6 }}>{new Date(h.changed_at).toLocaleString()} — changed {changed(h)}</div>)}
        </div>
      )}

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Performance by Brand table</h2>
        <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>Columns</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>{COLS.map(([k, t]) => check('cols', k, t))}</div>
        <div style={grid(240)}>
          <label style={fld}>Booking rate bar turns green at
            <select style={sel} disabled={dis} value={cfg.green} onChange={e => set('green', Number(e.target.value))}>
              {[...new Set([50, 60, 70, cfg.green])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}% or higher</option>)}
            </select>
          </label>
          <label style={fld}>What to call a brand
            <select style={sel} disabled={dis} value={cfg.word} onChange={e => set('word', e.target.value)}>
              <option value="auto">Brand (Campaign in Opsis CX)</option><option value="Brand">Brand</option><option value="Location">Location</option><option value="Campaign">Campaign</option>
            </select>
          </label>
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>A brand’s own page</h2>
        <div className="page-sub" style={{ fontSize: 12.5 }}>What shows when someone clicks a brand.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>{SECTIONS.map(([k, t, d]) => check('sections', k, t, d))}</div>
        <label style={{ ...opt, maxWidth: 560 }}><input type="checkbox" disabled={dis} checked={cfg.card_tile !== false} onChange={e => set('card_tile', e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
          <span><b style={{ fontSize: 13.5 }}>Card ask rate tile</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Off for businesses that don’t take a card to hold a visit</span></span></label>
      </div>
    </div>
  )
}
