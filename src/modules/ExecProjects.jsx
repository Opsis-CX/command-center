// ============================================================
// EXECUTIVE DESK · PROJECTS (Becky 12/10) — Basecamp-style project hubs: everything for one project in one place.
//   Projects home → a card per project (status, open to-dos, people, what's new), or "All to-dos"
//   A project    → Overview (every section as a card + activity) · Message board · To-dos · Schedule · Chat ·
//                  Docs & files · Planning Center (church desks) · Trips & events · Meetings · People · About
// Sits on Command Center projects for the desk's client (tasks stay one system). Data: exec_project_* (RLS _exec_ok),
// RPCs exec_projects / exec_project_create / exec_project_update / exec_project_tasks / exec_task_add / exec_task_set_status /
// exec_people_choices. Files: private bucket exec-files at <desk>/<project>/<file>.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { MentionInput, MessageBody, RichBody, FormatBar, findMentions, useDeskPeople } from './ExecChat'
import { Awaiting, SetupOnly, TZS, zoned, wallOf, timeWithZone, tzAbbr, mapsUrl, tripBookings, flightOf } from './execDeskKit'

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
const Avatar = ({ name, size = 28, color = '#0089A6' }) => <span title={name} style={{ width: size, height: size, borderRadius: size, background: color + '26', color, fontWeight: 800, fontSize: size * 0.38, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: `0 0 ${size}px` }}>{initials(name)}</span>
// The whole tile opens its section (Becky 12/10) — no separate Open button.
const Card = ({ title, info, count, onOpen, children, accent }) => (
  <div role="button" tabIndex={0} className="card exec-tile" onClick={onOpen} onKeyDown={e => e.key === 'Enter' && onOpen()} style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: `3px solid ${accent || 'var(--accent)'}`, minHeight: 160, cursor: 'pointer' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <span style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 15.5, color: 'var(--ink)' }}>{title}{count != null ? <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}> · {count}</span> : null}</span>
      {info && <Info text={info} />}
    </div>
    <div style={{ flex: 1 }}>{children}</div>
  </div>
)
const SERIF = 'inherit'   // one font across the platform (Becky 12/10)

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
        {share && <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={share} title={p.visible_to_exec ? 'Shared with the executive — click to make team-only' : 'Team only — click to share with the executive'}>{p.visible_to_exec ? '👥 Shared' : '🔒 Team only'}</button>}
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
  const [me, setMe] = useState(null)
  const desk = d.desk.id
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMe(data?.user?.id || null)) }, [])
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
    const names = Object.fromEntries([...(choices.data || []), ...(d.members || []).map(m => ({ id: m.user_id, full_name: m.profiles?.full_name }))].filter(x => x.full_name).map(x => [x.id, x.full_name]))
    const allFiles = files.data || []
    setH({ people: people.data || [], posts: posts.data || [], comments: comments.data || [], dates: dates.data || [], chat: (chat.data || []).reverse(),
      files: allFiles.filter(x => x.kind !== 'recap'), recaps: allFiles.filter(x => x.kind === 'recap'),
      links: links.data || [], tasks: tasks.data || [], choices: choices.data || [], names, hub: hub.data })
  }, [p.id, desk, d.members])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const ch = supabase.channel('exec-proj-' + p.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'exec_project_chat', filter: 'project_id=eq.' + p.id }, () => load())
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
  // the executive is on every project shared with him, even if nobody added him under People (Chelsea 12/16)
  const execMember = (d.members || []).find(m => m.role === 'executive')
  const execOnPeople = !!execMember && h.people.some(x => x.profile_id === execMember.user_id)
  const execRow = p.visible_to_exec !== false && !execOnPeople ? { id: 'exec', name: d.desk.exec_name, profile_id: execMember?.user_id || null, role: 'Executive · this project is shared with him', isExec: true } : null
  const people = execRow ? [execRow, ...h.people] : h.people
  const P = { p, d, h, tz, desk, canManage, execView, reload: load, nm, setErr, L, church, setSec, me, people }
  // his view skips sections with nothing in them (Chelsea 12/16)
  const empty = { pco: !L.events.some(e => e.source === 'planning_center'), linked: !L.trips.length && !L.events.some(e => e.source !== 'planning_center') && !L.cal.length, meetings: !L.meetings.length && !h.recaps.length, docs: !h.files.length }
  const secs = SECTIONS.filter(([k]) => (church || k !== 'pco') && !(execView && empty[k]))
  const short = p.description || h.hub?.about || ''
  return (
    <div>
      <button className="btn btn-ghost" onClick={back} style={{ marginBottom: 8 }}>← All projects</button>
      <div className="card" style={{ borderTop: `5px solid ${p.color || '#0089A6'}`, display: 'flex', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ minWidth: 260, flex: 1 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><h2 style={{ margin: 0, fontSize: 24, fontFamily: SERIF }}>{h.hub?.icon ? h.hub.icon + ' ' : ''}{p.name}</h2><Tag color={STATUS[status]?.[1] || '#64748b'}>{STATUS[status]?.[0]}</Tag>{!execView && (p.visible_to_exec ? <Tag color="#059669">👥 Shared with {d.desk.exec_name.split(' ').slice(0, 2).join(' ')}</Tag> : <Tag color="#64748b">🔒 Team only</Tag>)}</div>
          {/* short description in the header; the long About text lives on About (Chelsea 12/16) */}
          <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{short || 'No description yet.'}{h.hub?.about && <button type="button" className="btn btn-ghost" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => setSec('about')}>About →</button>}</div>
          {(h.hub?.start_date || h.hub?.end_date) && <div style={{ fontSize: 12.5, marginTop: 4 }}>{dshort(h.hub.start_date)}{h.hub.end_date ? ' – ' + dshort(h.hub.end_date) : ''}</div>}
          {h.tasks.length > 0 && (() => { const done = h.tasks.filter(t => t.status === 'done').length, wait = h.tasks.filter(t => t.status === 'blocked').length; return <div style={{ marginTop: 10, maxWidth: 520 }}>
            <div style={{ height: 8, borderRadius: 8, background: 'var(--line)' }}><div style={{ width: Math.round(done / h.tasks.length * 100) + '%', height: 8, borderRadius: 8, background: p.color || 'var(--accent)' }} /></div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 4 }}>{done} of {h.tasks.length} to-dos done{wait ? ` · ${wait} waiting on others` : ''}</div>
          </div> })()}
        </div>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {people.slice(0, 8).map(x => <span key={x.id} style={{ marginLeft: -6, border: '2px solid var(--card, #fff)', borderRadius: 40 }}><Avatar name={x.isExec ? x.name : x.profile_id ? nm(x.profile_id) : x.name} color={p.color || '#0089A6'} /></span>)}
          <button className="btn btn-ghost" style={{ marginLeft: 8 }} onClick={() => setSec('people')}>{people.length} {people.length === 1 ? 'person' : 'people'}</button>
        </div>
      </div>
      {err && <div className="card" style={{ marginTop: 8, color: 'var(--danger, #dc2626)', fontSize: 13 }}>{err}<button className="btn btn-ghost" onClick={() => setErr('')}>✕</button></div>}
      <div style={{ display: 'flex', gap: 4, margin: '12px 0 14px', borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
        {secs.map(([k, l]) => <button key={k} type="button" onClick={() => setSec(k)} style={{ background: 'none', border: 0, padding: '9px 12px', cursor: 'pointer', fontWeight: 600, fontSize: 13.5, color: sec === k ? 'var(--accent)' : 'var(--ink-soft)', borderBottom: sec === k ? '2px solid var(--accent)' : '2px solid transparent', whiteSpace: 'nowrap' }}>{l}</button>)}
      </div>
      {sec === 'overview' && <Overview {...P} empty={empty} />}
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
function Overview({ p, h, tz, nm, L, church, setSec, d, execView, empty }) {
  const open = h.tasks.filter(t => t.status !== 'done')
  const upcoming = scheduleItems({ h, L, d, tz, todos: true }).filter(x => !x.band && x.day >= todayKey()).slice(0, 4)
  const activity = [
    ...h.posts.map(x => ({ at: x.created_at, who: nm(x.author_id), what: `posted “${x.title}” on the message board`, sec: 'board' })),
    ...h.comments.map(x => ({ at: x.created_at, who: nm(x.author_id), what: 'commented on a message', sec: 'board' })),
    ...h.chat.slice(-20).map(x => ({ at: x.created_at, who: nm(x.author_id), what: `said “${x.body.slice(0, 60)}${x.body.length > 60 ? '…' : ''}” in chat`, sec: 'chat' })),
    ...h.files.map(x => ({ at: x.created_at, who: nm(x.created_by), what: `added ${x.kind === 'note' ? 'a note' : x.kind === 'doc' ? 'a doc' : x.kind === 'link' ? 'a link' : 'a file'}: ${x.title}`, sec: 'docs' })),
    ...h.dates.map(x => ({ at: x.created_at, who: nm(x.created_by), what: `scheduled ${x.title}`, sec: 'schedule' })),
    ...h.tasks.map(x => ({ at: x.created_at, who: '', what: `To-do added: ${x.name}`, sec: 'todos' })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 14)
  const pco = L.events.filter(e => e.source === 'planning_center')
  const others = L.events.filter(e => e.source !== 'planning_center')
  const bookings = L.trips.flatMap(t => tripBookings(d, t, tz))
  const hide = k => execView && empty[k]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2.2fr) minmax(260px, 1fr)', gap: 16 }} className="exec-2col">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 12, alignContent: 'start' }}>
        <Card title="Message board" count={h.posts.length} accent="#ef4444" onOpen={() => setSec('board')} info="Announcements, updates, questions and decisions — each with its own comment thread.">
          {h.posts.slice(0, 3).map(x => <div key={x.id} style={{ fontSize: 13, marginBottom: 6 }}><b>{x.title}</b>{x.category === 'question' && x.resolved_at && <span style={{ color: '#059669', fontSize: 12 }}> · ✓ Answered</span>}<div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{nm(x.author_id)} · {ago(x.created_at)}</div></div>)}
          {!h.posts.length && <Empty>Post the first update.</Empty>}
        </Card>
        <Card title="To-dos" count={open.length} accent="#10b981" onOpen={() => setSec('todos')} info="This project's tasks in Command Center Projects — same list the team works from.">
          {open.slice(0, 4).map(t => <div key={t.id} style={{ fontSize: 13, marginBottom: 4 }}>☐ {t.name}{t.due_date ? <span style={{ color: t.due_date < todayKey() ? 'var(--danger, #dc2626)' : 'var(--ink-soft)', fontSize: 12 }}> · {dshort(t.due_date)}</span> : ''}</div>)}
          {!open.length && <Empty>Nothing open.</Empty>}
        </Card>
        <Card title="Schedule" count={upcoming.length || null} accent="#8b5cf6" onOpen={() => setSec('schedule')} info="Project dates plus linked calendar events, church events, trips (with their flights and hotels) and to-do due dates.">
          {upcoming.map(x => <div key={x.key} style={{ fontSize: 13, marginBottom: 4 }}><b>{dshort(x.day)}</b> {KINDS[x.kind]?.[1] || '📌'} {x.title}</div>)}
          {!upcoming.length && <Empty>No dates yet.</Empty>}
        </Card>
        <Card title="Chat" count={h.chat.length || null} accent="#0ea5e9" onOpen={() => setSec('chat')} info="A running conversation just for this project.">
          {h.chat.slice(-3).map(x => <div key={x.id} style={{ fontSize: 13, marginBottom: 4 }}><b>{nm(x.author_id).split(' ')[0]}:</b> {x.body.slice(0, 80)}</div>)}
          {!h.chat.length && <Empty>Start the conversation.</Empty>}
        </Card>
        {!hide('docs') && <Card title="Docs & files" count={h.files.length} accent="#f59e0b" onOpen={() => setSec('docs')} info="Notes, docs, uploaded files and links for this project.">
          {h.files.slice(0, 4).map(x => <div key={x.id} style={{ fontSize: 13, marginBottom: 4 }}>{x.kind === 'file' ? '📎' : x.kind === 'link' ? '🔗' : x.kind === 'note' ? '🗒️' : '📄'} {x.title}</div>)}
          {!h.files.length && <Empty>Add notes, docs and files.</Empty>}
        </Card>}
        {church && !hide('pco') && <Card title="Planning Center" count={pco.length || null} accent="#2563eb" onOpen={() => setSec('pco')} info="Church events, rooms and registrations from Planning Center linked to this project.">
          {pco.slice(0, 3).map(e => <div key={e.id} style={{ fontSize: 13, marginBottom: 4 }}><b>{fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })}</b> {e.title}{e.rooms?.length ? <span style={{ color: 'var(--ink-soft)' }}> · {e.rooms.join(', ')}</span> : ''}</div>)}
          {!pco.length && <Empty>Link the church events for this project.</Empty>}
        </Card>}
        {!hide('linked') && <Card title="Trips & events" count={(L.trips.length + others.length) || null} accent="#0089A6" onOpen={() => setSec('linked')} info="Trips (flights, hotels, cars, rides) and ticketed events tied to this project.">
          {L.trips.slice(0, 2).map(t => <div key={t.id} style={{ fontSize: 13, marginBottom: 4 }}>✈️ {t.title} · {tripRangeOf(t)}</div>)}
          {bookings.filter(b => ['flight', 'hotel'].includes(b.kind)).slice(0, 3).map(b => <div key={b.id} style={{ fontSize: 12.5, marginBottom: 3, color: 'var(--ink-soft)' }}>{b.kind === 'flight' ? '✈' : '🏨'} {b.details?.from ? `${b.details.from} → ${b.details.to}` : b.vendor} · {fmt(b.start_at, tz, { month: 'short', day: 'numeric' })}</div>)}
          {others.slice(0, 2).map(e => <div key={e.id} style={{ fontSize: 13, marginBottom: 4 }}>🎟️ {e.title}</div>)}
          {!L.trips.length && !others.length && <Empty>Link a trip or event.</Empty>}
        </Card>}
        {!hide('meetings') && <Card title="Meetings" count={(L.meetings.length + h.recaps.length) || null} accent="#64748b" onOpen={() => setSec('meetings')} info="Meeting recaps (summary, decisions) for this project — from the notetaker or added by hand.">
          {[...L.meetings.map(m => m.title), ...h.recaps.map(r => r.title)].slice(0, 3).map((t, i) => <div key={i} style={{ fontSize: 13, marginBottom: 4 }}>🎙️ {t}</div>)}
          {!L.meetings.length && !h.recaps.length && <Empty>Add or link a meeting recap.</Empty>}
        </Card>}
      </div>
      <div className="card" style={{ alignSelf: 'start' }}>
        <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 8 }}>Latest activity<Info text="Everything that happened in this project, newest first." /></div>
        {activity.map((a, i) => <div key={i} onClick={() => setSec(a.sec)} style={{ fontSize: 12.5, padding: '7px 0', borderBottom: '1px solid var(--line)', cursor: 'pointer' }}>{a.who && <b>{a.who} </b>}{a.what}<div style={{ color: 'var(--ink-faint)', fontSize: 11.5 }}>{ago(a.at)}</div></div>)}
        {!activity.length && <Empty>Nothing yet.</Empty>}
        {d.desk.client_id && !execView && <Link to={`/projects`} style={{ fontSize: 12.5, display: 'inline-block', marginTop: 8 }}>Open in Command Center Projects ↗</Link>}
      </div>
      <style>{'@media (max-width: 900px){ .exec-2col{ grid-template-columns: 1fr !important } }'}</style>
    </div>
  )
}

// ---------- Message board ----------
function PostForm({ init, people, onSave, onCancel, saveLabel = 'Post' }) {
  const [f, setF] = useState(init)
  const ref = useRef(null)
  return (
    <div className="card" style={{ display: 'grid', gap: 8, maxWidth: 760 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{Object.entries(CAT).map(([k, [l, c]]) => <button key={k} type="button" className="btn btn-ghost" onClick={() => setF({ ...f, category: k })} style={{ outline: f.category === k ? `2px solid ${c}` : 'none' }}>{l}</button>)}</div>
      <input className="field" placeholder="Title" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
      <FormatBar inputRef={ref} value={f.body} onChange={v => setF({ ...f, body: v })} />
      <MentionInput inputRef={ref} rows={7} enterSends={false} below value={f.body} onChange={v => setF({ ...f, body: v })} onSend={() => {}} people={people} placeholder="Write it out… **bold**, *italic*, start a line with - for bullets or 1. for numbers. Type @ to mention someone (they get a notification)." />
      {f.body.trim() && <details><summary style={{ fontSize: 12.5, cursor: 'pointer', color: 'var(--ink-soft)' }}>Preview</summary><div style={{ fontSize: 13.5, lineHeight: 1.55, padding: '6px 2px' }}><RichBody text={f.body} people={people} /></div></details>}
      <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={() => onSave(f)}>{saveLabel}</button><button className="btn btn-ghost" onClick={onCancel}>Cancel</button></div>
    </div>
  )
}
function Board({ p, d, h, nm, reload, setErr, canManage, me }) {
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)       // post id
  const [editC, setEditC] = useState(null)           // { id, body }
  const [open, setOpen] = useState(null)
  const [reply, setReply] = useState('')
  const people = useDeskPeople(d.desk.id)
  // @mentions on the board (Becky 12/10): mentioned people get a notification that opens this message board
  async function post(f) {
    if (!f.title.trim()) { setErr('Give the message a title.'); return }
    const { error } = await supabase.from('exec_project_posts').insert({ project_id: p.id, desk_id: d.desk.id, title: f.title.trim(), body: f.body, category: f.category, mentions: findMentions(f.title + ' ' + f.body, people) })
    if (error) setErr(error.message); else { setAdding(false); reload() }
  }
  async function saveEdit(x, f) {
    if (!f.title.trim()) { setErr('Give the message a title.'); return }
    const { error } = await supabase.from('exec_project_posts').update({ title: f.title.trim(), body: f.body, category: f.category, edited_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', x.id)
    if (error) setErr(error.message); else { setEditing(null); reload() }
  }
  async function comment(post) {
    if (!reply.trim()) return
    const { error } = await supabase.from('exec_project_comments').insert({ post_id: post.id, desk_id: d.desk.id, body: reply.trim(), mentions: findMentions(reply, people) })
    if (error) setErr(error.message); else { setReply(''); reload() }
  }
  async function saveComment() {
    if (!editC.body.trim()) return
    const { error } = await supabase.from('exec_project_comments').update({ body: editC.body.trim(), edited_at: new Date().toISOString() }).eq('id', editC.id)
    if (error) setErr(error.message); else { setEditC(null); reload() }
  }
  async function delComment(c) { if (!window.confirm('Delete this comment?')) return; await supabase.from('exec_project_comments').delete().eq('id', c.id); reload() }
  async function pin(x) { await supabase.from('exec_project_posts').update({ pinned: !x.pinned }).eq('id', x.id); reload() }
  // Question posts get an Answered mark (Chelsea 12/16) — the asker or the team sets it
  async function resolve(x) {
    const on = !x.resolved_at
    const { error } = await supabase.from('exec_project_posts').update({ resolved_at: on ? new Date().toISOString() : null, resolved_by: on ? me : null }).eq('id', x.id)
    if (error) setErr(error.message); else reload()
  }
  async function del(x) { if (!window.confirm('Delete this message and its comments?')) return; await supabase.from('exec_project_posts').delete().eq('id', x.id); reload() }
  const mine = x => x.author_id === me || canManage
  return (
    <div>
      {!adding ? <button className="btn btn-primary" onClick={() => setAdding(true)}>+ New message</button> :
        <PostForm init={{ title: '', body: '', category: 'update' }} people={people} onSave={post} onCancel={() => setAdding(false)} />}
      <div style={{ marginTop: 14, display: 'grid', gap: 10 }}>
        {h.posts.map(x => {
          const cs = h.comments.filter(c => c.post_id === x.id)
          if (editing === x.id) return <PostForm key={x.id} init={{ title: x.title, body: x.body || '', category: x.category }} people={people} saveLabel="Save changes" onSave={f => saveEdit(x, f)} onCancel={() => setEditing(null)} />
          return (
            <div key={x.id} className="card">
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <Avatar name={nm(x.author_id)} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{x.pinned && <span title="Pinned">📌</span>}<Tag color={CAT[x.category][1]}>{CAT[x.category][0]}</Tag><b style={{ fontSize: 15 }}>{x.title}</b>
                    {x.category === 'question' && (x.resolved_at ? <Tag color="#059669">✓ Answered</Tag> : <Tag color="#94a3b8">Open question</Tag>)}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{nm(x.author_id)} · {ago(x.created_at)}{x.edited_at ? ' · edited' : ''}{x.resolved_at ? ` · answered ${ago(x.resolved_at)}${x.resolved_by ? ' (marked by ' + nm(x.resolved_by) + ')' : ''}` : ''}</div>
                  {x.body && <div style={{ fontSize: 13.5, lineHeight: 1.55, marginTop: 8 }}><RichBody text={x.body} people={people} me={me} /></div>}
                  <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-ghost" onClick={() => setOpen(open === x.id ? null : x.id)}>💬 {cs.length} comment{cs.length === 1 ? '' : 's'}</button>
                    {x.category === 'question' && mine(x) && <button className="btn btn-ghost" onClick={() => resolve(x)}>{x.resolved_at ? 'Reopen question' : '✓ Mark answered'}</button>}
                    {canManage && <button className="btn btn-ghost" onClick={() => pin(x)}>{x.pinned ? 'Unpin' : 'Pin'}</button>}
                    {mine(x) && <button className="btn btn-ghost" onClick={() => setEditing(x.id)}>✎ Edit</button>}
                    {mine(x) && <button className="btn btn-ghost" onClick={() => del(x)}>Delete</button>}
                  </div>
                  {open === x.id && <div style={{ marginTop: 8, paddingLeft: 12, borderLeft: '2px solid var(--line)' }}>
                    {cs.map(c => <div key={c.id} style={{ fontSize: 13, padding: '6px 0' }}>
                      <b>{nm(c.author_id)}</b> <span style={{ color: 'var(--ink-faint)', fontSize: 11.5 }}>{ago(c.created_at)}{c.edited_at ? ' · edited' : ''}</span>
                      {c.author_id === me && editC?.id !== c.id && <button className="btn btn-ghost" style={{ padding: '0 5px', fontSize: 11.5 }} onClick={() => setEditC({ id: c.id, body: c.body })}>✎</button>}
                      {(c.author_id === me || canManage) && <button className="btn btn-ghost" style={{ padding: '0 5px', fontSize: 11.5 }} onClick={() => delComment(c)}>✕</button>}
                      {editC?.id === c.id ? <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}><MentionInput rows={2} value={editC.body} onChange={v => setEditC({ ...editC, body: v })} onSend={saveComment} people={people} /><button className="btn btn-primary" onClick={saveComment}>Save</button><button className="btn btn-ghost" onClick={() => setEditC(null)}>Cancel</button></div>
                        : <RichBody text={c.body} people={people} me={me} />}
                    </div>)}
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
const SS = { 'Not started': '#64748b', 'In progress': '#0089A6', 'Waiting on others': '#f59e0b', Done: '#059669' }
function Todos({ p, d, h, reload, setErr, execView, canManage }) {
  const [f, setF] = useState({ name: '', due: '', who: '' })
  const [showDone, setShowDone] = useState(false)
  async function add() {
    if (!f.name.trim()) return
    const { error } = await supabase.rpc('exec_task_add', { p_desk: d.desk.id, p_project: p.id, p_name: f.name, p_due: f.due || null, p_assignee: f.who || null })
    if (error) setErr(error.message); else { setF({ name: '', due: '', who: '' }); reload() }
  }
  async function setStatus(t, st) {
    const { error } = await supabase.rpc('exec_task_set_status', { p_desk: d.desk.id, p_task: t.id, p_status: st })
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
        {open.map(t => <TodoRow key={t.id} t={t} setStatus={canManage ? st => setStatus(t, st) : null} toggle={() => setStatus(t, 'done')} execView={execView} share={canManage ? () => share(t) : null} />)}
        {!open.length && <Empty>Nothing open.</Empty>}
      </div>
      {done.length > 0 && <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={() => setShowDone(v => !v)}>{showDone ? 'Hide' : 'Show'} {done.length} done (last 30 days)</button>}
      {showDone && <div className="card" style={{ padding: '4px 14px', marginTop: 8, opacity: .75 }}>{done.map(t => <TodoRow key={t.id} t={t} toggle={() => setStatus(t, 'todo')} execView={execView} />)}</div>}
      {!execView && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 10 }}>New to-dos start as <b>Not started</b>. These are the same tasks as in Command Center Projects — recurring tasks, comments and files are managed there. <Link to="/projects">Open Projects ↗</Link></div>}
    </div>
  )
}
function TodoRow({ t, toggle, setStatus, execView, share }) {
  const late = t.due_date && t.due_date < todayKey() && t.status !== 'done'
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
      {execView ? <span style={{ width: 18, textAlign: 'center', color: t.status === 'done' ? '#059669' : 'var(--ink-faint)' }}>{t.status === 'done' ? '✓' : '•'}</span> : <input type="checkbox" checked={t.status === 'done'} onChange={toggle} style={{ width: 18, height: 18 }} />}
      {execView ? <span style={{ flex: 1, minWidth: 160, fontSize: 13.5, textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.name}</span> : <Link to={`/projects?task=${t.id}`} style={{ flex: 1, minWidth: 160, fontSize: 13.5, color: 'var(--ink)', textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.name}</Link>}
      <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{execView ? 'Team' : (t.assignees || []).join(', ')}</span>
      {setStatus && t.status !== 'done' ? <select className="field" style={{ fontSize: 12, padding: '2px 6px' }} value={t.status === 'blocked' ? 'blocked' : t.status === 'todo' ? 'todo' : 'inprogress'} onChange={e => setStatus(e.target.value)}><option value="todo">Not started</option><option value="inprogress">In progress</option><option value="blocked">Waiting on others</option></select>
        : <Tag color={SS[t.simple_status] || '#64748b'}>{t.simple_status}</Tag>}
      {share && <button className="btn btn-ghost" style={{ fontSize: 12, whiteSpace: 'nowrap' }} onClick={share} title={t.shared ? `The executive sees this to-do — click to make it team only` : 'Only the team sees this to-do — click to share it with the executive'}>{t.shared ? '👥 Shared' : '🔒 Team only'}</button>}
      <span style={{ fontSize: 12, width: 56, textAlign: 'right', color: late ? 'var(--danger, #dc2626)' : 'var(--ink-soft)' }}>{dshort(t.due_date)}</span>
    </div>
  )
}

// ---------- Schedule (Chelsea 12/16: end times, time zones, event types, flight and hotel fields, a day-by-day trip view) ----------
export const KINDS = {
  event: ['Event', '📌', '#8b5cf6'], service: ['Service / preaching', '⛪', '#8A6D2B'], meeting: ['Meeting', '👥', '#0089A6'], meal: ['Meal', '🍽️', '#f59e0b'],
  flight: ['Flight', '✈️', '#0ea5e9'], hotel: ['Hotel', '🏨', '#10b981'], transport: ['Car / transfer', '🚗', '#64748b'], other: ['Other', '🗓️', '#64748b'],
  calendar: ['Calendar', '📅', '#0089A6'], church: ['Planning Center', '⛪', '#2563eb'], ticketed: ['Event', '🎟️', '#10b981'], todo: ['To-do due', '☐', '#f59e0b'], trip: ['Trip', '🧳', '#0ea5e9'],
}
// every dated thing for the project as one list of { key, day, at, end, allDay, kind, title, tz, ... } plus a band for each trip day
function scheduleItems({ h, L, d, tz, todos }) {
  const out = []
  const push = x => x.day && out.push(x)
  for (const x of h.dates) {
    const z = x.tz || tz
    push({ key: 'd' + x.id, id: x.id, row: x, kind: KINDS[x.kind] ? x.kind : 'event', title: x.title, at: x.starts_at, end: x.ends_at, allDay: x.all_day, tz: z, endTz: x.details?.end_tz || z,
      day: x.all_day ? x.starts_at.slice(0, 10) : dkeyIn(x.starts_at, z), loc: x.location, notes: x.notes, det: x.details || {} })
    if (x.kind === 'hotel' && x.ends_at) { const ez = x.details?.end_tz || z; const cd = x.all_day ? x.ends_at.slice(0, 10) : dkeyIn(x.ends_at, ez); if (cd !== out[out.length - 1].day) push({ key: 'dco' + x.id, kind: 'hotel', title: 'Check out: ' + x.title, at: x.ends_at, allDay: x.all_day, tz: ez, day: cd, loc: x.location, checkout: true }) }
  }
  for (const e of L.cal) push({ key: 'c' + e.id, kind: flightOf(e.title) ? 'flight' : 'calendar', title: e.title, at: e.start_at, end: e.end_at, allDay: e.all_day, tz, day: e.all_day ? e.start_at.slice(0, 10) : dkeyIn(e.start_at, tz), loc: e.location })
  for (const e of L.events) push({ key: 'e' + e.id, kind: e.source === 'planning_center' ? 'church' : 'ticketed', title: e.title, at: e.starts_at, end: e.ends_at, tz, day: dkeyIn(e.starts_at, tz), loc: e.location })
  for (const t of L.trips) {
    if (!t.start_date) continue
    const n = Math.round((new Date(t.end_date || t.start_date) - new Date(t.start_date)) / 864e5) + 1
    for (let i = 0; i < Math.min(n, 60); i++) { const day = addDayK(t.start_date, i); push({ key: 'tb' + t.id + day, band: true, kind: 'trip', title: `${t.destination || t.title} · day ${i + 1} of ${n}`, day, trip: t }) }
    for (const b of tripBookings(d, t, tz)) {
      const ft = b.kind === 'flight' ? `${b.details?.from || ''} → ${b.details?.to || ''}`.trim() : ''
      push({ key: 'b' + b.id, kind: b.kind === 'flight' ? 'flight' : b.kind === 'hotel' ? 'hotel' : 'transport', title: b.kind === 'flight' && ft !== '→' ? `${ft}${b.details?.flight ? ' · ' + b.details.flight : ''}` : b.vendor || 'Booking',
        at: b.start_at, end: b.end_at, tz, day: b.start_at ? dkeyIn(b.start_at, tz) : t.start_date, loc: b.details?.place, det: { confirmation: b.confirmation, seat: b.details?.seat, airline: b.kind === 'flight' ? b.vendor : null }, fromTrip: true })
    }
  }
  if (todos) for (const t of h.tasks.filter(t => t.due_date && t.status !== 'done')) push({ key: 'td' + t.id, kind: 'todo', title: t.name, at: t.due_date + 'T12:00:00Z', allDay: true, day: t.due_date })
  return out.sort((a, b) => a.day.localeCompare(b.day) || (b.band ? 1 : 0) - (a.band ? 1 : 0) || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || new Date(a.at) - new Date(b.at))
}
const dkeyIn = (iso, tz) => new Date(iso).toLocaleDateString('en-CA', { timeZone: tz })
const addDayK = (k, n) => new Date(new Date(k + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10)
const tripRangeOf = t => `${dshort(t.start_date)}${t.end_date && t.end_date !== t.start_date ? ' – ' + dshort(t.end_date) : ''}`
const TIME_OPTS = Array.from({ length: 96 }, (_, i) => { const hh = Math.floor(i / 4), mm = (i % 4) * 15; const v = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; return [v, `${(hh % 12) || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`] })
const FL = ({ l, children, wide }) => <label style={{ display: 'grid', gap: 3, fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)', gridColumn: wide ? '1 / -1' : undefined }}>{l}{children}</label>
// Time picker: a date box and a 15-minute time list — nothing is filled in for you (two of Chelsea's three entries had saved the time of day she typed them)
function TimeSelect({ value, onChange, placeholder = 'Time' }) {
  const opts = TIME_OPTS.some(([v]) => v === value) || !value ? TIME_OPTS : [[value, value], ...TIME_OPTS]
  return <select className="field" value={value} onChange={e => onChange(e.target.value)}><option value="">{placeholder}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
}
function DateForm({ init, deskTz, onSave, onCancel, busy }) {
  const [f, setF] = useState(init)
  const [e, setE] = useState('')
  const set = patch => setF(x => ({ ...x, ...patch }))
  const tzs = TZS.some(([z]) => z === deskTz) ? TZS : [[deskTz, deskTz], ...TZS]
  const k = f.kind
  function save() {
    const title = f.title.trim() || (k === 'flight' && (f.from || f.to) ? `${f.airline || 'Flight'} ${f.flight || ''} ${f.from || ''} → ${f.to || ''}`.replace(/\s+/g, ' ').trim() : k === 'hotel' ? f.hotel?.trim() : '')
    if (!title) return setE(k === 'hotel' ? 'Add the hotel name.' : 'Add what it is.')
    if (!f.date) return setE(k === 'hotel' ? 'Add the check-in date.' : 'Add the date.')
    if (!f.all_day && !f.start) return setE('Pick a start time, or tick All day.')
    const endTz = k === 'flight' ? (f.end_tz || f.tz) : f.tz
    const starts = f.all_day ? f.date + 'T12:00:00Z' : zoned(f.date, f.start, f.tz)
    let ends = null
    if (f.all_day) ends = f.end_date && f.end_date > f.date ? f.end_date + 'T12:00:00Z' : null
    else if (f.end || (f.end_date && f.end_date !== f.date)) ends = zoned(f.end_date || f.date, f.end || f.start, endTz)
    if (ends && new Date(ends) <= new Date(starts)) return setE(k === 'flight' ? 'The arrival is before the departure — check the dates and time zones.' : 'The end is before the start.')
    setE('')
    onSave({ kind: k, title, starts_at: starts, ends_at: ends, all_day: !!f.all_day, tz: f.all_day ? null : f.tz, location: (k === 'hotel' ? f.address : f.location)?.trim() || null, notes: f.notes?.trim() || null,
      details: k === 'flight' ? { airline: f.airline || null, flight: f.flight || null, from: (f.from || '').toUpperCase() || null, to: (f.to || '').toUpperCase() || null, confirmation: f.confirmation || null, seat: f.seat || null, end_tz: endTz !== f.tz ? endTz : null }
        : k === 'hotel' ? { hotel: f.hotel || null, confirmation: f.confirmation || null } : k === 'transport' ? { confirmation: f.confirmation || null } : {} })
  }
  const TzPick = ({ v, on, label }) => <FL l={label}><select className="field" value={v} onChange={x => on(x.target.value)}>{tzs.map(([z, l]) => <option key={z} value={z}>{l}</option>)}</select></FL>
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>{['event', 'service', 'meeting', 'meal', 'flight', 'hotel', 'transport', 'other'].map(x => <button key={x} type="button" className={'btn ' + (k === x ? 'btn-primary' : 'btn-ghost')} onClick={() => set({ kind: x })}>{KINDS[x][1]} {KINDS[x][0]}</button>)}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
        {k === 'flight' ? <>
          <FL l="Airline"><input className="field" placeholder="American Airlines" value={f.airline || ''} onChange={x => set({ airline: x.target.value })} /></FL>
          <FL l="Flight #"><input className="field" placeholder="AA 929" value={f.flight || ''} onChange={x => set({ flight: x.target.value })} /></FL>
          <FL l="From"><input className="field" placeholder="MIA" value={f.from || ''} onChange={x => set({ from: x.target.value })} /></FL>
          <FL l="To"><input className="field" placeholder="GRU" value={f.to || ''} onChange={x => set({ to: x.target.value })} /></FL>
          <FL l="Departs"><input className="field" type="date" value={f.date} onChange={x => set({ date: x.target.value, end_date: f.end_date && f.end_date >= x.target.value ? f.end_date : x.target.value })} /></FL>
          <FL l="Departure time"><TimeSelect value={f.start} onChange={v => set({ start: v })} /></FL>
          <TzPick label="Departure time zone" v={f.tz} on={v => set({ tz: v })} />
          <FL l="Arrives"><input className="field" type="date" min={f.date || undefined} value={f.end_date || ''} onChange={x => set({ end_date: x.target.value })} /></FL>
          <FL l="Arrival time"><TimeSelect value={f.end} onChange={v => set({ end: v })} /></FL>
          <TzPick label="Arrival time zone" v={f.end_tz || f.tz} on={v => set({ end_tz: v })} />
          <FL l="Confirmation #"><input className="field" value={f.confirmation || ''} onChange={x => set({ confirmation: x.target.value })} /></FL>
          <FL l="Seat"><input className="field" value={f.seat || ''} onChange={x => set({ seat: x.target.value })} /></FL>
        </> : k === 'hotel' ? <>
          <FL l="Hotel"><input className="field" placeholder="Hotel name" value={f.hotel || ''} onChange={x => set({ hotel: x.target.value, title: x.target.value })} /></FL>
          <FL l="Address" wide><input className="field" placeholder="Street, city" value={f.address || ''} onChange={x => set({ address: x.target.value })} /></FL>
          <FL l="Check in"><input className="field" type="date" value={f.date} onChange={x => set({ date: x.target.value })} /></FL>
          <FL l="Check-in time"><TimeSelect value={f.start} onChange={v => set({ start: v, all_day: false })} /></FL>
          <FL l="Check out"><input className="field" type="date" min={f.date || undefined} value={f.end_date || ''} onChange={x => set({ end_date: x.target.value })} /></FL>
          <FL l="Check-out time"><TimeSelect value={f.end} onChange={v => set({ end: v })} /></FL>
          <TzPick label="Time zone" v={f.tz} on={v => set({ tz: v })} />
          <FL l="Confirmation #"><input className="field" value={f.confirmation || ''} onChange={x => set({ confirmation: x.target.value })} /></FL>
        </> : <>
          <FL l="What" wide><input className="field" placeholder={k === 'service' ? 'e.g. Zion Santos service' : k === 'transport' ? 'e.g. Driver to the hotel' : 'e.g. Rehearsal, Elder vote'} value={f.title} onChange={x => set({ title: x.target.value })} /></FL>
          <FL l="Date"><input className="field" type="date" value={f.date} onChange={x => set({ date: x.target.value })} /></FL>
          {!f.all_day && <FL l="Starts"><TimeSelect value={f.start} onChange={v => set({ start: v })} /></FL>}
          {!f.all_day && <FL l="Ends"><TimeSelect value={f.end} onChange={v => set({ end: v })} placeholder="End time (optional)" /></FL>}
          {f.all_day && <FL l="Last day (optional)"><input className="field" type="date" min={f.date || undefined} value={f.end_date || ''} onChange={x => set({ end_date: x.target.value })} /></FL>}
          {!f.all_day && <TzPick label="Time zone" v={f.tz} on={v => set({ tz: v })} />}
          <FL l="Where (address opens in Maps)"><input className="field" placeholder="Church, address…" value={f.location || ''} onChange={x => set({ location: x.target.value })} /></FL>
          {k === 'transport' && <FL l="Confirmation #"><input className="field" value={f.confirmation || ''} onChange={x => set({ confirmation: x.target.value })} /></FL>}
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, alignSelf: 'end', paddingBottom: 8 }}><input type="checkbox" checked={!!f.all_day} onChange={x => set({ all_day: x.target.checked })} /> All day</label>
        </>}
        <FL l="Notes" wide><input className="field" placeholder="Who's going, what to bring…" value={f.notes || ''} onChange={x => set({ notes: x.target.value })} /></FL>
      </div>
      {f.tz && f.tz !== deskTz && !f.all_day && f.date && f.start && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 8 }}>{timeWithZone(zoned(f.date, f.start, f.tz), f.tz, deskTz)}</div>}
      {e && <div style={{ color: 'var(--danger, #dc2626)', fontSize: 13, marginTop: 8 }}>{e}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 10 }}><button className="btn btn-primary" disabled={busy} onClick={save}>Save</button><button className="btn btn-ghost" onClick={onCancel}>Cancel</button></div>
    </div>
  )
}
function Schedule({ p, d, h, L, tz, reload, setErr, canManage, execView }) {
  const [f, setF] = useState(null)       // { id?, ...form }
  const [busy, setBusy] = useState(false)
  const pk = 'exec-sched-todos:' + d.desk.id
  const [todos, setTodos] = useState(() => { try { return localStorage.getItem(pk) !== '0' } catch { return true } })
  const [past, setPast] = useState(false)
  const toggleTodos = () => { setTodos(v => { try { localStorage.setItem(pk, v ? '0' : '1') } catch { /* ignore */ } return !v }) }
  const today = todayKey()
  const all = scheduleItems({ h, L, d, tz, todos })
  const items = past ? all : all.filter(x => x.day >= addDayK(today, -1))
  const byDay = items.reduce((m, x) => { (m[x.day] = m[x.day] || []).push(x); return m }, {})
  const blank = { kind: 'event', title: '', date: h.hub?.start_date && h.hub.start_date > today ? h.hub.start_date : '', start: '', end: '', end_date: '', all_day: false, tz: L.trips[0]?.kind === 'international' && d.desk.timezone === tz ? tz : tz, location: '', notes: '' }
  function editForm(x) {
    const r = x.row; const z = r.tz || tz; const det = r.details || {}
    const s = wallOf(r.starts_at, z), e = r.ends_at ? wallOf(r.ends_at, det.end_tz || z) : { date: '', time: '' }
    setF({ id: r.id, kind: r.kind || 'event', title: r.title, date: r.all_day ? r.starts_at.slice(0, 10) : s.date, start: r.all_day ? '' : s.time, end: r.all_day ? '' : e.time, end_date: r.all_day ? (r.ends_at || '').slice(0, 10) : (e.date !== s.date ? e.date : ''),
      all_day: r.all_day, tz: z, end_tz: det.end_tz || z, location: r.location || '', address: r.location || '', notes: r.notes || '', ...det })
  }
  async function save(row) {
    setBusy(true)
    const q = f.id ? supabase.from('exec_project_dates').update({ ...row, updated_at: new Date().toISOString() }).eq('id', f.id) : supabase.from('exec_project_dates').insert({ ...row, project_id: p.id, desk_id: d.desk.id })
    const { error } = await q
    setBusy(false)
    if (error) setErr(error.message); else { setF(null); reload() }
  }
  async function del(x) { if (!window.confirm(`Delete “${x.title}” from the schedule?`)) return; await supabase.from('exec_project_dates').delete().eq('id', x.id); reload() }
  const when = x => {
    if (x.band) return ''
    if (x.allDay) return x.end && x.end.slice(0, 10) > x.day ? `All day – ${dshort(x.end.slice(0, 10))}` : 'All day'
    if (x.checkout) return 'Check out ' + timeWithZone(x.at, x.tz, tz)
    let s = timeWithZone(x.at, x.tz, tz)
    if (x.end) {
      const ez = x.endTz || x.tz
      const sameDay = dkeyIn(x.end, ez) === x.day
      const endT = fmt(x.end, ez, { hour: 'numeric', minute: '2-digit' }) + (ez !== x.tz || ez !== tz ? ' ' + tzAbbr(x.end, ez) : '')
      s += ' – ' + (sameDay ? endT : fmt(x.end, ez, { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + endT)
    }
    return s
  }
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {!execView && <button className="btn btn-primary" onClick={() => setF(f ? null : blank)}>+ Add to the schedule</button>}
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={todos} onChange={toggleTodos} /> Show to-do due dates</label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={past} onChange={() => setPast(v => !v)} /> Show past days</label>
        <span style={{ fontSize: 12, color: 'var(--ink-soft)', marginLeft: 'auto' }}>Linked trips show every day with their flights and hotels. Link trips and calendar events under Trips & events.</span>
      </div>
      {f && <DateForm key={f.id || 'new'} init={f} deskTz={tz} busy={busy} onSave={save} onCancel={() => setF(null)} />}
      <div className="card" style={{ padding: '4px 14px' }}>
        {Object.entries(byDay).map(([day, xs]) => {
          const band = xs.find(x => x.band)
          return <div key={day} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, color: day === today ? 'var(--accent)' : 'var(--ink)' }}>{new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}{day === today ? ' · Today' : ''}</div>
              {xs.filter(x => x.band).map(b => <span key={b.key} style={{ fontSize: 12, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#0ea5e922', color: '#0369a1' }}>🧳 {b.title}</span>)}
            </div>
            {xs.filter(x => !x.band).map(x => <div key={x.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13, marginTop: 7 }}>
              <span style={{ width: 26, height: 26, flex: '0 0 26px', borderRadius: 8, background: (KINDS[x.kind]?.[2] || '#64748b') + '22', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }} title={KINDS[x.kind]?.[0]}>{KINDS[x.kind]?.[1]}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div><b>{x.title}</b>{x.fromTrip && <span style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}> · from the trip</span>}</div>
                <div style={{ color: 'var(--ink-soft)', fontSize: 12.5 }}>{when(x)}</div>
                {x.det && (x.det.airline || x.det.flight || x.det.confirmation || x.det.seat) && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{[x.kind === 'flight' && x.det.airline && x.det.flight && !x.title.includes(x.det.flight) ? `${x.det.airline} ${x.det.flight}` : null, x.det.confirmation ? 'Confirmation ' + x.det.confirmation : null, x.det.seat ? 'Seat ' + x.det.seat : null].filter(Boolean).join(' · ')}</div>}
                {x.loc && <div style={{ fontSize: 12.5 }}>📍 <a href={mapsUrl(x.loc)} target="_blank" rel="noreferrer">{x.loc}</a></div>}
                {x.notes && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{x.notes}</div>}
              </div>
              <Tag color={KINDS[x.kind]?.[2] || '#64748b'}>{KINDS[x.kind]?.[0]}</Tag>
              {x.row && (canManage || (!execView)) && <><button className="btn btn-ghost" title="Edit" onClick={() => editForm(x)}>✎</button><button className="btn btn-ghost" title="Delete" onClick={() => del(x)}>✕</button></>}
            </div>)}
            {!xs.some(x => !x.band) && band && <div style={{ fontSize: 12.5, color: 'var(--ink-faint)', marginTop: 4 }}>Nothing scheduled — travel day or free.</div>}
          </div>
        })}
        {!items.length && <Empty>Nothing on the schedule yet.</Empty>}
      </div>
    </div>
  )
}

// ---------- Chat (with @mentions) — every message shows who sent it (Chelsea 12/16) ----------
function ProjectChat({ p, d, h, nm, reload, setErr, me }) {
  const [msg, setMsg] = useState('')
  const [editing, setEditing] = useState(null)
  const people = useDeskPeople(d.desk.id)
  const listRef = useRef(null)
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight }, [h.chat.length])
  async function send() {
    const body = msg.trim(); if (!body) return
    setMsg('')
    const { error } = await supabase.from('exec_project_chat').insert({ project_id: p.id, desk_id: d.desk.id, body, mentions: findMentions(body, people) })
    if (error) { setErr(error.message); setMsg(body) } else reload()
  }
  async function saveEdit() {
    const body = editing.body.trim(); if (!body) return
    const { error } = await supabase.from('exec_project_chat').update({ body, mentions: findMentions(body, people), edited_at: new Date().toISOString() }).eq('id', editing.id)
    if (error) setErr(error.message); else { setEditing(null); reload() }
  }
  async function del(x) { if (!window.confirm('Delete this message?')) return; await supabase.from('exec_project_chat').delete().eq('id', x.id); reload() }
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', height: 560 }}>
      <div ref={listRef} style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
        {h.chat.map(x => {
          const mine = x.author_id === me
          return <div key={x.id} style={{ display: 'flex', gap: 8, flexDirection: mine ? 'row-reverse' : 'row', alignItems: 'flex-end' }}>
            <Avatar name={nm(x.author_id)} size={26} color={p.color || '#0089A6'} />
            <div style={{ maxWidth: '72%', background: mine ? 'var(--accent)' : 'var(--bg-soft, #f1f5f9)', color: mine ? '#fff' : 'var(--ink)', padding: '7px 11px', borderRadius: 12, fontSize: 13.5, whiteSpace: 'pre-wrap' }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, opacity: .85 }}>{nm(x.author_id)}{mine ? ' (you)' : ''}</div>
              {editing?.id === x.id ? <div style={{ display: 'grid', gap: 4, minWidth: 240 }}><MentionInput value={editing.body} onChange={v => setEditing({ ...editing, body: v })} onSend={saveEdit} people={people} /><div style={{ display: 'flex', gap: 4 }}><button className="btn btn-primary" onClick={saveEdit}>Save</button><button className="btn btn-ghost" style={{ background: '#fff' }} onClick={() => setEditing(null)}>Cancel</button></div></div>
                : <MessageBody text={x.body} people={people} me={me} />}
              <div style={{ fontSize: 10.5, opacity: .65, marginTop: 2 }}>{ago(x.created_at)}{x.edited_at ? ' · edited' : ''}
                {mine && editing?.id !== x.id && <><button type="button" onClick={() => setEditing({ id: x.id, body: x.body })} style={{ background: 'none', border: 0, color: 'inherit', cursor: 'pointer', fontSize: 11, marginLeft: 6 }}>Edit</button><button type="button" onClick={() => del(x)} style={{ background: 'none', border: 0, color: 'inherit', cursor: 'pointer', fontSize: 11 }}>Delete</button></>}</div>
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
function Docs({ p, d, h, nm, reload, setErr, me, canManage }) {
  const [mode, setMode] = useState(null)
  const [f, setF] = useState({ title: '', body: '', url: '' })
  const [openDoc, setOpenDoc] = useState(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('')
  const [edit, setEdit] = useState(null)       // { id, title, body, url }
  const [more, setMore] = useState({})
  async function saveText(kind) {
    if (!f.title.trim()) { setErr('Give it a title.'); return }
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
  // rename a file, or edit a note / link in place (Chelsea 12/16)
  async function saveEdit() {
    if (!edit.title.trim()) { setErr('The name can’t be empty.'); return }
    const x = h.files.find(y => y.id === edit.id)
    const patch = { title: edit.title.trim(), updated_at: new Date().toISOString(), ...(x.kind === 'note' ? { body: edit.body } : {}), ...(x.kind === 'link' ? { url: edit.url } : {}) }
    const { error } = await supabase.from('exec_project_files').update(patch).eq('id', edit.id)
    if (error) setErr(error.message); else { setEdit(null); reload() }
  }
  async function saveDoc(x, body) { await supabase.from('exec_project_files').update({ body, updated_at: new Date().toISOString() }).eq('id', x.id); reload() }
  async function pin(x) { await supabase.from('exec_project_files').update({ pinned: !x.pinned }).eq('id', x.id); reload() }
  const list = h.files.filter(x => !filter || x.kind === filter)
  const doc = openDoc && h.files.find(x => x.id === openDoc)
  const canEdit = x => canManage || x.created_by === me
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
        <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={() => saveText(mode)}>Save</button><button className="btn btn-ghost" onClick={() => setMode(null)}>Cancel</button></div>
      </div>}
      {doc && <DocEditor key={doc.id} x={doc} nm={nm} close={() => setOpenDoc(null)} save={saveDoc} />}
      {/* notes get a wide card so longer notes read across instead of stretching tall (Chelsea 12/16) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10, gridAutoFlow: 'dense' }}>
        {list.map(x => {
          const long = x.kind === 'note' && (x.body || '').length > 140
          return (
            <div key={x.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6, gridColumn: long ? 'span 2' : undefined, minWidth: 0 }}>
              {edit?.id === x.id ? <div style={{ display: 'grid', gap: 6 }}>
                <input className="field" value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} placeholder="Name" autoFocus />
                {x.kind === 'note' && <textarea className="field" rows={6} value={edit.body} onChange={e => setEdit({ ...edit, body: e.target.value })} />}
                {x.kind === 'link' && <input className="field" value={edit.url} onChange={e => setEdit({ ...edit, url: e.target.value })} placeholder="https://…" />}
                <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={saveEdit}>Save</button><button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button></div>
              </div> : <>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}><span style={{ fontSize: 20 }}>{x.kind === 'file' ? '📎' : x.kind === 'link' ? '🔗' : x.kind === 'note' ? '🗒️' : '📄'}</span><b style={{ fontSize: 13.5, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', overflowWrap: 'anywhere' }}>{x.pinned ? '📌 ' : ''}{x.title}</b></div>
                {x.kind === 'note' && <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', lineHeight: 1.45, ...(more[x.id] ? {} : { display: '-webkit-box', WebkitLineClamp: 8, WebkitBoxOrient: 'vertical', overflow: 'hidden' }) }}>{x.body}</div>}
                {x.kind === 'note' && (x.body || '').split('\n').length + (x.body || '').length / 90 > 8 && <button type="button" className="btn btn-ghost" style={{ alignSelf: 'flex-start', padding: '0 4px', fontSize: 12 }} onClick={() => setMore({ ...more, [x.id]: !more[x.id] })}>{more[x.id] ? 'Show less' : 'Show more'}</button>}
                {x.kind === 'doc' && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{x.body}</div>}
                <div style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>{nm(x.created_by)} · {ago(x.updated_at || x.created_at)}{x.file_size ? ` · ${Math.max(1, Math.round(x.file_size / 1024))} KB` : ''}</div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 'auto' }}>
                  {x.kind === 'file' && <button className="btn btn-ghost" onClick={() => openFile(x)}>Open</button>}
                  {x.kind === 'link' && /^https?:\/\//.test(x.url || '') && <a className="btn btn-ghost" href={x.url} target="_blank" rel="noreferrer">Open ↗</a>}
                  {x.kind === 'doc' && <button className="btn btn-ghost" onClick={() => setOpenDoc(x.id)}>Open</button>}
                  {canEdit(x) && <button className="btn btn-ghost" onClick={() => setEdit({ id: x.id, title: x.title, body: x.body || '', url: x.url || '' })}>{x.kind === 'file' ? 'Rename' : '✎ Edit'}</button>}
                  <button className="btn btn-ghost" onClick={() => pin(x)}>{x.pinned ? 'Unpin' : 'Pin'}</button>
                  {canEdit(x) && <button className="btn btn-ghost" onClick={() => del(x)}>Delete</button>}
                </div>
              </>}
            </div>
          )
        })}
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
function Pco({ p, d, L, tz, reload, setErr, canManage }) {
  const pcoConn = d.conns.find(c => c.provider === 'planning_center')
  const linked = L.events.filter(e => e.source === 'planning_center')
  const choices = d.events.filter(e => e.source === 'planning_center' && !linked.some(x => x.id === e.id))
  return (
    <div>
      {!pcoConn && <SetupOnly><div className="card" style={{ marginBottom: 12 }}>Connect Planning Center in Executive Desk → Settings to pick the church events, rooms and registrations for this project.<Awaiting>a Planning Center Personal Access Token</Awaiting></div></SetupOnly>}
      <div className="card" style={{ marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {canManage && <SearchPick label="Link a Planning Center event" options={choices.map(e => ({ id: e.id, date: dkeyIn(e.starts_at, tz), label: `${fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })} · ${e.title}` }))} from={p.start_date || todayKey()} onPick={id => linkRef(p, d, 'event', id, reload, setErr)} />}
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
      {/* setup note — never in his view (Chelsea 12/16) */}
      <SetupOnly><div className="card" style={{ marginTop: 12, fontSize: 13 }}>Creating events, booking rooms and opening registrations from inside this project is next — today they're made in Planning Center and show here once linked.<Awaiting>Planning Center write access (create events, book rooms) from Executive Desk</Awaiting></div></SetupOnly>
    </div>
  )
}

// ---------- Trips & events ----------
function Linked({ p, d, h, L, tz, reload, setErr, canManage, execView }) {
  // the project's dates: About start/end, else its scheduled dates
  const ds = h.dates.map(x => x.starts_at.slice(0, 10)).sort()
  const from = h.hub?.start_date || ds[0] || todayKey()
  const to = h.hub?.end_date || ds[ds.length - 1] || from
  const notLinked = d.trips.filter(t => !L.trips.some(x => x.id === t.id))
  // trips whose dates overlap the project's (Chelsea 12/16)
  const suggested = (h.hub?.start_date || ds.length) ? notLinked.filter(t => t.start_date && t.start_date <= addDayK(to, 2) && (t.end_date || t.start_date) >= addDayK(from, -2)) : []
  const ticketed = d.events.filter(e => e.source !== 'planning_center')
  const linkedTicketed = L.events.filter(e => e.source !== 'planning_center')
  const evOpts = ticketed.filter(e => !L.events.some(x => x.id === e.id)).map(e => ({ id: e.id, date: dkeyIn(e.starts_at, tz), label: `${fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })} · ${e.title}` }))
  const calOpts = d.cal.filter(e => !L.cal.some(x => x.id === e.id)).map(e => ({ id: e.id, date: e.all_day ? e.start_at.slice(0, 10) : dkeyIn(e.start_at, tz), label: `${e.all_day ? fmt(e.start_at, 'UTC', { weekday: 'short', month: 'short', day: 'numeric' }) + ' · all day' : fmt(e.start_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${e.title}`, sub: e.calendar_name }))
  const showTicketed = linkedTicketed.length > 0 || (!execView && ticketed.length > 0)
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}><b>Trips</b>{canManage && <SearchPick label="Link a trip" options={notLinked.map(t => ({ id: t.id, date: t.start_date || '', label: `${t.title}${t.destination && t.destination !== t.title ? ' · ' + t.destination : ''} · ${tripRangeOf(t)}` }))} from={addDayK(from, -30)} onPick={id => linkRef(p, d, 'trip', id, reload, setErr)} />}</div>
        {canManage && suggested.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: '8px 10px', borderRadius: 10, background: 'var(--accent-bg)', marginBottom: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>Matches this project's dates:</span>
          {suggested.map(t => <button key={t.id} className="btn btn-ghost" onClick={() => linkRef(p, d, 'trip', t.id, reload, setErr)}>+ ✈️ {t.destination || t.title} · {tripRangeOf(t)}</button>)}
        </div>}
        {L.trips.map(t => {
          const items = tripBookings(d, t, tz)
          return <div key={t.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>✈️ {t.title}{t.destination && t.destination !== t.title ? ' · ' + t.destination : ''}</b>{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'trip', t.id, reload)}>Unlink</button>}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{tripRangeOf(t)}{t.purpose ? ' · ' + t.purpose : ''}</div>
            {/* flights and hotels for the linked trip, right here (Chelsea 12/16) */}
            {items.map(i => <div key={i.id} style={{ fontSize: 12.5, marginTop: 4, display: 'flex', gap: 6 }}><span>{{ flight: '✈️', hotel: '🏨', car: '🚗', ride: '🚕' }[i.kind] || '📌'}</span><span><b>{i.kind === 'flight' && i.details?.from ? `${i.details.from} → ${i.details.to}` : i.vendor}</b>{i.kind === 'flight' ? ` · ${[i.vendor, i.details?.flight].filter(Boolean).join(' ')}` : ''}{i.confirmation ? ' · #' + i.confirmation : ''}{i.details?.seat ? ' · seat ' + i.details.seat : ''} · {fmt(i.start_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{i.end_at ? ' → ' + fmt(i.end_at, tz, { hour: 'numeric', minute: '2-digit' }) : ''}</span></div>)}
            {!items.length && <div style={{ fontSize: 12.5, color: 'var(--ink-faint)', marginTop: 4 }}>No flights or hotel found yet. Add them on the trip in Travel, or under Schedule.</div>}
          </div>
        })}
        {!L.trips.length && <Empty>No trips linked. Trips (with their flights, hotels, cars and rides) come from the Travel tab.</Empty>}
      </div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}><b>Calendar events</b>{canManage && <SearchPick label="Link a calendar event" options={calOpts} from={from} onPick={id => linkRef(p, d, 'cal_event', id, reload, setErr)} />}</div>
        {L.cal.map(e => <div key={e.id} style={{ display: 'flex', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}><span style={{ flex: 1 }}>📅 {fmt(e.start_at, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {e.title}</span>{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'cal_event', e.id, reload)}>Unlink</button>}</div>)}
        {!L.cal.length && <Empty>No calendar events linked.</Empty>}
      </div>
      {showTicketed && <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}><b>Ticketed events</b>{canManage && <SearchPick label="Link an event" options={evOpts} from={from} onPick={id => linkRef(p, d, 'event', id, reload, setErr)} />}</div>
        {linkedTicketed.map(e => <div key={e.id} style={{ display: 'flex', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}><span style={{ flex: 1 }}>🎟️ <b>{e.title}</b> · {fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })}</span>{e.tickets_sold != null && <span>{e.tickets_sold}{e.capacity ? '/' + e.capacity : ''} sold</span>}{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'event', e.id, reload)}>Unlink</button>}</div>)}
        {!linkedTicketed.length && <Empty>No ticketed events linked.</Empty>}
      </div>}
    </div>
  )
}

// ---------- Meetings ----------
function MeetingsSec({ p, d, h, L, tz, reload, setErr, canManage, nm, execView }) {
  const [f, setF] = useState(null)
  const opts = d.meetings.filter(m => !L.meetings.some(x => x.id === m.id)).map(m => ({ id: m.id, date: (m.started_at || m.meeting_date || '').slice(0, 10), label: `${fmt(m.started_at || m.meeting_date, tz, { month: 'short', day: 'numeric' })} · ${m.title}` }))
  const notetaker = d.meetings.length > 0
  async function save() {
    if (!f.title.trim()) { setErr('Give the recap a title.'); return }
    const row = { kind: 'recap', title: f.title.trim(), body: f.summary, meta: { date: f.date || null, decisions: f.decisions.split('\n').map(x => x.trim()).filter(Boolean), actions: f.actions.split('\n').map(x => x.trim()).filter(Boolean) }, updated_at: new Date().toISOString() }
    const { error } = f.id ? await supabase.from('exec_project_files').update(row).eq('id', f.id) : await supabase.from('exec_project_files').insert({ ...row, project_id: p.id, desk_id: d.desk.id })
    if (error) setErr(error.message); else { setF(null); reload() }
  }
  async function del(r) { if (!window.confirm(`Delete the recap “${r.title}”?`)) return; await supabase.from('exec_project_files').delete().eq('id', r.id); reload() }
  const list = [
    ...L.meetings.map(m => ({ key: 'm' + m.id, at: m.started_at || m.meeting_date, m })),
    ...h.recaps.map(r => ({ key: 'r' + r.id, at: r.meta?.date ? r.meta.date + 'T12:00:00Z' : r.created_at, r })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at))
  return (
    <div>
      {!execView && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
        <button className="btn btn-primary" onClick={() => setF(f ? null : { title: '', date: todayKey(), summary: '', decisions: '', actions: '' })}>+ Add a recap by hand</button>
        {canManage && <SearchPick label="Link a notetaker recap" options={opts} from={addDayK(todayKey(), -90)} onPick={id => linkRef(p, d, 'meeting', id, reload, setErr)} />}
      </div>}
      {!execView && !notetaker && <div className="card" style={{ marginBottom: 12, fontSize: 13 }}>
        No notetaker recordings for this desk's client yet, so there's nothing to link. The Command Center notetaker records meetings on calendars connected in Meetings{d.desk.client_id ? ' and tags them to the client' : ''}; you can also upload or paste a transcript there. <Link to="/meetings">Open Meetings ↗</Link> Until then, add the recap by hand.
      </div>}
      {f && <div className="card" style={{ display: 'grid', gap: 8, marginBottom: 12, maxWidth: 760 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 170px', gap: 8 }}><input className="field" placeholder="Meeting (e.g. Brazil planning call)" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /><input className="field" type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></div>
        <textarea className="field" rows={5} placeholder="Summary — what was discussed" value={f.summary} onChange={e => setF({ ...f, summary: e.target.value })} />
        <textarea className="field" rows={3} placeholder="Decisions (one per line)" value={f.decisions} onChange={e => setF({ ...f, decisions: e.target.value })} />
        <textarea className="field" rows={3} placeholder="Action items (one per line)" value={f.actions} onChange={e => setF({ ...f, actions: e.target.value })} />
        <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={save}>Save recap</button><button className="btn btn-ghost" onClick={() => setF(null)}>Cancel</button></div>
      </div>}
      {list.map(({ key, m, r }) => m ? <div key={key} className="card" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>{execView ? <b>{m.title}</b> : <Link to={`/meetings?meeting=${m.id}`} style={{ fontWeight: 700 }}>{m.title}</Link>}<span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{fmt(m.started_at || m.meeting_date, tz, { month: 'short', day: 'numeric', year: 'numeric' })}{canManage && <button className="btn btn-ghost" onClick={() => unlink(p, 'meeting', m.id, reload)}>Unlink</button>}</span></div>
        {m.summary && <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>{String(m.summary).slice(0, 500)}</div>}
        {(m.decisions || []).length > 0 && <div style={{ fontSize: 13, marginTop: 6 }}><b>Decisions:</b> {(m.decisions || []).slice(0, 5).map(x => typeof x === 'string' ? x : x.text || x.decision).join(' · ')}</div>}
      </div> : <div key={key} className="card" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}><b>🎙️ {r.title}</b><span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{r.meta?.date ? dshort(r.meta.date) : ''} · added by {nm(r.created_by)}
          {(canManage) && <><button className="btn btn-ghost" onClick={() => setF({ id: r.id, title: r.title, date: r.meta?.date || '', summary: r.body || '', decisions: (r.meta?.decisions || []).join('\n'), actions: (r.meta?.actions || []).join('\n') })}>✎ Edit</button><button className="btn btn-ghost" onClick={() => del(r)}>Delete</button></>}</span></div>
        {r.body && <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{r.body}</div>}
        {r.meta?.decisions?.length > 0 && <div style={{ fontSize: 13, marginTop: 6 }}><b>Decisions:</b><ul style={{ margin: '2px 0', paddingLeft: 20 }}>{r.meta.decisions.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        {r.meta?.actions?.length > 0 && <div style={{ fontSize: 13, marginTop: 6 }}><b>Action items:</b><ul style={{ margin: '2px 0', paddingLeft: 20 }}>{r.meta.actions.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      </div>)}
      {!list.length && <Empty>No meeting recaps for this project yet.</Empty>}
    </div>
  )
}

// ---------- People ----------
function People({ p, d, h, nm, reload, setErr, canManage, people }) {
  const blank = { who: '', name: '', email: '', phone: '', role: '' }
  const [f, setF] = useState(blank)
  const [edit, setEdit] = useState(null)
  async function add() {
    const row = f.who ? { profile_id: f.who, role: f.role || null, phone: f.phone.trim() || null } : { name: f.name.trim(), email: f.email.trim() || null, phone: f.phone.trim() || null, role: f.role || null }
    if (!f.who && !row.name) { setErr('Add a name, or pick someone with a login.'); return }
    const { error } = await supabase.from('exec_project_people').insert({ ...row, project_id: p.id, desk_id: d.desk.id })
    if (error) setErr(error.message.includes('duplicate') ? 'That person is already on this project.' : error.message); else { setF(blank); reload() }
  }
  async function saveEdit() {
    const { error } = await supabase.from('exec_project_people').update({ role: edit.role || null, phone: edit.phone || null, email: edit.email || null, ...(edit.profile_id ? {} : { name: edit.name }) }).eq('id', edit.id)
    if (error) setErr(error.message); else { setEdit(null); reload() }
  }
  async function remove(x) { if (!window.confirm(`Take ${x.profile_id ? nm(x.profile_id) : x.name} off this project?`)) return; await supabase.from('exec_project_people').delete().eq('id', x.id); reload() }
  const waLink = ph => 'https://wa.me/' + ph.replace(/[^\d]/g, '')
  return (
    <div>
      <div className="card" style={{ padding: '4px 14px', marginBottom: 12 }}>
        {people.map(x => {
          const name = x.isExec ? x.name : x.profile_id ? nm(x.profile_id) : x.name
          if (edit?.id === x.id) return <div key={x.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6, padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
            {!x.profile_id && <input className="field" value={edit.name || ''} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="Name" />}
            <input className="field" value={edit.role || ''} onChange={e => setEdit({ ...edit, role: e.target.value })} placeholder="Role on this project" />
            <input className="field" value={edit.phone || ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} placeholder="Phone / WhatsApp" />
            {!x.profile_id && <input className="field" value={edit.email || ''} onChange={e => setEdit({ ...edit, email: e.target.value })} placeholder="Email" />}
            <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={saveEdit}>Save</button><button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button></div>
          </div>
          return <div key={x.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
            <Avatar name={name} color={p.color || '#0089A6'} />
            <div style={{ flex: 1, minWidth: 200 }}><b style={{ fontSize: 13.5 }}>{name}</b><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{x.role || (x.profile_id ? 'Command Center login' : 'No login')}{x.email ? ' · ' + x.email : ''}
              {x.phone && <> · <a href={'tel:' + x.phone.replace(/[^\d+]/g, '')}>{x.phone}</a> · <a href={waLink(x.phone)} target="_blank" rel="noreferrer">WhatsApp</a></>}</div></div>
            {canManage && !x.isExec && <button className="btn btn-ghost" onClick={() => setEdit({ ...x })}>✎ Edit</button>}
            {canManage && !x.isExec && <button className="btn btn-ghost" onClick={() => remove(x)}>Remove</button>}
          </div>
        })}
        {!people.length && <Empty>No one on this project yet.</Empty>}
      </div>
      {canManage && <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
        <select className="field" value={f.who} onChange={e => setF({ ...f, who: e.target.value })}><option value="">Someone without a login…</option>{h.choices.filter(c => !h.people.some(x => x.profile_id === c.id)).map(c => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select>
        {!f.who && <input className="field" placeholder="Name (e.g. Lauren, an elder)" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />}
        {!f.who && <input className="field" placeholder="Email (optional)" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} />}
        <input className="field" placeholder="Phone or WhatsApp (optional)" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} />
        <input className="field" placeholder="Role on this project (e.g. Lead, Host pastor)" value={f.role} onChange={e => setF({ ...f, role: e.target.value })} />
        <button className="btn btn-primary" onClick={add}>Add person</button>
      </div>}
      <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 10 }}><b>Adding someone here doesn't send them anything</b> — it's the project's contact list. People with a login only get a notification when someone @mentions them. To let someone open the project, add them to the desk in Settings → People with access.</div>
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
      <input className="field" placeholder="One-line description (shows at the top of the project)" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} />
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
// Searchable picker that starts at the project's dates (Chelsea 12/16: the calendar list started in November with no search)
function SearchPick({ label, options, from, onPick }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [earlier, setEarlier] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const off = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off)
  }, [open])
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const sorted = [...options].sort((a, b) => (a.date || '').localeCompare(b.date || ''))
  const shown = sorted.filter(o => (earlier || words.length || !from || !o.date || o.date >= from) && words.every(w => (o.label + ' ' + (o.sub || '')).toLowerCase().includes(w))).slice(0, 60)
  const hiddenEarlier = !earlier && !words.length && from ? sorted.filter(o => o.date && o.date < from).length : 0
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="btn btn-ghost" disabled={!options.length} onClick={() => setOpen(v => !v)}>{options.length ? label + '…' : label + ' (none to link)'}</button>
      {open && <div className="card" style={{ position: 'absolute', right: 0, top: 'calc(100% + 4px)', zIndex: 50, width: 380, maxWidth: '86vw', padding: 8, boxShadow: '0 10px 30px rgba(0,0,0,.18)' }}>
        <input className="field" autoFocus style={{ width: '100%' }} placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} />
        {from && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', margin: '4px 2px' }}>{words.length ? 'Searching every date' : earlier ? 'Every date' : `From ${dshort(from)} on`}{hiddenEarlier > 0 && <button type="button" className="btn btn-ghost" style={{ padding: '0 6px', fontSize: 11.5 }} onClick={() => setEarlier(true)}>show {hiddenEarlier} earlier</button>}</div>}
        <div style={{ maxHeight: 300, overflowY: 'auto' }}>
          {shown.map(o => <button key={o.id} type="button" onClick={() => { onPick(o.id); setOpen(false); setQ('') }} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 0, borderRadius: 6, padding: '6px 8px', cursor: 'pointer', fontSize: 13, color: 'var(--ink)' }} onMouseEnter={e => { e.currentTarget.style.background = 'var(--accent-bg)' }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>
            {o.label}{o.sub && <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-faint)' }}>{o.sub}</span>}
          </button>)}
          {!shown.length && <Empty>Nothing matches.</Empty>}
        </div>
      </div>}
    </div>
  )
}
async function linkRef(p, d, kind, id, reload, setErr) {
  const { error } = await supabase.from('exec_project_links').insert({ project_id: p.id, desk_id: d.desk.id, kind, ref_id: id })
  if (error) setErr(error.message); else reload()
}
async function unlink(p, kind, id, reload) {
  await supabase.from('exec_project_links').delete().eq('project_id', p.id).eq('kind', kind).eq('ref_id', id)
  reload()
}
