// Permissions matrix — generated from the Command Center Roles sheet (updated Jul 2026).
// Each key is page or page.capability; value lists which roles have it.
// Roles: agent, asc (Agent Support Coordinator), support, certification, quality, marketing, sales, admin
export const ROLES = [
  { key: 'admin', label: 'Admin' },
  { key: 'asc', label: 'Agent Support Coordinator' },
  { key: 'support', label: 'Support' },
  { key: 'certification', label: 'Certification' },
  { key: 'quality', label: 'Quality' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'sales', label: 'Sales' },
  { key: 'agent', label: 'Agent' },
]
// "Everyone except agents and clients." Written ONCE and reused below, so a
// page that follows this rule can never drift out of step with the others.
// The database mirror of this list is public.is_staff(); if you change one,
// change the other. (Clients never appear in ROLES at all - the portal is
// gated separately - so STAFF is simply every role except 'agent'.)
const STAFF = ['asc', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin']
 
// For each permission, the set of roles that have it.
const MATRIX = {
  'dashboard': ['asc', 'support', 'certification', 'quality', 'marketing', 'admin'],
  'weekly_sync': ['asc', 'support', 'certification', 'quality', 'marketing', 'admin'],
  'service_performance_scorecard': ['agent'],
  // Quality Audit isn't on the roles sheet — left as-is. Confirm whether the new
  // "quality" role should be added here (and to is_qa_auditor() in Supabase).
  'quality_audit': ['certification', 'admin'],
  'quality_audit.enter_audits': ['certification', 'admin'],
  'quality_audit.view_own': ['certification', 'admin'],
  // Call QA (AI) and the Quality page. STAFF ONLY — no agent.
  //
  // 2026-08-30: an agent signed in and got the full Call QA portfolio, including
  // the Rubric, Settings and Import tabs. 'agent' had been on this key since it
  // was created, and this ONE key gates four things: the /call-qa route, the
  // /quality route, and both sidebar links. Row security limited the call data
  // they could see to their own, so no other agent's calls leaked — but the page,
  // the rubric and the QA configuration were all reachable.
  //
  // Agents see their own scores on the Scorecard page instead. If they should
  // ever read their own call reviews, that needs its own agent-facing view and
  // its own key — not this one.
  'quality_audit.call_reviews': STAFF,
  // Agent self-reviews of a recorded call ("ICRs") — the agent's own page at
  // /my-call-reviews. Staff keep the assign/track view on /quality.
  'call_reviews.mine': ['agent', ...STAFF],
  'service_performance_scorecard.view_personal_scorecard': ['agent', 'admin'],
  'service_performance_scorecard.view_all_scorecards': ['asc', 'certification', 'quality', 'marketing', 'admin'],
  'service_performance_scorecard.edit_scorecard': ['admin'],
  'chat.all': ['admin'],
  'chat.invited_channels_dms_only': ['agent', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  'chat.create_channels': ['admin'],
  'chat.create_dms': ['asc', 'certification', 'quality', 'marketing', 'admin'],
  'hiring.all': ['certification', 'admin'],
  'hiring.view_stage_only': ['marketing', 'admin'],
  // Sales pipeline: everyone except agents and clients (Becky, 2026-08-30).
  // DB mirror: public.is_staff(), via can_see_sales_pipeline().
  'sales.all': STAFF,
  'sales.view_only': STAFF,
  // Website chat inbox (opsiscx.com). Same audience as Sales, since a website
  // visitor is a prospect. 'web_chat.reply' also includes support so someone can
  // cover chat without seeing the rest of the sales pipeline — drop it if chat
  // should stay purely sales.
  //
  // NOTE: the database gate on web_conversations / web_messages is
  // can_see_sales_pipeline() AND NOT is_portal_client(), the same as deals. If a
  // role is granted 'web_chat' here but excluded by that gate, the page renders
  // and the queries come back empty. Keep the two in step.
  // certification added 2026-09-03 (task "Bre needs Web Chat", Breanna Reynolds is
  // certification). The DB gate is is_staff(), which already includes it.
  'web_chat.all': ['marketing', 'admin', 'certification'],
  'web_chat.reply': ['marketing', 'admin', 'support', 'certification'],
  'certifications.all': ['certification', 'admin'],
  'certifications.builder': ['certification', 'admin'],
  // certification is here so course authors can take (and preview) their own
  // quizzes end-to-end, exactly as an agent would see them.
  'certifications.assigned_to_complete': ['agent', 'asc', 'support', 'quality', 'marketing', 'sales', 'certification', 'admin'],
  'certifications.view_personal_score_and_content_assigned': ['agent', 'asc', 'support', 'quality', 'marketing', 'sales', 'admin'],
  'certifications.view_content_and_scores_only_of_agents': ['asc', 'quality', 'marketing', 'admin'],
  'schedule.all': ['admin'],
  'schedule.create_schedules': ['admin'],
  'schedule.view_only_projects_assigned_to': ['asc', 'certification', 'quality', 'admin'],
  // Insights limited to schedules the person is assigned to (audience membership).
  'schedule.view_insights_assigned': ['asc', 'certification', 'admin'],
  // No release times or rolling-window lock: schedules/intervals on their
  // assigned schedules are ALWAYS fully available. Only agents are locked
  // to the 14-day rolling release window (and cert-gated).
  'schedule.no_release_times': ['asc', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  'schedule.ability_to_assign_intervals_to_agents': ['asc', 'certification', 'admin'],
  'schedule.accept_and_release_intervals_on_an_assigned_schedule': ['agent', 'asc', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  'schedule.ability_to_assign_agents_to_schedules': ['certification', 'admin'],
  'schedule.view_my_schedule': ['agent', 'asc', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  // Not on the roles sheet — left as-is.
  'schedule.view_all_schedules': ['certification', 'admin'],
  'reporting': ['asc', 'certification', 'quality', 'marketing', 'admin'],
  'people_and_tags.view_only': ['asc', 'quality', 'certification', 'admin'],
  'people_and_tags.edit': ['certification', 'admin'],
  // Deleting a tag is destructive (it can affect certification assignments), so
  // it's kept strictly at the admin level.
  'people_and_tags.delete': ['admin'],
  'clients.view_only': ['certification', 'quality', 'marketing', 'admin'],
  'clients.edit': ['admin'],
  'positions.view_only': ['admin'],
  'positions.edit': ['admin'],
  'project_management.all': ['admin'],
  'project_management.create_projects': ['certification', 'quality', 'marketing', 'admin'],
  'project_management.add_tasks_to_projects_assigned_to': ['asc', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  // Tokens / rewards — every employee has a wallet and can redeem; awarding is
  // budget-limited to managers (enforced in Tokens.jsx + SECURITY DEFINER RPCs),
  // and the Awards Log (ledger) is manager-only.
  'tokens': ['agent', 'asc', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  'tokens.ledger': ['asc', 'certification', 'quality', 'marketing', 'admin'],
  // Coaching — agents book sessions with their ASC; ASCs/admins manage. (Agent
  // vs ASC vs admin behavior is decided inside Coaching.jsx by role.)
  // quality = read-only "All sessions" oversight view inside Coaching.jsx.
  'coaching': ['agent', 'asc', 'quality', 'admin'],
  // Meetings (notetaker captures + summaries) — all staff EXCEPT agents; clients
  // never see the sidebar at all. Row visibility inside is governed by RLS.
  'meetings': ['asc', 'support', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  // Who's On (live check-ins + team presence) — everyone EXCEPT agents, support
  // (and clients, who have no sidebar). Also read by LiveStatus.jsx internally.
  'live_status': ['asc', 'certification', 'quality', 'marketing', 'sales', 'admin'],
  // Polls & Surveys (2026-12-03). Everyone can open the page to answer what's sent to them;
  // building/sending is staff only. DB mirror: forms_insert policy uses is_staff().
  'forms': ['agent', ...STAFF],
  'forms.manage': STAFF,
}
// ============================================================
// SELF-SERVICE PERMISSIONS (2026-10-29)
// When the database has the new roles system (access_roles / my_permissions()), every check
// below reads the person's REAL checkboxes and project/client scopes from the database.
// When it doesn't (a database that hasn't been switched over yet), it falls back to the
// fixed MATRIX above — so this file is safe on both, and nothing changes until switched.
// ============================================================

// Old rule → new checkbox(es). Having ANY of the listed checkboxes passes the old rule.
export const LEGACY_MAP = {
  'forms': ['forms.view', 'forms.manage'], 'forms.manage': ['forms.manage'],   // 12/8 Polls & Surveys boxes
  'dashboard': ['reporting.view'],
  'weekly_sync': ['reporting.view'],
  'service_performance_scorecard': ['home.view'],
  'quality_audit': ['qa.create'],
  'quality_audit.enter_audits': ['qa.create'],
  'quality_audit.view_own': ['qa.view'],
  'quality_audit.call_reviews': ['qa.view'],
  'call_reviews.mine': ['home.view'],
  'service_performance_scorecard.view_personal_scorecard': ['home.view'],
  'service_performance_scorecard.view_all_scorecards': ['qa.view'],
  'service_performance_scorecard.edit_scorecard': ['qa.rubric', 'qa.settings'],
  'chat.all': ['chat.moderate'],
  'chat.invited_channels_dms_only': ['chat.view'],
  'chat.create_channels': ['chat.create'],
  'chat.create_dms': ['chat.dm_create', 'chat.group_dm_create'],
  'hiring.all': ['hiring.move', 'hiring.update', 'hiring.hold', 'hiring.message', 'hiring.tasks', 'hiring.onboard', 'hiring.approve'],
  'hiring.view_stage_only': ['hiring.view'],
  'sales.all': ['sales.edit'],
  'sales.view_only': ['sales.view'],
  'web_chat.all': ['webchat.view', 'webchat.inbox', 'webchat.gaps', 'webchat.knowledge', 'webchat.live_switch', 'webchat.go_on_chat'],   // 12/8: was sales.edit by mistake
  'web_chat.reply': ['webchat.view', 'webchat.inbox', 'webchat.go_on_chat'],
  'certifications.all': ['learning.cert_edit', 'learning.cert_delete', 'learning.assign', 'learning.records'],
  'certifications.builder': ['learning.course_create', 'learning.course_edit', 'learning.course_quiz', 'learning.course_publish', 'learning.course_delete'],
  'certifications.assigned_to_complete': ['learning.view'],
  'certifications.view_personal_score_and_content_assigned': ['learning.view'],
  'certifications.view_content_and_scores_only_of_agents': ['learning.records'],
  'schedule.all': ['schedule.insights_all'],
  'schedule.create_schedules': ['schedule.create'],
  'schedule.view_only_projects_assigned_to': ['schedule.view'],
  'schedule.view_insights_assigned': ['schedule.insights'],
  'schedule.no_release_times': ['schedule.no_release'],
  'schedule.ability_to_assign_intervals_to_agents': ['schedule.assign'],
  'schedule.accept_and_release_intervals_on_an_assigned_schedule': ['schedule.view'],
  'schedule.ability_to_assign_agents_to_schedules': ['schedule.audience'],
  'schedule.view_my_schedule': ['schedule.view'],
  'schedule.view_all_schedules': ['schedule.view_all'],
  'reporting': ['reporting.view'],
  'people_and_tags.view_only': ['people.edit'],
  'people_and_tags.edit': ['people.edit'],
  'people_and_tags.delete': ['people.delete'],
  'clients.view_only': ['clients.view'],
  'clients.edit': ['clients.edit'],
  'positions.view_only': ['settings.positions'],
  'positions.edit': ['positions.edit'],
  'project_management.all': ['projects.create', 'projects.edit', 'projects.archive'],
  'project_management.create_projects': ['projects.create'],
  'project_management.add_tasks_to_projects_assigned_to': ['tasks.create'],
  'tokens': ['rewards.view'],
  'tokens.ledger': ['rewards.ledger'],
  'coaching': ['coaching.view'],
  'meetings': ['meetings.view'],
  'live_status': ['schedule.tab_whos_on'],
}

// key -> { all: bool, projects: Set, clients: Set }   (null = new system not available)
let _perms = null
let _isOwner = false
export async function loadPermissions(supabase) {
  try {
    const { data, error } = await supabase.rpc('my_permissions')
    if (error) { _perms = null; return false }          // not switched over → fixed rules
    const map = new Map()
    for (const r of data || []) map.set(r.perm_key, { all: !!r.all_access, projects: new Set(r.project_ids || []), clients: new Set(r.client_ids || []) })
    _perms = map
    const { data: own } = await supabase.rpc('is_access_owner')
    _isOwner = !!own
    return true
  } catch { _perms = null; return false }
}
export function clearPermissions() { _perms = null; _isOwner = false; _clientViewer = false }
// Opsis-side boxes (Brittney 12/3): client logins in their own portal aren't governed by Opsis CX's checkboxes
// (their portal has its own "who can see it" settings), so for them these always pass. Old system on → pass.
let _clientViewer = false
export function setPermClientViewer(v) { _clientViewer = !!v }
export function opsPerm(key) {
  if (_perms === null || _isOwner || _clientViewer) return true
  return hasPerm(key)
}
export const usingNewPermissions = () => _perms !== null
// Old rule with the profile's admin flag as a shortcut — only when the new system is off (12/4: no admin shortcut in the new system)
export const canOld = (isAdmin, role, perm) => (_perms !== null ? can(role, perm) : (!!isAdmin || can(role, perm)))
export const isAccessOwner = () => _isOwner

// NEW: hasPerm('reporting.view')                 → can they view reports anywhere?
//      hasPerm('reporting.view', projectOrClient) → for THAT project/client?
export function hasPerm(key, scopeId) {
  if (_perms === null) return false
  if (_isOwner) return true
  const p = _perms.get(key)
  if (!p) return false
  if (!scopeId || p.all) return true
  return p.projects.has(scopeId) || p.clients.has(scopeId)
}
// Which projects/clients a checkbox covers — for project pickers inside modules.
// Returns { all: true } or { all: false, projects: [...], clients: [...] } (empty = none).
export function permScope(key) {
  if (_perms === null || _isOwner) return { all: _perms !== null || false, projects: [], clients: [] }
  const p = _perms.get(key)
  if (!p) return { all: false, projects: [], clients: [] }
  return { all: p.all, projects: [...p.projects], clients: [...p.clients] }
}

// can(role, "schedule.create_schedules") -> boolean   (old rule names keep working)
export function can(role, perm) {
  if (_perms !== null) return (LEGACY_MAP[perm] || []).some(k => hasPerm(k))
  const r = String(role || '').trim().toLowerCase()
  if (r === 'admin') return true            // admin always passes
  const allowed = MATRIX[perm]
  if (!allowed) return false
  return allowed.includes(r)
}
// Convenience: does this role have ANY capability under a page prefix?
// Used for nav gating (show the page if they can do anything on it).
export function canAny(role, pagePrefix) {
  if (_perms !== null) return Object.keys(LEGACY_MAP).some(k => (k === pagePrefix || k.startsWith(pagePrefix + '.')) && can(role, k))
  const r = String(role || '').trim().toLowerCase()
  if (r === 'admin') return true
  return Object.keys(MATRIX).some(k => (k === pagePrefix || k.startsWith(pagePrefix + ".")) && MATRIX[k].includes(r))
}
export const ALL_PERMS = Object.keys(MATRIX)
