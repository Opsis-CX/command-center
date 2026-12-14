// ============================================================
// CLIENT INTAKE HUB (Becky 12/9) — sellable module, per workspace.
// One place for a service business to take a prospect from first inquiry to active client:
//   Overview    → business dashboard (sales, sources, clients, operations, communications, AI)
//   Inquiries   → the four "needs me" counts + list; click any count to filter
//   Pipeline    → drag cards between stages
//   Consultations → upcoming / past consultations, book one for someone
//   Onboarding  → clients being onboarded, progress, checklist templates
//   Automations → "When this happens → do this" rules (engine: intake_fire + intake_cron)
//   Setup       → business details, services, qualification rules, intake form fields, booking hours, links
// Data lives per workspace (client_id). Access = boxes intake.view / intake.manage (RLS: _intake_ok).
// Selling: the tab is locked ("not in plan") for every client workspace except the demo one; turn it on in
// Tools & plans when a client buys it. Email/SMS automations queue in intake_outbox until a sender is connected.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useWorkspace } from '../lib/workspace'
import { useAuth } from '../lib/auth'
import { hasPerm, usingNewPermissions, isAccessOwner } from '../lib/permissions'
import { IntakeFormPreview, useIntakeLeadParam } from './IntakePublic'

const APP = 'https://app.opsiscx.com'
export const STAGES = [
  ['new', 'New inquiry', '#3b82f6'], ['consult_scheduled', 'Consultation scheduled', '#8b5cf6'], ['awaiting_info', 'Awaiting information', '#f59e0b'],
  ['proposal', 'Proposal sent', '#0ea5e9'], ['accepted', 'Client accepted', '#10b981'], ['onboarding', 'Onboarding', '#14b8a6'],
  ['active', 'Active client', '#059669'], ['not_fit', 'Not a fit', '#94a3b8'], ['lost', 'Lost', '#64748b'],
]
const STAGE = Object.fromEntries(STAGES.map(([k, l, c]) => [k, { label: l, color: c }]))
const OPEN_STAGES = ['new', 'consult_scheduled', 'awaiting_info', 'proposal']
const SOURCES = { manual: 'Added by hand', web_form: 'Website form', phone: 'Phone call', missed_call: 'Missed call', chat: 'Web chat', ai_agent: 'AI agent', referral: 'Referral', booking: 'Booking page', form: 'Linked form', email: 'Email', other: 'Other' }
const TRIGGERS = {
  lead_created: 'A new inquiry comes in (any source)', form_submitted: 'The intake form / web chat / AI agent captures an inquiry',
  missed_call: 'A call is missed', consult_booked: 'A consultation is booked', consult_tomorrow: 'A consultation is tomorrow',
  stage_changed: 'An inquiry moves to a stage', no_contact: 'No contact with a prospect for N days', follow_up_due: 'A follow-up date arrives',
  document_overdue: 'A requested document is overdue', onboarding_complete: 'Onboarding is complete',
}
const ACTIONS = {
  notify: 'Notify people in Command Center', task: 'Create a follow-up task', email: 'Send an email to the prospect',
  sms: 'Send a text to the prospect', stage: 'Move the inquiry to a stage', onboarding: 'Start onboarding from a template', survey: 'Send a satisfaction survey',
}
const KINDS = [['task', 'Task'], ['email', 'Email'], ['questionnaire', 'Questionnaire'], ['agreement', 'Agreement to sign'], ['payment', 'Payment / invoice'], ['document', 'Document request'], ['project', 'Create project'], ['portal', 'Client page access'], ['meeting', 'Meeting']]
const money = n => '$' + Math.round(Number(n || 0)).toLocaleString()
const ago = iso => { const m = (Date.now() - new Date(iso)) / 60000; return m < 60 ? Math.max(1, Math.round(m)) + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago' }
const when = (iso, tz = 'America/New_York') => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz })
const isToday = iso => new Date(iso).toDateString() === new Date().toDateString()

// ⓘ definition — sits beside the label and opens BELOW it, so it never covers the label itself.
function Info({ text }) {
  const [on, setOn] = useState(false)
  return (
    <span style={{ position: 'relative', display: 'inline-block', marginLeft: 5 }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)} onClick={e => { e.stopPropagation(); setOn(v => !v) }}>
      <span style={{ cursor: 'help', fontSize: 11, color: 'var(--ink-faint)', fontWeight: 600 }}>ⓘ</span>
      {on && <span style={{ position: 'absolute', top: 'calc(100% + 6px)', left: -8, zIndex: 50, width: 240, padding: '8px 10px', borderRadius: 8, background: 'var(--ink)', color: 'var(--surface)', fontSize: 12, fontWeight: 400, lineHeight: 1.4, textTransform: 'none', letterSpacing: 0, boxShadow: '0 6px 20px rgba(0,0,0,.18)' }}>{text}</span>}
    </span>
  )
}
const Awaiting = ({ children }) => <div style={{ color: 'var(--danger)', fontWeight: 800, fontSize: 12.5, marginTop: 6 }}>Awaiting {children} to complete</div>

function Stat({ label, value, info, onClick, active, color }) {
  return (
    <button type="button" onClick={onClick} className="card" style={{ textAlign: 'left', cursor: onClick ? 'pointer' : 'default', padding: '14px 16px', outline: active ? '2px solid var(--accent)' : 'none', borderTop: color ? `3px solid ${color}` : undefined }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)' }}>{label}{info && <Info text={info} />}</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4, color: 'var(--ink)' }}>{value}</div>
    </button>
  )
}
const Pill = ({ stage }) => <span className="badge" style={{ background: (STAGE[stage]?.color || '#999') + '22', color: STAGE[stage]?.color }}>{STAGE[stage]?.label || stage}</span>
const Qual = ({ q }) => q === 'qualified' ? <span className="badge passed">Qualified</span> : q === 'not_fit' ? <span className="badge failed">Not a fit</span> : <span className="badge needed">Review</span>

export default function IntakeHub() {
  const { clientId, name: wsName } = useWorkspace()
  const { isAdmin, user } = useAuth()
  const ws = clientId
  const canManage = !usingNewPermissions() ? !!isAdmin : (isAccessOwner() || hasPerm('intake.manage', ws))
  const [tab, setTab] = useState('overview')
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [leadId, setLeadId] = useIntakeLeadParam()
  const [filter, setFilter] = useState(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    if (!ws) return
    const s = await supabase.rpc('intake_settings_get', { p_client: ws })
    if (s.error) { setErr(s.error.message); return }
    const [leads, tasks, appts, items, rules, outbox, runs, tpls, people] = await Promise.all([
      supabase.from('intake_leads').select('*').eq('client_id', ws).order('created_at', { ascending: false }).limit(1000),
      supabase.from('intake_tasks').select('*').eq('client_id', ws).is('done_at', null).order('due_at'),
      supabase.from('intake_appointments').select('*').eq('client_id', ws).order('start_at'),
      supabase.from('onboarding_items').select('*').eq('client_id', ws).order('sort'),
      supabase.from('automation_rules').select('*').eq('client_id', ws).order('sort'),
      supabase.from('intake_outbox').select('*').eq('client_id', ws).order('created_at', { ascending: false }).limit(200),
      supabase.from('automation_runs').select('id, created_at').eq('client_id', ws).gte('created_at', new Date(Date.now() - 7 * 864e5).toISOString()),
      supabase.from('onboarding_templates').select('*').eq('client_id', ws).order('created_at'),
      supabase.from('profiles').select('id, full_name').eq('is_active', true).is('client_id', null).order('full_name'),
    ])
    setErr('')
    setD({ s: s.data, leads: leads.data || [], tasks: tasks.data || [], appts: appts.data || [], items: items.data || [], rules: rules.data || [],
      outbox: outbox.data || [], runs7: (runs.data || []).length, tpls: tpls.data || [], people: people.data || [] })
  }, [ws])
  useEffect(() => { setD(null); load() }, [load])
  useEffect(() => {
    if (!ws) return
    const ch = supabase.channel('intake-' + ws)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'intake_leads', filter: 'client_id=eq.' + ws }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [ws, load])

  if (!ws) return <div className="page"><h1 className="page-title">Client Intake Hub</h1><p className="page-sub">Pick a workspace first.</p></div>
  if (err) return <div className="page"><h1 className="page-title">Client Intake Hub</h1><div className="card" style={{ marginTop: 16 }}>{err}</div></div>
  if (!d) return <div className="page"><p className="page-sub">Loading…</p></div>

  const lead = leadId ? d.leads.find(l => l.id === leadId) : null
  const TABS = [['overview', 'Overview'], ['inquiries', 'Inquiries'], ['pipeline', 'Pipeline'], ['consults', 'Consultations'], ['onboarding', 'Onboarding'], ['automations', 'Automations'], ...(canManage ? [['setup', 'Setup']] : [])]
  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Client Intake Hub</h1>
          <p className="page-sub">{d.s?.business_name || wsName}: every inquiry from first contact to active client{d.leads.some(l => l.is_demo) && <> · <b>illustrative demonstration data</b></>}</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => window.open(`${APP}/intake-form/${d.s.intake_token}`, '_blank')}>View intake form ↗</button>
          {canManage && <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Add inquiry</button>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 4, margin: '16px 0', borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
        {TABS.map(([k, l]) => <button key={k} type="button" onClick={() => setTab(k)} style={{ background: 'none', border: 0, padding: '10px 14px', cursor: 'pointer', fontWeight: 600, fontSize: 14, color: tab === k ? 'var(--accent)' : 'var(--ink-soft)', borderBottom: tab === k ? '2px solid var(--accent)' : '2px solid transparent', whiteSpace: 'nowrap' }}>{l}</button>)}
      </div>
      {tab === 'overview' && <Overview d={d} go={(t, f) => { setTab(t); setFilter(f || null) }} open={setLeadId} />}
      {tab === 'inquiries' && <Inquiries d={d} filter={filter} setFilter={setFilter} open={setLeadId} />}
      {tab === 'pipeline' && <Pipeline d={d} open={setLeadId} canManage={canManage} reload={load} />}
      {tab === 'consults' && <Consults d={d} open={setLeadId} />}
      {tab === 'onboarding' && <Onboarding d={d} open={setLeadId} canManage={canManage} reload={load} />}
      {tab === 'automations' && <Automations d={d} canManage={canManage} reload={load} />}
      {tab === 'setup' && canManage && <Setup d={d} ws={ws} reload={load} />}
      {lead && <LeadPanel key={lead.id} lead={lead} d={d} canManage={canManage} close={() => setLeadId(null)} reload={load} me={user?.id} />}
      {adding && <AddLead d={d} ws={ws} close={() => setAdding(false)} done={id => { setAdding(false); load().then(() => setLeadId(id)) }} />}
    </div>
  )
}

// ---------------- Overview (business dashboard) ----------------
function Overview({ d, go, open }) {
  const now = Date.now()
  const leads = d.leads
  const counts = needCounts(d)
  const d30 = leads.filter(l => now - new Date(l.created_at) < 30 * 864e5)
  const won = leads.filter(l => ['accepted', 'onboarding', 'active'].includes(l.stage))
  const decided = leads.filter(l => ['accepted', 'onboarding', 'active', 'lost', 'not_fit'].includes(l.stage))
  const pipeVal = leads.filter(l => OPEN_STAGES.includes(l.stage)).reduce((a, l) => a + Number(l.est_value || 0), 0)
  const bySource = Object.entries(d30.reduce((m, l) => ({ ...m, [l.source]: (m[l.source] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1])
  const maxSrc = Math.max(1, ...bySource.map(x => x[1]))
  const upcoming = d.appts.filter(a => a.status === 'booked' && new Date(a.start_at) > now).slice(0, 5)
  const overdue = d.tasks.filter(t => t.due_at && new Date(t.due_at) < now)
  const onb = leads.filter(l => l.stage === 'onboarding')
  const ai = d30.filter(l => ['chat', 'ai_agent'].includes(l.source)).length
  const missed = d30.filter(l => l.source === 'missed_call').length
  const queued = d.outbox.filter(o => o.status === 'queued').length
  const byId = Object.fromEntries(leads.map(l => [l.id, l]))
  return (
    <div>
      <h2 style={{ fontSize: 15, margin: '0 0 10px' }}>Needs your attention today</h2>
      <NeedTiles counts={counts} onPick={k => go('inquiries', k)} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, marginTop: 18 }}>
        <div className="card">
          <div style={{ fontWeight: 700 }}>Sales: inquiries to clients, last 30 days</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
            <Mini label="New inquiries" v={d30.length} info="Inquiries created in the last 30 days, from every source." />
            <Mini label="Consultations booked" v={d.appts.filter(a => now - new Date(a.created_at) < 30 * 864e5).length} info="Consultations booked in the last 30 days, by the prospect online or by your team." />
            <Mini label="Proposals out" v={leads.filter(l => l.stage === 'proposal').length} info="Inquiries sitting in Proposal sent right now." />
            <Mini label="Conversion rate" v={decided.length ? Math.round(won.length / decided.length * 100) + '%' : '—'} info="Of inquiries that reached a decision (won, lost or not a fit), the share that became clients (Accepted, Onboarding or Active)." />
            <Mini label="Open pipeline value" v={money(pipeVal)} info="Sum of the estimated value of every open inquiry (New through Proposal sent). Set the estimate on each inquiry." />
            <Mini label="Won value" v={money(won.reduce((a, l) => a + Number(l.est_value || 0), 0))} info="Sum of the estimated value of inquiries that became clients." />
          </div>
        </div>
        <div className="card">
          <div style={{ fontWeight: 700 }}>Marketing: where inquiries came from, last 30 days<Info text="Each inquiry's first source: website form, phone, web chat, AI agent, referral, booking page and so on." /></div>
          {bySource.length === 0 && <p className="page-sub">No inquiries yet.</p>}
          {bySource.map(([k, n]) => (
            <div key={k} style={{ marginTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><span>{SOURCES[k] || k}</span><b>{n}</b></div>
              <div style={{ height: 7, background: 'var(--bg-soft)', borderRadius: 99, marginTop: 3 }}><div style={{ height: 7, width: (n / maxSrc * 100) + '%', background: 'var(--accent)', borderRadius: 99 }} /></div>
            </div>
          ))}
          <div className="page-sub" style={{ fontSize: 12 }}>Social media performance: <Awaiting>social account connection</Awaiting></div>
        </div>
        <div className="card">
          <div style={{ fontWeight: 700 }}>Clients: onboarding and active</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
            <Mini label="Active clients" v={leads.filter(l => l.stage === 'active').length} info="Clients who finished onboarding." />
            <Mini label="Being onboarded" v={onb.length} info="Clients with an onboarding checklist still open." />
            <Mini label="Items waiting on clients" v={d.items.filter(i => i.status === 'open' && i.client_visible).length} info="Open checklist items your clients still need to do (forms, agreements, documents, payments)." />
            <Mini label="Sent, to review" v={d.items.filter(i => i.status === 'submitted').length} info="Items a client marked as sent from their client page. Review them and tick them off." />
          </div>
        </div>
        <div className="card">
          <div style={{ fontWeight: 700 }}>Operations: tasks and follow-ups</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
            <Mini label="Open tasks" v={d.tasks.length} info="Follow-up tasks not yet done, created by hand or by an automation." />
            <Mini label="Overdue tasks" v={overdue.length} warn={overdue.length > 0} info="Open tasks whose due time has passed." />
            <Mini label="Automations run (7 days)" v={d.runs7} info="How many times an automation rule fired in the last 7 days." />
            <Mini label="Messages queued" v={queued} info="Emails and texts automations have written that are waiting to be sent." />
          </div>
          {queued > 0 && <Awaiting>email / SMS sender connection</Awaiting>}
        </div>
        <div className="card">
          <div style={{ fontWeight: 700 }}>Communications and AI agent, last 30 days</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
            <Mini label="Missed calls captured" v={missed} info="Inquiries created from a missed call. Each one gets a callback task automatically." />
            <Mini label="Leads captured by chat / AI" v={ai} info="Inquiries captured by web chat or the AI agent." />
            <Mini label="Client messages" v={'—'} info="Messages clients sent from their client page. Open a client to read and reply." />
            <Mini label="Calls handled" v={'—'} info="Total calls answered, from the connected phone system." />
          </div>
          <Awaiting>phone system and AI agent connection for live call and chat counts</Awaiting>
        </div>
        <div className="card">
          <div style={{ fontWeight: 700 }}>Calendar: upcoming consultations</div>
          {upcoming.length === 0 && <p className="page-sub">None booked.</p>}
          {upcoming.map(a => <div key={a.id} onClick={() => open(a.lead_id)} style={{ cursor: 'pointer', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
            <b>{byId[a.lead_id]?.name}</b><div className="page-sub" style={{ marginTop: 0 }}>{when(a.start_at, d.s.booking?.tz)} · {byId[a.lead_id]?.service}</div></div>)}
        </div>
      </div>
      <p className="page-sub" style={{ marginTop: 16, fontSize: 12 }}>Financial visibility (invoices and payments): <Awaiting>invoicing connection (e.g. QuickBooks or Stripe)</Awaiting></p>
    </div>
  )
}
function Mini({ label, v, info, warn }) {
  return <div><div style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600 }}>{label}{info && <Info text={info} />}</div><div style={{ fontSize: 22, fontWeight: 700, color: warn ? 'var(--danger)' : 'var(--ink)' }}>{v}</div></div>
}
function needCounts(d) {
  const now = Date.now()
  const fuIds = new Set([...d.tasks.filter(t => t.due_at && new Date(t.due_at) <= now + 864e5 && (new Date(t.due_at) <= now || isToday(t.due_at))).map(t => t.lead_id),
    ...d.leads.filter(l => l.follow_up_at && new Date(l.follow_up_at) <= now && !['active', 'lost', 'not_fit'].includes(l.stage)).map(l => l.id)])
  return {
    new: d.leads.filter(l => l.stage === 'new').length,
    consult: d.leads.filter(l => l.stage === 'consult_scheduled').length,
    info: d.leads.filter(l => l.stage === 'awaiting_info').length,
    followup: fuIds.size, fuIds,
  }
}
function NeedTiles({ counts, onPick, active }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
      <Stat label="New inquiries" value={counts.new} color={STAGE.new.color} active={active === 'new'} onClick={() => onPick('new')} info="Inquiries in the New stage: nobody has booked a consultation or asked for more information yet." />
      <Stat label="Awaiting consultation" value={counts.consult} color={STAGE.consult_scheduled.color} active={active === 'consult'} onClick={() => onPick('consult')} info="Inquiries with a consultation booked that hasn't happened yet (stage: Consultation scheduled)." />
      <Stat label="Awaiting information" value={counts.info} color={STAGE.awaiting_info.color} active={active === 'info'} onClick={() => onPick('info')} info="Inquiries where you're waiting on something from the prospect before moving forward." />
      <Stat label="Follow-up due" value={counts.followup} color="#ef4444" active={active === 'followup'} onClick={() => onPick('followup')} info="Inquiries with a task due today or overdue, or a follow-up date that has arrived." />
    </div>
  )
}

// ---------------- Inquiries ----------------
function Inquiries({ d, filter, setFilter, open }) {
  const [q, setQ] = useState('')
  const [stage, setStage] = useState('')
  const counts = needCounts(d)
  let rows = d.leads
  if (filter === 'new') rows = rows.filter(l => l.stage === 'new')
  if (filter === 'consult') rows = rows.filter(l => l.stage === 'consult_scheduled')
  if (filter === 'info') rows = rows.filter(l => l.stage === 'awaiting_info')
  if (filter === 'followup') rows = rows.filter(l => counts.fuIds.has(l.id))
  if (stage) rows = rows.filter(l => l.stage === stage)
  if (q) { const s = q.toLowerCase(); rows = rows.filter(l => [l.name, l.email, l.company, l.service, l.phone].some(v => String(v || '').toLowerCase().includes(s))) }
  const nextAppt = Object.fromEntries(d.appts.filter(a => a.status === 'booked' && new Date(a.start_at) > Date.now()).map(a => [a.lead_id, a]))
  const openTasks = d.tasks.reduce((m, t) => ({ ...m, [t.lead_id]: (m[t.lead_id] || 0) + 1 }), {})
  return (
    <div>
      <NeedTiles counts={counts} active={filter} onPick={k => setFilter(filter === k ? null : k)} />
      <div style={{ display: 'flex', gap: 8, margin: '16px 0 10px', flexWrap: 'wrap' }}>
        <input placeholder="Search name, email, business, service…" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1, minWidth: 220, padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 10, background: 'var(--surface)', color: 'var(--ink)' }} />
        <select value={stage} onChange={e => setStage(e.target.value)} style={{ padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 10, background: 'var(--surface)', color: 'var(--ink)' }}>
          <option value="">All stages</option>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {(filter || stage || q) && <button className="btn btn-ghost" onClick={() => { setFilter(null); setStage(''); setQ('') }}>Clear</button>}
      </div>
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
          <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)', fontSize: 12 }}>
            {[['Prospect', 'Name and business.'], ['Service', 'What they asked for help with.'], ['Source', 'Where the inquiry came from.'], ['Qualification', 'Result of your qualification rules (Setup). Review = no rule decided; you decide.'], ['Stage', 'Where the inquiry is in your process.'], ['Next', 'The next consultation, or how many open tasks there are.'], ['Received', 'When the inquiry came in.']].map(([h, i]) =>
              <th key={h} style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)', whiteSpace: 'nowrap' }}>{h}<Info text={i} /></th>)}
          </tr></thead>
          <tbody>
            {rows.map(l => (
              <tr key={l.id} onClick={() => open(l.id)} style={{ cursor: 'pointer', borderBottom: '1px solid var(--line-soft)' }}>
                <td style={{ padding: '10px 12px' }}><b>{l.name}</b><div style={{ color: 'var(--ink-soft)', fontSize: 12 }}>{l.company || l.email}</div></td>
                <td style={{ padding: '10px 12px' }}>{l.service || '—'}</td>
                <td style={{ padding: '10px 12px' }}>{SOURCES[l.source] || l.source}</td>
                <td style={{ padding: '10px 12px' }}><Qual q={l.qual_status} /></td>
                <td style={{ padding: '10px 12px' }}><Pill stage={l.stage} /></td>
                <td style={{ padding: '10px 12px', fontSize: 12.5 }}>{nextAppt[l.id] ? '📅 ' + when(nextAppt[l.id].start_at, d.s.booking?.tz) : openTasks[l.id] ? `${openTasks[l.id]} open task${openTasks[l.id] > 1 ? 's' : ''}` : '—'}</td>
                <td style={{ padding: '10px 12px', color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>{ago(l.created_at)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} style={{ padding: 20, textAlign: 'center', color: 'var(--ink-soft)' }}>Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------------- Pipeline ----------------
function Pipeline({ d, open, canManage, reload }) {
  const [drag, setDrag] = useState(null)
  const cols = STAGES.filter(([k]) => !['not_fit'].includes(k))
  async function move(id, stage) {
    const l = d.leads.find(x => x.id === id); if (!l || l.stage === stage) return
    const { error } = await supabase.from('intake_leads').update({ stage }).eq('id', id)
    if (error) alert(error.message); reload()
  }
  return (
    <div>
      <p className="page-sub" style={{ marginTop: 0 }}>{canManage ? 'Drag a card to another stage. Automations run on the move (for example, Client accepted starts onboarding).' : 'Read-only.'}</p>
      <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 12 }}>
        {cols.map(([k, label, color]) => {
          const items = d.leads.filter(l => l.stage === k)
          const val = items.reduce((a, l) => a + Number(l.est_value || 0), 0)
          return (
            <div key={k} onDragOver={e => canManage && e.preventDefault()} onDrop={() => { if (drag) move(drag, k); setDrag(null) }}
              style={{ flex: '0 0 240px', background: 'var(--bg-soft)', borderRadius: 12, padding: 10, minHeight: 300 }}>
              <div style={{ fontWeight: 700, fontSize: 13, display: 'flex', justifyContent: 'space-between' }}><span style={{ color }}>{label}</span><span>{items.length}</span></div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginBottom: 8 }}>{money(val)} estimated<Info text="Sum of the estimated value of the inquiries in this column." /></div>
              {items.map(l => (
                <div key={l.id} draggable={canManage} onDragStart={() => setDrag(l.id)} onClick={() => open(l.id)} className="card"
                  style={{ padding: '10px 12px', marginBottom: 8, cursor: 'pointer', borderLeft: `3px solid ${color}` }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{l.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{l.service || '—'}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginTop: 6, color: 'var(--ink-soft)' }}><span>{SOURCES[l.source]}</span><span>{l.est_value ? money(l.est_value) : ''}</span></div>
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------- Consultations ----------------
function Consults({ d, open }) {
  const byId = Object.fromEntries(d.leads.map(l => [l.id, l]))
  const tz = d.s.booking?.tz || 'America/New_York'
  const up = d.appts.filter(a => new Date(a.end_at) > Date.now() && a.status === 'booked')
  const past = d.appts.filter(a => !(new Date(a.end_at) > Date.now() && a.status === 'booked')).reverse().slice(0, 30)
  const link = `${APP}/book/${d.s.booking_token}`
  return (
    <div>
      <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ flex: 1 }}><b>Online booking page</b><div className="page-sub" style={{ marginTop: 0 }}>Prospects pick an open time. It checks your Command Center calendar and existing consultations, then adds the booking to your calendar.</div></div>
        <button className="btn btn-ghost" onClick={() => navigator.clipboard.writeText(link)}>Copy link</button>
        <button className="btn btn-ghost" onClick={() => window.open(link, '_blank')}>Open ↗</button>
      </div>
      <h3 style={{ fontSize: 15 }}>Upcoming ({up.length})</h3>
      <ApptList rows={up} byId={byId} tz={tz} open={open} />
      <h3 style={{ fontSize: 15, marginTop: 18 }}>Past and canceled</h3>
      <ApptList rows={past} byId={byId} tz={tz} open={open} />
      <p className="page-sub" style={{ fontSize: 12 }}>Google / Outlook calendar sync for the business owner uses Command Center's Calendar connections.</p>
    </div>
  )
}
function ApptList({ rows, byId, tz, open }) {
  if (!rows.length) return <p className="page-sub">None.</p>
  return <div className="card" style={{ padding: 0 }}>{rows.map(a => (
    <div key={a.id} onClick={() => open(a.lead_id)} style={{ display: 'flex', gap: 12, padding: '11px 14px', borderBottom: '1px solid var(--line-soft)', cursor: 'pointer', alignItems: 'center' }}>
      <div style={{ width: 150, fontWeight: 600, fontSize: 13 }}>{when(a.start_at, tz)}</div>
      <div style={{ flex: 1 }}><b>{byId[a.lead_id]?.name}</b> <span className="page-sub">· {byId[a.lead_id]?.service}</span></div>
      <span className="badge" style={{ background: 'var(--bg-soft)' }}>{a.booked_by === 'prospect' ? 'Booked online' : 'Booked by team'}</span>
      <span className={'badge ' + (a.status === 'completed' ? 'passed' : a.status === 'booked' ? 'needed' : 'failed')}>{a.status.replace('_', '-')}</span>
    </div>))}</div>
}

// ---------------- Onboarding ----------------
function Onboarding({ d, open, canManage, reload }) {
  const [editTpl, setEditTpl] = useState(null)
  const onb = d.leads.filter(l => ['onboarding', 'active', 'accepted'].includes(l.stage) && d.items.some(i => i.lead_id === l.id))
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
        {onb.length === 0 && <p className="page-sub">No one is being onboarded. Move an inquiry to Client accepted to start.</p>}
        {onb.map(l => {
          const its = d.items.filter(i => i.lead_id === l.id)
          const done = its.filter(i => ['done', 'skipped'].includes(i.status)).length
          const sub = its.filter(i => i.status === 'submitted').length
          const late = its.filter(i => i.status === 'open' && i.due_on && new Date(i.due_on + 'T23:59') < Date.now()).length
          return (
            <div key={l.id} className="card" onClick={() => open(l.id)} style={{ cursor: 'pointer' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{l.name}</b><Pill stage={l.stage} /></div>
              <div style={{ height: 8, background: 'var(--bg-soft)', borderRadius: 99, marginTop: 10 }}><div style={{ height: 8, width: (its.length ? done / its.length * 100 : 0) + '%', background: 'var(--passed)', borderRadius: 99 }} /></div>
              <div className="page-sub">{done}/{its.length} steps done{sub ? ` · ${sub} sent by client, to review` : ''}{late ? ` · ${late} overdue` : ''}</div>
            </div>
          )
        })}
      </div>
      <h3 style={{ fontSize: 15, marginTop: 22 }}>Onboarding templates<Info text="The standard steps every new client gets. Client accepted (or Start onboarding on an inquiry) copies a template into that client's checklist." /></h3>
      {d.tpls.map(t => (
        <div key={t.id} className="card" style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{t.name}{t.is_default && <span className="badge passed" style={{ marginLeft: 8 }}>Default</span>}</b>
            {canManage && <button className="btn btn-ghost" onClick={() => setEditTpl(JSON.parse(JSON.stringify(t)))}>Edit</button>}
          </div>
          <ol style={{ margin: '8px 0 0', paddingLeft: 20, fontSize: 13.5 }}>{(t.steps || []).map((s, i) => <li key={i}>{s.title} <span className="page-sub">· {KINDS.find(k => k[0] === s.kind)?.[1]} · day {s.due_days ?? 3}{s.client_visible === false ? ' · internal' : ''}</span></li>)}</ol>
        </div>
      ))}
      {canManage && <button className="btn btn-ghost" onClick={() => setEditTpl({ client_id: d.s.client_id, name: 'New template', steps: [{ title: 'First step', kind: 'task', due_days: 1 }] })}>+ New template</button>}
      {editTpl && <TemplateEditor t={editTpl} close={() => setEditTpl(null)} saved={() => { setEditTpl(null); reload() }} />}
      <p className="page-sub" style={{ fontSize: 12, marginTop: 14 }}>Agreements and payments show on the client's page as steps today. Sending them for e-signature or payment: <Awaiting>e-signature (e.g. DocuSign) and payment (e.g. Stripe / QuickBooks) connections</Awaiting></p>
    </div>
  )
}
function TemplateEditor({ t, close, saved }) {
  const [x, setX] = useState(t)
  const [err, setErr] = useState('')
  const set = (i, k, v) => setX({ ...x, steps: x.steps.map((s, j) => j === i ? { ...s, [k]: v } : s) })
  async function save() {
    const row = { name: x.name, steps: x.steps.filter(s => s.title?.trim()), is_default: !!x.is_default, updated_at: new Date().toISOString(), client_id: x.client_id }
    const r = x.id ? await supabase.from('onboarding_templates').update(row).eq('id', x.id) : await supabase.from('onboarding_templates').insert(row)
    if (r.error) return setErr(r.error.message)
    saved()
  }
  return (
    <Modal title="Onboarding template" close={close}>
      <div className="field"><label>Name</label><input value={x.name} onChange={e => setX({ ...x, name: e.target.value })} /></div>
      {x.steps.map((s, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 140px 70px auto auto', gap: 6, marginBottom: 6, alignItems: 'center' }}>
          <input value={s.title} onChange={e => set(i, 'title', e.target.value)} style={inp} />
          <select value={s.kind} onChange={e => set(i, 'kind', e.target.value)} style={inp}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input type="number" title="Due this many days after onboarding starts" value={s.due_days ?? 3} onChange={e => set(i, 'due_days', Number(e.target.value))} style={inp} />
          <label style={{ fontSize: 12, whiteSpace: 'nowrap' }}><input type="checkbox" checked={s.client_visible !== false} onChange={e => set(i, 'client_visible', e.target.checked)} /> client sees</label>
          <button className="btn btn-ghost" onClick={() => setX({ ...x, steps: x.steps.filter((_, j) => j !== i) })}>✕</button>
        </div>
      ))}
      <button className="btn btn-ghost" onClick={() => setX({ ...x, steps: [...x.steps, { title: '', kind: 'task', due_days: 3 }] })}>+ Step</button>
      <label style={{ display: 'block', marginTop: 10, fontSize: 13 }}><input type="checkbox" checked={!!x.is_default} onChange={e => setX({ ...x, is_default: e.target.checked })} /> Default template</label>
      {err && <p style={{ color: 'var(--danger)' }}>{err}</p>}
      <div style={{ marginTop: 14, display: 'flex', gap: 8 }}><button className="btn btn-primary" onClick={save}>Save</button><button className="btn btn-ghost" onClick={close}>Cancel</button></div>
    </Modal>
  )
}

// ---------------- Automations ----------------
function Automations({ d, canManage, reload }) {
  const [edit, setEdit] = useState(null)
  async function toggle(r) { const { error } = await supabase.from('automation_rules').update({ enabled: !r.enabled }).eq('id', r.id); if (error) alert(error.message); reload() }
  async function del(r) { if (!confirm(`Delete “${r.name}”?`)) return; await supabase.from('automation_rules').delete().eq('id', r.id); reload() }
  const queued = d.outbox.filter(o => o.status === 'queued')
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <p className="page-sub" style={{ margin: 0 }}>When this happens → do this. Rules run on their own: instantly for events, every 15 minutes for time-based ones.</p>
        {canManage && <button className="btn btn-primary" onClick={() => setEdit({ client_id: d.s.client_id, name: '', trigger: 'lead_created', trigger_params: {}, action: 'notify', action_params: {}, enabled: true, sort: d.rules.length + 1 })}>+ New automation</button>}
      </div>
      <div className="card" style={{ padding: 0, marginTop: 12 }}>
        {d.rules.map(r => (
          <div key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 14px', borderBottom: '1px solid var(--line-soft)', opacity: r.enabled ? 1 : .55 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{r.name}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>
                <b>When</b> {TRIGGERS[r.trigger]}{r.trigger_params?.stage ? `: ${STAGE[r.trigger_params.stage]?.label}` : ''}{r.trigger === 'no_contact' ? ` (${r.trigger_params?.days || 7} days)` : ''} → <b>Do</b> {ACTIONS[r.action]}{r.action === 'task' && r.action_params?.days ? ` (due in ${r.action_params.days} days)` : ''}
              </div>
              {['email', 'sms', 'survey'].includes(r.action) && <div style={{ color: 'var(--danger)', fontWeight: 700, fontSize: 11.5 }}>Awaiting {r.action === 'sms' ? 'SMS' : 'email'} sender connection to send (messages are written and queued)</div>}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-soft)', textAlign: 'right', minWidth: 90 }}>Ran {r.run_count}×<Info text="How many times this rule has fired since it was created." />{r.last_run_at && <div>{ago(r.last_run_at)}</div>}</div>
            {canManage && <>
              <button className="btn btn-ghost" onClick={() => toggle(r)}>{r.enabled ? 'On' : 'Off'}</button>
              <button className="btn btn-ghost" onClick={() => setEdit(JSON.parse(JSON.stringify(r)))}>Edit</button>
              <button className="btn btn-ghost" onClick={() => del(r)}>✕</button>
            </>}
          </div>
        ))}
        {d.rules.length === 0 && <p className="page-sub" style={{ padding: 14 }}>No automations yet.</p>}
      </div>
      <h3 style={{ fontSize: 15, marginTop: 22 }}>Message outbox ({queued.length} queued)<Info text="Emails and texts written by automations. They send once an email/SMS sender is connected; until then you can copy them." /></h3>
      {queued.length > 0 && <Awaiting>email / SMS sender connection</Awaiting>}
      <div className="card" style={{ padding: 0, marginTop: 8 }}>
        {d.outbox.slice(0, 15).map(o => (
          <details key={o.id} style={{ padding: '10px 14px', borderBottom: '1px solid var(--line-soft)' }}>
            <summary style={{ cursor: 'pointer', fontSize: 13.5 }}>{o.channel === 'sms' ? '💬' : '✉️'} <b>{o.subject || 'Text message'}</b> <span className="page-sub">→ {o.to_addr || 'no address on file'} · {ago(o.created_at)} · {o.status}</span></summary>
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '8px 0 0', background: 'var(--bg-soft)', padding: 10, borderRadius: 8 }}>{o.body}</pre>
          </details>
        ))}
        {d.outbox.length === 0 && <p className="page-sub" style={{ padding: 14 }}>Nothing yet.</p>}
      </div>
      {edit && <RuleEditor r={edit} d={d} close={() => setEdit(null)} saved={() => { setEdit(null); reload() }} />}
    </div>
  )
}
const inp = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', width: '100%', fontFamily: 'inherit' }
function RuleEditor({ r, d, close, saved }) {
  const [x, setX] = useState(r)
  const [err, setErr] = useState('')
  const [testLead, setTestLead] = useState('')
  const tp = (k, v) => setX({ ...x, trigger_params: { ...x.trigger_params, [k]: v } })
  const ap = (k, v) => setX({ ...x, action_params: { ...x.action_params, [k]: v } })
  async function save() {
    if (!x.name.trim()) return setErr('Give it a name.')
    const row = { client_id: x.client_id, name: x.name, trigger: x.trigger, trigger_params: x.trigger_params, action: x.action, action_params: x.action_params, enabled: x.enabled, sort: x.sort }
    const res = x.id ? await supabase.from('automation_rules').update(row).eq('id', x.id).select('id').single() : await supabase.from('automation_rules').insert(row).select('id').single()
    if (res.error) return setErr(res.error.message)
    if (testLead) { const t = await supabase.rpc('intake_test_rule', { p_rule: res.data.id, p_lead: testLead }); if (t.error) return setErr(t.error.message) }
    saved()
  }
  return (
    <Modal title={x.id ? 'Edit automation' : 'New automation'} close={close}>
      <div className="field"><label>Name</label><input value={x.name} onChange={e => setX({ ...x, name: e.target.value })} placeholder="e.g. Proposal sent → follow up in 3 days" /></div>
      <div style={{ background: 'var(--bg-soft)', borderRadius: 10, padding: 12, marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>WHEN THIS HAPPENS</div>
        <select value={x.trigger} onChange={e => setX({ ...x, trigger: e.target.value, trigger_params: {} })} style={inp}>{Object.entries(TRIGGERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {x.trigger === 'stage_changed' && <select value={x.trigger_params.stage || ''} onChange={e => tp('stage', e.target.value)} style={{ ...inp, marginTop: 6 }}><option value="">Any stage</option>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        {x.trigger === 'no_contact' && <div style={{ marginTop: 6 }}><input type="number" value={x.trigger_params.days || 7} onChange={e => tp('days', Number(e.target.value))} style={{ ...inp, width: 90 }} /> days</div>}
        {['lead_created', 'form_submitted'].includes(x.trigger) && <select value={x.trigger_params.source || ''} onChange={e => tp('source', e.target.value)} style={{ ...inp, marginTop: 6 }}><option value="">From any source</option>{Object.entries(SOURCES).map(([k, l]) => <option key={k} value={k}>Only from: {l}</option>)}</select>}
      </div>
      <div style={{ background: 'var(--bg-soft)', borderRadius: 10, padding: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>DO THIS</div>
        <select value={x.action} onChange={e => setX({ ...x, action: e.target.value, action_params: {} })} style={inp}>{Object.entries(ACTIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {['notify', 'task', 'email', 'survey'].includes(x.action) && <input placeholder={x.action === 'task' ? 'Task title' : x.action === 'notify' ? 'Notification title' : 'Email subject'} value={x.action_params.title || ''} onChange={e => ap('title', e.target.value)} style={{ ...inp, marginTop: 6 }} />}
        {['notify', 'email', 'sms', 'survey'].includes(x.action) && <textarea rows={5} placeholder="Message" value={x.action_params.body || ''} onChange={e => ap('body', e.target.value)} style={{ ...inp, marginTop: 6 }} />}
        {x.action === 'task' && <div style={{ marginTop: 6 }}>Due in <input type="number" value={x.action_params.days ?? 0} onChange={e => ap('days', Number(e.target.value))} style={{ ...inp, width: 70, display: 'inline-block' }} /> days</div>}
        {x.action === 'stage' && <select value={x.action_params.stage || ''} onChange={e => ap('stage', e.target.value)} style={{ ...inp, marginTop: 6 }}><option value="">Choose…</option>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        {x.action === 'onboarding' && <select value={x.action_params.template_id || ''} onChange={e => ap('template_id', e.target.value)} style={{ ...inp, marginTop: 6 }}>{d.tpls.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        {x.action === 'notify' && <div style={{ marginTop: 6, fontSize: 12.5 }}>Who: {(x.action_params.profile_ids || []).length ? '' : 'the people set in Setup › Notify'}
          <select multiple value={x.action_params.profile_ids || []} onChange={e => ap('profile_ids', [...e.target.selectedOptions].map(o => o.value))} style={{ ...inp, height: 90, marginTop: 4 }}>{d.people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>}
        <div style={{ fontSize: 11.5, color: 'var(--ink-faint)', marginTop: 6 }}>Fill-ins: {'{{name}} {{full_name}} {{service}} {{business}} {{owner}} {{consult_time}} {{booking_link}} {{portal_link}}'}</div>
      </div>
      <div className="field" style={{ marginTop: 12 }}><label>Test it now on an inquiry (optional)</label>
        <select value={testLead} onChange={e => setTestLead(e.target.value)}><option value="">Don't test</option>{d.leads.slice(0, 100).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
      {err && <p style={{ color: 'var(--danger)' }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8 }}><button className="btn btn-primary" onClick={save}>Save{testLead ? ' and test' : ''}</button><button className="btn btn-ghost" onClick={close}>Cancel</button></div>
    </Modal>
  )
}

// ---------------- Setup ----------------
function Setup({ d, ws, reload }) {
  const [s, setS] = useState(() => JSON.parse(JSON.stringify(d.s)))
  const [msg, setMsg] = useState('')
  const [forms, setForms] = useState([])
  useEffect(() => { supabase.from('forms').select('id, title').eq('is_template', false).order('created_at', { ascending: false }).limit(100).then(({ data }) => setForms(data || [])) }, [])
  const b = s.booking || {}
  const setB = (k, v) => setS({ ...s, booking: { ...b, [k]: v } })
  const setF = (i, k, v) => setS({ ...s, fields: s.fields.map((f, j) => j === i ? { ...f, [k]: v } : f) })
  const setR = (i, k, v) => setS({ ...s, qual_rules: s.qual_rules.map((f, j) => j === i ? { ...f, [k]: v } : f) })
  async function save() {
    const { error } = await supabase.from('intake_settings').update({
      business_name: s.business_name, owner_name: s.owner_name, owner_id: s.owner_id || null, services: s.services.filter(Boolean), fields: s.fields,
      qual_rules: s.qual_rules, booking: s.booking, notify_ids: s.notify_ids, form_id: s.form_id || null, thank_you: s.thank_you, updated_at: new Date().toISOString(),
    }).eq('client_id', ws)
    setMsg(error ? error.message : 'Saved ✓'); if (!error) reload()
  }
  async function rotate(which) { if (!confirm('Make a new link? The old link stops working.')) return; await supabase.rpc('intake_rotate_tokens', { p_client: ws, p_which: which }); reload() }
  const intakeUrl = `${APP}/intake-form/${d.s.intake_token}`
  const bookUrl = `${APP}/book/${d.s.booking_token}`
  const embed = `<iframe src="${intakeUrl}" style="width:100%;min-height:900px;border:0"></iframe>`
  const fieldKeys = s.fields.map(f => f.key)
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr)', gap: 16 }}>
      <div>
        <Section title="Business">
          <div className="field"><label>Business name (shown on the form, booking page and client pages)</label><input value={s.business_name || ''} onChange={e => setS({ ...s, business_name: e.target.value })} /></div>
          <div className="field"><label>Owner's first name (used in messages)</label><input value={s.owner_name || ''} onChange={e => setS({ ...s, owner_name: e.target.value })} /></div>
          <div className="field"><label>Consultations go on whose calendar</label><select value={s.owner_id || ''} onChange={e => setS({ ...s, owner_id: e.target.value })}><option value="">Nobody</option>{d.people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
          <div className="field"><label>Notify these people about new inquiries and client messages</label>
            <select multiple value={s.notify_ids || []} onChange={e => setS({ ...s, notify_ids: [...e.target.selectedOptions].map(o => o.value) })} style={{ height: 100 }}>{d.people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
          <div className="field"><label>Services offered (one per line)</label><textarea rows={4} value={s.services.join('\n')} onChange={e => setS({ ...s, services: e.target.value.split('\n') })} /></div>
          <div className="field"><label>Thank-you message after the form</label><input value={s.thank_you || ''} onChange={e => setS({ ...s, thank_you: e.target.value })} /></div>
        </Section>
        <Section title="Qualification rules" info="Checked top to bottom on every form submission. Any “Not a fit” match wins; otherwise any “Qualified” match marks it qualified; if nothing matches it's marked Review for you to decide.">
          {s.qual_rules.map((r, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 130px 1fr 120px auto', gap: 6, marginBottom: 6 }}>
              <select value={r.field} onChange={e => setR(i, 'field', e.target.value)} style={inp}>{fieldKeys.map(k => <option key={k} value={k}>{s.fields.find(f => f.key === k)?.label}</option>)}</select>
              <select value={r.op} onChange={e => setR(i, 'op', e.target.value)} style={inp}><option value="is">is</option><option value="is_not">is not</option><option value="contains">contains</option><option value="is_blank">is blank</option><option value="not_offered">isn't a service we offer</option></select>
              <input value={r.value || ''} disabled={['is_blank', 'not_offered'].includes(r.op)} onChange={e => setR(i, 'value', e.target.value)} style={inp} />
              <select value={r.result} onChange={e => setR(i, 'result', e.target.value)} style={inp}><option value="qualified">Qualified</option><option value="not_fit">Not a fit</option></select>
              <button className="btn btn-ghost" onClick={() => setS({ ...s, qual_rules: s.qual_rules.filter((_, j) => j !== i) })}>✕</button>
            </div>
          ))}
          <button className="btn btn-ghost" onClick={() => setS({ ...s, qual_rules: [...s.qual_rules, { field: 'service', op: 'is', value: '', result: 'qualified' }] })}>+ Rule</button>
        </Section>
        <Section title="Intake form questions" info="Name and email/phone are always collected. “Show only if” makes a question appear only after a certain answer.">
          {s.fields.map((f, i) => (
            <div key={i} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 10, marginBottom: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px auto auto', gap: 6, alignItems: 'center' }}>
                <input value={f.label} onChange={e => setF(i, 'label', e.target.value)} style={inp} />
                <select value={f.type} disabled={['name', 'email', 'phone', 'service'].includes(f.key)} onChange={e => setF(i, 'type', e.target.value)} style={inp}>
                  <option value="text">Short text</option><option value="textarea">Paragraph</option><option value="select">Choice</option><option value="email">Email</option><option value="phone">Phone</option><option value="service">Service list</option></select>
                <label style={{ fontSize: 12 }}><input type="checkbox" checked={!!f.required} onChange={e => setF(i, 'required', e.target.checked)} /> required</label>
                <button className="btn btn-ghost" disabled={['name', 'email'].includes(f.key)} onClick={() => setS({ ...s, fields: s.fields.filter((_, j) => j !== i) })}>✕</button>
              </div>
              {f.type === 'select' && <input placeholder="Choices, separated by commas" value={(f.options || []).join(', ')} onChange={e => setF(i, 'options', e.target.value.split(',').map(x => x.trim()).filter(Boolean))} style={{ ...inp, marginTop: 6 }} />}
              {!['name', 'email'].includes(f.key) && <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center', fontSize: 12.5 }}>Show only if
                <select value={f.show_if?.key || ''} onChange={e => setF(i, 'show_if', e.target.value ? { key: e.target.value, is: '' } : null)} style={{ ...inp, width: 'auto' }}><option value="">(always show)</option>{s.fields.filter(o => o.key !== f.key && o.type === 'select').map(o => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
                {f.show_if?.key && <><select value={f.show_if.not != null ? 'not' : 'is'} onChange={e => setF(i, 'show_if', { key: f.show_if.key, [e.target.value]: f.show_if.is ?? f.show_if.not ?? '' })} style={{ ...inp, width: 'auto' }}><option value="is">is</option><option value="not">is not</option></select>
                  <select value={f.show_if.is ?? f.show_if.not ?? ''} onChange={e => setF(i, 'show_if', { key: f.show_if.key, [f.show_if.not != null ? 'not' : 'is']: e.target.value })} style={{ ...inp, width: 'auto' }}>
                    <option value="">Choose…</option>{(s.fields.find(o => o.key === f.show_if.key)?.options || []).map(o => <option key={o}>{o}</option>)}</select></>}
              </div>}
            </div>
          ))}
          <button className="btn btn-ghost" onClick={() => setS({ ...s, fields: [...s.fields, { key: 'q' + Math.random().toString(36).slice(2, 7), label: 'New question', type: 'text', required: false }] })}>+ Question</button>
          <div className="field" style={{ marginTop: 12 }}><label>Also turn answers to this Polls & Surveys form into inquiries (optional)</label>
            <select value={s.form_id || ''} onChange={e => setS({ ...s, form_id: e.target.value })}><option value="">None</option>{forms.map(f => <option key={f.id} value={f.id}>{f.title}</option>)}</select></div>
        </Section>
        <Section title="Consultation booking">
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={b.enabled !== false} onChange={e => setB('enabled', e.target.checked)} /> Let prospects book online</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 10 }}>
            <div className="field"><label>Meeting name</label><input value={b.title || ''} onChange={e => setB('title', e.target.value)} /></div>
            <div className="field"><label>Length (min)</label><input type="number" value={b.minutes || 30} onChange={e => setB('minutes', Number(e.target.value))} /></div>
            <div className="field"><label>Buffer between (min)</label><input type="number" value={b.buffer || 0} onChange={e => setB('buffer', Number(e.target.value))} /></div>
            <div className="field"><label>Day starts</label><input type="time" value={b.start || '09:00'} onChange={e => setB('start', e.target.value)} /></div>
            <div className="field"><label>Day ends</label><input type="time" value={b.end || '17:00'} onChange={e => setB('end', e.target.value)} /></div>
            <div className="field"><label>Time zone</label><select value={b.tz || 'America/New_York'} onChange={e => setB('tz', e.target.value)}>{['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'].map(z => <option key={z}>{z}</option>)}</select></div>
            <div className="field"><label>Minimum notice (hours)</label><input type="number" value={b.min_hours ?? 12} onChange={e => setB('min_hours', Number(e.target.value))} /></div>
            <div className="field"><label>Book up to (days ahead)</label><input type="number" value={b.max_days ?? 30} onChange={e => setB('max_days', Number(e.target.value))} /></div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n, i) => {
            const on = (b.days || []).includes(i + 1)
            return <button key={n} type="button" className="btn" onClick={() => setB('days', on ? b.days.filter(x => x !== i + 1) : [...(b.days || []), i + 1].sort())} style={{ background: on ? 'var(--accent)' : 'var(--bg-soft)', color: on ? '#fff' : 'var(--ink)' }}>{n}</button>
          })}</div>
        </Section>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', position: 'sticky', bottom: 0, background: 'var(--canvas)', padding: '10px 0' }}>
          <button className="btn btn-primary" onClick={save}>Save setup</button><span style={{ fontWeight: 600 }}>{msg}</span>
        </div>
      </div>
      <div>
        <Section title="Links to share">
          <LinkRow label="Intake form" url={intakeUrl} onRotate={() => rotate('intake')} />
          <LinkRow label="Booking page" url={bookUrl} onRotate={() => rotate('booking')} />
          <div className="field"><label>Embed the intake form on a website</label><textarea readOnly rows={3} value={embed} onFocus={e => e.target.select()} /></div>
          <p className="page-sub" style={{ fontSize: 12 }}>Web chat and the AI agent capturing inquiries straight into this hub: <Awaiting>AI agent connection on the client's website</Awaiting></p>
        </Section>
        <Section title="Form preview">
          <IntakeFormPreview fields={s.fields} services={s.services.filter(Boolean)} />
        </Section>
      </div>
    </div>
  )
}
const Section = ({ title, info, children }) => <div className="card" style={{ marginBottom: 14 }}><div style={{ fontWeight: 700, marginBottom: 10 }}>{title}{info && <Info text={info} />}</div>{children}</div>
function LinkRow({ label, url, onRotate }) {
  return <div style={{ marginBottom: 12 }}><div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)' }}>{label}</div>
    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}><input readOnly value={url} style={{ ...inp, fontSize: 12 }} onFocus={e => e.target.select()} />
      <button className="btn btn-ghost" onClick={() => navigator.clipboard.writeText(url)}>Copy</button>
      <button className="btn btn-ghost" title="Make a new link (old one stops working)" onClick={onRotate}>↻</button></div></div>
}

// ---------------- Lead panel ----------------
function LeadPanel({ lead, d, canManage, close, reload, me }) {
  const [acts, setActs] = useState([])
  const [note, setNote] = useState('')
  const [kind, setKind] = useState('note')
  const [task, setTask] = useState('')
  const [taskDue, setTaskDue] = useState('')
  const [slot, setSlot] = useState('')
  const [form, setForm] = useState({ est_value: lead.est_value || '', follow_up_at: lead.follow_up_at ? lead.follow_up_at.slice(0, 16) : '', qual_notes: lead.qual_notes || '' })
  const [err, setErr] = useState('')
  const tz = d.s.booking?.tz || 'America/New_York'
  const loadActs = useCallback(() => supabase.from('intake_activity').select('*').eq('lead_id', lead.id).order('created_at', { ascending: false }).limit(200).then(({ data }) => setActs(data || [])), [lead.id])
  useEffect(() => { loadActs() }, [loadActs, lead.stage])
  const tasks = d.tasks.filter(t => t.lead_id === lead.id)
  const appts = d.appts.filter(a => a.lead_id === lead.id)
  const items = d.items.filter(i => i.lead_id === lead.id)
  const outbox = d.outbox.filter(o => o.lead_id === lead.id)
  const after = async (r) => { if (r?.error) { setErr(r.error.message); return false } setErr(''); await reload(); loadActs(); return true }
  const upd = patch => supabase.from('intake_leads').update(patch).eq('id', lead.id).then(after)
  const answers = Object.entries(lead.answers || {})
  const fieldLabel = k => d.s.fields.find(f => f.key === k)?.label || k
  return (
    <div onClick={close} style={{ position: 'fixed', inset: 0, background: 'rgba(8,15,30,.35)', zIndex: 300, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: 'min(620px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--canvas)', padding: 22, boxShadow: '-10px 0 30px rgba(0,0,0,.15)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          <div><h2 style={{ margin: 0 }}>{lead.name}</h2><div className="page-sub" style={{ marginTop: 2 }}>{[lead.company, lead.email, lead.phone].filter(Boolean).join(' · ')}</div></div>
          <button className="btn btn-ghost" onClick={close}>✕</button>
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}><Pill stage={lead.stage} /><Qual q={lead.qual_status} /><span className="badge" style={{ background: 'var(--bg-soft)' }}>{SOURCES[lead.source]}</span>{lead.is_demo && <span className="badge" style={{ background: 'var(--bg-soft)' }}>Demo data</span>}</div>
        {err && <p style={{ color: 'var(--danger)', fontWeight: 600 }}>{err}</p>}

        {canManage && <div className="card" style={{ marginTop: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="field" style={{ margin: 0 }}><label>Stage</label><select value={lead.stage} onChange={e => upd({ stage: e.target.value })}>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div className="field" style={{ margin: 0 }}><label>Qualification</label><select value={lead.qual_status} onChange={e => upd({ qual_status: e.target.value })}><option value="qualified">Qualified</option><option value="review">Review</option><option value="not_fit">Not a fit</option></select></div>
            <div className="field" style={{ margin: 0 }}><label>Estimated value ($)</label><input type="number" value={form.est_value} onChange={e => setForm({ ...form, est_value: e.target.value })} onBlur={() => upd({ est_value: form.est_value === '' ? null : Number(form.est_value) })} /></div>
            <div className="field" style={{ margin: 0 }}><label>Follow up on</label><input type="datetime-local" value={form.follow_up_at} onChange={e => setForm({ ...form, follow_up_at: e.target.value })} onBlur={() => upd({ follow_up_at: form.follow_up_at ? new Date(form.follow_up_at).toISOString() : null })} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            {lead.stage === 'proposal' && <button className="btn btn-primary" onClick={() => upd({ stage: 'accepted' })}>✓ Client accepted</button>}
            {!items.length && ['accepted', 'proposal', 'consult_scheduled', 'awaiting_info', 'new'].includes(lead.stage) && <button className="btn btn-ghost" onClick={() => supabase.rpc('intake_start_onboarding', { p_lead: lead.id }).then(after)}>Start onboarding</button>}
            <button className="btn btn-ghost" onClick={async () => { const r = await supabase.rpc('intake_portal_link', { p_lead: lead.id }); if (r.error) return setErr(r.error.message); const u = `${APP}/client/${r.data}`; navigator.clipboard.writeText(u); window.open(u, '_blank'); reload() }}>Client page ↗</button>
          </div>
          <p className="page-sub" style={{ fontSize: 11.5 }}>Client page = a private link for this client (appointments, outstanding items, messages, their info). A full client login: <Awaiting>client login setup</Awaiting></p>
        </div>}

        <h3 style={hh}>Inquiry</h3>
        <div className="card">
          <Row k="Service" v={lead.service} /><Row k="Received" v={new Date(lead.created_at).toLocaleString()} />
          {lead.details && <Row k="Details" v={lead.details} />}
          {answers.map(([k, v]) => <Row key={k} k={fieldLabel(k)} v={String(v)} />)}
        </div>

        <h3 style={hh}>Consultations</h3>
        <div className="card">
          {appts.map(a => <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--line-soft)', alignItems: 'center' }}>
            <span><b>{when(a.start_at, tz)}</b> · {a.title}</span>
            {canManage ? <select value={a.status} onChange={e => supabase.from('intake_appointments').update({ status: e.target.value }).eq('id', a.id).then(after)} style={{ ...inp, width: 130 }}>
              <option value="booked">Booked</option><option value="completed">Completed</option><option value="no_show">No-show</option><option value="canceled">Canceled</option></select> : <span>{a.status}</span>}
          </div>)}
          {appts.length === 0 && <p className="page-sub" style={{ margin: 0 }}>None yet.</p>}
          {canManage && <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            <input type="datetime-local" value={slot} onChange={e => setSlot(e.target.value)} style={inp} />
            <button className="btn btn-ghost" disabled={!slot} onClick={() => supabase.rpc('intake_book', { p_lead: lead.id, p_start: new Date(slot).toISOString() }).then(r => { setSlot(''); after(r) })}>Book</button>
          </div>}
        </div>

        <h3 style={hh}>Tasks</h3>
        <div className="card">
          {tasks.map(t => <label key={t.id} style={{ display: 'flex', gap: 8, padding: '5px 0', alignItems: 'center', fontSize: 13.5 }}>
            <input type="checkbox" onChange={() => supabase.from('intake_tasks').update({ done_at: new Date().toISOString(), done_by: me }).eq('id', t.id).then(after)} />
            <span style={{ flex: 1 }}>{t.title}</span>
            {t.due_at && <span style={{ fontSize: 12, color: new Date(t.due_at) < Date.now() ? 'var(--danger)' : 'var(--ink-soft)' }}>{when(t.due_at, tz)}</span>}
          </label>)}
          {tasks.length === 0 && <p className="page-sub" style={{ margin: 0 }}>No open tasks.</p>}
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <input placeholder="New task" value={task} onChange={e => setTask(e.target.value)} style={inp} />
            <input type="date" value={taskDue} onChange={e => setTaskDue(e.target.value)} style={{ ...inp, width: 150 }} />
            <button className="btn btn-ghost" disabled={!task.trim() || !canManage} onClick={() => supabase.from('intake_tasks').insert({ lead_id: lead.id, client_id: lead.client_id, title: task, due_at: taskDue ? new Date(taskDue + 'T17:00').toISOString() : null, assignee_id: me }).then(r => { setTask(''); setTaskDue(''); after(r) })}>Add</button>
          </div>
        </div>

        {items.length > 0 && <>
          <h3 style={hh}>Onboarding checklist</h3>
          <div className="card">
            {items.map(i => <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--line-soft)', fontSize: 13.5 }}>
              <input type="checkbox" disabled={!canManage} checked={['done', 'skipped'].includes(i.status)} onChange={e => supabase.from('onboarding_items').update({ status: e.target.checked ? 'done' : 'open', done_at: e.target.checked ? new Date().toISOString() : null, done_by: me }).eq('id', i.id).then(after)} />
              <span style={{ flex: 1 }}>{i.title}{!i.client_visible && <span className="page-sub"> · internal</span>}
                {i.status === 'submitted' && <span className="badge needed" style={{ marginLeft: 6 }}>Client sent it, review</span>}
                {i.client_note && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>“{i.client_note}”</div>}</span>
              <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{i.due_on}</span>
            </div>)}
          </div>
        </>}

        {outbox.length > 0 && <>
          <h3 style={hh}>Messages written by automations</h3>
          <div className="card">{outbox.map(o => <details key={o.id} style={{ padding: '4px 0' }}><summary style={{ cursor: 'pointer', fontSize: 13 }}>{o.channel === 'sms' ? '💬' : '✉️'} {o.subject || 'Text'} · {o.status}</summary><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 12.5 }}>{o.body}</pre></details>)}
            <Awaiting>email / SMS sender connection</Awaiting></div>
        </>}

        <h3 style={hh}>Notes, messages and activity</h3>
        <div className="card">
          <div style={{ display: 'flex', gap: 6 }}>
            <select value={kind} onChange={e => setKind(e.target.value)} style={{ ...inp, width: 150 }}><option value="note">Internal note</option><option value="call">Logged a call</option><option value="email">Logged an email</option><option value="meeting">Meeting notes</option>{lead.portal_token && <option value="reply">Reply to client (shows on their page)</option>}</select>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder={kind === 'reply' ? 'Message to the client' : 'Write a note, approved meeting notes or next steps'} style={inp} />
            <button className="btn btn-primary" disabled={!note.trim()} onClick={() => supabase.rpc('intake_mark_contact', { p_lead: lead.id, p_kind: kind, p_body: note }).then(r => { setNote(''); after(r) })}>Add</button>
          </div>
          <div style={{ marginTop: 12 }}>
            {acts.map(a => <div key={a.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line-soft)', fontSize: 13 }}>
              <div style={{ color: 'var(--ink-soft)', fontSize: 11.5 }}>{ACT[a.kind] || a.kind} · {a.by_name || ''} · {new Date(a.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
              <div style={{ whiteSpace: 'pre-wrap', background: a.kind === 'client_message' ? 'var(--accent-bg)' : 'transparent', borderRadius: 6, padding: a.kind === 'client_message' ? '4px 8px' : 0 }}>{a.body}</div>
            </div>)}
          </div>
        </div>
      </div>
    </div>
  )
}
const hh = { fontSize: 14, margin: '18px 0 8px' }
const ACT = { note: '📝 Note', call: '📞 Call', email: '✉️ Email', meeting: '🤝 Meeting', stage: '➡️ Stage', automation: '⚡ Automation', client_message: '💬 From client', reply: '↩️ Reply to client', booking: '📅 Booking', system: 'ℹ️' }
const Row = ({ k, v }) => <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: 8, padding: '4px 0', fontSize: 13.5 }}><span style={{ color: 'var(--ink-soft)' }}>{k}</span><span style={{ whiteSpace: 'pre-wrap' }}>{v || '—'}</span></div>

function AddLead({ d, ws, close, done }) {
  const [x, setX] = useState({ name: '', email: '', phone: '', company: '', service: '', source: 'phone', details: '', est_value: '' })
  const [err, setErr] = useState('')
  async function save() {
    if (!x.name.trim()) return setErr('Name is required.')
    const { data, error } = await supabase.from('intake_leads').insert({ ...x, client_id: ws, est_value: x.est_value === '' ? null : Number(x.est_value), qual_status: 'review' }).select('id').single()
    if (error) return setErr(error.message)
    done(data.id)
  }
  return (
    <Modal title="Add an inquiry" close={close}>
      {['name', 'email', 'phone', 'company'].map(k => <div className="field" key={k}><label>{k[0].toUpperCase() + k.slice(1)}{k === 'name' && ' *'}</label><input value={x[k]} onChange={e => setX({ ...x, [k]: e.target.value })} /></div>)}
      <div className="field"><label>Service</label><select value={x.service} onChange={e => setX({ ...x, service: e.target.value })}><option value="">—</option>{d.s.services.map(s => <option key={s}>{s}</option>)}</select></div>
      <div className="field"><label>Source</label><select value={x.source} onChange={e => setX({ ...x, source: e.target.value })}>{Object.entries(SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <div className="hint">Choosing Missed call creates a callback task automatically.</div></div>
      <div className="field"><label>Estimated value ($)</label><input type="number" value={x.est_value} onChange={e => setX({ ...x, est_value: e.target.value })} /></div>
      <div className="field"><label>Details</label><textarea rows={3} value={x.details} onChange={e => setX({ ...x, details: e.target.value })} /></div>
      {err && <p style={{ color: 'var(--danger)' }}>{err}</p>}
      <button className="btn btn-primary" onClick={save}>Add inquiry</button>
    </Modal>
  )
}

function Modal({ title, close, children }) {
  return (
    <div onClick={close} style={{ position: 'fixed', inset: 0, background: 'rgba(8,15,30,.4)', zIndex: 400, display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} className="card" style={{ width: 'min(680px, 100%)', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}><h2 style={{ margin: 0, fontSize: 18 }}>{title}</h2><button className="btn btn-ghost" onClick={close}>✕</button></div>
        {children}
      </div>
    </div>
  )
}
