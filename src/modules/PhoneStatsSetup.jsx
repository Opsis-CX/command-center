import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// PHONE STATS SETUP (Admin settings → Configuration → Phone stats, Telephony), Brittney 12/7.
// Phone stats itself is unchanged. Server: phone_stats_settings / phone_stats_settings_save(p_cfg) (box phone_stats.setup_edit),
// applied by qa_pv_phone_cc — Command Center only. GarageCo's portal keeps the edge function's Phone stats untouched.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, fontWeight: 400, background: 'var(--surface)', color: 'var(--ink)', width: '100%', boxSizing: 'border-box' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12 })
const clone = (x) => JSON.parse(JSON.stringify(x))
const DEF = { on: true, sections: { cards: true, chart: true, brands: true, csrs: true, explainer: true }, chart_mode: 'hour', min_hour_pct: 0.4, abandon_flag: 6, locations: true, util_hours: 7, util_low: 35, util_high: 85, max_csrs: 200 }
const SECTIONS = [
  ['cards', 'Summary cards', 'Calls, abandoned, time to answer, abandoned in the phone menu'],
  ['chart', 'Calls and Abandons chart', 'By hour and by day of week'],
  ['brands', 'Abandons by Brand', 'One row per brand, with locations underneath'],
  ['csrs', 'CSR Phone Activity', 'Each CSR: utilization, calls, talk time'],
  ['explainer', '“How these numbers are counted”', 'The explainer under the cards'],
]

function Pick({ label, value, onChange, opts, fmt = (n) => String(n), disabled }) {
  const list = [...new Set([...opts, value])].sort((a, b) => a - b)
  return (
    <label style={fld}>{label}
      <select style={sel} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
        {list.map(n => <option key={n} value={n}>{fmt(n)}</option>)}
      </select>
    </label>
  )
}

export default function PhoneStatsSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const canEdit = can('phone_stats.setup_edit'), canHist = can('phone_stats.setup_history')
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const norm = (c) => ({ ...DEF, ...(c || {}), sections: { ...DEF.sections, ...((c || {}).sections || {}) } })
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('phone_stats_settings').select('cfg').eq('id', true).maybeSingle()
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data?.cfg); setSaved(c); setCfg(clone(c))
  }, [])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved)
  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }))
  const setSec = (k, v) => setCfg(c => ({ ...c, sections: { ...c.sections, [k]: v } }))
  const loadHist = async () => {
    const { data } = await supabase.from('phone_stats_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('phone_stats_settings_save', { p_cfg: cfg })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data); setSaved(c); setCfg(clone(c))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open Phone stats.' })
    if (hist) loadHist()
  }
  const changed = (h) => Object.keys({ ...(h.before || {}), ...(h.after || {}) }).filter(k => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k])).join(', ') || 'no change'
  const dis = !canEdit

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration › Telephony</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Phone stats</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canHist && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          {canEdit && <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Phone stats stays exactly as it looks today, and everything here starts at today's numbers. These settings apply inside Command Center only. GarageCo's portal keeps today's Phone stats untouched.
      </div>
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change Phone stats settings” box.</div>}
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.kind === 'err' ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}

      {hist && (
        <div style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>History</h2>
          {hist.length === 0 && <div className="page-sub">No changes yet.</div>}
          {hist.map(h => <div key={h.id} style={{ fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 6 }}>{new Date(h.changed_at).toLocaleString()} — changed {changed(h)}</div>)}
        </div>
      )}

      <div style={box}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 420px' }}><h2 style={{ margin: 0, fontSize: 17 }}>Phone stats</h2><div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>Calls, abandons and answer times from the client's phone system (LightSpeed today). Off = the page shows a “turned off” note in Command Center.</div></div>
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14 }}><input type="checkbox" disabled={dis} checked={cfg.on !== false} onChange={e => set('on', e.target.checked)} style={{ width: 20, height: 20 }} /> On</label>
        </div>
        <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>Sections on the page</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
          {SECTIONS.map(([k, t, d]) => (
            <label key={k} style={opt}><input type="checkbox" disabled={dis} checked={cfg.sections[k] !== false} onChange={e => setSec(k, e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span><b style={{ fontSize: 13.5 }}>{t}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{d}</span></span></label>
          ))}
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Calls and Abandons chart</h2>
        <div style={grid(240)}>
          <label style={fld}>Opens on
            <select style={sel} disabled={dis} value={cfg.chart_mode} onChange={e => set('chart_mode', e.target.value)}>
              <option value="hour">By hour</option><option value="dow">By day of week</option>
            </select>
          </label>
          <label style={fld}>Leave out hours with fewer than
            <select style={sel} disabled={dis} value={cfg.min_hour_pct} onChange={e => set('min_hour_pct', Number(e.target.value))}>
              {[...new Set([0.4, 1, 0, cfg.min_hour_pct])].map(n => <option key={n} value={n}>{n === 0 ? 'Show every hour' : `${n}% of calls${n === 0.4 ? ' (today)' : ''}`}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Abandons by Brand</h2>
        <div style={grid(240)}>
          <Pick label="Show the abandon rate in orange at" value={cfg.abandon_flag} onChange={v => set('abandon_flag', v)} opts={[4, 6, 8, 10]} fmt={n => `${n}% or higher`} disabled={dis} />
          <label style={fld}>Location split under brands
            <select style={sel} disabled={dis} value={cfg.locations === false ? 'hide' : 'show'} onChange={e => set('locations', e.target.value === 'show')}>
              <option value="show">Show (today)</option><option value="hide">Hide</option>
            </select>
          </label>
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>CSR Phone Activity</h2>
        <div style={grid(220)}>
          <Pick label="Productive hours in a day" value={cfg.util_hours} onChange={v => set('util_hours', v)} opts={[6.5, 7, 7.5, 8]} fmt={n => `${n} hours${n === 7 ? ' (8-hour shift less lunch and breaks)' : ''}`} disabled={dis} />
          <Pick label="Utilization is low under" value={cfg.util_low} onChange={v => set('util_low', v)} opts={[25, 35, 45]} fmt={n => `${n}%`} disabled={dis} />
          <Pick label="Utilization is high over" value={cfg.util_high} onChange={v => set('util_high', v)} opts={[75, 85, 95]} fmt={n => `${n}%`} disabled={dis} />
          <Pick label="Show up to" value={cfg.max_csrs} onChange={v => set('max_csrs', v)} opts={[50, 200, 500]} fmt={n => `${n} CSRs`} disabled={dis} />
        </div>
      </div>
    </div>
  )
}
