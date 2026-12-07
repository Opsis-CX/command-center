import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// CHAT SETUP (Admin settings → Configuration → Chat), Brittney 12/7.
// Chat itself is unchanged; these company-wide switches turn parts of it on or off.
// Who can do each thing is still their Chat boxes. Server: chat_settings / chat_settings_save(p_cfg, p_parts),
// parts 'support' | 'features' | 'limits', each needing its own box (chat.setup_support / _features / _limits).
// ============================================================

const FEATURES = [
  ['attachments', 'File and image attachments', 'Attach files, images and drag-and-drop uploads'],
  ['gifs', 'GIFs', 'The GIF picker in the message box'],
  ['custom_emoji', 'Custom emoji', 'Your own emoji people can add and use'],
  ['scheduled', 'Scheduled messages', 'Write now, send later'],
  ['acks', '@update and read confirmations', 'Post as @update so everyone confirms they read it, and nudge people who haven’t'],
  ['video', 'Video calls from chat', 'Start a video call in a channel or message'],
  ['here', '@here', 'Notify everyone in a channel at once'],
  ['editing', 'Message editing', 'People can edit messages after sending'],
  ['pinning', 'Pinned messages', 'Pin important messages to the top of a channel'],
  ['group_dm', 'Group messages', 'Direct messages with 3 or more people'],
]
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }

export default function ChatSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const parts = { support: can('chat.setup_support'), features: can('chat.setup_features'), limits: can('chat.setup_limits'), history: can('chat.setup_history') }
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('chat_settings_get')
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(JSON.parse(JSON.stringify(data)))
  }, [])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const changed = (part) => {
    if (!saved) return false
    if (part === 'support') return cfg.agent_support_on !== saved.agent_support_on || cfg.off_mode !== saved.off_mode
    if (part === 'features') return JSON.stringify(cfg.features) !== JSON.stringify(saved.features)
    return (cfg.edit_window_min ?? null) !== (saved.edit_window_min ?? null) || (cfg.max_file_mb ?? null) !== (saved.max_file_mb ?? null)
  }
  const dirtyParts = ['support', 'features', 'limits'].filter(changed)
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('chat_settings_save', { p_cfg: cfg, p_parts: dirtyParts })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(JSON.parse(JSON.stringify(data)))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open Chat.' })
    if (hist) loadHist()
  }
  const loadHist = async () => {
    const { data } = await supabase.from('chat_settings_history').select('*').order('changed_at', { ascending: false }).limit(20)
    setHist(data || [])
  }
  const feat = (k) => cfg.features?.[k] !== false
  const setFeat = (k, v) => setCfg(c => ({ ...c, features: { ...c.features, [k]: v } }))
  const fs = (on) => ({ border: 0, padding: 0, margin: 0, minWidth: 0, opacity: on ? 1 : .7 })

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Chat</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {parts.history && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirtyParts.length > 0 && <button className="btn btn-ghost" onClick={() => setCfg(JSON.parse(JSON.stringify(saved)))}>Discard</button>}
          <button className="btn btn-primary" disabled={busy || !dirtyParts.length} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Chat itself stays exactly as it is. These switches turn parts of it on or off for the whole company. Who can do each thing is still set by their Chat boxes in Access &amp; Permissions.
      </div>
      {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}

      {hist && (
        <div style={{ ...box, padding: 16, fontSize: 12.5 }} className="page-sub">
          <b style={{ color: 'var(--ink)' }}>Recent changes</b>
          {hist.length === 0 && <div>No changes yet.</div>}
          {hist.map(h => <div key={h.id}>{new Date(h.changed_at).toLocaleString()} · {h.part === 'support' ? 'Agent support chat' : h.part === 'features' ? 'Chat features' : 'Limits'} changed</div>)}
        </div>
      )}

      <fieldset disabled={!parts.support} style={fs(parts.support)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 420px' }}>
              <h2 style={{ margin: 0, fontSize: 17 }}>Agent support chat</h2>
              <div className="page-sub" style={{ fontSize: 12.5, marginTop: 4, lineHeight: 1.5 }}>Agents message the support team through “Message support”, and staff see those chats under Agent Support, grouped by client. Set up the lines in Chat support lines.</div>
            </div>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!cfg.agent_support_on} onChange={e => setCfg(c => ({ ...c, agent_support_on: e.target.checked }))} style={{ width: 20, height: 20 }} />
              {cfg.agent_support_on ? 'On' : 'Off'}
            </label>
          </div>
          {!cfg.agent_support_on && (
            <div style={{ border: '1px solid #F3D9A4', background: '#FFF8E6', color: '#4A3500', borderRadius: 10, padding: '12px 14px', display: 'grid', gap: 10 }}>
              <b style={{ fontSize: 13.5 }}>When it’s off</b>
              <div style={{ fontSize: 12.5, lineHeight: 1.5 }}>“Message support” goes away for agents, and nobody can send new messages in agent support chats. Past support chats are kept and can still be read.</div>
              <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase' }}>Agents and staff messaging each other</div>
              <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, fontSize: 13.5 }}>
                <input type="radio" name="offmode" checked={cfg.off_mode !== 'none'} onChange={() => setCfg(c => ({ ...c, off_mode: 'dm' }))} />
                <span><b>Normal direct messages</b><br /><span style={{ fontSize: 12.5 }}>Anyone whose boxes let them start direct messages can message an agent, and the other way around.</span></span>
              </label>
              <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, fontSize: 13.5 }}>
                <input type="radio" name="offmode" checked={cfg.off_mode === 'none'} onChange={() => setCfg(c => ({ ...c, off_mode: 'none' }))} />
                <span><b>No messages between agents and staff</b><br /><span style={{ fontSize: 12.5 }}>Agents can only talk in the channels they’re in (and with other agents, if their boxes allow).</span></span>
              </label>
            </div>
          )}
          {!parts.support && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Turn agent support chat on or off” box.</div>}
        </div>
      </fieldset>

      <fieldset disabled={!parts.features} style={fs(parts.features)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Chat features</h2>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Turn a feature off for everyone. A feature that’s on still needs the matching box.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            {FEATURES.map(([k, name, what]) => (
              <label key={k} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }}>
                <input type="checkbox" checked={feat(k)} onChange={e => setFeat(k, e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span><b style={{ fontSize: 13.5 }}>{name}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{what}</span></span>
              </label>
            ))}
          </div>
          {!parts.features && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Turn chat features on or off” box.</div>}
        </div>
      </fieldset>

      <fieldset disabled={!parts.limits} style={fs(parts.limits)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Limits</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>People can edit a message for
              <select style={sel} value={cfg.edit_window_min ?? ''} onChange={e => setCfg(c => ({ ...c, edit_window_min: e.target.value === '' ? null : Number(e.target.value) }))}>
                <option value="">Any time</option><option value="15">15 minutes</option><option value="60">1 hour</option><option value="1440">24 hours</option>
              </select>
            </label>
            <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>Largest file people can attach
              <select style={sel} value={cfg.max_file_mb ?? ''} onChange={e => setCfg(c => ({ ...c, max_file_mb: e.target.value === '' ? null : Number(e.target.value) }))}>
                <option value="">Today’s limit</option><option value="10">10 MB</option><option value="25">25 MB</option><option value="50">50 MB</option>
              </select>
            </label>
          </div>
          {!parts.limits && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change chat limits” box.</div>}
        </div>
      </fieldset>
    </div>
  )
}
