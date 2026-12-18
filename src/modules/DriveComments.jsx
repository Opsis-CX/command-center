import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// Team Drive comments (2026-12-18). Used by the details panel, docs and sheets.
// Anyone with "Can comment" or "Can edit" can comment, reply, resolve and reopen.
// Authors can edit/delete their own; the owner (or an admin) can delete any.
// anchor: quoted text in a doc, or "Sheet1!B4" in a sheet. getAnchor() supplies it when posting.
// ============================================================

const when = (ts) => {
  const d = new Date(ts), now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function Comment({ c, replies, me, canComment, canManage, peopleById, onReply, onResolve, onDelete, onEdit, onJump }) {
  const [replying, setReplying] = useState(false)
  const [txt, setTxt] = useState('')
  const [editing, setEditing] = useState(false)
  const [edit, setEdit] = useState(c.body)
  const name = (id) => peopleById[id]?.full_name || 'Former teammate'
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 10, background: c.resolved_at ? 'var(--line-soft)' : 'var(--surface)', opacity: c.resolved_at ? 0.75 : 1 }}>
      {c.anchor && (
        <button onClick={() => onJump && onJump(c.anchor)} title={onJump ? 'Go to this spot' : undefined}
          style={{ display: 'block', border: 0, borderLeft: '3px solid #f5b301', background: '#fff8e1', color: '#5a4500', fontSize: 12, padding: '3px 7px', marginBottom: 6, borderRadius: 4, textAlign: 'left', cursor: onJump ? 'pointer' : 'default', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'inherit' }}>
          {c.anchor}
        </button>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12.5 }}>
        <b>{name(c.author_id)}</b><span style={{ color: 'var(--ink-soft)' }}>{when(c.created_at)}{c.edited_at ? ' · edited' : ''}</span>
      </div>
      {editing ? (
        <div style={{ marginTop: 4 }}>
          <textarea className="td-input" rows={2} value={edit} onChange={(e) => setEdit(e.target.value)} aria-label="Edit comment" />
          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <button className="td-btn pri" disabled={!edit.trim()} onClick={() => { onEdit(c, edit.trim()); setEditing(false) }}>Save</button>
            <button className="td-btn" onClick={() => { setEditing(false); setEdit(c.body) }}>Cancel</button>
          </div>
        </div>
      ) : <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', marginTop: 3, wordBreak: 'break-word' }}>{c.body}</div>}
      {replies.map(r => (
        <div key={r.id} style={{ borderTop: '1px solid var(--line-soft)', marginTop: 8, paddingTop: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12 }}><b>{name(r.author_id)}</b><span style={{ color: 'var(--ink-soft)' }}>{when(r.created_at)}</span></div>
          <div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{r.body}</div>
          {(r.author_id === me || canManage) && <button onClick={() => onDelete(r)} style={linkBtn}>Delete</button>}
        </div>
      ))}
      <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
        {canComment && !c.resolved_at && <button style={linkBtn} onClick={() => setReplying(v => !v)}>Reply</button>}
        {canComment && <button style={linkBtn} onClick={() => onResolve(c)}>{c.resolved_at ? 'Reopen' : 'Resolve'}</button>}
        {c.author_id === me && !editing && <button style={linkBtn} onClick={() => setEditing(true)}>Edit</button>}
        {(c.author_id === me || canManage) && <button style={{ ...linkBtn, color: 'var(--failed)' }} onClick={() => onDelete(c)}>Delete</button>}
      </div>
      {replying && (
        <form style={{ marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); if (txt.trim()) { onReply(c, txt.trim()); setTxt(''); setReplying(false) } }}>
          <textarea className="td-input" rows={2} autoFocus value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Reply…" aria-label="Reply"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form.requestSubmit() }} />
          <button className="td-btn pri" style={{ marginTop: 4 }} disabled={!txt.trim()}>Reply</button>
        </form>
      )}
    </div>
  )
}
const linkBtn = { border: 0, background: 'none', padding: 0, color: 'var(--accent)', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }

export default function DriveComments({ itemId, me, canComment, canManage, peopleById, getAnchor, anchorLabel, onJump, onCount, toast }) {
  const [list, setList] = useState([])
  const [txt, setTxt] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const [anchor, setAnchor] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('drive_comments').select('*').eq('item_id', itemId).order('created_at')
    setList(data || [])
  }, [itemId])
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [load])
  useEffect(() => { onCount && onCount(list.filter(c => !c.parent_id && !c.resolved_at)) }, [list, onCount])

  const err = (e) => { if (e) { toast ? toast(e.message) : console.error(e); return true } return false }
  const post = async () => {
    const body = txt.trim(); if (!body) return
    const { error } = await supabase.from('drive_comments').insert({ item_id: itemId, body, anchor: anchor || null })
    if (err(error)) return
    setTxt(''); setAnchor(''); load()
  }
  const reply = async (c, body) => { const { error } = await supabase.from('drive_comments').insert({ item_id: itemId, parent_id: c.id, body }); if (!err(error)) load() }
  const resolve = async (c) => { const { error } = await supabase.from('drive_comments').update(c.resolved_at ? { resolved_at: null, resolved_by: null } : { resolved_at: new Date().toISOString(), resolved_by: me }).eq('id', c.id); if (!err(error)) load() }
  const del = async (c) => { const { error } = await supabase.from('drive_comments').delete().eq('id', c.id); if (!err(error)) load() }
  const edit = async (c, body) => { const { error } = await supabase.from('drive_comments').update({ body }).eq('id', c.id); if (!err(error)) load() }

  const top = list.filter(c => !c.parent_id)
  const open = top.filter(c => !c.resolved_at), resolved = top.filter(c => c.resolved_at)
  const repliesOf = (id) => list.filter(r => r.parent_id === id)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {canComment ? (
        <div>
          {getAnchor && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
              <button type="button" className="td-btn" style={{ padding: '5px 9px', fontSize: 12 }}
                onMouseDown={(e) => { e.preventDefault(); const a = getAnchor(); if (a) setAnchor(a); else toast && toast(anchorLabel ? `Select ${anchorLabel} first.` : 'Select something first.') }}>
                Comment on {anchorLabel || 'selection'}
              </button>
              {anchor && <span style={{ fontSize: 12, background: '#fff8e1', padding: '2px 6px', borderRadius: 4, maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{anchor}<button style={{ ...linkBtn, marginLeft: 6 }} onClick={() => setAnchor('')} aria-label="Remove">✕</button></span>}
            </div>
          )}
          <textarea className="td-input" rows={2} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Add a comment…" aria-label="Add a comment"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) post() }} />
          <button className="td-btn pri" style={{ marginTop: 6 }} disabled={!txt.trim()} onClick={post}>Comment</button>
        </div>
      ) : <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>You can view comments. Ask the owner for “Can comment” to add your own.</div>}
      {open.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>No open comments.</div>}
      {open.map(c => <Comment key={c.id} c={c} replies={repliesOf(c.id)} me={me} canComment={canComment} canManage={canManage} peopleById={peopleById} onReply={reply} onResolve={resolve} onDelete={del} onEdit={edit} onJump={onJump} />)}
      {resolved.length > 0 && <button style={linkBtn} onClick={() => setShowResolved(v => !v)}>{showResolved ? 'Hide' : 'Show'} {resolved.length} resolved</button>}
      {showResolved && resolved.map(c => <Comment key={c.id} c={c} replies={repliesOf(c.id)} me={me} canComment={canComment} canManage={canManage} peopleById={peopleById} onReply={reply} onResolve={resolve} onDelete={del} onEdit={edit} onJump={onJump} />)}
    </div>
  )
}
