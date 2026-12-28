import { taskClientLabel } from '../lib/clientChoices'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { canAny } from '../lib/permissions'
import useDismiss from '../lib/useDismiss'
import { TimerIcon, CaretIcon, PlayIcon, PencilIcon } from './HeaderIcons'

// ============================================================
// TASK TIMER (top "work" bar, 2026-11-02)
// Idle: a compact "Start task ▾" button. Open it to describe the task (or pick an existing one), choose a project and
// client, and press Start. Running: a compact pill with the task name, the running timer, Stop, and a ▾ that opens the
// task's details. Separate from shift check-in/out (HeaderShiftControls); neither depends on the other.
// Who gets it: the same people as before: everyone except plain agents and external clients.
// ============================================================

function Elapsed({ startedAt }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000))
  const pad = n => String(n).padStart(2, '0')
  return <span className="wb-elapsed" aria-label="Time on this task">{`${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`}</span>
}

// Weekly task hours cap (Brittney 12/8): this week's hours vs the person's cap, warnings at the warn line (80%) and
// 100%, and an "Ask for overtime" form. The database enforces it: at the cap a new timer won't start until an owner
// approves overtime, and time a timer runs past the cap becomes an overtime request automatically.
function CapMeter({ cap, running, onAsk }) {
  const [, tick] = useState(0)
  useEffect(() => { if (!running) return; const t = setInterval(() => tick(x => x + 1), 30000); return () => clearInterval(t) }, [running])
  if (!cap || cap.allowance == null) return null
  // the server's number already includes a running timer up to when it was read; add only the minutes since
  const live = running && !running.ended_at ? Math.max(0, (Date.now() - Math.max(cap._loadedAt || 0, new Date(running.started_at).getTime())) / 60000) : 0
  const used = (cap.used_min || 0) + live, allow = cap.allowance * 60
  const pct = allow ? Math.round(used / allow * 100) : 0
  const over = pct >= 100, warn = pct >= (cap.warn_pct || 80)
  const color = over ? '#B42318' : warn ? '#B54708' : 'var(--ink-soft)'
  return (
    <div className="hd-hint" role={warn ? 'alert' : undefined} style={{ color, display: 'grid', gap: 4 }}>
      <span>Task hours this week: <b>{(used / 60).toFixed(1)}</b> of {cap.allowance} h{cap.overtime > 0 ? ` (incl. ${cap.overtime} h approved overtime)` : ''}{cap.pending > 0 ? ` · ${cap.pending} h waiting for approval` : ''}</span>
      {over ? <span>You’ve reached your weekly cap. Time past it needs an owner’s approval. <button type="button" className="hd-link" onClick={onAsk}>Ask for overtime</button></span>
        : warn && <span>Heads up: you’re at {pct}% of your weekly task hours cap.</span>}
    </div>
  )
}

// a small heads-up on the running timer itself once they reach the warn line, so they see it without opening anything
function CapBadge({ cap, running, onClick }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 30000); return () => clearInterval(t) }, [])
  if (!cap || cap.allowance == null || !running) return null
  const used = (cap.used_min || 0) + Math.max(0, (Date.now() - Math.max(cap._loadedAt || 0, new Date(running.started_at).getTime())) / 60000)
  const pct = Math.round(used / (cap.allowance * 60) * 100)
  if (pct < (cap.warn_pct || 80)) return null
  const over = pct >= 100
  return <button type="button" onClick={onClick} title={over ? 'You’re past your weekly task hours cap. Time past it needs an owner’s approval.' : `You’re at ${pct}% of your weekly task hours cap.`}
    style={{ border: 0, borderRadius: 999, padding: '2px 8px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', background: over ? '#FDE7E5' : '#FEF0C7', color: over ? '#B42318' : '#93370D' }}>
    {over ? 'Over cap' : `${pct}% of cap`}</button>
}

function OvertimeForm({ onDone }) {
  const [h, setH] = useState('1'), [why, setWhy] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const send = async () => {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('task_overtime_request', { p_hours: Number(h), p_reason: why })
    setBusy(false)
    if (error) return setErr(error.message)
    onDone(true)
  }
  return (
    <div style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10, marginTop: 6 }}>
      <div className="hd-pop-title" style={{ fontSize: 14 }}>Ask for task overtime</div>
      <div className="hd-row2">
        <div className="hd-field"><label htmlFor="ot-h">Extra hours this week</label>
          <select id="ot-h" value={h} onChange={e => setH(e.target.value)}>{['0.5', '1', '2', '3', '4', '6', '8', '10'].map(x => <option key={x} value={x}>{x} h</option>)}</select></div>
      </div>
      <div className="hd-field"><label htmlFor="ot-why">Why?</label><input id="ot-why" value={why} onChange={e => setWhy(e.target.value)} maxLength={300} placeholder="e.g. Month-end close for DSCPA" /></div>
      {err && <div className="hd-hint" style={{ color: '#B42318' }}>{err}</div>}
      <div className="hd-actions">
        <button type="button" className="btn btn-ghost" onClick={() => onDone(false)}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !why.trim()} onClick={send}>Send to owners</button>
      </div>
    </div>
  )
}

export default function HeaderTaskTimer() {
  const { isAdmin, appRole, isClientPortal, user } = useAuth()
  const navigate = useNavigate()
  const userId = user?.id || null
  // The task timer is for coordinators: everyone who isn't a plain agent (or an external client). Roles can be
  // comma-separated (e.g. "asc,marketing"), so someone counts as support if ANY role is a non-agent role. Decoupled from
  // the admin flag on purpose, so locking admin down never strips coordinators of their timer.
  const roles = String(appRole || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean)
  const isSupport = !isClientPortal && (isAdmin || roles.some(r => r && r !== 'agent'))
  const canEditTasks = canAny(appRole, 'project_management')

  const [tasks, setTasks] = useState([])
  const [assignees, setAssignees] = useState([])
  const [running, setRunning] = useState(null)       // the open time entry, if any
  const [projects, setProjects] = useState([])
  const [clients, setClients] = useState([])
  const [names, setNames] = useState({})             // names looked up for a running task's client when it is hidden from the pick-list
  const [open, setOpen] = useState(null)             // null | 'start' | 'details'
  const [pos, setPos] = useState(null)               // fixed placement on small screens
  const [form, setForm] = useState({ name: '', project: '', client: '', picked: '' })
  const [busy, setBusy] = useState(false)
  const [cap, setCap] = useState(null)               // my_task_hours()
  const [asking, setAsking] = useState(false)
  const [capMsg, setCapMsg] = useState('')
  const wrapRef = useRef(null)
  const nameRef = useRef(null)

  const loadCap = useCallback(async () => {
    if (!userId || !isSupport) return
    const { data } = await supabase.rpc('my_task_hours')
    if (!data) return
    setCap({ ...data, _loadedAt: Date.now() })
  }, [userId, isSupport])
  useEffect(() => { loadCap(); const t = setInterval(loadCap, 5 * 60 * 1000); return () => clearInterval(t) }, [loadCap])

  const load = useCallback(async () => {
    if (!userId || !isSupport) return
    // Only what this widget needs: MY OPEN tasks (for the pick-list) and my running timer. It used to read every
    // task in the company (5,000+, five pages one after another) on every page load and every start/stop.
    const [taRes, timeRes, projRes, cliRes] = await Promise.all([
      supabase.from('task_assignees')
        .select('task_id, profile_id, tasks!inner(id, name, status, project_id, client_id)')
        .eq('profile_id', userId).neq('tasks.status', 'done').is('tasks.deleted_at', null),
      // only the open entry matters here (the running timer), not a person's whole history
      supabase.from('time_entries').select('id, task_id, user_id, client_id, started_at, ended_at').eq('user_id', userId).is('ended_at', null),
      supabase.from('projects').select('id, name').order('name'),
      supabase.from('clients').select('id, name, task_label').eq('show_in_tasks', true).is('archived_at', null).order('name'),
    ])
    // a failed read keeps what we already had, so a blip never hides a running timer
    let mine = null
    if (!taRes.error) {
      mine = (taRes.data || []).map(r => r.tasks).filter(Boolean)
      setAssignees((taRes.data || []).map(r => ({ task_id: r.task_id, profile_id: r.profile_id })))
    }
    if (!timeRes.error) {
      const run = (timeRes.data || []).find(e => e.started_at && !e.ended_at) || null
      setRunning(run)
      // the running task may not be one of my open assigned tasks (done, or someone else's): fetch just that one
      if (run && run.task_id && mine && !mine.some(t => t.id === run.task_id)) {
        const { data: rt } = await supabase.from('tasks').select('id, name, status, project_id, client_id').eq('id', run.task_id).maybeSingle()
        if (rt) mine = [...mine, rt]
      }
    }
    if (mine) setTasks(mine)
    if (!projRes.error) setProjects(projRes.data || [])
    if (!cliRes.error) setClients((cliRes.data || []).map(taskClientLabel))
  }, [userId, isSupport])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const h = () => load()           // header ↻ button: re-read quietly, leave any open form and the timer alone
    window.addEventListener('cc:refresh', h)
    return () => window.removeEventListener('cc:refresh', h)
  }, [load])

  const close = useCallback(() => setOpen(null), [])
  useDismiss(wrapRef, !!open, close)
  useEffect(() => { if (open === 'start' && nameRef.current) nameRef.current.focus() }, [open])
  // on phones the panel sits under the bar, full width
  useEffect(() => {
    if (!open) { setPos(null); return }
    const place = () => {
      if (window.innerWidth > 640 || !wrapRef.current) return setPos(null)
      const r = wrapRef.current.getBoundingClientRect()
      setPos({ position: 'fixed', top: Math.round(r.bottom + 8), left: 12, right: 12, width: 'auto' })
    }
    place(); window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  const runningTask = running ? (tasks.find(t => t.id === running.task_id) || null) : null
  const clientId = runningTask?.client_id || running?.client_id || null
  const clientName = clientId ? ((clients.find(c => c.id === clientId) || {}).name || names[clientId] || '') : ''
  const projectName = runningTask?.project_id ? ((projects.find(p => p.id === runningTask.project_id) || {}).name || '') : ''
  // a client hidden from the task pick-list can still be the client of a running task: look its name up
  useEffect(() => {
    if (!clientId || clientName || names[clientId] !== undefined) return
    let alive = true
    supabase.from('clients').select('name, task_label').eq('id', clientId).maybeSingle()
      .then(({ data }) => { if (alive) setNames(n => ({ ...n, [clientId]: (data && (data.task_label || data.name)) || '' })) })
    return () => { alive = false }
  }, [clientId, clientName, names])

  if (!userId || !isSupport) return null

  const myTaskIds = new Set(assignees.map(a => a.task_id))
  const openTasks = tasks.filter(t => t.status !== 'done' && myTaskIds.has(t.id))
  const typed = form.name.trim()
  const canStart = !!(form.picked || typed)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  // Stop shows instantly; the save happens behind it. If the save fails the timer comes back and we say so.
  async function stopRunning(opts = {}) {
    if (!running) return
    const entry = running
    const endedAt = new Date()
    const mins = Math.max(1, Math.round((endedAt - new Date(entry.started_at)) / 60000))
    setRunning(null)
    if (!opts.keepOpen) setOpen(null)
    const { error } = await supabase.from('time_entries').update({ ended_at: endedAt.toISOString(), duration_minutes: mins }).eq('id', entry.id)
    if (error) { setRunning(entry); window.alert('Could not stop the timer — please try again.'); return false }
    loadCap()
    return true
  }

  async function startTimer() {
    if (busy || !canStart) return
    setBusy(true)
    try {
      let taskId = form.picked
      let newTask = null
      // An existing task wins. Otherwise a typed description becomes a new task (with the chosen project/client),
      // assigned to me, and time is tracked on it.
      if (!taskId) {
        const id = crypto.randomUUID()
        newTask = { id, name: typed, status: 'todo', project_id: form.project || null, client_id: form.client || null }
        const { error } = await supabase.from('tasks').insert({ ...newTask, created_by: userId })
        if (error) { window.alert('Could not create task: ' + error.message); return }
        await supabase.from('task_assignees').insert({ task_id: id, profile_id: userId })
        taskId = id
      }
      if (running && (await stopRunning({ keepOpen: true })) === false) return
      const { data, error } = await supabase.from('time_entries')
        .insert({ task_id: taskId, user_id: userId, client_id: (!form.picked ? (form.client || null) : null), started_at: new Date().toISOString(), is_manual: false })
        .select('id, task_id, user_id, client_id, started_at, ended_at').single()
      if (error) {
        if (error.hint === 'task_hours_cap' || /task hours cap/.test(error.message || '')) { setCapMsg(error.message); setAsking(true); loadCap(); return }
        window.alert(error.code === '23505' ? 'You already have a timer running somewhere else. Stop it first, then start this one.' : 'Could not start the timer — please try again.')
        load(); return
      }
      loadCap()
      // show it straight away from what we already know — no full reload
      if (newTask) { setTasks(ts => [...ts, newTask]); setAssignees(as => [...as, { task_id: newTask.id, profile_id: userId }]) }
      setRunning(data)
      setForm({ name: '', project: '', client: '', picked: '' })
      setOpen(null)
    } finally { setBusy(false) }
  }

  const panelStyle = pos || undefined

  return (
    <div ref={wrapRef} className="wb-task">
      {!running ? (
        <>
          <button type="button" className="wb-btn wb-start" onClick={() => setOpen(o => o === 'start' ? null : 'start')} aria-haspopup="dialog" aria-expanded={open === 'start'} title="Start a task timer">
            <TimerIcon /> <span>Start task</span> <CaretIcon />
          </button>
          {open === 'start' && (
            <div className="hd-pop hd-pop-start" role="dialog" aria-label="Start a task" style={panelStyle}
              onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON' && canStart) { e.preventDefault(); startTimer() } }}>
              <div className="hd-pop-title">Start a Task</div>
              <div className="hd-field">
                <label htmlFor="tt-name">What are you working on?</label>
                <input id="tt-name" ref={nameRef} value={form.name} onChange={e => set('name', e.target.value)} placeholder="Describe the task…" disabled={!!form.picked} maxLength={200} />
              </div>
              <div className="hd-row2">
                <div className="hd-field">
                  <label htmlFor="tt-project">Project</label>
                  <select id="tt-project" value={form.project} onChange={e => set('project', e.target.value)} disabled={!!form.picked}>
                    <option value="">Select project…</option>
                    {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                <div className="hd-field">
                  <label htmlFor="tt-client">Client</label>
                  <select id="tt-client" value={form.client} onChange={e => set('client', e.target.value)} disabled={!!form.picked}>
                    <option value="">Select client…</option>
                    {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="hd-field">
                <label htmlFor="tt-existing">Existing task <span className="hd-opt">(optional)</span></label>
                <select id="tt-existing" value={form.picked} onChange={e => set('picked', e.target.value)}>
                  <option value="">Select a task…</option>
                  {openTasks.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                {form.picked && <div className="hd-hint">Tracking time on this task. Its description, project and client stay as they are.</div>}
              </div>
              <CapMeter cap={cap} running={null} onAsk={() => setAsking(true)} />
              {capMsg && <div className="hd-hint" style={{ color: '#B42318' }}>{capMsg}</div>}
              {asking ? <OvertimeForm onDone={(sent) => { setAsking(false); if (sent) setCapMsg('Sent. You’ll get a notification when an owner decides.'); loadCap() }} />
                : <div className="hd-actions">
                    <button type="button" className="btn btn-primary hd-startbtn" onClick={startTimer} disabled={!canStart || busy}><PlayIcon /> Start</button>
                  </div>}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="wb-running" role="group" aria-label="Running task">
            <span className="wb-dot" aria-hidden="true" />
            <span className="wb-taskname" title={runningTask ? runningTask.name : 'Task in progress'}>{runningTask ? runningTask.name : 'Task in progress'}</span>
            <Elapsed startedAt={running.started_at} />
            <CapBadge cap={cap} running={running} onClick={() => setOpen('details')} />
            <button type="button" className="wb-stop" onClick={stopRunning} title="Stop the timer">Stop</button>
            <button type="button" className="wb-caret" onClick={() => setOpen(o => o === 'details' ? null : 'details')} aria-haspopup="dialog" aria-expanded={open === 'details'} aria-label="Task details" title="Task details"><CaretIcon /></button>
          </div>
          {open === 'details' && (
            <div className="hd-pop hd-pop-details" role="dialog" aria-label="Task details" style={panelStyle}>
              <div className="hd-pop-title">Task Details</div>
              <dl className="hd-dl">
                <dt>Task</dt><dd>{runningTask ? runningTask.name : 'Task in progress'}</dd>
                <dt>Client</dt><dd>{clientName || '—'}</dd>
                <dt>Project</dt><dd>{projectName || '—'}</dd>
              </dl>
              <CapMeter cap={cap} running={running} onAsk={() => setAsking(true)} />
              {asking && <OvertimeForm onDone={(sent) => { setAsking(false); if (sent) setCapMsg('Sent. You’ll get a notification when an owner decides.'); loadCap() }} />}
              {capMsg && <div className="hd-hint">{capMsg}</div>}
              {runningTask && canEditTasks && (
                <button type="button" className="hd-link" onClick={() => { setOpen(null); navigate(`/projects?task=${encodeURIComponent(runningTask.id)}`) }}><PencilIcon /> Edit task…</button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
