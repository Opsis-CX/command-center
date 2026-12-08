import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// TASK AREAS (Admin settings › Configuration › Task areas), Brittney 12/8.
// The kind of work a task is (Quality, Reporting, …). Every new task picks one, for client and Internal work alike.
// Hiding an area keeps it on old tasks but stops new tasks using it. Boxes: taskareas.setup / taskareas.setup_edit.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 10 }
const inp = { height: 38, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }
const COLORS = ['#475569', '#2563EB', '#0E7490', '#7C3AED', '#BE185D', '#B45309', '#DB2777', '#C2410C', '#15803D', '#334155']

export default function TaskAreas() {
  const { isAdmin } = useAuth()
  const canEdit = usingNewPermissions() ? hasPerm('taskareas.setup_edit') : !!isAdmin
  const [areas, setAreas] = useState(null)
  const [counts, setCounts] = useState({})
  const [edit, setEdit] = useState(null)       // { id, name, color }
  const [newName, setNewName] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('task_areas').select('*').order('sort').order('name')
    if (error) return setMsg({ err: true, text: error.message })
    setAreas(data || [])
    const { data: t } = await supabase.from('tasks').select('area_id').is('deleted_at', null).neq('status', 'done').not('area_id', 'is', null)
    const c = {}; (t || []).forEach(x => { c[x.area_id] = (c[x.area_id] || 0) + 1 }); setCounts(c)
  }, [])
  useEffect(() => { load() }, [load])

  const save = async (id, name, color, hidden, ok) => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('task_area_save', { p_id: id, p_name: name, p_color: color, p_hidden: !!hidden })
    setBusy(false)
    if (error) return setMsg({ err: true, text: error.message })
    setMsg({ text: ok }); setEdit(null); load()
  }

  if (!areas) return <p className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</p>
  const shown = areas.filter(a => !a.hidden_at), hidden = areas.filter(a => a.hidden_at)

  const row = (a) => (
    <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12, borderTop: '1px solid var(--line)', padding: '9px 2px', flexWrap: 'wrap' }}>
      <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: 4, background: a.color }} />
      {edit?.id === a.id ? (
        <>
          <input style={{ ...inp, width: 220 }} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} aria-label="Area name" autoFocus />
          <span style={{ display: 'flex', gap: 4 }}>{COLORS.map(c => (
            <button key={c} type="button" aria-label={'Color ' + c} onClick={() => setEdit({ ...edit, color: c })}
              style={{ width: 22, height: 22, borderRadius: 6, background: c, border: edit.color === c ? '2px solid var(--ink)' : '2px solid transparent', cursor: 'pointer' }} />
          ))}</span>
          <button className="btn btn-primary" disabled={busy} onClick={() => save(a.id, edit.name, edit.color, false, 'Saved.')}>Save</button>
          <button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
        </>
      ) : (
        <>
          <b style={{ fontSize: 14, flex: 1, minWidth: 140, opacity: a.hidden_at ? 0.6 : 1 }}>{a.name}</b>
          <span className="page-sub" style={{ margin: 0, fontSize: 12.5, minWidth: 110 }}>{counts[a.id] || 0} open task{counts[a.id] === 1 ? '' : 's'}</span>
          {canEdit && <span style={{ display: 'flex', gap: 6 }}>
            {!a.hidden_at && <button className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => setEdit({ id: a.id, name: a.name, color: a.color })}>Rename</button>}
            <button className="btn btn-ghost" style={{ fontSize: 12.5 }} disabled={busy} onClick={() => save(a.id, a.name, a.color, !a.hidden_at, a.hidden_at ? `“${a.name}” is back.` : `“${a.name}” is hidden. Old tasks keep it.`)}>{a.hidden_at ? 'Bring back' : 'Hide'}</button>
          </span>}
        </>
      )}
    </div>
  )

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 900 }}>
      <div>
        <div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div>
        <h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Task areas</h1>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        The kind of work a task is. Every new task picks a client (or Internal), that client's project when it has projects, and one of these areas, so hours can be seen by client and by area. Hiding an area stops new tasks using it; old tasks keep it.
      </div>
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.err ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Add, rename, recolor and hide task areas” box.</div>}
      <div style={box}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Areas</h2>
        {shown.length === 0 && <div className="page-sub">No areas yet.</div>}
        {shown.map(row)}
        {canEdit && (
          <div style={{ display: 'flex', gap: 8, paddingTop: 8, flexWrap: 'wrap' }}>
            <input style={{ ...inp, width: 260 }} value={newName} onChange={e => setNewName(e.target.value)} placeholder="New area, e.g. Training" aria-label="New area name"
              onKeyDown={e => { if (e.key === 'Enter' && newName.trim()) { save(null, newName, COLORS[areas.length % COLORS.length], false, `Added “${newName.trim()}”.`); setNewName('') } }} />
            <button className="btn btn-primary" disabled={!newName.trim() || busy} onClick={() => { save(null, newName, COLORS[areas.length % COLORS.length], false, `Added “${newName.trim()}”.`); setNewName('') }}>+ Add area</button>
          </div>
        )}
      </div>
      {hidden.length > 0 && <div style={box}><h2 style={{ margin: 0, fontSize: 17 }}>Hidden</h2>{hidden.map(row)}</div>}
    </div>
  )
}
