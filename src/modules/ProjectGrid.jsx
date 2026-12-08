import React, { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useProjectsData } from './projectsData'
import { AvatarStack, SearchBox } from './projectBits'
import { exportProject, downloadCSV } from './projectCsv'
import { stripHtml, statusLabel, formatDuration } from './projectHelpers'
import { taskClientChoices } from '../lib/clientChoices'

// ============================================================
// PROJECTS — a sortable list (Brittney 12/8), grouped under thin headers:
//   each client   → its client projects (tasks.client_project_id) + "All <client> tasks" for tasks with no project
//   Internal      → team boards (projects with no client)
//   Personal      → personal boards (projects.is_personal)
// Columns: project · client · task areas · complete · open · overdue · members · edit / export CSV.
// Clicking a row opens its tasks on the Kanban. Same Edit (✎) and Export CSV (⬇) as the old cards.
// ============================================================

const COLS = '2.4fr 1.2fr 1.6fr 1.6fr 64px 80px 130px 64px'
const th = { background: 'none', border: 0, padding: 0, font: 'inherit', fontSize: 11.5, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--ink-soft)', textAlign: 'left', cursor: 'pointer' }
const sel = { height: 38, border: '1px solid var(--line)', borderRadius: 9, padding: '0 10px', font: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)' }

export default function ProjectGrid({ onOpenProject, onNewProject, onEditProject }) {
  const { myVisibleProjects, tasks, projectMembers, profiles, clients, taskAssignees, timeEntries, areas = [], userId, projects } = useProjectsData()
  const navigate = useNavigate()
  // ✎ on a project opens the project form; on "All <client> tasks" / a client card it opens that client on the Clients page
  const editRow = (r) => r.project ? onEditProject && onEditProject(r.project.id) : r.clientId && navigate('/clients?client=' + r.clientId)
  const [search, setSearch] = useState('')
  const [fClient, setFClient] = useState('')
  const [fArea, setFArea] = useState('')
  // 12/8: members + status filters, Group by, and the summary cards on top
  const [fMember, setFMember] = useState('')
  const [fStatus, setFStatus] = useState('')
  const [groupBy, setGroupBy] = useState(() => { try { return localStorage.getItem('pm_projects_group') || 'client' } catch { return 'client' } })
  const pickGroup = (v) => { setGroupBy(v); try { localStorage.setItem('pm_projects_group', v) } catch { /* private mode */ } }
  const [help, setHelp] = useState(false)
  const [sort, setSort] = useState({ k: 'name', dir: 1 })
  const [closed, setClosed] = useState(() => new Set())
  // 12/8: List or Cards view (remembered on this device); a card's "View more" opens its breakdown
  const [view, setView] = useState(() => { try { return localStorage.getItem('pm_projects_view') || 'list' } catch { return 'list' } })
  const pickView = (v) => { setView(v); try { localStorage.setItem('pm_projects_view', v) } catch { /* private mode */ } }
  const [more, setMore] = useState(() => new Set())
  const flipMore = (k) => setMore(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })
  const q = search.trim().toLowerCase()
  const now = new Date(); now.setHours(0, 0, 0, 0)
  const areaName = useMemo(() => Object.fromEntries(areas.map(a => [a.id, a.name])), [areas])
  const cName = useMemo(() => Object.fromEntries(clients.map(c => [c.id, c.name])), [clients])
  const memberTasks = useMemo(() => new Set(fMember ? taskAssignees.filter(a => a.profile_id === fMember).map(a => a.task_id) : []), [taskAssignees, fMember])

  const groups = useMemo(() => {
    const vis = new Set(myVisibleProjects().map(p => p.id))
    const stat = (list) => {
      const done = list.filter(t => t.status === 'done').length
      const over = list.filter(t => t.status !== 'done' && t.due_date && new Date(t.due_date + 'T00:00:00') < now).length
      const ac = {}; list.forEach(t => { if (t.area_id) ac[t.area_id] = (ac[t.area_id] || 0) + 1 })
      const topAreas = Object.entries(ac).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => areaName[id]).filter(Boolean)
      const ids = new Set(list.map(t => t.id))
      const people = [...new Set(taskAssignees.filter(a => ids.has(a.task_id)).map(a => a.profile_id))]
      return { total: list.length, done, open: list.length - done, over, pct: list.length ? Math.round(done / list.length * 100) : 0, areas: topAreas, people }
    }
    const out = []
    // clients (not Internal): their client projects + tasks with no project
    const realClients = clients.filter(c => !c.is_internal && !c.archived_at)
    // a task belongs to the client of its client project when it has one (old "GarageCo: Web Leads" tasks → GarageCo › Web Leads)
    const projClient = Object.fromEntries(projects.filter(p => p.client_id).map(p => [p.id, p.client_id]))
    const groupOf = (t) => projClient[t.client_project_id] || t.client_id
    const boardIds = new Set(projects.filter(p => !p.client_id && !p.deleted_at).map(p => p.id))
    for (const c of realClients) {
      const ct = tasks.filter(t => groupOf(t) === c.id)
      const cps = projects.filter(p => p.client_id === c.id && !p.deleted_at)
      if (!ct.length && !cps.length) continue
      const rows = cps.map(p => { const list = ct.filter(t => t.client_project_id === p.id); return { key: p.id, kind: 'cproject', project: p, name: p.name, color: p.color, client: c.name, list, ...stat(list) } })
      // tasks already filed on an internal board (e.g. App Fixes, Account Management) count there, not in "All other <client> tasks"
      const loose = ct.filter(t => !t.client_project_id && !(cps.length && t.project_id && boardIds.has(t.project_id)))
      if (loose.length || !cps.length) rows.push({ key: 'client:' + c.id, kind: 'loose', clientId: c.id, name: cps.length ? `All other ${c.name} tasks` : `All ${c.name} tasks`, color: '#94A3B8', client: c.name, list: loose, ...stat(loose) })
      out.push({ key: c.id, name: c.name, clientId: c.id, rows })
    }
    // boards (projects with no client): team vs personal
    const boards = projects.filter(p => !p.client_id && !p.deleted_at && vis.has(p.id))
    const boardRow = (p) => { const list = tasks.filter(t => t.project_id === p.id); return { key: p.id, kind: 'board', project: p, name: p.name, color: p.color, client: p.is_personal ? 'Personal' : 'Internal', list, ...stat(list), people: projectMembers.filter(m => m.project_id === p.id).map(m => m.profile_id) } }
    out.push({ key: '_internal', name: 'Internal', note: 'boards for your own team', rows: boards.filter(p => !p.is_personal).map(boardRow) })
    out.push({ key: '_personal', name: 'Personal', note: 'only the people on them see these', rows: boards.filter(p => p.is_personal).map(boardRow) })
    return out
  }, [myVisibleProjects, tasks, projects, clients, projectMembers, taskAssignees, areaName]) // eslint-disable-line react-hooks/exhaustive-deps

  // filters + sort
  const shown = groups
    .filter(g => !fClient || (fClient === '_internal' ? g.key === '_internal' || g.key === '_personal' : g.clientId === fClient))
    .map(g => ({ ...g, rows: g.rows.filter(r =>
      (!q || r.name.toLowerCase().includes(q) || (r.client || '').toLowerCase().includes(q) || (r.project?.description || '').toLowerCase().includes(q))
      && (!fArea || r.list.some(t => t.area_id === fArea))
      && (!fMember || r.list.some(t => memberTasks.has(t.id)) || (r.kind === 'board' && r.people.includes(fMember)))
      && (!fStatus || (fStatus === 'open' ? r.open > 0 : fStatus === 'done' ? r.total > 0 && r.open === 0 : fStatus === 'over' ? r.over > 0 : r.list.some(t => t.status === fStatus)))
    ).sort((a, b) => {
      const k = sort.k
      const va = k === 'name' || k === 'client' ? (a[k] || '').toLowerCase() : a[k], vb = k === 'name' || k === 'client' ? (b[k] || '').toLowerCase() : b[k]
      return (va > vb ? 1 : va < vb ? -1 : 0) * sort.dir
    }) }))
    .filter(g => g.rows.length)
  const count = shown.reduce((n, g) => n + g.rows.length, 0)
  // "Group by: None" → one flat list (still sortable)
  const listGroups = groupBy === 'none' && shown.length
    ? [{ key: '_all', flat: true, rows: shown.flatMap(g => g.rows).sort((a, b) => { const k = sort.k; const va = k === 'name' || k === 'client' ? (a[k] || '').toLowerCase() : a[k], vb = k === 'name' || k === 'client' ? (b[k] || '').toLowerCase() : b[k]; return (va > vb ? 1 : va < vb ? -1 : 0) * sort.dir }) }]
    : shown
  // summary cards: every task in the rows you're looking at (each task counted once)
  const stats = useMemo(() => {
    const seen = new Map(); shown.forEach(g => g.rows.forEach(r => r.list.forEach(t => seen.set(t.id, t))))
    const all = [...seen.values()]
    return {
      projects: count,
      open: all.filter(t => t.status !== 'done').length,
      inprogress: all.filter(t => t.status === 'inprogress').length,
      blocked: all.filter(t => t.status === 'blocked').length,
      done: all.filter(t => t.status === 'done').length,
      over: all.filter(t => t.status !== 'done' && t.due_date && new Date(t.due_date + 'T00:00:00') < now).length,
    }
  }, [shown, count]) // eslint-disable-line react-hooks/exhaustive-deps
  const memberChoices = useMemo(() => {
    const ids = new Set(groups.flatMap(g => g.rows.flatMap(r => r.people)))
    return profiles.filter(p => ids.has(p.id)).sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''))
  }, [groups, profiles])
  const sortBy = (k) => setSort(s => ({ k, dir: s.k === k ? -s.dir : (k === 'name' || k === 'client' ? 1 : -1) }))
  const arrow = (k) => sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''
  const flip = (k) => setClosed(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })

  const exportRow = (r) => {
    if (r.project && r.kind === 'board') return exportProject(r.project, tasks, { clients, profiles, taskAssignees, timeEntries })
    const header = ['Task', 'Client', 'Client project', 'Task area', 'Status', 'Priority', 'Due Date', 'Assigned To', 'Time Tracked (hrs)', 'Notes']
    const rows = r.list.map(t => [t.name, cName[t.client_id] || '', projects.find(p => p.id === t.client_project_id)?.name || '', areaName[t.area_id] || '',
      statusLabel(t.status), t.priority || '', t.due_date || '',
      taskAssignees.filter(a => a.task_id === t.id).map(a => profiles.find(p => p.id === a.profile_id)?.full_name).filter(Boolean).join('; '),
      formatDuration(timeEntries.filter(e => e.task_id === t.id && e.duration_minutes).reduce((s, e) => s + e.duration_minutes, 0)), stripHtml(t.notes)])
    downloadCSV(`${(r.name || 'tasks').replace(/[^a-z0-9]/gi, '-')}-export-${new Date().toISOString().slice(0, 10)}.csv`, [header, ...rows])
  }

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 14 }}>
        {[
          { k: '', n: stats.projects, l: count === 1 ? 'Project' : 'Projects', c: '#0E7490', bg: 'rgba(14,116,144,.10)', i: 'folder' },
          { k: 'open', n: stats.open, l: 'Open', c: '#2563EB', bg: 'rgba(37,99,235,.10)', i: 'list' },
          { k: 'inprogress', n: stats.inprogress, l: 'In progress', c: '#7C3AED', bg: 'rgba(124,58,237,.10)', i: 'spin' },
          { k: 'blocked', n: stats.blocked, l: 'Blocked', c: '#DC2626', bg: 'rgba(220,38,38,.10)', i: 'stop' },
          { k: 'done', n: stats.done, l: 'Completed', c: '#16A34A', bg: 'rgba(22,163,74,.10)', i: 'check' },
          { k: 'over', n: stats.over, l: 'Overdue', c: '#DC2626', bg: 'rgba(220,38,38,.10)', i: 'warn', red: true },
        ].map(x => {
          const on = x.k && fStatus === x.k
          return (
            <button key={x.l} type="button" onClick={() => setFStatus(x.k && fStatus !== x.k ? x.k : '')} aria-pressed={!!on}
              title={x.k ? (on ? 'Show all projects again' : `Show only projects with ${x.l.toLowerCase()} tasks`) : 'Show all projects'}
              className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', margin: 0, font: 'inherit', textAlign: 'left', cursor: 'pointer', color: 'var(--ink)', border: on ? `2px solid ${x.c}` : '1px solid var(--line)' }}>
              <span aria-hidden="true" style={{ width: 42, height: 42, borderRadius: 12, background: x.bg, color: x.c, display: 'grid', placeItems: 'center', flexShrink: 0 }}><StatIcon name={x.i} /></span>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 22, fontWeight: 700, lineHeight: 1.1, color: x.red && x.n ? x.c : 'var(--ink)' }}>{x.n.toLocaleString()}</span>
                <span style={{ display: 'block', fontSize: 13, color: 'var(--ink-soft)' }}>{x.l}</span>
              </span>
            </button>
          )
        })}
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <SearchBox value={search} onChange={setSearch} placeholder="Search projects…" style={{ maxWidth: 300 }} />
        <select style={sel} value={fClient} onChange={e => setFClient(e.target.value)} aria-label="Client">
          <option value="">All clients</option>
          {taskClientChoices(clients).filter(c => !c.is_internal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value="_internal">Internal &amp; personal boards</option>
        </select>
        <select style={sel} value={fArea} onChange={e => setFArea(e.target.value)} aria-label="Task area">
          <option value="">All task areas</option>
          {areas.filter(a => !a.hidden_at).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <select style={sel} value={fMember} onChange={e => setFMember(e.target.value)} aria-label="Member">
          <option value="">All members</option>
          {userId && <option value={userId}>Me</option>}
          {memberChoices.filter(p => p.id !== userId).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </select>
        <select style={sel} value={fStatus} onChange={e => setFStatus(e.target.value)} aria-label="Status">
          <option value="">Status</option>
          <option value="open">Has open tasks</option>
          <option value="inprogress">Has in-progress tasks</option>
          <option value="blocked">Has blocked tasks</option>
          <option value="over">Has overdue tasks</option>
          <option value="done">All tasks done</option>
        </select>
        <div style={{ flex: 1 }} />
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5, color: 'var(--ink-soft)' }}>Group by
          <select style={sel} value={groupBy} onChange={e => pickGroup(e.target.value)} aria-label="Group by">
            <option value="client">Client</option>
            <option value="none">None</option>
          </select>
        </label>
        <span style={{ position: 'relative' }}>
          <button type="button" onClick={() => setHelp(h => !h)} aria-expanded={help} aria-label="How this page works"
            style={{ width: 30, height: 30, borderRadius: '50%', border: '1.5px solid var(--ink-soft)', background: 'transparent', color: 'var(--ink-soft)', font: 'inherit', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>?</button>
          {help && (
            <div role="note" style={{ position: 'absolute', right: 0, top: 38, zIndex: 20, width: 300, padding: 14, borderRadius: 10, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: '0 8px 24px rgba(0,0,0,.14)', fontSize: 13, lineHeight: 1.5, color: 'var(--ink)' }}>
              <b>How this page works</b>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                <li>The cards count every task in the projects you're looking at. Click one to show only projects with those tasks; click it again to undo.</li>
                <li>Click a column header to sort, and a row to see its tasks on the Kanban.</li>
                <li>Group by Client shows each client with its projects, then Internal and Personal boards. None shows one list.</li>
                <li>✎ edits a project, ⬇ downloads its tasks as a CSV.</li>
              </ul>
            </div>
          )}
        </span>
        <div role="group" aria-label="View" style={{ display: 'flex', gap: 2, border: '1px solid var(--line)', borderRadius: 10, padding: 3, background: 'var(--surface)' }}>
          {[['list', 'List view'], ['cards', 'Card view']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} aria-label={l} title={l} onClick={() => pickView(k)}
              style={{ width: 40, height: 32, display: 'grid', placeItems: 'center', border: 0, borderRadius: 8, cursor: 'pointer', background: view === k ? 'var(--accent)' : 'transparent', color: view === k ? '#fff' : 'var(--ink)' }}>
              <StatIcon name={k === 'list' ? 'rows' : 'grid'} size={18} />
            </button>
          ))}
        </div>
        {onNewProject && <button className="btn btn-primary" onClick={() => onNewProject()}>+ New Project</button>}
      </div>

      {view === 'cards' && <CardsView groups={shown} profiles={profiles} more={more} flipMore={flipMore} onOpen={onOpenProject} onEdit={editRow} onExport={exportRow} areaName={areaName} />}
      {view === 'list' && <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <div style={{ minWidth: 1000 }}>
          <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '11px 18px', borderBottom: '1px solid var(--line)', background: 'var(--canvas)' }}>
            <button type="button" style={th} onClick={() => sortBy('name')}>Project{arrow('name')}</button>
            <button type="button" style={th} onClick={() => sortBy('client')}>Client{arrow('client')}</button>
            <span style={{ ...th, cursor: 'default' }}>Task areas</span>
            <button type="button" style={th} onClick={() => sortBy('pct')}>Complete{arrow('pct')}</button>
            <button type="button" style={th} onClick={() => sortBy('open')}>Open{arrow('open')}</button>
            <button type="button" style={th} onClick={() => sortBy('over')}>Overdue{arrow('over')}</button>
            <span style={{ ...th, cursor: 'default' }}>Members</span>
            <span />
          </div>
          {listGroups.length === 0 && <div className="page-sub" style={{ padding: 20 }}>Nothing matches.</div>}
          {listGroups.map(g => {
            const open = g.rows.reduce((n, r) => n + r.open, 0), over = g.rows.reduce((n, r) => n + r.over, 0)
            return (
              <div key={g.key}>
                {!g.flat && <button type="button" onClick={() => flip(g.key)} aria-expanded={!closed.has(g.key)}
                  style={{ width: '100%', display: 'flex', gap: 10, alignItems: 'center', padding: '9px 18px', border: 0, borderBottom: '1px solid rgba(255,255,255,.12)', background: 'linear-gradient(rgba(255,255,255,.24), rgba(255,255,255,.24)), var(--sidebar-bg, var(--sidebar))', font: 'inherit', fontSize: 13.5, cursor: 'pointer', textAlign: 'left', color: '#FFFFFF' }}>
                  <span aria-hidden="true" style={{ display: 'inline-block', fontSize: 11, transition: 'transform .15s', transform: closed.has(g.key) ? 'none' : 'rotate(90deg)' }}>▸</span>
                  <b>{g.name}</b>
                  <span style={{ color: 'rgba(255,255,255,.78)' }}>· {g.rows.length} row{g.rows.length === 1 ? '' : 's'} · {open} open{over ? <> · <span style={{ color: '#FCA5A5', fontWeight: 600 }}>{over} overdue</span></> : ''}{g.note ? ` · ${g.note}` : ''}</span>
                </button>}
                {!closed.has(g.key) && g.rows.map(r => (
                  <div key={r.key} role="button" tabIndex={0} onClick={() => onOpenProject && onOpenProject(r.kind === 'loose' ? r.key : r.key)}
                    onKeyDown={e => { if (e.key === 'Enter') onOpenProject && onOpenProject(r.key) }}
                    style={{ display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center', padding: g.flat ? '10px 18px' : '10px 18px 10px 36px', borderBottom: '1px solid var(--line)', fontSize: 13.5, cursor: 'pointer' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                      <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: r.color || '#94A3B8', flexShrink: 0 }} />
                      <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.project?.description || r.name}>{r.name}</span>
                    </span>
                    <span style={{ color: 'var(--ink-soft)' }}>{r.client}</span>
                    <span style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>{r.areas.map(a => <span key={a} style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: 'var(--canvas)', border: '1px solid var(--line)' }}>{a}</span>)}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ flex: 1, height: 6, background: 'var(--line)', borderRadius: 3, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: r.pct + '%', background: r.pct === 100 ? 'var(--passed)' : 'var(--accent)' }} /></span>
                      <span style={{ fontSize: 12, color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>{r.done}/{r.total}</span>
                    </span>
                    <span>{r.open}</span>
                    <span style={{ fontWeight: 600, color: r.over ? 'var(--failed)' : 'var(--ink-soft)' }}>{r.over}</span>
                    <span>{r.people.length > 0 && <AvatarStack ids={r.people} profiles={profiles} size={22} />}</span>
                    <span style={{ display: 'flex', gap: 4 }} onClick={e => e.stopPropagation()}>
                      <button type="button" title={r.project ? 'Edit' : 'Edit this client'} aria-label={'Edit ' + r.name} onClick={() => editRow(r)} style={{ border: 0, background: 'transparent', cursor: 'pointer', color: 'var(--ink-soft)', fontSize: 14, padding: 6 }}>✎</button>
                      <button type="button" title="Export CSV" aria-label={'Export ' + r.name + ' as CSV'} onClick={() => exportRow(r)} style={{ border: 0, background: 'transparent', cursor: 'pointer', color: 'var(--accent)', fontSize: 14, padding: 6 }}>⬇</button>
                    </span>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </div>}
      {view === 'list' && <div className="page-sub" style={{ fontSize: 12, marginTop: 8 }}>Click a column header to sort · click a row to see its tasks on the Kanban.</div>}
    </div>
  )
}

// Cards view (Brittney 12/8): today's card look. A client is one card for all its tasks; "View more" opens the
// breakdown by its projects (and tasks with no project). A board is one card; "View more" opens its task areas.
function CardsView({ groups, profiles, more, flipMore, onOpen, onEdit, onExport, areaName }) {
  const cards = []
  for (const g of groups) {
    if (g.clientId) {
      const list = g.rows.flatMap(r => r.list)
      const done = g.rows.reduce((n, r) => n + r.done, 0), total = g.rows.reduce((n, r) => n + r.total, 0), over = g.rows.reduce((n, r) => n + r.over, 0)
      const people = [...new Set(g.rows.flatMap(r => r.people))]
      cards.push({ section: 'Clients', key: g.key, name: g.name, color: '#0E5E6F', sub: 'Client', done, total, over, people, pct: total ? Math.round(done / total * 100) : 0,
        open: 'client:' + g.clientId, clientId: g.clientId, breakdown: g.rows.length > 1 || g.rows.some(r => r.kind === 'cproject') ? g.rows : null, exportRow: { name: g.name, list, kind: 'loose' } })
    } else {
      for (const r of g.rows) {
        const ac = {}; r.list.forEach(t => { if (t.area_id) ac[t.area_id] = ac[t.area_id] || { total: 0, done: 0 }; if (t.area_id) { ac[t.area_id].total++; if (t.status === 'done') ac[t.area_id].done++ } })
        const areaRows = Object.entries(ac).map(([id, v]) => ({ key: id, name: areaName[id] || 'Area', done: v.done, total: v.total, over: null }))
        cards.push({ section: g.name === 'Personal' ? 'Personal boards' : 'Internal boards', key: r.key, name: r.name, color: r.color, sub: g.name === 'Personal' ? 'Personal board' : 'Internal board', desc: r.project?.description, done: r.done, total: r.total, over: r.over, people: r.people, pct: r.pct,
          open: r.key, project: r.project, areaRows: areaRows.length ? areaRows : null, exportRow: r })
      }
    }
  }
  if (!cards.length) return <div className="card page-sub" style={{ padding: 24 }}>Nothing matches.</div>
  const clamp = (n) => ({ display: '-webkit-box', WebkitLineClamp: n, WebkitBoxOrient: 'vertical', overflow: 'hidden' })
  const sections = ['Clients', 'Internal boards', 'Personal boards'].map(name => ({ name, cards: cards.filter(c => c.section === name) })).filter(x => x.cards.length)
  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {sections.map(sec => (
        <section key={sec.name} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '8px 14px', borderRadius: 10, background: 'linear-gradient(rgba(255,255,255,.24), rgba(255,255,255,.24)), var(--sidebar-bg, var(--sidebar))', color: '#FFFFFF' }}>
            <b style={{ fontSize: 14 }}>{sec.name}</b><span style={{ fontSize: 12.5, color: 'rgba(255,255,255,.78)' }}>{sec.cards.length}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14, alignItems: 'start' }}>
            {sec.cards.map(c => {
              const open = more.has(c.key), rows = c.breakdown || c.areaRows
              return (
                <div key={c.key} className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 168, boxSizing: 'border-box' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: c.color || '#94A3B8', flexShrink: 0, marginTop: 6 }} />
                    <button type="button" onClick={() => onOpen && onOpen(c.open)} title={c.desc || c.name}
                      style={{ flex: 1, minWidth: 0, border: 0, background: 'none', padding: 0, font: 'inherit', textAlign: 'left', cursor: 'pointer', color: 'inherit' }}>
                      <div style={{ fontSize: 14.5, fontWeight: 600, lineHeight: 1.35, ...clamp(1) }}>{c.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.4, minHeight: 17, ...clamp(1) }}>{c.desc || c.sub}</div>
                    </button>
                    <span style={{ display: 'flex', flexShrink: 0 }}>
                      {onEdit && <button type="button" title={c.project ? 'Edit' : 'Edit this client'} aria-label={'Edit ' + c.name} onClick={() => onEdit(c)} style={{ border: 0, background: 'transparent', cursor: 'pointer', color: 'var(--ink-soft)', fontSize: 13, padding: 4 }}>✎</button>}
                      <button type="button" title="Export CSV" aria-label={'Export ' + c.name + ' as CSV'} onClick={() => onExport(c.exportRow)} style={{ border: 0, background: 'transparent', cursor: 'pointer', color: 'var(--accent)', fontSize: 13, padding: 4 }}>⬇</button>
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-soft)' }}><span>{c.done} of {c.total} complete</span><span>{c.pct}%</span></div>
                  <div style={{ height: 5, background: 'var(--line)', borderRadius: 3, overflow: 'hidden' }}><div style={{ height: '100%', width: c.pct + '%', background: c.pct === 100 ? 'var(--passed)' : 'var(--accent)' }} /></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink-soft)', marginTop: 'auto', minHeight: 26 }}>
                    <span>{c.total} task{c.total === 1 ? '' : 's'}{c.over > 0 && <span style={{ color: 'var(--failed)', fontWeight: 600 }}> · {c.over} overdue</span>}</span>
                    {c.people.length > 0 && <AvatarStack ids={c.people} profiles={profiles} size={22} />}
                  </div>
                  {rows && (
                    <button type="button" onClick={() => flipMore(c.key)} aria-expanded={open}
                      style={{ border: 0, borderTop: '1px solid var(--line)', background: 'none', padding: '8px 0 0', font: 'inherit', fontSize: 12.5, fontWeight: 600, color: 'var(--accent)', cursor: 'pointer', textAlign: 'left' }}>
                      {open ? 'View less ▴' : `View more ▾ · ${c.breakdown ? rows.length + ' project' + (rows.length === 1 ? '' : 's') : 'by task area'}`}
                    </button>
                  )}
                  {rows && open && (
                    <div style={{ display: 'grid', gap: 7 }}>
                      {rows.map(r => {
                        const pct = r.total ? Math.round(r.done / r.total * 100) : 0
                        return (
                          <div key={r.key} onClick={() => c.breakdown && onOpen && onOpen(r.key)} style={{ display: 'grid', gap: 3, cursor: c.breakdown ? 'pointer' : 'default' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12.5 }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>{r.color && <span style={{ width: 7, height: 7, borderRadius: '50%', background: r.color, flexShrink: 0 }} />}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span></span>
                              <span style={{ color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>{r.done}/{r.total}{r.over ? <span style={{ color: 'var(--failed)' }}> · {r.over}</span> : ''}</span>
                            </div>
                            <div style={{ height: 4, background: 'var(--line)', borderRadius: 2, overflow: 'hidden' }}><div style={{ height: '100%', width: pct + '%', background: 'var(--accent)' }} /></div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

// small line icons for the summary cards and the view toggle
function StatIcon({ name, size = 22 }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' }
  if (name === 'folder') return <svg {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
  if (name === 'list') return <svg {...p}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h4" /></svg>
  if (name === 'spin') return <svg {...p}><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4" /></svg>
  if (name === 'stop') return <svg {...p}><path d="M12 2.8 21.2 12 12 21.2 2.8 12z" /><path d="M12 8v5M12 16.5v.01" /></svg>
  if (name === 'check') return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.7 2.7L16 9.8" /></svg>
  if (name === 'warn') return <svg {...p}><path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17v.01" /></svg>
  if (name === 'rows') return <svg {...p}><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" /></svg>
  if (name === 'grid') return <svg {...p}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></svg>
  return null
}
