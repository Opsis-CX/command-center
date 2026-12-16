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

import { DAY, money, num, ago, fmt, dkey, TRIAGE, TRIP_ICON, Info, Awaiting, SetupOnly, ExecViewCtx, H, Tile, Empty, Tag, Row, fn, isLive, cleanRows, calFlights } from './execDeskKit'
import { InboxV2, CalendarV2, TodayV2, EventsV2, TravelV2, ThemeSwitch, applyDeskPalette, PRESETS, useDeskLightDefault, useDeskFonts } from './ExecDeskViews'
import { useIsDark, ICON_FILTERS, FONTS, fontStack, loadFont } from '../lib/branding'
import NavIcon from '../components/NavIcon'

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
  // setTab('inbox', { mail: id }) / setTab('tasks', { proj: id }) / setTab('travel', { trip: id }) open straight to the item
  const setTab = (t, extra) => { const p = new URLSearchParams(params); p.set('tab', t); if (deskId) p.set('desk', deskId); ['google', 'msg', 'mail', 'trip', 'proj', 'sec'].forEach(k => p.delete(k)); Object.entries(extra || {}).forEach(([k, v]) => v && p.set(k, v)); setParams(p, { replace: !extra }) }
  const dark = useIsDark()
  useDeskLightDefault(!!portal)
  useDeskFonts()
  const loadUnread = useCallback(() => {
    if (!deskId) return
    supabase.rpc('exec_chat_unread', { p_desk: deskId }).then(({ data }) => setUnread((data || []).reduce((a, x) => a + (x.unread || 0), 0)))
  }, [deskId])
  useEffect(() => { loadUnread(); const t = setInterval(loadUnread, 60000); return () => clearInterval(t) }, [loadUnread])

  // Desk font (Becky 12/10): one font for the whole desk, picked in Settings → Branding
  const deskFont = d?.desk?.theme?.font || ''
  useEffect(() => { if (deskFont) loadFont(deskFont) }, [deskFont])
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
    const calSince = new Date(Date.now() - 35 * DAY).toISOString()
    const q = (t) => supabase.from(t).select('*').eq('desk_id', deskId)
    const [conns, emails, trips, items, receipts, cal, events, metrics, books, decisions, quotes, members, tasks, projects, meetings, verse, layers] = await Promise.all([
      q('exec_connections').order('provider'),
      q('exec_emails').order('received_at', { ascending: false }).limit(300),
      q('exec_trips').order('start_date'),
      q('exec_trip_items').order('start_at'),
      q('exec_receipts').order('txn_date', { ascending: false }).limit(300),
      q('exec_cal_events').gte('end_at', calSince).order('start_at').limit(3000),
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
      q('exec_cal_layers').order('sort').order('name'),
    ])
    // the same meeting on two connected calendars shows once (Chelsea 12/10: haircut and Men's Breakfast twice)
    const seen = new Set()
    const calRows = (cal.data || []).filter(e => { const k = (e.title || '').trim().toLowerCase() + '|' + new Date(e.start_at).getTime() + '|' + (e.all_day ? 1 : 0); if (seen.has(k)) return false; seen.add(k); return true })
    setErr('')
    setD({ desk: desk.data, conns: conns.data || [], emails: cleanRows(emails.data, ['subject', 'snippet', 'from_name', 'reason', 'draft_reply']), trips: trips.data || [], items: items.data || [], receipts: receipts.data || [],
      cal: cleanRows(calRows, ['title', 'location', 'notes']), calFlights: calFlights(calRows), layers: layers.data || [], events: cleanRows(events.data, ['title', 'location']), metrics: metrics.data || [], books: books.data || [], decisions: cleanRows(decisions.data, ['title', 'detail', 'suggestion']), quotes: quotes.data || [],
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
  // Their brand (Becky 12/10): the desk's colors drive buttons, links, bands and the active menu item — readable in light and dark.
  const brandVars = applyDeskPalette(d.desk, dark)
  const brand = brandVars['--accent']
  const title = d.desk.portal_title || 'Executive Desk'
  // Menu icons (Becky 12/10): Color · Black and white (line icons) · All black · All white — Settings → Branding
  const iconStyle = d.desk.theme?.icon_style || 'color'
  // All white icons need a dark menu to show on: the menu turns the desk's dark color
  const darkMenu = iconStyle === 'white' && !dark
  const nav = (
    <nav style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {TABS.map(([k, l, ic]) => <button key={k} type="button" onClick={() => { setTab(k); setMenuOpen(false) }} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', border: 0, borderRadius: 10, padding: '9px 12px', cursor: 'pointer', fontSize: 14, fontWeight: tab === k ? 700 : 500, background: tab === k ? (darkMenu ? 'rgba(255,255,255,.14)' : brand + '1f') : 'transparent', color: darkMenu ? '#fff' : tab === k ? brand : 'var(--ink)', boxShadow: tab === k ? `inset 3px 0 0 ${darkMenu ? 'var(--desk-ondark)' : brand}` : 'none' }}>
        <span style={{ width: 20, display: 'inline-flex', justifyContent: 'center' }}>{iconStyle === 'bw' ? <NavIcon ic={ic} line size={17} /> : <span style={{ filter: ICON_FILTERS[iconStyle] || 'none' }}>{ic}</span>}</span><span style={{ flex: 1 }}>{l}</span>
        {k === 'chat' && unread > 0 && <span className="badge" style={{ background: brand, color: '#fff' }}>{unread}</span>}
      </button>)}
    </nav>
  )
  const logoSrc = dark || darkMenu ? (d.desk.logo_light_url || d.desk.logo_url) : d.desk.logo_url
  const logo = logoSrc ? <img src={logoSrc} alt={d.desk.org_name || 'Logo'} style={{ maxWidth: '100%', maxHeight: 64, objectFit: 'contain' }} /> : <div style={{ fontWeight: 800, fontSize: 17, color: brand }}>{d.desk.org_name || d.desk.exec_name}</div>
  const sidebar = (
    <aside style={{ width: 220, flex: '0 0 220px', display: 'flex', flexDirection: 'column', gap: 14, padding: portal || darkMenu ? '18px 12px' : '4px 8px 4px 0', borderRight: '1px solid var(--line)', background: darkMenu ? 'var(--desk-dark)' : portal ? 'var(--surface, var(--card))' : 'transparent', color: darkMenu ? '#fff' : undefined, borderRadius: darkMenu && !portal ? 12 : 0, position: portal ? 'sticky' : 'static', top: 0, height: portal ? '100vh' : 'auto', overflowY: 'auto' }} className="exec-side">
      <div style={{ padding: '0 6px' }}>{logo}<div style={{ fontSize: 12, color: darkMenu ? 'rgba(255,255,255,.75)' : 'var(--ink-soft)', marginTop: 6 }}>{title}</div></div>
      {nav}
      {portal && <div style={{ marginTop: 'auto', fontSize: 12.5, color: darkMenu ? 'rgba(255,255,255,.75)' : 'var(--ink-soft)', padding: '0 6px' }}>
        <div style={{ fontWeight: 600, color: darkMenu ? '#fff' : 'var(--ink)' }}>{portal.userName}</div>
        <button className="btn btn-ghost" style={{ marginTop: 6, width: '100%' }} onClick={portal.onSignOut}>Sign out</button>
        <div style={{ fontSize: 11, marginTop: 10, color: 'var(--ink-faint)' }}>Powered by Opsis CX</div>
      </div>}
    </aside>
  )
  return (
    <div className={portal ? '' : 'page'} style={{ ...brandVars, ...(deskFont ? { fontFamily: fontStack(deskFont) } : {}), ...(portal ? { display: 'flex', minHeight: '100vh', background: 'var(--canvas, var(--bg))' } : {}) }}>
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
              <ThemeSwitch />
              {canManage && <button className="btn btn-ghost" disabled={syncing} onClick={sync}>{syncing ? 'Refreshing…' : '↻ Refresh now'}</button>}
              {!portal && role === 'admin' && <NewDesk compact onDone={id => { supabase.rpc('exec_my_desks').then(({ data }) => { setDesks(data || []); setParams({ desk: id, tab: 'settings' }) }) }} />}
              {!portal && d.desk.subdomain && <a className="btn btn-ghost" href={`https://${d.desk.subdomain}.opsiscx.com`} target="_blank" rel="noreferrer">{d.desk.subdomain}.opsiscx.com ↗</a>}
            </div>
          </div>
          {preview && <div className="card" style={{ marginTop: 10, padding: '8px 12px', fontSize: 13, background: '#f59e0b22', borderColor: '#f59e0b' }}>Previewing what {d.desk.exec_name} sees: only the projects and to-dos shared with him, simple statuses, and “Team” instead of who a to-do is assigned to. Posts and messages keep their writer's name. Setup notes and Settings are hidden.</div>}
          {note && <div className="card" style={{ marginTop: 10, padding: '8px 12px', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}><span>{note}</span><button className="btn btn-ghost" onClick={() => setNote('')}>✕</button></div>}
          {err && <div className="card" style={{ marginTop: 10, padding: '8px 12px', fontSize: 13, color: 'var(--danger, #dc2626)', display: 'flex', justifyContent: 'space-between' }}><span>{err}</span><button className="btn btn-ghost" onClick={() => setErr('')}>✕</button></div>}
          <ExecViewCtx.Provider value={execView}><div style={{ marginTop: 16 }}>
            {tab === 'today' && <TodayV2 {...P} classic={<Today {...P} />} />}
            {tab === 'inbox' && <InboxV2 {...P} focus={params.get('mail')} />}
            {tab === 'chat' && <DeskChat d={d} canManage={canManage} execView={execView} onRead={loadUnread} />}
            {tab === 'calendar' && <CalendarV2 {...P} />}
            {tab === 'travel' && <TravelV2 {...P} focus={params.get('trip')} />}
            {tab === 'tasks' && <ExecProjects d={d} tz={d.desk.timezone} canManage={canManage} execView={execView} allTasks={<Tasks {...P} />} />}
            {tab === 'events' && <EventsV2 {...P} />}
            {tab === 'meetings' && <Meetings {...P} />}
            {tab === 'receipts' && <Receipts {...P} />}
            {tab === 'reach' && <Reach {...P} />}
            {tab === 'books' && <Books {...P} />}
            {tab === 'settings' && canManage && <Settings {...P} role={role} />}
          </div></ExecViewCtx.Provider>
        </main>
      </div>
    </div>
  )
}

// ---------------- helpers shared by tabs ----------------
function useDerived(d, tz) {
  return useMemo(() => {
    const now = Date.now()
    const open = d.emails.filter(e => isLive(e) && !e.answered)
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
              <span style={{ flex: '0 0 112px', width: 112 }}><Tag color={TRIAGE[e.triage].color}>{TRIAGE[e.triage].label}</Tag></span>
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
  const notStarted = shared.filter(t => t.simple_status === 'Not started')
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
      {notStarted.length > 0 && <Group title="Up next" color="#64748b" items={notStarted} info="Shared tasks the team hasn't started yet." />}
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
  const SS = { 'Not started': '#64748b', 'In progress': '#0089A6', 'Waiting on others': '#f59e0b', Done: '#059669' }
  if (!d.desk.client_id) return <div className="card">Link this desk to a client in Settings to show its tasks and projects.</div>
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 14 }}>
        <Tile label="Not started" value={list.filter(t => t.simple_status === 'Not started').length} color="#64748b" info="Open tasks nobody has started yet (To do in Projects)." />
        <Tile label="In progress" value={list.filter(t => t.simple_status === 'In progress').length} color="#0089A6" info="Tasks someone is working on." />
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
          {canManage ? <select className="field" style={{ fontSize: 12 }} value={t.status === 'blocked' ? 'blocked' : t.status === 'todo' ? 'todo' : 'inprogress'} onChange={e => setStatus(t, e.target.value)}><option value="todo">Not started</option><option value="inprogress">In progress</option><option value="blocked">Waiting on others</option></select>
            : <Tag color={SS[t.simple_status]}>{t.simple_status}</Tag>}
          {canManage && <button className="btn btn-ghost" title={t.shared ? 'Shared with the executive — click to hide' : 'Team only — click to share with the executive'} onClick={() => share(t, !t.shared)} style={{ fontSize: 12 }}>{t.shared ? '👥 Shared' : '🔒 Team only'}</button>}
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
      <SetupOnly><div className="card" style={{ marginBottom: 12, fontSize: 13 }}>
        Weekly Expensify routine: download each receipt here (or open the email), drag it into Expensify, then tick <b>Uploaded</b>. No more searching the inbox. <a href="https://www.expensify.com" target="_blank" rel="noreferrer">Open Expensify ↗</a>
        <Awaiting>Expensify partner credentials (send receipts to Expensify in one click)</Awaiting>
      </div></SetupOnly>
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
      {!social && <SetupOnly><div className="card" style={{ marginBottom: 12 }}>Reach uses the Facebook and Instagram accounts connected on the Social page. Pick the brand in Settings.<Awaiting>Meta Business Suite access for the executive's pages</Awaiting></div></SetupOnly>}
      <SetupOnly><div className="card" style={{ marginBottom: 12, fontSize: 13 }}>LinkedIn: a personal profile can't be connected for numbers. Enter the week's followers and engagement below, or post through a scheduler like Buffer.<Awaiting>a LinkedIn approach (personal profile numbers by hand, or Buffer)</Awaiting></div></SetupOnly>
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
      <SetupOnly><div className="card" style={{ marginBottom: 12, fontSize: 13 }}>Monthly royalties report in one place: units, Kindle pages read (KENP), royalties, rating and reviews per title. Amazon has no public sales API for authors, so each month's numbers come from the KDP report.
        <Awaiting>Amazon Author Central access (we already have the KDP login) — monthly KDP report import</Awaiting></div></SetupOnly>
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
  { key: 'tripit', name: 'TripIt', ic: '🧳', how: 'key', fields: [['feed_url', 'TripIt calendar feed link (webcal://www.tripit.com/feed/ical/…)']], desc: 'Every TripIt trip, flight, hotel and car — pulled from his TripIt calendar feed every 15 minutes. Trips that are also on the desk show once.', help: 'In TripIt (signed in as him): Settings → Calendar Feed → turn on "Publish my calendar feed" and copy the link. Paste it here.' },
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
        {p.how === 'oauth' && <GoogleOptions c={c} reload={reload} setErr={setErr} setNote={setNote} reconnect={google} />}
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

// Per-inbox settings (Becky + Chelsea 12/10): whose inbox it is, which Google calendars show, and the one-time reconnect for reply/archive.
function GoogleOptions({ c, reload, setErr, setNote, reconnect }) {
  const [cals, setCals] = useState(null)
  const [busy, setBusy] = useState(false)
  const role = c.config?.inbox_role || 'exec'
  async function save(patch) { try { await fn({ op: 'save_config', connection_id: c.id, config: { ...(c.config || {}), ...patch } }); reload() } catch (e) { setErr(e.message) } }
  async function loadCals() { setBusy(true); try { const r = await fn({ op: 'calendars', connection_id: c.id }); setCals(r.calendars) } catch (e) { setErr(e.message) } setBusy(false) }
  const chosen = c.config?.calendars_chosen ? (c.config.calendars || []) : null
  const isOn = x => chosen ? (chosen.includes(x.id) || (x.primary && chosen.includes('primary'))) : (x.primary || /tripit/i.test(x.name + x.id) || (x.selected && !/holiday|birthday|contacts|#weather|#weeknum/i.test(x.id)))
  async function toggleCal(x) {
    const now = cals.filter(isOn).map(y => y.id)
    const next = now.includes(x.id) ? now.filter(y => y !== x.id) : [...now, x.id]
    await save({ calendars: next, calendars_chosen: true }); setNote('Calendar choice saved — it shows after the next refresh.')
  }
  return <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
    <select className="field" style={{ fontSize: 12 }} value={role} title="Whose inbox is this? Only the executive's own inbox can mark things Urgent for him." onChange={e => save({ inbox_role: e.target.value })}>
      <option value="exec">His inbox</option><option value="assistant">Assistant's inbox</option><option value="team">Shared team inbox</option>
    </select>
    <button className="btn btn-ghost" disabled={busy} onClick={() => cals ? setCals(null) : loadCals()}>{busy ? '…' : 'Calendars'}</button>
    {c.config?.can_modify !== true && <button className="btn btn-primary" onClick={reconnect} title={`Sign in as ${c.account_label} and click Allow — adds reply, archive, delete and move`}>Reconnect to allow reply and archive</button>}
    {cals && <div style={{ flexBasis: '100%', margin: '4px 0 4px 0', padding: 8, border: '1px solid var(--line)', borderRadius: 8 }}>
      <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 4 }}>Which of {c.account_label}'s calendars show on the desk (TripIt and shared calendars included):</div>
      {cals.map(x => <label key={x.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, padding: '2px 0' }}><input type="checkbox" checked={isOn(x)} onChange={() => toggleCal(x)} /><span style={{ width: 9, height: 9, borderRadius: 2, background: x.color || '#64748b' }} />{x.name}{x.primary ? ' (main)' : ''}</label>)}
    </div>}
  </span>
}

function Branding({ d, reload, setErr, isAdmin }) {
  const desk = d.desk
  const [f, setF] = useState({ portal_title: desk.portal_title || '', subdomain: desk.subdomain || '', brand_primary: desk.brand_primary || '#0089A6', brand_secondary: desk.brand_secondary || '#13D9E8' })
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  async function upload(file, col = 'logo_url') {
    if (!file) return
    setBusy(true)
    const path = `${desk.id}/${col === 'icon_url' ? 'icon' : col === 'logo_light_url' ? 'logo-light' : 'logo'}-${Date.now()}.${(file.name.split('.').pop() || 'png').toLowerCase()}`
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
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)' }}>Logo for dark mode<Info text="A white or light version of the logo, used when someone switches to dark mode. Without one, the regular logo is used." /></div>
            <div style={{ background: '#1f2937', borderRadius: 8, padding: 8, marginTop: 6 }}>{desk.logo_light_url ? <img src={desk.logo_light_url} alt="Logo for dark mode" style={{ maxWidth: '100%', maxHeight: 60, objectFit: 'contain' }} /> : <div style={{ fontSize: 12, color: '#cbd5e1' }}>None yet</div>}</div>
            <label className="btn btn-ghost" style={{ cursor: 'pointer', marginTop: 6, display: 'inline-block' }}>{desk.logo_light_url ? 'Replace' : 'Upload'}<input type="file" accept="image/*" hidden onChange={e => upload(e.target.files[0], 'logo_light_url')} /></label>
          </div>
          <div style={{ borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 12 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)' }}>Browser tab icon<Info text="A square version of the logo (just the mark) for the browser tab and phone home screen. Without one, the full logo is used." /></div>
            {desk.icon_url ? <img src={desk.icon_url} alt="Tab icon" style={{ width: 48, height: 48, objectFit: 'contain', marginTop: 6 }} /> : <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 6 }}>None — uses the logo</div>}
            <label className="btn btn-ghost" style={{ cursor: 'pointer', marginTop: 6, display: 'inline-block' }}>{desk.icon_url ? 'Replace icon' : 'Upload icon'}<input type="file" accept="image/*" hidden onChange={e => upload(e.target.files[0], 'icon_url')} /></label>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          <L t="Name at the top of the menu"><input className="field" placeholder="e.g. Legacy Executive Desk" value={f.portal_title} onChange={e => setF({ ...f, portal_title: e.target.value })} /></L>
          <L t="Brand colors (dark, accent)" i="Dark = the Needs-you band and headings. Accent = highlights. A pale accent (like Legacy's stone) is used for highlights only, so buttons stay readable."><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="color" value={f.brand_primary} onChange={e => setF({ ...f, brand_primary: e.target.value })} /><input type="color" value={f.brand_secondary} onChange={e => setF({ ...f, brand_secondary: e.target.value })} /><span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{f.brand_primary} · {f.brand_secondary}</span></div></L>
          <L t="Or pick a color set" i="From Chelsea's design. Click one, then Save branding.">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{Object.entries(PRESETS).map(([k, x]) => <button key={k} type="button" className="btn btn-ghost" onClick={() => setF({ ...f, brand_primary: x.primary, brand_secondary: x.secondary })} style={{ display: 'flex', gap: 6, alignItems: 'center', outline: f.brand_primary.toLowerCase() === x.primary.toLowerCase() && f.brand_secondary.toLowerCase() === x.secondary.toLowerCase() ? '2px solid var(--accent)' : 'none' }}><span style={{ width: 14, height: 14, borderRadius: 3, background: x.primary }} /><span style={{ width: 14, height: 14, borderRadius: 3, background: x.secondary }} />{x.name}</button>)}</div>
          </L>
          <L t="Font" i="One font for the whole desk — menu, headings, cards, emails and forms. Saves right away.">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select className="field" value={desk.theme?.font || ''} onChange={async e => { const v = e.target.value; if (v) loadFont(v); const { error } = await supabase.from('exec_desks').update({ theme: { ...(desk.theme || {}), font: v || null } }).eq('id', desk.id); if (error) setErr(error.message); else reload() }}>
                {FONTS.map(f => <option key={f || 'default'} value={f} style={{ fontFamily: fontStack(f) || undefined }}>{f || 'Same as Command Center (Poppins)'}</option>)}
              </select>
              <span style={{ fontSize: 14, fontFamily: fontStack(desk.theme?.font) || undefined }}>Good morning, Pastor Eric — Aa Bb Cc 123</span>
            </div>
          </L>
          <L t="Menu icons" i="How the icons in the left menu look. Saves right away.">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[['color', 'Color'], ['bw', 'Black and white'], ['black', 'All black'], ['white', 'All white']].map(([k, l]) => {
                const on = (desk.theme?.icon_style || 'color') === k
                return <button key={k} type="button" onClick={async () => { const { error } = await supabase.from('exec_desks').update({ theme: { ...(desk.theme || {}), icon_style: k } }).eq('id', desk.id); if (error) setErr(error.message); else reload() }}
                  style={{ border: '2px solid ' + (on ? 'var(--accent)' : 'var(--line)'), background: k === 'white' ? '#1F2937' : on ? 'var(--accent-bg)' : 'var(--surface)', color: k === 'white' ? '#fff' : 'var(--ink)', borderRadius: 10, padding: '7px 12px', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'grid', justifyItems: 'center', gap: 4 }}>
                  {k === 'bw' ? <span style={{ display: 'flex', gap: 6 }}>{['🏠', '📥', '📅'].map(ic => <NavIcon key={ic} ic={ic} line size={16} />)}</span>
                    : <span style={{ filter: ICON_FILTERS[k], fontSize: 16, letterSpacing: 4 }}>🏠📥📅</span>}{l}
                </button>
              })}
            </div>
          </L>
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
