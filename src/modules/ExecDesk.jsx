// ============================================================
// EXECUTIVE DESK (Becky 12/10) — sellable module, one desk per executive.
// Everything an executive and their assistant need in one place, instead of Gmail + TripIt + Basecamp + Calendly + Expensify hunting:
//   Today      → verse/quote, this week, decisions waiting, inbox needs, action list, trips, reach, events, books
//   Inbox      → AI-triaged email from every connected inbox (urgent / decision / needs action / FYI), AI reply drafts → Gmail Drafts
//   Calendar   → next two weeks from every connected calendar, trips and day off shaded
//   Travel     → trips with flights / hotels / cars / rides pulled from confirmation emails
//   Tasks      → the desk's client tasks + projects (Command Center Projects, same rules)
//   Events     → Planning Center (church), Ticket Tailor, manual
//   Meetings   → recaps for the desk's client (Meetings notetaker)
//   Receipts   → receipts found in email, ready to drop into Expensify
//   Reach      → Facebook / Instagram / LinkedIn weekly numbers
//   Books      → monthly units / royalties / KENP per title
//   Settings   → profile, church switch, ALL connections, triage rules, people, verses/quotes, sample data
// Data: exec_* tables (RLS _exec_ok). Connections + sync: edge function exec-desk (cron every 15 min).
// Church switch: adds Planning Center, verse of the day, pastor wording. Off = any executive in any business.
// ============================================================
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import ExecProjects from './ExecProjects'
import DeskChat from './ExecChat'
import { useAuth } from '../lib/auth'

const DAY = 864e5
const money = n => n == null ? '—' : '$' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const num = n => n == null ? '—' : Number(n).toLocaleString()
const ago = iso => { const m = (Date.now() - new Date(iso)) / 60000; return m < 60 ? Math.max(1, Math.round(m)) + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago' }
const fmt = (iso, tz, o) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: tz, ...o }) : ''
const dkey = (d, tz) => new Date(d).toLocaleDateString('en-CA', { timeZone: tz })   // YYYY-MM-DD in the desk's time zone
const TRIAGE = {
  urgent: { label: 'Urgent', color: '#ef4444', info: 'Needs the executive today — deadlines, VIPs, anything matching the urgent words in Settings.' },
  decision: { label: 'Decision needed', color: '#8b5cf6', info: 'Waiting on the executive\'s yes or no. These also appear under Decisions waiting on Today.' },
  needs_action: { label: 'Needs action', color: '#f59e0b', info: 'Something the assistant should do: book, reply, schedule, file.' },
  fyi: { label: 'FYI', color: '#0ea5e9', info: 'Worth reading, nothing to do — confirmations, updates.' },
  low: { label: 'Low', color: '#94a3b8', info: 'Newsletters, promotions and receipts. Receipts are also copied to the Receipts tab.' },
}
const TRIP_ICON = { flight: '✈️', hotel: '🏨', car: '🚗', ride: '🚕', other: '📌' }

// ⓘ definition — opens BELOW the label so it never covers it.
function Info({ text }) {
  const [on, setOn] = useState(false)
  return (
    <span style={{ position: 'relative', display: 'inline-block', marginLeft: 5 }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)} onClick={e => { e.stopPropagation(); setOn(v => !v) }}>
      <span style={{ cursor: 'help', fontSize: 11, color: 'var(--ink-faint)', fontWeight: 600 }}>ⓘ</span>
      {on && <span style={{ position: 'absolute', top: 'calc(100% + 6px)', left: -8, zIndex: 60, width: 250, padding: '8px 10px', borderRadius: 8, background: 'var(--ink)', color: 'var(--surface, #fff)', fontSize: 12, fontWeight: 400, lineHeight: 1.4, textTransform: 'none', letterSpacing: 0, boxShadow: '0 6px 20px rgba(0,0,0,.18)' }}>{text}</span>}
    </span>
  )
}
const Awaiting = ({ children }) => <div style={{ color: 'var(--danger, #dc2626)', fontWeight: 800, fontSize: 12.5, marginTop: 6 }}>Awaiting {children} to complete</div>
const H = ({ children, info, right }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
    <div style={{ fontWeight: 700, fontSize: 14.5 }}>{children}{info && <Info text={info} />}</div>{right}
  </div>
)
function Tile({ label, value, info, color, onClick, sub }) {
  return (
    <button type="button" onClick={onClick} className="card" style={{ textAlign: 'left', cursor: onClick ? 'pointer' : 'default', padding: '14px 16px', borderTop: `3px solid ${color || 'var(--accent)'}` }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)' }}>{label}{info && <Info text={info} />}</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4, color: 'var(--ink)' }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>{sub}</div>}
    </button>
  )
}
const Empty = ({ children }) => <div style={{ color: 'var(--ink-soft)', fontSize: 13, padding: '8px 0' }}>{children}</div>
const Tag = ({ color, children }) => <span className="badge" style={{ background: color + '22', color, fontWeight: 700 }}>{children}</span>
const Row = ({ children, onClick, style }) => <div onClick={onClick} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--line-soft, var(--line))', cursor: onClick ? 'pointer' : 'default', ...style }}>{children}</div>

async function fn(body) {
  const { data, error } = await supabase.functions.invoke('exec-desk', { body })
  if (error) {
    let msg = error.message
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error } catch { /* keep */ }
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

export default function ExecDesk({ portal = null }) {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const [desks, setDesks] = useState(null)
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [note, setNote] = useState('')
  const [preview, setPreview] = useState(false)
  const [unread, setUnread] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const deskId = portal?.deskId || params.get('desk') || desks?.[0]?.id || ''
  const tab = params.get('tab') || 'today'
  const setTab = t => { const p = new URLSearchParams(params); p.set('tab', t); if (deskId) p.set('desk', deskId); p.delete('google'); p.delete('msg'); setParams(p, { replace: true }) }
  const loadUnread = useCallback(() => {
    if (!deskId) return
    supabase.rpc('exec_chat_unread', { p_desk: deskId }).then(({ data }) => setUnread((data || []).reduce((a, x) => a + (x.unread || 0), 0)))
  }, [deskId])
  useEffect(() => { loadUnread(); const t = setInterval(loadUnread, 60000); return () => clearInterval(t) }, [loadUnread])

  useEffect(() => { supabase.rpc('exec_my_desks').then(({ data, error }) => { if (error) setErr(error.message); else setDesks(data || []) }) }, [])
  useEffect(() => {
    const g = params.get('google')
    if (g === 'connected') setNote('Google connected: ' + (params.get('msg') || '') + ' — pulling the inbox and calendar now…')
    if (g === 'error') setErr('Google connection failed: ' + (params.get('msg') || 'unknown'))
  }, [params])

  const load = useCallback(async () => {
    if (!deskId) return
    const desk = await supabase.from('exec_desks').select('*').eq('id', deskId).single()
    if (desk.error) { setErr(desk.error.message); return }
    const c = desk.data.client_id
    const since = new Date(Date.now() - 2 * DAY).toISOString()
    const q = (t) => supabase.from(t).select('*').eq('desk_id', deskId)
    const [conns, emails, trips, items, receipts, cal, events, metrics, books, decisions, quotes, members, tasks, projects, meetings, verse] = await Promise.all([
      q('exec_connections').order('provider'),
      q('exec_emails').order('received_at', { ascending: false }).limit(300),
      q('exec_trips').order('start_date'),
      q('exec_trip_items').order('start_at'),
      q('exec_receipts').order('txn_date', { ascending: false }).limit(300),
      q('exec_cal_events').gte('end_at', since).order('start_at').limit(500),
      q('exec_events').gte('starts_at', since).order('starts_at').limit(200),
      q('exec_metrics').order('week_start', { ascending: false }).limit(60),
      q('exec_books').order('month', { ascending: false }).limit(120),
      q('exec_decisions').order('created_at', { ascending: false }).limit(100),
      q('exec_quotes').order('text'),
      supabase.from('exec_desk_members').select('user_id, role, profiles(full_name)').eq('desk_id', deskId),
      c ? supabase.rpc('exec_desk_tasks', { p_desk: deskId }) : { data: [] },
      c ? supabase.from('projects').select('id, name, color').eq('client_id', c).is('deleted_at', null).order('name') : { data: [] },
      c ? supabase.from('meetings').select('id, title, meeting_date, started_at, duration_min, summary, decisions, status').eq('client_id', c).order('started_at', { ascending: false, nullsFirst: false }).limit(25) : { data: [] },
      supabase.rpc('exec_quote_today', { p_desk: deskId }),
    ])
    setErr('')
    setD({ desk: desk.data, conns: conns.data || [], emails: emails.data || [], trips: trips.data || [], items: items.data || [], receipts: receipts.data || [],
      cal: cal.data || [], events: events.data || [], metrics: metrics.data || [], books: books.data || [], decisions: decisions.data || [], quotes: quotes.data || [],
      members: members.data || [], tasks: (tasks.data || []).filter(t => t.status !== 'done'), doneTasks: (tasks.data || []).filter(t => t.status === 'done'), projects: projects.data || [], meetings: meetings.data || [], verse: (verse.data || [])[0] || null })
  }, [deskId])
  useEffect(() => { setD(null); load() }, [load])
  // first load after a Google connect: pull right away
  useEffect(() => {
    if (params.get('google') === 'connected' && d?.desk?.id) { sync() }   // eslint-disable-line react-hooks/exhaustive-deps
  }, [d?.desk?.id])                                                       // eslint-disable-line react-hooks/exhaustive-deps

  async function sync() {
    setSyncing(true); setErr('')
    try {
      const r = await fn({ op: 'sync', desk_id: deskId })
      const bad = (r.results || []).filter(x => !x.ok)
      setNote((r.results || []).length ? (r.results || []).map(x => `${x.provider}: ${x.detail}`).join(' · ') : 'Nothing connected yet — add connections in Settings.')
      if (bad.length) setErr(bad.map(x => `${x.provider}: ${x.detail}`).join(' · '))
    } catch (e) { setErr(e.message) }
    setSyncing(false); load()
  }

  if (err && !d) return <div className="page"><h1 className="page-title">Executive Desk</h1><div className="card" style={{ marginTop: 16 }}>{err}</div></div>
  if (!desks) return <div className="page"><p className="page-sub">Loading…</p></div>
  if (!desks.length) return <div className="page"><h1 className="page-title">Executive Desk</h1><p className="page-sub">You haven't been added to an Executive Desk yet.</p><NewDesk onDone={id => { setParams({ desk: id, tab: 'settings' }); supabase.rpc('exec_my_desks').then(({ data }) => setDesks(data || [])) }} /></div>
  if (!d) return <div className="page"><p className="page-sub">Loading…</p></div>

  const me = desks.find(x => x.id === deskId)
  const role = me?.my_role || 'staff'
  const isMgr = role === 'admin' || role === 'assistant'
  // Executive view (Chelsea 12/10): what the executive sees — only shared projects/tasks, simple statuses, "Team" for names.
  const execView = !isMgr || preview
  const canManage = isMgr && !preview
  const church = d.desk.is_church
  const demo = [d.emails, d.trips, d.receipts, d.events, d.metrics, d.books].some(a => a.some(x => x.is_demo))
  const TABS = [
    ['today', 'Today', '🏠'], ['inbox', 'Inbox', '📥'], ['chat', 'Chat', '💬'], ['tasks', 'Projects', '🗂️'], ['calendar', 'Calendar', '📅'], ['travel', 'Travel', '✈️'],
    ['events', church ? 'Church events' : 'Events', church ? '⛪' : '🎟️'], ['meetings', 'Meetings', '🎙️'], ['receipts', 'Receipts', '🧾'], ['reach', 'Reach', '📣'], ['books', 'Books', '📚'],
    ...(canManage ? [['settings', 'Settings', '⚙️']] : []),
  ]
  const P = { d, tz: d.desk.timezone, canManage, execView, isMgr, reload: load, setTab, setErr, setNote, uid: user?.id }
  const brand = d.desk.brand_primary || '#0089A6'
  const brand2 = d.desk.brand_secondary || brand
  // Their brand (Becky 12/10): the desk's colors drive buttons, links and the active menu item.
  const brandVars = { '--accent': brand, '--accent-bg': brand + '1f', '--grad-accent': `linear-gradient(135deg, ${brand}, ${brand2})`, '--accent-ink': '#ffffff' }
  const title = d.desk.portal_title || 'Executive Desk'
  const nav = (
    <nav style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {TABS.map(([k, l, ic]) => <button key={k} type="button" onClick={() => { setTab(k); setMenuOpen(false) }} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', border: 0, borderRadius: 10, padding: '9px 12px', cursor: 'pointer', fontSize: 14, fontWeight: tab === k ? 700 : 500, background: tab === k ? brand + '1f' : 'transparent', color: tab === k ? brand : 'var(--ink)', boxShadow: tab === k ? `inset 3px 0 0 ${brand}` : 'none' }}>
        <span style={{ width: 20, textAlign: 'center' }}>{ic}</span><span style={{ flex: 1 }}>{l}</span>
        {k === 'chat' && unread > 0 && <span className="badge" style={{ background: brand, color: '#fff' }}>{unread}</span>}
      </button>)}
    </nav>
  )
  const logo = d.desk.logo_url ? <img src={d.desk.logo_url} alt={d.desk.org_name || 'Logo'} style={{ maxWidth: '100%', maxHeight: 64, objectFit: 'contain' }} /> : <div style={{ fontWeight: 800, fontSize: 17, color: brand }}>{d.desk.org_name || d.desk.exec_name}</div>
  const sidebar = (
    <aside style={{ width: 220, flex: '0 0 220px', display: 'flex', flexDirection: 'column', gap: 14, padding: portal ? '18px 12px' : '4px 8px 4px 0', borderRight: '1px solid var(--line)', background: portal ? 'var(--surface, var(--card))' : 'transparent', position: portal ? 'sticky' : 'static', top: 0, height: portal ? '100vh' : 'auto', overflowY: 'auto' }} className="exec-side">
      <div style={{ padding: '0 6px' }}>{logo}<div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 6 }}>{title}</div></div>
      {nav}
      {portal && <div style={{ marginTop: 'auto', fontSize: 12.5, color: 'var(--ink-soft)', padding: '0 6px' }}>
        <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{portal.userName}</div>
        <button className="btn btn-ghost" style={{ marginTop: 6, width: '100%' }} onClick={portal.onSignOut}>Sign out</button>
        <div style={{ fontSize: 11, marginTop: 10, color: 'var(--ink-faint)' }}>Powered by Opsis CX</div>
      </div>}
    </aside>
  )
  return (
    <div className={portal ? '' : 'page'} style={{ ...brandVars, ...(portal ? { display: 'flex', minHeight: '100vh', background: 'var(--canvas, var(--bg))' } : {}) }}>
      <style>{`@media (max-width: 820px){ .exec-shell{ flex-direction:column } .exec-side{ display:none !important } .exec-mtop{ display:flex !important } .exec-side.open{ display:flex !important; width:100% !important; height:auto !important; position:static !important; border-right:0 !important } }`}</style>
      <div className="exec-shell" style={{ display: 'flex', gap: 18, flex: 1, minWidth: 0 }}>
        <div className={'exec-side' + (menuOpen ? ' open' : '')} style={{ display: 'flex' }}>{sidebar}</div>
        <main style={{ flex: 1, minWidth: 0, padding: portal ? '22px 26px' : 0 }}>
          <div className="exec-mtop" style={{ display: 'none', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ maxWidth: 160 }}>{logo}</div>
            <button className="btn btn-ghost" onClick={() => setMenuOpen(v => !v)}>☰ Menu</button>
          </div>
          {menuOpen && <div className="card" style={{ marginBottom: 12 }}>{nav}</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h1 className="page-title" style={{ margin: 0 }}>{TABS.find(t => t[0] === tab)?.[1] || 'Executive Desk'}</h1>
              <p className="page-sub">{d.desk.exec_name}{d.desk.title ? ` · ${d.desk.title}` : ''}{d.desk.org_name ? ` · ${d.desk.org_name}` : ''}{demo && isMgr && <> · <b>includes sample data</b> (clear it in Settings once the real connections are in)</>}</p>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {!portal && desks.length > 1 && <select className="field" value={deskId} onChange={e => setParams({ desk: e.target.value, tab })}>{desks.map(x => <option key={x.id} value={x.id}>{x.exec_name}</option>)}</select>}
              {isMgr && <button className={'btn ' + (preview ? 'btn-primary' : 'btn-ghost')} onClick={() => { setPreview(v => !v); if (tab === 'settings') setTab('today') }} title="See exactly what the executive sees">{preview ? '✕ Exit preview' : `👁 Preview ${d.desk.exec_name.split(' ').slice(0, 2).join(' ')}'s view`}</button>}
              {canManage && <button className="btn btn-ghost" disabled={syncing} onClick={sync}>{syncing ? 'Refreshing…' : '↻ Refresh now'}</button>}
              {!portal && role === 'admin' && <NewDesk compact onDone={id => { supabase.rpc('exec_my_desks').then(({ data }) => { setDesks(data || []); setParams({ desk: id, tab: 'settings' }) }) }} />}
              {!portal && d.desk.subdomain && <a className="btn btn-ghost" href={`https://${d.desk.subdomain}.opsiscx.com`} target="_blank" rel="noreferrer">{d.desk.subdomain}.opsiscx.com ↗</a>}
            </div>
          </div>
          {preview && <div className="card" style={{ marginTop: 10, padding: '8px 12px', fontSize: 13, background: '#f59e0b22', borderColor: '#f59e0b' }}>Previewing what {d.desk.exec_name} sees: only projects and tasks shared with him, simple statuses, and “Team” instead of names. Settings are hidden.</div>}
          {note && <div className="card" style={{ marginTop: 10, padding: '8px 12px', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}><span>{note}</span><button className="btn btn-ghost" onClick={() => setNote('')}>✕</button></div>}
          {err && <div className="card" style={{ marginTop: 10, padding: '8px 12px', fontSize: 13, color: 'var(--danger, #dc2626)', display: 'flex', justifyContent: 'space-between' }}><span>{err}</span><button className="btn btn-ghost" onClick={() => setErr('')}>✕</button></div>}
          <div style={{ marginTop: 16 }}>
            {tab === 'today' && <Today {...P} />}
            {tab === 'inbox' && <Inbox {...P} />}
            {tab === 'chat' && <DeskChat d={d} canManage={canManage} onRead={loadUnread} />}
            {tab === 'calendar' && <CalendarTab {...P} />}
            {tab === 'travel' && <Travel {...P} />}
            {tab === 'tasks' && <ExecProjects d={d} tz={d.desk.timezone} canManage={canManage} execView={execView} allTasks={<Tasks {...P} />} />}
            {tab === 'events' && <Events {...P} />}
            {tab === 'meetings' && <Meetings {...P} />}
            {tab === 'receipts' && <Receipts {...P} />}
            {tab === 'reach' && <Reach {...P} />}
            {tab === 'books' && <Books {...P} />}
            {tab === 'settings' && canManage && <Settings {...P} role={role} />}
          </div>
        </main>
      </div>
    </div>
  )
}

// ---------------- helpers shared by tabs ----------------
function useDerived(d, tz) {
  return useMemo(() => {
    const now = Date.now()
    const open = d.emails.filter(e => e.status === 'open')
    const cnt = k => open.filter(e => e.triage === k).length
    const today = dkey(now, tz)
    const todays = d.cal.filter(e => dkey(e.start_at, tz) === today)
    const nextTrip = d.trips.filter(t => t.end_date && new Date(t.end_date + 'T23:59:00') >= new Date(now)).sort((a, b) => a.start_date.localeCompare(b.start_date))[0]
    const waiting = d.decisions.filter(x => x.status === 'waiting')
    const toUpload = d.receipts.filter(r => r.status === 'to_upload')
    return { open, cnt, todays, nextTrip, waiting, toUpload }
  }, [d, tz])
}
function weekDays(tz) {
  // Mon–Sun of the current week in the desk's time zone
  const todayKey = dkey(Date.now(), tz)
  const t = new Date(todayKey + 'T12:00:00Z')
  const mon = new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * DAY)
  return Array.from({ length: 7 }, (_, i) => new Date(mon.getTime() + i * DAY).toISOString().slice(0, 10))
}
const inTrip = (trips, day) => trips.find(t => t.start_date && t.end_date && day >= t.start_date && day <= t.end_date)
const dayName = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })

// ---------------- Today ----------------
function Today({ d, tz, setTab, canManage, reload, execView }) {
  const x = useDerived(d, tz)
  const desk = d.desk
  const hour = Number(fmt(new Date(), tz, { hour: 'numeric', hour12: false }))
  const first = desk.exec_name.replace(/^(Pastor|Dr\.?|Rev\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/i, '').split(' ')[0]
  const greet = (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening') + ', ' + (desk.is_church && /pastor/i.test(desk.exec_name + desk.title) ? 'Pastor ' + first : first)
  const days = weekDays(tz)
  const todayKey = dkey(Date.now(), tz)
  const lastWeek = d.metrics.length ? d.metrics[0].week_start : null
  const reach = d.metrics.filter(m => m.week_start === lastWeek)
  const lastBook = d.books.length ? d.books.filter(b => b.month === d.books[0].month) : []
  const upcomingTrips = d.trips.filter(t => t.end_date >= todayKey).slice(0, 3)
  const events = d.events.filter(e => new Date(e.starts_at) >= new Date()).slice(0, 4)
  return (
    <div>
      <div style={{ borderRadius: 16, padding: '22px 24px', color: '#fff', background: `linear-gradient(135deg, ${desk.brand_primary || '#0089A6'} 0%, color-mix(in srgb, ${desk.brand_secondary || desk.brand_primary || '#0089A6'} 35%, #021116) 100%)`, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18, alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: 13, opacity: .8 }}>{fmt(new Date(), tz, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
          <div style={{ fontSize: 26, fontWeight: 800, marginTop: 4 }}>{greet}</div>
          <div style={{ fontSize: 13.5, opacity: .9, marginTop: 6 }}>
            {x.todays.length} on the calendar today · {x.cnt('urgent')} urgent email{x.cnt('urgent') === 1 ? '' : 's'} · {x.waiting.length} decision{x.waiting.length === 1 ? '' : 's'} waiting
          </div>
        </div>
        {d.verse && <div style={{ borderLeft: `3px solid ${desk.brand_secondary || '#13D9E8'}`, paddingLeft: 14 }}>
          <div style={{ fontSize: 11, letterSpacing: '.08em', textTransform: 'uppercase', opacity: .75 }}>{desk.is_church ? 'Verse of the day' : 'Quote of the day'}</div>
          <div style={{ fontSize: 16, fontStyle: 'italic', marginTop: 4, lineHeight: 1.45 }}>“{d.verse.text}”</div>
          {d.verse.author && <div style={{ fontSize: 13, marginTop: 4, opacity: .85 }}>— {d.verse.author}</div>}
        </div>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginTop: 16 }}>
        <Tile label="Urgent emails" value={x.cnt('urgent')} color={TRIAGE.urgent.color} onClick={() => setTab('inbox')} info="Open emails the triage marked Urgent across every connected inbox." />
        <Tile label="Decisions waiting" value={x.waiting.length} color={TRIAGE.decision.color} info="Items waiting on the executive's yes or no — from email, meetings or added by the assistant." />
        <Tile label="Needs action" value={x.cnt('needs_action')} color={TRIAGE.needs_action.color} onClick={() => setTab('inbox')} info="Open emails the assistant needs to act on." />
        <Tile label="Today's calendar" value={x.todays.length} onClick={() => setTab('calendar')} info="Events on today's date (desk time zone) across connected calendars." />
        <Tile label="Receipts to upload" value={x.toUpload.length} color="#10b981" onClick={() => setTab('receipts')} sub={money(x.toUpload.reduce((a, r) => a + Number(r.amount || 0), 0))} info="Receipts found in email that haven't been marked uploaded to Expensify yet, and their total." />
        <Tile label="Next trip" value={x.nextTrip ? fmt(x.nextTrip.start_date + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' }) : '—'} onClick={() => setTab('travel')} sub={x.nextTrip?.destination} info="Start date of the next trip that hasn't ended yet." />
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <H info={`Monday to Sunday in ${tz}. Shaded days are travel (blue = domestic, purple = international); ${desk.day_off ? desk.day_off + ' is the day off (gray)' : 'set a day off in Settings'}. Items starting with {${desk.assistant_initials || 'XX'}} are the assistant's.`}>This week</H>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(110px, 1fr))', gap: 8, overflowX: 'auto' }}>
          {days.map(day => {
            const trip = inTrip(d.trips, day)
            const off = desk.day_off && dayName(day) === desk.day_off
            const evs = d.cal.filter(e => dkey(e.start_at, tz) === day)
            const bg = trip ? (trip.kind === 'international' ? '#8b5cf622' : '#0ea5e922') : off ? 'var(--bg-soft, #f3f4f6)' : 'transparent'
            return (
              <div key={day} style={{ border: day === todayKey ? '2px solid var(--accent)' : '1px solid var(--line)', borderRadius: 10, padding: 8, background: bg, minHeight: 110 }}>
                <div style={{ fontSize: 12, fontWeight: 700 }}>{new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', timeZone: 'UTC' })}</div>
                {trip && <div style={{ fontSize: 11, fontWeight: 700, color: trip.kind === 'international' ? '#7c3aed' : '#0369a1' }}>✈️ {trip.destination || trip.title}</div>}
                {off && <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>Day off</div>}
                {evs.slice(0, 5).map(e => {
                  const mine = desk.assistant_initials && e.title?.startsWith(`{${desk.assistant_initials}}`)
                  return <div key={e.id} title={e.title} style={{ fontSize: 11.5, marginTop: 4, padding: '2px 5px', borderRadius: 5, background: mine ? '#f59e0b22' : 'var(--accent-bg, #e0f2fe)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {!e.all_day && <b>{fmt(e.start_at, tz, { hour: 'numeric', minute: '2-digit' }).replace(':00', '')} </b>}{e.title}
                  </div>
                })}
                {evs.length > 5 && <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginTop: 3 }}>+{evs.length - 5} more</div>}
              </div>
            )
          })}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14, marginTop: 14 }}>
        <Decisions d={d} canManage={canManage} reload={reload} wide />
        <div className="card">
          <H info="The newest open Urgent, Decision and Needs-action emails. Open the Inbox for everything." right={<button className="btn btn-ghost" onClick={() => setTab('inbox')}>Inbox →</button>}>Inbox needs</H>
          {x.open.filter(e => ['urgent', 'decision', 'needs_action'].includes(e.triage)).slice(0, 6).map(e => (
            <Row key={e.id} onClick={() => setTab('inbox')}>
              <Tag color={TRIAGE[e.triage].color}>{TRIAGE[e.triage].label}</Tag>
              <div style={{ minWidth: 0, flex: 1 }}><div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.subject}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{e.from_name} · {e.inbox} · {ago(e.received_at)}</div></div>
            </Row>
          ))}
          {!x.open.some(e => ['urgent', 'decision', 'needs_action'].includes(e.triage)) && <Empty>Nothing waiting. 🎉</Empty>}
        </div>
        <TeamWork d={d} execView={execView} setTab={setTab} />
        <div className="card">
          <H info="Trips that haven't ended, with the bookings found in email." right={<button className="btn btn-ghost" onClick={() => setTab('travel')}>Travel →</button>}>Upcoming trips</H>
          {upcomingTrips.map(t => {
            const its = d.items.filter(i => i.trip_id === t.id)
            return <Row key={t.id}><div style={{ flex: 1 }}><div style={{ fontWeight: 600, fontSize: 13.5 }}>{t.title} · {t.destination}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{range(t)} · {its.map(i => TRIP_ICON[i.kind]).join(' ') || 'no bookings yet'}</div></div>{t.kind === 'international' && <Tag color="#8b5cf6">Intl</Tag>}</Row>
          })}
          {!upcomingTrips.length && <Empty>No trips coming up.</Empty>}
        </div>
        <div className="card">
          <H info="Latest week's followers and engagement per channel (Reach tab has the detail)." right={<button className="btn btn-ghost" onClick={() => setTab('reach')}>Reach →</button>}>Reach{lastWeek ? ` · week of ${fmt(lastWeek + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' })}` : ''}</H>
          {reach.map(m => <Row key={m.id}><b style={{ width: 90, fontSize: 13 }}>{m.channel}</b><span style={{ fontSize: 13 }}>{num(m.followers)} followers</span><span style={{ fontSize: 13, color: 'var(--ink-soft)', marginLeft: 'auto' }}>{num(m.engagement)} engagements</span></Row>)}
          {!reach.length && <Empty>No social numbers yet — connect Social in Settings.</Empty>}
        </div>
        <div className="card">
          <H info={d.desk.is_church ? 'Upcoming church events from Planning Center, ticketed events from Ticket Tailor, and any added by hand.' : 'Upcoming events from Ticket Tailor and any added by hand.'} right={<button className="btn btn-ghost" onClick={() => setTab('events')}>Events →</button>}>{d.desk.is_church ? "What's happening at church" : 'Events'}</H>
          {events.map(e => <Row key={e.id}><span style={{ fontSize: 12, width: 60, color: 'var(--ink-soft)' }}>{fmt(e.starts_at, tz, { month: 'short', day: 'numeric' })}</span><span style={{ flex: 1, fontSize: 13.5 }}>{e.title}</span>{e.tickets_sold != null && <span style={{ fontSize: 12 }}>{e.tickets_sold}{e.capacity ? '/' + e.capacity : ''} sold</span>}{e.registrations != null && <span style={{ fontSize: 12 }}>{e.registrations} registered</span>}</Row>)}
          {!events.length && <Empty>No upcoming events.</Empty>}
        </div>
        {lastBook.length > 0 && <div className="card">
          <H info="The most recent month in the Books tab: units sold, Kindle pages read (KENP) and royalties." right={<button className="btn btn-ghost" onClick={() => setTab('books')}>Books →</button>}>Books · {fmt(lastBook[0].month + 'T12:00:00Z', 'UTC', { month: 'long', year: 'numeric' })}</H>
          {lastBook.map(b => <Row key={b.id}><b style={{ flex: 1, fontSize: 13.5 }}>{b.title}</b><span style={{ fontSize: 13 }}>{num(b.units)} units</span><span style={{ fontSize: 13 }}>{money(b.royalties)}</span></Row>)}
        </div>}
      </div>
    </div>
  )
}

// What the team is doing for the executive (Chelsea 12/10): only shared tasks, grouped by his projects,
// simple statuses (In progress / Waiting on others / Done this week) and "Team" instead of names.
function TeamWork({ d, execView, setTab }) {
  const shared = d.tasks.filter(t => t.shared)
  const prog = shared.filter(t => t.simple_status === 'In progress')
  const wait = shared.filter(t => t.simple_status === 'Waiting on others')
  const done = d.doneTasks.filter(t => t.shared && t.done_at && Date.now() - new Date(t.done_at) < 7 * DAY)
  const Group = ({ title, color, items, info, max = 6 }) => <div style={{ marginBottom: 10 }}>
    <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color }}>{title} · {items.length}<Info text={info} /></div>
    {items.slice(0, max).map(t => <Row key={t.id}><span style={{ flex: 1, fontSize: 13.5, textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.name}</span><span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{t.project_name}</span><span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{execView ? 'Team' : (t.assignees || []).join(', ') || 'Team'}</span></Row>)}
    {items.length > max && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>+{items.length - max} more</div>}
    {!items.length && <Empty>None.</Empty>}
  </div>
  return (
    <div className="card">
      <H info={execView ? 'What the team is working on for you, by project.' : 'Only tasks shared with the executive show here — the team’s daily routines stay on your side. Share or hide in Projects.'} right={<button className="btn btn-ghost" onClick={() => setTab('tasks')}>Projects →</button>}>{execView ? 'What the team is handling' : 'What the executive sees'}</H>
      <Group title="In progress" color="#0089A6" items={prog} info="Shared tasks the team is working on." />
      <Group title="Waiting on others" color="#f59e0b" items={wait} info="Shared tasks held up by someone outside the team (marked Blocked in Projects)." />
      <Group title="Done this week" color="#059669" items={done} info="Shared tasks finished in the last 7 days." />
      {!shared.length && !execView && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>Nothing is shared yet. Create his projects (Brazil trip, CEO dinners…) in Projects — their tasks are shared automatically — or share single tasks from a team project.</div>}
    </div>
  )
}
const range = t => t.start_date ? `${fmt(t.start_date + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' })}${t.end_date && t.end_date !== t.start_date ? ' – ' + fmt(t.end_date + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' }) : ''}` : 'Dates TBD'
const PrioDot = ({ p }) => <span title={p} style={{ width: 9, height: 9, borderRadius: 9, flex: '0 0 9px', background: { critical: '#ef4444', high: '#f59e0b', medium: '#0ea5e9', low: '#94a3b8' }[p] || '#94a3b8' }} />

function Decisions({ d, canManage, reload, wide }) {
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState({ title: '', detail: '', suggestion: '', due_date: '' })
  const [other, setOther] = useState(null)
  const [answer, setAnswer] = useState('')
  const waiting = d.decisions.filter(x => x.status === 'waiting').sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'))
  const recent = d.decisions.filter(x => x.status === 'decided' && x.decided_at && Date.now() - new Date(x.decided_at) < 7 * DAY)
  async function add() {
    if (!f.title.trim()) return
    await supabase.from('exec_decisions').insert({ desk_id: d.desk.id, title: f.title.trim(), detail: f.detail || null, suggestion: f.suggestion || null, due_date: f.due_date || null, source: 'manual' })
    setF({ title: '', detail: '', suggestion: '', due_date: '' }); setAdding(false); reload()
  }
  async function decide(x, ans, text) {
    await supabase.from('exec_decisions').update({ status: 'decided', answer: ans, decision: text || (ans === 'yes' ? 'Yes' : ans === 'no' ? 'No' : 'Answered'), decided_at: new Date().toISOString() }).eq('id', x.id)
    setOther(null); setAnswer(''); reload()
  }
  async function undo(x) { await supabase.from('exec_decisions').update({ status: 'waiting', answer: null, decision: null, decided_at: null }).eq('id', x.id); reload() }
  return (
    <div className="card" style={{ gridColumn: wide ? '1 / -1' : undefined, borderTop: '3px solid #8b5cf6' }}>
      <H info="What we need from the executive, by when, and what the team suggests. One tap answers it; the team is notified on the desk." right={canManage && <button className="btn btn-ghost" onClick={() => setAdding(v => !v)}>+ Ask for a decision</button>}>Needs your decision{waiting.length ? ` · ${waiting.length}` : ''}</H>
      {adding && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 6, marginBottom: 10 }}>
        <input className="field" placeholder="What needs a decision?" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
        <input className="field" placeholder="What we need (short note)" value={f.detail} onChange={e => setF({ ...f, detail: e.target.value })} />
        <input className="field" placeholder="What we suggest" value={f.suggestion} onChange={e => setF({ ...f, suggestion: e.target.value })} />
        <input className="field" type="date" title="Needed by" value={f.due_date} onChange={e => setF({ ...f, due_date: e.target.value })} />
        <button className="btn btn-primary" onClick={add}>Add</button>
      </div>}
      {waiting.map(x => {
        const late = x.due_date && x.due_date < new Date().toISOString().slice(0, 10)
        return (
          <div key={x.id} style={{ borderBottom: '1px solid var(--line)', padding: '10px 0', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{x.title}</div>
              {x.detail && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 2 }}><b>We need:</b> {x.detail}</div>}
              {x.suggestion && <div style={{ fontSize: 12.5, marginTop: 2 }}><b>We suggest:</b> {x.suggestion}</div>}
              {x.due_date && <div style={{ fontSize: 12, marginTop: 2, color: late ? 'var(--danger, #dc2626)' : 'var(--ink-soft)' }}>Needed by {fmt(x.due_date + 'T12:00:00Z', 'UTC', { weekday: 'short', month: 'short', day: 'numeric' })}{late ? ' — past due' : ''}</div>}
            </div>
            {other === x.id ? <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 240 }}><input className="field" style={{ flex: 1 }} autoFocus placeholder="Your answer" value={answer} onChange={e => setAnswer(e.target.value)} onKeyDown={e => e.key === 'Enter' && decide(x, 'other', answer)} /><button className="btn btn-primary" onClick={() => decide(x, 'other', answer)}>Send</button></div> :
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-primary" style={{ background: '#059669', borderColor: '#059669' }} onClick={() => decide(x, 'yes')}>Yes</button>
                <button className="btn btn-primary" style={{ background: '#dc2626', borderColor: '#dc2626' }} onClick={() => decide(x, 'no')}>No</button>
                <button className="btn btn-ghost" onClick={() => { setOther(x.id); setAnswer('') }}>Reply…</button>
              </div>}
          </div>
        )
      })}
      {!waiting.length && <Empty>Nothing needs a decision right now.</Empty>}
      {recent.length > 0 && <div style={{ marginTop: 8, fontSize: 12.5, color: 'var(--ink-soft)' }}>
        <b>Answered this week:</b> {recent.map(x => <span key={x.id} style={{ marginRight: 10 }}>{x.title} — <b style={{ color: x.answer === 'yes' ? '#059669' : x.answer === 'no' ? '#dc2626' : 'var(--ink)' }}>{x.decision}</b>{canManage && <button className="btn btn-ghost" style={{ padding: '0 4px', fontSize: 11.5 }} onClick={() => undo(x)}>undo</button>}</span>)}
      </div>}
    </div>
  )
}

// ---------------- Inbox ----------------
function Inbox({ d, tz, canManage, reload, setErr }) {
  const [f, setF] = useState('attention')
  const [inbox, setInbox] = useState('')
  const [sel, setSel] = useState(null)
  const inboxes = [...new Set(d.emails.map(e => e.inbox).filter(Boolean))]
  const open = d.emails.filter(e => e.status === 'open' && (!inbox || e.inbox === inbox))
  const list = f === 'done' ? d.emails.filter(e => e.status === 'done' && (!inbox || e.inbox === inbox)) : f === 'attention' ? open.filter(e => ['urgent', 'decision', 'needs_action'].includes(e.triage)) : f === 'all' ? open : open.filter(e => e.triage === f)
  const order = ['urgent', 'decision', 'needs_action', 'fyi', 'low']
  const sorted = [...list].sort((a, b) => order.indexOf(a.triage) - order.indexOf(b.triage) || new Date(b.received_at) - new Date(a.received_at))
  const hasGoogle = d.conns.some(c => c.provider === 'google' && c.status !== 'not_connected')
  return (
    <div>
      {!hasGoogle && <div className="card" style={{ marginBottom: 12 }}>Connect Gmail in <b>Settings → Connections</b> to triage the real inbox. What you see now is sample data.<Awaiting>the executive's Gmail sign-in</Awaiting></div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
        {order.slice(0, 4).map(k => <Tile key={k} label={TRIAGE[k].label} value={open.filter(e => e.triage === k).length} color={TRIAGE[k].color} info={TRIAGE[k].info} onClick={() => setF(k)} />)}
      </div>
      <div style={{ display: 'flex', gap: 6, margin: '14px 0', flexWrap: 'wrap', alignItems: 'center' }}>
        {[['attention', 'Needs attention'], ['all', 'All open'], ...order.map(k => [k, TRIAGE[k].label]), ['done', 'Done']].map(([k, l]) => <button key={k} className={'btn ' + (f === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setF(k)}>{l}</button>)}
        {inboxes.length > 1 && <select className="field" value={inbox} onChange={e => setInbox(e.target.value)} style={{ marginLeft: 'auto' }}><option value="">All inboxes</option>{inboxes.map(i => <option key={i}>{i}</option>)}</select>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: sel ? 'minmax(280px, 1fr) minmax(320px, 1.2fr)' : '1fr', gap: 14 }}>
        <div className="card" style={{ padding: '4px 14px' }}>
          {sorted.map(e => (
            <Row key={e.id} onClick={() => setSel(e.id)} style={{ background: sel === e.id ? 'var(--accent-bg, #e0f2fe)' : undefined, margin: '0 -14px', padding: '10px 14px' }}>
              <Tag color={TRIAGE[e.triage].color}>{TRIAGE[e.triage].label}</Tag>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.subject || '(no subject)'}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.from_name} · {e.reason || e.snippet}</div>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>{e.inbox && inboxes.length > 1 ? e.inbox + ' · ' : ''}{ago(e.received_at)}</span>
            </Row>
          ))}
          {!sorted.length && <Empty>Nothing here.</Empty>}
        </div>
        {sel && <EmailPanel key={sel} e={d.emails.find(x => x.id === sel)} tz={tz} canManage={canManage} reload={reload} setErr={setErr} close={() => setSel(null)} conns={d.conns} />}
      </div>
    </div>
  )
}
function EmailPanel({ e, tz, canManage, reload, setErr, close, conns }) {
  const [draft, setDraft] = useState(e?.draft_reply || '')
  const [guide, setGuide] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  if (!e) return null
  const acct = conns.find(c => c.id === e.connection_id)?.account_label
  const gmailUrl = e.thread_id ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(acct || '')}#all/${e.thread_id}` : null
  async function write() { setBusy('draft'); try { const r = await fn({ op: 'draft', email_id: e.id, guidance: guide }); setDraft(r.draft); } catch (x) { setErr(x.message) } setBusy('') }
  async function toGmail() { setBusy('gmail'); try { await fn({ op: 'gmail_draft', email_id: e.id, body: draft }); setMsg('Saved to Gmail Drafts — review and send it from Gmail.'); reload() } catch (x) { setErr(x.message) } setBusy('') }
  async function setStatus(s) { await supabase.from('exec_emails').update({ status: s }).eq('id', e.id); reload(); if (s === 'done') close() }
  async function setTriage(t) { await supabase.from('exec_emails').update({ triage: t }).eq('id', e.id); reload() }
  return (
    <div className="card" style={{ alignSelf: 'start', position: 'sticky', top: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontWeight: 700, fontSize: 15 }}>{e.subject}</div>
        <button className="btn btn-ghost" onClick={close}>✕</button>
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', margin: '4px 0 10px' }}>{e.from_name} &lt;{e.from_email}&gt; · {fmt(e.received_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {e.inbox}</div>
      <div style={{ fontSize: 13.5, lineHeight: 1.5, background: 'var(--bg-soft, #f8fafc)', padding: 10, borderRadius: 8 }}>{e.snippet}</div>
      {e.reason && <div style={{ fontSize: 12.5, marginTop: 8 }}><b>Why it's {TRIAGE[e.triage].label}:</b> {e.reason}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
        <select className="field" value={e.triage} onChange={x => setTriage(x.target.value)}>{Object.entries(TRIAGE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        {e.status === 'open' ? <button className="btn btn-ghost" onClick={() => setStatus('done')}>✓ Done</button> : <button className="btn btn-ghost" onClick={() => setStatus('open')}>Reopen</button>}
        {gmailUrl && !String(e.gmail_id).startsWith('demo-') && <a className="btn btn-ghost" href={gmailUrl} target="_blank" rel="noreferrer">Open in Gmail ↗</a>}
      </div>
      {canManage && <div style={{ marginTop: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 13.5 }}>Reply draft<Info text="AI writes a draft in the executive's voice. Nothing is ever sent from here: 'Save to Gmail Drafts' puts it in Gmail so a person reviews and sends it." /></div>
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><input className="field" style={{ flex: 1 }} placeholder="Optional guidance (e.g. say yes, ask for dates)" value={guide} onChange={x => setGuide(x.target.value)} /><button className="btn btn-ghost" disabled={!!busy} onClick={write}>{busy === 'draft' ? 'Writing…' : '✨ Write draft'}</button></div>
        <textarea className="field" rows={6} style={{ width: '100%', marginTop: 6 }} value={draft} onChange={x => setDraft(x.target.value)} placeholder="Draft reply…" />
        <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
          <button className="btn btn-primary" disabled={!draft || !!busy} onClick={toGmail}>{busy === 'gmail' ? 'Saving…' : 'Save to Gmail Drafts'}</button>
          <button className="btn btn-ghost" onClick={() => navigator.clipboard?.writeText(draft)}>Copy</button>
          {msg && <span style={{ fontSize: 12.5, color: 'var(--ok, #059669)' }}>{msg}</span>}
        </div>
      </div>}
    </div>
  )
}

// ---------------- Calendar ----------------
function CalendarTab({ d, tz }) {
  const todayKey = dkey(Date.now(), tz)
  const days = Array.from({ length: 14 }, (_, i) => new Date(new Date(todayKey + 'T12:00:00Z').getTime() + i * DAY).toISOString().slice(0, 10))
  const cals = [...new Set(d.cal.map(e => e.calendar_name).filter(Boolean))]
  const palette = ['#0089A6', '#8b5cf6', '#f59e0b', '#10b981', '#ef4444', '#0ea5e9']
  const color = n => palette[Math.max(0, cals.indexOf(n)) % palette.length]
  const hasGoogle = d.conns.some(c => c.provider === 'google')
  return (
    <div>
      {!hasGoogle && <div className="card" style={{ marginBottom: 12 }}>Sample calendar shown. Connect Google in Settings to pull every calendar.<Awaiting>the executive's Google Calendar sign-in</Awaiting></div>}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 10, fontSize: 12.5 }}>
        {cals.map(c => <span key={c}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: color(c), marginRight: 5 }} />{c}</span>)}
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: '#0ea5e955', marginRight: 5 }} />Domestic trip</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: '#8b5cf655', marginRight: 5 }} />International trip</span>
        {d.desk.assistant_initials && <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: '#f59e0b55', marginRight: 5 }} />{`{${d.desk.assistant_initials}}`} = assistant's</span>}
      </div>
      <div className="card" style={{ padding: '4px 14px' }}>
        {days.map(day => {
          const trip = inTrip(d.trips, day)
          const off = d.desk.day_off && dayName(day) === d.desk.day_off
          const evs = d.cal.filter(e => dkey(e.start_at, tz) === day)
          const flights = d.items.filter(i => i.kind === 'flight' && i.start_at && dkey(i.start_at, tz) === day)
          return (
            <div key={day} style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--line)', background: trip ? (trip.kind === 'international' ? '#8b5cf611' : '#0ea5e911') : undefined }}>
              <div><div style={{ fontWeight: 700, fontSize: 13, color: day === todayKey ? 'var(--accent)' : undefined }}>{new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}</div>
                {trip && <div style={{ fontSize: 11.5, color: '#0369a1' }}>✈️ {trip.destination}</div>}{off && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Day off</div>}</div>
              <div>
                {flights.map(f => <div key={f.id} style={{ fontSize: 13, marginBottom: 4 }}>✈️ <b>{fmt(f.start_at, tz, { hour: 'numeric', minute: '2-digit' })}</b> {f.vendor} {f.details?.flight || ''} {f.details?.from ? `${f.details.from} → ${f.details.to}` : ''} <Tag color="#0ea5e9">Flight</Tag></div>)}
                {evs.map(e => {
                  const mine = d.desk.assistant_initials && e.title?.startsWith(`{${d.desk.assistant_initials}}`)
                  return <div key={e.id} style={{ fontSize: 13, marginBottom: 4, display: 'flex', gap: 8, alignItems: 'baseline' }}>
                    <span style={{ width: 8, height: 8, borderRadius: 2, background: mine ? '#f59e0b' : color(e.calendar_name), flex: '0 0 8px' }} />
                    <b style={{ width: 120, flex: '0 0 120px' }}>{e.all_day ? 'All day' : `${fmt(e.start_at, tz, { hour: 'numeric', minute: '2-digit' })}–${fmt(e.end_at, tz, { hour: 'numeric', minute: '2-digit' })}`}</b>
                    <span>{e.title}{e.location ? <span style={{ color: 'var(--ink-soft)' }}> · {e.location}</span> : ''}</span>
                    {e.link && /^https:/.test(e.link) && <a href={e.link} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>open ↗</a>}
                  </div>
                })}
                {!evs.length && !flights.length && <span style={{ fontSize: 12.5, color: 'var(--ink-faint)' }}>—</span>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------- Travel ----------------
function Travel({ d, tz, canManage, reload }) {
  const [adding, setAdding] = useState(false)
  const [t, setT] = useState({ title: '', destination: '', start_date: '', end_date: '', kind: 'domestic', purpose: '' })
  const todayKey = dkey(Date.now(), tz)
  const upcoming = d.trips.filter(x => !x.end_date || x.end_date >= todayKey)
  const past = d.trips.filter(x => x.end_date && x.end_date < todayKey).reverse().slice(0, 6)
  const loose = d.items.filter(i => !i.trip_id)
  async function add() { if (!t.title) return; await supabase.from('exec_trips').insert({ ...t, desk_id: d.desk.id, start_date: t.start_date || null, end_date: t.end_date || t.start_date || null }); setAdding(false); setT({ title: '', destination: '', start_date: '', end_date: '', kind: 'domestic', purpose: '' }); reload() }
  async function attach(item, tripId) { await supabase.from('exec_trip_items').update({ trip_id: tripId || null }).eq('id', item.id); reload() }
  return (
    <div>
      <div className="card" style={{ marginBottom: 12, fontSize: 13 }}>
        Flights, hotels, rental cars and rides are read from confirmation emails (American, Marriott, Hertz, Uber and the other senders in Settings) and filed under the trip whose dates they fall in. This replaces TripIt.
        {!d.conns.some(c => c.provider === 'google') && <Awaiting>the executive's Gmail sign-in</Awaiting>}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ fontWeight: 700 }}>Upcoming trips</div>
        {canManage && <button className="btn btn-primary" onClick={() => setAdding(v => !v)}>+ Add trip</button>}
      </div>
      {adding && <div className="card" style={{ marginBottom: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
        <input className="field" placeholder="Trip name (e.g. Leadership conference)" value={t.title} onChange={e => setT({ ...t, title: e.target.value })} />
        <input className="field" placeholder="Destination" value={t.destination} onChange={e => setT({ ...t, destination: e.target.value })} />
        <input className="field" type="date" value={t.start_date} onChange={e => setT({ ...t, start_date: e.target.value })} />
        <input className="field" type="date" value={t.end_date} onChange={e => setT({ ...t, end_date: e.target.value })} />
        <select className="field" value={t.kind} onChange={e => setT({ ...t, kind: e.target.value })}><option value="domestic">Domestic</option><option value="international">International</option></select>
        <input className="field" placeholder="Purpose" value={t.purpose} onChange={e => setT({ ...t, purpose: e.target.value })} />
        <button className="btn btn-primary" onClick={add}>Save trip</button>
      </div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
        {upcoming.map(x => <TripCard key={x.id} t={x} items={d.items.filter(i => i.trip_id === x.id)} tz={tz} />)}
        {!upcoming.length && <Empty>No upcoming trips.</Empty>}
      </div>
      {loose.length > 0 && <div className="card" style={{ marginTop: 14 }}>
        <H info="Bookings found in email whose dates didn't fall inside a trip. Pick a trip to file them.">Bookings not on a trip yet</H>
        {loose.map(i => <Row key={i.id}><span>{TRIP_ICON[i.kind]}</span><span style={{ flex: 1, fontSize: 13 }}>{i.vendor} {i.confirmation ? '· #' + i.confirmation : ''} · {fmt(i.start_at, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          {canManage && <select className="field" value="" onChange={e => attach(i, e.target.value)}><option value="">File under…</option>{d.trips.map(t2 => <option key={t2.id} value={t2.id}>{t2.title}</option>)}</select>}</Row>)}
      </div>}
      {past.length > 0 && <div style={{ marginTop: 18 }}><div style={{ fontWeight: 700, marginBottom: 8 }}>Recent trips</div>{past.map(x => <div key={x.id} style={{ fontSize: 13, padding: '4px 0' }}>{x.title} · {x.destination} · {range(x)}</div>)}</div>}
    </div>
  )
}
function TripCard({ t, items, tz }) {
  const groups = ['flight', 'hotel', 'car', 'ride', 'other'].map(k => [k, items.filter(i => i.kind === k)]).filter(([, v]) => v.length)
  return (
    <div className="card" style={{ borderTop: `3px solid ${t.kind === 'international' ? '#8b5cf6' : '#0ea5e9'}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><div style={{ fontWeight: 700 }}>{t.title}</div>{t.kind === 'international' ? <Tag color="#8b5cf6">International</Tag> : <Tag color="#0ea5e9">Domestic</Tag>}</div>
      <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{t.destination} · {range(t)}{t.purpose ? ' · ' + t.purpose : ''}</div>
      {groups.map(([k, v]) => <div key={k} style={{ marginTop: 10 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-soft)', letterSpacing: '.05em' }}>{TRIP_ICON[k]} {k === 'car' ? 'Rental car' : k === 'ride' ? 'Rides' : k === 'hotel' ? 'Hotel' : k === 'flight' ? 'Flights' : 'Other'}</div>
        {v.map(i => <div key={i.id} style={{ fontSize: 13, marginTop: 3 }}>
          <b>{i.vendor}</b>{i.details?.flight ? ' ' + i.details.flight : ''}{i.details?.from ? ` ${i.details.from} → ${i.details.to}` : ''}{i.confirmation ? <span style={{ color: 'var(--ink-soft)' }}> · #{i.confirmation}</span> : ''}
          <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{fmt(i.start_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{i.end_at ? ' → ' + fmt(i.end_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}{i.details?.address || i.details?.pickup ? ' · ' + (i.details.address || i.details.pickup) : ''}</div>
        </div>)}
      </div>)}
      {!groups.length && <Empty>No bookings found yet.</Empty>}
      {t.brief_url && <a href={t.brief_url} target="_blank" rel="noreferrer" style={{ fontSize: 13, display: 'inline-block', marginTop: 8 }}>Speaker brief ↗</a>}
    </div>
  )
}

// ---------------- Tasks & projects ----------------
function Tasks({ d, execView, canManage, reload, setErr }) {
  const [proj, setProj] = useState('')
  const [show, setShow] = useState(execView ? 'shared' : 'all')
  const tk = dkey(Date.now(), d.desk.timezone)
  const base = d.tasks.filter(t => show === 'all' || (show === 'shared' ? t.shared : !t.shared))
  const projects = [...new Map(base.map(t => [t.project_id, t.project_name])).entries()].sort((a, b) => (a[1] || '').localeCompare(b[1] || ''))
  const list = base.filter(t => !proj || t.project_id === proj)
  const done = d.doneTasks.filter(t => (show === 'all' || (show === 'shared' ? t.shared : !t.shared)) && t.done_at && Date.now() - new Date(t.done_at) < 7 * DAY && (!proj || t.project_id === proj))
  async function share(t, v) { const { error } = await supabase.rpc('exec_task_share', { p_desk: d.desk.id, p_task: t.id, p_shared: v }); if (error) setErr(error.message); else reload() }
  async function setStatus(t, st) { const { error } = await supabase.rpc('exec_task_set_status', { p_desk: d.desk.id, p_task: t.id, p_status: st }); if (error) setErr(error.message); else reload() }
  const SS = { 'In progress': '#0089A6', 'Waiting on others': '#f59e0b', Done: '#059669' }
  if (!d.desk.client_id) return <div className="card">Link this desk to a client in Settings to show its tasks and projects.</div>
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 14 }}>
        <Tile label="In progress" value={list.filter(t => t.simple_status === 'In progress').length} color="#0089A6" info="Open tasks not marked Blocked." />
        <Tile label="Waiting on others" value={list.filter(t => t.simple_status === 'Waiting on others').length} color="#f59e0b" info="Tasks marked Blocked in Projects — held up by someone outside the team." />
        <Tile label="Overdue" value={list.filter(t => t.due_date && t.due_date < tk).length} color="#ef4444" info="Open tasks whose due date is before today." />
        <Tile label="Done this week" value={done.length} color="#059669" info="Tasks finished in the last 7 days." />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
        {!execView && [['all', 'Everything'], ['shared', `Shared with ${d.desk.exec_name.split(' ').slice(0, 2).join(' ')}`], ['team', 'Team only']].map(([k, l]) => <button key={k} className={'btn ' + (show === k ? 'btn-primary' : 'btn-ghost')} onClick={() => { setShow(k); setProj('') }}>{l}</button>)}
        <select className="field" value={proj} onChange={e => setProj(e.target.value)} style={{ marginLeft: execView ? 0 : 'auto' }}><option value="">All projects</option>{projects.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
      </div>
      <div className="card" style={{ padding: '4px 14px' }}>
        {list.map(t => <Row key={t.id}>
          <PrioDot p={t.priority} />
          {execView ? <span style={{ flex: 1, fontSize: 13.5 }}>{t.name}</span> : <Link to={`/projects?task=${t.id}`} style={{ flex: 1, fontSize: 13.5, color: 'var(--ink)' }}>{t.name}</Link>}
          <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{t.project_name}</span>
          <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{execView ? 'Team' : (t.assignees || []).join(', ')}</span>
          {canManage ? <select className="field" style={{ fontSize: 12 }} value={t.status === 'blocked' ? 'blocked' : 'open'} onChange={e => setStatus(t, e.target.value === 'blocked' ? 'blocked' : (t.status === 'blocked' ? 'inprogress' : t.status))}><option value="open">In progress</option><option value="blocked">Waiting on others</option></select>
            : <Tag color={SS[t.simple_status]}>{t.simple_status}</Tag>}
          {canManage && <button className="btn btn-ghost" title={t.shared ? 'Shared with the executive — click to hide' : 'Team only — click to share with the executive'} onClick={() => share(t, !t.shared)} style={{ fontSize: 12 }}>{t.shared ? '👁 Shared' : '🔒 Team'}</button>}
          {canManage && <button className="btn btn-ghost" title="Mark done" onClick={() => setStatus(t, 'done')}>✓</button>}
          <span style={{ fontSize: 12, width: 56, textAlign: 'right', color: t.due_date && t.due_date < tk ? 'var(--danger, #dc2626)' : 'var(--ink-soft)' }}>{t.due_date ? fmt(t.due_date + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' }) : ''}</span>
        </Row>)}
        {!list.length && <Empty>No open tasks here.</Empty>}
      </div>
      {done.length > 0 && <div className="card" style={{ marginTop: 12, padding: '4px 14px' }}>
        <div style={{ fontWeight: 700, fontSize: 13.5, padding: '8px 0' }}>Done this week<Info text="Finished in the last 7 days." /></div>
        {done.map(t => <Row key={t.id}><span style={{ color: '#059669' }}>✓</span><span style={{ flex: 1, fontSize: 13.5 }}>{t.name}</span><span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{t.project_name}</span><span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{fmt(t.done_at, d.desk.timezone, { weekday: 'short' })}</span></Row>)}
      </div>}
    </div>
  )
}

// ---------------- Events ----------------
function Events({ d, tz, canManage, reload }) {
  const [src, setSrc] = useState('')
  const [adding, setAdding] = useState(false)
  const [e, setE] = useState({ title: '', starts_at: '', location: '' })
  const church = d.desk.is_church
  const list = d.events.filter(x => !src || x.source === src)
  const pco = d.conns.find(c => c.provider === 'planning_center')
  const tt = d.conns.find(c => c.provider === 'ticket_tailor')
  const week = d.events.filter(x => x.rooms?.length && new Date(x.starts_at) - Date.now() < 7 * DAY && new Date(x.starts_at) > Date.now() - DAY)
  const ticketed = d.events.filter(x => x.source === 'ticket_tailor' && new Date(x.starts_at) > Date.now())
  async function add() { if (!e.title || !e.starts_at) return; await supabase.from('exec_events').insert({ desk_id: d.desk.id, source: 'manual', title: e.title, starts_at: new Date(e.starts_at).toISOString(), location: e.location || null }); setAdding(false); setE({ title: '', starts_at: '', location: '' }); reload() }
  const SRC = { planning_center: ['Planning Center', '#2563eb'], ticket_tailor: ['Ticket Tailor', '#10b981'], manual: ['Added here', '#94a3b8'] }
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 14 }}>
        <Tile label="Upcoming events" value={d.events.filter(x => new Date(x.starts_at) > Date.now()).length} info="Events from now on, from every source." />
        {church && <Tile label="Rooms booked this week" value={week.reduce((a, x) => a + x.rooms.length, 0)} color="#2563eb" info="Room bookings in Planning Center for events in the next 7 days." />}
        <Tile label="Tickets sold (upcoming)" value={num(ticketed.reduce((a, x) => a + (x.tickets_sold || 0), 0))} color="#10b981" info="Tickets issued in Ticket Tailor for upcoming events (e.g. CEO dinners)." />
        <Tile label="Ticket revenue (upcoming)" value={money(ticketed.reduce((a, x) => a + Number(x.revenue || 0), 0))} color="#10b981" info="Revenue for upcoming Ticket Tailor events, where it's available." />
      </div>
      {church && !pco && <div className="card" style={{ marginBottom: 10 }}>Church events, rooms and registrations come from Planning Center. Add the Planning Center key in Settings.<Awaiting>a Planning Center Personal Access Token</Awaiting></div>}
      {!tt && <div className="card" style={{ marginBottom: 10 }}>Ticketed events (CEO dinners and similar) come from Ticket Tailor. Add the API key in Settings.<Awaiting>a Ticket Tailor API key</Awaiting></div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        <button className={'btn ' + (!src ? 'btn-primary' : 'btn-ghost')} onClick={() => setSrc('')}>All</button>
        {Object.entries(SRC).filter(([k]) => church || k !== 'planning_center').map(([k, [l]]) => <button key={k} className={'btn ' + (src === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setSrc(k)}>{l}</button>)}
        {canManage && <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => setAdding(v => !v)}>+ Add event</button>}
      </div>
      {adding && <div className="card" style={{ marginBottom: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}><input className="field" placeholder="Event" value={e.title} onChange={x => setE({ ...e, title: x.target.value })} /><input className="field" type="datetime-local" value={e.starts_at} onChange={x => setE({ ...e, starts_at: x.target.value })} /><input className="field" placeholder="Location" value={e.location} onChange={x => setE({ ...e, location: x.target.value })} /><button className="btn btn-primary" onClick={add}>Save</button></div>}
      <div className="card" style={{ padding: '4px 14px' }}>
        {list.map(x => <Row key={x.id}>
          <span style={{ width: 110, fontSize: 12.5 }}><b>{fmt(x.starts_at, tz, { weekday: 'short', month: 'short', day: 'numeric' })}</b><br /><span style={{ color: 'var(--ink-soft)' }}>{fmt(x.starts_at, tz, { hour: 'numeric', minute: '2-digit' })}</span></span>
          <div style={{ flex: 1 }}><div style={{ fontWeight: 600, fontSize: 13.5 }}>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.title}</a> : x.title}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{[x.location, x.rooms?.length ? 'Rooms: ' + x.rooms.join(', ') : null].filter(Boolean).join(' · ')}</div></div>
          {x.registrations != null && <span style={{ fontSize: 12.5 }}>{x.registrations}{x.capacity ? '/' + x.capacity : ''} registered</span>}
          {x.tickets_sold != null && <span style={{ fontSize: 12.5 }}>{x.tickets_sold}{x.capacity ? '/' + x.capacity : ''} tickets{x.revenue ? ' · ' + money(x.revenue) : ''}</span>}
          <Tag color={SRC[x.source][1]}>{SRC[x.source][0]}</Tag>
        </Row>)}
        {!list.length && <Empty>No events.</Empty>}
      </div>
    </div>
  )
}

// ---------------- Meetings ----------------
function Meetings({ d, tz }) {
  if (!d.desk.client_id) return <div className="card">Link this desk to a client in Settings to show its meeting recaps.</div>
  return (
    <div>
      <div className="card" style={{ marginBottom: 12, fontSize: 13 }}>Recaps from the Command Center notetaker for meetings tagged to this desk's client (staff, elder and podcast meetings). Each one has a summary, decisions and action items. <Link to="/meetings">Open Meetings ↗</Link></div>
      {d.meetings.map(m => (
        <div key={m.id} className="card" style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><Link to={`/meetings?meeting=${m.id}`} style={{ fontWeight: 700 }}>{m.title}</Link><span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{fmt(m.started_at || m.meeting_date, tz, { month: 'short', day: 'numeric', year: 'numeric' })}{m.duration_min ? ` · ${m.duration_min} min` : ''}</span></div>
          {m.summary && <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>{String(m.summary).slice(0, 420)}{String(m.summary).length > 420 ? '…' : ''}</div>}
          {(m.decisions || []).length > 0 && <div style={{ fontSize: 13, marginTop: 6 }}><b>Decisions:</b> {(m.decisions || []).slice(0, 4).map(x => typeof x === 'string' ? x : x.text || x.decision).join(' · ')}</div>}
        </div>
      ))}
      {!d.meetings.length && <div className="card"><Empty>No recorded meetings for this client yet. The notetaker joins meetings on connected calendars; or upload / paste a transcript in Meetings and tag the client.</Empty></div>}
    </div>
  )
}

// ---------------- Receipts ----------------
function Receipts({ d, tz, canManage, reload, setErr }) {
  const [f, setF] = useState('to_upload')
  const [busy, setBusy] = useState('')
  const list = d.receipts.filter(r => !f || r.status === f)
  const total = rs => rs.reduce((a, r) => a + Number(r.amount || 0), 0)
  async function setStatus(r, s) { await supabase.from('exec_receipts').update({ status: s, uploaded_at: s === 'uploaded' ? new Date().toISOString() : null }).eq('id', r.id); reload() }
  async function download(r) {
    setBusy(r.id)
    try {
      const x = await fn({ op: 'receipt_file', receipt_id: r.id })
      const bin = atob(x.base64); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([arr])); a.download = x.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    } catch (e) { setErr(e.message) }
    setBusy('')
  }
  const tu = d.receipts.filter(r => r.status === 'to_upload')
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 12 }}>
        <Tile label="To upload" value={tu.length} sub={money(total(tu))} color="#10b981" onClick={() => setF('to_upload')} info="Receipts found in email (or added) that still need to go into Expensify." />
        <Tile label="Missing receipt" value={d.receipts.filter(r => r.status === 'missing').length} color="#ef4444" onClick={() => setF('missing')} info="Charges you know about with no receipt found yet — ask the executive or the vendor." />
        <Tile label="Uploaded this month" value={d.receipts.filter(r => r.status === 'uploaded' && r.uploaded_at && new Date(r.uploaded_at).getMonth() === new Date().getMonth()).length} onClick={() => setF('uploaded')} info="Receipts marked uploaded to Expensify this calendar month." />
      </div>
      <div className="card" style={{ marginBottom: 12, fontSize: 13 }}>
        Weekly Expensify routine: download each receipt here (or open the email), drag it into Expensify, then tick <b>Uploaded</b>. No more searching the inbox. <a href="https://www.expensify.com" target="_blank" rel="noreferrer">Open Expensify ↗</a>
        <Awaiting>Expensify partner credentials (send receipts to Expensify in one click)</Awaiting>
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
        {[['to_upload', 'To upload'], ['missing', 'Missing'], ['uploaded', 'Uploaded'], ['not_needed', 'Not needed'], ['', 'All']].map(([k, l]) => <button key={k} className={'btn ' + (f === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setF(k)}>{l}</button>)}
        {canManage && <AddReceipt deskId={d.desk.id} reload={reload} />}
      </div>
      <div className="card" style={{ padding: '4px 14px', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)', fontSize: 12 }}><th style={{ padding: 8 }}>Date</th><th>Vendor</th><th>Amount</th><th>Category<Info text="Expense category the AI read from the receipt; change it in Expensify if needed." /></th><th>Purpose</th><th>Receipt</th><th /></tr></thead>
          <tbody>{list.map(r => <tr key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
            <td style={{ padding: 8 }}>{r.txn_date ? fmt(r.txn_date + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' }) : ''}</td><td><b>{r.vendor}</b></td><td>{money(r.amount)}</td><td>{r.category || ''}</td>
            <td><input className="field" style={{ minWidth: 140 }} defaultValue={r.purpose || ''} disabled={!canManage} onBlur={e => e.target.value !== (r.purpose || '') && supabase.from('exec_receipts').update({ purpose: e.target.value }).eq('id', r.id)} /></td>
            <td>{r.attachment_id ? <button className="btn btn-ghost" disabled={busy === r.id} onClick={() => download(r)}>{busy === r.id ? '…' : '⬇ ' + (r.attachment_name || 'file')}</button> : r.attachment_name ? <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{r.attachment_name} (sample)</span> : <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>In email body</span>}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{canManage && <select className="field" value={r.status} onChange={e => setStatus(r, e.target.value)}><option value="to_upload">To upload</option><option value="uploaded">Uploaded ✓</option><option value="missing">Missing</option><option value="not_needed">Not needed</option></select>}</td>
          </tr>)}</tbody>
        </table>
        {!list.length && <Empty>Nothing here.</Empty>}
      </div>
    </div>
  )
}
function AddReceipt({ deskId, reload }) {
  const [on, setOn] = useState(false)
  const [r, setR] = useState({ vendor: '', amount: '', txn_date: '', status: 'missing' })
  async function save() { if (!r.vendor) return; await supabase.from('exec_receipts').insert({ desk_id: deskId, vendor: r.vendor, amount: r.amount || null, txn_date: r.txn_date || null, status: r.status }); setOn(false); setR({ vendor: '', amount: '', txn_date: '', status: 'missing' }); reload() }
  if (!on) return <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => setOn(true)}>+ Add charge</button>
  return <div style={{ display: 'flex', gap: 6, marginLeft: 'auto', flexWrap: 'wrap' }}><input className="field" placeholder="Vendor" value={r.vendor} onChange={e => setR({ ...r, vendor: e.target.value })} /><input className="field" placeholder="Amount" type="number" value={r.amount} onChange={e => setR({ ...r, amount: e.target.value })} style={{ width: 100 }} /><input className="field" type="date" value={r.txn_date} onChange={e => setR({ ...r, txn_date: e.target.value })} /><select className="field" value={r.status} onChange={e => setR({ ...r, status: e.target.value })}><option value="missing">Missing receipt</option><option value="to_upload">Have it — to upload</option></select><button className="btn btn-primary" onClick={save}>Add</button></div>
}

// ---------------- Reach ----------------
function Reach({ d }) {
  const weeks = [...new Set(d.metrics.map(m => m.week_start))]
  const [cur, prev] = weeks
  const chans = [...new Set(d.metrics.map(m => m.channel))]
  const pick = (w, c) => d.metrics.find(m => m.week_start === w && m.channel === c)
  const delta = (a, b) => a == null || b == null || !b ? null : Math.round((a - b) / b * 100)
  const social = d.conns.find(c => c.provider === 'social')
  return (
    <div>
      {!social && <div className="card" style={{ marginBottom: 12 }}>Reach uses the Facebook and Instagram accounts connected on the Social page. Pick the brand in Settings.<Awaiting>Meta Business Suite access for the executive's pages</Awaiting></div>}
      <div className="card" style={{ marginBottom: 12, fontSize: 13 }}>LinkedIn: a personal profile can't be connected for numbers. Enter the week's followers and engagement below, or post through a scheduler like Buffer.<Awaiting>a LinkedIn approach (personal profile numbers by hand, or Buffer)</Awaiting></div>
      {cur && <div style={{ fontWeight: 700, marginBottom: 8 }}>Week of {fmt(cur + 'T12:00:00Z', 'UTC', { month: 'long', day: 'numeric' })}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        {chans.map(c => {
          const a = pick(cur, c), b = pick(prev, c)
          if (!a) return null
          const dl = delta(a.reach, b?.reach), de = delta(a.engagement, b?.engagement)
          return <div key={c} className="card">
            <div style={{ fontWeight: 700 }}>{c}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 8 }}>
              <div><div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Followers<Info text="Followers at the end of the week (Facebook uses page followers)." /></div><div style={{ fontSize: 20, fontWeight: 700 }}>{num(a.followers)}</div>{b?.followers != null && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{a.followers - b.followers >= 0 ? '+' : ''}{num(a.followers - b.followers)}</div>}</div>
              <div><div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Reach<Info text="Accounts that saw a post this week, where the network reports it. Change is vs the week before." /></div><div style={{ fontSize: 20, fontWeight: 700 }}>{num(a.reach)}</div>{dl != null && <div style={{ fontSize: 11.5, color: dl >= 0 ? 'var(--ok, #059669)' : 'var(--danger, #dc2626)' }}>{dl >= 0 ? '▲' : '▼'} {Math.abs(dl)}%</div>}</div>
              <div><div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Engagement<Info text="Likes, reactions and comments on this week's posts. Change is vs the week before." /></div><div style={{ fontSize: 20, fontWeight: 700 }}>{num(a.engagement)}</div>{de != null && <div style={{ fontSize: 11.5, color: de >= 0 ? 'var(--ok, #059669)' : 'var(--danger, #dc2626)' }}>{de >= 0 ? '▲' : '▼'} {Math.abs(de)}%</div>}</div>
            </div>
            {a.top_post && <div style={{ fontSize: 12.5, marginTop: 10 }}><b>Top post:</b> {a.top_post_url ? <a href={a.top_post_url} target="_blank" rel="noreferrer">{a.top_post}</a> : a.top_post}</div>}
            <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 4 }}>{a.posts ?? 0} posts this week</div>
          </div>
        })}
      </div>
      {!chans.length && <Empty>No numbers yet.</Empty>}
      <div style={{ marginTop: 14 }}><Link className="btn btn-ghost" to="/social">Schedule posts on the Social page ↗</Link></div>
    </div>
  )
}

// ---------------- Books ----------------
function Books({ d, canManage, reload }) {
  const titles = [...new Set(d.books.map(b => b.title))]
  const [b, setB] = useState({ title: titles[0] || '', month: '', units: '', kenp: '', royalties: '', rating: '', reviews: '' })
  const [on, setOn] = useState(false)
  async function save() {
    if (!b.title || !b.month) return
    const row = { desk_id: d.desk.id, title: b.title, month: b.month + '-01', units: b.units || null, kenp: b.kenp || null, royalties: b.royalties || null, rating: b.rating || null, reviews: b.reviews || null }
    await supabase.from('exec_books').upsert(row, { onConflict: 'desk_id,title,month,format' }); setOn(false); reload()
  }
  return (
    <div>
      <div className="card" style={{ marginBottom: 12, fontSize: 13 }}>Monthly royalties report in one place: units, Kindle pages read (KENP), royalties, rating and reviews per title. Amazon has no public sales API for authors, so each month's numbers come from the KDP report.
        <Awaiting>Amazon Author Central access (we already have the KDP login) — monthly KDP report import</Awaiting></div>
      {titles.map(t => {
        const rows = d.books.filter(x => x.title === t)
        const [c, p] = rows
        return <div key={t} className="card" style={{ marginBottom: 12 }}>
          <H>{t}</H>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
            <Mini label="Units (last month)" v={num(c.units)} d={p ? c.units - p.units : null} info="Paperback, hardcover and ebook units sold in the most recent month entered." />
            <Mini label="KENP pages read" v={num(c.kenp)} d={p ? c.kenp - p.kenp : null} info="Kindle Edition Normalized Pages read through Kindle Unlimited in that month." />
            <Mini label="Royalties" v={money(c.royalties)} d={p ? Math.round(c.royalties - p.royalties) : null} money info="Royalties earned that month, all formats and marketplaces." />
            <Mini label="Rating" v={c.rating ?? '—'} info="Average Amazon star rating at month end." />
            <Mini label="Reviews" v={num(c.reviews)} d={p ? c.reviews - p.reviews : null} info="Total Amazon ratings and reviews at month end." />
          </div>
          <table style={{ width: '100%', fontSize: 12.5, marginTop: 10, borderCollapse: 'collapse' }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)' }}><th style={{ padding: 4 }}>Month</th><th>Units</th><th>KENP</th><th>Royalties</th><th>Rating</th><th>Reviews</th></tr></thead>
            <tbody>{rows.map(r => <tr key={r.id} style={{ borderTop: '1px solid var(--line)' }}><td style={{ padding: 4 }}>{fmt(r.month + 'T12:00:00Z', 'UTC', { month: 'short', year: 'numeric' })}</td><td>{num(r.units)}</td><td>{num(r.kenp)}</td><td>{money(r.royalties)}</td><td>{r.rating ?? ''}</td><td>{num(r.reviews)}</td></tr>)}</tbody>
          </table>
        </div>
      })}
      {canManage && (!on ? <button className="btn btn-primary" onClick={() => setOn(true)}>+ Enter a month</button> :
        <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
          <input className="field" placeholder="Title" list="exec-titles" value={b.title} onChange={e => setB({ ...b, title: e.target.value })} /><datalist id="exec-titles">{titles.map(t => <option key={t} value={t} />)}</datalist>
          <input className="field" type="month" value={b.month} onChange={e => setB({ ...b, month: e.target.value })} />
          {['units', 'kenp', 'royalties', 'rating', 'reviews'].map(k => <input key={k} className="field" type="number" placeholder={k === 'kenp' ? 'KENP pages' : k[0].toUpperCase() + k.slice(1)} value={b[k]} onChange={e => setB({ ...b, [k]: e.target.value })} />)}
          <button className="btn btn-primary" onClick={save}>Save month</button>
        </div>)}
    </div>
  )
}
function Mini({ label, v, d, info, money: isMoney }) {
  return <div><div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{label}<Info text={info} /></div><div style={{ fontSize: 20, fontWeight: 700 }}>{v}</div>{d != null && !isNaN(d) && <div style={{ fontSize: 11.5, color: d >= 0 ? 'var(--ok, #059669)' : 'var(--danger, #dc2626)' }}>{d >= 0 ? '▲ +' : '▼ '}{isMoney ? '$' : ''}{Number(d).toLocaleString()} vs prior</div>}</div>
}

// ---------------- Settings ----------------
const PROVIDERS = [
  { key: 'google', name: 'Gmail + Google Calendar', ic: '📧', how: 'oauth', desc: 'Inbox triage, reply drafts (saved to Gmail Drafts — never sent), travel and receipts from email, and the calendar. Add one per inbox (church, personal…).' },
  { key: 'planning_center', church: true, name: 'Planning Center', ic: '⛪', how: 'key', fields: [['app_id', 'Application ID'], ['secret', 'Secret']], desc: 'Church calendar, room bookings and events.', help: 'In Planning Center: api.planningcenteronline.com/oauth/applications → Personal Access Tokens → Create one. Use a login that can see Calendar.' },
  { key: 'ticket_tailor', name: 'Ticket Tailor', ic: '🎟️', how: 'key', fields: [['api_key', 'API key']], desc: 'Ticketed events (CEO dinners): tickets sold and capacity.', help: 'Ticket Tailor → Box office settings → API → Generate a new key (read-only is enough).' },
  { key: 'social', name: 'Facebook + Instagram', ic: '📣', how: 'social', desc: 'Followers, engagement and top posts for Reach. Uses accounts already connected on the Social page.' },
  { key: 'meetings', name: 'Meeting notetaker', ic: '🎙️', how: 'builtin', desc: 'Meeting recaps come from Command Center Meetings for this desk\'s client — no extra login.' },
  { key: 'tasks', name: 'Tasks & projects', ic: '✅', how: 'builtin', desc: 'Tasks and projects come from Command Center Projects for this desk\'s client. Replaces Basecamp to-dos.' },
  { key: 'travel', name: 'Airlines, hotels, cars, rides', ic: '✈️', how: 'email', desc: 'American, Marriott, Hertz, Uber and others are read from confirmation emails in the connected inboxes — no separate logins. Senders are listed under Triage rules.' },
  { key: 'expensify', name: 'Expensify', ic: '🧾', how: 'key', fields: [['partner_user_id', 'Partner user ID'], ['partner_user_secret', 'Partner user secret']], desc: 'Send receipts straight to Expensify.', help: 'Expensify → Settings → Integrations → Integration Server credentials.', awaiting: 'one-click send to Expensify (receipts download from the Receipts tab today)' },
  { key: 'kdp', name: 'Amazon KDP / Author Central', ic: '📚', how: 'manual', desc: 'Amazon has no API for author sales. Enter the month in Books from the KDP report.', awaiting: 'Author Central access and a monthly KDP report import' },
  { key: 'basecamp', name: 'Basecamp (one-time import)', ic: '⛺', how: 'key', fields: [['account_id', 'Account ID'], ['access_token', 'Access token']], desc: 'Bring existing Basecamp projects and to-dos into Command Center when they move over.', help: 'Basecamp → Adminland → (developer) integration token, or we can export from Basecamp.', awaiting: 'the Basecamp import' },
]
function Settings({ d, canManage, reload, setErr, setNote, role }) {
  const desk = d.desk
  const [f, setF] = useState(() => ({ exec_name: desk.exec_name, title: desk.title || '', org_name: desk.org_name || '', timezone: desk.timezone, is_church: desk.is_church, day_off: desk.day_off || '', assistant_initials: desk.assistant_initials || '', client_id: desk.client_id || '' }))
  const [rules, setRules] = useState(() => ({ vip: (desk.triage_rules?.vip || []).join(', '), urgent_words: (desk.triage_rules?.urgent_words || []).join(', '), ignore: (desk.triage_rules?.ignore || []).join(', '), notes: desk.triage_rules?.notes || '', travel: (desk.travel_senders || []).join(', '), receipts: (desk.receipt_words || []).join(', ') }))
  const [clients, setClients] = useState([])
  const [saved, setSaved] = useState('')
  useEffect(() => { supabase.from('clients').select('id, name').order('name').then(({ data }) => setClients(data || [])) }, [])
  const split = s => s.split(',').map(x => x.trim()).filter(Boolean)
  async function saveProfile() {
    const { error } = await supabase.from('exec_desks').update({ ...f, client_id: f.client_id || null, day_off: f.day_off || null, updated_at: new Date().toISOString() }).eq('id', desk.id)
    if (error) setErr(error.message); else { setSaved('profile'); reload() }
  }
  async function saveRules() {
    const { error } = await supabase.from('exec_desks').update({ triage_rules: { vip: split(rules.vip), urgent_words: split(rules.urgent_words), ignore: split(rules.ignore), notes: rules.notes }, travel_senders: split(rules.travel), receipt_words: split(rules.receipts), updated_at: new Date().toISOString() }).eq('id', desk.id)
    if (error) setErr(error.message); else { setSaved('rules'); reload() }
  }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="card">
        <H info="Every system Executive Desk can pull from. Green = connected and syncing every 15 minutes; red = needs attention.">Connections</H>
        {PROVIDERS.filter(p => desk.is_church || !p.church).map(p => <ConnRow key={p.key} p={p} d={d} reload={reload} setErr={setErr} setNote={setNote} />)}
        {!desk.is_church && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 8 }}>Planning Center shows when <b>Church</b> is turned on below.</div>}
      </div>

      <div className="card">
        <H>Desk profile</H>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          <L t="Executive's name"><input className="field" value={f.exec_name} onChange={e => setF({ ...f, exec_name: e.target.value })} /></L>
          <L t="Title"><input className="field" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></L>
          <L t="Organization"><input className="field" value={f.org_name} onChange={e => setF({ ...f, org_name: e.target.value })} /></L>
          <L t="Client (tasks, projects, meetings)" i="Tasks, projects and meeting recaps for this client show on the desk, using each person's normal access."><select className="field" value={f.client_id} onChange={e => setF({ ...f, client_id: e.target.value })}><option value="">— none —</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></L>
          <L t="Time zone"><select className="field" value={f.timezone} onChange={e => setF({ ...f, timezone: e.target.value })}>{['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'Pacific/Honolulu', 'Europe/London', 'Africa/Nairobi'].map(z => <option key={z}>{z}</option>)}</select></L>
          <L t="Day off (Sabbath)" i="Shaded gray on This Week and the Calendar."><select className="field" value={f.day_off} onChange={e => setF({ ...f, day_off: e.target.value })}><option value="">None</option>{['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(x => <option key={x}>{x}</option>)}</select></L>
          <L t="Assistant initials" i="Calendar events that start with {these initials} are shown as the assistant's, not the executive's."><input className="field" value={f.assistant_initials} onChange={e => setF({ ...f, assistant_initials: e.target.value.toUpperCase() })} maxLength={4} /></L>
        </div>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12, padding: 10, borderRadius: 10, background: 'var(--bg-soft, #f8fafc)' }}>
          <input type="checkbox" checked={f.is_church} onChange={e => setF({ ...f, is_church: e.target.checked })} />
          <span><b>Church</b> — adds Planning Center (church calendar, rooms), a verse of the day instead of a quote, and pastor wording. Turn off for any other business.</span>
        </label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}><button className="btn btn-primary" onClick={saveProfile}>Save profile</button>{saved === 'profile' && <span style={{ fontSize: 12.5, color: 'var(--ok, #059669)' }}>Saved</span>}</div>
      </div>

      <div className="card">
        <H info="The AI uses these on every new email. Separate items with commas.">Inbox triage rules</H>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
          <L t="VIP senders (never low)"><input className="field" value={rules.vip} onChange={e => setRules({ ...rules, vip: e.target.value })} placeholder="Lauren, elders@…, Pastor Daniel" /></L>
          <L t="Urgent words"><input className="field" value={rules.urgent_words} onChange={e => setRules({ ...rules, urgent_words: e.target.value })} /></L>
          <L t="Always low (newsletters, promos)"><input className="field" value={rules.ignore} onChange={e => setRules({ ...rules, ignore: e.target.value })} /></L>
          <L t="Travel senders" i="Emails from these are read for flights, hotels, cars and rides."><input className="field" value={rules.travel} onChange={e => setRules({ ...rules, travel: e.target.value })} /></L>
          <L t="Receipt words" i="Emails with these words are checked for receipts and copied to Receipts."><input className="field" value={rules.receipts} onChange={e => setRules({ ...rules, receipts: e.target.value })} /></L>
        </div>
        <L t="Anything else the AI should know"><textarea className="field" rows={3} style={{ width: '100%' }} value={rules.notes} onChange={e => setRules({ ...rules, notes: e.target.value })} /></L>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}><button className="btn btn-primary" onClick={saveRules}>Save rules</button>{saved === 'rules' && <span style={{ fontSize: 12.5, color: 'var(--ok, #059669)' }}>Saved — applies to new emails</span>}</div>
      </div>

      <Branding d={d} reload={reload} setErr={setErr} isAdmin={role === 'admin'} />
      <People d={d} reload={reload} isAdmin={role === 'admin'} setErr={setErr} />
      <Quotes d={d} reload={reload} />
      {d.desk && <SampleData d={d} reload={reload} setNote={setNote} />}
    </div>
  )
}
const L = ({ t, i, children }) => <label style={{ display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)' }}><span>{t}{i && <Info text={i} />}</span>{children}</label>

function ConnRow({ p, d, reload, setErr, setNote }) {
  const rows = d.conns.filter(c => c.provider === p.key)
  const [open, setOpen] = useState(false)
  const [vals, setVals] = useState({})
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [brands, setBrands] = useState(null)
  useEffect(() => { if (p.how === 'social' && open && !brands) supabase.from('social_brands').select('id, name').order('name').then(({ data }) => setBrands(data || [])) }, [open, brands, p.how])
  const status = rows.length ? (rows.some(r => r.status === 'error') ? 'error' : rows.some(r => r.status === 'connected') ? 'connected' : 'awaiting') : p.how === 'builtin' ? (d.desk.client_id ? 'connected' : 'not_connected') : p.how === 'email' ? (d.conns.some(c => c.provider === 'google') ? 'connected' : 'not_connected') : 'not_connected'
  const S = { connected: ['Connected', '#059669'], error: ['Needs attention', '#dc2626'], awaiting: ['Saved — next step pending', '#d97706'], not_connected: ['Not connected', '#94a3b8'] }[status]
  async function google() { setBusy(true); try { const r = await fn({ op: 'google_start', desk_id: d.desk.id, return_url: window.location.origin + '/exec-desk?desk=' + d.desk.id + '&tab=settings' }); window.location.href = r.url } catch (e) { setErr(e.message); setBusy(false) } }
  async function saveKey() { setBusy(true); try { const r = await fn({ op: 'save_key', desk_id: d.desk.id, provider: p.key, label, fields: vals }); setNote(`${p.name}: ${r.detail}`); if (!r.ok) setErr(`${p.name}: ${r.detail}`); setOpen(false); setVals({}) } catch (e) { setErr(e.message) } setBusy(false); reload() }
  async function saveSocial(brand_id) {
    setBusy(true)
    try {
      let c = rows[0]
      if (!c) { const ins = await supabase.from('exec_connections').insert({ desk_id: d.desk.id, provider: 'social', account_label: '', status: 'connected', connected_at: new Date().toISOString(), config: { brand_id } }).select('*').single(); if (ins.error) throw ins.error; c = ins.data }
      else await fn({ op: 'save_config', connection_id: c.id, config: { brand_id } })
      const r = await fn({ op: 'sync', desk_id: d.desk.id }); setNote((r.results || []).map(x => `${x.provider}: ${x.detail}`).join(' · '))
    } catch (e) { setErr(e.message) }
    setBusy(false); reload()
  }
  async function test(c) { setBusy(true); try { const r = await fn({ op: 'test', connection_id: c.id }); r.ok ? setNote(`${p.name}: ${r.detail}`) : setErr(`${p.name}: ${r.detail}`) } catch (e) { setErr(e.message) } setBusy(false); reload() }
  async function disconnect(c) { if (!window.confirm(`Disconnect ${p.name}${c.account_label ? ' (' + c.account_label + ')' : ''}? Data already pulled stays.`)) return; try { await fn({ op: 'disconnect', connection_id: c.id }) } catch (e) { setErr(e.message) } reload() }
  return (
    <div style={{ borderBottom: '1px solid var(--line)', padding: '12px 0' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 20 }}>{p.ic}</span>
        <div style={{ flex: 1, minWidth: 220 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{p.name}</div><div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{p.desc}</div></div>
        <Tag color={S[1]}>{S[0]}</Tag>
        {p.how === 'oauth' && <button className="btn btn-primary" disabled={busy} onClick={google}>{rows.length ? '+ Add another inbox' : 'Connect with Google'}</button>}
        {(p.how === 'key' || p.how === 'social') && <button className="btn btn-ghost" onClick={() => setOpen(v => !v)}>{rows.length ? 'Change' : 'Connect'}</button>}
        {p.how === 'manual' && <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>Entered in Books</span>}
      </div>
      {rows.map(c => <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, margin: '6px 0 0 30px', flexWrap: 'wrap' }}>
        <b>{c.account_label || p.name}</b>
        <span style={{ color: 'var(--ink-soft)' }}>{c.last_sync_at ? 'synced ' + ago(c.last_sync_at) : c.connected_at ? 'connected ' + ago(c.connected_at) : ''}</span>
        {c.last_error && <span style={{ color: 'var(--danger, #dc2626)' }}>{c.last_error}</span>}
        {p.how !== 'social' && c.status !== 'awaiting' && <button className="btn btn-ghost" disabled={busy} onClick={() => test(c)}>Test</button>}
        <button className="btn btn-ghost" onClick={() => disconnect(c)}>Disconnect</button>
      </div>)}
      {p.awaiting && <div style={{ marginLeft: 30 }}><Awaiting>{p.awaiting}</Awaiting></div>}
      {p.how === 'oauth' && !rows.length && <div style={{ marginLeft: 30 }}><Awaiting>the executive (or Chelsea, signed in as him) to click Connect with Google</Awaiting></div>}
      {open && p.how === 'key' && <div style={{ margin: '10px 0 0 30px', display: 'grid', gap: 8, maxWidth: 520 }}>
        {p.help && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{p.help}</div>}
        <input className="field" placeholder="Label (optional, e.g. Legacy Church)" value={label} onChange={e => setLabel(e.target.value)} />
        {p.fields.map(([k, l]) => <input key={k} className="field" type="password" autoComplete="off" placeholder={l} value={vals[k] || ''} onChange={e => setVals({ ...vals, [k]: e.target.value })} />)}
        <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Keys are stored server-side and never shown again.</div>
        <div><button className="btn btn-primary" disabled={busy || p.fields.some(([k]) => !vals[k])} onClick={saveKey}>{busy ? 'Saving…' : 'Save and test'}</button></div>
      </div>}
      {open && p.how === 'social' && <div style={{ margin: '10px 0 0 30px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5 }}>Social brand:</span>
        <select className="field" defaultValue={rows[0]?.config?.brand_id || ''} onChange={e => e.target.value && saveSocial(e.target.value)}><option value="">Pick a brand…</option>{(brands || []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <Link to="/social" style={{ fontSize: 12.5 }}>Connect pages on the Social page ↗</Link>
      </div>}
    </div>
  )
}

function Branding({ d, reload, setErr, isAdmin }) {
  const desk = d.desk
  const [f, setF] = useState({ portal_title: desk.portal_title || '', subdomain: desk.subdomain || '', brand_primary: desk.brand_primary || '#0089A6', brand_secondary: desk.brand_secondary || '#13D9E8' })
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  async function upload(file, col = 'logo_url') {
    if (!file) return
    setBusy(true)
    const path = `${desk.id}/${col === 'icon_url' ? 'icon' : 'logo'}-${Date.now()}.${(file.name.split('.').pop() || 'png').toLowerCase()}`
    const up = await supabase.storage.from('exec-brand').upload(path, file, { contentType: file.type || undefined, upsert: true })
    if (up.error) { setErr(up.error.message); setBusy(false); return }
    const { data } = supabase.storage.from('exec-brand').getPublicUrl(path)
    const { error } = await supabase.from('exec_desks').update({ [col]: data.publicUrl, updated_at: new Date().toISOString() }).eq('id', desk.id)
    if (error) setErr(error.message)
    setBusy(false); reload()
  }
  async function save() {
    const sub = f.subdomain.trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
    if (sub && ['app', 'www', 'garageco', 'api', 'mail'].includes(sub)) { setErr(`${sub}.opsiscx.com is taken.`); return }
    const patch = { portal_title: f.portal_title || null, brand_primary: f.brand_primary, brand_secondary: f.brand_secondary, updated_at: new Date().toISOString(), ...(isAdmin ? { subdomain: sub || null } : {}) }
    const { error } = await supabase.from('exec_desks').update(patch).eq('id', desk.id)
    if (error) setErr(error.message.includes('subdomain') ? 'That web address is already used by another desk.' : error.message); else { setSaved(true); reload() }
  }
  return (
    <div className="card">
      <H info="Their logo and colors replace Opsis CX's everywhere on this desk — the left menu, buttons, Today banner, and the sign-in page at their web address.">Branding and web address</H>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 260px) 1fr', gap: 18, alignItems: 'start' }}>
        <div style={{ border: '1px dashed var(--line)', borderRadius: 12, padding: 14, textAlign: 'center' }}>
          {desk.logo_url ? <img src={desk.logo_url} alt="Logo" style={{ maxWidth: '100%', maxHeight: 90, objectFit: 'contain' }} /> : <div style={{ color: 'var(--ink-faint)', fontSize: 13, padding: '18px 0' }}>No logo yet</div>}
          <label className="btn btn-ghost" style={{ cursor: 'pointer', marginTop: 8, display: 'inline-block' }}>{busy ? 'Uploading…' : desk.logo_url ? 'Replace logo' : 'Upload logo'}<input type="file" accept="image/*" hidden onChange={e => upload(e.target.files[0])} /></label>
          {desk.logo_url && <div><button className="btn btn-ghost" style={{ marginTop: 6 }} onClick={async () => { await supabase.from('exec_desks').update({ logo_url: null }).eq('id', desk.id); reload() }}>Remove</button></div>}
          <div style={{ borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 12 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)' }}>Browser tab icon<Info text="A square version of the logo (just the mark) for the browser tab and phone home screen. Without one, the full logo is used." /></div>
            {desk.icon_url ? <img src={desk.icon_url} alt="Tab icon" style={{ width: 48, height: 48, objectFit: 'contain', marginTop: 6 }} /> : <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 6 }}>None — uses the logo</div>}
            <label className="btn btn-ghost" style={{ cursor: 'pointer', marginTop: 6, display: 'inline-block' }}>{desk.icon_url ? 'Replace icon' : 'Upload icon'}<input type="file" accept="image/*" hidden onChange={e => upload(e.target.files[0], 'icon_url')} /></label>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          <L t="Name at the top of the menu"><input className="field" placeholder="e.g. Legacy Executive Desk" value={f.portal_title} onChange={e => setF({ ...f, portal_title: e.target.value })} /></L>
          <L t="Brand colors (main, second)"><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="color" value={f.brand_primary} onChange={e => setF({ ...f, brand_primary: e.target.value })} /><input type="color" value={f.brand_secondary} onChange={e => setF({ ...f, brand_secondary: e.target.value })} /><span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{f.brand_primary} · {f.brand_secondary}</span></div></L>
          <L t="Web address" i="Their own sign-in page and full-screen desk, with only their logo and colors. Opsis CX admins set this. A new address also needs one DNS record (CNAME) before it opens.">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ fontSize: 13.5 }}>https://</span><input className="field" style={{ width: 160 }} disabled={!isAdmin} value={f.subdomain} onChange={e => setF({ ...f, subdomain: e.target.value })} /><span style={{ fontSize: 13.5 }}>.opsiscx.com</span></div>
          </L>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><button className="btn btn-primary" onClick={save}>Save branding</button>{saved && <span style={{ fontSize: 12.5, color: 'var(--ok, #059669)' }}>Saved</span>}</div>
        </div>
      </div>
    </div>
  )
}

function People({ d, reload, isAdmin, setErr }) {
  const [people, setPeople] = useState([])
  const [pick, setPick] = useState({ user_id: '', role: 'assistant' })
  useEffect(() => { if (isAdmin) supabase.from('profiles').select('id, full_name').eq('is_active', true).order('full_name').then(({ data }) => setPeople(data || [])) }, [isAdmin])
  async function add() { if (!pick.user_id) return; const { error } = await supabase.from('exec_desk_members').upsert({ desk_id: d.desk.id, ...pick }); if (error) setErr(error.message); setPick({ user_id: '', role: 'assistant' }); reload() }
  async function remove(uid) { if (!window.confirm('Remove this person from the desk?')) return; await supabase.from('exec_desk_members').delete().eq('desk_id', d.desk.id).eq('user_id', uid); reload() }
  const ROLE = { executive: 'Executive — sees everything, records decisions, no settings', assistant: 'Assistant — everything, including settings and connections', staff: 'Staff — view only' }
  return (
    <div className="card">
      <H info="Admins always have access. Add the executive and their assistants here; each person also needs an Executive Desk box in Roles if they aren't an admin.">People with access</H>
      {d.members.map(m => <Row key={m.user_id}><b style={{ flex: 1, fontSize: 13.5 }}>{m.profiles?.full_name || m.user_id}</b><span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{ROLE[m.role]}</span>{isAdmin && <button className="btn btn-ghost" onClick={() => remove(m.user_id)}>Remove</button>}</Row>)}
      {!d.members.length && <Empty>Only admins so far.</Empty>}
      {isAdmin && <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
        <select className="field" value={pick.user_id} onChange={e => setPick({ ...pick, user_id: e.target.value })}><option value="">Add a person…</option>{people.filter(p => !d.members.some(m => m.user_id === p.id)).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
        <select className="field" value={pick.role} onChange={e => setPick({ ...pick, role: e.target.value })}>{Object.keys(ROLE).map(r => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}</select>
        <button className="btn btn-primary" onClick={add}>Add</button>
      </div>}
    </div>
  )
}

function Quotes({ d, reload }) {
  const [t, setT] = useState({ text: '', author: '' })
  async function add() { if (!t.text) return; await supabase.from('exec_quotes').insert({ desk_id: d.desk.id, ...t }); setT({ text: '', author: '' }); reload() }
  async function del(id) { await supabase.from('exec_quotes').delete().eq('id', id); reload() }
  return (
    <div className="card">
      <H info="One shows on Today each day, rotating so the least-recently shown comes next.">{d.desk.is_church ? 'Verses of the day' : 'Quotes of the day'} ({d.quotes.length})</H>
      {d.quotes.map(q => <Row key={q.id}><span style={{ flex: 1, fontSize: 13 }}>“{q.text}” <span style={{ color: 'var(--ink-soft)' }}>— {q.author}</span></span><span style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>{q.last_shown ? 'shown ' + q.last_shown : 'not shown yet'}</span><button className="btn btn-ghost" onClick={() => del(q.id)}>✕</button></Row>)}
      <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}><input className="field" style={{ flex: 2, minWidth: 220 }} placeholder={d.desk.is_church ? 'Verse text' : 'Quote'} value={t.text} onChange={e => setT({ ...t, text: e.target.value })} /><input className="field" style={{ flex: 1, minWidth: 120 }} placeholder={d.desk.is_church ? 'Reference (e.g. John 3:16)' : 'Author'} value={t.author} onChange={e => setT({ ...t, author: e.target.value })} /><button className="btn btn-primary" onClick={add}>Add</button></div>
    </div>
  )
}

function SampleData({ d, reload, setNote }) {
  const tables = ['exec_emails', 'exec_trip_items', 'exec_receipts', 'exec_cal_events', 'exec_events', 'exec_metrics', 'exec_books', 'exec_decisions', 'exec_trips']
  const count = [d.emails, d.items, d.receipts, d.cal, d.events, d.metrics, d.books, d.decisions, d.trips].reduce((a, arr) => a + arr.filter(x => x.is_demo).length, 0)
  if (!count) return null
  async function clear() {
    if (!window.confirm(`Delete the ${count} sample items on this desk? Real data from connections isn't touched.`)) return
    for (const t of tables) await supabase.from(t).delete().eq('desk_id', d.desk.id).eq('is_demo', true)
    setNote('Sample data cleared.'); reload()
  }
  return <div className="card"><H info="Sample items are marked behind the scenes so they can be removed without touching anything real.">Sample data</H><div style={{ fontSize: 13 }}>{count} sample items are showing so the desk can be reviewed before the real connections are in.</div><button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={clear}>Clear sample data</button></div>
}

function NewDesk({ onDone, compact }) {
  const [on, setOn] = useState(false)
  const [n, setN] = useState('')
  const [church, setChurch] = useState(false)
  async function save() {
    if (!n.trim()) return
    const { data, error } = await supabase.from('exec_desks').insert({ exec_name: n.trim(), is_church: church }).select('id').single()
    if (error) { window.alert(error.message); return }
    setOn(false); setN(''); onDone(data.id)
  }
  if (!on) return <button className={'btn ' + (compact ? 'btn-ghost' : 'btn-primary')} onClick={() => setOn(true)}>+ New desk</button>
  return <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><input className="field" placeholder="Executive's name" value={n} onChange={e => setN(e.target.value)} /><label style={{ fontSize: 12.5 }}><input type="checkbox" checked={church} onChange={e => setChurch(e.target.checked)} /> Church</label><button className="btn btn-primary" onClick={save}>Create</button><button className="btn btn-ghost" onClick={() => setOn(false)}>Cancel</button></div>
}
