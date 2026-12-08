import React, { useState, useEffect, useRef } from 'react'
import { useTaskRights, taskError } from '../lib/taskRights'
import { usingNewPermissions, hasPerm } from '../lib/permissions'
import { supabase } from '../lib/supabase'
import { useProjectsData } from './projectsData'
import { Avatar } from './projectBits'
import { statusLabel, STATUSES, PRIORITIES } from './projectHelpers'
import { notifyTaskAssigned, notifyTaskAdded } from '../lib/notify'
import RichTextEditor from './RichTextEditor'
import { SubtaskDrafts } from './Subtasks'
import { taskClientChoices } from '../lib/clientChoices'

// ============================================================
// TASK MODAL — create a new task or edit an existing one.
// Fields: name, project, client, status, priority, due, assignees, notes.
// Attachments / Drive link come with the attachments stage.
// Props:
//   taskId        - id to edit, or null to create
//   defaultStatus - preselect a status (from Kanban column)
//   defaultProject- preselect a project (from grouped "+ Add task")
//   onClose(saved)- called after close; saved=true triggers refresh
// ============================================================

export default function TaskModal({ taskId, defaultStatus, defaultProject, defaultName, defaultNotes, onClose }) {
  const {
    tasks, projects, clients, profiles, taskAssignees, projectMembers, userId, me,
    logActivity, refresh, areas = [],
  } = useProjectsData()

  const existing = taskId ? tasks.find(t => t.id === taskId) : null

  const [name, setName] = useState('')
  const [projectId, setProjectId] = useState('')
  const [clientId, setClientId] = useState('')
  // 12/8 (Brittney): Client → Client project (that client's projects, from the Clients page) → Task area (the kind of work).
  // "Board" (optional) = the old internal projects with no client, kept as boards.
  const [clientProjectId, setClientProjectId] = useState('')
  const [areaId, setAreaId] = useState('')
  // The picked client's projects, read fresh from the database (projects added on the Clients page show right away)
  const [cpList, setCpList] = useState([])
  // 12/8: for the Internal client the "project" is one of the internal boards (tasks.project_id); for a client it's
  // one of that client's projects (tasks.client_project_id)
  const isInt = !!(clients || []).find(c => c.id === clientId)?.is_internal
  useEffect(() => {
    if (!clientId) { setCpList([]); return }
    let off = false
    const q = supabase.from('projects').select('id, name, client_id, is_personal').is('deleted_at', null).order('name')
    ;(isInt ? q.is('client_id', null) : q.eq('client_id', clientId)).then(({ data }) => { if (!off) setCpList(data || []) })
    return () => { off = true }
  }, [clientId, isInt])
  // 12/8: brands (from the Clients page) — one or more, or All brands
  const [brandList, setBrandList] = useState([])
  const [brandIds, setBrandIds] = useState([])
  const [allBrands, setAllBrands] = useState(false)
  const [brandOpen, setBrandOpen] = useState(false)
  // Internal has no brands of its own: it picks from every client's brands, grouped by client
  useEffect(() => {
    if (!clientId) { setBrandList([]); return }
    let off = false
    const q = supabase.from('client_brands').select('id, name, archived_at, client_id').order('sort').order('name')
    ;(isInt ? q : q.eq('client_id', clientId)).then(({ data }) => { if (!off) setBrandList(data || []) })
    return () => { off = true }
  }, [clientId, isInt])
  const [status, setStatus] = useState('todo')
  const [priority, setPriority] = useState('medium')
  const [due, setDue] = useState('')
  const notesRef = useRef(null)
  const [assignees, setAssignees] = useState([])
  const [busy, setBusy] = useState(false)
  const [nameError, setNameError] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  // What this person may change (database-enforced; read-only fields mirror it). 2026-10-30
  const rights = useTaskRights(taskId)
  const lockStructure = !!taskId && !rights.edit_all      // name, project, client, priority, assignees
  const lockProgress = !!taskId && !rights.edit_progress  // status, due date, notes
  const lockAssign = !!taskId && !rights.assign            // 12/4: assigning people is its own box
  // Subtasks typed into a NEW task's form (created together with the task on save)
  const [subDrafts, setSubDrafts] = useState([])
  const [subText, setSubText] = useState('')

  // Recurring options (offered only when creating a new task)
  const [recurring, setRecurring] = useState(false)
  const [frequency, setFrequency] = useState('weekly')
  const [weeklyDay, setWeeklyDay] = useState(1)
  const [customDays, setCustomDays] = useState([])
  const [monthlyDay, setMonthlyDay] = useState(1)
  const [yearlyMonth, setYearlyMonth] = useState(1)
  const [yearlyDay, setYearlyDay] = useState(1)
  const [dueOffset, setDueOffset] = useState(0)
  const toggleCustomDay = (d) => setCustomDays(prev => prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d])

  useEffect(() => {
    if (existing) {
      setName(existing.name || '')
      setProjectId(existing.project_id || '')
      setClientId(existing.client_id || '')
      setClientProjectId(existing.client_project_id || '')
      setAreaId(existing.area_id || '')
      setBrandIds(existing.brand_ids || [])
      setAllBrands(!!existing.all_brands)
      setStatus(existing.status || 'todo')
      setPriority(existing.priority || 'medium')
      setDue(existing.due_date || '')
      // Notes are rich HTML now — load them straight into the editor instead of
      // flattening them to plain text (which used to destroy bullets on save).
      notesRef.current?.setHtml(existing.notes || '')
      setAssignees(taskAssignees.filter(a => a.task_id === taskId).map(a => a.profile_id))
    } else {
      setStatus(defaultStatus || 'todo')
      setProjectId(defaultProject || '')
      // Prefill from a source (e.g. a chat message turned into a task).
      if (defaultName) setName(defaultName)
      notesRef.current?.setHtml(defaultNotes || '')
    }
  }, [taskId]) // eslint-disable-line

  function toggleAssignee(pid) {
    setFieldErrors(f => ({ ...f, assignees: false }))
    setAssignees(prev => prev.includes(pid) ? prev.filter(x => x !== pid) : [...prev, pid])
  }

  async function save() {
    // Every task needs a name, a client, an owner and a due date — an approximate
    // due date is fine, but "someday, somebody, for someone" is not a task. The
    // client is also what routes the completion announcement to the right
    // channel, so a task without one goes nowhere when it's finished.
    const cps = cpList
    const missing = {
      name: !name.trim(),
      client: !clientId,
      // required on new tasks; older tasks can be saved without them (fill them in when you can)
      cproject: !taskId && !!clientId && cps.length > 0 && !(isInt ? projectId : clientProjectId),
      area: !taskId && !areaId,
      assignees: !assignees.length,
      due: !recurring && !due,
    }
    setNameError(missing.name)
    setFieldErrors(missing)
    if (missing.name || missing.client || missing.cproject || missing.area || missing.assignees || missing.due) {
      const labels = [
        missing.name && 'a task name',
        missing.client && 'a client',
        missing.cproject && 'a client project',
        missing.area && 'a task area',
        missing.assignees && 'someone to assign it to',
        missing.due && 'a due date (an approximate one is fine)',
      ].filter(Boolean)
      setFormError(`Please add ${labels.join(', ')}.`)
      return
    }
    setFormError('')
    if (recurring && frequency === 'custom_days' && !customDays.length) { window.alert('Pick at least one day for the recurring task.'); return }

    // Read the notes once — an "empty" contenteditable still reports <br>.
    const rawNotes = notesRef.current?.getHtml() || ''
    const notesHtml = rawNotes.replace(/<br\s*\/?>/gi, '').replace(/&nbsp;/g, ' ').replace(/<[^>]*>/g, '').trim()
      ? rawNotes
      : null

    // Build a recurring_tasks definition from the current fields.
    const recurringPayload = () => ({
      id: crypto.randomUUID(),
      name: name.trim(),
      project_id: projectId || null,
      client_id: clientId || null,
      client_project_id: isInt ? null : (clientProjectId || null),
      area_id: areaId || null,
      brand_ids: allBrands ? [] : brandIds,
      all_brands: allBrands,
      priority,
      due_offset_days: parseInt(dueOffset, 10) || 0,
      frequency,
      weekly_day: (frequency === 'weekly' || frequency === 'biweekly') ? parseInt(weeklyDay, 10) : null,
      week_interval: frequency === 'biweekly' ? 2 : null,
      interval_start_date: frequency === 'biweekly' ? new Date().toISOString().slice(0, 10) : null,
      custom_days: frequency === 'custom_days' ? [...customDays].sort() : null,
      monthly_day: frequency === 'monthly' ? parseInt(monthlyDay, 10) : null,
      yearly_month: frequency === 'yearly' ? parseInt(yearlyMonth, 10) : null,
      yearly_day: frequency === 'yearly' ? parseInt(yearlyDay, 10) : null,
      notes: notesHtml,
      assignee_ids: assignees,
      is_active: true,
      created_by: userId,
    })

    // NEW task + recurring: create only the recurring definition (no one-off task);
    // the scheduled generator then creates the actual task instances.
    if (!taskId && recurring) {
      setBusy(true)
      const { error } = await supabase.from('recurring_tasks').insert(recurringPayload())
      if (error) { window.alert('Could not create recurring task: ' + error.message); setBusy(false); return }
      setBusy(false); await refresh(); onClose(true); return
    }

    setBusy(true)
    const taskData = {
      name: name.trim(),
      status, priority,
      project_id: projectId || null,
      client_id: clientId || null,
      client_project_id: isInt ? null : (clientProjectId || null),
      area_id: areaId || null,
      brand_ids: allBrands ? [] : brandIds,
      all_brands: allBrands,
      due_date: due || null,
      notes: notesHtml,
      created_by: userId,
    }

    let id = taskId
    const prevStatus = existing?.status
    const prevAssignees = taskId ? taskAssignees.filter(a => a.task_id === taskId).map(a => a.profile_id) : []

    if (taskId) {
      // Only send what actually changed — and never "created by" (saving used to quietly
      // make whoever saved the task its creator).
      const changed = {}
      for (const k of ['name', 'status', 'priority', 'project_id', 'client_id', 'client_project_id', 'area_id', 'due_date', 'notes']) {
        if ((taskData[k] ?? null) !== (existing?.[k] ?? null)) changed[k] = taskData[k]
      }
      if (JSON.stringify([...(taskData.brand_ids || [])].sort()) !== JSON.stringify([...(existing?.brand_ids || [])].sort())) changed.brand_ids = taskData.brand_ids
      if (!!taskData.all_brands !== !!existing?.all_brands) changed.all_brands = taskData.all_brands
      if (Object.keys(changed).length) {
        const { error } = await supabase.from('tasks').update(changed).eq('id', taskId)
        if (error) { setFormError(taskError(error)); setBusy(false); return }
      }
    } else {
      id = crypto.randomUUID()
      const { error } = await supabase.from('tasks').insert({ id, ...taskData })
      if (error) { setFormError(taskError(error)); setBusy(false); return }
    }

    // sync assignees — only the people who changed (and only if allowed to change them)
    if (!lockAssign) {
      const removed = prevAssignees.filter(pid => !assignees.includes(pid))
      const added = assignees.filter(pid => !prevAssignees.includes(pid))
      if (removed.length) {
        const { error } = await supabase.from('task_assignees').delete().eq('task_id', id).in('profile_id', removed)
        if (error) { setFormError(taskError(error)); setBusy(false); return }
      }
      if (added.length) {
        const { error } = await supabase.from('task_assignees').insert(added.map(pid => ({ task_id: id, profile_id: pid })))
        if (error) { setFormError(taskError(error)); setBusy(false); return }
      }
    }

    // NEW task: create the subtasks typed into the form. A subtask still sitting in the box (typed but
    // not yet added with Enter) is included too, so nothing typed is lost. If these fail, the task itself
    // is already saved, so say so instead of failing the whole save.
    if (!taskId) {
      const names = [...subDrafts, ...(subText.trim() ? [subText.trim()] : [])]
      if (names.length) {
        const { error: subErr } = await supabase.from('task_subtasks')
          .insert(names.map((n, i) => ({ task_id: id, name: n, sort_order: i, created_by: userId })))
        if (subErr) window.alert('Task saved, but the subtasks could not be added: ' + subErr.message)
      }
    }

    // activity logging
    const proj = projects.find(p => p.id === (projectId || null))
    const newlyAssigned = assignees.filter(pid => !prevAssignees.includes(pid))
    if (newlyAssigned.length) {
      const names = newlyAssigned.map(pid => profiles.find(p => p.id === pid)?.full_name).filter(Boolean).join(', ')
      logActivity(taskId ? 'assigned' : 'created_and_assigned', id, taskData.name, taskData.project_id, proj?.name, names ? `Assigned to ${names}` : null)
      notifyTaskAssigned({ recipientIds: newlyAssigned, actorId: userId, actorName: me?.full_name, taskName: taskData.name, projectName: proj?.name, taskId: id })
    }
    // Alert the project's members whenever a NEW task is added to the list
    // (skip the creator and anyone already pinged as an assignee).
    if (!taskId && projectId) {
      const recipients = (projectMembers || [])
        .filter(m => m.project_id === projectId)
        .map(m => m.profile_id)
        .filter(pid => pid !== userId && !newlyAssigned.includes(pid))
      if (recipients.length) {
        notifyTaskAdded({ recipientIds: recipients, actorId: userId, actorName: me?.full_name, taskName: taskData.name, projectName: proj?.name, taskId: id })
      }
    }
    if (!taskId && !newlyAssigned.length) {
      logActivity('created', id, taskData.name, taskData.project_id, proj?.name)
    } else if (taskId && prevStatus !== status) {
      if (status === 'done') {
        logActivity('completed', id, taskData.name, taskData.project_id, proj?.name)
        // Completion alerts are raised by the trg_task_done_alerts DB trigger
        // (creator + watchers + the client's channel). See TaskDetail.jsx.
      } else {
        logActivity('status_changed', id, taskData.name, taskData.project_id, proj?.name, `Moved to ${statusLabel(status)}`)
      }
    }

    // EXISTING task turned recurring: also create a recurring schedule going forward.
    if (taskId && recurring) {
      const { error } = await supabase.from('recurring_tasks').insert(recurringPayload())
      if (error) window.alert('Task saved, but the recurring schedule could not be created: ' + error.message)
    }

    setBusy(false)
    await refresh()
    onClose(true)
  }

  async function del() {
    if (!taskId || !window.confirm('Delete this task?')) return
    const proj = projects.find(p => p.id === existing?.project_id)
    const { error } = await supabase.from('tasks').update({ deleted_at: new Date().toISOString(), deleted_by: userId }).eq('id', taskId)
    if (error) { setFormError(taskError(error)); return }
    logActivity('deleted', taskId, existing?.name, existing?.project_id, proj?.name)
    await refresh()
    onClose(true)
  }

  // Assignee options: exclude agents (they have no project-management access) and
  // deactivated users. Anyone already assigned stays listed so they can be removed.
  const assignable = profiles.filter(p =>
    assignees.includes(p.id) || (p.role !== 'agent' && p.is_active !== false)
  )

  return (
    <>
      <div onClick={() => onClose(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000 }} />
      <div style={{ position: 'fixed', inset: 0, zIndex: 1001, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, pointerEvents: 'none' }}>
        <div style={{ background: 'var(--surface)', borderRadius: 12, width: '100%', maxWidth: 580, maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,.2)', pointerEvents: 'auto' }}>
          <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{taskId ? 'Edit task' : 'New task'}</div>
            <button onClick={() => onClose(false)} style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 18, color: 'var(--ink-soft)' }}>✕</button>
          </div>

          <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            {lockStructure && !lockProgress && (
              <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 12px', fontSize: 12.5, color: 'var(--ink-soft)', marginBottom: 10 }}>
                You can update this task's progress — status, due date, notes and links. Other details can only be changed by its creator or someone with edit access.
              </div>
            )}
            <Grp label="Task name *">
              <input value={name} disabled={lockStructure} onChange={e => { setName(e.target.value); setNameError(false) }} placeholder="What needs to get done?" autoFocus
                style={{ ...inp, borderColor: nameError ? 'var(--failed)' : 'var(--line)' }} />
            </Grp>

            <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 12, background: 'var(--canvas)' }}>
              <Grp label="Client *">
                <select value={clientId} disabled={lockStructure} onChange={e => { setClientId(e.target.value); setClientProjectId(''); setBrandIds([]); setAllBrands(false); setFieldErrors(f => ({ ...f, client: false, cproject: false })) }}
                  style={{ ...inp, borderColor: fieldErrors.client ? 'var(--failed)' : 'var(--line)' }}>
                  <option value="">— Select a client —</option>
                  {taskClientChoices(clients, clientId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Grp>
              {(() => {
                // 12/8: always shown. Its choices are the picked client's projects (Clients page); required only when the client has some.
                const cps = cpList
                const val = isInt ? projectId : clientProjectId
                const none = !clientId ? '— Pick a client first —' : cps.length ? '— Select a project —' : '— This client has no projects yet —'
                const pick = (v) => { if (isInt) setProjectId(v); else setClientProjectId(v); setFieldErrors(f => ({ ...f, cproject: false })) }
                return (
                  <Grp label={(isInt ? 'Project' : 'Client project') + (cps.length ? ' *' : '')}>
                    <select value={val} disabled={lockStructure || !cps.length} onChange={e => pick(e.target.value)}
                      style={{ ...inp, borderColor: fieldErrors.cproject ? 'var(--failed)' : 'var(--line)', opacity: cps.length ? 1 : 0.7 }}>
                      <option value="">{none}</option>
                      {isInt ? <>
                        <optgroup label="Internal boards">{cps.filter(p => !p.is_personal).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
                        {cps.some(p => p.is_personal) && <optgroup label="Personal boards">{cps.filter(p => p.is_personal).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
                      </> : cps.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      {val && !cps.some(p => p.id === val) && <option value={val}>{projects.find(p => p.id === val)?.name || 'Project'}</option>}
                    </select>
                  </Grp>
                )
              })()}
              {brandList.some(b => !b.archived_at) && (() => {
                const cName = id => (clients || []).find(c => c.id === id)?.name
                const live = brandList.filter(b => (!b.archived_at || brandIds.includes(b.id)) && (!isInt || cName(b.client_id)))
                const groups = isInt
                  ? [...new Set(live.map(b => b.client_id))].map(id => ({ id, name: cName(id), items: live.filter(b => b.client_id === id) })).sort((a, b) => a.name.localeCompare(b.name))
                  : [{ id: '', name: '', items: live }]
                const flipGroup = (items) => { const ids = items.map(b => b.id); const on = ids.every(id => brandIds.includes(id)); setAllBrands(false); setBrandIds(v => on ? v.filter(x => !ids.includes(x)) : [...new Set([...v, ...ids])]) }
                const names = allBrands ? 'All brands' : live.filter(b => brandIds.includes(b.id)).map(b => b.name).join(', ')
                const flip = (id) => { setAllBrands(false); setBrandIds(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]) }
                return (
                  <Grp label="Brands">
                    <div style={{ position: 'relative' }}>
                      <button type="button" disabled={lockStructure} onClick={() => setBrandOpen(o => !o)} aria-expanded={brandOpen}
                        style={{ ...inp, width: '100%', textAlign: 'left', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: names ? 'var(--ink)' : 'var(--ink-soft)' }}>{names || '— No brand (optional) —'}</span><span aria-hidden="true">▾</span>
                      </button>
                      {brandOpen && (
                        <div style={{ position: 'absolute', zIndex: 5, top: '100%', left: 0, right: 0, marginTop: 4, maxHeight: 260, overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.14)', padding: 6 }}>
                          <label style={{ display: 'flex', gap: 9, alignItems: 'center', padding: '7px 9px', fontSize: 13.5, fontWeight: 700, cursor: 'pointer', borderBottom: '1px solid var(--line)' }}>
                            <input type="checkbox" checked={allBrands} onChange={e => { setAllBrands(e.target.checked); if (e.target.checked) setBrandIds([]) }} style={{ width: 16, height: 16 }} />All brands
                          </label>
                          {groups.map(g => (
                            <div key={g.id || 'one'}>
                              {g.name && (
                                <label style={{ display: 'flex', gap: 9, alignItems: 'center', padding: '8px 9px 4px', fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', cursor: 'pointer' }}>
                                  <input type="checkbox" checked={allBrands || g.items.every(b => brandIds.includes(b.id))} onChange={() => flipGroup(g.items)} style={{ width: 14, height: 14 }} />{g.name} — all
                                </label>
                              )}
                              {g.items.map(b => (
                                <label key={b.id} style={{ display: 'flex', gap: 9, alignItems: 'center', padding: g.name ? '6px 9px 6px 26px' : '7px 9px', fontSize: 13.5, cursor: 'pointer' }}>
                                  <input type="checkbox" checked={allBrands || brandIds.includes(b.id)} onChange={() => flip(b.id)} style={{ width: 16, height: 16 }} />{b.name}
                                </label>
                              ))}
                            </div>
                          ))}
                          <button type="button" className="btn btn-ghost" style={{ width: '100%', marginTop: 4, fontSize: 12.5 }} onClick={() => setBrandOpen(false)}>Done</button>
                        </div>
                      )}
                    </div>
                  </Grp>
                )
              })()}
              <Grp label="Task area *">
                <select value={areaId} disabled={lockStructure} onChange={e => { setAreaId(e.target.value); setFieldErrors(f => ({ ...f, area: false })) }}
                  style={{ ...inp, borderColor: fieldErrors.area ? 'var(--failed)' : 'var(--line)' }}>
                  <option value="">— What kind of work? —</option>
                  {areas.filter(a => !a.hidden_at || a.id === areaId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Grp>
            </div>

            {!isInt && <Grp label="Board (optional)">
              <select value={projectId} disabled={lockStructure} onChange={e => setProjectId(e.target.value)} style={inp}>
                <option value="">— No board —</option>
                {projects.filter(p => !p.client_id || p.id === projectId).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Grp>}

            <Row>
              <Grp label="Status">
                <select value={status} disabled={lockProgress} onChange={e => setStatus(e.target.value)} style={inp}>
                  {STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </Grp>
              <Grp label="Priority">
                <select value={priority} disabled={lockStructure} onChange={e => setPriority(e.target.value)} style={inp}>
                  {PRIORITIES.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
                </select>
              </Grp>
            </Row>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', fontWeight: 500 }}>
              <input type="checkbox" checked={recurring} disabled={lockStructure || (usingNewPermissions() && !hasPerm('tasks.recurring'))} onChange={e => setRecurring(e.target.checked)} style={{ width: 16, height: 16 }} />
              🔁 {taskId ? 'Set this up to repeat' : 'Make this a recurring task'}
            </label>
            {taskId && recurring && (
              <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginTop: -8 }}>Creates a recurring schedule going forward; this task stays as-is.</div>
            )}

            {recurring ? (
              <>
                <Row>
                  <Grp label="Repeats">
                    <select value={frequency} onChange={e => setFrequency(e.target.value)} style={inp}>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly (one day)</option>
                      <option value="biweekly">Bi-weekly (every 2 weeks)</option>
                      <option value="custom_days">Custom (specific days)</option>
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </Grp>
                  <Grp label="Due (days after it's created)">
                    <input type="number" min="0" value={dueOffset} onChange={e => setDueOffset(e.target.value)} style={inp} />
                  </Grp>
                </Row>

                {(frequency === 'weekly' || frequency === 'biweekly') && (
                  <Grp label="Day of the week">
                    <select value={weeklyDay} onChange={e => setWeeklyDay(e.target.value)} style={inp}>
                      {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d, i) => <option key={i} value={i}>{d}</option>)}
                    </select>
                  </Grp>
                )}
                {frequency === 'custom_days' && (
                  <Grp label="Repeats on">
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {['S','M','T','W','T','F','S'].map((lbl, i) => (
                        <button key={i} type="button" onClick={() => toggleCustomDay(i)}
                          style={{ width: 40, height: 36, borderRadius: 8, border: '1px solid ' + (customDays.includes(i) ? 'var(--accent)' : 'var(--line)'), background: customDays.includes(i) ? 'var(--accent)' : 'var(--surface)', color: customDays.includes(i) ? '#fff' : 'var(--ink-soft)', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginTop: 4 }}>Click to toggle each day (e.g. Mon–Fri for every weekday).</div>
                  </Grp>
                )}
                {frequency === 'monthly' && (
                  <Grp label="Day of the month">
                    <input type="number" min="1" max="31" value={monthlyDay} onChange={e => setMonthlyDay(e.target.value)} style={inp} />
                    <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>If a month is shorter, it runs on that month's last day.</div>
                  </Grp>
                )}
                {frequency === 'yearly' && (
                  <Row>
                    <Grp label="Month">
                      <select value={yearlyMonth} onChange={e => setYearlyMonth(e.target.value)} style={inp}>
                        {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
                      </select>
                    </Grp>
                    <Grp label="Day">
                      <input type="number" min="1" max="31" value={yearlyDay} onChange={e => setYearlyDay(e.target.value)} style={inp} />
                    </Grp>
                  </Row>
                )}
              </>
            ) : (
              <Grp label="Due date *">
                <input type="date" value={due} disabled={lockProgress} onChange={e => { setDue(e.target.value); setFieldErrors(f => ({ ...f, due: false })) }}
                  style={{ ...inp, borderColor: fieldErrors.due ? 'var(--failed)' : 'var(--line)' }} />
                <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginTop: 4 }}>An approximate date is fine — it can always move.</div>
              </Grp>
            )}

            <Grp label="Assign to *">
              <div style={{ border: `1px solid ${fieldErrors.assignees ? 'var(--failed)' : 'var(--line)'}`, borderRadius: 8, padding: 6, maxHeight: 200, overflowY: 'auto' }}>
                {assignable.length === 0 ? <div style={{ fontSize: 12, color: 'var(--ink-soft)', padding: 8 }}>No team members yet.</div> :
                  assignable.map(p => {
                    const sel = assignees.includes(p.id)
                    return (
                      <div key={p.id} onClick={() => { if (!lockAssign) toggleAssignee(p.id) }}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 8px', borderRadius: 6, cursor: 'pointer', background: sel ? 'var(--accent-bg)' : 'transparent' }}>
                        <span style={{ width: 18, height: 18, borderRadius: 4, border: '1.5px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'center', background: sel ? 'var(--accent)' : 'transparent', color: '#fff', fontSize: 11 }}>{sel ? '✓' : ''}</span>
                        <Avatar profile={p} size={26} />
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 13, fontWeight: 500 }}>{p.full_name}</div>
                          {p.role && <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{p.role}</div>}
                        </div>
                      </div>
                    )
                  })}
              </div>
            </Grp>

            <Grp label="Notes">
              <RichTextEditor ref={notesRef} profiles={profiles} minHeight={90}
                placeholder="Add notes, context, links… use @ to mention someone" />
            </Grp>

            {!taskId && (
              <Grp label="Subtasks (optional)">
                {recurring
                  ? <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Subtasks can't be added to a recurring task yet.</div>
                  : <SubtaskDrafts items={subDrafts} setItems={setSubDrafts} text={subText} setText={setSubText} />}
              </Grp>
            )}
          </div>

          <div style={{ padding: '14px 24px', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'flex-end', gap: 8, alignItems: 'center' }}>
            {taskId && rights.delete && <button onClick={del} className="btn btn-ghost" style={{ marginRight: 'auto', color: 'var(--failed)' }}>Delete task</button>}
            {formError && <div style={{ marginRight: 'auto', color: 'var(--failed)', fontSize: 12.5, fontWeight: 600 }}>{formError}</div>}
            <button onClick={() => onClose(false)} className="btn btn-ghost">Cancel</button>
            <button onClick={save} disabled={busy} className="btn btn-primary">{busy ? 'Saving…' : 'Save task'}</button>
          </div>
        </div>
      </div>
    </>
  )
}

const inp = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', width: '100%', background: 'var(--surface)', color: 'var(--ink)' }

function Grp({ label, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)' }}>{label}</label>
      {children}
    </div>
  )
}

function Row({ children }) {
  return <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>{children}</div>
}
