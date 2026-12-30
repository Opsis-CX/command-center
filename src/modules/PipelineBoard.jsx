import { useEffect, useState, useCallback, useMemo, Fragment } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSignedUrls } from '../lib/signedUrls'
import { useAuth } from '../lib/auth'
import { pbox } from '../lib/pageCfg'
import { CallDeal, logDealCall } from '../lib/salesCalls'
import ProposalBuilder from './ProposalBuilder'
import SalesEmailTemplates from './SalesEmailTemplates'
import SalesSprintReport from './SalesSprintReport'
import { useSalesEmailConfig, sendSalesEmail, variantLabel, researchStatus, RESEARCH_FIELDS, pitchBlockReason, STAGE_EMAIL_KIND, useSalesLists, withCurrent } from '../lib/salesEmails'

// People type "acme.com", not "https://acme.com". Store it with a scheme so
// the link in the panel actually opens instead of resolving relative to the
// Command Center. Blank stays null rather than becoming "https://".
function normalizeUrl(v) {
  const t = (v || '').trim()
  if (!t) return null
  return /^https?:\/\//i.test(t) ? t : 'https://' + t
}
// ============================================================
//  SALES PIPELINE DASHBOARD
//  Kanban board for outbound B2B deals. Mirrors HiringDashboard:
//  status->column indirection, realtime refresh, detail slide-over,
//  stage-event logging, and STUBBED email on transitions
//  (see sendSalesEmail — wire the Edge Function to your Gmail).
//
//  Moving deals:
//   - drag a card onto any column (forward OR backward)
//   - or use the "Move to stage…" dropdown in the detail panel
//   - or the quick "next stage" / Signed / Unreachable buttons
//  Stages wired to an auto-email ask for confirmation first, so a
//  casual drag never sends an email unintentionally.
// ============================================================

// ---- Stages -------------------------------------------------
// These mirror the "Lead Pipeline" stages from Pipedrive exactly, in order.
// `key` is stored in deals.status; `title`/`hint` are display only.
// Terminal stages (see CLOSED) render behind a toggle, not as live columns.
//
// Two stage sets share this board (see PipelineBoard's `stages` prop):
//   SALES_STAGES — the standard Sales pipeline (Marketing/Admin).
//   RSN_STAGES   — same cadence with LinkedIn Message 1/2/3 interleaved,
//                  for the RSN-tagged pipeline.
// CADENCE: CALL FIRST, THEN EMAIL. Decided on the 2026-08-31 sales call
// (Becky: "I think a phone call needs to be made before an email sent";
// Corinne: "make the phone call and then send the follow-up email"). The email
// is the recap of a conversation that was attempted, not a cold opener that a
// call later chases. Only the ORDER changed — the keys are untouched, so no
// deal moved and no history was rewritten.
export const SALES_STAGES = [
  { key: 'new_lead',        title: 'New Lead',              hint: 'Imported / not yet researched' },
  { key: 'call_1_made',     title: 'Call 1 Made',           hint: 'First call attempt — always call before emailing' },
  { key: 'email_1_sent',    title: 'Email 1 Sent',          hint: 'Recap / intro email after the first call' },
  { key: 'call_2_made',     title: 'Call 2 Made',           hint: 'Second call attempt' },
  { key: 'email_2_sent',    title: 'Email 2 Sent',          hint: 'Follow-up email after the second call' },
  { key: 'drip_campaign',   title: 'Added to Drip Campaign', hint: 'In nurture sequence' },
  { key: 'contact_made',    title: 'Contact Made',          hint: 'They responded' },
  { key: 'discovery_call',  title: 'Discovery Call Scheduled', hint: 'Call booked' },
  { key: 'proposal_sent',   title: 'Proposal Sent',         hint: 'Proposal out' },
  { key: 'negotiations',    title: 'Negotiations',          hint: 'Working terms' },
  { key: 'contract_sent',   title: 'Contract Sent',         hint: 'Awaiting signature' },
  { key: 'contract_signed', title: 'Contract Signed',       hint: 'Signed — mark Won to close' },
]
// RSN pipeline: identical to Sales, with LinkedIn Message 1/2/3 added back,
// interleaved into the outreach cadence.
export const RSN_STAGES = [
  { key: 'new_lead',        title: 'New Lead',              hint: 'Imported / not yet researched' },
  { key: 'call_1_made',     title: 'Call 1 Made',           hint: 'First call attempt — always call before emailing' },
  { key: 'email_1_sent',    title: 'Email 1 Sent',          hint: 'Recap / intro email after the first call' },
  { key: 'linkedin_1_sent', title: 'LinkedIn Message 1',    hint: 'First LinkedIn touch' },
  { key: 'call_2_made',     title: 'Call 2 Made',           hint: 'Second call attempt' },
  { key: 'email_2_sent',    title: 'Email 2 Sent',          hint: 'Follow-up email after the second call' },
  { key: 'linkedin_2_sent', title: 'LinkedIn Message 2',    hint: 'Second LinkedIn touch' },
  { key: 'linkedin_3_sent', title: 'LinkedIn Message 3',    hint: 'Third LinkedIn touch' },
  { key: 'drip_campaign',   title: 'Added to Drip Campaign', hint: 'In nurture sequence' },
  { key: 'contact_made',    title: 'Contact Made',          hint: 'They responded' },
  { key: 'discovery_call',  title: 'Discovery Call Scheduled', hint: 'Call booked' },
  { key: 'proposal_sent',   title: 'Proposal Sent',         hint: 'Proposal out' },
  { key: 'negotiations',    title: 'Negotiations',          hint: 'Working terms' },
  { key: 'contract_sent',   title: 'Contract Sent',         hint: 'Awaiting signature' },
  { key: 'contract_signed', title: 'Contract Signed',       hint: 'Signed — mark Won to close' },
]
// Terminal statuses — removed from the board, shown behind the toggle
// (like the hiring "screened out"). won/lost are the real exits;
// email_unreachable is a third exit for dead email addresses.
const CLOSED = ['won', 'lost', 'email_unreachable']

// The vertical decides WHICH EMAIL VERSION a deal gets — a law firm and a
// church are sold the same thing and must not read the same letter — so it has
// to be editable here, not only in the database. Same list as deals.industry
// and as the vertical selector on the Stage emails screen.
// VERTICALS and SERVICE_LINES used to be hardcoded here, mirrored in
// SalesEmailTemplates.jsx and locked by a CHECK constraint — three copies of one
// list. They now live in `sales_verticals` / `sales_service_lines` and are read
// through useSalesLists(), so marketing can add one without a deploy.
const FIT_RATINGS = ['Strong', 'Moderate', 'Weak']
// LinkedIn stages were retired from the board (July 2026). Their labels stay
// so historical deals/stage events still display a readable name.
const STAGE_LABEL = {
  new_lead: 'New Lead', email_1_sent: 'Email 1 Sent', email_unreachable: 'Email Unreachable',
  call_1_made: 'Call 1 Made', linkedin_1_sent: 'LinkedIn Message 1 Sent', email_2_sent: 'Email 2 Sent',
  call_2_made: 'Call 2 Made', linkedin_2_sent: 'LinkedIn Message 2 Sent', linkedin_3_sent: 'LinkedIn Message 3 Sent',
  drip_campaign: 'Added to Drip Campaign',
  contact_made: 'Contact Made', discovery_call: 'Discovery Call Scheduled', proposal_sent: 'Proposal Sent',
  negotiations: 'Negotiations', contract_sent: 'Contract Sent', contract_signed: 'Contract Signed',
  won: 'Won', lost: 'Lost',
}
// direct status -> column indirection is derived per-board inside PipelineBoard
// (from its `stages` prop), so Sales and RSN can differ without touching columns.

// Which email fires when you move INTO a stage is no longer decided here.
// The mapping lives in src/lib/salesEmails.js and the on/off switch lives in
// the `sales_email_templates` table, edited from the "Stage emails" button on
// this board. `emailForStage(stageKey)` returns a kind ONLY when that
// template is switched on; otherwise null.
//
// This matters: the board used to warn "this will send the intro email" and
// stamp `deals.last_emailed_at` for five stages, while the edge function
// actually sent only the proposal. Deals looked emailed when the prospect had
// heard nothing. Both the warning and the timestamp now follow what really
// happens.

// ---- Lost reasons -------------------------------------------
// Shown in the "Mark as Lost" dialog. Edit freely — this list is the
// only place to change; everything else follows it. Keep 'Other' last.
const LOST_REASONS = [
  'No response',
  'Not interested',
  'No budget',
  'Bad timing',
  'Chose a competitor',
  'Not a fit',
  'Contact left the company',
  'Company closed / restructured',
  'Other',
]

// ---- small helpers (copied from the hiring board for consistency) ----
function timeAgo(iso) {
  const d = new Date(iso), now = new Date(), s = Math.floor((now - d) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return Math.floor(s / 60) + 'm ago'
  if (s < 86400) return Math.floor(s / 3600) + 'h ago'
  if (s < 604800) return Math.floor(s / 86400) + 'd ago'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
function initials(name) {
  const p = (name || '?').trim().split(/\s+/); return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '?'
}
function avatarColor(name) {
  const colors = ['#0077B6', '#16A34A', '#D97706', '#7C3AED', '#DC2626', '#0891B2', '#DB2777', '#65A30D']
  let h = 0; for (const c of (name || '?')) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return colors[h % colors.length]
}
const money = (n) => (n ? '$' + Number(n).toLocaleString() : '$0')

// ---- deal attachments -------------------------------------------
// Storage bucket that holds deal files (proposals, contracts, docs).
// Create it once in Supabase (public bucket named exactly this). To reuse an
// existing bucket instead, change this one string.
const DEAL_BUCKET = 'deal-attachments'
const MAX_ATTACH_MB = 50
function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
function fileIcon(type) {
  const t = type || ''
  if (t.startsWith('image/')) return '🖼'
  if (t.startsWith('video/')) return '🎬'
  if (t.includes('pdf')) return '📄'
  if (t.includes('word') || t.includes('document')) return '📝'
  if (t.includes('sheet') || t.includes('excel') || t.includes('csv')) return '📊'
  if (t.includes('presentation') || t.includes('powerpoint')) return '📽'
  return '📎'
}

export default function PipelineBoard({ heading = 'Sales pipeline', stages: STAGES = SALES_STAGES, pipelineKey = 'sales' }) {
  const { user, appRole, isAdmin } = useAuth()
  // Which stages actually email, read from the templates table. Off = silent.
  const { emailForStage, templateForDeal, reload: reloadEmailConfig } = useSalesEmailConfig()
  // 12/7 (Brittney): Sales boxes apply to the Sales pipeline only (RSN keeps its own rules). Old permission system = today.
  const SB = (k, legacy = true) => pipelineKey === 'sales' ? pbox(k, legacy) : legacy
  const canEditEmails = SB('sales.manage', isAdmin || ['admin', 'marketing'].includes(String(appRole || '').toLowerCase()))
  const canWork = SB('sales.edit'), canImport = SB('sales.import'), canSprint = SB('sales.sprint_report')
  const [editingEmails, setEditingEmails] = useState(false)
  const [showReport, setShowReport] = useState(false)
  // status -> column indirection, derived from this board's stage set.
  const STATUS_TO_COLUMN = useMemo(() => Object.fromEntries(STAGES.map(s => [s.key, s.key])), [STAGES])
  const [deals, setDeals] = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  // Amber, not red: "the move worked but no email went" is information, not a
  // failure, and dressing it as an error trains people to ignore the red box.
  const [notice, setNotice] = useState('')
  const [showClosed, setShowClosed] = useState(false)
  const [selected, setSelected] = useState(null)
  const [proposalDeal, setProposalDeal] = useState(null)   // deal whose proposal builder is open
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [orgFilter, setOrgFilter] = useState('')
  // The two queues that actually exist for an SDR: "what still needs research"
  // and "what is mine". Without these, 632 cards is one undifferentiated pile
  // and nobody can tell where their own day starts.
  const [workFilter, setWorkFilter] = useState('')
  // drag-and-drop state: which deal is being dragged, which column is hovered
  const [dragId, setDragId] = useState(null)
  const [dragOverCol, setDragOverCol] = useState(null)
  // deal currently in the "mark as lost" dialog (null = closed)
  const [losingDeal, setLosingDeal] = useState(null)
  // whether the "new lead" create dialog is open
  const [creating, setCreating] = useState(false)
  // whether the "import CSV" dialog is open
  const [importing, setImporting] = useState(false)

  // Notifications about a website submission link to /sales?deal=<id>.
  const [params, setParams] = useSearchParams()
  // 'board' = the kanban. 'accounts' = one row per COMPANY. Ownership belongs to
  // the company, not the contact: several people at one org are one buying
  // decision, and two reps calling the same company reads as disorganised. The
  // board is sorted by stage so it can never show you that; this view can.
  const [view, setView] = useState('board')
  const [owners, setOwners] = useState([])

  const load = useCallback(async () => {
    setLoading(true); setErr('')
    const { data, error } = await supabase.from('deals')
      .select('*').eq('pipeline', pipelineKey).order('created_at', { ascending: false })
    if (error) setErr(error.message)
    else setDeals(data || [])
    setLoading(false)
  }, [pipelineKey])
  useEffect(() => { load() }, [load])

  // A website lead that matched an EXISTING deal used to be invisible: the
  // notification dropped you on the board with no idea which of a hundred
  // rows had changed. Open that deal directly, then clear the parameter so a
  // refresh or the back button doesn't keep re-opening it.
  const wantDeal = params.get('deal')
  useEffect(() => {
    if (!wantDeal || !deals.length) return
    const match = deals.find(d => d.id === wantDeal)
    if (match) setSelected(match)
    const next = new URLSearchParams(params)
    next.delete('deal')
    setParams(next, { replace: true })
  }, [wantDeal, deals])   // eslint-disable-line react-hooks/exhaustive-deps

  // Who a company can be assigned to. This is an EXPLICIT roster
  // (profiles.can_own_deals), not a role filter: the people who work leads here
  // span admin, certification and asc, so no role expression describes them.
  // To change who appears, flip can_own_deals on the profile - no deploy needed.
  //
  // Falls back to the old role filter only if the column is missing or the
  // roster is empty, so the dropdown can never come up blank.
  useEffect(() => {
    let alive = true
    const byName = (a, b) => (a.full_name || '').localeCompare(b.full_name || '')
    supabase.from('profiles').select('id, full_name, role, can_own_deals').is('client_id', null).eq('is_active', true)
      .then(({ data, error }) => {
        if (!alive) return
        if (error || !data) {
          supabase.from('profiles').select('id, full_name, role').is('client_id', null).eq('is_active', true)
            .then(({ data: d2 }) => {
              if (!alive || !d2) return
              setOwners(d2.filter(p => /admin|marketing|sales|owner/i.test(p.role || '')).sort(byName))
            })
          return
        }
        const roster = data.filter(p => p.can_own_deals)
        setOwners((roster.length ? roster
          : data.filter(p => /admin|marketing|sales|owner/i.test(p.role || ''))).sort(byName))
      })
    return () => { alive = false }
  }, [])

  // The signed-in user AS AN ASSIGNABLE OWNER. Null if they are not on the
  // can_own_deals roster, which is what hides the Claim button from people who
  // are not meant to be working leads.
  const me = useMemo(() => owners.find(o => o.id === user?.id) || null, [owners, user])

  // Assign EVERY contact at one company to the same person, in one write.
  // This is the whole point of the view - doing it card by card is how a
  // company ends up split across two reps without anyone noticing.
  async function assignCompany(org, owner) {
    const ids = deals.filter(d => (d.organization || '') === org && !CLOSED.includes(d.status)).map(d => d.id)
    if (!ids.length) return
    const patch = { owner_name: owner ? owner.full_name : null, owner_id: owner ? owner.id : null, updated_at: new Date().toISOString() }
    setBusy(true)
    const { error } = await supabase.from('deals').update(patch).in('id', ids)
    setBusy(false)
    if (error) { setErr(error.message); return }
    setDeals(prev => prev.map(d => ids.includes(d.id) ? { ...d, ...patch } : d))
  }

  // realtime: refresh when deals change (separate channel per board)
  useEffect(() => {
    const ch = supabase.channel('pipeline-' + pipelineKey)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deals' }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [load, pipelineKey])

  // move a deal to a new stage, log the event, fire the stubbed email.
  // If the target stage has an auto-email wired, confirm first — this covers
  // drags, the dropdown, and the quick buttons alike.
  async function transition(deal, toStatus, { note, skipConfirm, extraPatch } = {}) {
    if (toStatus === deal.status) return
    setNotice('')
    // null unless that stage's template is switched ON — so we only warn about
    // an email that is genuinely about to go out.
    // Resolve the VARIANT for this specific deal, not just the stage. A law firm
    // and a church are sold the same thing and must not read the same letter.
    const tpl = templateForDeal(toStatus, deal)
    const emailKind = tpl ? emailForStage(toStatus, deal) : null
    const willEmail = !!emailKind && !!deal.contact_email

    // Research gate — a WARNING, not a wall (Becky's call). Leaving New Lead
    // with blanks means calling a company you know nothing about and sending an
    // email with an empty {{observation}}. Naming the gaps here is what makes
    // them get filled; blocking the move would just strand the companies where
    // a field genuinely doesn't exist.
    if (!skipConfirm && deal.status === 'new_lead' && toStatus !== 'new_lead' && !CLOSED.includes(toStatus)) {
      const { done, total, missing } = researchStatus(deal)
      if (missing.length) {
        const ok = window.confirm(
          `${deal.organization} is only ${done}/${total} researched.\n\n` +
          `Still missing:\n  • ${missing.join('\n  • ')}\n\n` +
          `You can carry on, but the call is a guess and the email will have gaps.\n\nMove it anyway?`
        )
        if (!ok) return
      }
    }

    if (emailKind && !skipConfirm) {
      const ok = window.confirm(
        `Moving ${deal.organization} to "${STAGE_LABEL[toStatus]}" will email` +
        (deal.contact_email ? ` ${deal.contact_email}` : ' the contact — but this deal has no email address, so nothing will send') +
        `\n\nVersion: ${variantLabel(tpl)}` +
        (deal.industry ? `  (vertical: ${deal.industry})` : '') +
        `\nSubject: ${tpl.subject}` +
        `\n\nContinue?`
      )
      if (!ok) return
    }
    // Booking a discovery call is the thing Becky pays $15 for, so the person
    // who booked it has to be recorded AT THE MOMENT it is booked — not
    // reconstructed later from a calendar. Set once: a deal that comes back
    // round to Discovery Call a second time keeps its original booker.
    const bookingPatch = (toStatus === 'discovery_call' && !deal.booked_by_id)
      ? { booked_by_id: user?.id || null, booked_by_name: user?.user_metadata?.full_name || user?.email || null,
          meeting_outcome: deal.meeting_outcome || 'scheduled' }
      : {}

    setBusy(true)
    const from = deal.status
    const patch = { status: toStatus, reviewer_id: user?.id, ...bookingPatch, ...(extraPatch || {}) }
    // reopening a lost deal clears its stale reason
    if (from === 'lost' && toStatus !== 'lost') patch.lost_reason = null
    // NOTE: last_emailed_at is deliberately NOT set here. It is written below,
    // only after the send actually succeeds.

    const { error } = await supabase.from('deals').update(patch).eq('id', deal.id)
    if (error) { setErr(error.message); setBusy(false); return }

    await supabase.from('deal_stage_events').insert({
      deal_id: deal.id, from_status: from, to_status: toStatus, actor_id: user?.id, note: note || null,
    })

    // Silence was the bug Becky hit on 8/31: she dragged a card into Email 1
    // Sent, nothing sent, and nothing said so. A stage that is SUPPOSED to email
    // and didn't now explains itself.
    if (!willEmail && STAGE_EMAIL_KIND[toStatus]) {
      const blocked = pitchBlockReason(STAGE_EMAIL_KIND[toStatus], deal)
      const why = blocked ? blocked
        : !deal.contact_email ? 'this deal has no email address on it'
        : 'no version of that email is switched on for this deal (Stage emails → turn one on)'
      setNotice(`${deal.organization} moved to ${STAGE_LABEL[toStatus]}. No email was sent — ${why}.`)
    }

    if (willEmail) {
      // Pass the resolved template id so the email that leaves is the one the
      // rep just confirmed, not whatever the server would pick on its own.
      const res = await sendSalesEmail(emailKind, deal.contact_email, {
        name: deal.contact_person, org: deal.organization, dealId: deal.id, title: deal.title, strategy: deal.strategy,
      }, undefined, tpl?.id)
      if (res.sent) {
        // Only a real send earns the timestamp.
        const stamp = new Date().toISOString()
        patch.last_emailed_at = stamp
        await supabase.from('deals').update({ last_emailed_at: stamp }).eq('id', deal.id)
      } else {
        // The deal still moved — say plainly that the email did not go, so
        // nobody assumes the prospect was contacted.
        setErr(`${deal.organization} moved to ${STAGE_LABEL[toStatus]}, but the email did not send: ` +
          (res.error || res.reason || 'unknown reason') + '. The deal is not marked as emailed.')
      }
    }

    setDeals(prev => prev.map(d => d.id === deal.id ? { ...d, ...patch } : d))
    setSelected(prev => prev && prev.id === deal.id ? { ...prev, ...patch } : prev)
    setBusy(false)
  }
  const markWon = (deal) => {
    const wonEmails = !!emailForStage('won') && !!deal.contact_email
    if (!window.confirm(`Mark ${deal.organization} as WON? This removes it from the pipeline` +
      (wonEmails ? ` and emails the welcome message to ${deal.contact_email}.` : '. No email is sent.'))) return
    transition(deal, 'won', { note: 'marked won', skipConfirm: true })
  }
  // Lost goes through a dialog so a reason is always captured.
  const markLost = (deal) => setLosingDeal(deal)
  const confirmLost = (deal, reason, detail) => {
    setLosingDeal(null)
    const note = 'marked lost: ' + reason + (detail ? ' — ' + detail : '')
    transition(deal, 'lost', { note, skipConfirm: true, extraPatch: { lost_reason: reason } })
    // if the panel is open on this deal, close it — the deal left the board
    setSelected(prev => prev && prev.id === deal.id ? null : prev)
  }

  // Edit a deal's fields (contact info, value, notes, etc.) in place.
  // Throws on error so the panel can keep the form open; also surfaces the
  // message on the board banner.
  async function updateDeal(deal, patch) {
    const { data, error } = await supabase.from('deals').update(patch).eq('id', deal.id).select().single()
    if (error) { setErr(error.message); throw error }
    setDeals(prev => prev.map(d => d.id === deal.id ? { ...d, ...data } : d))
    setSelected(prev => prev && prev.id === deal.id ? { ...prev, ...data } : prev)
    return data
  }

  // ---- drag-and-drop handlers ----
  function onDragStart(e, deal) {
    setDragId(deal.id)
    e.dataTransfer.effectAllowed = 'move'
    // some browsers need data set for the drag to start
    e.dataTransfer.setData('text/plain', deal.id)
  }
  function onDragEnd() { setDragId(null); setDragOverCol(null) }
  function onColDragOver(e, colKey) {
    e.preventDefault()                       // required to allow dropping
    e.dataTransfer.dropEffect = 'move'
    if (dragOverCol !== colKey) setDragOverCol(colKey)
  }
  function onColDrop(e, colKey) {
    if (!canWork) return
    e.preventDefault()
    const id = dragId || e.dataTransfer.getData('text/plain')
    setDragId(null); setDragOverCol(null)
    const deal = deals.find(d => d.id === id)
    if (!deal || deal.status === colKey) return
    transition(deal, colKey, { note: `dragged to ${STAGE_LABEL[colKey]}` })
  }

  // filtering
  const orgs = useMemo(
    () => Array.from(new Set(deals.map(d => d.organization).filter(Boolean))).sort(),
    [deals]
  )
  const matches = (d) => {
    if (orgFilter && d.organization !== orgFilter) return false
    if (workFilter === 'mine' && d.owner_id !== user?.id) return false
    if (workFilter === 'unassigned' && d.owner_id) return false
    if (workFilter === 'needs' && researchStatus(d).complete) return false
    if (workFilter === 'ready' && !researchStatus(d).complete) return false
    if (workFilter === 'pitchable' && (d.service_fit === 'Low fit' || d.fit_rating === 'Weak')) return false
    if (!query) return true
    const q = query.toLowerCase()
    return (d.organization || '').toLowerCase().includes(q)
      || (d.contact_person || '').toLowerCase().includes(q)
      || (d.title || '').toLowerCase().includes(q)
  }

  // group into columns
  const byColumn = {}
  STAGES.forEach(c => { byColumn[c.key] = [] })
  const closed = []
  deals.filter(matches).forEach(d => {
    if (CLOSED.includes(d.status)) { if (showClosed) closed.push(d); return }
    const col = STATUS_TO_COLUMN[d.status]
    if (col && byColumn[col]) byColumn[col].push(d)
  })
  const activeCount = deals.filter(d => !CLOSED.includes(d.status)).length
  const wonCount = deals.filter(d => d.status === 'won').length
  const lostCount = deals.filter(d => d.status === 'lost' || d.status === 'email_unreachable').length

  if (loading) return <p className="page-sub" style={{ padding: 20 }}>Loading pipeline…</p>

  return (
    <div style={{ padding: '20px 20px 40px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>{heading}</h1>
          <p className="page-sub" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
            {activeCount} active · {wonCount} won · {lostCount} lost
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}>
            {[['board', 'Board'], ['accounts', 'Accounts']].map(([k, label]) => (
              <button key={k} onClick={() => setView(k)}
                style={{ border: 0, background: view === k ? 'var(--accent)' : 'var(--surface)', color: view === k ? '#fff' : 'var(--ink)', fontSize: 13, fontWeight: 700, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>
                {label}
              </button>
            ))}
          </div>
          {canWork ? <button onClick={() => setCreating(true)}
            style={{ border: 0, borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>
            ＋ New lead
          </button> : <span className="page-sub" style={{ fontSize: 12.5 }}>View only</span>}
          {canImport && canWork && <button onClick={() => setImporting(true)}
            style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 13.5, fontWeight: 700, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>
            ⭱ Import CSV
          </button>}
          {canSprint && <button onClick={() => setShowReport(true)}
            title="Activity and incentive payouts per person"
            style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 13.5, fontWeight: 700, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>
            ⌁ Sprint report
          </button>}
          {canEditEmails && (
            <button onClick={() => setEditingEmails(true)}
              title="Edit the emails this board sends, and turn each one on or off"
              style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 13.5, fontWeight: 700, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>
              ✉ Stage emails
            </button>
          )}
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search org, contact, role…"
            style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '7px 11px', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', minWidth: 200, fontFamily: 'inherit' }} />
          <select value={workFilter} onChange={e => setWorkFilter(e.target.value)}
            title="Narrow the board to the queue you are actually working"
            style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '7px 11px', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit' }}>
            <option value="">All leads</option>
            <option value="mine">Mine only</option>
            <option value="unassigned">Unassigned</option>
            <option value="needs">Needs research</option>
            <option value="ready">Research complete</option>
            <option value="pitchable">Pitchable (hide Low fit)</option>
          </select>
          <select value={orgFilter} onChange={e => setOrgFilter(e.target.value)}
            style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '7px 11px', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit' }}>
            <option value="">All organizations</option>
            {orgs.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, cursor: 'pointer', color: 'var(--ink-soft)' }}>
            <input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} />
            Show won/lost ({wonCount + lostCount})
          </label>
        </div>
      </div>

      {err && <div style={{ background: 'light-dark(#FEF2F2, #391313)', border: '1px solid light-dark(#FECACA, #642b2b)', color: 'light-dark(#B91C1C, #e86464)', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 14 }}>{err}</div>}
      {notice && (
        <div style={{ background: 'light-dark(#FFF7E6, #392d13)', border: '1px solid light-dark(#FBD38D, #644f2b)', color: 'light-dark(#8A5200, #c9831d)', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 14, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <span style={{ flex: 1 }}>{notice}</span>
          <button onClick={() => setNotice('')} style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', fontWeight: 700, fontFamily: 'inherit' }}>Dismiss</button>
        </div>
      )}

      {view === 'accounts' && (
        <AccountsView deals={deals.filter(matches)} owners={owners} busy={busy} me={me}
          onAssign={assignCompany} onOpenDeal={setSelected} />
      )}

      {/* Kanban board */}
      {view === 'board' && (
      <div style={{ display: 'flex', gap: 14, overflowX: 'auto', paddingBottom: 12, alignItems: 'flex-start' }}>
        {STAGES.map(col => (
          <div key={col.key}
            onDragOver={e => onColDragOver(e, col.key)}
            onDragLeave={() => setDragOverCol(prev => prev === col.key ? null : prev)}
            onDrop={e => onColDrop(e, col.key)}
            style={{
              flex: 'none', width: 264, background: 'var(--canvas)',
              border: dragOverCol === col.key ? '2px dashed var(--accent)' : '1px solid var(--line)',
              borderRadius: 12, display: 'flex', flexDirection: 'column',
              maxHeight: 'calc(100dvh - 240px)',
              transition: 'border-color .1s ease',
            }}>
            <div style={{ padding: '12px 14px 8px', borderBottom: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <b style={{ fontSize: 13.5 }}>{col.title}</b>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-soft)', background: 'var(--surface)', borderRadius: 10, padding: '1px 8px', border: '1px solid var(--line)' }}>{byColumn[col.key].length}</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginTop: 2 }}>{col.hint}</div>
            </div>
            <div style={{ padding: 10, overflowY: 'auto', display: 'grid', gap: 8, flex: 1, minHeight: 60 }}>
              {byColumn[col.key].length === 0 && <div style={{ fontSize: 12, color: 'var(--ink-soft)', textAlign: 'center', padding: '16px 0' }}>—</div>}
              {byColumn[col.key].map(deal => (
                <DealCard key={deal.id} deal={deal}
                  dragging={dragId === deal.id}
                  onDragStart={e => onDragStart(e, deal)}
                  onDragEnd={onDragEnd}
                  onClick={() => setSelected(deal)} />
              ))}
            </div>
          </div>
        ))}
      </div>
      )}

      {/* Won / Lost list */}
      {showClosed && closed.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>Closed</h2>
          <div style={{ display: 'grid', gap: 6 }}>
            {closed.map(deal => (
              <button key={deal.id} onClick={() => setSelected(deal)}
                style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 8, padding: '9px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>
                <span style={{ width: 28, height: 28, borderRadius: '50%', background: avatarColor(deal.organization), color: '#fff', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, flex: 'none' }}>{initials(deal.organization)}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{deal.organization}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{deal.contact_person} · {STAGE_LABEL[deal.status]}{deal.lost_reason ? ` · ${deal.lost_reason}` : ''}</div>
                </span>
                <span style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{timeAgo(deal.created_at)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {editingEmails && (
        <SalesEmailTemplates
          onClose={() => setEditingEmails(false)}
          onSaved={reloadEmailConfig} />
      )}

      {selected && <DealPanel deal={selected} user={user} stages={STAGES} onClose={() => setSelected(null)}
        onTransition={transition} onWon={markWon} onLost={markLost} onUpdate={updateDeal} busy={busy}
        emailForStage={emailForStage}
        templateForDeal={templateForDeal}
        onOpenProposal={(d) => setProposalDeal(d)} />}

      {proposalDeal && <ProposalBuilder deal={proposalDeal} userName={user?.email}
        onClose={() => setProposalDeal(null)}
        onStatusChange={(status) => {
          // Marking a proposal Sent / Accepted advances the deal's stage.
          if (status === 'sent') transition(proposalDeal, 'proposal_sent', { note: 'proposal marked sent' })
          else if (status === 'accepted') transition(proposalDeal, 'won', { note: 'proposal accepted' })
        }} />}

      {losingDeal && <LostDialog deal={losingDeal}
        onCancel={() => setLosingDeal(null)}
        onConfirm={(reason, detail) => confirmLost(losingDeal, reason, detail)} />}

      {creating && <NewLeadModal
        pipelineKey={pipelineKey}
        onCancel={() => setCreating(false)}
        onCreated={(deal) => {
          setCreating(false)
          setDeals(prev => [deal, ...prev])   // optimistic; realtime will reconcile
          setSelected(deal)                    // open the new lead's panel
        }}
        onError={setErr} />}

      {showReport && <SalesSprintReport pipelineKey={pipelineKey} onClose={() => setShowReport(false)} />}

      {importing && <ImportModal
        stages={STAGES}
        pipelineKey={pipelineKey}
        onCancel={() => setImporting(false)}
        onDone={() => { setImporting(false); load() }}
        onError={setErr} />}
    </div>
  )
}

// The research meter. Eight fields decide whether this lead can be called and
// emailed like a real prospect rather than a row in a spreadsheet; the chip says
// how many are in, and hovering names the ones that aren't. Green only at 8/8.
function ResearchChip({ deal, compact }) {
  const { done, total, missing, complete } = researchStatus(deal)
  const tone = complete
    ? { bg: 'light-dark(#e8f5e9, #1b2327)', fg: 'light-dark(#1b5e20, #33b23d)' }
    : done >= total - 2 ? { bg: 'light-dark(#fff4e5, #392913)', fg: 'light-dark(#8a5200, #c9831d)' } : { bg: 'light-dark(#fdecea, #391713)', fg: 'light-dark(#b71c1c, #e76464)' }
  return (
    <span
      title={complete ? 'Research complete' : 'Still needed: ' + missing.join(', ')}
      style={{
        background: tone.bg, color: tone.fg, borderRadius: 999, fontWeight: 700,
        fontSize: compact ? 10.5 : 11.5, padding: compact ? '1px 7px' : '2px 9px', whiteSpace: 'nowrap',
      }}>
      {complete ? '✓ researched' : `${done}/${total} researched`}
    </span>
  )
}

function DealCard({ deal, onClick, dragging, onDragStart, onDragEnd }) {
  return (
    <div draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onClick}
      style={{
        border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 10, padding: 10,
        cursor: 'grab', opacity: dragging ? 0.4 : 1, transition: 'opacity .1s ease',
      }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        <span style={{ width: 30, height: 30, borderRadius: '50%', background: avatarColor(deal.organization), color: '#fff', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700, flex: 'none' }}>{initials(deal.organization)}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{deal.organization}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{deal.contact_person || '—'}{deal.title && deal.title !== deal.organization ? ` · ${deal.title}` : ''}</div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 11, color: 'var(--ink-soft)', flexWrap: 'wrap' }}>
        <ResearchChip deal={deal} compact />
        {Number(deal.value) > 0 && <span>{money(deal.value)}</span>}
        {deal.owner_name && <span title={'Owner: ' + deal.owner_name}>{deal.owner_name.split(' ')[0]}</span>}
        {deal.attachments && deal.attachments.length > 0 && (
          <span title={`${deal.attachments.length} attachment${deal.attachments.length === 1 ? '' : 's'}`}>📎 {deal.attachments.length}</span>
        )}
        <span style={{ marginLeft: 'auto' }}>{timeAgo(deal.created_at)}</span>
      </div>
    </div>
  )
}

// ---- Booked meeting & incentive ------------------------------------------
const MEETING_OUTCOMES = [
  { key: 'scheduled',   label: 'Scheduled — not happened yet', pays: false },
  { key: 'showed',      label: 'They showed up',               pays: true },
  { key: 'no_show',     label: 'No-show',                      pays: false },
  { key: 'rescheduled', label: 'Rescheduled',                  pays: false },
  { key: 'cancelled',   label: 'Cancelled',                    pays: false },
]
export const MEETING_INCENTIVE = 15

function MeetingBlock({ deal, onUpdate, busy }) {
  const [saving, setSaving] = useState(false)
  const outcome = deal.meeting_outcome || ''
  const pays = MEETING_OUTCOMES.find(o => o.key === outcome)?.pays

  // Nothing to show until a meeting exists — an empty block on 600 cards is
  // noise. It appears the moment somebody books one.
  if (!deal.booked_by_id && !deal.meeting_at && !outcome) return null

  // onUpdate takes the DEAL, not its id, and throws on failure — the banner is
  // already raised by then, so swallowing it here just stops the panel breaking.
  const save = async (patch) => {
    setSaving(true)
    try { await onUpdate(deal, patch) } catch (_e) { /* surfaced by the board */ }
    setSaving(false)
  }
  const lbl = { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', margin: '0 0 4px', display: 'block' }
  const fld = { width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontSize: 13, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }

  return (
    <div style={{ marginTop: 4, marginBottom: 20, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
      <h3 style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-soft)', margin: '0 0 10px' }}>Discovery meeting</h3>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div>
          <label style={lbl}>Booked by</label>
          <div style={{ fontSize: 13.5, padding: '8px 0' }}>{deal.booked_by_name || '—'}</div>
        </div>
        <div>
          <label style={lbl}>When</label>
          <input type="datetime-local" disabled={busy || saving} style={fld}
            value={deal.meeting_at ? new Date(deal.meeting_at).toISOString().slice(0, 16) : ''}
            onChange={e => save({ meeting_at: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        </div>
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={lbl}>Outcome</label>
          <select value={outcome} disabled={busy || saving} style={fld}
            onChange={e => save({ meeting_outcome: e.target.value || null })}>
            <option value="">Not set</option>
            {MEETING_OUTCOMES.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </div>
      </div>
      <div style={{ marginTop: 10, fontSize: 12.5, borderRadius: 8, padding: '8px 11px',
        background: pays ? 'light-dark(#e8f5e9, #1b2327)' : 'var(--canvas)', color: pays ? 'light-dark(#1b5e20, #33b23d)' : 'var(--ink-soft)', border: '1px solid ' + (pays ? '#c8e6c9' : 'var(--line)') }}>
        {pays
          ? <>Earns <b>${MEETING_INCENTIVE}</b> for {deal.booked_by_name || 'whoever booked it'}
              {deal.meeting_incentive_paid_at ? ' — already paid.' : ' — not yet paid.'}</>
          : outcome === 'scheduled' ? 'Pays nothing until the prospect actually shows up.'
          : outcome ? 'No incentive — the meeting did not happen.'
          : 'Set an outcome once the meeting date passes.'}
      </div>
    </div>
  )
}

const PROP_STATUS = {
  draft:    { label: 'Draft',    bg: 'var(--line-soft)', fg: 'var(--ink-soft)' },
  sent:     { label: 'Sent',     bg: 'light-dark(#e3f2fd, #132939)', fg: 'light-dark(#0d47a1, #5a91e7)' },
  accepted: { label: 'Accepted', bg: 'light-dark(#e8f5e9, #1b2327)', fg: 'light-dark(#1b5e20, #33b23d)' },
  declined: { label: 'Declined', bg: 'light-dark(#fdecea, #391713)', fg: 'light-dark(#b71c1c, #e76464)' },
}

function DealPanel({ deal, user, stages: STAGES, onClose, onTransition, onWon, onLost, onUpdate, busy, onOpenProposal, emailForStage = () => null, templateForDeal = () => null }) {
  // Verticals and service lines come from the database now. withCurrent keeps a
  // value the deal already carries visible even if that option was later
  // retired, so editing an old deal can't silently blank its vertical.
  const { verticals: VERTICALS, serviceLines: SERVICE_LINES } = useSalesLists()
  const [events, setEvents] = useState([])
  const [emailLog, setEmailLog] = useState([])
  const [proposal, setProposal] = useState(undefined)   // undefined = loading, null = none yet
  const [activities, setActivities] = useState([])
  const [noteText, setNoteText] = useState('')
  // inline edit state for the deal's own fields
  const [editing, setEditing] = useState(false)
  const [savingEdit, setSavingEdit] = useState(false)
  const [form, setForm] = useState({})
  const [editErr, setEditErr] = useState('')
  // attachment upload state
  const [upBusy, setUpBusy] = useState(false)
  const [upErr, setUpErr] = useState('')
  const attList = deal.attachments || []
  const attSigned = useSignedUrls(DEAL_BUCKET, attList.map(a => a.path))

  const loadHistory = useCallback(async () => {
    const [{ data: ev }, { data: act }, { data: mail }] = await Promise.all([
      supabase.from('deal_stage_events').select('*').eq('deal_id', deal.id).order('created_at', { ascending: false }),
      supabase.from('deal_activities').select('*').eq('deal_id', deal.id).order('created_at', { ascending: false }),
      // Every email attempt on this deal — sent, skipped or failed. This is the
      // record that answers "did this person actually hear from us?"
      supabase.from('sales_email_log').select('*').eq('deal_id', deal.id).order('created_at', { ascending: false }),
    ])
    setEvents(ev || []); setActivities(act || []); setEmailLog(mail || [])
  }, [deal.id])
  useEffect(() => { loadHistory() }, [loadHistory])

  // Latest proposal for this deal (for the status badge + button label).
  useEffect(() => {
    let cancel = false
    supabase.from('proposals').select('id, status').eq('deal_id', deal.id)
      .order('created_at', { ascending: false }).limit(1)
      .then(({ data }) => { if (!cancel) setProposal(data && data[0] ? data[0] : null) })
    return () => { cancel = true }
  }, [deal.id])

  async function logActivity(kind, extra = {}) {
    await logDealCall({
      deal_id: deal.id, kind, actor_id: user?.id, actor_name: user?.email || null, ...extra,
    })
    loadHistory()
  }
  async function addNote() {
    if (!noteText.trim()) return
    await logActivity('note', { body: noteText.trim() })
    setNoteText('')
  }

  // Upload one or more files to the deal bucket, then persist their metadata in
  // the deal's `attachments` JSONB array. Also logs an activity per file.
  async function onFiles(e) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (!files.length) return
    setUpErr(''); setUpBusy(true)
    let next = [...(deal.attachments || [])]
    let added = 0
    for (const file of files) {
      if (file.size > MAX_ATTACH_MB * 1024 * 1024) { setUpErr(`${file.name} is over ${MAX_ATTACH_MB}MB — skipped.`); continue }
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const path = `${deal.id}/${Date.now()}-${safe}`
      const { error: upE } = await supabase.storage.from(DEAL_BUCKET).upload(path, file, { contentType: file.type || undefined })
      if (upE) { setUpErr(`Upload failed: ${upE.message}`); continue }
      next = [{ name: file.name, type: file.type || '', size: file.size, path, uploaded_by: user?.id || null, created_at: new Date().toISOString() }, ...next]
      added++
    }
    if (added) {
      try {
        await onUpdate(deal, { attachments: next })
        logActivity('attachment', { body: `added ${added} file${added === 1 ? '' : 's'}` })
      } catch (err) { setUpErr(err.message || 'Files uploaded but could not be saved to the deal.') }
    }
    setUpBusy(false)
  }

  async function removeAttachment(att) {
    if (!window.confirm(`Remove "${att.name}" from this deal?`)) return
    setUpErr('')
    try {
      await supabase.storage.from(DEAL_BUCKET).remove([att.path])
      const next = (deal.attachments || []).filter(a => a.path !== att.path)
      await onUpdate(deal, { attachments: next })
    } catch (err) { setUpErr(err.message || 'Could not remove that file.') }
  }

  function startEdit() {
    setForm({
      organization: deal.organization || '', contact_person: deal.contact_person || '',
      title: deal.title || '', contact_email: deal.contact_email || '',
      contact_phone: deal.contact_phone || '', value: deal.value ?? '',
      owner_name: deal.owner_name || '', source: deal.source || '', notes: deal.notes || '',
      strategy: deal.strategy || 'customer_service', website: deal.website || '',
      company_phone: deal.company_phone || '', email_observation: deal.email_observation || '',
      industry: deal.industry || '', service_fit: deal.service_fit || '', fit_rating: deal.fit_rating || '',
    })
    setEditErr(''); setEditing(true)
  }
  const setFld = (k) => (e) => setForm(prev => ({ ...prev, [k]: e.target.value }))
  async function saveEdit() {
    if (!(form.organization || '').trim()) { setEditErr('Organization is required.'); return }
    setSavingEdit(true); setEditErr('')
    const clean = (v) => { const t = (v || '').trim(); return t === '' ? null : t }
    const patch = {
      organization: form.organization.trim(), contact_person: clean(form.contact_person),
      title: clean(form.title), contact_email: clean(form.contact_email),
      contact_phone: clean(form.contact_phone), owner_name: clean(form.owner_name),
      source: clean(form.source), notes: clean(form.notes), strategy: form.strategy,
      website: normalizeUrl(form.website),
      company_phone: clean(form.company_phone),
      email_observation: clean(form.email_observation),
      industry: form.industry || null,
      service_fit: form.service_fit || null,
      fit_rating: form.fit_rating || null,
      value: form.value === '' ? null : Number(form.value),
    }
    try { await onUpdate(deal, patch); setEditing(false) }
    catch (e) { setEditErr(e.message || 'Could not save changes.') }
    finally { setSavingEdit(false) }
  }

  // next-stage advance control
  const idx = STAGES.findIndex(s => s.key === deal.status)
  const next = idx >= 0 && idx < STAGES.length - 1 ? STAGES[idx + 1] : null

  const Row = ({ label, value }) => value ? (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{value}</div>
    </div>
  ) : null

  // Like Row, but always renders — shows a muted "Not set" when empty, so
  // missing contact details are visible instead of silently hidden.
  const RowShow = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap', color: value ? 'var(--ink)' : 'var(--ink-soft)', fontStyle: value ? 'normal' : 'italic' }}>{value || 'Not set'}</div>
    </div>
  )

  // Website is worth one click - a row that shows "Not set" but opens the site
  // in a new tab the moment there is one.
  const RowLink = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 2 }}>{label}</div>
      {value ? (
        <a href={value} target="_blank" rel="noreferrer"
          style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--accent)', textDecoration: 'none', wordBreak: 'break-all' }}>
          {value.replace(/^https?:\/\//, '')}
        </a>
      ) : (
        <div style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink-soft)', fontStyle: 'italic' }}>Not set</div>
      )}
    </div>
  )

  const efield = { width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontSize: 13.5, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }
  const elabel = { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', margin: '0 0 3px', display: 'block' }

  return (
    <div onClick={e => { if (e.target === e.currentTarget) onClose() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 100, display: 'flex', justifyContent: 'flex-end' }}>
      <div style={{ width: 620, maxWidth: '96%', height: '100%', background: 'var(--surface)', overflowY: 'auto', boxShadow: '-10px 0 30px rgba(0,0,0,.15)' }}>
        <div style={{ position: 'sticky', top: 0, background: 'var(--surface)', borderBottom: '1px solid var(--line)', padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, zIndex: 2 }}>
          <span style={{ width: 40, height: 40, borderRadius: '50%', background: avatarColor(deal.organization), color: '#fff', display: 'grid', placeItems: 'center', fontSize: 15, fontWeight: 700, flex: 'none' }}>{initials(deal.organization)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{deal.organization}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{STAGE_LABEL[deal.status]} · added {timeAgo(deal.created_at)}</div>
          </div>
          <button onClick={onClose} style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 22, color: 'var(--ink-soft)', lineHeight: 1 }}>×</button>
        </div>

        <div style={{ padding: 20 }}>
          {/* stage controls */}
          <div style={{ marginBottom: 20 }}>
            {!CLOSED.includes(deal.status) && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                {next && (
                  <button disabled={busy} onClick={() => onTransition(deal, next.key, { note: `advanced to ${next.title}` })}
                    style={{ flex: 1, border: 0, borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '9px 12px', cursor: 'pointer', fontFamily: 'inherit', minWidth: 150 }}>
                    → Move to {next.title}
                  </button>
                )}
                <button disabled={busy} onClick={() => onWon(deal)}
                  style={{ border: 0, borderRadius: 8, background: '#16A34A', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '9px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>🏆 Won</button>
                <button disabled={busy} onClick={() => onLost(deal)}
                  style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'light-dark(#DC2626, #e76c6c)', fontSize: 13.5, fontWeight: 700, padding: '9px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>Lost</button>
              </div>
            )}
            {/* jump to ANY stage — forward or backward, or reopen a closed deal */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600, flex: 'none' }}>Move to stage:</label>
              <select disabled={busy} value={deal.status}
                onChange={e => {
                  const v = e.target.value
                  if (v === 'lost') { onLost(deal); return }
                  onTransition(deal, v, { note: `moved to ${STAGE_LABEL[v]} via stage picker` })
                }}
                style={{ flex: 1, border: '1px solid var(--line)', borderRadius: 8, padding: '7px 10px', fontSize: 13, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }}>
                {STAGES.map(s => (
                  <option key={s.key} value={s.key}>
                    {s.title}{emailForStage(s.key) ? ' (sends email)' : ''}
                  </option>
                ))}
                <option value="won">Won — remove from pipeline{emailForStage('won') ? ' (sends email)' : ''}</option>
                <option value="lost">Lost — remove from pipeline</option>
                <option value="email_unreachable">Email Unreachable — remove from pipeline</option>
              </select>
            </div>
            {next && emailForStage(next.key) && (
              <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 7 }}>
                Moving to {next.title} emails {deal.contact_email || 'the contact'}.
              </div>
            )}
          </div>

          {/* Proposal — deal-linked builder */}
          <div style={{ marginBottom: 18, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <h3 style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-soft)', margin: 0 }}>Proposal</h3>
              {proposal && <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 9px', borderRadius: 999, background: (PROP_STATUS[proposal.status] || {}).bg, color: (PROP_STATUS[proposal.status] || {}).fg }}>{(PROP_STATUS[proposal.status] || {}).label || proposal.status}</span>}
            </div>
            <button onClick={() => onOpenProposal(deal)}
              style={{ width: '100%', border: 0, borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '9px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>
              {proposal ? '📄 Open proposal' : '📄 Create proposal'}
            </button>
            <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 6 }}>
              Prefilled from this deal. Mark&nbsp;Sent and Export&nbsp;PDF are inside the builder; marking Sent advances the deal to Proposal&nbsp;Sent.
            </div>
          </div>

          {/* quick log buttons */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap' }}>
            <button onClick={() => logActivity('call', { direction: 'outbound', outcome: 'connected' })}
              style={{ border: '1px solid var(--line)', borderRadius: 7, background: 'var(--canvas)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 600, padding: '6px 11px', cursor: 'pointer', fontFamily: 'inherit' }}>＋ Log call</button>
            <button onClick={() => logActivity('linkedin', { direction: 'outbound' })}
              style={{ border: '1px solid var(--line)', borderRadius: 7, background: 'var(--canvas)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 600, padding: '6px 11px', cursor: 'pointer', fontFamily: 'inherit' }}>＋ Log LinkedIn</button>
            <button onClick={() => logActivity('meeting')}
              style={{ border: '1px solid var(--line)', borderRadius: 7, background: 'var(--canvas)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 600, padding: '6px 11px', cursor: 'pointer', fontFamily: 'inherit' }}>＋ Log meeting</button>
          </div>

          {/* Details — view or edit the deal's own fields */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, paddingTop: 4, borderTop: '1px solid var(--line)' }}>
            <h3 style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-soft)', margin: '12px 0 0' }}>Details</h3>
            {!editing ? (
              <button onClick={startEdit}
                style={{ marginTop: 12, border: '1px solid var(--line)', borderRadius: 7, background: 'var(--canvas)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 600, padding: '5px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>✎ Edit</button>
            ) : (
              <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
                <button onClick={() => setEditing(false)} disabled={savingEdit}
                  style={{ border: '1px solid var(--line)', borderRadius: 7, background: 'var(--surface)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 600, padding: '5px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
                <button onClick={saveEdit} disabled={savingEdit}
                  style={{ border: 0, borderRadius: 7, background: 'var(--accent)', color: '#fff', fontSize: 12.5, fontWeight: 700, padding: '5px 14px', cursor: savingEdit ? 'default' : 'pointer', fontFamily: 'inherit', opacity: savingEdit ? .6 : 1 }}>{savingEdit ? 'Saving…' : 'Save'}</button>
              </div>
            )}
          </div>

          {editErr && <div style={{ background: 'light-dark(#FEF2F2, #391313)', border: '1px solid light-dark(#FECACA, #642b2b)', color: 'light-dark(#B91C1C, #e86464)', borderRadius: 8, padding: '9px 12px', fontSize: 12.5, marginBottom: 12 }}>{editErr}</div>}

          {editing ? (
            <div style={{ marginBottom: 18 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 12px' }}>
                <FormField lbl="Organization *" value={form.organization} onChange={setFld('organization')} placeholder="Acme Corp" full />
                <FormField lbl="Contact person" value={form.contact_person} onChange={setFld('contact_person')} placeholder="Jane Doe" />
                <FormField lbl="Role / title" value={form.title} onChange={setFld('title')} placeholder="VP Marketing" />
                <FormField lbl="Email" value={form.contact_email} onChange={setFld('contact_email')} type="email" placeholder="jane@acme.com" />
                <FormField lbl="Phone" value={form.contact_phone} onChange={setFld('contact_phone')} placeholder="(555) 123-4567" />
                <FormField lbl="Company phone" value={form.company_phone} onChange={setFld('company_phone')} placeholder="Main office line" />
                <FormField lbl="Website" value={form.website} onChange={setFld('website')} placeholder="acme.com" full />
                <FormField lbl="Value ($)" value={form.value} onChange={setFld('value')} type="number" placeholder="0" />
                <FormField lbl="Owner" value={form.owner_name} onChange={setFld('owner_name')} placeholder="Lead owner" />
                <FormField lbl="Source" value={form.source} onChange={setFld('source')} placeholder="Referral, LinkedIn…" full />
                <div style={{ marginBottom: 12 }}>
                  <label style={elabel}>Industry / vertical</label>
                  <select value={form.industry} onChange={setFld('industry')} style={efield}>
                    <option value="">Not set — gets the default email</option>
                    {withCurrent(VERTICALS, form.industry).map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label style={elabel}>Service line to pitch</label>
                  <select value={form.service_fit} onChange={setFld('service_fit')} style={efield}>
                    <option value="">Not set</option>
                    {withCurrent(SERVICE_LINES, form.service_fit).map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label style={elabel}>Fit</label>
                  <select value={form.fit_rating} onChange={setFld('fit_rating')} style={efield}>
                    <option value="">Not rated</option>
                    {FIT_RATINGS.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div style={{ marginBottom: 12, gridColumn: '1 / -1' }}>
                  <label style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', margin: '0 0 4px', display: 'block' }}>Strategy</label>
                  <select value={form.strategy} onChange={setFld('strategy')}
                    style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', fontSize: 13.5, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }}>
                    <option value="customer_service">Customer Service</option>
                    <option value="speed_to_lead">Speed to Lead</option>
                  </select>
                </div>
              </div>
              {/* The one line that turns a template into a researched email.
                  Rendered as {{observation}} in the intro; blank disappears
                  cleanly, so an unresearched deal still reads correctly. */}
              <label style={elabel}>Observation — the one line about them</label>
              <textarea value={form.email_observation} onChange={setFld('email_observation')}
                placeholder="e.g. Your contact page lists one number and no after-hours option, and two reviews this year mention nobody picking up."
                style={{ ...efield, minHeight: 54, resize: 'vertical', marginBottom: 12 }} />
              <label style={elabel}>Notes</label>
              <textarea value={form.notes} onChange={setFld('notes')} placeholder="Anything useful about this lead…"
                style={{ ...efield, minHeight: 64, resize: 'vertical' }} />
            </div>
          ) : (
            <>
              <RowShow label="Contact" value={deal.contact_person} />
              <Row label="Role / title" value={deal.title && deal.title !== deal.organization ? deal.title : null} />
              <Row label="Type" value={deal.type} />
              <RowShow label="Industry / vertical" value={deal.industry} />
              <Row label="Service line" value={deal.service_fit} />
              <Row label="Fit" value={deal.fit_rating} />
              {/* The whole point of setting a vertical is which letter goes out.
                  Say it here rather than making anyone infer it. */}
              {(() => {
                const t = templateForDeal('email_1_sent', deal)
                return (
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 2 }}>Intro email this deal would get</div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.5, color: t ? 'var(--ink)' : 'var(--ink-soft)', fontStyle: t ? 'normal' : 'italic' }}>
                      {t
                        ? <><b>{t.variant_name || t.industry || 'Default'}</b> — “{t.subject}”</>
                        : 'None — no intro version is switched on for this deal yet.'}
                    </div>
                  </div>
                )
              })()}
              <Row label="Strategy" value={deal.strategy === 'customer_service' ? 'Customer Service' : deal.strategy === 'speed_to_lead' ? 'Speed to Lead' : deal.strategy} />
              <RowShow label="Email" value={deal.contact_email} />
              <RowShow label="Phone" value={deal.contact_phone ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>{deal.contact_phone}<CallDeal deal={deal} /></span> : null} />
              {/* The company switchboard, verified from their website - NOT the
                  contact's direct line. Kept as its own row so nobody dials a main
                  number believing it is the person's cell. */}
              <Row label="Company phone" value={deal.company_phone ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>{deal.company_phone}<CallDeal deal={deal} which="company" /></span> : null} />
              <Row label="Observation (used in the intro email)" value={deal.email_observation} />
              <RowLink label="Website" value={deal.website} />
              <Row label="Value" value={money(deal.value)} />
              <Row label="Owner" value={deal.owner_name} />
              <Row label="Source" value={deal.source} />
              <Row label="Lost reason" value={deal.lost_reason} />
              <Row label="Notes" value={deal.notes} />
            </>
          )}

          {/* ---- Booked meeting & incentive ---------------------------------
              $15 per meeting BOOKED AND SHOWED. Both halves of that sentence
              have to be recorded by the person who did it, at the time they did
              it, or payday becomes an argument. `booked_by` is stamped
              automatically when the deal reaches Discovery Call; the date and
              the outcome are set here. */}
          <MeetingBlock deal={deal} onUpdate={onUpdate} busy={busy} />

          {/* Attachments (proposals, contracts, docs) */}
          <div style={{ marginTop: 4, marginBottom: 20, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <h3 style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-soft)', margin: 0 }}>Attachments</h3>
              <label style={{ border: '1px solid var(--line)', borderRadius: 7, background: 'var(--canvas)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 600, padding: '5px 12px', cursor: upBusy ? 'default' : 'pointer', fontFamily: 'inherit', opacity: upBusy ? .6 : 1 }}>
                {upBusy ? 'Uploading…' : '📎 Add file'}
                <input type="file" multiple hidden disabled={upBusy} onChange={onFiles} />
              </label>
            </div>

            {attList.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>No files yet — attach the proposal, contract, or any supporting doc.</div>
            ) : (
              <div style={{ display: 'grid', gap: 6 }}>
                {attList.map(a => {
                  const isImg = (a.type || '').startsWith('image/')
                  const url = attSigned[a.path] || '#'
                  return (
                    <div key={a.path} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', background: 'var(--canvas)' }}>
                      {isImg
                        ? <img src={url} alt="" style={{ width: 32, height: 32, borderRadius: 6, objectFit: 'cover', flex: 'none' }} />
                        : <span style={{ width: 32, height: 32, borderRadius: 6, background: 'var(--accent-bg)', display: 'grid', placeItems: 'center', fontSize: 16, flex: 'none' }}>{fileIcon(a.type)}</span>}
                      <a href={url} target="_blank" rel="noreferrer" download={a.name} style={{ flex: 1, minWidth: 0, textDecoration: 'none', color: 'var(--ink)' }}>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</div>
                        <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{fmtSize(a.size)}{a.created_at ? ` · ${timeAgo(a.created_at)}` : ''}</div>
                      </a>
                      <button onClick={() => removeAttachment(a)} title="Remove"
                        style={{ border: 0, background: 'transparent', cursor: 'pointer', color: 'var(--failed, #DC2626)', fontSize: 14, flex: 'none' }}>🗑</button>
                    </div>
                  )
                })}
              </div>
            )}
            {upErr && <div style={{ background: 'light-dark(#FEF2F2, #391313)', border: '1px solid light-dark(#FECACA, #642b2b)', color: 'light-dark(#B91C1C, #e86464)', borderRadius: 8, padding: '8px 11px', fontSize: 12, marginTop: 8 }}>{upErr}</div>}
          </div>

          {/* add note */}
          <div style={{ marginTop: 8, marginBottom: 20 }}>
            <textarea value={noteText} onChange={e => setNoteText(e.target.value)} placeholder="Add a note…"
              style={{ width: '100%', minHeight: 60, border: '1px solid var(--line)', borderRadius: 8, padding: 10, fontSize: 13, fontFamily: 'inherit', background: 'var(--canvas)', color: 'var(--ink)', resize: 'vertical' }} />
            <button onClick={addNote} style={{ marginTop: 6, border: 0, borderRadius: 7, background: 'var(--accent)', color: '#fff', fontSize: 12.5, fontWeight: 700, padding: '7px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>Save note</button>
          </div>

          {/* emails sent on this deal */}
          <div style={{ marginTop: 8, paddingTop: 16, borderTop: '2px solid var(--line)' }}>
            <h3 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 10px' }}>Emails</h3>
            {emailLog.length === 0 ? (
              <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', margin: 0 }}>
                No email sent to this contact yet, and no reply received.
              </p>
            ) : (
              <div style={{ display: 'grid', gap: 7 }}>
                {emailLog.map(m => {
                  // A reply is the most important row in this list, so it reads
                  // differently from anything we sent.
                  const inbound = m.direction === 'inbound'
                  const tone = inbound
                    ? { bg: 'var(--accent-bg, #EFF6FF)', bd: 'var(--accent, #2563EB)', fg: 'var(--accent, #2563EB)', word: 'Reply' }
                    : m.status === 'sent'
                      ? { bg: 'light-dark(#ECFDF5, #133927)', bd: '#A7F3D0', fg: 'light-dark(#065F46, #1dc998)', word: 'Sent' }
                      : m.status === 'failed'
                        ? { bg: 'light-dark(#FEF2F2, #391313)', bd: '#FECACA', fg: 'light-dark(#B91C1C, #e86464)', word: 'Failed' }
                        : { bg: 'var(--canvas)', bd: 'var(--line)', fg: 'var(--ink-soft)', word: m.status === 'test' ? 'Test' : 'Not sent' }
                  return (
                    <div key={m.id} style={{ display: 'flex', gap: 9, alignItems: 'baseline', fontSize: 12.5, background: inbound ? 'var(--canvas)' : 'transparent', borderRadius: inbound ? 7 : 0, padding: inbound ? '6px 8px' : 0 }}>
                      <span style={{ flex: 'none', background: tone.bg, border: `1px solid ${tone.bd}`, color: tone.fg, borderRadius: 6, padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>{tone.word}</span>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ color: 'var(--ink)', fontWeight: inbound ? 600 : 400 }}>{m.subject || m.kind}</span>
                        {inbound
                          ? (m.from_email ? <span style={{ color: 'var(--ink-soft)' }}> ← {m.from_email}</span> : null)
                          : (m.to_email ? <span style={{ color: 'var(--ink-soft)' }}> → {m.to_email}</span> : null)}
                        {m.detail ? <span style={{ color: 'var(--ink-soft)' }}> · {m.detail}</span> : null}
                        {inbound && m.body_text
                          ? <div style={{ color: 'var(--ink)', marginTop: 4, whiteSpace: 'pre-wrap' }}>{String(m.body_text).slice(0, 600)}</div>
                          : null}
                      </span>
                      <span style={{ marginLeft: 'auto', flex: 'none', color: 'var(--ink-soft)' }}>{timeAgo(m.created_at)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* activity + stage history */}
          {(activities.length > 0 || events.length > 0) && (
            <div style={{ marginTop: 8, paddingTop: 16, borderTop: '2px solid var(--line)' }}>
              <h3 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 12px' }}>History</h3>
              <div style={{ display: 'grid', gap: 8 }}>
                {activities.map(a => (
                  <div key={'a' + a.id} style={{ fontSize: 12.5, color: 'var(--ink)', display: 'flex', gap: 8 }}>
                    <span style={{ color: 'var(--ink-soft)', flex: 'none' }}>{timeAgo(a.created_at)}</span>
                    <span>{a.kind}{a.outcome ? ` · ${a.outcome}` : ''}{a.body ? ` — ${a.body}` : ''}</span>
                  </div>
                ))}
                {events.map(ev => (
                  <div key={'e' + ev.id} style={{ fontSize: 12.5, color: 'var(--ink-soft)', display: 'flex', gap: 8 }}>
                    <span style={{ flex: 'none' }}>{timeAgo(ev.created_at)}</span>
                    <span>{ev.from_status ? `${STAGE_LABEL[ev.from_status] || ev.from_status} → ` : ''}{STAGE_LABEL[ev.to_status] || ev.to_status}{ev.note ? ` (${ev.note})` : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// Create-a-lead dialog. Inserts a row into `deals` at the first stage
// ('new_lead'). Only writes columns the board already reads/writes, so it
// matches the existing schema. Organization is the one required field.
// ---- Accounts: one row per COMPANY --------------------------------
// The board is organised by stage, so it can only ever show you contacts. But
// ownership is a property of the company: assigning Richard Ross and Dana Buck
// at Alamo Alarm to two different reps means two people cold-call the same
// business in the same week. This view is where a company gets an owner, and
// the dropdown writes it to every contact at that company at once.
function AccountsView({ deals, owners, busy, onAssign, onOpenDeal, me }) {
  const [expanded, setExpanded] = useState({})
  const [ownerFilter, setOwnerFilter] = useState('')   // '' all, '~none' unassigned, else a name
  const [sort, setSort] = useState('contacts')         // contacts | name | owner

  const accounts = useMemo(() => {
    const map = new Map()
    for (const d of deals) {
      if (CLOSED.includes(d.status)) continue
      const org = d.organization || '(no organization)'
      if (!map.has(org)) map.set(org, { org, rows: [], ownerNames: new Set(), stages: new Set() })
      const a = map.get(org)
      a.rows.push(d)
      a.ownerNames.add(d.owner_name || '')
      a.stages.add(d.status)
    }
    return [...map.values()]
  }, [deals])

  const shown = accounts
    .filter(a => {
      if (!ownerFilter) return true
      if (ownerFilter === '~none') return a.ownerNames.size === 1 && a.ownerNames.has('')
      return a.ownerNames.has(ownerFilter)
    })
    .sort((a, b) =>
      sort === 'name' ? a.org.localeCompare(b.org)
      : sort === 'owner' ? ([...a.ownerNames][0] || '~').localeCompare([...b.ownerNames][0] || '~') || b.rows.length - a.rows.length
      : b.rows.length - a.rows.length || a.org.localeCompare(b.org))

  const unassigned = accounts.filter(a => a.ownerNames.size === 1 && a.ownerNames.has('')).length
  const contactsUnassigned = accounts
    .filter(a => a.ownerNames.size === 1 && a.ownerNames.has(''))
    .reduce((n, a) => n + a.rows.length, 0)
  // A company whose contacts sit with different people - the thing this view exists to prevent.
  const splitCount = accounts.filter(a => a.ownerNames.size > 1).length

  const th = { textAlign: 'left', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', padding: '0 10px 8px' }
  const td = { padding: '10px', borderTop: '1px solid var(--line)', fontSize: 13.5, verticalAlign: 'middle' }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>
          <b style={{ color: 'var(--ink)' }}>{accounts.length}</b> companies · <b style={{ color: 'var(--ink)' }}>{deals.filter(d => !CLOSED.includes(d.status)).length}</b> contacts
          {unassigned > 0 && <> · <b style={{ color: 'var(--ink)' }}>{unassigned}</b> unassigned ({contactsUnassigned} contacts)</>}
        </span>
        <select value={ownerFilter} onChange={e => setOwnerFilter(e.target.value)}
          style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '7px 11px', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit' }}>
          <option value="">All owners</option>
          <option value="~none">Unassigned only</option>
          {owners.map(o => <option key={o.id} value={o.full_name}>{o.full_name}</option>)}
        </select>
        <select value={sort} onChange={e => setSort(e.target.value)}
          style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '7px 11px', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit' }}>
          <option value="contacts">Most contacts first</option>
          <option value="name">Company A–Z</option>
          <option value="owner">By owner</option>
        </select>
      </div>

      {splitCount > 0 && (
        <div style={{ background: 'light-dark(#FFFBEB, #393213)', border: '1px solid light-dark(#FDE68A, #64592b)', color: 'light-dark(#92400E, #e1712d)', borderRadius: 8, padding: '9px 12px', fontSize: 13, marginBottom: 12 }}>
          {splitCount} {splitCount === 1 ? 'company has contacts' : 'companies have contacts'} owned by different people. Pick one owner below to pull the whole company back together.
        </div>
      )}

      <div style={{ border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface)', overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ ...th, paddingLeft: 14 }}>Company</th>
              <th style={th}>Contacts</th>
              <th style={th}>Stage</th>
              <th style={{ ...th, width: 220 }}>Owner</th>
              <th style={{ ...th, width: 92 }}>Research</th>
              <th style={{ ...th, width: 88 }} />
            </tr>
          </thead>
          <tbody>
            {shown.map(a => {
              const names = [...a.ownerNames].filter(Boolean)
              const mixed = a.ownerNames.size > 1
              const current = mixed ? '' : (names[0] || '')
              const isOpen = !!expanded[a.org]
              return (
                <Fragment key={a.org}>
                  <tr>
                    <td style={{ ...td, paddingLeft: 14 }}>
                      <button onClick={() => setExpanded(p => ({ ...p, [a.org]: !p[a.org] }))}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, border: 0, background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', color: 'var(--ink)' }}>
                        <span style={{ width: 28, height: 28, borderRadius: '50%', background: avatarColor(a.org), color: '#fff', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, flex: 'none' }}>{initials(a.org)}</span>
                        <span style={{ fontWeight: 600, fontSize: 13.5 }}>{a.org}</span>
                        <span style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{isOpen ? '▾' : '▸'}</span>
                      </button>
                    </td>
                    <td style={td}>{a.rows.length}</td>
                    <td style={{ ...td, color: 'var(--ink-soft)', fontSize: 12.5 }}>
                      {[...a.stages].map(st => STAGE_LABEL[st] || st).join(', ')}
                    </td>
                    <td style={td}>
                      <select value={current} disabled={busy}
                        onChange={e => {
                          const o = owners.find(x => x.full_name === e.target.value) || null
                          if (!window.confirm(
                            `Assign all ${a.rows.length} contact${a.rows.length === 1 ? '' : 's'} at ${a.org} to ` +
                            (o ? o.full_name : 'nobody') + '?')) return
                          onAssign(a.org, o)
                        }}
                        style={{ width: '100%', border: mixed ? '1px solid #FDE68A' : '1px solid var(--line)', borderRadius: 8, padding: '7px 10px', fontSize: 13, background: mixed ? 'light-dark(#FFFBEB, #393213)' : 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }}>
                        <option value="">{mixed ? `Mixed (${names.join(', ')})` : 'Unassigned'}</option>
                        {owners.map(o => <option key={o.id} value={o.full_name}>{o.full_name}</option>)}
                      </select>
                    </td>
                    <td style={{ ...td, fontSize: 12, color: 'var(--ink-soft)' }}>
                      {a.rows.filter(d => researchStatus(d).complete).length}/{a.rows.length} done
                    </td>
                    <td style={td}>
                      {/* Self-service claim. Becky on 8/31: "they can assign them
                          to themselves as they go through here — that might be
                          better actually." Waiting to be handed a list is how a
                          morning gets lost. */}
                      {me && !(current === me.full_name && !mixed) && (
                        <button disabled={busy}
                          onClick={() => {
                            if (!window.confirm(`Claim all ${a.rows.length} contact${a.rows.length === 1 ? '' : 's'} at ${a.org}?` +
                              (names.length ? `\n\nCurrently with: ${names.join(', ')}` : ''))) return
                            onAssign(a.org, me)
                          }}
                          style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--canvas)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 700, padding: '6px 11px', cursor: busy ? 'default' : 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
                          Claim
                        </button>
                      )}
                    </td>
                  </tr>
                  {isOpen && a.rows.map(d => (
                    <tr key={d.id}>
                      <td style={{ ...td, paddingLeft: 56, borderTop: '1px solid var(--line-soft, var(--line))' }}>
                        <button onClick={() => onOpenDeal(d)}
                          style={{ border: 0, background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--accent)', fontSize: 13 }}>
                          {d.contact_person || d.contact_email || '(no contact)'}
                        </button>
                      </td>
                      <td style={{ ...td, fontSize: 12.5, color: 'var(--ink-soft)' }}>{d.contact_email || '—'}</td>
                      <td style={{ ...td, fontSize: 12.5, color: 'var(--ink-soft)' }}>{STAGE_LABEL[d.status] || d.status}</td>
                      <td style={{ ...td, fontSize: 12.5, color: 'var(--ink-soft)' }}>{d.owner_name || 'Unassigned'}</td>
                      <td style={td}><ResearchChip deal={d} compact /></td>
                      <td style={td} />
                    </tr>
                  ))}
                </Fragment>
              )
            })}
            {shown.length === 0 && (
              <tr><td colSpan={6} style={{ ...td, textAlign: 'center', color: 'var(--ink-soft)', padding: 24 }}>No companies match.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---- CSV import -------------------------------------------------
// Minimal but correct CSV parser: handles quoted fields, embedded commas,
// escaped double-quotes (""), and CRLF/LF line endings. Returns the header
// row plus an array of value-arrays.
function parseCSV(text) {
  const rows = []
  let row = [], field = '', inQuotes = false
  const endField = () => { row.push(field); field = '' }
  const endRow = () => { endField(); rows.push(row); row = [] }
  text = text.replace(/^﻿/, '')   // strip BOM
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else inQuotes = false }
      else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') endField()
    else if (c === '\n') endRow()
    else if (c === '\r') { /* handled by the \n that follows */ }
    else field += c
  }
  if (field.length || row.length) endRow()
  const clean = rows.filter(r => !(r.length === 1 && r[0].trim() === ''))
  const headers = clean.shift() || []
  return { headers: headers.map(h => h.trim()), rows: clean }
}

// The deal fields the importer can fill, with header keywords used to guess a
// mapping. Order = display order. `organization` is required per row.
// Maps a CRM stage label (e.g. "Email 1 Sent", "Email Unreachable") back to a
// pipeline status key, using the same labels the board already displays.
// Unknown labels fall back to the first stage.
const LABEL_TO_STATUS = Object.fromEntries(
  Object.entries(STAGE_LABEL).map(([k, v]) => [v.toLowerCase().trim(), k])
)
const stageToStatus = (text) => LABEL_TO_STATUS[(text || '').toLowerCase().trim()] || 'new_lead'

const IMPORT_FIELDS = [
  { key: 'organization',   label: 'Organization', required: true, match: ['organization', 'company', 'account'], avoid: ['phone', 'website', 'url'] },
  { key: 'contact_person', label: 'Contact person', match: ['contact person', 'person - name', 'contact name', 'full name', 'name'], avoid: ['date', 'time', 'company', 'organization'] },
  { key: 'title',          label: 'Role / title', match: ['title', 'role', 'job'] },
  { key: 'contact_email',  label: 'Email', match: ['email', 'e-mail'], avoid: ['date', 'time', 'sent', 'opened', 'clicked', 'count', 'status'] },
  { key: 'contact_phone',  label: 'Phone', match: ['phone', 'mobile', 'tel'], avoid: ['date', 'time', 'count', 'company', 'main'] },
  { key: 'company_phone',  label: 'Company phone', match: ['company phone', 'main phone', 'office phone'] },
  { key: 'website',        label: 'Website', match: ['website', 'url', 'domain'] },
  { key: 'industry',       label: 'Industry', match: ['industry', 'vertical'] },
  { key: 'type',           label: 'Type', match: ['type', 'deal type', 'service type'] },
  { key: 'service_fit',    label: 'Service fit', match: ['service fit', 'service line', 'fit'] },
  { key: 'strategy',       label: 'Strategy', match: ['strategy'] },
  { key: 'status',         label: 'Stage', match: ['stage'] },
  { key: 'owner_name',     label: 'Owner', match: ['owner'] },
  { key: 'source',         label: 'Source', match: ['source', 'channel'] },
  { key: 'value',          label: 'Value', match: ['value', 'amount'] },
  { key: 'notes',          label: 'Notes', match: ['notes', 'comments', 'description'] },
]
// Allowed values (mirror the CHECK constraints on `deals`). Anything else is
// coerced so an import never dies on a constraint half-way through a file.
const DEAL_TYPES = ['Professional Services', 'Home & Trades', 'Healthcare', 'Technology', 'Industrial & Logistics', 'Real Estate', 'Retail & Hospitality', 'Other']
const coerceType = (v) => { const t = (v || '').trim().toLowerCase(); return DEAL_TYPES.find(d => d.toLowerCase() === t) || 'Other' }
// Industry / Service fit are FOREIGN KEYS to the editable lists
// (sales_verticals / sales_service_lines). A value that isn't an exact label
// aborted the whole import ("violates foreign key constraint deals_industry_fk").
// Match loosely — exact, then case-insensitive, then a word in common — and
// otherwise leave the field blank rather than fail.
function matchLabel(v, labels) {
  const t = (v || '').trim(); if (!t || !labels?.length) return null
  const low = t.toLowerCase()
  const exact = labels.find(l => l === t) || labels.find(l => l.toLowerCase() === low)
  if (exact) return exact
  const norm = (x) => x.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim()
  const nt = norm(t)
  const contains = labels.find(l => norm(l).includes(nt) || nt.includes(norm(l)))
  if (contains) return contains
  const words = nt.split(' ').filter(w => w.length > 3 && !['services', 'service', 'other', 'general'].includes(w))
  return labels.find(l => words.some(w => norm(l).split(' ').includes(w))) || null
}
const coerceStrategy = (v) => { const t = (v || '').trim().toLowerCase().replace(/[\s-]+/g, '_'); return t === 'speed_to_lead' ? 'speed_to_lead' : 'customer_service' }

// The blank import template. Same headers autoMap() recognises, one example
// row, and a second row that lists the allowed values so nobody has to guess.
const TEMPLATE_HEADERS = ['Organization', 'Contact person', 'Title', 'Email', 'Phone', 'Company phone', 'Website', 'Industry', 'Type', 'Service fit', 'Strategy', 'Stage', 'Owner', 'Source', 'Value', 'Notes']
function downloadImportTemplate(stages) {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"'
  const rows = [
    TEMPLATE_HEADERS,
    ['Acme Garage Doors', 'Jane Smith', 'Operations Manager', 'jane@acmedoors.com', '555-201-0100', '555-201-0000', 'https://acmedoors.com', 'Home & Trade Services', 'Home & Trades', 'Inbound Answering', 'Customer Service', 'New Lead', 'Becky Jackson', 'Import', '2500', 'Met at trade show; wants after-hours coverage'],
    ['(delete this row) Only Organization is required. Type must be one of: ' + DEAL_TYPES.join(' / ') + '. Strategy: Customer Service or Speed to Lead. Stage: ' + stages.map(s => s.title).join(' / ') + ' (blank = New Lead). Value = numbers only.', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ]
  const csv = '\uFEFF' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n'
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = 'lead-import-template.csv'
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
// Guess a column for each field. We rank candidates: an exact header match wins
// over a prefix match, which wins over a loose substring match — and a column is
// never reused for two fields. `avoid` terms disqualify a header outright, so a
// CRM column like "Email 1 Sent Date" can't get grabbed for the Email field
// ahead of the real "Email" address column.
function autoMap(headers) {
  const norm = headers.map(h => h.toLowerCase().trim())
  const taken = new Set()
  const pick = (f, test) => {
    for (const m of f.match) {
      const idx = norm.findIndex((h, i) =>
        !taken.has(i) &&
        !(f.avoid || []).some(a => h.includes(a)) &&
        test(h, m))
      if (idx >= 0) return idx
    }
    return -1
  }
  const tiers = [(h, m) => h === m, (h, m) => h.startsWith(m), (h, m) => h.includes(m)]
  const map = {}
  for (const f of IMPORT_FIELDS) {
    let idx = -1
    for (const test of tiers) { idx = pick(f, test); if (idx >= 0) break }
    if (idx >= 0) taken.add(idx)
    map[f.key] = idx
  }
  return map
}

function ImportModal({ pipelineKey = 'sales', stages = SALES_STAGES, onCancel, onDone, onError }) {
  const { verticals, serviceLines } = useSalesLists()
  const [parsed, setParsed] = useState(null)   // { headers, rows }
  const [map, setMap] = useState({})
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [localErr, setLocalErr] = useState('')
  const [result, setResult] = useState(null)   // { inserted, skipped }

  function onFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name); setLocalErr(''); setResult(null)
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const p = parseCSV(String(reader.result))
        if (!p.headers.length || !p.rows.length) { setLocalErr('That file has no data rows.'); return }
        setParsed(p); setMap(autoMap(p.headers))
      } catch (err) { setLocalErr('Could not read that file: ' + err.message) }
    }
    reader.onerror = () => setLocalErr('Could not read that file.')
    reader.readAsText(file)
  }

  const cell = (r, key) => { const i = map[key]; return i != null && i >= 0 ? (r[i] ?? '') : '' }
  const clean = (v) => { const t = (v ?? '').toString().trim(); return t === '' ? null : t }
  const toNum = (v) => { const t = clean(v); if (t == null) return null; const n = Number(t.replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n }

  // rows that have an organization — the rest are skipped
  const buildable = parsed ? parsed.rows.filter(r => clean(cell(r, 'organization'))) : []
  const skipCount = parsed ? parsed.rows.length - buildable.length : 0

  async function doImport() {
    if (!buildable.length) { setLocalErr('No rows have an Organization, so nothing can be imported. Check the mapping.'); return }
    setBusy(true); setLocalErr('')
    const rows = buildable.map(r => ({
      pipeline: pipelineKey,
      status: (map.status != null && map.status >= 0) ? stageToStatus(cell(r, 'status')) : 'new_lead',
      organization: clean(cell(r, 'organization')),
      contact_person: clean(cell(r, 'contact_person')),
      // `title` and `type` are NOT NULL on deals — a blank used to abort the
      // whole import ("null value in column title"). Coerce instead.
      title: clean(cell(r, 'title')) || '',
      type: coerceType(cell(r, 'type')),
      strategy: coerceStrategy(cell(r, 'strategy')),
      contact_email: clean(cell(r, 'contact_email')),
      contact_phone: clean(cell(r, 'contact_phone')),
      company_phone: clean(cell(r, 'company_phone')),
      website: clean(cell(r, 'website')) ? normalizeUrl(cell(r, 'website')) : null,
      industry: matchLabel(cell(r, 'industry'), verticals),
      service_fit: matchLabel(cell(r, 'service_fit'), serviceLines),
      owner_name: clean(cell(r, 'owner_name')),
      source: clean(cell(r, 'source')) || 'Import',
      value: toNum(cell(r, 'value')),
      notes: clean(cell(r, 'notes')),
    }))
    let inserted = 0
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200)
      const { error } = await supabase.from('deals').insert(chunk)
      if (error) {
        setBusy(false)
        setLocalErr(`Imported ${inserted} before an error: ${error.message}`)
        onError && onError(error.message)
        return
      }
      inserted += chunk.length
    }
    setBusy(false)
    setResult({ inserted, skipped: skipCount })
  }

  const box = { width: '640px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 22, boxShadow: '0 18px 50px rgba(0,0,0,.25)' }

  return (
    <div onClick={e => { if (e.target === e.currentTarget) onCancel() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 200, display: 'grid', placeItems: 'center', padding: 16 }}>
      <div style={box}>
        <h3 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>Import leads from CSV</h3>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--ink-soft)' }}>
          Each row becomes a lead at the "New Lead" stage. Only mapped columns are imported.
        </p>
        {localErr && <div style={{ background: 'light-dark(#FEF2F2, #391313)', border: '1px solid light-dark(#FECACA, #642b2b)', color: 'light-dark(#B91C1C, #e86464)', borderRadius: 8, padding: '9px 12px', fontSize: 12.5, marginBottom: 14 }}>{localErr}</div>}

        {result ? (
          <div>
            <div style={{ background: 'light-dark(#ECFDF5, #133927)', border: '1px solid light-dark(#A7F3D0, #2b644a)', color: 'light-dark(#065F46, #1dc998)', borderRadius: 8, padding: '12px 14px', fontSize: 13.5, marginBottom: 16 }}>
              Imported <b>{result.inserted}</b> lead{result.inserted === 1 ? '' : 's'}.{result.skipped > 0 ? ` Skipped ${result.skipped} row${result.skipped === 1 ? '' : 's'} with no organization.` : ''}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={onDone}
                style={{ border: 0, borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '8px 18px', cursor: 'pointer', fontFamily: 'inherit' }}>Done</button>
            </div>
          </div>
        ) : !parsed ? (
          <div style={{ border: '1px dashed var(--line)', borderRadius: 10, padding: 28, textAlign: 'center', background: 'var(--canvas)' }}>
            <div style={{ fontSize: 13.5, color: 'var(--ink-soft)', marginBottom: 10 }}>Choose a .csv file exported from your CRM, or fill in the template</div>
            <input type="file" accept=".csv,text/csv" onChange={onFile} />
            <div style={{ marginTop: 14 }}>
              <button type="button" onClick={() => downloadImportTemplate(stages)}
                style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 700, padding: '6px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>
                ⬇ Download import template (.csv)
              </button>
              <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 6 }}>Only Organization is required. Columns in the template map automatically.</div>
            </div>
          </div>
        ) : (
          <div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginBottom: 12 }}>
              <b>{fileName}</b> · {parsed.rows.length} row{parsed.rows.length === 1 ? '' : 's'} · {parsed.headers.length} columns
            </div>

            <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-soft)', marginBottom: 8 }}>Map columns</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px', marginBottom: 18 }}>
              {IMPORT_FIELDS.map(f => (
                <div key={f.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ fontSize: 12.5, color: 'var(--ink)', width: 108, flex: 'none' }}>
                    {f.label}{f.required ? ' *' : ''}
                  </label>
                  <select value={map[f.key] ?? -1} onChange={e => setMap(m => ({ ...m, [f.key]: Number(e.target.value) }))}
                    style={{ flex: 1, minWidth: 0, border: '1px solid var(--line)', borderRadius: 7, padding: '6px 8px', fontSize: 12.5, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }}>
                    <option value={-1}>— skip —</option>
                    {parsed.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </div>
              ))}
            </div>

            {(() => {
              // Warn up front when Industry / Service fit values won't match the
              // lists — they import blank rather than failing, but say so.
              const badInd = (map.industry ?? -1) >= 0 ? buildable.filter(r => clean(cell(r, 'industry')) && !matchLabel(cell(r, 'industry'), verticals)).length : 0
              const badFit = (map.service_fit ?? -1) >= 0 ? buildable.filter(r => clean(cell(r, 'service_fit')) && !matchLabel(cell(r, 'service_fit'), serviceLines)).length : 0
              if (!badInd && !badFit) return null
              return <div style={{ background: 'light-dark(#FFFBEB, #393213)', border: '1px solid light-dark(#FDE68A, #64592b)', color: 'light-dark(#92400E, #e1712d)', borderRadius: 8, padding: '8px 12px', fontSize: 12.5, marginBottom: 12 }}>
                {badInd > 0 && <div>{badInd} row{badInd === 1 ? '' : 's'} have an Industry that isn't one of the pipeline's verticals — those will import with Industry blank (set it in the panel afterwards).</div>}
                {badFit > 0 && <div>{badFit} row{badFit === 1 ? '' : 's'} have a Service fit that isn't a known service line — imported blank.</div>}
              </div>
            })()}
            <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-soft)', marginBottom: 8 }}>Preview (first 3)</div>
            <div style={{ border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', marginBottom: 8 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ background: 'var(--canvas)' }}>
                    {IMPORT_FIELDS.filter(f => (map[f.key] ?? -1) >= 0).map(f => (
                      <th key={f.key} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--line)', fontWeight: 700 }}>{f.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {buildable.slice(0, 3).map((r, ri) => (
                    <tr key={ri}>
                      {IMPORT_FIELDS.filter(f => (map[f.key] ?? -1) >= 0).map(f => (
                        <td key={f.key} style={{ padding: '6px 8px', borderBottom: '1px solid var(--line)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 140 }}>{cell(r, f.key) || '—'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 16 }}>
              Will import <b>{buildable.length}</b> lead{buildable.length === 1 ? '' : 's'}{skipCount > 0 ? ` · ${skipCount} skipped (no organization)` : ''}. Importing again will create duplicates.
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={onCancel} disabled={busy}
                style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 13.5, fontWeight: 600, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
              <button onClick={doImport} disabled={busy || !buildable.length}
                style={{ border: 0, borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '8px 18px', cursor: busy ? 'default' : 'pointer', fontFamily: 'inherit', opacity: busy || !buildable.length ? .6 : 1 }}>
                {busy ? 'Importing…' : `Import ${buildable.length} lead${buildable.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// Module-scope field component. IMPORTANT: this must live at module scope, not
// inside a modal's render body. A component defined inside render gets a new
// function identity on every keystroke, so React remounts the <input> each time
// and focus jumps away (the cursor bounced back to the first field). Hoisting it
// here keeps the input mounted, so typing behaves normally.
function FormField({ lbl, value, onChange, type = 'text', placeholder, full, autoFocus }) {
  return (
    <div style={{ marginBottom: 12, gridColumn: full ? '1 / -1' : undefined }}>
      <label style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', margin: '0 0 4px', display: 'block' }}>{lbl}</label>
      <input type={type} value={value} onChange={onChange} placeholder={placeholder} autoFocus={autoFocus}
        style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', fontSize: 13.5, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }} />
    </div>
  )
}

function NewLeadModal({ pipelineKey = 'sales', onCancel, onCreated, onError }) {
  const { verticals: VERTICALS, serviceLines: SERVICE_LINES } = useSalesLists()
  const [f, setF] = useState({
    organization: '', contact_person: '', title: '', contact_email: '',
    contact_phone: '', value: '', owner_name: '', source: '', notes: '', strategy: 'customer_service',
    website: '', company_phone: '', industry: '', service_fit: '',
  })
  const [saving, setSaving] = useState(false)
  const [localErr, setLocalErr] = useState('')
  const set = (k) => (e) => setF(prev => ({ ...prev, [k]: e.target.value }))

  async function save() {
    if (!f.organization.trim()) { setLocalErr('Organization is required.'); return }
    setSaving(true); setLocalErr('')
    // Build the row from non-empty fields only; nulls where blank.
    const clean = (v) => { const t = (v || '').trim(); return t === '' ? null : t }
    const row = {
      pipeline: pipelineKey,
      status: 'new_lead',
      organization: f.organization.trim(),
      contact_person: clean(f.contact_person),
      title: clean(f.title),
      contact_email: clean(f.contact_email),
      contact_phone: clean(f.contact_phone),
      owner_name: clean(f.owner_name),
      source: clean(f.source),
      notes: clean(f.notes),
      strategy: f.strategy,
      website: normalizeUrl(f.website),
      company_phone: clean(f.company_phone),
      industry: f.industry || null,
      service_fit: f.service_fit || null,
      value: f.value === '' ? null : Number(f.value),
    }
    const { data, error } = await supabase.from('deals').insert(row).select().single()
    if (error) {
      setSaving(false)
      setLocalErr(error.message)   // shows the exact DB error if a column mismatches
      onError && onError(error.message)
      return
    }
    onCreated(data)
  }

  const field = { width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', fontSize: 13.5, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }
  const label = { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', margin: '0 0 4px', display: 'block' }

  return (
    <div onClick={e => { if (e.target === e.currentTarget) onCancel() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 200, display: 'grid', placeItems: 'center', padding: 16 }}>
      <div style={{ width: 520, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 22, boxShadow: '0 18px 50px rgba(0,0,0,.25)' }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>New lead</h3>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--ink-soft)' }}>
          Adds a deal to the pipeline at the "New Lead" stage.
        </p>
        {localErr && <div style={{ background: 'light-dark(#FEF2F2, #391313)', border: '1px solid light-dark(#FECACA, #642b2b)', color: 'light-dark(#B91C1C, #e86464)', borderRadius: 8, padding: '9px 12px', fontSize: 12.5, marginBottom: 14 }}>{localErr}</div>}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px' }}>
          <FormField lbl="Organization *" value={f.organization} onChange={set('organization')} placeholder="Acme Corp" full autoFocus />
          <FormField lbl="Contact person" value={f.contact_person} onChange={set('contact_person')} placeholder="Jane Doe" />
          <FormField lbl="Role / title" value={f.title} onChange={set('title')} placeholder="VP Marketing" />
          <FormField lbl="Email" value={f.contact_email} onChange={set('contact_email')} type="email" placeholder="jane@acme.com" />
          <FormField lbl="Phone" value={f.contact_phone} onChange={set('contact_phone')} placeholder="(555) 123-4567" />
          <FormField lbl="Company phone" value={f.company_phone} onChange={set('company_phone')} placeholder="Main office line" />
          <FormField lbl="Website" value={f.website} onChange={set('website')} placeholder="acme.com" full />
          <FormField lbl="Deal value ($)" value={f.value} onChange={set('value')} type="number" placeholder="0" />
          <FormField lbl="Owner" value={f.owner_name} onChange={set('owner_name')} placeholder="Who owns this lead" />
          <FormField lbl="Source" value={f.source} onChange={set('source')} placeholder="Referral, LinkedIn, list…" full />
          <div style={{ marginBottom: 12 }}>
            <label style={label}>Industry / vertical</label>
            <select value={f.industry} onChange={set('industry')} style={field}>
              <option value="">Not set — gets the default email</option>
              {VERTICALS.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={label}>Service line to pitch</label>
            <select value={f.service_fit} onChange={set('service_fit')} style={field}>
              <option value="">Not set</option>
              {SERVICE_LINES.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div style={{ marginBottom: 12, gridColumn: '1 / -1' }}>
            <label style={label}>Strategy</label>
            <select value={f.strategy} onChange={set('strategy')}
              style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', fontSize: 13.5, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }}>
              <option value="customer_service">Customer Service</option>
              <option value="speed_to_lead">Speed to Lead</option>
            </select>
          </div>
          <div style={{ marginBottom: 4, gridColumn: '1 / -1' }}>
            <label style={label}>Notes</label>
            <textarea value={f.notes} onChange={set('notes')} placeholder="Anything useful about this lead…"
              style={{ ...field, minHeight: 64, resize: 'vertical' }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onCancel} disabled={saving}
            style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 13.5, fontWeight: 600, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
          <button onClick={save} disabled={saving}
            style={{ border: 0, borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '8px 18px', cursor: saving ? 'default' : 'pointer', fontFamily: 'inherit', opacity: saving ? .6 : 1 }}>
            {saving ? 'Adding…' : 'Add lead'}
          </button>
        </div>
      </div>
    </div>
  )
}

// Small centered dialog for marking a deal Lost — captures a reason
// (from LOST_REASONS) plus an optional free-text detail.
function LostDialog({ deal, onCancel, onConfirm }) {
  const [reason, setReason] = useState(LOST_REASONS[0])
  const [detail, setDetail] = useState('')
  return (
    <div onClick={e => { if (e.target === e.currentTarget) onCancel() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 200, display: 'grid', placeItems: 'center', padding: 16 }}>
      <div style={{ width: 420, maxWidth: '100%', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 20, boxShadow: '0 18px 50px rgba(0,0,0,.25)' }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 800 }}>Mark as Lost</h3>
        <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--ink-soft)' }}>
          {deal.organization} will be removed from the pipeline. Why was it lost?
        </p>
        <select value={reason} onChange={e => setReason(e.target.value)} autoFocus
          style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', fontSize: 13.5, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit', marginBottom: 10 }}>
          {LOST_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
        <textarea value={detail} onChange={e => setDetail(e.target.value)}
          placeholder="Optional detail (e.g. who they went with, when to revisit)…"
          style={{ width: '100%', minHeight: 56, border: '1px solid var(--line)', borderRadius: 8, padding: 10, fontSize: 13, fontFamily: 'inherit', background: 'var(--canvas)', color: 'var(--ink)', resize: 'vertical', marginBottom: 14 }} />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onCancel}
            style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 13.5, fontWeight: 600, padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
          <button onClick={() => onConfirm(reason, detail.trim())}
            style={{ border: 0, borderRadius: 8, background: '#DC2626', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '8px 16px', cursor: 'pointer', fontFamily: 'inherit' }}>Mark Lost</button>
        </div>
      </div>
    </div>
  )
}
