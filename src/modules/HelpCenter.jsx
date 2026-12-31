import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Link, useSearchParams } from 'react-router-dom'
import { notifyTicketCreated, notifyTicketReply, notifyTicketStatus } from '../lib/notify'

// ============================================================
// HELP CENTER — private support tickets (Zendesk-style).
// Agents open a ticket instead of asking in a public channel; all
// communication lives in the ticket thread. ASC + admins work the queue,
// can leave staff-only internal notes, and track SLAs:
//   • First response and resolution are both measured in BUSINESS hours (12/26: resolution was clock hours).
//     Targets are set in Admin settings › Configuration › Help Center; Becky's are 4 and 24 business hours.
// ============================================================

// 12/7: categories, response targets and business hours come from Admin settings › Configuration › Help Center
// (help_settings). These start as today's values and are replaced by applyHelpSettings() before anything renders.
let CATEGORIES = [
  ['payments', 'Payments', '💵'],
  ['schedule', 'Schedule', '📅'],
  ['technical', 'Technical', '🖥'],
  ['training', 'Training', '🎓'],
  ['other', 'Other', '💬'],
]
let CATS_ON = CATEGORIES.map(c => c[0])
let SETUP = { opening: { open_on: true, reopen: true, intro: '' }, sla: { show_requester: true }, closing: { notify_status: 'all' } }
function applyHelpSettings(hs) {
  if (!hs) return
  SETUP = hs
  if (Array.isArray(hs.categories) && hs.categories.length) {
    CATEGORIES = hs.categories.map(c => [c.key, c.label || c.key, c.icon || '💬'])
    CATS_ON = hs.categories.filter(c => c.on !== false).map(c => c.key)
  }
  const q = hs.sla || {}
  BUSINESS = { tz: q.tz || 'America/New_York', startHour: q.start_hour ?? 9, endHour: q.end_hour ?? 18, days: q.days || [1, 2, 3, 4, 5] }
  FIRST_RESPONSE_TARGET_BUS_MIN = q.fr_min ?? 240
  RESOLUTION_TARGET_HOURS = q.res_hours ?? 24
}
const frText = () => FIRST_RESPONSE_TARGET_BUS_MIN % 60 === 0 ? `${FIRST_RESPONSE_TARGET_BUS_MIN / 60} business hour${FIRST_RESPONSE_TARGET_BUS_MIN === 60 ? '' : 's'}` : `${FIRST_RESPONSE_TARGET_BUS_MIN} business minutes`
const catLabel = (c) => CATEGORIES.find(x => x[0] === c)?.[1] || c
const catIcon = (c) => CATEGORIES.find(x => x[0] === c)?.[2] || '💬'

const STATUSES = [
  ['open', 'Open', 'var(--failed)', 'var(--failed-bg)'],
  ['pending', 'Pending agent', 'var(--needed)', 'var(--needed-bg)'],
  ['resolved', 'Resolved', 'var(--passed)', 'var(--passed-bg)'],
  ['closed', 'Closed', 'var(--ink-soft)', 'var(--canvas)'],
]
const statusMeta = (s) => STATUSES.find(x => x[0] === s) || STATUSES[0]

// ---- CSV download ----
function csvEscape(v) {
  if (v === null || v === undefined) return ''
  const s = String(v).replace(/"/g, '""')
  return /[",\r\n]/.test(s) ? `"${s}"` : s
}
function downloadCSV(filename, rows) {
  const csv = rows.map(r => r.map(csvEscape).join(',')).join('\r\n')
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

// ---- SLA ----
// Business hours for the first-response clock. Adjust here as policy changes.
let BUSINESS = { tz: 'America/New_York', startHour: 9, endHour: 18, days: [1, 2, 3, 4, 5] } // Mon–Fri 9a–6p ET
let FIRST_RESPONSE_TARGET_BUS_MIN = 240       // 4 business hours
let RESOLUTION_TARGET_HOURS = 24              // 24 business hours

function inTZ(d) { return new Date(new Date(d).toLocaleString('en-US', { timeZone: BUSINESS.tz })) }

// Business minutes elapsed between two instants: adds up each business day's overlap with the open hours.
function businessMinutesBetween(a, b) {
  if (!a || !b) return null
  const start = inTZ(a), end = inTZ(b)
  if (end <= start) return 0
  let ms = 0
  const day = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  for (let guard = 0; day <= end && guard < 3660; guard++) {
    if (BUSINESS.days.includes(day.getDay())) {
      const y = day.getFullYear(), m = day.getMonth(), d = day.getDate()
      const from = Math.max(start, new Date(y, m, d, BUSINESS.startHour)), to = Math.min(end, new Date(y, m, d, BUSINESS.endHour))
      if (to > from) ms += to - from
    }
    day.setDate(day.getDate() + 1)
  }
  return ms / 60000
}
const businessHoursBetween = (a, b) => { const m = businessMinutesBetween(a, b); return m == null ? null : m / 60 }

// Every duration here is business time, so it stays in hours (a "day" would be ambiguous).
function fmtDur(mins) {
  if (mins == null) return '—'
  if (mins < 60) return `${Math.round(mins)}m`
  return `${(mins / 60).toFixed(1)}h`
}
const fmtWhen = (iso) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'
function timeAgo(iso) {
  const m = (Date.now() - new Date(iso)) / 60000
  if (m < 1) return 'just now'
  if (m < 60) return `${Math.round(m)}m ago`
  if (m < 1440) return `${Math.round(m / 60)}h ago`
  return `${Math.round(m / 1440)}d ago`
}

function StatusBadge({ status }) {
  const [, label, color, bg] = statusMeta(status)
  return <span className="badge" style={{ background: bg, color, fontSize: 10.5, fontWeight: 700 }}>{label}</span>
}

function SlaBadges({ t }) {
  // First response: business minutes from creation to first staff reply (or to now if none yet).
  const frMins = businessMinutesBetween(t.created_at, t.first_response_at || new Date().toISOString())
  const frDone = !!t.first_response_at
  const frBreach = frMins != null && frMins > FIRST_RESPONSE_TARGET_BUS_MIN
  // Resolution: business hours from creation to resolved (or to now while open).
  const done = t.resolved_at || t.closed_at
  const resHrs = businessHoursBetween(t.created_at, done || new Date().toISOString())
  const resBreach = resHrs != null && resHrs > RESOLUTION_TARGET_HOURS

  const pill = (ok, text, title) => (
    <span title={title} style={{ fontSize: 10, fontWeight: 700, padding: '1px 7px', borderRadius: 999, background: ok ? 'var(--passed-bg)' : 'var(--failed-bg)', color: ok ? 'var(--passed)' : 'var(--failed)' }}>{text}</span>
  )
  return (
    <span style={{ display: 'inline-flex', gap: 5 }}>
      {pill(!frBreach, frDone ? `FR ${fmtDur(frMins)}` : `FR due ${fmtDur(Math.max(FIRST_RESPONSE_TARGET_BUS_MIN - (frMins || 0), 0))}`,
        `First response — target ${frText()}`)}
      {(done || resBreach) && pill(!resBreach, done ? `Res ${fmtDur(resHrs * 60)}` : 'Res overdue', `Resolution — target ${RESOLUTION_TARGET_HOURS} business hours`)}
    </span>
  )
}

// ============================================================
export default function HelpCenter() {
  const { user, appRole, isAdmin } = useAuth()
  // NOTE: appRole can be a comma-separated list of roles (e.g. "asc,marketing"),
  // so match each role individually — a plain includes() on the whole string
  // wrongly treated multi-role coordinators (like an asc,marketing) as agents.
  // Staff view (all tickets, assign, reply, internal notes, resolve). Keep in sync with
  // public.is_help_staff() in the database: ASC, admin, certification (added 2026-10-27).
  // 12/7: what each person can do comes from their Help Center boxes (help_powers; old system = today's rules)
  const [pw, setPw] = useState(null)
  useEffect(() => {
    Promise.all([supabase.rpc('help_settings_get'), supabase.rpc('help_powers')]).then(([hs, p]) => {
      applyHelpSettings(hs.data)
      setPw(p.data || { open: true, reply_own: true, export: true, queue: isAdmin })
    })
  }, [isAdmin])
  const isStaff = !!pw?.queue
  const [tab, setTab] = useState('tickets')
  if (!pw) return <p className="page-sub">Loading…</p>
  const intro = SETUP.opening?.intro?.trim()

  return (
    <div>
      <div style={{ marginBottom: 18 }}>
        <h1 className="page-title">Help Center</h1>
        <p className="page-sub">{isStaff
          ? `Work the ticket queue. Targets: first response within ${frText()}, resolution within ${RESOLUTION_TARGET_HOURS} business hours.`
          : intro || 'Questions about payments, your schedule, tech, or anything else? Open a ticket and we\u2019ll take it from there — no need to ask in a public channel.'}</p>
      </div>

      {isStaff && pw.reporting && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 18, flexWrap: 'wrap' }}>
          <button className={'btn ' + (tab === 'tickets' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('tickets')}>Queue</button>
          <button className={'btn ' + (tab === 'reporting' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('reporting')}>Reporting</button>
        </div>
      )}

      {tab === 'reporting' && isStaff && pw.reporting
        ? <TicketReporting />
        : <TicketList me={user} isStaff={isStaff} pw={pw} />}
    </div>
  )
}

// ============================================================
function TicketList({ me, isStaff, pw = {} }) {
  const [tickets, setTickets] = useState([])
  const [profiles, setProfiles] = useState([])
  const [openId, setOpenId] = useState(null)
  // 12/31: /help?ticket=<id> opens that ticket (links from Hiring cards)
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const id = params.get('ticket'); if (!id) return
    setOpenId(id)
    const next = new URLSearchParams(params); next.delete('ticket'); setParams(next, { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [showNew, setShowNew] = useState(false)
  // 12/9: sent here from a chat word rule notice — open a new ticket with their message filled in (once, within 10 min).
  const [prefill] = useState(() => {
    try {
      const v = JSON.parse(sessionStorage.getItem('cc_help_prefill') || 'null'); sessionStorage.removeItem('cc_help_prefill')
      return v && Date.now() - (v.at || 0) < 600000 ? v.body || '' : null
    } catch { return null }
  })
  useEffect(() => { if (prefill != null && pw.open) setShowNew(true) }, [prefill, pw.open])
  const [statusFilter, setStatusFilter] = useState('active') // active | all | open | pending | resolved | closed
  const [catFilter, setCatFilter] = useState('')
  // 12/28 Opsis Inbox: connected mailboxes (help_mailboxes). 'app' = agent tickets + support@ (as before).
  const [mailboxes, setMailboxes] = useState([])
  const [mailFilter, setMailFilter] = useState('app')
  const [indeed, setIndeed] = useState('hide')   // 12/31: Indeed "New application" alerts: hide | only
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setErr('')
    try {
      const [tRes, pRes, mRes] = await Promise.all([
        supabase.from('help_tickets').select('*').order('created_at', { ascending: false }),
        supabase.from('profiles').select('id, full_name, role, is_active'),
        supabase.from('help_mailboxes').select('address, label, icon, perm_key, active').order('label'),
      ])
      if (tRes.error) throw tRes.error
      setTickets(tRes.data || [])
      setProfiles(pRes.data || [])
      setMailboxes(mRes.data || [])
    } catch (e) { setErr(e.message) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  // Live: new tickets / status changes / replies bump the list.
  useEffect(() => {
    const ch = supabase.channel('help-tickets')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'help_tickets' }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [load])

  const nameOf = (id) => profiles.find(p => p.id === id)?.full_name || 'Someone'

  // A mailbox ticket = from a connected mailbox that has its own access box (onboarding@ etc.).
  const boxOf = (t) => t.mailbox ? mailboxes.find(m => m.address === t.mailbox && m.perm_key) : null
  // Indeed's automatic "[Action required] New application…" notices (not messages from a person).
  const isIndeedAlert = (t) => !!t.mailbox && /@indeedemail\.com$/i.test(t.source_email || '') && /^\s*\[action required\]\s*new application/i.test(t.subject || '')
  const isActive = (t) => t.status === 'open' || t.status === 'pending'
  // 12/31: replies from client-side people (client and CSR logins) to our automated emails get their own
  // 🏢 Clients view, so Agent tickets only holds tickets from our agents.
  const clientIds = new Set(profiles.filter(p => p.role === 'client' || p.role === 'csr').map(p => p.id))
  const isClient = (t) => !boxOf(t) && !!t.requester_id && clientIds.has(t.requester_id)
  const clientCount = tickets.filter(t => isClient(t) && isActive(t)).length
  const mailCount = (addr) => tickets.filter(t => t.mailbox === addr && isActive(t) && !isIndeedAlert(t)).length
  const indeedCount = tickets.filter(t => isIndeedAlert(t) && isActive(t) && (mailFilter === 'all' || t.mailbox === mailFilter)).length
  const visible = tickets.filter(t => {
    if (mailFilter === 'app' && (boxOf(t) || isClient(t))) return false
    if (mailFilter === 'clients' && !isClient(t)) return false
    if (mailFilter !== 'app' && mailFilter !== 'clients' && mailFilter !== 'all' && t.mailbox !== mailFilter) return false
    if (mailFilter !== 'app' && mailFilter !== 'clients') {
      if (indeed === 'hide' && isIndeedAlert(t)) return false
      if (indeed === 'only' && !isIndeedAlert(t)) return false
    }
    if (catFilter && t.category !== catFilter) return false
    if (statusFilter === 'active') return t.status === 'open' || t.status === 'pending'
    if (statusFilter === 'all') return true
    return t.status === statusFilter
  })

  // Downloads exactly the tickets currently shown (respects the status + category filters).
  function exportCSV() {
    const rows = [['Ticket #', 'Requester', 'Assignee', 'Category', 'Subject', 'Status', 'Priority', 'Created', 'Resolved']]
    visible.forEach(t => rows.push([
      t.ticket_number,
      t.requester_id ? nameOf(t.requester_id) : (t.from_name ? `${t.from_name} <${t.source_email}>` : t.source_email || ''),
      t.assignee_id ? nameOf(t.assignee_id) : 'Unassigned',
      catLabel(t.category),
      t.subject,
      statusMeta(t.status)[1],
      t.priority ?? '',
      t.created_at || '',
      t.resolved_at || '',
    ]))
    downloadCSV(`help-center-tickets-${new Date().toISOString().slice(0, 10)}.csv`, rows)
  }

  if (loading) return <p className="page-sub">Loading tickets…</p>
  if (err) return <div className="card" style={{ borderColor: 'var(--failed)' }}><b style={{ color: 'var(--failed)' }}>Couldn't load.</b> <span className="page-sub">{err}</span></div>

  const open = tickets.find(t => t.id === openId)

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        {pw.open && SETUP.opening?.open_on !== false && <button className="btn btn-primary" onClick={() => setShowNew(true)}>+ New ticket</button>}
        {pw.open && SETUP.opening?.open_on === false && <span className="page-sub" style={{ fontSize: 12.5 }}>New tickets are turned off right now.</span>}
        {((mailboxes.some(m => m.perm_key) && tickets.some(boxOf)) || tickets.some(isClient)) && <select aria-label="Inbox" value={mailFilter} onChange={e => setMailFilter(e.target.value)}
          style={{ padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', background: 'var(--surface)', fontWeight: 700 }}>
          <option value="app">🛟 Agent tickets</option>
          {tickets.some(isClient) && <option value="clients">🏢 Clients ({clientCount})</option>}
          {mailboxes.filter(m => m.perm_key && tickets.some(t => t.mailbox === m.address)).map(m => <option key={m.address} value={m.address}>{m.icon || '✉️'} {m.label} ({mailCount(m.address)})</option>)}
          <option value="all">Everything</option>
        </select>}
        {mailFilter !== 'app' && mailFilter !== 'clients' && (indeedCount > 0 || indeed === 'only') && (
          <button type="button" onClick={() => setIndeed(v => v === 'only' ? 'hide' : 'only')} aria-pressed={indeed === 'only'}
            title={indeed === 'only' ? 'Back to real emails' : 'Indeed\u2019s automatic \u201cNew application\u201d notices are kept here, out of the way'}
            style={{ padding: '7px 11px', border: '1px solid ' + (indeed === 'only' ? 'var(--accent)' : 'var(--line)'), borderRadius: 8, fontSize: 13, fontFamily: 'inherit', fontWeight: 700, cursor: 'pointer',
              background: indeed === 'only' ? 'var(--accent-bg)' : 'var(--surface)', color: 'var(--ink)' }}>
            {indeed === 'only' ? '\u2190 Back to emails' : `\ud83d\udccb Indeed alerts (${indeedCount})`}
          </button>
        )}
        {mailFilter !== 'app' && mailFilter !== 'clients' && indeed === 'only' && visible.some(isActive) && (isStaff || mailFilter !== 'all') && (
          <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={async () => {
            const ids = visible.filter(isActive).map(t => t.id)
            if (!window.confirm(`Mark ${ids.length} Indeed alert${ids.length === 1 ? '' : 's'} resolved? Nothing is emailed.`)) return
            const { error } = await supabase.from('help_tickets').update({ status: 'resolved' }).in('id', ids)
            if (error) setErr(error.message); else load()
          }}>\u2713 Resolve all shown</button>
        )}
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          style={{ padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', background: 'var(--surface)' }}>
          <option value="active">Active (open + pending)</option>
          <option value="all">All</option>
          {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={catFilter} onChange={e => setCatFilter(e.target.value)}
          style={{ padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', background: 'var(--surface)' }}>
          <option value="">All categories</option>
          {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="page-sub" style={{ fontSize: 12, marginLeft: 'auto' }}>{visible.length} ticket{visible.length !== 1 ? 's' : ''}</span>
        {pw.export && <button className="btn btn-ghost" onClick={exportCSV} disabled={visible.length === 0}
          title="Download the tickets shown here as a spreadsheet file">Download as CSV</button>}
      </div>

      {visible.length === 0 ? (
        <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 26 }}>
          {isStaff ? 'No tickets match these filters.' : 'No tickets yet. If you have a question, open one — we\u2019re on it within the hour during business hours.'}
        </div></div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {visible.map(t => (
            <div key={t.id} onClick={() => setOpenId(t.id)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: '1px solid var(--line-soft)', cursor: 'pointer' }}>
              <span style={{ fontSize: 18, flexShrink: 0 }}>{catIcon(t.category)}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 13.5 }}>#{t.ticket_number} · {t.subject}</b>
                  <StatusBadge status={t.status} />
                  {(isStaff || SETUP.sla?.show_requester !== false) && <SlaBadges t={t} />}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 2 }}>
                  {boxOf(t) ? `${boxOf(t).icon || '✉️'} ${boxOf(t).label} · from ${t.from_name || t.source_email}` : <>{catLabel(t.category)}{isStaff ? ` · ${nameOf(t.requester_id)}` : ''}</>}
                  {t.assignee_id ? ` · assigned to ${nameOf(t.assignee_id)}` : isStaff ? ' · unassigned' : ''}
                  {' · updated ' + timeAgo(t.updated_at)}
                </div>
              </div>
              <span style={{ color: 'var(--ink-soft)', flexShrink: 0 }}>›</span>
            </div>
          ))}
        </div>
      )}

      {showNew && <NewTicketModal me={me} profiles={profiles} initialBody={prefill || ''} onClose={() => setShowNew(false)} onCreated={(id) => { setShowNew(false); load(); setOpenId(id) }} />}
      {open && <TicketDetail ticket={open} me={me} isStaff={isStaff} pw={pw} profiles={profiles} nameOf={nameOf} mailbox={boxOf(open)}
        onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  )
}

// ============================================================
function NewTicketModal({ me, profiles, onClose, onCreated, initialBody = '' }) {
  const [category, setCategory] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState(initialBody)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  async function create() {
    setErr('')
    if (!category) { setErr('Pick a category.'); return }
    if (!subject.trim()) { setErr('Add a short subject.'); return }
    if (!body.trim()) { setErr('Describe your question or issue.'); return }
    setSaving(true)
    try {
      const { data: t, error } = await supabase.from('help_tickets')
        .insert({ requester_id: me.id, category, subject: subject.trim() }).select().single()
      if (error) throw error
      const { error: mErr } = await supabase.from('help_ticket_messages')
        .insert({ ticket_id: t.id, sender_id: me.id, body: body.trim() })
      if (mErr) throw mErr

      // Notify the ASC team (admins can see the queue anyway).
      try {
        const meName = profiles.find(p => p.id === me.id)?.full_name

  // 12/31: if the sender is an applicant, link their Hiring card (only shows for people who can see Hiring)
  const [applicant, setApplicant] = useState(null)
  useEffect(() => {
    let on = true
    if (!mailOnly || !ticket.source_email || /@(opsiscx|turritopsisconsulting)\.com$/i.test(ticket.source_email.trim())) { setApplicant(null); return }
    supabase.from('hiring_applications').select('id, full_name, status').ilike('email', ticket.source_email.trim().replace(/[\\%_]/g, m => '\\' + m))
      .order('created_at', { ascending: false }).limit(1)
      .then(({ data }) => { if (on) setApplicant(data?.[0] || null) }, () => {})
    return () => { on = false }
  }, [ticket.id, ticket.source_email, mailOnly])
        // 12/7: who gets the alert follows the category (Configuration › Help Center) and the "Get new-ticket alerts" box
        const { data: ascIds } = await supabase.rpc('help_alert_recipients', { p_ticket: t.id })
        await notifyTicketCreated({ recipientIds: ascIds || [], actorId: me.id, actorName: meName, ticketNumber: t.ticket_number, category: catLabel(category), subject: t.subject })
      } catch (e) { console.error('Ticket created, notification failed', e) }

      onCreated?.(t.id)
    } catch (e) { setErr(e.message) } finally { setSaving(false) }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }} onClick={onClose}>
      <div className="card" style={{ width: 520, maxWidth: '92vw', maxHeight: '86vh', overflowY: 'auto', padding: 20, background: 'light-dark(#ffffff, #161d21)', backdropFilter: 'none', WebkitBackdropFilter: 'none' }} onClick={e => e.stopPropagation()}>
        <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>New ticket</h3>
        <p className="page-sub" style={{ fontSize: 12.5, margin: '0 0 14px' }}>This goes privately to the support team — target first response is {frText()}.</p>

        <div className="field"><label>What's this about?</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {CATEGORIES.filter(([v]) => CATS_ON.includes(v)).map(([v, l, ic]) => (
              <button key={v} type="button" onClick={() => setCategory(v)}
                style={{ border: '1px solid ' + (category === v ? 'var(--accent)' : 'var(--line)'), background: category === v ? 'var(--accent-bg)' : 'var(--surface)', color: category === v ? 'var(--accent)' : 'var(--ink)', borderRadius: 8, padding: '7px 11px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                {ic} {l}
              </button>
            ))}
          </div>
        </div>
        <div className="field"><label>Subject</label>
          <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="e.g. Missing hours on my last payment" autoFocus /></div>
        <div className="field"><label>Details</label>
          <textarea value={body} onChange={e => setBody(e.target.value)} rows={5} placeholder="Tell us what's going on — dates, amounts, screenshots info, anything that helps."
            style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit' }} /></div>

        {err && <div style={{ color: 'var(--failed)', fontSize: 12.5, marginBottom: 10 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={create} disabled={saving}>{saving ? 'Creating…' : 'Create ticket'}</button>
        </div>
      </div>
    </div>
  )
}

// ============================================================
function TicketDetail({ ticket, me, isStaff: isStaffIn, pw: pwIn = {}, profiles, nameOf, mailbox = null, onClose, onChanged }) {
  // 12/31: whoever can open a mailbox ticket (its mailbox box, e.g. help.mailbox_onboarding) works it fully:
  // email replies, internal notes and status. The database allows exactly this for mailbox tickets only.
  const isStaff = isStaffIn || !!mailbox
  const pw = mailbox ? { ...pwIn, reply: true, internal: true, status: true } : pwIn
  const mine = !!ticket.requester_id && ticket.requester_id === me.id
  // 12/28: emailed-in tickets (onboarding@ etc.). 12/31: staff reply by real email from the mailbox
  // (help-mail-send, same Gmail thread); internal notes stay internal.
  const mailOnly = !!mailbox
  const canReplyHere = mailOnly ? (isStaff && !!pw.reply) : mine ? pw.reply_own !== false : !!pw.reply
  const fromLabel = ticket.from_name ? `${ticket.from_name} <${ticket.source_email}>` : (ticket.source_email || 'Someone')
  const [assignTo, setAssignTo] = useState('')
  const [messages, setMessages] = useState([])
  const [text, setText] = useState('')
  const [internal, setInternal] = useState(!!mailbox)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState('')
  const endRef = useRef(null)

  const meName = profiles.find(p => p.id === me.id)?.full_name

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase.from('help_ticket_messages')
      .select('*').eq('ticket_id', ticket.id).order('created_at')
    if (error) setErr(error.message)
    setMessages(data || [])
    setLoading(false)
  }, [ticket.id])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    const ch = supabase.channel(`ticket:${ticket.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'help_ticket_messages' }, (payload) => {
        if (payload.new.ticket_id !== ticket.id) return
        if (!isStaff && payload.new.is_internal) return
        setMessages(prev => prev.some(m => m.id === payload.new.id) ? prev : [...prev, payload.new])
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [ticket.id, isStaff])

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages.length])

  async function send() {
    const body = text.trim(); if (!body) return
    setSending(true); setErr('')
    // Email reply from the mailbox (onboarding@ etc.)
    if (mailOnly && !internal) {
      try {
        const { data, error } = await supabase.functions.invoke('help-mail-send', { body: { ticket_id: ticket.id, body } })
        if (error || !data?.ok) {
          let msg = data?.error
          if (!msg && error?.context?.json) { try { msg = (await error.context.json()).error } catch { /* ignore */ } }
          throw new Error('The email did NOT send. ' + (msg || error?.message || 'Please try again.'))
        }
        setText('')
        await load()
        onChanged?.()
      } catch (e) { setErr(e.message) } finally { setSending(false) }
      return
    }
    try {
      const { error } = await supabase.from('help_ticket_messages')
        .insert({ ticket_id: ticket.id, sender_id: me.id, body, is_internal: !!pw.internal && internal })
      if (error) throw error
      setText('')

      // Staff public reply reopens the conversation for the agent (status → pending);
      // agent reply on a pending/resolved ticket reopens it for staff (→ open).
      let newStatus = null
      if (!mine && isStaff && !internal && ticket.status === 'open') newStatus = 'pending'
      if (mine && (ticket.status === 'pending' || ticket.status === 'resolved')) newStatus = 'open'
      if (newStatus) await supabase.from('help_tickets').update({ status: newStatus }).eq('id', ticket.id)

      // Route notifications: staff reply → requester; agent reply → assignee or all ASC.
      try {
        if (!internal) {
          const recipients = !mine
            ? [ticket.requester_id].filter(Boolean)
            : ticket.assignee_id
              ? [ticket.assignee_id]
              : ((await supabase.rpc('help_alert_recipients', { p_ticket: ticket.id })).data || [])
          await notifyTicketReply({ recipientIds: recipients, actorId: me.id, actorName: meName, ticketNumber: ticket.ticket_number, body })
        }
      } catch (e) { console.error('Reply saved, notification failed', e) }

      onChanged?.()
    } catch (e) { setErr(e.message) } finally { setSending(false) }
  }

  async function setStatus(status) {
    const { error } = await supabase.from('help_tickets').update({ status }).eq('id', ticket.id)
    if (error) { setErr(error.message); return }
    try {
      const ns = SETUP.closing?.notify_status || 'all'   // 12/7 Configuration › Help Center
      if (ns === 'none' || (ns === 'resolved' && status !== 'resolved')) { onChanged?.(); return }
      if (!ticket.requester_id) { onChanged?.(); return }
      await notifyTicketStatus({ recipientId: ticket.requester_id, actorId: me.id, actorName: meName, ticketNumber: ticket.ticket_number, status })
    } catch (e) { console.error(e) }
    onChanged?.()
  }

  async function assignToMe() {
    const { error } = await supabase.from('help_tickets').update({ assignee_id: me.id }).eq('id', ticket.id)
    if (error) setErr(error.message); else onChanged?.()
  }
  async function assignOther(id) {
    const { error } = await supabase.from('help_tickets').update({ assignee_id: id || null }).eq('id', ticket.id)
    if (error) setErr(error.message); else onChanged?.()
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }} onClick={onClose}>
      <div className="card" style={{ width: 640, maxWidth: '94vw', height: '86vh', display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', background: 'light-dark(#ffffff, #161d21)', backdropFilter: 'none', WebkitBackdropFilter: 'none' }} onClick={e => e.stopPropagation()}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)', flex: 'none' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 15 }}>{catIcon(ticket.category)} #{ticket.ticket_number} · {ticket.subject}</b>
            <StatusBadge status={ticket.status} />
            {(isStaff || SETUP.sla?.show_requester !== false) && <SlaBadges t={ticket} />}
            <button className="btn btn-ghost" style={{ marginLeft: 'auto', fontSize: 12, padding: '4px 9px' }} onClick={onClose}>Close</button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 4 }}>
            {mailOnly ? `${mailbox.icon || '✉️'} ${mailbox.label} (${mailbox.address}) · from ${fromLabel}` : `${catLabel(ticket.category)} · opened by ${ticket.requester_id ? nameOf(ticket.requester_id) : fromLabel}`} {fmtWhen(ticket.created_at)}
            {ticket.assignee_id ? ` · assigned to ${nameOf(ticket.assignee_id)}` : ''}
            {applicant && <> · <Link to={`/hiring?app=${applicant.id}`} style={{ color: 'var(--accent)', fontWeight: 700 }}>🧲 {applicant.full_name}'s Hiring card ({String(applicant.status || '').replace(/_/g, ' ')})</Link></>}
          </div>
          {isStaff && (
            <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {(pw.assign_self || pw.assign_any) && (!ticket.assignee_id || ticket.assignee_id !== me.id)
                ? <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 9px' }} onClick={assignToMe}>Assign to me</button> : null}
              {pw.assign_any && <select aria-label="Assign to" value={assignTo} onChange={e => { setAssignTo(e.target.value); assignOther(e.target.value) }}
                style={{ fontSize: 11.5, padding: '3px 6px', border: '1px solid var(--line)', borderRadius: 7, fontFamily: 'inherit', background: 'var(--surface)' }}>
                <option value="">Assign to…</option>
                {profiles.filter(p => p.is_active !== false && !['agent', 'client', 'csr'].includes(String(p.role || '').toLowerCase())).sort((a, b) => String(a.full_name).localeCompare(String(b.full_name))).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>}
              {pw.status && ticket.status !== 'resolved' && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 9px', color: 'var(--passed)' }} onClick={() => setStatus('resolved')}>✓ Mark resolved</button>}
              {pw.status && ticket.status === 'resolved' && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 9px' }} onClick={() => setStatus('closed')}>Close ticket</button>}
              {pw.status && (ticket.status === 'resolved' || ticket.status === 'closed') && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '3px 9px' }} onClick={() => setStatus('open')}>Reopen</button>}
            </div>
          )}
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 16, minHeight: 0 }}>
          {loading ? <span className="page-sub">Loading…</span> : messages.map(m => {
            const mine = !!m.sender_id && m.sender_id === me.id
            const who = m.sender_id ? nameOf(m.sender_id) : (m.from_email && m.from_email === ticket.source_email && ticket.from_name ? ticket.from_name : (m.from_email || fromLabel))
            return (
              <div key={m.id} style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start' }}>
                <div style={{ maxWidth: '82%', padding: '9px 12px', borderRadius: 10, fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap',
                  background: m.is_internal ? 'var(--needed-bg)' : mine ? 'var(--accent-bg)' : 'var(--canvas)',
                  border: '1px solid ' + (m.is_internal ? 'var(--needed)' : 'var(--line)') }}>
                  {m.is_internal && <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--needed)', marginBottom: 3 }}>INTERNAL NOTE — not visible to the agent</div>}
                  {m.body}
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--ink-soft)', marginTop: 3 }}>{who}{m.direction === 'in' ? ' · emailed in' : m.direction === 'out' ? ` · ✉️ emailed from ${m.from_email || 'the mailbox'}` : ''} · {fmtWhen(m.created_at)}</div>
              </div>
            )
          })}
          <div ref={endRef} />
        </div>

        <div style={{ borderTop: '1px solid var(--line)', padding: 12, flex: 'none' }}>
          {err && <div style={{ color: 'var(--failed)', fontSize: 12, marginBottom: 6 }}>{err}</div>}
          {mine && !pw.reply && (ticket.status === 'closed' || (ticket.status === 'resolved' && SETUP.opening?.reopen === false))
            ? <div className="page-sub" style={{ fontSize: 12.5, textAlign: 'center' }}>This ticket is {ticket.status}. Open a new one if you need anything else.</div>
            : !canReplyHere && !pw.internal
            ? <div className="page-sub" style={{ fontSize: 12.5, textAlign: 'center' }}>You can read this ticket but not reply.</div>
            : (
              <>
                {mailOnly && canReplyHere ? (
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    {[[false, `✉️ Email reply`], [true, '📝 Internal note']].map(([v, l]) => (
                      <button key={String(v)} type="button" onClick={() => setInternal(v)} aria-pressed={internal === v}
                        style={{ border: '1px solid ' + (internal === v ? (v ? 'var(--needed)' : 'var(--accent)') : 'var(--line)'), borderRadius: 8, padding: '5px 11px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                          background: internal === v ? (v ? 'var(--needed-bg)' : 'var(--accent-bg)') : 'var(--surface)', color: 'var(--ink)' }}>{l}</button>
                    ))}
                    <span className="page-sub" style={{ fontSize: 12 }}>
                      {internal ? 'Only the team sees notes.' : <>Sends a real email from <b>{mailbox.address}</b> to <b>{ticket.source_email || 'the sender'}</b>, in the same thread.</>}
                    </span>
                  </div>
                ) : pw.internal && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8, fontSize: 12.5, color: internal ? 'var(--needed)' : 'var(--ink-soft)', cursor: 'pointer', fontWeight: internal ? 700 : 400 }}>
                    <input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} />
                    Internal note (staff only — the agent won't see it)
                  </label>
                )}
                {mailOnly && !canReplyHere && <div className="page-sub" style={{ fontSize: 12, marginBottom: 6 }}>You can add internal notes, but replying by email needs Help Center reply access.</div>}
                {!mailOnly && !canReplyHere && !internal && <div className="page-sub" style={{ fontSize: 12, marginBottom: 6 }}>You can add internal notes but not reply to the requester.</div>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <textarea value={text} onChange={e => setText(e.target.value)} rows={mailOnly && !internal ? 5 : 2}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !(mailOnly && !internal)) { e.preventDefault(); send() } }}
                    placeholder={internal ? 'Add an internal note…' : mailOnly ? 'Write your email… (Enter adds a new line; your first name and the team name are added at the end)' : 'Write a reply…'}
                    style={{ flex: 1, resize: 'none', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13.5, fontFamily: 'inherit', outline: 'none' }} />
                  <button className="btn btn-primary" onClick={send} disabled={sending || !text.trim() || (!internal && !canReplyHere)}>{sending ? 'Sending…' : internal ? 'Add note' : mailOnly ? 'Send email' : 'Reply'}</button>
                </div>
              </>
            )}
        </div>
      </div>
    </div>
  )
}

// ============================================================
function TicketReporting() {
  const [tickets, setTickets] = useState([])
  const [profiles, setProfiles] = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')

  useEffect(() => {
    (async () => {
      const [tRes, pRes] = await Promise.all([
        supabase.from('help_tickets').select('*').not('requester_id', 'is', null),   // 12/28: emailed-in mailbox tickets stay out of agent-ticket reporting
        supabase.from('profiles').select('id, full_name, role'),
      ])
      if (tRes.error) setErr(tRes.error.message)
      // 12/31: client / CSR replies (the 🏢 Clients view) stay out of agent-ticket reporting too
      const clientIds = new Set((pRes.data || []).filter(p => p.role === 'client' || p.role === 'csr').map(p => p.id))
      setTickets((tRes.data || []).filter(t => !clientIds.has(t.requester_id)))
      setProfiles(pRes.data || [])
      setLoading(false)
    })()
  }, [])

  const stats = useMemo(() => {
    const nameOf = (id) => profiles.find(p => p.id === id)?.full_name || 'Unknown'
    const active = tickets.filter(t => t.status === 'open' || t.status === 'pending')
    const responded = tickets.filter(t => t.first_response_at)
    const resolvedOnes = tickets.filter(t => t.resolved_at || t.closed_at)

    const frMins = responded.map(t => businessMinutesBetween(t.created_at, t.first_response_at)).filter(x => x != null).sort((a, b) => a - b)
    const resHrs = resolvedOnes.map(t => businessHoursBetween(t.created_at, t.resolved_at || t.closed_at)).filter(x => x != null).sort((a, b) => a - b)
    const median = (arr) => arr.length ? arr[Math.floor(arr.length / 2)] : null

    const frWithin = frMins.filter(m => m <= FIRST_RESPONSE_TARGET_BUS_MIN).length
    const resWithin = resHrs.filter(h => h <= RESOLUTION_TARGET_HOURS).length

    const byCat = CATEGORIES.map(([v, l, ic]) => ({
      key: v, label: l, icon: ic,
      total: tickets.filter(t => t.category === v).length,
      open: active.filter(t => t.category === v).length,
    })).filter(c => c.total > 0).sort((a, b) => b.total - a.total)

    const byRequester = Object.entries(tickets.reduce((m, t) => ((m[t.requester_id] = (m[t.requester_id] || 0) + 1), m), {}))
      .map(([id, n]) => ({ name: nameOf(id), n })).sort((a, b) => b.n - a.n).slice(0, 8)

    // volume by week (last ~8 weeks)
    const cutoff = Date.now() - 56 * 86400000
    const recent = tickets.filter(t => new Date(t.created_at) > cutoff)

    const oldestOpen = active.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at))[0]

    return {
      total: tickets.length, active: active.length,
      unassigned: active.filter(t => !t.assignee_id).length,
      frMedian: median(frMins), frPct: frMins.length ? Math.round((frWithin / frMins.length) * 100) : null,
      resMedian: median(resHrs), resPct: resHrs.length ? Math.round((resWithin / resHrs.length) * 100) : null,
      byCat, byRequester, recentCount: recent.length,
      oldestOpen,
    }
  }, [tickets, profiles])

  if (loading) return <p className="page-sub">Loading reporting…</p>
  if (err) return <div className="card" style={{ borderColor: 'var(--failed)' }}><b style={{ color: 'var(--failed)' }}>Couldn't load.</b> <span className="page-sub">{err}</span></div>
  if (!tickets.length) return <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 26 }}>No tickets yet — reporting fills in as they come.</div></div>

  const Stat = ({ label, value, sub, color }) => (
    <div className="card" style={{ flex: 1, minWidth: 150 }}>
      <div style={{ fontSize: 26, fontWeight: 700, color: color || 'var(--ink)', lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>{label}</div>
      {sub && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 2 }}>{sub}</div>}
    </div>
  )

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
        <Stat label="Active tickets" value={stats.active} sub={`${stats.unassigned} unassigned`} color={stats.active ? 'var(--accent)' : 'var(--passed)'} />
        <Stat label="First response SLA" value={stats.frPct == null ? '—' : `${stats.frPct}%`}
          sub={`within ${frText()} · median ${fmtDur(stats.frMedian)}`}
          color={stats.frPct == null ? undefined : stats.frPct >= 90 ? 'var(--passed)' : stats.frPct >= 70 ? 'var(--needed)' : 'var(--failed)'} />
        <Stat label="Resolution SLA" value={stats.resPct == null ? '—' : `${stats.resPct}%`}
          sub={`within ${RESOLUTION_TARGET_HOURS} business hours · median ${stats.resMedian == null ? '—' : fmtDur(stats.resMedian * 60)}`}
          color={stats.resPct == null ? undefined : stats.resPct >= 90 ? 'var(--passed)' : stats.resPct >= 70 ? 'var(--needed)' : 'var(--failed)'} />
        <Stat label="Last 8 weeks" value={stats.recentCount} sub={`${stats.total} all time`} />
      </div>

      {stats.oldestOpen && (
        <div className="card" style={{ marginBottom: 18, borderColor: 'var(--needed)' }}>
          <b style={{ fontSize: 13 }}>⏳ Oldest open ticket:</b>{' '}
          <span style={{ fontSize: 13 }}>#{stats.oldestOpen.ticket_number} · {stats.oldestOpen.subject} — open {timeAgo(stats.oldestOpen.created_at)}</span>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 18 }}>
        <div className="card">
          <b style={{ fontSize: 14 }}>Tickets by category</b>
          <div style={{ marginTop: 10 }}>
            {stats.byCat.map(c => (
              <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--line-soft)' }}>
                <span style={{ width: 110, fontSize: 13, flexShrink: 0 }}>{c.icon} {c.label}</span>
                <div style={{ flex: 1, height: 12, background: 'var(--canvas)', borderRadius: 6, overflow: 'hidden' }}>
                  <div style={{ width: `${Math.round((c.total / stats.total) * 100)}%`, height: '100%', background: 'var(--accent)', borderRadius: 6 }} />
                </div>
                <span style={{ width: 70, textAlign: 'right', fontSize: 12, color: 'var(--ink-soft)', flexShrink: 0 }}>{c.total} ({c.open} open)</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <b style={{ fontSize: 14 }}>Top submitters</b>
          <div style={{ marginTop: 10 }}>
            {stats.byRequester.map(r => (
              <div key={r.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line-soft)', fontSize: 13 }}>
                <span>{r.name}</span><b>{r.n}</b>
              </div>
            ))}
          </div>
          <p className="page-sub" style={{ fontSize: 11.5, marginTop: 8 }}>Frequent submitters can flag confusing processes worth documenting in the Knowledge Base.</p>
        </div>
      </div>
    </div>
  )
}
