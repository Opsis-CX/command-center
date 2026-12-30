import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

// Internal notes on one applicant (calls, texts, side conversations). Never emailed to the applicant.
const fmt = iso => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const btn = { border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 700, padding: '5px 10px', cursor: 'pointer', fontFamily: 'inherit' }
const box = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', resize: 'vertical' }

export default function ApplicantNotes({ app }) {
  const { user } = useAuth()
  const [rows, setRows] = useState(null)
  const [names, setNames] = useState({})
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(null) // { id, body }
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function load() {
    const { data, error } = await supabase.from('hiring_notes').select('id, author_id, body, created_at, updated_at')
      .eq('application_id', app.id).order('created_at', { ascending: false })
    if (error) { setErr("Notes didn't load. Try reopening this applicant."); setRows([]); return }
    setRows(data || [])
    const ids = [...new Set((data || []).map(r => r.author_id))].filter(id => !(id in names))
    if (ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id, full_name').in('id', ids)
      setNames(n => ({ ...n, ...Object.fromEntries((ps || []).map(p => [p.id, p.full_name])) }))
    }
  }
  useEffect(() => { setRows(null); setDraft(''); setEditing(null); setErr(''); load() }, [app.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function add() {
    const body = draft.trim(); if (!body) return
    setBusy(true); setErr('')
    const { error } = await supabase.from('hiring_notes').insert({ application_id: app.id, body, author_id: user?.id })
    setBusy(false)
    if (error) { setErr("Couldn't save the note: " + error.message); return }
    setDraft(''); load()
  }
  async function saveEdit() {
    const body = editing.body.trim(); if (!body) return
    setBusy(true); setErr('')
    const { error } = await supabase.from('hiring_notes').update({ body, updated_at: new Date().toISOString() }).eq('id', editing.id)
    setBusy(false)
    if (error) { setErr("Couldn't save the change: " + error.message); return }
    setEditing(null); load()
  }
  async function remove(id) {
    if (!window.confirm('Delete this note?')) return
    setBusy(true); setErr('')
    const { error } = await supabase.from('hiring_notes').delete().eq('id', id)
    setBusy(false)
    if (error) { setErr("Couldn't delete the note: " + error.message); return }
    load()
  }

  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-soft)', marginBottom: 6 }}>📝 Notes{rows ? ` (${rows.length})` : ''}</div>
      <textarea rows={2} value={draft} onChange={e => setDraft(e.target.value)} maxLength={5000}
        onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add() }}
        placeholder="Add a note (call, text, question they asked…). Only your team sees this." style={box} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '6px 0 8px' }}>
        <button disabled={busy || !draft.trim()} onClick={add} style={{ ...btn, background: 'var(--accent, #2563eb)', color: '#fff', border: 0, opacity: busy || !draft.trim() ? 0.5 : 1 }}>Save note</button>
      </div>
      {err && <div style={{ fontSize: 12, color: 'var(--failed, #b91c1c)', marginBottom: 6 }}>{err}</div>}
      {rows === null ? <div className="page-sub" style={{ fontSize: 12.5 }}>Loading…</div>
        : rows.length === 0 ? <div className="page-sub" style={{ fontSize: 12.5 }}>No notes yet.</div>
        : <div style={{ display: 'grid', gap: 6 }}>
          {rows.map(r => {
            const mine = r.author_id === user?.id
            const isEd = editing?.id === r.id
            return (
              <div key={r.id} style={{ border: '1px solid var(--line)', background: 'var(--canvas)', borderRadius: 8, padding: '7px 10px', fontSize: 13 }}>
                <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginBottom: 3, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span><b>{names[r.author_id] || 'A team member'}</b> · {fmt(r.created_at)}{r.updated_at ? ' · edited' : ''}</span>
                  {mine && !isEd && <span style={{ display: 'flex', gap: 8 }}>
                    <a href="#" onClick={e => { e.preventDefault(); setEditing({ id: r.id, body: r.body }) }} style={{ color: 'var(--ink-soft)' }}>Edit</a>
                    <a href="#" onClick={e => { e.preventDefault(); remove(r.id) }} style={{ color: 'var(--ink-soft)' }}>Delete</a>
                  </span>}
                </div>
                {isEd ? <>
                  <textarea rows={3} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })} maxLength={5000} style={box} />
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 6 }}>
                    <button style={btn} onClick={() => setEditing(null)}>Cancel</button>
                    <button style={btn} disabled={busy || !editing.body.trim()} onClick={saveEdit}>Save</button>
                  </div>
                </> : <div style={{ whiteSpace: 'pre-wrap', color: 'var(--ink)' }}>{r.body}</div>}
              </div>
            )
          })}
        </div>}
    </div>
  )
}
