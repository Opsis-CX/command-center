import React, { useState, useEffect, useCallback, useRef } from 'react'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { celebrate } from '../components/Seasonal'
import { RichEditor, RichContent, sanitizeHtml, isEmptyHtml } from '../lib/RichEditor'

// ============================================================
// UPDATES / ANNOUNCEMENTS HUB
// One place to broadcast: Command Center changes, client updates, and
// operational/shift notes (e.g. "Five9 has X issue"). Each post can target
// Everyone or specific roles ("layers"), so it only reaches who it concerns.
// Anyone can post; admins can pin and moderate.
// ============================================================

const CATS = [
  { key: 'general', label: 'General', color: 'light-dark(#6b7280, #9fb4bb)' },
  { key: 'command_center', label: 'Command Center', color: 'light-dark(#0077b6, #1f9adb)' },
  { key: 'client', label: 'Client', color: 'light-dark(#1f8a53, #2abb71)' },
  { key: 'operational', label: 'Operational', color: 'light-dark(#b45309, #e07524)' },
]
const catMeta = (k) => CATS.find(c => c.key === k) || CATS[0]
const when = (d) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

const inputStyle = { width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontSize: 13.5, fontFamily: 'inherit', background: 'var(--canvas)', color: 'var(--ink)', boxSizing: 'border-box' }
const chip = (active, color) => ({ fontSize: 12, fontWeight: 600, padding: '4px 11px', borderRadius: 999, cursor: 'pointer', border: '1px solid ' + (active ? (color || 'var(--accent)') : 'var(--line)'), background: active ? (color || 'var(--accent)') : 'transparent', color: active ? '#fff' : 'var(--ink-soft)' })

// ---- media (images / videos) ----
const MEDIA_BUCKET = 'announcement-media'
const MAX_MEDIA_BYTES = 50 * 1024 * 1024 // 50MB, matches Chat/task uploads
const isImg = (m) => (m?.file_type || '').startsWith('image/')
const isVid = (m) => (m?.file_type || '').startsWith('video/')

async function uploadAnnouncementMedia(file, userId) {
  if (file.size > MAX_MEDIA_BYTES) throw new Error(`"${file.name}" is over 50MB.`)
  const ext = file.name.includes('.') ? file.name.split('.').pop().replace(/[^a-zA-Z0-9]/g, '') : 'bin'
  const rand = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()))
  const path = `${userId || 'anon'}/${rand}.${ext}`
  const { error: upErr } = await supabase.storage.from(MEDIA_BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false })
  if (upErr) throw upErr
  const { data: pub } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(path)
  return { storage_path: path, public_url: pub.publicUrl, file_name: file.name, file_type: file.type || '', file_size: file.size }
}

// Read-only gallery shown on each posted update.
function MediaGallery({ media }) {
  const list = Array.isArray(media) ? media : []
  if (!list.length) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
      {list.map((m, i) => (
        <div key={m.storage_path || i} style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--line)', maxWidth: '100%' }}>
          {isVid(m)
            ? <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <video src={m.public_url} controls playsInline preload="metadata" style={{ display: 'block', width: '100%', maxWidth: 340, maxHeight: 260, background: '#000' }} />
                <a href={m.public_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11.5, color: 'var(--accent)', textDecoration: 'none', padding: '2px 2px' }}>▶ Open / download video</a>
              </div>
            : isImg(m)
              ? <a href={m.public_url} target="_blank" rel="noopener noreferrer"><img src={m.public_url} alt={m.file_name || ''} style={{ display: 'block', maxWidth: 240, maxHeight: 240, objectFit: 'cover' }} /></a>
              : <a href={m.public_url} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', padding: '10px 12px', fontSize: 12.5, color: 'var(--accent)' }}>📎 {m.file_name || 'file'}</a>}
        </div>
      ))}
    </div>
  )
}

export default function Updates() {
  const { user, isAdmin, appRole } = useAuth()
  // Admins, ASCs and Certification post updates and see Archived (matches can_post_updates() in the DB).
  // Who can post: the "Create updates" checkbox (new permissions), otherwise Admins / ASC / Certification as before.
  // 12/4: each Updates action is its own box (old rules when the new system is off)
  const nw = usingNewPermissions()
  const box = (k, old) => nw ? hasPerm(k) : old
  const canPost = usingNewPermissions() ? hasPerm('updates.create')
    : (!!isAdmin || String(appRole || '').toLowerCase().split(',').map(r => r.trim()).some(r => ['admin', 'asc', 'certification'].includes(r)))
  const [items, setItems] = useState(null)
  const [teams, setTeams] = useState([])
  const [names, setNames] = useState({})
  const [err, setErr] = useState('')
  const [filter, setFilter] = useState(null)        // null until we know whether there's anything new
  const [editing, setEditing] = useState(null)   // null = closed | 'new' | announcement object
  const [reads, setReads] = useState({})            // announcement_id -> [{profile_id, read_at}]
  const [openReaders, setOpenReaders] = useState(null)
  const [roster, setRoster] = useState({})          // announcement_id -> [{id, full_name}] (audience, lazy)

  const load = useCallback(async () => {
    setErr('')
    const [aRes, rRes] = await Promise.all([
      supabase.from('announcements').select('*').is('deleted_at', null).order('pinned', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('tags').select('id, name').eq('namespace', 'team').order('name'),
    ])
    if (aRes.error) { setErr(aRes.error.message); setItems([]); return }
    const list = aRes.data || []
    setItems(list)
    setTeams(rRes.data || [])
    const annIds = list.map(a => a.id)
    let readRows = []
    if (annIds.length) {
      const { data: rd } = await supabase.from('announcement_reads').select('announcement_id, profile_id, read_at').in('announcement_id', annIds)
      readRows = rd || []
      const byAnn = {}
      readRows.forEach(r => { (byAnn[r.announcement_id] = byAnn[r.announcement_id] || []).push(r) })
      setReads(byAnn)
    }
    const pids = [...new Set([...list.map(a => a.author_id), ...readRows.map(r => r.profile_id)].filter(Boolean))]
    if (pids.length) {
      const { data: profs } = await supabase.from('profiles').select('id, full_name').in('id', pids)
      setNames(Object.fromEntries((profs || []).map(p => [p.id, p.full_name])))
    }
  }, [])
  useEffect(() => { load() }, [load])

  const readByMe = (a) => (reads[a.id] || []).some(r => r.profile_id === user?.id)
  async function markRead(a) {
    if (!user?.id || readByMe(a)) return
    setReads(cur => ({ ...cur, [a.id]: [...(cur[a.id] || []), { profile_id: user.id, read_at: new Date().toISOString() }] }))
    setUnreadIds(cur => { if (!cur) return cur; const n = new Set(cur); n.delete(a.id); return n })
    await supabase.from('announcement_reads').insert({ announcement_id: a.id, profile_id: user.id })
    celebrate()
    window.dispatchEvent(new Event('cc:updates-read'))
  }
  async function toggleReaders(a) {
    if (openReaders === a.id) { setOpenReaders(null); return }
    setOpenReaders(a.id)
    if (roster[a.id]) return
    // everyone this update is meant for, using the same rule as the database
    const { data: aud } = await supabase.rpc('update_audience', { p_id: a.id })
    const people = aud || []
    setRoster(cur => ({ ...cur, [a.id]: people }))
  }

  async function togglePin(a) {
    const next = !a.pinned
    setItems(cur => cur.map(x => x.id === a.id ? { ...x, pinned: next } : x))
    const { error } = await supabase.from('announcements').update({ pinned: next, updated_at: new Date().toISOString() }).eq('id', a.id)
    if (error) { setErr(error.message); load() } else { load() }
  }
  async function remove(a) {
    if (!window.confirm('Delete this update for everyone?')) return
    setItems(cur => cur.filter(x => x.id !== a.id))
    const { error } = await supabase.from('announcements').update({ deleted_at: new Date().toISOString() }).eq('id', a.id)
    if (error) { setErr(error.message); load() }
  }

  const teamName = (id) => teams.find(t => t.id === id)?.name || 'team'
  const [projNames, setProjNames] = useState({})
  useEffect(() => { supabase.from('projects').select('id, name').then(({ data }) => setProjNames(Object.fromEntries((data || []).map(p => [p.id, p.name])))) }, [])
  const audienceLabel = (a) => {
    const k = a.audience_kind || ((a.audience_tags || []).length ? 'custom' : 'everyone')
    if (k === 'everyone') return 'Internal + Agents'
    if (k === 'internal') return 'Internal only'
    if (k === 'agents') return 'Agents'
    const parts = []
    if (a.audience_project) parts.push('Project: ' + (projNames[a.audience_project] || 'a project'))
    if ((a.audience_tags || []).length) parts.push(a.audience_tags.map(teamName).join(', '))
    if ((a.audience_people || []).length) parts.push(`${a.audience_people.length} ${a.audience_people.length === 1 ? 'person' : 'people'}`)
    return parts.join(' · ') || 'Specific people'
  }
  // NEW! = meant for me and not marked read. Read ones move to This Week (last 7 days) and
  // their category. Archived = 30+ days old (only people who can post see them); removed 9 days later.
  const [unreadIds, setUnreadIds] = useState(null)
  const unreadForMe = unreadIds ? unreadIds.size : 0
  const [marking, setMarking] = useState(false)
  useEffect(() => {
    supabase.rpc('my_unread_updates').then(({ data }) => setUnreadIds(new Set((data || []).map(u => u.id))))
  }, [items, reads])
  const tab = filter || (unreadIds === null ? null : unreadIds.size ? 'new' : 'week')
  const active = (items || []).filter(a => !a.archived_at)
  const isNew = (a) => !!unreadIds?.has(a.id)
  const weekAgo = Date.now() - 7 * 864e5
  const visible = tab === 'new' ? active.filter(isNew)
    : tab === 'week' ? active.filter(a => !isNew(a) && new Date(a.created_at).getTime() >= weekAgo)
    : tab === 'archived' ? (items || []).filter(a => a.archived_at)
    : tab === 'all' ? active
    : active.filter(a => !isNew(a) && a.category === tab)
  async function markAllRead() {
    if (!window.confirm(`Mark all ${unreadForMe} update${unreadForMe === 1 ? '' : 's'} as read? This confirms you've read ${unreadForMe === 1 ? 'it' : 'them'}.`)) return
    setMarking(true)
    const { error } = await supabase.rpc('mark_my_updates_read')
    setMarking(false)
    if (error) setErr(error.message); else { setUnreadIds(new Set()); load(); window.dispatchEvent(new Event('cc:updates-read')) }
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20, marginBottom: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Updates</h1>
          <p className="page-sub">Command Center changes, client updates, and anything from your shift others should know. Send to the internal team only, or to the internal team and agents.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {unreadForMe > 0 && <button className="btn btn-ghost" onClick={markAllRead} disabled={marking}>{marking ? 'Marking…' : `✓ Mark all as read (${unreadForMe})`}</button>}
          {canPost && <button className="btn btn-primary" onClick={() => setEditing(e => e ? null : 'new')}>{editing ? 'Close' : '＋ New update'}</button>}
        </div>
      </div>

      {err && <div style={{ background: 'light-dark(#FEF2F2, #391313)', border: '1px solid light-dark(#FECACA, #642b2b)', color: 'light-dark(#B91C1C, #e86464)', borderRadius: 8, padding: '8px 11px', fontSize: 12.5, marginBottom: 12 }}>{err}</div>}

      {editing && <Composer key={editing === 'new' ? 'new' : editing.id} user={user} teams={teams}
        editItem={editing === 'new' ? null : editing}
        onPosted={() => { setEditing(null); load() }} onCancel={() => setEditing(null)} />}

      {/* category filter */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '4px 0 16px' }}>
        <span style={{ ...chip(tab === 'new', '#DC2626'), fontWeight: 800, ...(tab !== 'new' && unreadForMe ? { color: 'light-dark(#DC2626, #e76c6c)', borderColor: 'light-dark(#FCA5A5, #642b2b)' } : {}) }} onClick={() => setFilter('new')}>NEW!{unreadForMe ? ` (${unreadForMe})` : ''}</span>
        <span style={chip(tab === 'week')} onClick={() => setFilter('week')}>This Week</span>
        {(() => {
          const onFilter = tab === 'all' || CATS.some(c => c.key === tab)
          return (
            <select value={onFilter ? tab : ''} onChange={e => setFilter(e.target.value || 'all')} aria-label="Filter updates"
              style={{ ...chip(onFilter), padding: '4px 10px', appearance: 'auto', fontFamily: 'inherit', outline: 'none' }}>
              {!onFilter && <option value="">Filter ▾</option>}
              <option value="all">All updates</option>
              {CATS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          )
        })()}
        {box('updates.archive_view', canPost) && <span style={{ ...chip(tab === 'archived', '#64748B'), marginLeft: 'auto' }} onClick={() => setFilter('archived')}>🗄 Archived</span>}
      </div>
      {tab === 'archived' && <p className="page-sub" style={{ margin: '-6px 0 12px', fontSize: 12.5 }}>Updates move here after 30 days (pinned ones stay active) and are removed 9 days later. Only people who can post updates see this.</p>}

      {items === null || tab === null ? <p className="page-sub">Loading…</p>
        : visible.length === 0 ? <div className="card" style={{ textAlign: 'center', padding: 34 }}><p className="page-sub" style={{ margin: 0 }}>{
            tab === 'new' ? 'You’re all caught up! 🎉 Nothing new to read.' : tab === 'week' ? 'No updates from this week yet.' : tab === 'archived' ? 'Nothing archived.' : 'No updates here.'}</p></div>
          : (
            // own scroll area so a long list never makes the page super long
            <div style={{ display: 'grid', gap: 12, maxHeight: 'calc(100vh - 250px)', minHeight: 240, overflowY: 'auto', paddingRight: 4 }}>
              {visible.map(a => {
                const cm = catMeta(a.category)
                const mine = a.author_id === user?.id
                return (
                  <div key={a.id} className="card" style={{ borderLeft: '3px solid ' + cm.color }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                      {a.pinned && <span title="Pinned" style={{ fontSize: 13 }}>📌</span>}
                      <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: '#fff', background: cm.color, borderRadius: 999, padding: '2px 9px' }}>{cm.label}</span>
                      <span style={{ fontWeight: 700, fontSize: 15.5 }}>{a.title}</span>
                      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                        {box('updates.pin', mine || isAdmin) && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 8px' }} onClick={() => togglePin(a)}>{a.pinned ? 'Unpin' : 'Pin'}</button>}
                        {(mine || box('updates.edit_any', isAdmin)) && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 8px' }} onClick={() => { setEditing(a); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Edit</button>}
                        {(mine || box('updates.delete_any', isAdmin)) && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 8px', color: 'var(--failed)' }} onClick={() => remove(a)}>Delete</button>}
                      </span>
                    </div>
                    {a.body && <RichContent html={a.body} />}
                    <MediaGallery media={a.media} />
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8, fontSize: 11.5, color: 'var(--ink-soft)' }}>
                      <span>{names[a.author_id] || 'Someone'}</span>
                      <span>·</span>
                      <span>{when(a.created_at)}</span>
                      <span>·</span>
                      <span title="Who can see this">📣 {audienceLabel(a)}</span>
                      {a.archived_at && <span style={{ color: 'light-dark(#B45309, #e07524)', fontWeight: 600 }}>· 🗄 Archived — removed {new Date(new Date(a.archived_at).getTime() + 9 * 864e5).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (pin it to keep it)</span>}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 10, flexWrap: 'wrap', borderTop: '1px solid var(--line-soft)', paddingTop: 8 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: readByMe(a) ? 'default' : 'pointer', color: readByMe(a) ? '#16A34A' : 'var(--ink)' }}>
                        <input type="checkbox" checked={readByMe(a)} disabled={readByMe(a)} onChange={() => markRead(a)} />
                        {readByMe(a) ? '✓ You read this' : 'Mark as read'}
                      </label>
                      {(mine || box('updates.reads', isAdmin)) && (
                        <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 8px' }} onClick={() => toggleReaders(a)}>
                          👁 {(reads[a.id] || []).length} read {openReaders === a.id ? '▴' : '▾'}
                        </button>
                      )}
                    </div>
                    {openReaders === a.id && (mine || box('updates.reads', isAdmin)) && (
                      <ReaderPanel reads={reads[a.id] || []} roster={roster[a.id]} names={names} meId={user?.id} />
                    )}
                  </div>
                )
              })}
            </div>
          )}
    </div>
  )
}

function ReaderPanel({ reads, roster, names, meId }) {
  if (roster === undefined) return <div className="page-sub" style={{ fontSize: 12, marginTop: 6 }}>Loading readers…</div>
  const nameOf = (id) => (roster || []).find(p => p.id === id)?.full_name || names[id] || (id === meId ? 'You' : 'Someone')
  const readIds = new Set(reads.map(r => r.profile_id))
  const readList = reads.slice().sort((x, y) => new Date(y.read_at) - new Date(x.read_at))
  const unread = (roster || []).filter(p => !readIds.has(p.id))
  return (
    <div style={{ marginTop: 8, border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--canvas)' }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 5 }}>
        Read ({readList.length}{roster ? ` of ${roster.length}` : ''})
      </div>
      {readList.length === 0 ? <div className="page-sub" style={{ fontSize: 12, margin: 0 }}>No one has marked it read yet.</div> : (
        <div style={{ fontSize: 12.5, display: 'grid', gap: 3 }}>
          {readList.map(r => (
            <div key={r.profile_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <span>{nameOf(r.profile_id)}</span>
              <span style={{ color: 'var(--ink-soft)' }}>{when(r.read_at)}</span>
            </div>
          ))}
        </div>
      )}
      {roster && unread.length > 0 && (
        <>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', margin: '9px 0 5px' }}>Not yet ({unread.length})</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{unread.map(p => p.full_name).join(', ')}</div>
        </>
      )}
    </div>
  )
}

function Composer({ user, teams, editItem, onPosted, onCancel }) {
  const isEdit = !!editItem
  const [title, setTitle] = useState(editItem?.title || '')
  const [category, setCategory] = useState(editItem?.category || 'general')
  const [audience, setAudience] = useState(editItem?.audience_tags || [])   // team tag ids (Specific people)
  const [kind, setKind] = useState(editItem?.audience_kind || ((editItem?.audience_tags || []).length ? 'custom' : 'everyone'))

  const [media, setMedia] = useState(Array.isArray(editItem?.media) ? editItem.media : [])
  const [uploading, setUploading] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const editorRef = useRef(null)
  const htmlRef = useRef(editItem?.body || '')
  const fileRef = useRef(null)

  function toggleTag(id) {
    setAudience(prev => prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id])
  }

  async function handleFiles(e) {
    const files = Array.from(e.target.files || [])
    if (fileRef.current) fileRef.current.value = ''
    if (!files.length) return
    setErr('')
    for (const file of files) {
      if (!/^(image|video)\//.test(file.type || '')) { setErr(`"${file.name}" isn't an image or video — skipped.`); continue }
      setUploading(`Uploading ${file.name}…`)
      try {
        const m = await uploadAnnouncementMedia(file, user?.id)
        setMedia(prev => [...prev, m])
      } catch (ex) { setErr(ex.message || `Failed to upload ${file.name}.`) }
    }
    setUploading('')
  }

  async function removeMedia(idx) {
    const m = media[idx]
    setMedia(prev => prev.filter((_, i) => i !== idx))
    if (m?.storage_path) { try { await supabase.storage.from(MEDIA_BUCKET).remove([m.storage_path]) } catch { /* leave orphan; harmless */ } }
  }

  async function post() {
    setErr('')
    if (!title.trim()) { setErr('Give it a title.'); return }
    const body = sanitizeHtml(htmlRef.current || '')
    setBusy(true)
    // Internal only / Internal + Agents. (An older update sent to specific teams keeps that
    // audience unless you pick one of the two options.)
    const payload = { title: title.trim(), body: isEmptyHtml(body) ? null : body, category, media,
      audience_kind: kind,
      audience_tags: kind === 'custom' ? audience : [],
      audience_people: kind === 'custom' ? (editItem?.audience_people || []) : [],
      audience_project: kind === 'custom' ? (editItem?.audience_project || null) : null }
    const { error } = isEdit
      ? await supabase.from('announcements').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', editItem.id)
      : await supabase.from('announcements').insert({ author_id: user?.id, ...payload })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onPosted()
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'grid', gap: 12 }}>
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Update title…" style={{ ...inputStyle, fontSize: 15, fontWeight: 600 }} />

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 6 }}>Category</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {CATS.map(c => <span key={c.key} style={chip(category === c.key, c.color)} onClick={() => setCategory(c.key)}>{c.label}</span>)}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 6 }}>Who should see this?</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
            {[['internal', '🏢', 'Internal only', 'Everyone except agents'], ['everyone', '🌎', 'Internal + Agents', 'Everyone']]
              .filter(([k]) => !usingNewPermissions() || hasPerm(k === 'internal' ? 'updates.post_internal' : 'updates.post_everyone') || kind === k).map(([k, ic, l, d]) => (
              <button key={k} type="button" onClick={() => setKind(k)}
                style={{ textAlign: 'left', borderRadius: 10, padding: '9px 11px', cursor: 'pointer', fontFamily: 'inherit', color: 'var(--ink)',
                  border: '1.5px solid ' + (kind === k ? 'var(--accent)' : 'var(--line)'), background: kind === k ? 'var(--accent-bg)' : 'var(--surface)' }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{ic} {l}</div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{d}</div>
              </button>
            ))}
          </div>
          {(kind === 'custom' || kind === 'agents') && <p className="page-sub" style={{ fontSize: 11.5, margin: '6px 0 0' }}>This update was sent to {kind === 'agents' ? 'agents only' : 'specific teams'} — pick an option above to change who sees it.</p>}
        </div>

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 6 }}>Details</div>
          <RichEditor variant="full" editorRef={editorRef} value={editItem?.body || ''} onChange={(html) => { htmlRef.current = html }} placeholder="What's the update? (optional)" />
        </div>

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 6 }}>Photos &amp; video <span style={{ fontWeight: 400, textTransform: 'none' }}>— optional, up to 50MB each</span></div>
          {media.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              {media.map((m, i) => (
                <div key={m.storage_path || i} style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', border: '1px solid var(--line)' }}>
                  {isVid(m)
                    ? <video src={m.public_url} style={{ display: 'block', width: 120, height: 90, objectFit: 'cover', background: '#000' }} muted />
                    : <img src={m.public_url} alt={m.file_name || ''} style={{ display: 'block', width: 120, height: 90, objectFit: 'cover' }} />}
                  <button type="button" onClick={() => removeMedia(i)} title="Remove"
                    style={{ position: 'absolute', top: 3, right: 3, border: 0, borderRadius: 999, width: 22, height: 22, lineHeight: '20px', cursor: 'pointer', background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 13 }}>×</button>
                  {isVid(m) && <span style={{ position: 'absolute', bottom: 3, left: 5, color: '#fff', fontSize: 15, textShadow: '0 0 3px #000', pointerEvents: 'none' }}>▶</span>}
                </div>
              ))}
            </div>
          )}
          {(!usingNewPermissions() || hasPerm('updates.media')) && <label className="btn btn-ghost" style={{ fontSize: 12, cursor: 'pointer', display: 'inline-flex', width: 'fit-content' }}>
            🖼 Add photo / video
            <input ref={fileRef} type="file" accept="image/*,video/*" multiple onChange={handleFiles} style={{ display: 'none' }} />
          </label>}
          {uploading && <span style={{ fontSize: 12, color: 'var(--ink-soft)', marginLeft: 10 }}>{uploading}</span>}
        </div>

        {err && <div style={{ color: 'var(--failed)', fontSize: 12.5 }}>{err}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {onCancel && <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>}
          <button className="btn btn-primary" onClick={post} disabled={busy || !!uploading}>{busy ? (isEdit ? 'Saving…' : 'Posting…') : (uploading ? 'Uploading…' : (isEdit ? 'Save changes' : 'Post update'))}</button>
        </div>
      </div>
    </div>
  )
}
