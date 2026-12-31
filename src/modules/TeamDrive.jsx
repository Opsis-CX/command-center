import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { RichEditor, sanitizeHtml } from '../lib/RichEditor'
import { signedUrl } from '../lib/signedUrls'
import DriveSheet from './DriveSheet'
import DriveComments from './DriveComments'

// ============================================================
// TEAM DRIVE (2026-12-18) — Google-Drive-style sharing for the Opsis CX team.
// Staff only (no agents, no clients). The database decides every permission:
//   drive_access(item) -> 'none' | 'view' | 'edit', walking up the folder chain.
//   Sharing per item: Same as folder / Everyone at Opsis CX (view or edit) / Admins / Specific people.
//   Only the owner (or an admin who can see it) changes sharing or deletes forever.
// Tables: drive_items, drive_shares, drive_stars, drive_versions, drive_activity.
// Files: private storage bucket `team-drive`, path <item_id>/<random>-<filename>, 100 MB per file.
// Docs: rich-text docs edited right here (drive_items.doc_html), autosaved.
// ============================================================

const BUCKET = 'team-drive'
const MAX_BYTES = 100 * 1024 * 1024
const COLS = 'minmax(220px,2.4fr) minmax(110px,1fr) minmax(150px,1.3fr) minmax(130px,1.1fr) 80px'

const css = `
.td{display:flex;flex-wrap:wrap;min-height:calc(100vh - 60px);margin:-28px;background:var(--canvas)}
.td-nav{flex:0 0 210px;padding:22px 14px;display:flex;flex-direction:column;gap:3px;border-right:1px solid var(--line);background:var(--surface)}
.td-new{display:flex;align-items:center;gap:8px;border:0;background:var(--cta);color:var(--cta-ink);font-weight:600;font-size:14px;padding:12px 16px;border-radius:12px;cursor:pointer;margin-bottom:10px;width:100%}
.td-navbtn{border:0;background:transparent;text-align:left;padding:9px 12px;border-radius:8px;font-size:13.5px;color:var(--ink-soft);cursor:pointer;display:flex;align-items:center;gap:9px}
.td-navbtn:hover{background:var(--line-soft)}
.td-navbtn.on{background:var(--accent-bg);color:var(--accent);font-weight:600}
.td-main{flex:999 1 560px;min-width:0;padding:22px 26px 40px;display:flex;flex-direction:column;gap:18px;position:relative}
.td-docscroll .re-toolbar{position:sticky;top:0;z-index:6;background:light-dark(#f8fafc,#1b2327);box-shadow:0 1px 0 var(--line)}
.td-side{position:fixed;top:0;right:0;bottom:0;width:min(380px,100vw);z-index:120;background:var(--surface);border-left:1px solid var(--line);box-shadow:-8px 0 30px rgba(0,0,0,.08);padding:20px;display:flex;flex-direction:column;gap:16px;font-size:13px;overflow:auto}
.td-search{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:999px;padding:8px 14px;background:var(--surface);flex:0 1 420px}
.td-search input{border:0;outline:0;flex:1;font-size:13px;background:transparent;color:var(--ink)}
.td-h{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--ink-soft);margin:0 0 10px}
.td-folders{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.td-folder{display:flex;align-items:center;gap:10px;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:13px 14px;text-align:left;cursor:pointer;font-size:13.5px;font-weight:600;color:var(--ink);min-width:0}
.td-folder.sel{border-color:var(--accent);background:var(--accent-bg)}
.td-folder small{display:block;font-size:11.5px;font-weight:400;color:var(--ink-soft)}
.td-table{background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow-x:auto}
.td-tr{display:grid;grid-template-columns:${COLS};gap:12px;align-items:center;padding:11px 18px;min-width:720px;border-bottom:1px solid var(--line-soft);font-size:13px;color:var(--ink)}
.td-tr.head{font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--ink-soft);border-bottom:1px solid var(--line)}
.td-tr.row{cursor:pointer;width:100%;background:transparent;text-align:left;font-family:inherit}
.td-open{border:0;background:none;padding:0;font:inherit;color:var(--ink);cursor:pointer;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.td-open:hover{color:var(--accent);text-decoration:underline}
.td-dropon{outline:2px dashed var(--accent);outline-offset:2px;background:var(--accent-bg)!important}
.td-tr.row:hover{background:var(--line-soft)}
.td-tr.row.sel{background:var(--accent-bg)}
.td-chip{font-size:10px;font-weight:700;padding:3px 6px;border-radius:5px;min-width:40px;text-align:center;flex:none}
.td-name{display:flex;align-items:center;gap:10px;font-weight:500;min-width:0}
.td-name span.t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.td-tip{position:relative;display:inline-flex;align-items:center;gap:5px}
.td-tip .i{width:14px;height:14px;border-radius:50%;border:1px solid var(--sidebar-soft);font-size:9px;display:inline-grid;place-items:center;cursor:help;flex:none;text-transform:none}
.td-tip .b{display:none;position:absolute;top:calc(100% + 6px);left:0;width:230px;background:#0d1518;color:#fff;font-size:11.5px;font-weight:400;text-transform:none;letter-spacing:0;padding:8px 10px;border-radius:8px;z-index:30;line-height:1.45;box-shadow:var(--shadow)}
.td-tip:hover .b,.td-tip:focus-within .b{display:block}
.td-btn{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:8px;padding:8px 12px;font-size:12.5px;font-weight:600;cursor:pointer}
.td-btn:disabled{opacity:.5;cursor:default}
.td-btn.pri{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.td-btn.danger{color:var(--failed)}
.td-menu{position:absolute;z-index:40;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:6px;display:flex;flex-direction:column;min-width:190px}
.td-menu button{border:0;background:transparent;text-align:left;padding:9px 12px;border-radius:7px;font-size:13.5px;cursor:pointer;color:var(--ink)}
.td-menu button:hover{background:var(--line-soft)}
.td-modal-bg{position:fixed;inset:0;background:rgba(13,21,24,.45);z-index:200;display:grid;place-items:center;padding:20px}
.td-modal{background:var(--surface);border-radius:14px;box-shadow:var(--shadow);padding:22px;width:min(460px,100%);max-height:90vh;overflow:auto;color:var(--ink)}
.td-input{width:100%;border:1px solid var(--line);border-radius:8px;padding:9px 12px;font-size:14px;background:var(--surface);color:var(--ink);box-sizing:border-box}
.td-full{position:fixed;inset:0;z-index:1000;background:var(--canvas);display:flex;flex-direction:column}
.td-full-top{height:60px;display:flex;align-items:center;gap:12px;padding:0 22px;background:var(--surface);border-bottom:1px solid var(--line)}
.td-drop{position:absolute;inset:8px;border:2px dashed var(--accent);border-radius:14px;background:rgba(0,119,182,.06);display:grid;place-items:center;font-weight:600;color:var(--accent);z-index:20;pointer-events:none}
.td-empty{background:var(--surface);border:1px dashed var(--line);border-radius:12px;padding:36px;text-align:center;color:var(--ink-soft);font-size:13.5px}
.td-toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:#0d1518;color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;z-index:300;box-shadow:var(--shadow)}
`

const KIND_CHIP = {
  PDF: ['#fbe9e7', '#c0392b'], DOC: ['#e5f1f8', '#0077B6'], SHEET: ['#e7f5ec', '#1f8a53'], VIDEO: ['#efe9f7', '#5b3fa0'],
  IMAGE: ['#fff3e0', '#9a5300'], AUDIO: ['#efe9f7', '#5b3fa0'], FILE: ['#eef2f3', '#245866'], SLIDES: ['#fff3e0', '#9a5300'], ZIP: ['#eef2f3', '#245866'],
}
function kindOf(it) {
  if (it.kind === 'doc') return 'DOC'
  if (it.kind === 'sheet') return 'SHEET'
  const m = (it.mime || '').toLowerCase(), n = (it.name || '').toLowerCase()
  if (m.includes('pdf') || n.endsWith('.pdf')) return 'PDF'
  if (m.startsWith('image/')) return 'IMAGE'
  if (m.startsWith('video/')) return 'VIDEO'
  if (m.startsWith('audio/')) return 'AUDIO'
  if (m.includes('sheet') || m.includes('excel') || /\.(xlsx?|csv)$/.test(n)) return 'SHEET'
  if (m.includes('presentation') || /\.(pptx?|key)$/.test(n)) return 'SLIDES'
  if (m.includes('word') || /\.(docx?|txt|rtf)$/.test(n)) return 'DOC'
  if (m.includes('zip') || /\.(zip|rar|7z)$/.test(n)) return 'ZIP'
  return 'FILE'
}
function fmtSize(b) {
  if (b == null) return '—'
  if (b < 1024) return b + ' B'
  if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB'
  if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB'
  return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}
function fmtWhen(ts) {
  if (!ts) return ''
  const d = new Date(ts), now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const y = new Date(now); y.setDate(now.getDate() - 1)
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return 'Today ' + t
  if (d.toDateString() === y.toDateString()) return 'Yesterday ' + t
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}
const first = (name) => (name || '').split(' ')[0] || 'someone'
const safeName = (n) => (n || 'file').replace(/[^\w.\- ]+/g, '_').slice(-120)

// ---------- small pieces (module scope: no remounts on re-render) ----------
function Tip({ label, text }) {
  return (
    <span className="td-tip" tabIndex={0}>{label}<span className="i" aria-hidden="true">i</span><span className="b" role="tooltip">{text}</span></span>
  )
}
function Chip({ item }) {
  const k = item.kind === 'folder' ? null : kindOf(item)
  if (!k) return null
  const [bg, fg] = KIND_CHIP[k] || KIND_CHIP.FILE
  return <span className="td-chip" style={{ background: bg, color: fg }}>{k}</span>
}
function FolderIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.8" aria-hidden="true" style={{ flex: 'none' }}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  )
}
function Star({ on }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill={on ? '#f5b301' : 'none'} stroke={on ? '#f5b301' : 'currentColor'} strokeWidth="1.8" aria-hidden="true">
      <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" />
    </svg>
  )
}
function Modal({ title, children, onClose }) {
  return (
    <div className="td-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="td-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 14 }}>{title}</div>
        {children}
      </div>
    </div>
  )
}
function NameModal({ title, label = '', initial = '', cta = 'Save', onSave, onClose }) {
  const [v, setV] = useState(initial)
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSave(v.trim()) }}>
        {label && <div style={{ fontSize: 13.5, marginBottom: 8 }}>{label}</div>}
        <input className="td-input" autoFocus value={v} onChange={(e) => setV(e.target.value)} aria-label={label || 'Name'} maxLength={255} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" className="td-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="td-btn pri" disabled={!v.trim()}>{cta}</button>
        </div>
      </form>
    </Modal>
  )
}

function MoveModal({ item, onMove, onClose }) {
  const [folders, setFolders] = useState(null)
  const [target, setTarget] = useState(item.parent_id || '')
  useEffect(() => {
    let alive = true
    supabase.from('drive_items').select('id,name,parent_id').eq('kind', 'folder').is('trashed_at', null).order('name')
      .then(async ({ data }) => {
        const list = (data || []).filter(f => f.id !== item.id)
        // keep only folders you can add to, and never the item's own subfolders
        const { data: am } = list.length ? await supabase.rpc('drive_access_many', { p_ids: list.map(f => f.id) }) : { data: [] }
        const accById = Object.fromEntries((am || []).map(r => [r.id, r.access]))
        const checks = list.map(f => accById[f.id])
        const byId = Object.fromEntries(list.map(f => [f.id, f]))
        const insideSelf = (f) => { let c = f; let n = 0; while (c && n < 50) { if (c.parent_id === item.id) return true; c = byId[c.parent_id]; n++ } return false }
        const pathOf = (f) => { const parts = []; let c = f; let n = 0; while (c && n < 50) { parts.unshift(c.name); c = byId[c.parent_id]; n++ } return parts.join(' › ') }
        if (alive) setFolders(list.filter((f, i) => checks[i] === 'edit' && !insideSelf(f)).map(f => ({ ...f, path: pathOf(f) })).sort((a, b) => a.path.localeCompare(b.path)))
      })
    return () => { alive = false }
  }, [item.id])
  return (
    <Modal title={`Move “${item.name}”`} onClose={onClose}>
      {!folders ? <p className="page-sub">Loading folders…</p> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 340, overflow: 'auto' }}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 6 }}><input type="radio" name="mv" checked={target === ''} onChange={() => setTarget('')} />Team Drive (top level)</label>
          {folders.map(f => (
            <label key={f.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 6 }}><input type="radio" name="mv" checked={target === f.id} onChange={() => setTarget(f.id)} />{f.path}</label>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <button className="td-btn" onClick={onClose}>Cancel</button>
        <button className="td-btn pri" disabled={!folders || target === (item.parent_id || '')} onClick={() => onMove(target || null)}>Move here</button>
      </div>
    </Modal>
  )
}

// Full-screen doc editor. Viewers get a read-only page.
function DocEditor({ item, access, canManage, me, people, peopleById, onClose, onSaved, toast }) {
  const canEdit = access === 'edit'
  const canComment = access === 'edit' || access === 'comment'
  const [name, setName] = useState(item.name)
  const [showComments, setShowComments] = useState(false)
  const [openCount, setOpenCount] = useState(0)
  const docRef = useRef(null)
  const [status, setStatus] = useState('Saved')
  const timer = useRef(null)
  const pending = useRef({})
  const savedRef = useRef(onSaved)
  useEffect(() => { savedRef.current = onSaved }, [onSaved])
  const flush = useCallback(async () => {
    const patch = pending.current; pending.current = {}
    if (!Object.keys(patch).length) return
    setStatus('Saving…')
    const { data, error } = await supabase.from('drive_items').update(patch).eq('id', item.id).select().single()
    if (error) { setStatus('Couldn’t save — ' + error.message); return }
    setStatus('Saved'); savedRef.current && savedRef.current(data)
  }, [item.id])
  const queue = (patch) => {
    pending.current = { ...pending.current, ...patch }
    setStatus('Editing…')
    clearTimeout(timer.current); timer.current = setTimeout(flush, 800)
  }
  const flushRef = useRef(flush)
  useEffect(() => { flushRef.current = flush }, [flush])
  useEffect(() => () => { clearTimeout(timer.current); flushRef.current() }, [])
  return (
    <div className="td-full">
      <div className="td-full-top">
        <button className="td-btn" onClick={() => { clearTimeout(timer.current); flush(); onClose() }}>← Back to Team Drive</button>
        <input className="td-input" style={{ maxWidth: 460, fontWeight: 600 }} value={name} disabled={!canEdit} aria-label="Doc name"
          onChange={(e) => { setName(e.target.value); if (e.target.value.trim()) queue({ name: e.target.value.trim() }) }} />
        <span style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginLeft: 'auto' }}>{canEdit ? status : access === 'comment' ? 'Can comment' : 'View only'}</span>
        <button className={'td-btn' + (showComments ? ' pri' : '')} onClick={() => setShowComments(v => !v)}>Comments{openCount ? ` (${openCount})` : ''}</button>
      </div>
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div className="td-docscroll" style={{ flex: 1, overflow: 'auto', padding: '18px 20px' }}>
          <div ref={docRef}
            // The editor doesn't follow links by itself, so open them in a new tab here.
            onClick={canEdit ? (e) => { const a = e.target.closest?.('a[href]'); if (a && /^(https?|mailto):/i.test(a.href)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener') } } : undefined}
            style={{ maxWidth: 1240, margin: '0 auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: canEdit ? '10px 12px' : '28px 36px', minHeight: 600 }}>
            {canEdit
              ? <RichEditor variant="drive" value={item.doc_html || ''} profiles={people} onChange={(html) => queue({ doc_html: sanitizeHtml(html) })} placeholder="Start writing…" minHeight={620} maxHeight={100000} autofocus />
              : <div className="re-content" dangerouslySetInnerHTML={{ __html: sanitizeHtml(item.doc_html || '<p style="color:#7f9299">This doc is empty.</p>') }} />}
          </div>
        </div>
        <aside className="ds-side" style={{ display: showComments ? 'block' : 'none', width: 340, flex: 'none', borderLeft: '1px solid var(--line)', background: 'var(--surface)', overflow: 'auto', padding: 14 }} aria-label="Comments">
          <div style={{ fontWeight: 700, marginBottom: 10, display: 'flex', justifyContent: 'space-between' }}>Comments <button className="td-btn" style={{ padding: '2px 8px' }} onClick={() => setShowComments(false)} aria-label="Close comments">✕</button></div>
          <DriveComments itemId={item.id} me={me} canComment={canComment} canManage={canManage} peopleById={peopleById} toast={toast} onCount={(l) => setOpenCount(l.length)}
            anchorLabel="selected text"
            getAnchor={() => { const sel = window.getSelection(); const t = sel && docRef.current && docRef.current.contains(sel.anchorNode) ? sel.toString().trim() : ''; return t ? '“' + t.slice(0, 140) + (t.length > 140 ? '…' : '') + '”' : '' }} />
        </aside>
      </div>
    </div>
  )
}

function FilePreview({ item, url, onClose }) {
  const k = kindOf(item)
  return (
    <div className="td-full">
      <div className="td-full-top">
        <button className="td-btn" onClick={onClose}>← Back to Team Drive</button>
        <b style={{ fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</b>
        {url && <a className="td-btn pri" style={{ marginLeft: 'auto' }} href={url} download={item.name} target="_blank" rel="noreferrer">Download</a>}
      </div>
      <div style={{ flex: 1, overflow: 'auto', display: 'grid', placeItems: 'center', padding: 20 }}>
        {!url ? <p className="page-sub">Loading…</p>
          : k === 'IMAGE' ? <img src={url} alt={item.name} style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 120px)', borderRadius: 8 }} />
          : k === 'PDF' ? <iframe title={item.name} src={url} style={{ width: 'min(1100px,100%)', height: 'calc(100vh - 110px)', border: 0, borderRadius: 8, background: '#fff' }} />
          : k === 'VIDEO' ? <video src={url} controls style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 120px)', borderRadius: 8 }} />
          : k === 'AUDIO' ? <audio src={url} controls />
          : <div className="td-empty" style={{ maxWidth: 420 }}>This kind of file can’t be previewed here.<br /><br /><a className="td-btn pri" href={url} download={item.name} target="_blank" rel="noreferrer">Download to open it</a></div>}
      </div>
    </div>
  )
}

// Details + sharing + versions + activity for the selected item.
function Details({ item, access, canManage, me, people, peopleById, shares, starred, onStar, onOpen, onDownload, onCopyLink, onRename, onMove, onTrash, onAskDelete, onRestoreText, onRestore, onDeleteForever, onNewVersion, onChanged, onClose, toast, inTrash }) {
  const [thumb, setThumb] = useState(null)
  const [activity, setActivity] = useState([])
  const [versions, setVersions] = useState([])
  const [addId, setAddId] = useState('')
  const [keeper, setKeeper] = useState(null)      // who approves deletes here (null = nobody has to)
  const [history, setHistory] = useState([])      // earlier text of a doc
  const [addRole, setAddRole] = useState('view')
  const verRef = useRef(null)

  useEffect(() => {
    let alive = true
    setThumb(null)
    if (item.kind === 'file' && kindOf(item) === 'IMAGE' && item.storage_path) signedUrl(BUCKET, item.storage_path).then(u => alive && setThumb(u))
    supabase.from('drive_activity').select('*').eq('item_id', item.id).order('created_at', { ascending: false }).limit(25).then(({ data }) => alive && setActivity(data || []))
    if (item.kind === 'file') supabase.from('drive_versions').select('*').eq('item_id', item.id).order('created_at', { ascending: false }).then(({ data }) => alive && setVersions(data || []))
    else setVersions([])
    supabase.rpc('drive_keeper', { p_item: item.id }).then(({ data }) => alive && setKeeper(data || null))
    if (item.kind === 'doc') supabase.from('drive_doc_history').select('id,replaced_by,created_at').eq('item_id', item.id).order('created_at', { ascending: false }).limit(20).then(({ data }) => alive && setHistory(data || []))
    else setHistory([])
    return () => { alive = false }
  }, [item.id, item.updated_at, item.storage_path, item.kind, shares.length])

  const setVis = async (patch) => {
    const { data, error } = await supabase.from('drive_items').update(patch).eq('id', item.id).select().single()
    if (error) return toast(error.message)
    onChanged(data)
  }
  const addShare = async () => {
    if (!addId) return
    const { error } = await supabase.from('drive_shares').upsert({ item_id: item.id, profile_id: addId, role: addRole })
    if (error) return toast(error.message)
    setAddId(''); onChanged(item)
  }
  const setShareRole = async (pid, role) => {
    const { error } = await supabase.from('drive_shares').update({ role }).eq('item_id', item.id).eq('profile_id', pid)
    if (error) return toast(error.message)
    onChanged(item)
  }
  const removeShare = async (pid) => {
    const { error } = await supabase.from('drive_shares').delete().eq('item_id', item.id).eq('profile_id', pid)
    if (error) return toast(error.message)
    onChanged(item)
  }
  const dlVersion = async (v) => {
    const u = await signedUrl(BUCKET, v.storage_path)
    if (u) window.open(u, '_blank', 'noopener')
  }
  const canEdit = access === 'edit'
  const shareable = people.filter(p => p.id !== item.owner_id && !shares.some(s => s.profile_id === p.id))
  const k = item.kind === 'folder' ? 'Folder' : item.kind === 'doc' ? 'Doc' : kindOf(item)

  return (
    <aside className="td-side" aria-label="Details">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: 13, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.06em' }}>Details</b><button className="td-btn" style={{ padding: '3px 9px' }} onClick={onClose} aria-label="Close details">✕</button></div>
      <div style={{ height: 150, borderRadius: 12, background: 'var(--accent-bg)', display: 'grid', placeItems: 'center', color: 'var(--ink-soft)', fontSize: 12, fontWeight: 600, overflow: 'hidden' }}>
        {thumb ? <img src={thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : item.kind === 'folder' ? <FolderIcon /> : <Chip item={item} />}
      </div>
      <div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <div style={{ fontSize: 16, fontWeight: 700, wordBreak: 'break-word', flex: 1 }}>{item.name}</div>
          {!inTrash && <button className="td-btn" style={{ padding: '5px 7px' }} aria-label={starred ? 'Unstar' : 'Star'} title={starred ? 'Unstar' : 'Star'} onClick={onStar}><Star on={starred} /></button>}
        </div>
        <div style={{ color: 'var(--ink-soft)', marginTop: 3 }}>{k}{item.size_bytes != null ? ' · ' + fmtSize(item.size_bytes) : ''} · Owner {peopleById[item.owner_id]?.full_name || '—'}</div>
        <div style={{ color: 'var(--ink-soft)' }}>Last edited {fmtWhen(item.updated_at)}{item.updated_by && peopleById[item.updated_by] ? ' by ' + first(peopleById[item.updated_by].full_name) : ''}</div>
        <div style={{ color: 'var(--ink-soft)' }}>You can {canEdit ? 'edit' : access === 'comment' ? 'comment' : 'view'}</div>
      </div>

      {inTrash ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canEdit && <button className="td-btn pri" onClick={onRestore}>Restore</button>}
          {canManage && (!keeper || keeper === me) && <button className="td-btn danger" onClick={onDeleteForever}>Delete forever</button>}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="td-btn pri" onClick={onOpen}>Open</button>
          {item.kind === 'file' && <button className="td-btn" onClick={onDownload}>Download</button>}
          <button className="td-btn" onClick={onCopyLink}>Copy link</button>
          {canEdit && <button className="td-btn" onClick={onRename}>Rename</button>}
          {canEdit && <button className="td-btn" onClick={onMove}>Move</button>}
          {canEdit && (keeper && keeper !== me
            ? <button className="td-btn" title={'Deleting here needs ' + first(peopleById[keeper]?.full_name) + '’s approval'} onClick={onAskDelete}>Ask to delete</button>
            : <button className="td-btn danger" onClick={onTrash}>Trash</button>)}
        </div>
      )}

      <div>
        <div style={{ fontWeight: 600, marginBottom: 8 }}><Tip label="Sharing" text="Who can see this and whether they can change it. Folders pass their sharing down to everything inside unless an item sets its own. Clients and agents never see Team Drive." /></div>
        {canManage && !inTrash ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <select className="td-input" value={item.visibility} aria-label="Who can see it" onChange={(e) => setVis({ visibility: e.target.value })}>
              {item.parent_id && <option value="inherit">Same as its folder</option>}
              <option value="everyone">Everyone at Opsis CX</option>
              <option value="admins">Admins only</option>
              <option value="restricted">Only me + people I add</option>
            </select>
            {item.visibility === 'everyone' && (
              <select className="td-input" value={item.everyone_role} aria-label="Everyone can" onChange={(e) => setVis({ everyone_role: e.target.value })}>
                <option value="edit">Everyone can edit</option>
                <option value="comment">Everyone can comment</option>
                <option value="view">Everyone can view only</option>
              </select>
            )}
          </div>
        ) : (
          <div style={{ color: 'var(--ink-soft)' }}>{audienceLabel(item, shares, peopleById)}</div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 10 }}>
          {shares.map(s => (
            <div key={s.profile_id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{peopleById[s.profile_id]?.full_name || 'Former teammate'}</span>
              {canManage && !inTrash ? (
                <>
                  <select className="td-input" style={{ width: 118, padding: '5px 6px', fontSize: 12.5 }} value={s.role} aria-label="Access" onChange={(e) => setShareRole(s.profile_id, e.target.value)}>
                    <option value="view">Can view</option><option value="comment">Can comment</option><option value="edit">Can edit</option>
                  </select>
                  <button className="td-btn" style={{ padding: '4px 8px' }} aria-label={'Remove ' + (peopleById[s.profile_id]?.full_name || '')} onClick={() => removeShare(s.profile_id)}>✕</button>
                </>
              ) : <span style={{ color: 'var(--ink-soft)' }}>{s.role === 'edit' ? 'Can edit' : s.role === 'comment' ? 'Can comment' : 'Can view'}</span>}
            </div>
          ))}
        </div>
        {canManage && !inTrash && (
          <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            <select className="td-input" style={{ flex: 1, minWidth: 0, fontSize: 12.5, padding: '7px 8px' }} value={addId} aria-label="Add a person" onChange={(e) => setAddId(e.target.value)}>
              <option value="">Add a person…</option>
              {shareable.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
            <select className="td-input" style={{ width: 100, fontSize: 12.5, padding: '7px 6px' }} value={addRole} aria-label="Their access" onChange={(e) => setAddRole(e.target.value)}>
              <option value="view">View</option><option value="comment">Comment</option><option value="edit">Edit</option>
            </select>
            <button className="td-btn pri" disabled={!addId} onClick={addShare}>Add</button>
          </div>
        )}
        {!canManage && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 8 }}>Only the owner or an admin can change sharing.</div>}
      </div>

      {item.kind === 'file' && (
        <div>
          <div style={{ fontWeight: 600, marginBottom: 8 }}><Tip label="Versions" text="Uploading a new version keeps the link and sharing the same. Earlier versions stay here to download." /></div>
          {canEdit && !inTrash && (
            <>
              <input ref={verRef} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onNewVersion(f) }} />
              <button className="td-btn" onClick={() => verRef.current?.click()}>Upload new version</button>
            </>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8, color: 'var(--ink-soft)' }}>
            <span>Current · {fmtWhen(item.updated_at)} · {fmtSize(item.size_bytes)}</span>
            {versions.map(v => (
              <button key={v.id} onClick={() => dlVersion(v)} style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', color: 'var(--accent)', cursor: 'pointer', fontSize: 13 }}>
                Earlier · {fmtWhen(v.created_at)} · {fmtSize(v.size_bytes)}
              </button>
            ))}
          </div>
        </div>
      )}

      {item.kind === 'folder' && !inTrash && item.owner_id === me && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
          <input type="checkbox" checked={!!item.no_delete} onChange={async (e) => {
            const { data, error } = await supabase.from('drive_items').update({ no_delete: e.target.checked }).eq('id', item.id).select().single()
            if (error) return toast(error.message)
            onChanged(data); setKeeper(data.no_delete ? me : null)
          }} />
          <span>Only I can delete things in this folder. Everyone else has to ask.</span>
        </label>
      )}

      {item.kind === 'doc' && !inTrash && canEdit && history.length > 0 && (
        <div>
          <div style={{ fontWeight: 600, marginBottom: 8 }}><Tip label="Earlier versions" text="A copy is kept from before each round of edits. Restoring one keeps the current text here too." /></div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--ink-soft)' }}>
            {history.map(h => (
              <span key={h.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span>Before {first(peopleById[h.replaced_by]?.full_name)}’s edit · {fmtWhen(h.created_at)}</span>
                <button className="td-btn" style={{ padding: '3px 8px', fontSize: 12 }} onClick={() => onRestoreText(h)}>View</button>
              </span>
            ))}
          </div>
        </div>
      )}

      {item.kind !== 'folder' && !inTrash && (
        <div>
          <div style={{ fontWeight: 600, marginBottom: 8 }}><Tip label="Comments" text="Anyone with Can comment or Can edit can add comments, reply and resolve them. Viewers can read them." /></div>
          <DriveComments itemId={item.id} me={me} canComment={access === 'edit' || access === 'comment'} canManage={canManage} peopleById={peopleById} toast={toast} />
        </div>
      )}

      <div>
        <div style={{ fontWeight: 600, marginBottom: 8 }}><Tip label="Activity" text="Every create, rename, move, share, edit, new version, trash and restore — newest first." /></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--ink-soft)' }}>
          {activity.length === 0 && <span>Nothing yet.</span>}
          {activity.map(a => (
            <span key={a.id}>{first(peopleById[a.actor_id]?.full_name)} {a.action}{a.detail && a.action !== 'created' ? ' · ' + (a.action === 'changed access' ? ({ inherit: 'same as folder', everyone: 'everyone', admins: 'admins only', restricted: 'specific people' }[a.detail] || a.detail) : a.detail) : ''} · {fmtWhen(a.created_at)}</span>
          ))}
        </div>
      </div>
    </aside>
  )
}

function audienceLabel(item, shares, peopleById) {
  const names = shares.map(s => first(peopleById[s.profile_id]?.full_name))
  switch (item.visibility) {
    case 'inherit': return names.length ? 'Same as folder + ' + names.join(', ') : 'Same as folder'
    case 'everyone': return 'Everyone at Opsis CX' + (item.everyone_role === 'view' ? ' (view)' : item.everyone_role === 'comment' ? ' (comment)' : '')
    case 'admins': return 'Admins' + (names.length ? ' + ' + names.join(', ') : '')
    default: return names.length ? first(peopleById[item.owner_id]?.full_name) + ', ' + names.join(', ') : 'Only ' + first(peopleById[item.owner_id]?.full_name)
  }
}

// ============================================================
export default function TeamDrive() {
  const { user } = useAuth()
  const uid = user?.id
  const location = useLocation()
  const navigate = useNavigate()

  const [view, setView] = useState('drive')            // drive | shared | recent | starred | trash | search
  const [folderId, setFolderId] = useState(null)
  const [crumbs, setCrumbs] = useState([])              // [{id,name}]
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [shares, setShares] = useState({})             // item_id -> [{profile_id, role}]
  const [stars, setStars] = useState(new Set())
  const [selId, setSelId] = useState(null)
  const [access, setAccess] = useState({})             // item_id -> view|edit
  const [manage, setManage] = useState({})             // item_id -> bool
  const [folderAccess, setFolderAccess] = useState('edit')
  const [people, setPeople] = useState([])
  const [used, setUsed] = useState(0)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')               // submitted search
  const starsRef = useRef(stars)
  useEffect(() => { starsRef.current = stars }, [stars])
  const [menu, setMenu] = useState(false)
  const [modal, setModal] = useState(null)              // {type, item?}
  const [openDoc, setOpenDoc] = useState(null)
  const [openSheet, setOpenSheet] = useState(null)
  const [preview, setPreview] = useState(null)          // {item, url}
  const [uploads, setUploads] = useState([])            // [{name, pct, done, err}]
  const [drag, setDrag] = useState(false)
  const [toastMsg, setToastMsg] = useState('')
  const fileRef = useRef(null)
  const toastTimer = useRef(null)

  const toast = useCallback((m) => { setToastMsg(m); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToastMsg(''), 3500) }, [])
  const peopleById = useMemo(() => Object.fromEntries(people.map(p => [p.id, p])), [people])

  useEffect(() => {
    supabase.rpc('drive_people').then(({ data }) => setPeople(data || []))
    supabase.rpc('drive_storage_used').then(({ data }) => setUsed(Number(data) || 0))
    supabase.from('drive_stars').select('item_id').then(({ data }) => setStars(new Set((data || []).map(r => r.item_id))))
  }, [])

  // Breadcrumbs for the open folder
  const loadCrumbs = useCallback(async (fid) => {
    const out = []; let cur = fid; let n = 0
    while (cur && n < 50) {
      const { data } = await supabase.from('drive_items').select('id,name,parent_id').eq('id', cur).maybeSingle()
      if (!data) break
      out.unshift({ id: data.id, name: data.name }); cur = data.parent_id; n++
    }
    setCrumbs(out)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    let qb = supabase.from('drive_items').select('id,parent_id,kind,name,owner_id,visibility,everyone_role,no_delete,storage_path,mime,size_bytes,created_at,updated_at,updated_by,trashed_at')
    if (view === 'drive') qb = folderId ? qb.eq('parent_id', folderId).is('trashed_at', null) : qb.is('parent_id', null).is('trashed_at', null)
    else if (view === 'trash') qb = qb.not('trashed_at', 'is', null).order('trashed_at', { ascending: false })
    else if (view === 'recent') qb = qb.is('trashed_at', null).neq('kind', 'folder').order('updated_at', { ascending: false }).limit(50)
    else if (view === 'starred') { const st = [...starsRef.current]; qb = qb.is('trashed_at', null).in('id', st.length ? st : ['00000000-0000-0000-0000-000000000000']) }
    else if (view === 'shared') {
      const { data: mine } = await supabase.from('drive_shares').select('item_id').eq('profile_id', uid)
      const ids = (mine || []).map(r => r.item_id)
      qb = qb.is('trashed_at', null).in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
    } else if (view === 'search') {
      const t = term.trim().replace(/[%,()*\\]/g, ' ')
      qb = qb.is('trashed_at', null).or(`name.ilike.%${t}%,doc_html.ilike.%${t}%,content_text.ilike.%${t}%`).limit(100)
    }
    const { data, error } = await qb
    if (error) { toast(error.message); setLoading(false); return }
    let rows = data || []
    if (view === 'drive' || view === 'starred' || view === 'shared' || view === 'search') rows = rows.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    setItems(rows)
    const ids = rows.map(r => r.id)
    if (ids.length) {
      const { data: sh } = await supabase.from('drive_shares').select('item_id,profile_id,role').in('item_id', ids)
      const m = {}; for (const s of sh || []) (m[s.item_id] = m[s.item_id] || []).push(s)
      setShares(m)
      const { data: am } = await supabase.rpc('drive_access_many', { p_ids: ids })
      setAccess(Object.fromEntries((am || []).map(r => [r.id, r.access])))
      setManage(Object.fromEntries((am || []).map(r => [r.id, !!r.can_manage])))
    } else { setShares({}); setAccess({}); setManage({}) }
    if (view === 'drive' && folderId) supabase.rpc('drive_access', { p_item: folderId }).then(r => setFolderAccess(r.data || 'none'))
    else setFolderAccess('edit')
    setLoading(false)
  }, [view, folderId, uid, term, toast])

  useEffect(() => { load() }, [load])

  // ?item=<id> deep links (Copy link): open the folder, or the item's folder with it selected.
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('item')
    if (!id) return
    supabase.from('drive_items').select('id,kind,parent_id,trashed_at').eq('id', id).maybeSingle().then(({ data }) => {
      if (!data) { toast('That item doesn’t exist or isn’t shared with you.'); return }
      setView(data.trashed_at ? 'trash' : 'drive')
      if (data.kind === 'folder' && !data.trashed_at) { setFolderId(data.id); loadCrumbs(data.id); setSelId(null) }
      else {
        setFolderId(data.parent_id); loadCrumbs(data.parent_id); setSelId(data.id)
        // links to a doc, sheet or file open it straight away
        if (!data.trashed_at) {
          supabase.rpc('drive_access_many', { p_ids: [data.id] }).then(async ({ data: am }) => {
            const a = am?.[0]; if (!a) return
            const { data: full } = await supabase.from('drive_items').select('*').eq('id', data.id).single()
            if (!full) return
            if (full.kind === 'doc') setOpenDoc({ item: full, access: a.access, canManage: !!a.can_manage })
            else if (full.kind === 'sheet') setOpenSheet({ item: full, access: a.access, canManage: !!a.can_manage })
            else if (full.kind === 'file') { setPreview({ item: full, url: null }); const u = await signedUrl(BUCKET, full.storage_path); setPreview({ item: full, url: u }) }
          })
        }
      }
      navigate('/drive', { replace: true })
    })
  }, [location.search, loadCrumbs, navigate, toast])

  const goFolder = (id) => { setView('drive'); setFolderId(id); setSelId(null); setQ(''); setTerm(''); if (id) loadCrumbs(id); else setCrumbs([]) }
  const goView = (v) => { setView(v); setSelId(null); setFolderId(null); setCrumbs([]); setQ(''); setTerm('') }

  const sel = items.find(i => i.id === selId) || null
  const folders = items.filter(i => i.kind === 'folder')
  const files = view === 'drive' ? items.filter(i => i.kind !== 'folder') : items
  const showFolderGrid = view === 'drive'
  const canAddHere = view === 'drive' && folderAccess === 'edit'

  const patchLocal = (row) => { if (row?.id) setItems(list => list.map(i => i.id === row.id ? { ...i, ...row } : i)) }
  const refreshItem = async (row) => {
    // after sharing changes: reload shares + access for that item
    const id = row.id
    const [{ data: sh }, { data: fresh }] = await Promise.all([
      supabase.from('drive_shares').select('item_id,profile_id,role').eq('item_id', id),
      supabase.from('drive_items').select('id,parent_id,kind,name,owner_id,visibility,everyone_role,no_delete,storage_path,mime,size_bytes,created_at,updated_at,updated_by,trashed_at').eq('id', id).maybeSingle(),
    ])
    setShares(s => ({ ...s, [id]: sh || [] }))
    if (fresh) patchLocal(fresh)
  }

  // ---------- actions ----------
  const newFolder = async (name) => {
    const { error } = await supabase.from('drive_items').insert({ kind: 'folder', name, parent_id: folderId })
    if (error) return toast(error.message)
    setModal(null); load()
  }
  const newDoc = async () => {
    setMenu(false)
    const { data, error } = await supabase.from('drive_items').insert({ kind: 'doc', name: 'Untitled doc', parent_id: folderId, doc_html: '' }).select().single()
    if (error) return toast(error.message)
    load(); setOpenDoc({ item: data, access: 'edit' })
  }
  const newSheet = async () => {
    setMenu(false)
    const tab = { id: 't' + Math.random().toString(36).slice(2, 9), name: 'Sheet1', rows: 100, cols: 26, colW: {}, freeze: 0 }
    const { data, error } = await supabase.from('drive_items').insert({ kind: 'sheet', name: 'Untitled sheet', parent_id: folderId, sheet_data: { tabs: [tab], cells: {} } }).select().single()
    if (error) return toast(error.message)
    load(); setOpenSheet({ item: data, access: 'edit', canManage: true })
  }
  // Drag and drop: move items onto folders / breadcrumbs, or drop computer files onto a folder to upload there.
  const DRAG_TYPE = 'application/x-drive-item'
  const [dropId, setDropId] = useState(null)
  const dragStart = (e, it) => { e.dataTransfer.setData(DRAG_TYPE, it.id); e.dataTransfer.setData('text/plain', it.name); e.dataTransfer.effectAllowed = 'move' }
  const dropProps = (targetId, canDrop = true) => ({
    onDragOver: (e) => {
      const types = e.dataTransfer?.types || []
      if (!canDrop || !(types.includes(DRAG_TYPE) || types.includes('Files'))) return
      e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = types.includes('Files') ? 'copy' : 'move'
      if (dropId !== (targetId || 'root')) setDropId(targetId || 'root')
      setDrag(false)
    },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropId(null) },
    onDrop: (e) => {
      e.preventDefault(); e.stopPropagation(); setDropId(null); setDrag(false)
      const id = e.dataTransfer.getData(DRAG_TYPE)
      if (id) {
        if (id === targetId) return
        const it = items.find(i => i.id === id) || { id, parent_id: undefined, name: e.dataTransfer.getData('text/plain') }
        if ((it.parent_id || null) === (targetId || null)) return
        if (access[id] && access[id] !== 'edit') return toast('You can only move things you can edit.')
        move(it, targetId || null)
      } else if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files, targetId || null)
    },
  })
  const uploadFiles = async (list, target = folderId) => {
    const arr = [...list]
    if (!arr.length) return
    if (target === folderId ? !canAddHere : (target && access[target] !== 'edit')) { toast('You need edit access to that folder to upload.'); return }
    for (const f of arr) {
      if (f.size > MAX_BYTES) { toast(`${f.name} is over 100 MB.`); continue }
      setUploads(u => [...u, { name: f.name, done: false }])
      const { data: row, error } = await supabase.from('drive_items').insert({ kind: 'file', name: f.name, parent_id: target, mime: f.type || null, size_bytes: f.size }).select().single()
      if (error) { setUploads(u => u.map(x => x.name === f.name ? { ...x, done: true, err: error.message } : x)); continue }
      const path = `${row.id}/${crypto.randomUUID()}-${safeName(f.name)}`
      const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false })
      if (up.error) {
        await supabase.from('drive_items').delete().eq('id', row.id)
        setUploads(u => u.map(x => x.name === f.name ? { ...x, done: true, err: up.error.message } : x)); continue
      }
      await supabase.from('drive_items').update({ storage_path: path }).eq('id', row.id)
      setUploads(u => u.map(x => x.name === f.name ? { ...x, done: true } : x))
      setUsed(n => n + f.size)
    }
    load()
    if (target !== folderId) toast(`Uploaded to ${items.find(i => i.id === target)?.name || 'Team Drive'}.`)
    setTimeout(() => setUploads(u => u.filter(x => !x.done || x.err)), 2500)
  }
  const newVersion = async (item, f) => {
    if (f.size > MAX_BYTES) return toast(`${f.name} is over 100 MB.`)
    toast('Uploading new version…')
    const path = `${item.id}/${crypto.randomUUID()}-${safeName(f.name)}`
    const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || 'application/octet-stream' })
    if (up.error) return toast(up.error.message)
    if (item.storage_path) await supabase.from('drive_versions').insert({ item_id: item.id, storage_path: item.storage_path, mime: item.mime, size_bytes: item.size_bytes })
    const { data, error } = await supabase.from('drive_items').update({ storage_path: path, mime: f.type || null, size_bytes: f.size }).eq('id', item.id).select().single()
    if (error) return toast(error.message)
    patchLocal(data); setUsed(n => n + f.size); toast('New version uploaded.')
  }
  const open = async (item) => {
    if (item.kind === 'folder') return goFolder(item.id)
    if (item.kind === 'doc') {
      const { data } = await supabase.from('drive_items').select('*').eq('id', item.id).single()
      return setOpenDoc({ item: data, access: access[item.id] || 'view', canManage: !!manage[item.id] })
    }
    if (item.kind === 'sheet') {
      const { data } = await supabase.from('drive_items').select('*').eq('id', item.id).single()
      return setOpenSheet({ item: data, access: access[item.id] || 'view', canManage: !!manage[item.id] })
    }
    setPreview({ item, url: null })
    const u = await signedUrl(BUCKET, item.storage_path)
    setPreview({ item, url: u })
  }
  const download = async (item) => {
    const u = await signedUrl(BUCKET, item.storage_path)
    if (!u) return toast('Couldn’t get that file.')
    const a = document.createElement('a'); a.href = u; a.download = item.name; a.target = '_blank'; a.rel = 'noreferrer'; a.click()
  }
  const copyLink = (item) => {
    const link = `${window.location.origin}/drive?item=${item.id}`
    navigator.clipboard?.writeText(link).then(() => toast('Link copied — it works for teammates who have access.'), () => toast(link))
  }
  const rename = async (item, name) => {
    const { data, error } = await supabase.from('drive_items').update({ name }).eq('id', item.id).select().single()
    if (error) return toast(error.message)
    setModal(null); patchLocal(data)
  }
  const move = async (item, parent) => {
    const { error } = await supabase.from('drive_items').update({ parent_id: parent }).eq('id', item.id)
    if (error) return toast(error.message)
    setModal(null); setSelId(null); toast('Moved.'); load()
  }
  const trash = async (item) => {
    const { error } = await supabase.from('drive_items').update({ trashed_at: new Date().toISOString(), trashed_by: uid }).eq('id', item.id)
    if (error) return toast(error.message)
    setSelId(null); toast('Moved to Trash.'); load()
  }
  const restore = async (item) => {
    const { error } = await supabase.from('drive_items').update({ trashed_at: null, trashed_by: null }).eq('id', item.id)
    if (error) return toast(error.message)
    setSelId(null); toast('Restored.'); load()
  }
  const askDelete = async (item, reason) => {
    const { error } = await supabase.rpc('drive_request_delete', { p_item: item.id, p_reason: reason })
    if (error) return toast(error.message)
    setModal(null); toast('Request sent.')
  }
  const viewText = async (item, h) => {
    const { data, error } = await supabase.from('drive_doc_history').select('*').eq('id', h.id).single()
    if (error) return toast(error.message)
    setModal({ type: 'history', item, h: data })
  }
  const restoreText = async (item, h) => {
    const { data, error } = await supabase.from('drive_items').update({ doc_html: h.doc_html }).eq('id', item.id).select().single()
    if (error) return toast(error.message)
    setModal(null); patchLocal(data); toast('Earlier version restored.')
  }
  const deleteForever = async (item) => {
    setModal(null)
    // files are removed from storage first, so check the approval rule before touching anything
    const { data: keeper } = await supabase.rpc('drive_keeper', { p_item: item.id })
    if (keeper && keeper !== uid) return toast('This can’t be deleted without approval.')
    // collect every file underneath so storage is cleaned up too
    const paths = []
    const walk = async (id) => {
      const { data: me } = await supabase.from('drive_items').select('id,kind,storage_path').eq('id', id).maybeSingle()
      if (me?.storage_path) paths.push(me.storage_path)
      const { data: vers } = await supabase.from('drive_versions').select('storage_path').eq('item_id', id)
      for (const v of vers || []) paths.push(v.storage_path)
      if (me?.kind === 'folder') {
        const { data: kids } = await supabase.from('drive_items').select('id').eq('parent_id', id)
        for (const k of kids || []) await walk(k.id)
      }
    }
    await walk(item.id)
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
    const { error } = await supabase.from('drive_items').delete().eq('id', item.id)
    if (error) return toast(error.message)
    setSelId(null); toast('Deleted forever.'); load()
    supabase.rpc('drive_storage_used').then(({ data }) => setUsed(Number(data) || 0))
  }
  const toggleStar = async (item) => {
    if (stars.has(item.id)) {
      await supabase.from('drive_stars').delete().eq('item_id', item.id).eq('profile_id', uid)
      setStars(s => { const n = new Set(s); n.delete(item.id); return n })
    } else {
      await supabase.from('drive_stars').insert({ item_id: item.id })
      setStars(s => new Set(s).add(item.id))
    }
    if (view === 'starred' && stars.has(item.id)) { setItems(l => l.filter(i => i.id !== item.id)); setSelId(null) }
  }

  const onDrop = (e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer?.files?.length) uploadFiles(e.dataTransfer.files) }
  const title = view === 'drive' ? (crumbs.length ? crumbs[crumbs.length - 1].name : 'Team Drive')
    : view === 'shared' ? 'Shared with me' : view === 'recent' ? 'Recent' : view === 'starred' ? 'Starred' : view === 'trash' ? 'Trash' : `Results for “${term}”`
  const subtitle = view === 'drive' && folderId && items ? null
    : view === 'drive' ? 'Shared files and docs for the Opsis CX team. Agents and clients never see Team Drive.'
    : view === 'trash' ? 'Restore anything here, or delete it forever.' : view === 'shared' ? 'Things people shared with you by name.'
    : view === 'recent' ? 'Files and docs changed most recently.' : view === 'starred' ? 'Your starred items.' : 'Matches in names and doc text.'
  const curFolder = crumbs.length ? crumbs[crumbs.length - 1] : null

  return (
    <div className="td">
      <style>{css}</style>
      <nav className="td-nav" aria-label="Team Drive">
        <div style={{ position: 'relative' }}>
          <button className="td-new" onClick={() => setMenu(m => !m)} aria-expanded={menu} disabled={!canAddHere} style={!canAddHere ? { opacity: .55, cursor: 'default' } : null}
            title={!canAddHere ? 'Open Team Drive or a folder you can edit to add things' : undefined}>+ New</button>
          {menu && canAddHere && (
            <div className="td-menu" style={{ top: 50, left: 0 }} onMouseLeave={() => setMenu(false)}>
              <button onClick={() => { setMenu(false); setModal({ type: 'folder' }) }}>New folder</button>
              <button onClick={() => { setMenu(false); fileRef.current?.click() }}>Upload files</button>
              <button onClick={newDoc}>New doc</button>
              <button onClick={newSheet}>New sheet</button>
            </div>
          )}
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => { const f = e.target.files; uploadFiles(f); e.target.value = '' }} />
        </div>
        {[['drive', 'Team Drive'], ['shared', 'Shared with me'], ['recent', 'Recent'], ['starred', 'Starred'], ['trash', 'Trash']].map(([v, l]) => (
          <button key={v} className={'td-navbtn' + (view === v ? ' on' : '')} onClick={() => v === 'drive' ? goFolder(null) : goView(v)}>{l}</button>
        ))}
        <div style={{ marginTop: 'auto', padding: '14px 6px 0', fontSize: 12, color: 'var(--ink-soft)' }}>
          <Tip label="Storage used" text="Space all Team Drive files and their earlier versions take up across Opsis CX. Each file can be up to 100 MB." />
          <div style={{ height: 6, background: 'var(--line-soft)', borderRadius: 6, margin: '7px 0 4px' }}>
            <div style={{ width: Math.min(100, (used / (100 * 1024 ** 3)) * 100) + '%', minWidth: used ? 4 : 0, height: 6, background: 'var(--accent)', borderRadius: 6 }} />
          </div>
          {fmtSize(used)} of 100 GB
        </div>
      </nav>

      <section className="td-main" onDragOver={(e) => { if (canAddHere && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDrag(true) } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false) }} onDrop={onDrop}>
        {drag && <div className="td-drop">Drop to upload to {curFolder ? curFolder.name : 'Team Drive'}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13.5, color: 'var(--ink-soft)', display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
            {view === 'drive' ? (
              <>
                <button className={'td-navbtn' + (dropId === 'root' ? ' td-dropon' : '')} style={{ padding: '2px 4px' }} onClick={() => goFolder(null)} {...dropProps(null)} title="Drop here to move to the top level">Team Drive</button>
                {crumbs.map((c, i) => (
                  <React.Fragment key={c.id}>›{i === crumbs.length - 1 ? <b style={{ color: 'var(--ink)', padding: '2px 4px' }}>{c.name}</b> : <button className={'td-navbtn' + (dropId === c.id ? ' td-dropon' : '')} style={{ padding: '2px 4px' }} onClick={() => goFolder(c.id)} {...dropProps(c.id)}>{c.name}</button>}</React.Fragment>
                ))}
              </>
            ) : <span>Team Drive › <b style={{ color: 'var(--ink)' }}>{view === 'search' ? 'Search' : title}</b></span>}
          </div>
          <form className="td-search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) { setSelId(null); setFolderId(null); setCrumbs([]); setTerm(q.trim()); setView('search') } }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input aria-label="Search Team Drive" placeholder="Search names, docs and sheets — press Enter" value={q} onChange={(e) => setQ(e.target.value)} />
          </form>
        </div>

        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h1 className="page-title">{title}</h1>
            {subtitle && <p className="page-sub">{subtitle}</p>}
            {view === 'drive' && folderId && <p className="page-sub">You can {folderAccess === 'edit' ? 'add and edit things here' : 'view this folder'}.</p>}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {view === 'drive' && curFolder && items && (
              <button className="td-btn" onClick={async () => {
                const { data } = await supabase.from('drive_items').select('id,parent_id,kind,name,owner_id,visibility,everyone_role,no_delete,storage_path,mime,size_bytes,created_at,updated_at,updated_by,trashed_at').eq('id', curFolder.id).single()
                if (data) { setItems(list => list.some(i => i.id === data.id) ? list : [...list, data]); setSelId(data.id); refreshItem(data); const [a, m] = await Promise.all([supabase.rpc('drive_access', { p_item: data.id }), supabase.rpc('drive_can_manage', { p_item: data.id })]); setAccess(x => ({ ...x, [data.id]: a.data })); setManage(x => ({ ...x, [data.id]: !!m.data })) }
              }}>Folder details &amp; sharing</button>
            )}
            {view === 'drive' && curFolder && <button className="td-btn" onClick={() => copyLink({ id: curFolder.id })} title="Link straight to this folder — works for teammates who have access">Copy folder link</button>}
            {canAddHere && <button className="td-btn pri" onClick={() => fileRef.current?.click()}>Upload</button>}
          </div>
        </div>

        {uploads.length > 0 && (
          <div className="card" style={{ padding: '10px 14px', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {uploads.map((u, i) => <span key={i} style={{ color: u.err ? 'var(--failed)' : 'var(--ink)' }}>{u.err ? `✕ ${u.name} — ${u.err}` : u.done ? `✓ ${u.name}` : `Uploading ${u.name}…`}</span>)}
          </div>
        )}

        {loading ? <p className="page-sub">Loading…</p> : (
          <>
            {showFolderGrid && folders.length > 0 && (
              <div>
                <div className="td-h">Folders</div>
                <div className="td-folders">
                  {folders.filter(f => f.id !== folderId).map(f => (
                    <button key={f.id} className={'td-folder' + (selId === f.id ? ' sel' : '') + (dropId === f.id ? ' td-dropon' : '')} onClick={() => setSelId(f.id)} onDoubleClick={() => open(f)} title="Double-click to open · drag things here to move them in"
                      draggable={access[f.id] === 'edit'} onDragStart={(e) => dragStart(e, f)} {...dropProps(f.id, access[f.id] === 'edit')}>
                      <FolderIcon />
                      <span style={{ minWidth: 0, overflow: 'hidden' }}>
                        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                        <small>{audienceLabel(f, shares[f.id] || [], peopleById)}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {(files.length > 0 || !showFolderGrid) && (
              <div>
                {showFolderGrid && <div className="td-h">Files</div>}
                {files.length === 0 ? (
                  <div className="td-empty">{view === 'trash' ? 'Trash is empty.' : view === 'starred' ? 'Star things to find them fast.' : view === 'shared' ? 'Nothing has been shared with you by name yet.' : 'Nothing found.'}</div>
                ) : (
                  <div className="td-table" role="table" aria-label="Files">
                    <div className="td-tr head" role="row">
                      <Tip label="Name" text="Click a name to open it. Docs and sheets open and edit right here. Drag a row onto a folder to move it." />
                      <Tip label="Owner" text="Who added it. The owner (or an admin) controls sharing and can delete forever." />
                      <Tip label="Who can see it" text="Everyone at Opsis CX, Admins, or only the owner plus people added by name. “Same as folder” follows the folder it’s in." />
                      <Tip label="Last edited" text="When it last changed, and by whom." />
                      <Tip label="Size" text="File size. Docs made here and folders show —." />
                    </div>
                    {files.map(it => (
                      <div key={it.id} className={'td-tr row' + (selId === it.id ? ' sel' : '') + (dropId === it.id ? ' td-dropon' : '')} role="row" tabIndex={0}
                        onClick={() => setSelId(it.id)} onDoubleClick={() => view !== 'trash' && open(it)} onKeyDown={(e) => { if (e.key === 'Enter' && view !== 'trash') open(it) }}
                        draggable={view !== 'trash' && access[it.id] === 'edit'} onDragStart={(e) => dragStart(e, it)}
                        {...(it.kind === 'folder' ? dropProps(it.id, access[it.id] === 'edit') : {})}>
                        <span className="td-name">{it.kind === 'folder' ? <FolderIcon /> : <Chip item={it} />}
                          {view === 'trash' ? <span className="t">{it.name}</span> : <button className="td-open" title={'Open ' + it.name} onClick={(e) => { e.stopPropagation(); setSelId(it.id); open(it) }}>{it.name}</button>}
                          {stars.has(it.id) && <Star on />}</span>
                        <span>{first(peopleById[it.owner_id]?.full_name)}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{audienceLabel(it, shares[it.id] || [], peopleById)}</span>
                        <span>{fmtWhen(it.updated_at)}{it.updated_by && peopleById[it.updated_by] ? ' · ' + first(peopleById[it.updated_by].full_name) : ''}</span>
                        <span>{it.kind === 'file' ? fmtSize(it.size_bytes) : '—'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {showFolderGrid && folders.length === 0 && files.length === 0 && (
              <div className="td-empty">
                {canAddHere ? <>This {folderId ? 'folder' : 'drive'} is empty. Drag files here, or use <b>+ New</b> to add a folder, upload files, or start a doc or sheet.</> : 'This folder is empty.'}
              </div>
            )}
          </>
        )}
      </section>

      {sel && (
        <Details
          item={sel} access={access[sel.id] || 'view'} canManage={!!manage[sel.id]}
          people={people} peopleById={peopleById} shares={shares[sel.id] || []} starred={stars.has(sel.id)} inTrash={!!sel.trashed_at}
          onStar={() => toggleStar(sel)} onOpen={() => open(sel)} onDownload={() => download(sel)} onCopyLink={() => copyLink(sel)}
          onRename={() => setModal({ type: 'rename', item: sel })} onMove={() => setModal({ type: 'move', item: sel })}
          onTrash={() => trash(sel)} onAskDelete={() => setModal({ type: 'ask', item: sel })} onRestoreText={(h) => viewText(sel, h)} onRestore={() => restore(sel)} onDeleteForever={() => setModal({ type: 'delete', item: sel })}
          onNewVersion={(f) => newVersion(sel, f)} onChanged={refreshItem} toast={toast} me={uid} onClose={() => setSelId(null)}
        />
      )}

      {modal?.type === 'folder' && <NameModal title="New folder" cta="Create" onSave={newFolder} onClose={() => setModal(null)} />}
      {modal?.type === 'rename' && <NameModal title="Rename" initial={modal.item.name} onSave={(n) => rename(modal.item, n)} onClose={() => setModal(null)} />}
      {modal?.type === 'move' && <MoveModal item={modal.item} onMove={(p) => move(modal.item, p)} onClose={() => setModal(null)} />}
      {modal?.type === 'ask' && <NameModal title={`Ask to delete “${modal.item.name}”`} label="Why should it be deleted?" cta="Send request" onSave={(t) => askDelete(modal.item, t)} onClose={() => setModal(null)} />}
      {modal?.type === 'history' && (
        <Modal title={'Earlier version · ' + fmtWhen(modal.h.created_at)} onClose={() => setModal(null)}>
          <div className="re-content" style={{ maxHeight: '55vh', overflow: 'auto', border: '1px solid var(--line)', borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: sanitizeHtml(modal.h.doc_html || '') }} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button className="td-btn" onClick={() => setModal(null)}>Close</button>
            <button className="td-btn pri" onClick={() => restoreText(modal.item, modal.h)}>Restore this version</button>
          </div>
        </Modal>
      )}
      {modal?.type === 'delete' && (
        <Modal title="Delete forever?" onClose={() => setModal(null)}>
          <p style={{ margin: 0, fontSize: 14 }}>“{modal.item.name}”{modal.item.kind === 'folder' ? ' and everything inside it' : ''} will be gone for good, including earlier versions. This can’t be undone.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
            <button className="td-btn" onClick={() => setModal(null)}>Cancel</button>
            <button className="td-btn pri" style={{ background: 'var(--failed)', borderColor: 'var(--failed)' }} onClick={() => deleteForever(modal.item)}>Delete forever</button>
          </div>
        </Modal>
      )}
      {openDoc && <DocEditor item={openDoc.item} access={openDoc.access} canManage={openDoc.canManage} me={uid} people={people} peopleById={peopleById} toast={toast} onClose={() => { setOpenDoc(null); load() }} onSaved={patchLocal} />}
      {openSheet && <DriveSheet item={openSheet.item} access={openSheet.access} canManage={openSheet.canManage} me={uid} people={people} peopleById={peopleById} toast={toast} onRenamed={patchLocal} onClose={() => { setOpenSheet(null); load() }} />}
      {preview && <FilePreview item={preview.item} url={preview.url} onClose={() => setPreview(null)} />}
      {toastMsg && <div className="td-toast" role="status">{toastMsg}</div>}
    </div>
  )
}
