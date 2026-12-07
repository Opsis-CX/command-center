import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// CALL TRENDS SETUP (Admin settings → Configuration → Call trends, under Call QA (AI)), Brittney 12/7.
// Call trends itself is unchanged. Server: trends_settings / trends_settings_save(p_cfg) (box qa.trends_setup_edit),
// applied by cx_trends_cc — Command Center only. Client portals keep calling cx_trends with today's numbers.
// ============================================================

const ALL_WINDOWS = [14, 28, 56, 90, 120]
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, fontWeight: 400, background: 'var(--surface)', color: 'var(--ink)', width: '100%', boxSizing: 'border-box' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12 })
const clone = (x) => JSON.parse(JSON.stringify(x))
const DEF = { on: true, default_days: 28, windows: [14, 28, 56, 90], spike_pct: 30, min_calls: 5, max_rise: 8, max_fall: 5, top_n: 12, stale_days: 14, exclude: [] }

function Num({ label, value, onChange, opts, suffix, disabled }) {
  const list = [...new Set([...opts, value])].sort((a, b) => a - b)
  return (
    <label style={fld}>{label}
      <select style={sel} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
        {list.map(n => <option key={n} value={n}>{n}{suffix}</option>)}
      </select>
    </label>
  )
}

export default function CallTrendsSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const canEdit = can('qa.trends_setup_edit'), canHist = can('qa.trends_setup_history')
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [exText, setExText] = useState('')
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('trends_settings').select('cfg').eq('id', true).maybeSingle()
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = { ...DEF, ...(data?.cfg || {}) }
    setSaved(c); setCfg(clone(c)); setExText((c.exclude || []).join(', '))
  }, [])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const next = { ...cfg, exclude: exText.split(',').map(t => t.trim()).filter(Boolean) }
  const dirty = JSON.stringify(next) !== JSON.stringify(saved)
  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }))
  const toggleWin = (n) => {
    const w = cfg.windows.includes(n) ? cfg.windows.filter(x => x !== n) : [...cfg.windows, n].sort((a, b) => a - b)
    if (!w.length) return
    setCfg(c => ({ ...c, windows: w, default_days: w.includes(c.default_days) ? c.default_days : w[0] }))
  }
  const loadHist = async () => {
    const { data } = await supabase.from('trends_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('trends_settings_save', { p_cfg: next })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = { ...DEF, ...data }
    setSaved(c); setCfg(clone(c)); setExText((c.exclude || []).join(', '))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open Call trends.' })
    if (hist) loadHist()
  }
  const changed = (h) => Object.keys({ ...(h.before || {}), ...(h.after || {}) }).filter(k => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k])).join(', ') || 'no change'
  const dis = !canEdit

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration › Call QA (AI)</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Call trends</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canHist && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => { setCfg(clone(saved)); setExText((saved.exclude || []).join(', ')) }}>Discard</button>}
          {canEdit && <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Call trends stays exactly as it looks today, and everything here starts at today's numbers. These settings apply inside Command Center only. Client portals (like GarageCo's) keep today's Call trends untouched.
      </div>
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change Call trends settings” box.</div>}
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
          <div style={{ flex: '1 1 420px' }}><h2 style={{ margin: 0, fontSize: 17 }}>Call trends</h2><div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>What callers are calling about, from the topics Call QA tags on every scored call. Off = the page shows a “turned off” note in Command Center.</div></div>
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14 }}><input type="checkbox" disabled={dis} checked={cfg.on !== false} onChange={e => set('on', e.target.checked)} style={{ width: 20, height: 20 }} /> On</label>
        </div>
        <div style={grid(240)}>
          <label style={fld}>Opens on
            <select style={sel} disabled={dis} value={cfg.default_days} onChange={e => set('default_days', Number(e.target.value))}>
              {cfg.windows.map(n => <option key={n} value={n}>Last {n} days</option>)}
            </select>
          </label>
          <fieldset style={{ ...fld, border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>Time windows people can pick</legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {ALL_WINDOWS.map(n => (
                <label key={n} style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400, fontSize: 13.5, minHeight: 32 }}>
                  <input type="checkbox" disabled={dis} checked={cfg.windows.includes(n)} onChange={() => toggleWin(n)} style={{ width: 17, height: 17 }} /> {n} days
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>What counts as rising or falling</h2>
        <div className="page-sub" style={{ fontSize: 12.5 }}>“This week” is the last 7 days, compared with the weekly average before that.</div>
        <div style={grid(200)}>
          <Num label="Changed by at least" value={cfg.spike_pct} onChange={v => set('spike_pct', v)} opts={[20, 30, 50, 100]} suffix="%" disabled={dis} />
          <Num label="With at least this many calls a week" value={cfg.min_calls} onChange={v => set('min_calls', v)} opts={[3, 5, 10, 20]} suffix=" calls" disabled={dis} />
          <Num label="Show up to this many rising" value={cfg.max_rise} onChange={v => set('max_rise', v)} opts={[5, 8, 12]} suffix="" disabled={dis} />
          <Num label="Show up to this many falling" value={cfg.max_fall} onChange={v => set('max_fall', v)} opts={[5, 8, 12]} suffix="" disabled={dis} />
        </div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Top reasons people call</h2>
        <div style={grid(220)}>
          <Num label="Show the top" value={cfg.top_n} onChange={v => set('top_n', v)} opts={[8, 12, 20]} suffix=" topics" disabled={dis} />
          <Num label="Drop topics not seen in" value={cfg.stale_days} onChange={v => set('stale_days', v)} opts={[7, 14, 30]} suffix=" days" disabled={dis} />
        </div>
        <label style={{ ...fld, maxWidth: 640 }}>Topics to leave out
          <input style={sel} disabled={dis} value={exText} onChange={e => setExText(e.target.value)} placeholder="e.g. General Inquiry, Wrong Number (comma separated)" />
          <span className="page-sub" style={{ fontSize: 12, fontWeight: 400 }}>Left out of every section of Call trends. Spelling has to match the topic; capital letters don’t matter.</span>
        </label>
      </div>
    </div>
  )
}
