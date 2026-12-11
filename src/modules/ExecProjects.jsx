// ============================================================
// EXECUTIVE DESK · PROJECTS (Becky 12/10) — Basecamp-style project hubs: everything for one project in one place.
//   Projects home → a card per project (status, open to-dos, people, what's new), or "All to-dos"
//   A project    → Overview (every section as a card + activity) · Message board · To-dos · Schedule · Chat ·
//                  Docs & files · Planning Center (church desks) · Trips & events · Meetings · People · About
// Sits on Command Center projects for the desk's client (tasks stay one system). Data: exec_project_* (RLS _exec_ok),
// RPCs exec_projects / exec_project_create / exec_project_update / exec_project_tasks / exec_task_add / exec_task_set_status /
// exec_people_choices. Files: private bucket exec-files at <desk>/<project>/<file>.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { MentionInput, MessageBody, findMentions, useDeskPeople } from './ExecChat'

const STATUS = { planning: ['Planning', '#8b5cf6'], active: ['Active', '#0089A6'], on_hold: ['On hold', '#f59e0b'], done: ['Done', '#64748b'] }
const CAT = { announcement: ['Announcement', '#ef4444'], update: ['Update', '#0089A6'], question: ['Question', '#f59e0b'], idea: ['Idea', '#10b981'], decision: ['Decision', '#8b5cf6'] }
const COLORS = ['#0089A6', '#8b5cf6', '#f59e0b', '#10b981', '#ef4444', '#0ea5e9', '#64748b', '#d946ef']
const fmt = (iso, tz, o) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: tz, ...o }) : ''
const dshort = (d) => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''
const ago = iso => { if (!iso) return ''; const m = (Date.now() - new Date(iso)) / 60000; return m < 60 ? Math.max(1, Math.round(m)) + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago' }
const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('')
const todayKey = () => new Date().toISOString().slice(0, 10)

function Info({ text }) {
  const [on, setOn] = useState(false)
  return (
    <span style={{ position: 'relative', display: 'inline-block', marginLeft: 5 }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)} onClick={e => { e.stopPropagation(); setOn(v => !v) }}>
      <span style={{ cursor: 'help', fontSize: 11, color: 'var(--ink-faint)', fontWeight: 600 }}>ⓘ</span>
      {on && <span style={{ position: 'absolute', top: 'calc(100% + 6px)', left: -8, zIndex: 60, width: 240, padding: '8px 10px', borderRadius: 8, background: 'var(--ink)', color: 'var(--surface, #fff)', fontSize: 12, fontWeight: 400, lineHeight: 1.4, textTransform: 'none', letterSpacing: 0 }}>{text}</span>}
    </span>
  )
}
const Tag = ({ color, children }) => <span className="badge" style={{ background: color + '22', color, fontWeight: 700 }}>{children}</span>
const Empty = ({ children }) => <div style={{ color: 'var(--ink-soft)', fontSize: 13, padding: '6px 0' }}>{children}</div>
const Awaiting = ({ children }) => <div style={{ color: 'var(--danger, #dc2626)', fontWeight: 800, fontSize: 12.5, marginTop: 6 }}>Awaiting {children} to complete</div>
const Avatar = ({ name, size = 28, color = '#0089A6' }) => <span title={name} style={{ width: size, height: size, borderRadius: size, background: color + '26', color, fontWeight: 800, fontSize: size * 0.38, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: `0 0 ${size}px` }}>{initials(name)}</span>
// The whole tile opens its section (Becky 12/10) — no separate Open button.
const Card = ({ title, info, count, onOpen, children, accent }) => (
  <div role="button" tabIndex={0} className="card exec-tile" onClick={onOpen} onKeyDown={e => e.key === 'Enter' && onOpen()} style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: `3px solid ${accent || 'var(--accent)'}`, minHeight: 160, cursor: 'pointer' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <span style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 15.5, color: 'var(--ink)' }}>{title}{count != null ? <span style={{ color: 'var(--ink-soft)', fontWeight: 600, fontFamily: 'inherit' }}> · {count}</span> : null}</span>
      {info && <Info text={info} />}
    </div>
    <div style={{ flex: 1 }}>{children}</div>
  </div>
)
const SERIF = "'Libre Baskerville', Georgia, serif"

// ================= Projects home =================
export default function ExecProjects({ d, tz, canManage, execView, allTasks }) {
  const [params, setParams] = useSearchParams()
  const proj = params.get('proj')
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  const [view, setView] = useState('projects')
  const [show, setShow] = useState('open')
  const [adding, setAdding] = useState(false)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('exec_projects', { p_desk: d.desk.id })
    if (error) setErr(error.message); else setList(data || [])
  }, [d.desk.id])
  useEffect(() => { load() }, [load])
  const go = (id, sec) => { const p = new URLSearchParams(params); if (id) p.set('proj', id); else p.delete('proj'); if (sec) p.set('sec', sec); else p.delete('sec'); setParams(p) }

  if (!d.desk.client_id) return <div className="card">Link this desk to a client in Settings to set up its projects.</div>
  if (err) return <div className="card" style={{ color: 'var(--danger, #dc2626)' }}>{err}</div>
  if (!list) return <Empty>Loading projects…</Empty>
  if (proj) {
    const p = list.find(x => x.id === proj)
    if (!p) return <div className="card">That project isn't on this desk. <button className="btn btn-ghost" onClick={() => go(null)}>← All projects</button></div>
    if (execView && !p.visible_to_exec) return <div className="card">This project is team-only. <button className="btn btn-ghost" onClick={() => go(null)}>← All projects</button></div>
    return <ProjectHub key={p.id} p={p} d={d} tz={tz} canManage={canManage} execView={execView} back={() => { go(null); load() }} reloadList={load} />
  }
  const shown = list.filter(p => (!execView || p.visible_to_exec) && (show === 'all' || (show === 'open' ? p.status !== 'done' : p.status === 'done')))
  const his = shown.filter(p => p.visible_to_exec), team = shown.filter(p => !p.visible_to_exec)
  async function toggleShare(p, e) {
    e.stopPropagation()
    const { error } = await supabase.from('exec_project_hub').upsert({ project_id: p.id, desk_id: d.desk.id, visible_to_exec: !p.visible_to_exec, updated_at: new Date().toISOString() })
    if (error) setErr(error.message); else load()
  }
  const execFirst = d.desk.exec_name.split(' ').slice(0, 2).join(' ')
  const grid = items => <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 14 }}>{items.map(p => <ProjCard key={p.id} p={p} tz={tz} onOpen={() => go(p.id)} share={canManage ? e => toggleShare(p, e) : null} />)}</div>
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <button className={'btn ' + (view === 'projects' ? 'btn-primary' : 'btn-ghost')} onClick={() => setView('projects')}>Projects</button>
        <button className={'btn ' + (view === 'todos' ? 'btn-primary' : 'btn-ghost')} onClick={() => setView('todos')}>All to-dos</button>
        {view === 'projects' && <>
          <span style={{ width: 12 }} />
          {[['open', 'Open'], ['done', 'Done'], ['all', 'All']].map(([k, l]) => <button key={k} className={'btn ' + (show === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setShow(k)}>{l}</button>)}
          {canManage && <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => setAdding(v => !v)}>+ New project</button>}
        </>}
      </div>
      {view === 'todos' ? allTasks : <>
        {adding && <NewProject deskId={d.desk.id} onDone={id => { setAdding(false); load().then(() => go(id)) }} />}
        {execView ? grid(his) : <>
          <div style={{ fontWeight: 800, fontSize: 14.5, margin: '4px 0 8px' }}>{execFirst}'s projects<Info text={`Shared with ${d.desk.exec_name}: he sees these projects, their message board, schedule, chat, files and shared to-dos.`} /></div>
          {his.length ? grid(his) : <Empty>None yet. Create his projects (e.g. Brazil trip, CEO dinners, Website and books, Social media, Podcast, Staff support) — new projects are shared with him.</Empty>}
          <div style={{ fontWeight: 800, fontSize: 14.5, margin: '20px 0 8px' }}>Team only<Info text="The team's own work areas and routines (Inbox management, Calendar management…). The executive never sees these unless you share a single task." /></div>
          {team.length ? grid(team) : <Empty>None.</Empty>}
        </>}
        {!shown.length && <Empty>No projects here yet.</Empty>}
      </>}
    </div>
  )
}

function ProjCard({ p, tz, onOpen, share }) {
  return (
    <div role="button" tabIndex={0} className="card" onClick={onOpen} onKeyDown={e => e.key === 'Enter' && onOpen()} style={{ textAlign: 'left', cursor: 'pointer', borderTop: `4px solid ${p.color || '#0089A6'}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><div style={{ fontWeight: 700, fontSize: 16, fontFamily: SERIF }}>{p.icon ? p.icon + ' ' : ''}{p.name}</div><Tag color={STATUS[p.status]?.[1] || '#64748b'}>{STATUS[p.status]?.[0] || p.status}</Tag></div>
      {(p.about || p.description) && <div style={{ fontSize: 13, color: 'var(--ink-soft)', lineHeight: 1.45, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.about || p.description}</div>}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 'auto' }}>
        <span><b style={{ color: 'var(--ink)' }}>{p.open_tasks}</b> open to-dos{p.overdue_tasks ? <span style={{ color: 'var(--danger, #dc2626)' }}> ({p.overdue_tasks} late)</span> : ''}</span>
        <span><b style={{ color: 'var(--ink)' }}>{p.people}</b> people</span>
        {(p.posts_7d + p.chat_7d) > 0 && <span style={{ color: 'var(--accent)' }}>{p.posts_7d + p.chat_7d} new this week</span>}
        {p.next_date && <span>Next: {fmt(p.next_date, tz, { month: 'short', day: 'numeric' })}</span>}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>{p.last_activity ? 'Last activity ' + ago(p.last_activity) : ''}</span>
        {share && <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={share} title={p.visible_to_exec ? 'Shared with the executive — click to make team-only' : 'Team only — click to share with the executive'}>{p.visible_to_exec ? '👁 Shared' : '🔒 Team only'}</button>}
      </div>
    </div>
  )
}

function NewProject({ deskId, onDone }) {
  const [f, setF] = useState({ name: '', description: '', color: COLORS[0] })
  const [err, setErr] = useState('')
  async function save() {
    if (!f.name.trim()) return
    const { data, error } = await supabase.rpc('exec_project_create', { p_desk: deskId, p_name: f.name, p_description: f.description || null, p_color: f.color })
    if (error) setErr(error.message); else onDone(data)
  }
  return (
    <div className="card" style={{ marginBottom: 14, display: 'grid', gap: 8, maxWidth: 640 }}>
      <input className="field" placeholder="Project name (e.g. Easter 2027, Nashville conference, Book launch)" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />
      <textarea className="field" rows={2} placeholder="What is it about?" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} />
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{COLORS.map(c => <button key={c} type="button" onClick={() => setF({ ...f, color: c })} style={{ width: 22, height: 22, borderRadius: 22, background: c, border: f.color === c ? '3px solid var(--ink)' : '0', cursor: 'pointer' }} />)}</div>
      {err && <div style={{ color: 'var(--danger, #dc2626)', fontSize: 13 }}>{err}</div>}
      <div><button className="btn btn-primary" onClick={save}>Create project</button></div>
    </div>
  )
}

// ================= One project =================
const SECTIONS = [['overview', 'Overview'], ['board', 'Message board'], ['todos', 'To-dos'], ['schedule', 'Schedule'], ['chat', 'Chat'], ['docs', 'Docs & files'], ['pco', 'Planning Center'], ['linked', 'Trips & events'], ['meetings', 'Meetings'], ['people', 'People'], ['about', 'About']]

function ProjectHub({ p, d, tz, canManage, execView, back, reloadList }) {
  const [params, setParams] = useSearchParams()
  const sec = params.get('sec') || 'overview'
  const setSec = s => { const q = new URLSearchParams(params); q.set('sec', s); setParams(q, { replace: true }) }
  const [h, setH] = useState(null)
  const [err, setErr] = useState('')
  const desk = d.desk.id
  const load = useCallback(async () => {
    const q = t => supabase.from(t).select('*').eq('project_id', p.id)
    const [people, posts, dates, chat, files, links, tasks, choices, hub] = await Promise.all([
      q('exec_project_people').order('created_at'),
      q('exec_project_posts').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(200),
      q('exec_project_dates').order('starts_at'),
      q('exec_project_chat').order('created_at', { ascending: false }).limit(200),
      q('exec_project_files').order('pinned', { ascending: false }).order('created_at', { ascending: false }),
      q('exec_project_links'),
      supabase.rpc('exec_project_tasks', { p_desk: desk, p_project: p.id }),
      supabase.rpc('exec_people_choices', { p_desk: desk }),
      supabase.from('exec_project_hub').select('*').eq('project_id', p.id).maybeSingle(),
    ])
    const postIds = (posts.data || []).map(x => x.id)
    const comments = postIds.length ? await supabase.from('exec_project_comments').select('*').in('post_id', postIds).order('created_at') : { data: [] }
    const firstErr = [people, posts, dates, chat, files, links, tasks].find(r => r.error)
    if (firstErr) setErr(firstErr.error.message)
    const names = Object.fromEntries((choices.data || []).map(x => [x.id, x.full_name]))
    setH({ people: people.data || [], posts: posts.data || [], comments: comments.data || [], dates: dates.data || [], chat: (chat.data || []).reverse(), files: files.data || [],
      links: links.data || [], tasks: tasks.data || [], choices: choices.data || [], names, hub: hub.data })
  }, [p.id, desk])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const ch = supabase.channel('exec-proj-' + p.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'exec_project_chat', filter: 'project_id=eq.' + p.id }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [p.id, load])
  if (!h) return <Empty>Loading project…</Empty>
  const church = d.desk.is_church
  const status = h.hub?.status || p.status
  const nm = id => h.names[id] || 'Someone'
  const linked = kind => h.links.filter(l => l.kind === kind).map(l => l.ref_id)
  const evIds = linked('event'), tripIds = linked('trip'), calIds = linked('cal_event'), meetIds = linked('meeting')
  const L = {
    events: d.events.filter(e => evIds.includes(e.id)), trips: d.trips.filter(t => tripIds.includes(t.id)),
    cal: d.cal.filter(e => calIds.includes(e.id)), meetings: d.meetings.filter(m => meetIds.includes(m.id)),
  }
  const P = { p, d, h, tz, desk, canManage, execView, reload: load, nm, setErr, L, church, setSec }
  const secs = SECTIONS.filter(([k]) => church || k !== 'pco')
  return (
    <div>
      <button className="btn btn-ghost" onClick={back} style={{ marginBottom: 8 }}>← All projects</button>
      <div className="card" style={{ borderTop: `5px solid ${p.color || '#0089A6'}`, display: 'flex', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ minWidth: 260, flex: 1 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><h2 style={{ margin: 0, fontSize: 24, fontFamily: SERIF }}>{h.hub?.icon ? h.hub.icon + ' ' : ''}{p.name}</h2><Tag color={STATUS[status]?.[1] || '#64748b'}>{STATUS[status]?.[0]}</Tag>{!execView && (p.visible_to_exec ? <Tag color="#059669">👁 Shared with {d.desk.exec_name.split(' ').slice(0, 2).join(' ')}</Tag> : <Tag color="#64748b">🔒 Team only</Tag>)}</div>
          <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 4 }}>{h.hub?.about || p.description || 'No description yet.'}</div>
          {(h.hub?.start_date || h.hub?.end_date) && <div style={{ fontSize: 12.5, marginTop: 4 }}>{dshort(h.hub.start_date)}{h.hub.end_date ? ' – ' + dshort(h.hub.end_date) : ''}</div>}
          {h.tasks.length > 0 && (() => { const done = h.tasks.filter(t => t.status === 'done').length, wait = h.tasks.filter(t => t.status === 'blocked').length; return <div style={{ marginTop: 10, maxWidth: 520 }}>
            <div style={{ height: 8, borderRadius: 8, background: 'var(--line)' }}><div style={{ width: Math.round(done / h.tasks.length * 100) + '%', height: 8, borderRadius: 8, background: p.color || 'var(--accent)' }} /></div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 4 }}>{done} of {h.tasks.length} to-dos done{wait ? ` · ${wait} waiting on others` : ''}</div>
          </div> })()}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: -4 }}>
          {h.people.slice(0, 8).map(x => <span key={x.id} style={{ marginLeft: -6, border: '2px solid var(--card, #fff)', borderRadius: 40 }}><Avatar name={x.profile_id ? nm(x.profile_id) : x.name} color={p.color || '#0089A6'} /></span>)}
          <button className="btn btn-ghost" style={{ marginLeft: 8 }} onClick={() => setSec('people')}>{h.people.length} {h.people.length === 1 ? 'person' : 'people'}</button>
        </div>
      </div>
      {err && <div className="card" style={{ marginTop: 8, color: 'var(--danger, #dc2626)', fontSize: 13 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 4, margin: '12px 0 14px', borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
        {secs.map(([k, l]) => <button key={k} type="button" onClick={() => setSec(k)} style={{ background: 'none', border: 0, padding: '9px 12px', cursor: 'pointer', fontWeight: 600, fontSize: 13.5, color: sec === k ? 'var(--accent)' : 'var(--ink-soft)', borderBottom: sec === k ? '2px solid var(--accent)' : '2px solid transparent', whiteSpace: 'nowrap' }}>{l}</button>)}
      </div>
      {sec === 'overview' && <Overview {...P} />}
      {sec === 'board' && <Board {...P} />}
      {sec === 'todos' && <Todos {...P} />}
      {sec === 'schedule' && <Schedule {...P} />}
      {sec === 'chat' && <ProjectChat {...P} />}
      {sec === 'docs' && <Docs {...P} />}
      {sec === 'pco' && church && <Pco {...P} />}
      {sec === 'linked' && <Linked {...P} />}
      {sec === 'meetings' && <MeetingsSec {...P} />}
      {sec === 'people' && <People {...P} />}
      {sec === 'about' && <About {...P} reloadList={reloadList} />}
    </div>
  )
}

// ---------- Overview: every section as a card + activity ----------
function Overview({ p, h, tz, nm, L, church, setSec, d }) {
  const open = h.tasks.filter(t => t.status !== 'done')
  const upcoming = upcomingItems(h, L, tz).slice(0, 4)
  const activity = [
    ...h.posts.map(x => ({ at: x.created_at, who: nm(x.author_id), what: `posted “${x.title}” on the message board`, sec: 'board' })),
    ...h.comments.map(x => ({ at: x.created_at, who: nm(x.author_id), what: 'commented on a message', sec: 'board' })),
    ...h.chat.slice(-20).map(x => ({ at: x.created_at, who: nm(x.author_id), what: `said “${x.body.slice(0, 60)}${x.body.length > 60 ? '…' : ''}” in chat`, sec: 'chat' })),
    ...h.files.map(x => ({ at: x.created_at, who: nm(x.created_by), what: `added ${x.kind === 'note' ? 'a note' : x.kind === 'doc' ? 'a doc' : x.kind === 'link' ? 'a link' : 'a file'}: ${x.title}`, sec: 'docs' })),
    ...h.dates.map(x => ({ at: x.created_at, who: nm(x.created_by), what: `scheduled ${x.title}`, sec: 'schedule' })),
    ...h.tasks.map(x => ({ at: x.created_at, who: '', what: `To-do added: ${x.name}`, sec: 'todos' })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 14)
  const pco = L.events.filter(e => e.source === 'planning_center')
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2.2fr) minmax(260px, 1fr)', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 12, alignContent: 'start' }}>
        <Card title="Message board" count={h.posts.length} accent="#ef4444" onOpen={() => setSec('board')} info="Announcements, updates, questions and decisions — each with its own comment thread.">
          {h.posts.slice(0, 3).map(x => <div key={x.id} style={{ fontSize: 13, marginBottom: 6 }}><b>{x.title}</b><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{nm(x.author_id)} · {ago(x.created_at)}</div></div>)}
          {!h.posts.length && <Empty>Post the first update.</Empty>}
        </Card>
        <Card title="To-dos" count={open.length} accent="#10b981" onOpen={() => setSec('todos')} info="This project's tasks in Command Center Projects — same list Chelsea works from.">
          {open.slice(0, 4).map(t => <div key={t.id} style={{ fontSize: 13, marginBottom: 4 }}>☐ {t.name}{t.due_date ? <span style={{ color: t.due_date < todayKey() ? 'var(--danger, #dc2626)' : 'var(--ink-soft)', fontSize: 12 }}> · {dshort(t.due_date)}</span> : ''}</div>)}
          {!open.length && <Empty>Nothing open.</Empty>}
        </Card>
        <Card title="Schedule" count={upcoming.length || null} accent="#8b5cf6" onOpen={() => setSec('schedule')} info="Project dates plus linked calendar events, church events, trips and to-do due dates.">
          {upcoming.map((x, i) => <div key={i} style={{ fontSize: 13, marginBottom: 4 }}><b>{fmt(x.at, tz, { month: 'short', day: 'numeric' })}</b> {x.title}</div>)}
          {!upcoming.length && <Empty>No dates yet.</Empty>}
        </Card>
        <Card title="Chat" count={h.chat.length || null} accent="#0ea5e9" onOpen={() => setSec('chat')} info="A running conversation just for this project.">
          {h.chat.slice(-3).map(x => <div key={x.id} style={{ fontSize: 13, marginBottom: 4 }}><b>{nm(x.author_id).split(' ')[0]}:</b> {x.body.slice(0, 80)}</div>)}
          {!h.chat.length && <Empty>Start the conversation.</Empty>}
        </Card>
        <Card title="Docs & files" count={h.files.length} accent="#f59e0b" onOpen={() => setSec('docs')} info="Notes, docs, uploaded files and links for this project.">
          {h.files.slice(0, 4).map(x => <div key={x.id} style={{ fontSize: 13, marginBottom: 4 }}>{x.kind === 'file' ? '📎' : x.kind === 'link' ? '🔗' : x.kind === 'note' ? '🗒️' : '📄'} {x.title}</div>)}
          {!h.files.length && <Empty>Add notes, docs and files.</Empty>}
        </Card>
        {church && <Card title="Planning Center" count={pco.length || null} accent="#2563eb" onOpen={() => setSec('pco')} info="Church events, rooms and registrations from Planning Center linked to this project.">
          {pco.slice(0, 3).map(e => <div key={e.id} style={{ fontSize: 13, marginBottom: 4 }}><b>{fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })}</b> {e.title}{e.rooms?.length ? <span style={{ color: 'var(--ink-soft)' }}> · {e.rooms.join(', ')}</span> : ''}</div>)}
          {!pco.length && <Empty>Link the church events for this project.</Empty>}
        </Card>}
        <Card title="Trips & events" count={(L.trips.length + L.events.filter(e => e.source !== 'planning_center').length) || null} accent="#0089A6" onOpen={() => setSec('linked')} info="Trips (flights, hotels, cars, rides) and ticketed events tied to this project.">
          {L.trips.slice(0, 2).map(t => <div key={t.id} style={{ fontSize: 13, marginBottom: 4 }}>✈️ {t.title} · {t.destination}</div>)}
          {L.events.filter(e => e.source !== 'planning_center').slice(0, 2).map(e => <div key={e.id} style={{ fontSize: 13, marginBottom: 4 }}>🎟️ {e.title}</div>)}
          {!L.trips.length && !L.events.some(e => e.source !== 'planning_center') && <Empty>Link a trip or event.</Empty>}
        </Card>
        <Card title="Meetings" count={L.meetings.length || null} accent="#64748b" onOpen={() => setSec('meetings')} info="Meeting recaps (summary, decisions) linked to this project.">
          {L.meetings.slice(0, 3).map(m => <div key={m.id} style={{ fontSize: 13, marginBottom: 4 }}>🎙️ {m.title}</div>)}
          {!L.meetings.length && <Empty>Link meeting recaps.</Empty>}
        </Card>
      </div>
      <div className="card" style={{ alignSelf: 'start' }}>
        <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 8 }}>Latest activity<Info text="Everything that happened in this project, newest first." /></div>
        {activity.map((a, i) => <div key={i} onClick={() => setSec(a.sec)} style={{ fontSize: 12.5, padding: '7px 0', borderBottom: '1px solid var(--line)', cursor: 'pointer' }}>{a.who && <b>{a.who} </b>}{a.what}<div style={{ color: 'var(--ink-faint)', fontSize: 11.5 }}>{ago(a.at)}</div></div>)}
        {!activity.length && <Empty>Nothing yet.</Empty>}
        {d.desk.client_id && <Link to={`/projects`} style={{ fontSize: 12.5, display: 'inline-block', marginTop: 8 }}>Open in Command Center Projects ↗</Link>}
      </div>
    </div>
  )
}
function upcomingItems(h, L, tz) {
  const now = Date.now() - 12 * 36e5
  const items = [
    ...h.dates.map(x => ({ at: x.starts_at, title: x.title, kind: 'date', loc: x.location, id: x.id, notes: x.notes, all_day: x.all_day })),
    ...L.cal.map(x => ({ at: x.start_at, title: x.title, kind: 'calendar', loc: x.location })),
    ...L.events.map(x => ({ at: x.starts_at, title: x.title, kind: x.source === 'planning_center' ? 'church' : 'event', loc: x.location })),
    ...L.trips.filter(t => t.start_date).map(t => ({ at: t.start_date + 'T12:00:00Z', title: `Trip: ${t.title} (${t.destination || ''})`, kind: 'trip', all_day: true })),
    ...h.tasks.filter(t => t.due_date && t.status !== 'done').map(t => ({ at: t.due_date + 'T12:00:00Z', title: `Due: ${t.name}`, kind: 'todo', all_day: true })),
  ]
  void tz
  return items.filter(x => x.at && new Date(x.at) >= now).sort((a, b) => new Date(a.at) - new Date(b.at))
}

// ---------- Message board ----------
function Board({ p, d, h, nm, reload, setErr, canManage }) {
  const [f, setF] = useState(null)
  const [open, setOpen] = useState(null)
  const [reply, setReply] = useState('')
  const people = useDeskPeople(d.desk.id)
  const [me, setMe] = useState(null)
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMe(data?.user?.id || null)) }, [])
  // @mentions on the board (Becky 12/10): mentioned people get a notification that opens this message board
  async function post() {
    if (!f.title.trim()) return
    const { error } = await supabase.from('exec_project_posts').insert({ project_id: p.id, desk_id: d.desk.id, title: f.title.trim(), body: f.body, category: f.category, mentions: findMentions(f.title + ' ' + f.body, people) })
    if (error) setErr(error.message); else { setF(null); reload() }
  }
  async function comment(post) {
    if (!reply.trim()) return
    const { error } = await supabase.from('exec_project_comments').insert({ post_id: post.id, desk_id: d.desk.id, body: reply.trim(), mentions: findMentions(reply, people) })
    if (error) setErr(error.message); else { setReply(''); reload() }
  }
  async function pin(x) { await supabase.from('exec_project_posts').update({ pinned: !x.pinned }).eq('id', x.id); reload() }
  async function del(x) { if (!window.confirm('Delete this message and its comments?')) return; await supabase.from('exec_project_posts').delete().eq('id', x.id); reload() }
  return (
    <div>
      {!f ? <button className="btn btn-primary" onClick={() => setF({ title: '', body: '', category: 'update' })}>+ New message</button> :
        <div className="card" style={{ display: 'grid', gap: 8, maxWidth: 760 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{Object.entries(CAT).map(([k, [l, c]]) => <button key={k} type="button" className="btn btn-ghost" onClick={() => setF({ ...f, category: k })} style={{ outline: f.category === k ? `2px solid ${c}` : 'none' }}>{l}</button>)}</div>
          <input className="field" placeholder="Title" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
          <MentionInput rows={6} enterSends={false} below value={f.body} onChange={v => setF({ ...f, body: v })} onSend={() => {}} people={people} placeholder="Write it out… type @ to mention someone (they get a notification)" />
          <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={post}>Post</button><button className="btn btn-ghost" onClick={() => setF(null)}>Cancel</button></div>
        </div>}
      <div style={{ marginTop: 14, display: 'grid', gap: 10 }}>
        {h.posts.map(x => {
          const cs = h.comments.filter(c => c.post_id === x.id)
          return (
            <div key={x.id} className="card">
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <Avatar name={nm(x.author_id)} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{x.pinned && <span title="Pinned">📌</span>}<Tag color={CAT[x.category][1]}>{CAT[x.category][0]}</Tag><b style={{ fontSize: 15 }}>{x.title}</b></div>
                  <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{nm(x.author_id)} · {ago(x.created_at)}</div>
                  {x.body && <div style={{ fontSize: 13.5, lineHeight: 1.55, marginTop: 8, whiteSpace: 'pre-wrap' }}><MessageBody text={x.body} people={people} me={me} /></div>}
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <button className="btn btn-ghost" onClick={() => setOpen(open === x.id ? null : x.id)}>💬 {cs.length} comment{cs.length === 1 ? '' : 's'}</button>
                    {canManage && <button className="btn btn-ghost" onClick={() => pin(x)}>{x.pinned ? 'Unpin' : 'Pin'}</button>}
                    <button className="btn btn-ghost" onClick={() => del(x)}>Delete</button>
                  </div>
                  {open === x.id && <div style={{ marginTop: 8, paddingLeft: 12, borderLeft: '2px solid var(--line)' }}>
                    {cs.map(c => <div key={c.id} style={{ fontSize: 13, padding: '6px 0' }}><b>{nm(c.author_id)}</b> <span style={{ color: 'var(--ink-faint)', fontSize: 11.5 }}>{ago(c.created_at)}</span><div style={{ whiteSpace: 'pre-wrap' }}><MessageBody text={c.body} people={people} me={me} /></div></div>)}
                    <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'flex-end' }}><MentionInput rows={1} value={reply} onChange={setReply} onSend={() => comment(x)} people={people} placeholder="Add a comment (@ to mention, Enter to send)" /><button className="btn btn-primary" onClick={() => comment(x)}>Reply</button></div>
                  </div>}
                </div>
              </div>
            </div>
          )
        })}
        {!h.posts.length && <Empty>No messages yet. Use the board for announcements, updates, questions and decisions everyone should see.</Empty>}
      </div>
    </div>
  )
}

// ---------- To-dos ----------
function Todos({ p, d, h, reload, setErr, execView, canManage }) {
  const [f, setF] = useState({ name: '', due: '', who: '' })
  const [showDone, setShowDone] = useState(false)
  async function add() {
    if (!f.name.trim()) return
    const { error } = await supabase.rpc('exec_task_add', { p_desk: d.desk.id, p_project: p.id, p_name: f.name, p_due: f.due || null, p_assignee: f.who || null })
    if (error) setErr(error.message); else { setF({ name: '', due: '', who: '' }); reload() }
  }
  async function toggle(t) {
    const { error } = await supabase.rpc('exec_task_set_status', { p_desk: d.desk.id, p_task: t.id, p_status: t.status === 'done' ? 'todo' : 'done' })
    if (error) setErr(error.message); else reload()
  }
  async function share(t) {
    const { error } = await supabase.rpc('exec_task_share', { p_desk: d.desk.id, p_task: t.id, p_shared: !t.shared })
    if (error) setErr(error.message); else reload()
  }
  const open = h.tasks.filter(t => t.status !== 'done'), done = h.tasks.filter(t => t.status === 'done')
  return (
    <div>
      {!execView && <div className="card" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <input className="field" style={{ flex: 2, minWidth: 220 }} placeholder="Add a to-do…" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} onKeyDown={e => e.key === 'Enter' && add()} />
        <select className="field" value={f.who} onChange={e => setF({ ...f, who: e.target.value })}><option value="">Unassigned</option>{h.choices.map(c => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select>
        <input className="field" type="date" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} />
        <button className="btn btn-primary" onClick={add}>Add</button>
      </div>}
      <div className="card" style={{ padding: '4px 14px' }}>
        {open.map(t => <TodoRow key={t.id} t={t} toggle={toggle} execView={execView} share={canManage && p.visible_to_exec !== undefined ? () => share(t) : null} />)}
        {!open.length && <Empty>Nothing open.</Empty>}
      </div>
      {done.length > 0 && <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={() => setShowDone(v => !v)}>{showDone ? 'Hide' : 'Show'} {done.length} done (last 30 days)</button>}
      {showDone && <div className="card" style={{ padding: '4px 14px', marginTop: 8, opacity: .75 }}>{done.map(t => <TodoRow key={t.id} t={t} toggle={toggle} execView={execView} />)}</div>}
      {!execView && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 10 }}>These are the same tasks as in Command Center Projects — recurring tasks, comments and files are managed there. <Link to="/projects">Open Projects ↗</Link></div>}
    </div>
  )
}
function TodoRow({ t, toggle, execView, share }) {
  const late = t.due_date && t.due_date < todayKey() && t.status !== 'done'
  const SS = { 'In progress': '#0089A6', 'Waiting on others': '#f59e0b', Done: '#059669' }
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
      {execView ? <span style={{ width: 18, textAlign: 'center', color: t.status === 'done' ? '#059669' : 'var(--ink-faint)' }}>{t.status === 'done' ? '✓' : '•'}</span> : <input type="checkbox" checked={t.status === 'done'} onChange={() => toggle(t)} style={{ width: 18, height: 18 }} />}
      {execView ? <span style={{ flex: 1, fontSize: 13.5, textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.name}</span> : <Link to={`/projects?task=${t.id}`} style={{ flex: 1, fontSize: 13.5, color: 'var(--ink)', textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.name}</Link>}
      <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{execView ? 'Team' : (t.assignees || []).join(', ')}</span>
      <Tag color={SS[t.simple_status] || '#64748b'}>{t.simple_status}</Tag>
      {share && <button className="btn btn-ghost" style={{ fontSize: 12 }} onClick={share} title={t.shared ? 'The executive sees this — click to hide' : 'Hidden from the executive — click to share'}>{t.shared ? '👁' : '🔒'}</button>}
      <span style={{ fontSize: 12, width: 56, textAlign: 'right', color: late ? 'var(--danger, #dc2626)' : 'var(--ink-soft)' }}>{dshort(t.due_date)}</span>
    </div>
  )
}

// ---------- Schedule ----------
function Schedule({ p, d, h, L, tz, reload, setErr }) {
  const [f, setF] = useState(null)
  const items = upcomingItems(h, L, tz)
  const KIND = { date: ['Project date', '#8b5cf6'], calendar: ['Calendar', '#0089A6'], church: ['Planning Center', '#2563eb'], event: ['Event', '#10b981'], trip: ['Trip', '#0ea5e9'], todo: ['To-do due', '#f59e0b'] }
  async function save() {
    if (!f.title || !f.starts_at) return
    const { error } = await supabase.from('exec_project_dates').insert({ project_id: p.id, desk_id: d.desk.id, title: f.title, starts_at: new Date(f.starts_at).toISOString(), ends_at: f.ends_at ? new Date(f.ends_at).toISOString() : null, location: f.location || null, notes: f.notes || null })
    if (error) setErr(error.message); else { setF(null); reload() }
  }
  async function del(id) { await supabase.from('exec_project_dates').delete().eq('id', id); reload() }
  const byDay = items.reduce((m, x) => { const k = fmt(x.at, x.all_day ? 'UTC' : tz, { weekday: 'long', month: 'long', day: 'numeric' }); (m[k] = m[k] || []).push(x); return m }, {})
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={() => setF(f ? null : { title: '', starts_at: '', ends_at: '', location: '', notes: '' })}>+ Add a date</button>
        <span style={{ fontSize: 12.5, color: 'var(--ink-soft)', alignSelf: 'center' }}>Calendar events, church events and trips appear here when you link them under Trips & events or Planning Center.</span>
      </div>
      {f && <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, marginBottom: 12 }}>
        <input className="field" placeholder="What (e.g. Rehearsal, Elder vote)" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
        <input className="field" type="datetime-local" value={f.starts_at} onChange={e => setF({ ...f, starts_at: e.target.value })} />
        <input className="field" type="datetime-local" value={f.ends_at} onChange={e => setF({ ...f, ends_at: e.target.value })} />
        <input className="field" placeholder="Where" value={f.location} onChange={e => setF({ ...f, location: e.target.value })} />
        <input className="field" placeholder="Notes" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} />
        <button className="btn btn-primary" onClick={save}>Save</button>
      </div>}
      <div className="card" style={{ padding: '4px 14px' }}>
        {Object.entries(byDay).map(([day, xs]) => <div key={day} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
          <div style={{ fontWeight: 700, fontSize: 13 }}>{day}</div>
          {xs.map((x, i) => <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, marginTop: 5 }}>
            <span style={{ width: 72, color: 'var(--ink-soft)' }}>{x.all_day ? 'All day' : fmt(x.at, tz, { hour: 'numeric', minute: '2-digit' })}</span>
            <span style={{ flex: 1 }}>{x.title}{x.loc ? <span style={{ color: 'var(--ink-soft)' }}> · {x.loc}</span> : ''}{x.notes ? <span style={{ color: 'var(--ink-soft)' }}> · {x.notes}</span> : ''}</span>
            <Tag color={KIND[x.kind][1]}>{KIND[x.kind][0]}</Tag>
            {x.kind === 'date' && <button className="btn btn-ghost" onClick={() => del(x.id)}>✕</button>}
          </div>)}
        </div>)}
        {!items.length && <Empty>Nothing on the schedule yet.</Empty>}
      </div>
    </div>
  )
}

// ---------- Chat (with @mentions) ----------
function ProjectChat({ p, d, h, nm, reload, setErr }) {
  const [msg, setMsg] = useState('')
  const [me, setMe] = useState(null)
  const people = useDeskPeople(d.desk.id)
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMe(data?.user?.id || null)) }, [])
  async function send() {
    const body = msg.trim(); if (!body) return
    setMsg('')
    const { error } = await supabase.from('exec_project_chat').insert({ project_id: p.id, desk_id: d.desk.id, body, mentions: findMentions(body, people) })
    if (error) { setErr(error.message); setMsg(body) } else reload()
  }
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', height: 560 }}>
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
        {h.chat.map(x => {
          const mine = x.author_id === me
          return <div key={x.id} style={{ display: 'flex', gap: 8, flexDirection: mine ? 'row-reverse' : 'row', alignItems: 'flex-end' }}>
            {!mine && <Avatar name={nm(x.author_id)} size={26} color={p.color || '#0089A6'} />}
            <div style={{ maxWidth: '72%', background: mine ? 'var(--accent)' : 'var(--bg-soft, #f1f5f9)', color: mine ? '#fff' : 'var(--ink)', padding: '7px 11px', borderRadius: 12, fontSize: 13.5, whiteSpace: 'pre-wrap' }}>
              {!mine && <div style={{ fontSize: 11.5, fontWeight: 700, opacity: .8 }}>{nm(x.author_id)}</div>}<MessageBody text={x.body} people={people} me={me} />
              <div style={{ fontSize: 10.5, opacity: .65, marginTop: 2 }}>{ago(x.created_at)}</div>
            </div>
          </div>
        })}
        {!h.chat.length && <Empty>No messages yet. This chat is just for {p.name}. Type @ to mention someone — they get a notification.</Empty>}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 10, alignItems: 'flex-end' }}>
        <MentionInput value={msg} onChange={setMsg} onSend={send} people={people} placeholder={`Message ${p.name}… (@ to mention, Enter to send)`} />
        <button className="btn btn-primary" onClick={send}>Send</button>
      </div>
    </div>
  )
}

// ---------- Docs & files ----------
function Docs({ p, d, h, nm, reload, setErr }) {
  const [mode, setMode] = useState(null)
  const [f, setF] = useState({ title: '', body: '', url: '' })
  const [openDoc, setOpenDoc] = useState(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('')
  async function saveText(kind) {
    if (!f.title.trim()) return
    const row = { project_id: p.id, desk_id: d.desk.id, kind, title: f.title.trim(), body: kind === 'link' ? null : f.body, url: kind === 'link' ? f.url : null }
    const { error } = await supabase.from('exec_project_files').insert(row)
    if (error) setErr(error.message); else { setMode(null); setF({ title: '', body: '', url: '' }); reload() }
  }
  async function upload(files) {
    setBusy(true)
    for (const file of files) {
      const path = `${d.desk.id}/${p.id}/${Date.now()}-${file.name.replace(/[^\w.\- ]+/g, '_')}`
      const up = await supabase.storage.from('exec-files').upload(path, file, { contentType: file.type || undefined })
      if (up.error) { setErr(up.error.message); continue }
      await supabase.from('exec_project_files').insert({ project_id: p.id, desk_id: d.desk.id, kind: 'file', title: file.name, storage_path: path, file_type: file.type, file_size: file.size })
    }
    setBusy(false); reload()
  }
  async function openFile(x) {
    const { data, error } = await supabase.storage.from('exec-files').createSignedUrl(x.storage_path, 300)
    if (error) setErr(error.message); else window.open(data.signedUrl, '_blank', 'noopener')
  }
  async function del(x) {
    if (!window.confirm(`Delete ${x.title}?`)) return
    if (x.storage_path) await supabase.storage.from('exec-files').remove([x.storage_path])
    await supabase.from('exec_project_files').delete().eq('id', x.id); reload()
  }
  async function saveDoc(x, body) { await supabase.from('exec_project_files').update({ body, updated_at: new Date().toISOString() }).eq('id', x.id); reload() }
  async function pin(x) { await supabase.from('exec_project_files').update({ pinned: !x.pinned }).eq('id', x.id); reload() }
  const list = h.files.filter(x => !filter || x.kind === filter)
  const doc = openDoc && h.files.find(x => x.id === openDoc)
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
        <button className="btn btn-primary" onClick={() => setMode(mode === 'note' ? null : 'note')}>+ Note</button>
        <button className="btn btn-primary" onClick={() => setMode(mode === 'doc' ? null : 'doc')}>+ Doc</button>
        <label className="btn btn-primary" style={{ cursor: 'pointer' }}>{busy ? 'Uploading…' : '+ Upload files'}<input type="file" multiple hidden onChange={e => upload([...e.target.files])} /></label>
        <button className="btn btn-primary" onClick={() => setMode(mode === 'link' ? null : 'link')}>+ Link</button>
        <select className="field" style={{ marginLeft: 'auto' }} value={filter} onChange={e => setFilter(e.target.value)}><option value="">Everything</option><option value="note">Notes</option><option value="doc">Docs</option><option value="file">Files</option><option value="link">Links</option></select>
      </div>
      {mode && <div className="card" style={{ display: 'grid', gap: 8, marginBottom: 12, maxWidth: 760 }}>
        <input className="field" placeholder={mode === 'link' ? 'Name (e.g. Google Drive photos, Sermon notes)' : 'Title'} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
        {mode === 'link' ? <input className="field" placeholder="https://…" value={f.url} onChange={e => setF({ ...f, url: e.target.value })} /> :
          <textarea className="field" rows={mode === 'doc' ? 10 : 4} placeholder={mode === 'note' ? 'Quick note…' : 'Write the doc…'} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} />}
        <div><button className="btn btn-primary" onClick={() => saveText(mode)}>Save</button></div>
      </div>}
      {doc && <DocEditor key={doc.id} x={doc} nm={nm} close={() => setOpenDoc(null)} save={saveDoc} />}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
        {list.map(x => (
          <div key={x.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ fontSize: 20 }}>{x.kind === 'file' ? '📎' : x.kind === 'link' ? '🔗' : x.kind === 'note' ? '🗒️' : '📄'}</span><b style={{ fontSize: 13.5, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{x.pinned ? '📌 ' : ''}{x.title}</b></div>
            {x.kind === 'note' && <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>{x.body}</div>}
            {x.kind === 'doc' && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{x.body}</div>}
            <div style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>{nm(x.created_by)} · {ago(x.updated_at || x.created_at)}{x.file_size ? ` · ${Math.max(1, Math.round(x.file_size / 1024))} KB` : ''}</div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {x.kind === 'file' && <button className="btn btn-ghost" onClick={() => openFile(x)}>Open</button>}
              {x.kind === 'link' && /^https?:\/\//.test(x.url || '') && <a className="btn btn-ghost" href={x.url} target="_blank" rel="noreferrer">Open ↗</a>}
              {x.kind === 'doc' && <button className="btn btn-ghost" onClick={() => setOpenDoc(x.id)}>Open</button>}
              <button className="btn btn-ghost" onClick={() => pin(x)}>{x.pinned ? 'Unpin' : 'Pin'}</button>
              <button className="btn btn-ghost" onClick={() => del(x)}>Delete</button>
            </div>
          </div>
        ))}
      </div>
      {!list.length && <Empty>Nothing here yet — add notes, docs (agendas, run-of-show, sermon notes), files or links (a Google Drive photo folder, Canva designs).</Empty>}
    </div>
  )
}
function DocEditor({ x, nm, close, save }) {
  const [body, setBody] = useState(x.body || '')
  const [saved, setSaved] = useState(false)
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b style={{ fontSize: 16 }}>📄 {x.title}</b><button className="btn btn-ghost" onClick={close}>✕</button></div>
      <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 6 }}>Started by {nm(x.created_by)} · last edited {ago(x.updated_at)}</div>
      <textarea className="field" rows={16} style={{ width: '100%', lineHeight: 1.55 }} value={body} onChange={e => { setBody(e.target.value); setSaved(false) }} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}><button className="btn btn-primary" onClick={async () => { await save(x, body); setSaved(true) }}>Save</button>{saved && <span style={{ fontSize: 12.5, color: 'var(--ok, #059669)' }}>Saved</span>}</div>
    </div>
  )
}

// ---------- Planning Center ----------
function Pco({ p, d, h, L, tz, reload, setErr, canManage }) {
  const pcoConn = d.conns.find(c => c.provider === 'planning_center')
  const linked = L.events.filter(e => e.source === 'planning_center')
  const choices = d.events.filter(e => e.source === 'planning_center' && !linked.some(x => x.id === e.id))
  return (
    <div>
      {!pcoConn && <div className="card" style={{ marginBottom: 12 }}>Connect Planning Center in Executive Desk → Settings to pick the church events, rooms and registrations for this project.<Awaiting>a Planning Center Personal Access Token</Awaiting></div>}
      <div className="card" style={{ marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {canManage && <LinkPicker label="Link a Planning Center event…" options={choices.map(e => [e.id, `${fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })} · ${e.title}`])} onPick={id => linkRef(p, d, 'event', id, reload, setErr)} />}
        <a className="btn btn-ghost" href="https://calendar.planningcenteronline.com" target="_blank" rel="noreferrer">Open Planning Center Calendar ↗</a>
        <a className="btn btn-ghost" href="https://registrations.planningcenteronline.com" target="_blank" rel="noreferrer">Registrations ↗</a>
        <a className="btn btn-ghost" href="https://people.planningcenteronline.com" target="_blank" rel="noreferrer">People ↗</a>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
        {linked.map(e => <div key={e.id} className="card" style={{ borderTop: '3px solid #2563eb' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{e.title}</b>{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'event', e.id, reload)}>Unlink</button>}</div>
          <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{fmt(e.starts_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{e.location ? ' · ' + e.location : ''}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
            <div><div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Rooms booked<Info text="Rooms reserved for this event in Planning Center Calendar." /></div><div style={{ fontSize: 13.5, fontWeight: 600 }}>{e.rooms?.length ? e.rooms.join(', ') : '—'}</div></div>
            <div><div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Registered<Info text="People signed up (Planning Center Registrations), out of capacity when one is set." /></div><div style={{ fontSize: 13.5, fontWeight: 600 }}>{e.registrations != null ? `${e.registrations}${e.capacity ? ' / ' + e.capacity : ''}` : '—'}</div></div>
          </div>
          {e.url && <a href={e.url} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, display: 'inline-block', marginTop: 8 }}>Church Center page ↗</a>}
        </div>)}
      </div>
      {!linked.length && <Empty>No Planning Center events linked yet.</Empty>}
      <div className="card" style={{ marginTop: 12, fontSize: 13 }}>Creating events, booking rooms and opening registrations from inside this project is next — today they're made in Planning Center and show here once linked.<Awaiting>Planning Center write access (create events, book rooms) from Executive Desk</Awaiting></div>
    </div>
  )
}

// ---------- Trips & events ----------
function Linked({ p, d, L, tz, reload, setErr, canManage }) {
  const tripOpts = d.trips.filter(t => !L.trips.some(x => x.id === t.id)).map(t => [t.id, `${t.title} · ${t.destination || ''}`])
  const evOpts = d.events.filter(e => e.source !== 'planning_center' && !L.events.some(x => x.id === e.id)).map(e => [e.id, `${fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })} · ${e.title}`])
  const calOpts = d.cal.filter(e => !L.cal.some(x => x.id === e.id)).map(e => [e.id, `${fmt(e.start_at, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${e.title}`])
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}><b>Trips</b>{canManage && <LinkPicker label="Link a trip…" options={tripOpts} onPick={id => linkRef(p, d, 'trip', id, reload, setErr)} />}</div>
        {L.trips.map(t => {
          const items = d.items.filter(i => i.trip_id === t.id)
          return <div key={t.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>✈️ {t.title} · {t.destination}</b>{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'trip', t.id, reload)}>Unlink</button>}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{dshort(t.start_date)}{t.end_date ? ' – ' + dshort(t.end_date) : ''}{t.purpose ? ' · ' + t.purpose : ''}</div>
            {items.map(i => <div key={i.id} style={{ fontSize: 12.5, marginTop: 3 }}>{{ flight: '✈️', hotel: '🏨', car: '🚗', ride: '🚕' }[i.kind] || '📌'} {i.vendor}{i.details?.flight ? ' ' + i.details.flight : ''}{i.details?.from ? ` ${i.details.from} → ${i.details.to}` : ''}{i.confirmation ? ' · #' + i.confirmation : ''} · {fmt(i.start_at, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>)}
          </div>
        })}
        {!L.trips.length && <Empty>No trips linked. Trips (with their flights, hotels, cars and rides) come from the Travel tab.</Empty>}
      </div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}><b>Events (Ticket Tailor and others)</b>{canManage && <LinkPicker label="Link an event…" options={evOpts} onPick={id => linkRef(p, d, 'event', id, reload, setErr)} />}</div>
        {L.events.filter(e => e.source !== 'planning_center').map(e => <div key={e.id} style={{ display: 'flex', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}><span style={{ flex: 1 }}>🎟️ <b>{e.title}</b> · {fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })}</span>{e.tickets_sold != null && <span>{e.tickets_sold}{e.capacity ? '/' + e.capacity : ''} sold</span>}{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'event', e.id, reload)}>Unlink</button>}</div>)}
        {!L.events.some(e => e.source !== 'planning_center') && <Empty>No events linked.</Empty>}
      </div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}><b>Calendar events</b>{canManage && <LinkPicker label="Link a calendar event…" options={calOpts} onPick={id => linkRef(p, d, 'cal_event', id, reload, setErr)} />}</div>
        {L.cal.map(e => <div key={e.id} style={{ display: 'flex', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}><span style={{ flex: 1 }}>📅 {fmt(e.start_at, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {e.title}</span>{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'cal_event', e.id, reload)}>Unlink</button>}</div>)}
        {!L.cal.length && <Empty>No calendar events linked.</Empty>}
      </div>
    </div>
  )
}

// ---------- Meetings ----------
function MeetingsSec({ p, d, L, tz, reload, setErr, canManage }) {
  const opts = d.meetings.filter(m => !L.meetings.some(x => x.id === m.id)).map(m => [m.id, `${fmt(m.started_at || m.meeting_date, tz, { month: 'short', day: 'numeric' })} · ${m.title}`])
  return (
    <div>
      {canManage && <div style={{ marginBottom: 12 }}><LinkPicker label="Link a meeting recap…" options={opts} onPick={id => linkRef(p, d, 'meeting', id, reload, setErr)} /></div>}
      {L.meetings.map(m => <div key={m.id} className="card" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><Link to={`/meetings?meeting=${m.id}`} style={{ fontWeight: 700 }}>{m.title}</Link><span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{fmt(m.started_at || m.meeting_date, tz, { month: 'short', day: 'numeric', year: 'numeric' })}{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'meeting', m.id, reload)}>Unlink</button>}</span></div>
        {m.summary && <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>{String(m.summary).slice(0, 500)}</div>}
        {(m.decisions || []).length > 0 && <div style={{ fontSize: 13, marginTop: 6 }}><b>Decisions:</b> {(m.decisions || []).slice(0, 5).map(x => typeof x === 'string' ? x : x.text || x.decision).join(' · ')}</div>}
      </div>)}
      {!L.meetings.length && <Empty>No meetings linked. Recaps from the notetaker for this desk's client can be linked here.</Empty>}
    </div>
  )
}

// ---------- People ----------
function People({ p, d, h, nm, reload, setErr, canManage }) {
  const [f, setF] = useState({ who: '', name: '', email: '', role: '' })
  async function add() {
    const row = f.who ? { profile_id: f.who, role: f.role || null } : { name: f.name.trim(), email: f.email.trim() || null, role: f.role || null }
    if (!f.who && !row.name) return
    const { error } = await supabase.from('exec_project_people').insert({ ...row, project_id: p.id, desk_id: d.desk.id })
    if (error) setErr(error.message.includes('duplicate') ? 'That person is already on this project.' : error.message); else { setF({ who: '', name: '', email: '', role: '' }); reload() }
  }
  async function remove(x) { await supabase.from('exec_project_people').delete().eq('id', x.id); reload() }
  return (
    <div>
      <div className="card" style={{ padding: '4px 14px', marginBottom: 12 }}>
        {h.people.map(x => {
          const name = x.profile_id ? nm(x.profile_id) : x.name
          return <div key={x.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
            <Avatar name={name} color={p.color || '#0089A6'} />
            <div style={{ flex: 1 }}><b style={{ fontSize: 13.5 }}>{name}</b><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{x.role || (x.profile_id ? 'Command Center login' : 'No login')}{x.email ? ' · ' + x.email : ''}</div></div>
            {canManage && <button className="btn btn-ghost" onClick={() => remove(x)}>Remove</button>}
          </div>
        })}
        {!h.people.length && <Empty>No one on this project yet.</Empty>}
      </div>
      {canManage && <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
        <select className="field" value={f.who} onChange={e => setF({ ...f, who: e.target.value })}><option value="">Someone without a login…</option>{h.choices.filter(c => !h.people.some(x => x.profile_id === c.id)).map(c => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select>
        {!f.who && <input className="field" placeholder="Name (e.g. Lauren, an elder)" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />}
        {!f.who && <input className="field" placeholder="Email (optional)" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} />}
        <input className="field" placeholder="Role on this project (e.g. Lead, Volunteer)" value={f.role} onChange={e => setF({ ...f, role: e.target.value })} />
        <button className="btn btn-primary" onClick={add}>Add person</button>
      </div>}
      <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 10 }}>People without a login are listed for reference. To let someone open the project, add them to the desk in Settings → People with access.</div>
    </div>
  )
}

// ---------- About ----------
function About({ p, d, h, reload, reloadList, setErr, canManage }) {
  const hub = h.hub || {}
  const [f, setF] = useState({ visible_to_exec: p.visible_to_exec !== false, name: p.name, description: p.description || '', color: p.color || COLORS[0], status: hub.status || 'active', start_date: hub.start_date || '', end_date: hub.end_date || '', about: hub.about || '', icon: hub.icon || '' })
  const [saved, setSaved] = useState(false)
  async function save() {
    const a = await supabase.rpc('exec_project_update', { p_desk: d.desk.id, p_project: p.id, p_name: f.name, p_description: f.description || null, p_color: f.color })
    const b = await supabase.from('exec_project_hub').upsert({ project_id: p.id, desk_id: d.desk.id, status: f.status, visible_to_exec: f.visible_to_exec, start_date: f.start_date || null, end_date: f.end_date || null, about: f.about || null, icon: f.icon || null, updated_at: new Date().toISOString() })
    const e = a.error || b.error
    if (e) setErr(e.message); else { setSaved(true); reload(); reloadList() }
  }
  if (!canManage) return <div className="card" style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.55 }}>{hub.about || p.description || 'No description yet.'}</div>
  return (
    <div className="card" style={{ display: 'grid', gap: 10, maxWidth: 820 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '80px 1fr', gap: 8 }}><input className="field" placeholder="Icon" value={f.icon} onChange={e => setF({ ...f, icon: e.target.value.slice(0, 4) })} /><input className="field" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></div>
      <input className="field" placeholder="One-line description" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} />
      <textarea className="field" rows={7} placeholder="What this project is about: the goal, what success looks like, anything everyone should know." value={f.about} onChange={e => setF({ ...f, about: e.target.value })} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
        <select className="field" value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        <input className="field" type="date" value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value })} title="Start" />
        <input className="field" type="date" value={f.end_date} onChange={e => setF({ ...f, end_date: e.target.value })} title="End" />
      </div>
      <div style={{ display: 'flex', gap: 6 }}>{COLORS.map(c => <button key={c} type="button" onClick={() => setF({ ...f, color: c })} style={{ width: 22, height: 22, borderRadius: 22, background: c, border: f.color === c ? '3px solid var(--ink)' : '0', cursor: 'pointer' }} />)}</div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}><input type="checkbox" checked={f.visible_to_exec} onChange={e => setF({ ...f, visible_to_exec: e.target.checked })} /> Share this project with {d.desk.exec_name} (he sees its board, schedule, chat, files and to-dos). Off = team only.</label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><button className="btn btn-primary" onClick={save}>Save</button>{saved && <span style={{ fontSize: 12.5, color: 'var(--ok, #059669)' }}>Saved</span>}</div>
    </div>
  )
}

// ---------- shared ----------
function LinkPicker({ label, options, onPick }) {
  return <select className="field" value="" onChange={e => e.target.value && onPick(e.target.value)} disabled={!options.length}>
    <option value="">{options.length ? label : label.replace('…', '') + ' (none to link)'}</option>
    {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
  </select>
}
async function linkRef(p, d, kind, id, reload, setErr) {
  const { error } = await supabase.from('exec_project_links').insert({ project_id: p.id, desk_id: d.desk.id, kind, ref_id: id })
  if (error) setErr(error.message); else reload()
}
async function unlink(p, kind, id, reload) {
  await supabase.from('exec_project_links').delete().eq('project_id', p.id).eq('kind', kind).eq('ref_id', id)
  reload()
}
