import React, { useEffect, useMemo, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm } from '../lib/permissions'

// ============================================================
// ACCOUNT TAGS (Brittney, 12/4) — sort people into sides (Internal / Agent to start).
// Customizable: rename, recolor, add, hide, and pick which Access tabs each tag's people show in
// (Client & project access, Pools). Everyone new starts with no tag. Boxes: tags.manage, tags.assign.
// ============================================================

export const TAG_COLORS = {
  blue: { bg: '#E3ECF8', fg: '#1F4E8C' }, orange: { bg: '#FBE9DA', fg: '#8A3F0D' }, green: { bg: '#E2F3E8', fg: '#1E6B3A' },
  purple: { bg: '#EEE6F8', fg: '#5B2E91' }, teal: { bg: '#DFF1F2', fg: '#1D6467' }, gray: { bg: '#ECEFF3', fg: '#3D4757' },
}
export function TagChip({ tag }) {
  const c = TAG_COLORS[tag?.color] || TAG_COLORS.gray
  return <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: c.bg, color: c.fg, whiteSpace: 'nowrap' }}>{tag?.name}</span>
}

// shared loader: tags + who has which
export async function loadAccountTags() {
  const [t, pt] = await Promise.all([
    supabase.from('account_tags').select('*').order('sort'),
    supabase.from('profile_account_tags').select('profile_id, tag_id'),
  ])
  const byPerson = {}
  ;(pt.data || []).forEach(r => { (byPerson[r.profile_id] = byPerson[r.profile_id] || []).push(r.tag_id) })
  return { tags: t.data || [], byPerson }
}

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const inp = { height: 38, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)' }

export default function AccountTags() {
  const canManage = hasPerm('tags.manage')
  const canAssign = hasPerm('tags.assign')
  const [tags, setTags] = useState([])
  const [byPerson, setByPerson] = useState({})
  const [people, setPeople] = useState([])
  const [edit, setEdit] = useState(null)   // { id?, name, color, show_in_fence, show_in_pools }
  const [showHidden, setShowHidden] = useState(false)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [picked, setPicked] = useState(new Set())
  const [bulkTag, setBulkTag] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [{ tags, byPerson }, p] = await Promise.all([
      loadAccountTags(),
      supabase.from('profiles').select('id, full_name, role, job_title').eq('is_active', true).is('client_id', null).order('full_name'),
    ])
    setTags(tags); setByPerson(byPerson); setPeople(p.data || [])
  }, [])
  useEffect(() => { load() }, [load])

  const live = tags.filter(t => !t.archived_at)
  const tagOf = useMemo(() => Object.fromEntries(tags.map(t => [t.id, t])), [tags])
  const countOf = (id) => people.filter(p => (byPerson[p.id] || []).includes(id)).length
  const run = async (fn, ok) => {
    setBusy(true); setMsg(null)
    const { error } = await fn()
    setBusy(false)
    if (error) { setMsg({ kind: 'err', text: error.message }); return false }
    if (ok) setMsg({ kind: 'ok', text: ok })
    await load(); return true
  }
  const saveTag = async () => {
    const ok = await run(() => supabase.rpc('account_tag_save', { p_id: edit.id || null, p_name: edit.name, p_color: edit.color, p_fence: edit.show_in_fence, p_pools: edit.show_in_pools }), `Saved the ${edit.name} tag.`)
    if (ok) setEdit(null)
  }
  const shown = people.filter(p => {
    if (q && !(p.full_name || '').toLowerCase().includes(q.toLowerCase())) return false
    const mine = (byPerson[p.id] || []).filter(id => tagOf[id] && !tagOf[id].archived_at)
    if (filter === 'none') return !mine.length
    if (filter !== 'all') return mine.includes(filter)
    return true
  })
  const togglePick = (id) => setPicked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const bulk = async (on) => {
    if (!bulkTag || !picked.size) return
    const ok = await run(() => supabase.rpc('account_tags_assign', { p_profiles: [...picked], p_tag: bulkTag, p_on: on }),
      `${on ? 'Added' : 'Removed'} ${tagOf[bulkTag]?.name} ${on ? 'for' : 'from'} ${picked.size} ${picked.size === 1 ? 'person' : 'people'}.`)
    if (ok) setPicked(new Set())
  }
  const toggleOne = (pid, tid, on) => run(() => supabase.rpc('account_tags_assign', { p_profiles: [pid], p_tag: tid, p_on: on }))

  const list = showHidden ? tags : live
  return (
    <div style={{ display: 'grid', gap: 14, marginBottom: 18 }}>
      <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>Account tags</h2>
            <div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>Sort people into sides. Each tag picks which Access tabs its people show in. Everyone new starts with no tag.</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {tags.some(t => t.archived_at) && <button className="btn btn-ghost" onClick={() => setShowHidden(s => !s)}>{showHidden ? 'Hide hidden tags' : 'Show hidden tags'}</button>}
            {canManage && <button className="btn btn-primary" onClick={() => setEdit({ name: '', color: 'green', show_in_fence: false, show_in_pools: false })}>Add account tag</button>}
          </div>
        </div>
        <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'auto' }}>
          <div style={{ minWidth: 560 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(140px,1fr) 80px minmax(240px,2fr) 150px', gap: 10, padding: '9px 14px', background: 'var(--canvas)', fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>
              <span>Tag</span><span>People</span><span>Shows people in</span><span></span>
            </div>
            {list.map(t => (
              <div key={t.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(140px,1fr) 80px minmax(240px,2fr) 150px', gap: 10, padding: '10px 14px', borderTop: '1px solid var(--line)', alignItems: 'center', fontSize: 13.5, opacity: t.archived_at ? .6 : 1 }}>
                <span><TagChip tag={t} />{t.archived_at && <span className="page-sub" style={{ fontSize: 12 }}> · hidden</span>}</span>
                <span>{countOf(t.id)}</span>
                <span className="page-sub">{[t.show_in_fence && 'Client & project access', t.show_in_pools && 'Pools'].filter(Boolean).join(' · ') || 'No tabs'}</span>
                <span style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  {canManage && !t.archived_at && <button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }} onClick={() => setEdit({ ...t })}>Edit</button>}
                  {canManage && <button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }} disabled={busy}
                    onClick={() => run(() => supabase.rpc('account_tag_hide', { p_id: t.id, p_hide: !t.archived_at }), t.archived_at ? `Brought back ${t.name}.` : `Hid ${t.name}. People keep it, it just stops being used.`)}>{t.archived_at ? 'Bring back' : 'Hide'}</button>}
                </span>
              </div>
            ))}
          </div>
        </div>
        {edit && (
          <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 14, display: 'grid', gap: 12, background: 'var(--canvas)' }}>
            <b>{edit.id ? `Edit ${tagOf[edit.id]?.name}` : 'New account tag'}</b>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 700 }}>Name<input style={inp} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
              <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 700 }}>Color
                <select style={inp} value={edit.color} onChange={e => setEdit({ ...edit, color: e.target.value })}>{Object.keys(TAG_COLORS).map(c => <option key={c} value={c}>{c[0].toUpperCase() + c.slice(1)}</option>)}</select>
              </label>
              <TagChip tag={{ name: edit.name || 'Preview', color: edit.color }} />
            </div>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13.5 }}>
              <label><input type="checkbox" checked={!!edit.show_in_fence} onChange={e => setEdit({ ...edit, show_in_fence: e.target.checked })} /> Show these people in Client &amp; project access</label>
              <label><input type="checkbox" checked={!!edit.show_in_pools} onChange={e => setEdit({ ...edit, show_in_pools: e.target.checked })} /> They can be added to Pools</label>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" disabled={busy || !edit.name.trim()} onClick={saveTag}>{busy ? 'Saving…' : 'Save tag'}</button>
              <button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </div>
        )}
        {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}
      </div>

      <div style={{ ...box, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <b style={{ fontSize: 15 }}>People's tags</b>
            <input style={{ ...inp, width: 200 }} placeholder="Search people…" aria-label="Search people" value={q} onChange={e => setQ(e.target.value)} />
            <select style={inp} value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter by tag">
              <option value="all">Everyone ({people.length})</option>
              {live.map(t => <option key={t.id} value={t.id}>{t.name} ({countOf(t.id)})</option>)}
              <option value="none">No account tag ({people.filter(p => !(byPerson[p.id] || []).some(id => tagOf[id] && !tagOf[id].archived_at)).length})</option>
            </select>
          </div>
          {canAssign && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="page-sub" style={{ fontSize: 12.5 }}>{picked.size} picked</span>
              <select style={inp} value={bulkTag} onChange={e => setBulkTag(e.target.value)} aria-label="Tag to add or remove"><option value="">Pick a tag…</option>{live.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
              <button className="btn btn-ghost" disabled={busy || !bulkTag || !picked.size} onClick={() => bulk(true)}>Add tag</button>
              <button className="btn btn-ghost" disabled={busy || !bulkTag || !picked.size} onClick={() => bulk(false)}>Remove tag</button>
            </div>
          )}
        </div>
        <div style={{ maxHeight: 460, overflow: 'auto' }}>
          {canAssign && shown.length > 0 && (
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 14px', borderBottom: '1px solid var(--line)', fontSize: 12.5 }} className="page-sub">
              <input type="checkbox" checked={shown.every(p => picked.has(p.id))} onChange={e => setPicked(e.target.checked ? new Set([...picked, ...shown.map(p => p.id)]) : new Set([...picked].filter(id => !shown.some(p => p.id === id))))} /> Pick everyone shown
            </label>
          )}
          {shown.map(p => {
            const mine = (byPerson[p.id] || []).map(id => tagOf[id]).filter(t => t && !t.archived_at)
            return (
              <div key={p.id} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', borderBottom: '1px solid var(--line)', fontSize: 13.5 }}>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  {canAssign && <input type="checkbox" checked={picked.has(p.id)} onChange={() => togglePick(p.id)} aria-label={`Pick ${p.full_name}`} />}
                  <b>{p.full_name}</b><span className="page-sub" style={{ fontSize: 12.5 }}>{p.job_title || p.role || ''}</span>
                </span>
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {mine.length ? mine.map(t => (
                    <span key={t.id} style={{ display: 'inline-flex', gap: 2, alignItems: 'center' }}>
                      <TagChip tag={t} />
                      {canAssign && <button aria-label={`Remove ${t.name} from ${p.full_name}`} title="Remove" disabled={busy} onClick={() => toggleOne(p.id, t.id, false)} style={{ border: 0, background: 'none', cursor: 'pointer', color: 'var(--ink-soft)', fontSize: 14, padding: '2px 4px' }}>×</button>}
                    </span>
                  )) : <span className="page-sub" style={{ fontSize: 12.5 }}>No tag</span>}
                  {canAssign && live.filter(t => !mine.some(m => m.id === t.id)).length > 0 && (
                    <select value="" disabled={busy} onChange={e => e.target.value && toggleOne(p.id, e.target.value, true)} aria-label={`Add a tag to ${p.full_name}`} style={{ ...inp, height: 30, fontSize: 12.5 }}>
                      <option value="">+ Tag</option>
                      {live.filter(t => !mine.some(m => m.id === t.id)).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  )}
                </span>
              </div>
            )
          })}
          {!shown.length && <div className="page-sub" style={{ padding: 20, textAlign: 'center' }}>Nobody matches.</div>}
        </div>
      </div>
    </div>
  )
}
