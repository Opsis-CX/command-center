import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// CALLBACKS SETUP (Admin settings → Configuration → Callbacks, Telephony), Brittney 12/7.
// The Callbacks page is unchanged. Server: callbacks_settings / callbacks_settings_save(p_cfg) (box callbacks.setup_edit),
// applied by qa_callback_list_cc → qa_callback_rows(…, p_cfg). Command Center only: GarageCo's portal and its 7am
// email call qa_callback_list / qa_callback_rows with no settings = today's rules.
// ============================================================

const REASONS = ['Customer will call back', 'We\'ll call them back (no appt set)', 'Sent to another team', 'Call ended before booking (hold / cut off)', 'Needs to speak to homeowner', 'Wants to think about it', 'Scheduling/timing conflict']
const COLS = [['customer', 'Customer name and phone'], ['called', 'When they called'], ['csr', 'CSR'], ['why', 'Why it didn’t book'], ['what', 'What they needed']]
const DEF = { winnable: true, no_contact: true, reasons: REASONS, drop_booked: true, cols: { customer: true, called: true, csr: true, why: true, what: true }, show_emails: true }
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const clone = (x) => JSON.parse(JSON.stringify(x))
const norm = (c) => ({ ...DEF, ...(c || {}), cols: { ...DEF.cols, ...((c || {}).cols || {}) }, reasons: Array.isArray((c || {}).reasons) ? c.reasons : DEF.reasons })

export default function CallbacksSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const canEdit = can('callbacks.setup_edit'), canHist = can('callbacks.setup_history')
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('callbacks_settings').select('cfg').eq('id', true).maybeSingle()
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data?.cfg); setSaved(c); setCfg(clone(c))
  }, [])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved)
  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }))
  const setCol = (k, v) => setCfg(c => ({ ...c, cols: { ...c.cols, [k]: v } }))
  const toggleReason = (r, on) => setCfg(c => ({ ...c, reasons: on ? REASONS.filter(x => x === r || c.reasons.includes(x)) : c.reasons.filter(x => x !== r) }))
  const loadHist = async () => {
    const { data } = await supabase.from('callbacks_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('callbacks_settings_save', { p_cfg: cfg })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data); setSaved(c); setCfg(clone(c))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open Callbacks.' })
    if (hist) loadHist()
  }
  const changed = (h) => Object.keys({ ...(h.before || {}), ...(h.after || {}) }).filter(k => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k])).join(', ') || 'no change'
  const dis = !canEdit
  const row = (key, checked, onChange, title, sub) => (
    <label key={key} style={opt}><input type="checkbox" disabled={dis} checked={checked} onChange={e => onChange(e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
      <span><b style={{ fontSize: 13.5 }}>{title}</b>{sub && <><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{sub}</span></>}</span></label>
  )

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration › Telephony</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Callbacks</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canHist && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          {canEdit && <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Callbacks stays exactly as it looks today, and everything here starts at today's rules. These settings apply inside Command Center only. GarageCo's portal and the 7am email GarageCo gets keep working exactly as they do today.
      </div>
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change Callbacks settings” box.</div>}
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.kind === 'err' ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}

      {hist && (
        <div style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>History</h2>
          {hist.length === 0 && <div className="page-sub">No changes yet.</div>}
          {hist.map(h => <div key={h.id} style={{ fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 6 }}>{new Date(h.changed_at).toLocaleString()} — changed {changed(h)}</div>)}
        </div>
      )}

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Who goes on the list</h2>
        <div className="page-sub" style={{ fontSize: 12.5 }}>Always: a service opportunity that didn’t book and wasn’t transferred. Then any of these:</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>
          {row('winnable', cfg.winnable !== false, v => set('winnable', v), 'The AI marked it winnable')}
          {row('no_contact', cfg.no_contact !== false, v => set('no_contact', v), 'No contact info was captured')}
          {REASONS.map(r => row(r, cfg.reasons.includes(r), v => toggleReason(r, v), r))}
        </div>
        <div style={{ maxWidth: 560 }}>{row('drop', cfg.drop_booked !== false, v => set('drop_booked', v), 'Take people off once they book on a later call', 'Within 7 days. Off = keep them on the list for the date range')}</div>
      </div>

      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>What the list shows</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
          {COLS.map(([k, t]) => row(k, cfg.cols[k] !== false, v => setCol(k, v), t))}
        </div>
        <div style={{ maxWidth: 560 }}>{row('emails', cfg.show_emails !== false, v => set('show_emails', v), 'Show who gets each brand’s list by email', 'The emails themselves are set per brand on the page')}</div>
      </div>
    </div>
  )
}
