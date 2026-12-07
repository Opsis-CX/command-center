import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// KNOWLEDGE BASE SETUP (Admin settings → Configuration → Knowledge Base), Brittney 12/7.
// The KB itself is unchanged; these company-wide switches turn parts of it on or off.
// Who can do each thing is still their KB boxes + folder access lists. Server: kb_settings /
// kb_settings_save(p_cfg, p_parts), parts 'features' | 'new_items' | 'trash_limits', each its own box.
// Feature switches are enforced inside kb_can and the upload / favorite / follow guards.
// ============================================================

const FEATURES = [
  ['uploads', 'File uploads', 'PDFs, documents and images in folders and articles'],
  ['recordings', 'Recordings', 'Audio and video uploads people can watch or listen to'],
  ['downloads', 'Downloads', 'Download files and recordings (off = open them in the browser only)'],
  ['templates', 'Article templates', 'Start a new article from a saved layout'],
  ['history', 'Version history', 'See and compare an article’s past versions'],
  ['reads', 'Who has read it', 'Track and show who has opened each article'],
  ['feedback', 'Helpful / not helpful', 'People rate articles at the bottom'],
  ['favorites', 'Favorites', 'Star folders and articles for quick access'],
  ['follow', 'Follow and notifications', 'Get notified when a followed folder or article changes'],
  ['view_counts', 'View counts', 'Count how many times an article has been opened'],
]
const PART_LABEL = { features: 'Features', new_items: 'New articles and folders', trash_limits: 'Trash and limits' }
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const num = (v) => v === '' ? null : Number(v)

export default function KnowledgeBaseSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? (hasPerm(k) || hasPerm('kb.manage')) : !!isAdmin
  const parts = { features: can('kb.setup_features'), new_items: can('kb.setup_new'), trash_limits: can('kb.setup_trash_limits'), history: can('kb.setup_history') }
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('kb_settings_get')
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(JSON.parse(JSON.stringify(data)))
  }, [])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const changed = (part) => {
    if (part === 'features') return JSON.stringify(cfg.features) !== JSON.stringify(saved.features)
    if (part === 'new_items') return cfg.new_folders !== saved.new_folders || cfg.new_articles !== saved.new_articles
    return ['trash_days', 'max_file_mb', 'max_recording_mb'].some(k => (cfg[k] ?? null) !== (saved[k] ?? null))
  }
  const dirtyParts = ['features', 'new_items', 'trash_limits'].filter(changed)
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('kb_settings_save', { p_cfg: cfg, p_parts: dirtyParts })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(JSON.parse(JSON.stringify(data)))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open the Knowledge Base.' })
    if (hist) loadHist()
  }
  const loadHist = async () => {
    const { data } = await supabase.from('kb_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const feat = (k) => cfg.features?.[k] !== false
  const fs = (on) => ({ border: 0, padding: 0, margin: 0, minWidth: 0, opacity: on ? 1 : .7 })
  const viewOnly = (on, b) => !on && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “{b}” box.</div>

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Knowledge Base</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {parts.history && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirtyParts.length > 0 && <button className="btn btn-ghost" onClick={() => setCfg(JSON.parse(JSON.stringify(saved)))}>Discard</button>}
          <button className="btn btn-primary" disabled={busy || !dirtyParts.length} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        The Knowledge Base itself stays exactly as it is. These switches turn parts of it on or off for the whole company. Who can do each thing is still set by their KB boxes and each folder’s access list. Sections, templates and the trash are still managed inside the Knowledge Base.
      </div>
      {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}

      {hist && (
        <div style={{ ...box, padding: 16, fontSize: 12.5 }} className="page-sub">
          <b style={{ color: 'var(--ink)' }}>Recent changes</b>
          {hist.length === 0 && <div>No changes yet.</div>}
          {hist.map(h => <div key={h.id}>{new Date(h.changed_at).toLocaleString()} · {PART_LABEL[h.part] || h.part} changed</div>)}
        </div>
      )}

      <fieldset disabled={!parts.features} style={fs(parts.features)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Features</h2>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Turn a feature off for everyone. A feature that’s on still needs the matching box. Things already in the Knowledge Base are kept.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            {FEATURES.map(([k, name, what]) => (
              <label key={k} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }}>
                <input type="checkbox" checked={feat(k)} onChange={e => setCfg(c => ({ ...c, features: { ...c.features, [k]: e.target.checked } }))} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span><b style={{ fontSize: 13.5 }}>{name}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{what}</span></span>
              </label>
            ))}
          </div>
          {viewOnly(parts.features, 'Turn KB features on or off')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.new_items} style={fs(parts.new_items)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>New articles and folders</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <label style={fld}>New folders start
              <select style={sel} value={cfg.new_folders} onChange={e => setCfg(c => ({ ...c, new_folders: e.target.value }))}>
                <option value="open">Open to whoever can see the folder above</option>
                <option value="locked">Locked until someone shares them</option>
              </select>
            </label>
            <label style={fld}>New articles start as
              <select style={sel} value={cfg.new_articles} onChange={e => setCfg(c => ({ ...c, new_articles: e.target.value }))}>
                <option value="draft">Drafts</option>
                <option value="published">Published, when the writer has the Publish box</option>
              </select>
            </label>
          </div>
          {cfg.new_folders === 'locked' && <div className="page-sub" style={{ fontSize: 12.5 }}>Whoever makes a locked folder (and Knowledge Base managers) can always see and share it.</div>}
          {viewOnly(parts.new_items, 'Change how new articles and folders start')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.trash_limits} style={fs(parts.trash_limits)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Trash and limits</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            <label style={fld}>Empty the trash automatically
              <select style={sel} value={cfg.trash_days ?? ''} onChange={e => setCfg(c => ({ ...c, trash_days: num(e.target.value) }))}>
                <option value="">Never — keep everything until someone deletes it</option>
                <option value="30">After 30 days</option><option value="60">After 60 days</option><option value="90">After 90 days</option>
              </select>
            </label>
            <label style={fld}>Largest file people can upload
              <select style={sel} value={cfg.max_file_mb ?? ''} onChange={e => setCfg(c => ({ ...c, max_file_mb: num(e.target.value) }))}>
                <option value="">Today’s limit</option><option value="25">25 MB</option><option value="100">100 MB</option><option value="250">250 MB</option>
              </select>
            </label>
            <label style={fld}>Largest recording people can upload
              <select style={sel} value={cfg.max_recording_mb ?? ''} onChange={e => setCfg(c => ({ ...c, max_recording_mb: num(e.target.value) }))}>
                <option value="">Today’s limit</option><option value="250">250 MB</option><option value="500">500 MB</option><option value="1024">1 GB</option>
              </select>
            </label>
          </div>
          <div className="page-sub" style={{ fontSize: 12.5 }}>The trash is emptied once a night. Permanently deleted items can’t be brought back.</div>
          {viewOnly(parts.trash_limits, 'Change trash and upload limits')}
        </div>
      </fieldset>
    </div>
  )
}
