import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// MEETINGS SETUP (Admin settings → Configuration → Meetings), Brittney 12/7.
// Meetings itself is unchanged; these company-wide switches turn parts of it on or off.
// Who can do each thing is still their Meetings boxes. Server: meeting_settings / meeting_settings_save(p_cfg, p_parts),
// parts 'notetaker' | 'adding' | 'ai' | 'sharing', each needing its own box. Accounts: meeting_accounts via
// meeting_account_save / meeting_account_remove (box meetings.setup_accounts). recall-schedule reads all of it.
// ============================================================

const APPS = [['zoom', 'Zoom'], ['teams', 'Microsoft Teams'], ['meet', 'Google Meet'], ['webex', 'Webex']]
const NOTES = [
  ['summary', 'Summary', 'A short write-up of what the meeting covered'],
  ['decisions', 'Key decisions', 'What was agreed on'],
  ['topics', 'Topics', 'The main subjects, as tags'],
  ['action_items', 'Action items', 'Who needs to do what, pulled from the call'],
  ['auto_client', 'Tag the client automatically', 'Match attendees’ email domains to a client'],
]
const TURRI = [
  ['off', 'Off', 'Action items stay on the meeting only. No tasks are made.'],
  ['preview', 'Preview', 'Turri suggests tasks and someone with the box approves them first.'],
  ['live', 'Live', 'Turri makes the tasks and assigns them right away.'],
]
const PART_LABEL = { notetaker: 'Notetaker', adding: 'Adding meetings', ai: 'AI notes and Turri', sharing: 'Sharing', accounts: 'Connected accounts' }
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const lab = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }
const APP_NAME = Object.fromEntries(APPS)

export default function MeetingsSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const parts = { notetaker: can('meetings.setup_notetaker'), accounts: can('meetings.setup_accounts'), adding: can('meetings.setup_adding'), ai: can('meetings.setup_ai'), sharing: can('meetings.setup_sharing'), history: can('meetings.setup_history') }
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [accounts, setAccounts] = useState([])
  const [people, setPeople] = useState([])
  const [adding, setAdding] = useState(null)   // new-account form

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('meeting_settings_get')
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(JSON.parse(JSON.stringify(data)))
  }, [])
  const loadAccounts = useCallback(async () => {
    const { data } = await supabase.from('meeting_accounts').select('id, app, name, scope, owner_id, auto_join, connect_method, status, last_error, created_at').is('hidden_at', null).order('created_at')
    setAccounts(data || [])
  }, [])
  useEffect(() => { load(); loadAccounts() }, [load, loadAccounts])
  useEffect(() => { if (parts.accounts) supabase.rpc('meeting_account_people').then(({ data }) => setPeople(data || [])) }, [parts.accounts])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const changed = (part) => {
    if (part === 'notetaker') return cfg.notetaker_on !== saved.notetaker_on || !same(cfg.apps, saved.apps)
    if (part === 'adding') return cfg.add_upload !== saved.add_upload || cfg.add_paste !== saved.add_paste
    if (part === 'ai') return !same(cfg.notes, saved.notes) || cfg.turri_mode !== saved.turri_mode
    return cfg.share_links !== saved.share_links
  }
  const dirtyParts = ['notetaker', 'adding', 'ai', 'sharing'].filter(changed)
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('meeting_settings_save', { p_cfg: cfg, p_parts: dirtyParts })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(JSON.parse(JSON.stringify(data)))
    setMsg({ kind: 'ok', text: 'Saved. Notetaker changes take effect within 15 minutes.' })
    if (hist) loadHist()
  }
  const loadHist = async () => {
    const { data } = await supabase.from('meeting_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const appOn = (k) => cfg.apps?.[k] !== false
  const noteOn = (k) => cfg.notes?.[k] !== false
  const fs = (on) => ({ border: 0, padding: 0, margin: 0, minWidth: 0, opacity: on ? 1 : .7 })
  const viewOnly = (on, box) => !on && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “{box}” box.</div>
  const nameOf = (id) => people.find(p => p.id === id)?.full_name || 'a person'

  const saveAccount = async () => {
    setMsg(null)
    const { error } = await supabase.rpc('meeting_account_save', { p: adding })
    if (error) return setMsg({ kind: 'err', text: error.message })
    setAdding(null); await loadAccounts(); if (hist) loadHist()
    setMsg({ kind: 'ok', text: 'Account added. The notetaker checks its calendar every 15 minutes.' })
  }
  const removeAccount = async (a) => {
    if (!window.confirm(`Remove “${a.name}”? The notetaker stops joining its calls. Meetings already recorded are kept.`)) return
    const { error } = await supabase.rpc('meeting_account_remove', { p_id: a.id })
    if (error) return setMsg({ kind: 'err', text: error.message })
    await loadAccounts(); if (hist) loadHist()
  }
  const toggleAuto = async (a) => {
    const { error } = await supabase.rpc('meeting_account_save', { p: { id: a.id, auto_join: !a.auto_join } })
    if (error) return setMsg({ kind: 'err', text: error.message })
    loadAccounts()
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Meetings</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {parts.history && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirtyParts.length > 0 && <button className="btn btn-ghost" onClick={() => setCfg(JSON.parse(JSON.stringify(saved)))}>Discard</button>}
          <button className="btn btn-primary" disabled={busy || !dirtyParts.length} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Meetings itself stays exactly as it is. These switches turn parts of it on or off for the whole company. Who can do each thing is still set by their Meetings boxes in Access &amp; Permissions.
      </div>
      {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}

      {hist && (
        <div style={{ ...box, padding: 16, fontSize: 12.5 }} className="page-sub">
          <b style={{ color: 'var(--ink)' }}>Recent changes</b>
          {hist.length === 0 && <div>No changes yet.</div>}
          {hist.map(h => <div key={h.id}>{new Date(h.changed_at).toLocaleString()} · {PART_LABEL[h.part] || h.part} changed{h.part === 'accounts' && h.after?.removed ? ` (removed “${h.after.removed}”)` : h.part === 'accounts' && h.after?.name ? ` (“${h.after.name}”)` : ''}</div>)}
        </div>
      )}

      {/* ---------- Notetaker ---------- */}
      <div style={{ ...box, padding: 18, display: 'grid', gap: 14 }}>
        <fieldset disabled={!parts.notetaker} style={fs(parts.notetaker)}>
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 420px' }}>
                <h2 style={{ margin: 0, fontSize: 17 }}>Notetaker</h2>
                <div className="page-sub" style={{ fontSize: 12.5, marginTop: 4, lineHeight: 1.5 }}>The notetaker joins a call from its link, records it, and the notes show up in Meetings when the call ends.</div>
              </div>
              <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={!!cfg.notetaker_on} onChange={e => setCfg(c => ({ ...c, notetaker_on: e.target.checked }))} style={{ width: 20, height: 20 }} />
                {cfg.notetaker_on ? 'On' : 'Off'}
              </label>
            </div>
            {!cfg.notetaker_on && (
              <div style={{ border: '1px solid #F3D9A4', background: '#FFF8E6', color: '#4A3500', borderRadius: 10, padding: '12px 14px', fontSize: 12.5, lineHeight: 1.5 }}>
                “Add notetaker” stops working. Notetakers already booked for upcoming calls are cancelled. Past meetings and their recordings are kept.
              </div>
            )}
            <span style={lab}>Meeting apps we use</span>
            <div className="page-sub" style={{ fontSize: 12.5, marginTop: -6 }}>The notetaker only joins calls from the apps checked here. Turning one off cancels notetakers booked for its upcoming calls.</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
              {APPS.map(([k, name]) => (
                <label key={k} style={opt}>
                  <input type="checkbox" checked={appOn(k)} onChange={e => setCfg(c => ({ ...c, apps: { ...c.apps, [k]: e.target.checked } }))} style={{ width: 18, height: 18, marginTop: 1 }} />
                  <b style={{ fontSize: 13.5 }}>{name}</b>
                </label>
              ))}
            </div>
            {viewOnly(parts.notetaker, 'Turn the notetaker on or off and choose meeting apps')}
          </div>
        </fieldset>

        {/* Connected accounts (saved right away, own box) */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
          <div><span style={lab}>Connected accounts</span><div className="page-sub" style={{ fontSize: 12.5, marginTop: 2 }}>The notetaker joins these accounts’ calls on its own, without anyone pasting a link.</div></div>
          {parts.accounts && !adding && <button className="btn btn-ghost" onClick={() => setAdding({ app: 'zoom', name: '', scope: 'company', owner_id: '', auto_join: true, connect_method: 'calendar_link', ics_url: '' })}>+ Add account</button>}
        </div>
        {adding && (
          <div style={{ border: '1px solid var(--line)', background: 'var(--accent-bg, rgba(0,119,182,.06))', borderRadius: 10, padding: 14, display: 'grid', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>App
                <select style={sel} value={adding.app} onChange={e => setAdding(a => ({ ...a, app: e.target.value }))}><option value="zoom">Zoom</option><option value="teams">Microsoft Teams</option></select>
              </label>
              <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>Name for this account
                <input style={sel} value={adding.name} placeholder="e.g. Sales team Zoom" onChange={e => setAdding(a => ({ ...a, name: e.target.value }))} />
              </label>
              <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>Belongs to
                <select style={sel} value={adding.scope === 'company' ? '' : adding.owner_id} onChange={e => setAdding(a => ({ ...a, scope: e.target.value ? 'person' : 'company', owner_id: e.target.value }))}>
                  <option value="">The whole company</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                </select>
              </label>
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              <span style={lab}>How to connect</span>
              <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, fontSize: 13.5 }}>
                <input type="radio" checked={adding.connect_method === 'calendar_link'} onChange={() => setAdding(a => ({ ...a, connect_method: 'calendar_link' }))} />
                <span><b>Calendar link</b> <span className="page-sub" style={{ fontSize: 12.5 }}>— works today. Paste the account’s calendar link (Outlook: Settings › Calendar › Shared calendars › Publish, copy the ICS link. Zoom: the calendar it books meetings on).</span></span>
              </label>
              {adding.connect_method === 'calendar_link' && <input style={{ ...sel, width: '100%' }} value={adding.ics_url} placeholder="https://… or webcal://…" onChange={e => setAdding(a => ({ ...a, ics_url: e.target.value }))} />}
              <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, fontSize: 13.5 }}>
                <input type="radio" checked={adding.connect_method === 'sign_in'} onChange={() => setAdding(a => ({ ...a, connect_method: 'sign_in' }))} />
                <span><b>Sign in with {APP_NAME[adding.app]}</b> <span className="page-sub" style={{ fontSize: 12.5 }}>— needs Command Center registered as an app with {adding.app === 'zoom' ? 'Zoom' : 'Microsoft'} first. The account is saved as “Waiting for sign-in” until then.</span></span>
              </label>
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={!!adding.auto_join} onChange={e => setAdding(a => ({ ...a, auto_join: e.target.checked }))} style={{ width: 18, height: 18 }} /> Join its meetings automatically
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" onClick={saveAccount}>{adding.connect_method === 'sign_in' ? 'Save account' : 'Connect'}</button>
              <button className="btn btn-ghost" onClick={() => setAdding(null)}>Cancel</button>
            </div>
          </div>
        )}
        <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
          {accounts.length === 0 && <div className="page-sub" style={{ padding: '12px 14px', fontSize: 13 }}>No accounts connected yet. People’s own Google and Outlook calendars keep working as they do today.</div>}
          {accounts.map(a => (
            <div key={a.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '10px 14px', borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
              <span style={{ minWidth: 118, fontWeight: 700 }}>{APP_NAME[a.app] || a.app}</span>
              <span style={{ flex: '1 1 220px' }}>{a.name}<br /><span className="page-sub" style={{ fontSize: 12.5 }}>
                {a.scope === 'company' ? 'Whole company' : `Belongs to ${nameOf(a.owner_id)}`} · {a.status === 'connected' ? 'Connected' : a.status === 'waiting_sign_in' ? 'Waiting for sign-in' : `Problem: ${a.last_error || 'calendar link failed'}`}
              </span></span>
              <label className="page-sub" style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5 }}>
                <input type="checkbox" checked={!!a.auto_join} disabled={!parts.accounts} onChange={() => toggleAuto(a)} /> Joins automatically
              </label>
              {parts.accounts && <button className="btn btn-ghost" onClick={() => removeAccount(a)}>Remove</button>}
            </div>
          ))}
        </div>
        {viewOnly(parts.accounts, 'Connect and remove meeting accounts')}
      </div>

      {/* ---------- Adding meetings ---------- */}
      <fieldset disabled={!parts.adding} style={fs(parts.adding)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Adding meetings by hand</h2>
          <div className="page-sub" style={{ fontSize: 12.5 }}>The ways to add a meeting that the notetaker didn’t record.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            <label style={opt}><input type="checkbox" checked={cfg.add_upload !== false} onChange={e => setCfg(c => ({ ...c, add_upload: e.target.checked }))} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span><b style={{ fontSize: 13.5 }}>Upload a recording</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Upload an audio or video file and it gets transcribed</span></span></label>
            <label style={opt}><input type="checkbox" checked={cfg.add_paste !== false} onChange={e => setCfg(c => ({ ...c, add_paste: e.target.checked }))} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span><b style={{ fontSize: 13.5 }}>Paste a transcript</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Paste text from another tool and get the same notes</span></span></label>
          </div>
          {viewOnly(parts.adding, 'Change how meetings can be added')}
        </div>
      </fieldset>

      {/* ---------- AI notes + Turri ---------- */}
      <fieldset disabled={!parts.ai} style={fs(parts.ai)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>AI notes</h2>
          <div className="page-sub" style={{ fontSize: 12.5 }}>What gets written up after each meeting. Changes apply to the next meeting summarized.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            {NOTES.map(([k, name, what]) => (
              <label key={k} style={opt}>
                <input type="checkbox" checked={noteOn(k)} onChange={e => setCfg(c => ({ ...c, notes: { ...c.notes, [k]: e.target.checked } }))} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span><b style={{ fontSize: 13.5 }}>{name}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{what}</span></span>
              </label>
            ))}
          </div>
          <h2 style={{ margin: '8px 0 0', fontSize: 17 }}>Turri tasks from meetings</h2>
          <div className="page-sub" style={{ fontSize: 12.5, lineHeight: 1.5 }}>Turri reads each meeting’s action items and turns them into tasks for the right people.</div>
          {TURRI.map(([k, name, what]) => (
            <label key={k} style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, fontSize: 13.5 }}>
              <input type="radio" name="turri" checked={(cfg.turri_mode || 'preview') === k} onChange={() => setCfg(c => ({ ...c, turri_mode: k }))} />
              <span><b>{name}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{what}</span></span>
            </label>
          ))}
          {viewOnly(parts.ai, 'Change AI notes and Turri tasks')}
        </div>
      </fieldset>

      {/* ---------- Sharing ---------- */}
      <fieldset disabled={!parts.sharing} style={fs(parts.sharing)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Sharing</h2>
          <label style={{ ...opt, maxWidth: 520 }}><input type="checkbox" checked={cfg.share_links !== false} onChange={e => setCfg(c => ({ ...c, share_links: e.target.checked }))} style={{ width: 18, height: 18, marginTop: 1 }} />
            <span><b style={{ fontSize: 13.5 }}>Share links</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>A link anyone can open to watch a meeting’s recording. Turning this off stops every link already sent.</span></span></label>
          {viewOnly(parts.sharing, 'Turn share links on or off')}
        </div>
      </fieldset>
    </div>
  )
}
