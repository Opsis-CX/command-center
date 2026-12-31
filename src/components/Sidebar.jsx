import { useState, useEffect, Fragment } from 'react'
import { useWorkspaceTabs } from '../lib/workspaceTabs'
import { useBranding, logoFor, useIsDark } from '../lib/branding'
import NavIcon from './NavIcon'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useUnread } from '../lib/unread'
import { supabase } from '../lib/supabase'
import { canAny, hasPerm, usingNewPermissions } from '../lib/permissions'
import { useSocialAccess } from '../lib/socialAccess'
import { useDriveAccess } from '../lib/driveAccess'
import { useCedarParkAccess } from '../lib/cedarParkAccess'
import { useAgentHub } from '../lib/agentHub'
import { usePayReview } from '../lib/payReview'
import { useBroccoliAccess } from '../lib/broccoliAccess'
import { useTurriApprover } from '../lib/turriAccess'
import { useRsnAccess } from '../lib/rsnAccess'
import { useFinanceAccess } from '../lib/financeAccess'
import { isPortalStaff } from './PortalMenu'
// Sidebar navigation, organized into labelled GROUPS.
//
// NAV = [ { group: 'Main', items: [ ...items ] }, ... ]
//
// Each item is one of:
//   - { type: 'link',    to, label, ic, end?, perm }
//       → a single top-level link.
//   - { type: 'section', key, label, ic, children: [{ to, label, perm, end? }] }
//       → a clickable header that expands/collapses its children.
//
// `perm` is a page-key; a person only sees an item if their role has any
// capability under that key (perm: null = visible to everyone). Three perm keys
// are special-cased in permOk() below: '__rsn' (DB-gated RSN access),
// '__admin' (admins/owners only) and '__caller' (anyone allowed to place calls —
// everyone except agents, clients and CSRs; matches canPlaceCalls in App.jsx and
// can_place_calls() in the database). A section is hidden when none of its
// children are visible, and a GROUP is hidden automatically when none of its
// items are visible — so you never see an empty header. Order in this array =
// order shown.
//
// ONE shared ordering for everyone (Becky's Aug 2026 sidebar map). Everybody
// sees the same sequence; the perm gates hide whatever a given role can't access
// (so agents simply see fewer items in the same order). NAV_DEFAULT and
// NAV_ADMIN both point at NAV_MAIN — kept as two names so the two orders can be
// split again later without touching the component.

const NAV_MAIN = [
  {
    group: '',
    items: [
      // Top of the menu (2026-11-04): My Profile → My Tools → Dashboard.
      // Opsis Weekly's content now lives on My Profile (quote, spotlight, updates, my week).
      {
        type: 'section', key: 'my-tools', label: 'My Tools', ic: '🧰',
        children: [
          { to: '/notes', label: 'My Notes', perm: null },
          { to: '/calendar', label: 'Calendar', perm: null },
        ],
      },
      { type: 'link', to: '/', label: 'Dashboard', ic: '📊', perm: 'dashboard', end: true }, // managers only (perm-gated)
      {
        type: 'section', key: 'schedule', label: 'Schedule', ic: '◷',
        children: [
          { to: '/schedule', label: 'Schedule', perm: 'schedule.view_my_schedule' },
          { to: '/schedule-builder', label: 'Schedule builder', perm: 'schedule.create_schedules' },
          { to: '/insights', label: 'Schedule insights', perm: 'schedule.view_insights_assigned' },
          { to: '/workforce', label: 'Workforce (WFM)', perm: '__caller' }, // Erlang C forecasting + capacity planning (2026-11-09); data gated by is_staff()
          { to: '/whos-on', label: 'Live Dashboard', perm: 'live_status' },
          { to: '/time', label: 'Time', perm: '__admin' }, // TimeAdmin is admin-only (it renders "This page is for admins" otherwise)
        ],
      },
      { type: 'link', to: '/chat', label: 'Chat', ic: '💬', perm: 'chat' },
      // Web Chat sits top-level: it is a live queue with someone waiting on the
      // other end, so it should be one tap.
      { type: 'link', to: '/web-chat', label: 'Web Chat', ic: '🌐', perm: 'web_chat' },
      // Calling (2026-10-15). Phone = click-to-call team directory (not agents).
      // Dialer = agent calling workspace (callers, plus agents assigned to a campaign).
      // Campaigns = build/run outbound campaigns (not agents). Numbers are never shown.
      {
        type: 'section', key: 'calling', label: 'Calling', ic: '📞',
        children: [
          { to: '/dialer', label: 'Dialer', perm: '__dialer' },
          { to: '/phone', label: 'Phone', perm: '__caller' },
          { to: '/campaigns', label: 'Campaigns', perm: '__caller' },
          { to: '/ai-speed-to-lead', label: 'AI Speed to Lead', perm: '__caller' }, // AI agent calls new leads in seconds (2026-11-09)
          { to: '/inbound', label: 'Inbound', perm: '__caller' },
        ],
      },
      { type: 'link', to: '/projects', label: 'Project Management', ic: '🗂️', perm: 'project_management' },
      { type: 'link', to: '/drive', label: 'Team Drive', ic: '📁', perm: '__drive' }, // 2026-12-18 — internal file + doc sharing, staff only
      { type: 'link', to: '/scorecard', label: 'Scorecard', ic: '🎯', perm: 'service_performance_scorecard' },
      { type: 'link', to: '/knowledge', label: 'Knowledge Base', ic: '📚', perm: null },
      { type: 'link', to: '/forms', label: 'Polls & Surveys', ic: '🗳️', perm: 'forms' }, // 2026-12-03 — everyone answers; staff build
      { type: 'link', to: '/social', label: 'Social', ic: '📣', perm: '__social' }, // 2026-12-03 — schedule Facebook + Instagram posts per brand
      { type: 'link', to: '/coaching', label: 'Coaching', ic: '🎧', perm: 'coaching' },
      { type: 'link', to: '/call-qa', label: 'Call QA (AI)', ic: '🤖', perm: 'quality_audit.call_reviews' },
      { type: 'link', to: '/tokens', label: 'Tokens', ic: '🎟️', perm: 'tokens' },
      { type: 'link', to: '/help', label: 'Help Center', ic: '🛟', perm: null },
      { type: 'link', to: '/turri-requests', label: 'Turri requests', ic: '🪼', perm: '__turri' },
      // 12/7: Get to Know You lives on each profile now; its tab is hidden (the page still exists). People browse everyone in the Directory (profile menu).
      {
        type: 'section', key: 'reporting', label: 'Reporting', ic: '📈',
        children: [
          { to: '/reporting', label: 'Reporting hub', perm: 'reporting' },
          { to: '/reporting/hourly', label: 'Hourly', perm: 'reporting' },
          { to: '/business-reviews', label: 'Business reviews', perm: '__admin' }, // WBR/MBR/QBR/Annual for Opsis CX (Becky 11/19)
          { to: '/broccoli-imports', label: 'Broccoli imports', perm: '__broccoli' }, // load Broccoli exports + match to Acumatica (Becky 12/7); admins + broccoli_users
        ],
      },
      {
        type: 'section', key: 'certifications', label: 'Certifications', ic: '✦',
        children: [
          { to: '/certifications', label: 'Certifications', perm: 'certifications.all' },
          { to: '/my-certifications', label: 'My certifications', perm: 'certifications.view_personal_score_and_content_assigned' },
          { to: '/courses', label: 'Course builder', perm: 'certifications.builder' },
          { to: '/my-courses', label: 'My courses', perm: 'certifications.assigned_to_complete' },
        ],
      },
      { type: 'link', to: '/hiring', label: 'Hiring', ic: '🧲', perm: 'hiring' },
      { type: 'link', to: '/sales', label: 'Sales', ic: '📊', perm: 'sales' },
      { type: 'link', to: '/intake', label: 'Client Intake Hub', ic: '🧭', perm: '__admin' }, // Becky 12/9 — sellable; new system uses intake.view/intake.manage
      { type: 'link', to: '/rsn', label: 'RSN Pipeline', ic: '🔗', perm: '__rsn' },
      { type: 'link', to: '/quality', label: 'Quality', ic: '✅', perm: 'quality_audit.call_reviews' },
      { type: 'link', to: '/live-listen', label: 'Live Listen', ic: '🎧', perm: 'quality_audit.call_reviews' }, // 12/16 Five9 silent monitor + live audit
      { type: 'link', to: '/meetings', label: 'Meetings', ic: '🎙️', perm: 'meetings' },
      { type: 'link', to: '/finance', label: 'Finance', ic: '💰', perm: '__finance' },                    // Admins and Owners only (enforced by the database)
      { type: 'link', to: '/submit-purchase', label: 'Submit a purchase', ic: '🧾', perm: '__finance_submit' }, // roles owners choose, plus Admins and Owners
      { type: 'link', to: '/mileage', label: 'Mileage', ic: '🚗', perm: '__finance_submit' }, // 12/30 Start / End drive
      {
        // Configuration: how Command Center works, who can access things, how the organization is structured
        type: 'section', key: 'backend', label: 'Configuration', ic: '⚙',
        children: [
          { to: '/people', label: 'People & tags', perm: 'people_and_tags.view_only' },
          { to: '/clients', label: 'Clients', perm: 'clients.view_only' },
          { to: '/positions', label: 'Positions', perm: 'positions.view_only' },
          { to: '/branding', label: 'Branding', perm: '__admin' },          // company logo + colors
          { to: '/dashboard-settings', label: 'Dashboard', perm: '__admin' }, // what counts toward fill rate, colors, default range
          { to: '/schedule-settings', label: 'Schedule', perm: '__admin' },   // schedule colors, layout, custom views
          { to: '/schedule-rules', label: 'Schedule rules', perm: '__admin' }, // release, waves, weekly cap, commitment lock, check-out
          { to: '/chat-support', label: 'Chat support lines', perm: '__admin' }, // agents message project support teams instead of DMs
          { to: '/integrations', label: 'Integrations', perm: '__admin' },  // connect Five9, BigQuery, HubSpot, phone systems… (keys kept in Vault)
          { to: '/alerts', label: 'Alerts', perm: '__admin' },              // nudges + open-interval alerts: wording, cooldowns, automatic
          { to: '/roles', label: 'Access & Permissions', perm: '__admin' }, // admins/owners only
          { to: '/service-account', label: 'Service account', perm: '__admin' }, // the account automated posts use (Turri)
        ],
      },
      {
        // Backend: the information, content and processes that power Command Center (2026-11-04)
        type: 'section', key: 'content-backend', label: 'Backend', ic: '🗄️',
        children: [
          { to: '/updates', label: 'Updates', perm: '__updates_post' },    // posting/managing; everyone still READS updates on Opsis Weekly, their profile and links
          { to: '/backend/quotes', label: 'Daily Quotes', perm: '__admin' },
          { to: '/backend/spotlight', label: 'Spotlight', perm: '__admin' },
          { to: '/sms-consents', label: 'SMS Consent', perm: '__admin' },   // agent text opt-in report (admins only)
          { to: '/survey', label: 'New Hire Survey', perm: '__admin' },     // results view; agents reach the form from their notification
        ],
      },
    ],
  },
]

// ONE PLATFORM menu (Becky's "Command Center + Portal merged" mockup, 11/24 — staging).
// Command Center pages and the client-portal pages live in one menu. Portal pages open
// inside Command Center at /w/<page> for the workspace picked at the top of the sidebar.
// tag = where the page came from: 'cc' Command Center, 'p' portal, 'b' in both today, 'n' new.
// Same perm keys as NAV_MAIN; '__portal' = Opsis staff who can open client portals.
// Schedule cleanup (Brittney 12/1): Staffing dashboard, Schedule insights, Who's On and Time are tabs on the
// Schedule page now (Staffing / Who's On / Time), so they're no longer separate menu items here.
const NAV_ONE = [
  { group: '', items: [
    { type: 'link', to: '/overview', label: 'Overview', ic: '📊', perm: 'dashboard', tag: 'n' },
    { type: 'link', to: '/my-phone', label: 'My phone', ic: '🎧', perm: '__phone', tag: 'b' },
    { type: 'link', to: '/w/insights', label: 'Insights', ic: '💡', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/overview', label: 'Client dashboard', ic: '🏠', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/reviews', label: 'Business reviews', ic: '🗓️', perm: '__portal', tag: 'b' },
  ] },
  { group: 'Performance', items: [
    // /w/csrs (Agents) is now the Agents tab on Scorecard (12/2).
    { type: 'link', to: '/w/calls', label: 'Call reviews', ic: '🎧', perm: '__portal', tag: 'p' },
    // 12/7 (Brittney): the "More client numbers" folder is gone — the six pages sit in the menu like GCo's portal.
    { type: 'link', to: '/w/brands', label: 'Brands', ic: '🏷️', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/cardcap', label: 'Card capture', ic: '💳', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/pricetalk', label: 'Price talk', ic: '💬', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/money', label: 'Revenue', ic: '💵', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/leadtime', label: 'Booking lead time', ic: '📅', perm: '__portal', tag: 'p' },
    // Scorecard merge (Brittney 12/2, staging): the old Scorecard is gone from this menu. Managers use the newer
    // CSR Scorecards (/w/csrs, "Agents"); agents get their own card here.
    // 12/2: Scorecard is a dropdown with My scorecard and Agents under it (Brittney).
    { type: 'section', key: 'scorecard', label: 'Scorecard', ic: '🎯', tag: 'cc', children: [
      { to: '/scorecard/mine', label: 'My scorecard', perm: 'service_performance_scorecard' },
      { to: '/scorecard/agents', label: 'Agents', perm: '__portal' },
    ] },
  ] },
  // 12/30 (Becky): Opsis CX agents' own coaching hub. '__hub_mine' = turned on for this agent, '__hub_staff' = coaches.
  { group: 'My coaching', items: [
    { type: 'link', to: '/my-coaching', label: 'Coaching home', ic: '🏠', perm: '__hub_mine', tag: 'cc', end: true },
    { type: 'link', to: '/my-coaching/scorecard', label: 'My scorecard', ic: '🎯', perm: '__hub_mine', tag: 'cc' },
    { type: 'link', to: '/my-coaching/calls', label: 'My calls', ic: '🎧', perm: '__hub_mine', tag: 'cc' },
    { type: 'link', to: '/my-coaching/sessions', label: 'My sessions', ic: '📅', perm: '__hub_mine', tag: 'cc' },
    { type: 'link', to: '/my-coaching/practice', label: 'Practice calls', ic: '🎙️', perm: '__hub_practice', tag: 'cc' },
    { type: 'link', to: '/my-coaching/redo', label: 'Redo calls', ic: '🔁', perm: '__hub_practice', tag: 'cc' },
    { type: 'link', to: '/my-coaching/ask', label: 'Ask my coach', ic: '💬', perm: '__hub_mine', tag: 'cc' },
    { type: 'link', to: '/my-coaching/wins', label: 'My wins', ic: '🏅', perm: '__hub_mine', tag: 'cc' },
  ] },
  { group: 'Quality & coaching', items: [
    { type: 'link', to: '/agent-coaching', label: 'Agent coaching hub', ic: '🏅', perm: '__hub_staff', tag: 'cc' },
    { type: 'link', to: '/call-qa', label: 'Call QA (AI)', ic: '🤖', perm: 'quality_audit.call_reviews', tag: 'b' },
    { type: 'link', to: '/w/quality', label: 'Weekly quality (preview)', ic: '⭐', perm: '__quality', tag: 'p' }, // 12/24 GM landing page: only Becky until Rob approves (quality_page_ok in the database)
    { type: 'link', to: '/w/trends', label: 'Call trends', ic: '📈', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/calib', label: 'Calibration', ic: '⚖️', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/hub', label: 'Coaching Hub', ic: '🏅', perm: '__portal', tag: 'b' },
    { type: 'link', to: '/w/coach', label: 'Coach view', ic: '🧭', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/coaching', label: 'Coaching', ic: '🎧', perm: 'coaching', tag: 'cc' },
    { type: 'link', to: '/w/practice', label: 'Practice calls', ic: '🎙️', perm: '__portal', tag: 'b' },
    { type: 'link', to: '/quality', label: 'Quality audits', ic: '✅', perm: 'quality_audit.call_reviews', tag: 'cc' },
    { type: 'link', to: '/live-listen', label: 'Live Listen', ic: '🎧', perm: 'quality_audit.call_reviews', tag: 'cc' },
    { type: 'section', key: 'certifications', label: 'Certifications', ic: '✦', tag: 'cc', children: [
      { to: '/certifications', label: 'Certifications', perm: 'certifications.all' },
      { to: '/my-certifications', label: 'My certifications', perm: 'certifications.view_personal_score_and_content_assigned' },
      { to: '/courses', label: 'Course builder', perm: 'certifications.builder' },
      { to: '/my-courses', label: 'My courses', perm: 'certifications.assigned_to_complete' },
    ] },
  ] },
  { group: 'Phone & AI', items: [
    { type: 'link', to: '/phone', label: 'Team directory', ic: '📞', perm: '__caller', tag: 'cc' },
    { type: 'link', to: '/dialer', label: 'Dialer', ic: '☎️', perm: '__dialer', tag: 'cc' },
    { type: 'link', to: '/campaigns', label: 'Campaigns', ic: '📣', perm: '__caller', tag: 'cc' },
    { type: 'link', to: '/inbound', label: 'Inbound', ic: '📥', perm: '__caller', tag: 'cc' },
    { type: 'link', to: '/w/phone', label: 'Phone stats', ic: '☎️', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/callbacks', label: 'Callbacks', ic: '↩️', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/cedar-park-availability', label: 'Cedar Park availability', ic: '🚪', perm: '__admin', tag: 'cc' }, // Becky 12/22: team + agents who passed the Cedar Park certification (cedarOk)
    { type: 'link', to: '/ai-speed-to-lead', label: 'AI Speed to Lead', ic: '⚡', perm: '__caller', tag: 'b' },
    { type: 'link', to: '/w/receptionist', label: 'AI CSR', ic: '🤖', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/web-chat', label: 'Web Chat', ic: '🌐', perm: 'web_chat', tag: 'cc' },
  ] },
  { group: 'Workforce', items: [
    { type: 'link', to: '/whos-on', label: 'Live Dashboard', ic: '🟢', perm: 'live_status', tag: 'cc' }, // 12/23 schedule + Five9 status + Overflow certified
    { type: 'link', to: '/schedule', label: 'Schedule', ic: '◷', perm: 'schedule.view_my_schedule', tag: 'cc' },
    { type: 'link', to: '/schedule-builder', label: 'Schedule builder', ic: '🧱', perm: 'schedule.create_schedules', tag: 'cc' },
    { type: 'link', to: '/workforce', label: 'Workforce (WFM)', ic: '📐', perm: '__wfm', tag: 'b' },
    { type: 'link', to: '/w/wallboard', label: 'Wallboard', ic: '🖥️', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/w/supervisor', label: 'Supervisor', ic: '👀', perm: '__portal', tag: 'p' },
  ] },
  { group: 'Team', items: [
    { type: 'link', to: '/chat', label: 'Chat', ic: '💬', perm: 'chat', tag: 'cc' },
    { type: 'link', to: '/calendar', label: 'Calendar', ic: '📅', perm: null, tag: 'cc' }, // back in the sidebar under Chat (Becky 12/9)
    { type: 'link', to: '/knowledge', label: 'Knowledge base', ic: '📚', perm: null, tag: 'b' },
    { type: 'link', to: '/forms', label: 'Polls & Surveys', ic: '🗳️', perm: 'forms', tag: 'cc' }, // from live 12/3
    { type: 'link', to: '/social', label: 'Social', ic: '📣', perm: '__social', tag: 'cc' }, // from live 12/3 — admins + social_users
    { type: 'link', to: '/projects', label: 'Projects', ic: '🗂️', perm: 'project_management', tag: 'cc' },
    { type: 'link', to: '/drive', label: 'Team Drive', ic: '📁', perm: '__drive', tag: 'cc' }, // 2026-12-18 — staff only
    { type: 'link', to: '/w/tasks', label: 'Client follow-up tasks', ic: '✅', perm: '__portal', tag: 'p' },
    { type: 'link', to: '/hiring', label: 'Hiring', ic: '🧲', perm: 'hiring', tag: 'cc' },
    { type: 'link', to: '/meetings', label: 'Meetings', ic: '🎙️', perm: 'meetings', tag: 'cc' },
    { type: 'link', to: '/my-invoices', label: 'My invoices', ic: '🧾', perm: '__pay_mine', tag: 'cc' }, // 12/31 agents review last week's invoice
    { type: 'link', to: '/tokens', label: 'Tokens', ic: '🪙', perm: 'tokens', tag: 'cc' },
    { type: 'link', to: '/get-to-know-you', label: 'Get to Know You', ic: '👋', perm: null, tag: 'cc' },
    { type: 'link', to: '/help', label: 'Help Center', ic: '❓', perm: null, tag: 'cc' },
    { type: 'link', to: '/turri-requests', label: 'Turri requests', ic: '🪼', perm: '__turri', tag: 'cc' }, // what people asked Turri to change, waiting on Brittney/Becky/Corinne (12/8)
    { type: 'section', key: 'business', label: 'Business', ic: '💼', tag: 'cc', children: [
      { to: '/sales', label: 'Sales', perm: 'sales' },
      { to: '/rsn', label: 'RSN Pipeline', perm: '__rsn' },
      { to: '/intake', label: 'Client Intake Hub', perm: '__admin' }, // Becky 12/9 — sellable module (locked for client workspaces until bought)
      { to: '/finance', label: 'Finance', perm: '__finance' },
      { to: '/submit-purchase', label: 'Submit a purchase', perm: '__finance_submit' },
      { to: '/mileage', label: 'Mileage', perm: '__finance_submit' },
    ] },
  ] },
  { group: 'Reporting', items: [
    { type: 'link', to: '/reporting', label: 'Reporting hub', ic: '📈', perm: 'reporting', tag: 'b' },
    { type: 'link', to: '/reporting/hourly', label: 'Hourly', ic: '🕐', perm: 'reporting', tag: 'cc' },
    { type: 'link', to: '/broccoli-imports', label: 'Broccoli imports', ic: '🥦', perm: '__broccoli', tag: 'cc' }, // dropped at go-live; back 12/9 (admins + broccoli_users)
    { type: 'link', to: '/w/reporting', label: 'Client reports', ic: '📑', perm: '__portal', tag: 'p' },
  ] },
]
const TAGS = { cc: ['CC', 'Command Center'], p: ['P', 'Client portal'], b: ['Both', 'In both today'], n: ['New', 'New'] }
// Menu grouped by where each page came from (Brittney 11/27): New, Command Center, Both, Portal — each label
// only with its own kind. Pages keep their order inside a group.
const TAG_GROUPS = [['n', 'New'], ['cc', 'Command Center'], ['b', 'In both'], ['p', 'Client portal']]
const NAV_ONE_BY_TAG = TAG_GROUPS.map(([t, label]) => ({ group: label, items: NAV_ONE.flatMap(g => g.items.filter(it => it.tag === t)) })).filter(g => g.items.length)
// One-platform menu is on by default on staging; Settings → "Classic menu" switches back (per browser).
// ---- Sidebar menu editor (Brittney 12/1) -----------------------------------------------------------------
// Admins arrange the one-platform sidebar in Admin settings → Configuration → Sidebar menu. The saved layout only
// says WHERE pages go and what they're called; which pages exist (and who may see each one) still comes from
// NAV_ONE + permissions, so a page someone can't open never shows, wherever it sits. New pages added later that
// aren't in the saved layout yet show at the bottom under "More", so nothing gets lost.
export const NAV_CATALOG = (() => {
  const m = {}
  for (const g of NAV_ONE) for (const it of g.items) {
    if (it.type === 'link') m[it.to] = { to: it.to, label: it.label, ic: it.ic, perm: it.perm, tag: it.tag, end: it.end }
    else for (const c of it.children) m[c.to] = { to: c.to, label: c.label, ic: it.ic, perm: c.perm, tag: it.tag, from: it.label }
  }
  return m
})()
const navSlug = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x'
export const NAV_DEFAULT_LAYOUT = {
  groups: NAV_ONE_BY_TAG.map(g => ({
    id: 'g-' + navSlug(g.group), label: g.group,
    items: g.items.map(it => it.type === 'link' ? { id: it.to } : { id: 'sec-' + it.key, label: it.label, ic: it.ic, children: it.children.map(c => ({ id: c.to })) }),
  })),
  hidden: [],
}
// off (12/3): tabs turned off for the workspace (Admin settings → Tools & plans) — hidden like layout-hidden pages.
export function layoutToNav(layout, off) {
  const L = layout && Array.isArray(layout.groups) ? layout : NAV_DEFAULT_LAYOUT
  const hidden = new Set([...(L.hidden || []), ...(off || [])])
  const used = new Set()
  const leaf = (x) => {
    const c = NAV_CATALOG[x.id]
    if (!c) return null
    used.add(x.id)
    return hidden.has(x.id) ? null : { ...c, label: x.label || c.label }
  }
  const groups = L.groups.map(g => ({
    group: g.label || '',
    items: (g.items || []).flatMap(it => {
      // a dropdown (sec-… id, not a page) — a header that opens its pages
      if (Array.isArray(it.children) && !NAV_CATALOG[it.id]) return [{ type: 'section', key: it.id, label: it.label || 'Menu', ic: it.ic || '📁', children: it.children.map(leaf).filter(Boolean) }]
      // 12/8: a page with sub tabs under it. If the page itself is hidden, its sub tabs show as their own tabs.
      const l = leaf(it)
      const subs = Array.isArray(it.children) ? it.children.map(leaf).filter(Boolean) : []
      if (!l) return subs.map(x => ({ type: 'link', ...x }))
      return [subs.length ? { type: 'link', ...l, subs } : { type: 'link', ...l }]
    }),
  }))
  const rest = Object.keys(NAV_CATALOG).filter(k => !used.has(k) && !hidden.has(k))
  if (rest.length) groups.push({ group: 'More', items: rest.map(k => ({ type: 'link', ...NAV_CATALOG[k] })) })
  return groups
}
let _navLayout = { layout: null, updated_at: null, updated_by: null, loaded: false }
export function useNavLayout() {
  const [st, setSt] = useState(_navLayout)
  useEffect(() => {
    let on = true
    const load = () => supabase.rpc('nav_layout_get').then(({ data, error }) => {
      _navLayout = { layout: error ? null : (data?.layout || null), updated_at: data?.updated_at || null, updated_by: data?.updated_by || null, loaded: true }
      if (on) setSt(_navLayout)
    })
    if (!_navLayout.loaded) load()
    const h = () => load()
    window.addEventListener('cc-nav-layout', h)
    return () => { on = false; window.removeEventListener('cc-nav-layout', h) }
  }, [])
  return st
}

// Classic menu retired (Brittney 12/8): everyone is on the one-platform menu. Kept as a hook so callers don't change.
export function useOneMenu() {
  useEffect(() => { try { localStorage.removeItem('cc_classic_nav') } catch { /* ignore */ } }, [])
  return [true, () => {}]
}
const NAV_DEFAULT = NAV_MAIN
const NAV_ADMIN = NAV_MAIN
// Roles that can NOT place calls. Keep in step with NO_CALL_ROLES in App.jsx and
// public.can_place_calls() in the database.
const NO_CALL_ROLES = ['agent', 'client', 'csr']
// Turn a stored role string ("asc,marketing") into a readable label
// ("ASC & Marketing"). A single role passes through unchanged; unknown keys are
// Title-Cased as a safe fallback.
const ROLE_LABELS = {
  owner: 'Owner', admin: 'Admin', agent: 'Agent', client: 'Client',
  support: 'Support', certification: 'Certification', quality: 'Quality',
  sales: 'Sales', asc: 'ASC', marketing: 'Marketing',
  reviewer: 'App Reviewer', qa_reviewer: 'QA Reviewer',
}
export function formatRole(raw) {
  const parts = String(raw || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!parts.length) return 'Agent'
  return parts
    .map(p => ROLE_LABELS[p] || p.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()))
    .join(' & ')
}
// Pages this person can open (filled in by the sidebar on every render).
let _navIndex = []
export const getNavIndex = () => _navIndex
// 12/11 (Brittney): pages this person can NOT open, so search can say "No access" instead of "No results".
let _blockedIndex = []
export const getBlockedIndex = () => _blockedIndex

// Page → permission keys when the new roles system is on (moved to module scope 11/27 so Admin settings can use it).
export const NEW_PAGE_PERMS = {
  '/home': 'home.view', '/': ['dashboard.overview', 'dashboard.client'], '/overview': ['dashboard.overview', 'dashboard.client'], '/dashboard': ['dashboard.overview', 'dashboard.client'], '/updates': 'updates.create', '/weekly-sync': 'team.weekly_sync', '/goals': 'team.weekly_sync', '/eod': ['team.eod_submit', 'team.eod_view'], '/notes': 'notes.view', '/calendar': 'calendar.view',
  '/knowledge': 'kb.view', '/chat-support': 'chat.support_manage', '/chat-words': ['settings.chat_words', 'chat.words_manage'], '/integrations': ['settings.integrations', 'integrations.view'], '/time': 'schedule.tab_time', '/scorecard/mine': 'scorecard.tab_mine', '/scorecard/agents': 'scorecard.tab_agents', '/w/overview': 'client_dash.view', '/w/reviews': 'biz_review.view', '/w/wallboard': 'wallboard.view', '/w/supervisor': 'supervisor.view', '/w/trends': 'qa.trends_view', '/w/phone': 'phone_stats.view', '/w/leadtime': 'lead_time.view', '/w/brands': 'brands.view', '/w/callbacks': 'callbacks.view', '/w/cardcap': 'cardcap.view', '/quality': 'audits.view', '/live-listen': ['live_listen.use', 'audits.view'], '/whos-on': 'schedule.tab_whos_on', '/w/calls': 'callrev.view', '/w/calib': 'calib.view', '/w/practice': 'practice.view', '/w/receptionist': 'aicsr.view', '/coaching': 'coaching.view', '/w/hub': 'hub.view', '/w/coach': 'coachview.view', '/certifications': 'learning.page_certs', '/my-certifications': 'learning.page_mycerts', '/courses': 'learning.page_builder', '/my-courses': 'learning.page_mycourses', '/coaching/setup': ['coaching.setup', 'coaching.setup_edit'], '/coaching-hub/setup': ['hub.setup', 'hub.setup_edit'], '/coach-view/setup': ['coachview.setup', 'coachview.setup_edit'], '/learning/setup': ['learning.setup', 'learning.setup_edit'], '/ai-speed-to-lead': 's2l.view', '/ai-csr/setup': ['aicsr.setup', 'aicsr.setup_edit'], '/ai-speed-to-lead/setup': ['s2l.setup', 's2l.setup_edit'], '/call-qa/setup': ['callqa.setup', 'callqa.setup_edit'], '/practice/setup': ['practice.setup', 'practice.setup_edit'], '/quality/setup': ['quality.setup', 'quality.setup_edit'], '/call-reviews/setup': ['callrev.setup', 'callrev.setup_edit'], '/calibration/setup': ['calib.setup', 'calib.setup_edit'], '/w/pricetalk': 'pricetalk.view', '/w/money': 'revenue.view', '/price-talk/setup': ['pricetalk.setup', 'pricetalk.setup_edit'], '/revenue/setup': ['revenue.setup', 'revenue.setup_edit'], '/card-capture/setup': ['cardcap.setup', 'cardcap.setup_edit'], '/my-phone/setup': ['myphone.setup', 'myphone.setup_edit'], '/dialer/setup': ['dialer.setup', 'dialer.setup_edit'], '/campaigns/setup': ['campaigns.setup', 'campaigns.setup_edit'], '/inbound/setup': ['inbound.setup', 'inbound.setup_edit'], '/phone/setup': ['phonedir.setup', 'phonedir.setup_edit'], '/web-chat/setup': ['webchat.setup', 'webchat.setup_edit'], '/my-phone': 'myphone.view', '/dialer': 'dialer.view', '/campaigns': 'campaigns.view', '/inbound': 'inbound.view', '/phone': 'phonedir.view', '/web-chat': 'webchat.view', '/w/reporting': 'clientrpt.view', '/client-reports/setup': ['clientrpt.setup', 'clientrpt.setup_edit'], '/w/tasks': 'cftasks.view', '/tasks/setup': ['cftasks.setup', 'cftasks.setup_edit'], '/finance/setup': ['finance.setup', 'finance.setup_edit'], '/submit-purchase/setup': ['purchase.setup', 'purchase.setup_edit'], '/hiring/setup': ['hiring.setup', 'hiring.setup_edit'], '/hiring': 'hiring.view', '/reporting': 'reporting.view', '/reporting/hourly': 'hourly.view', '/reporting/setup': ['reporting.setup', 'reporting.setup_edit'], '/reporting/hourly/setup': ['hourly.setup', 'hourly.setup_edit'], '/sales': 'sales.view', '/sales-setup': ['sales.setup', 'sales.setup_edit'], '/social/setup': ['social.setup', 'social.setup_edit'], '/task-hours/setup': ['taskcap.setup', 'taskcap.setup_edit', 'taskcap.approve'], '/callbacks/setup': ['callbacks.setup', 'callbacks.setup_edit'], '/brands/setup': ['brands.setup', 'brands.setup_edit'], '/lead-time/setup': ['lead_time.setup', 'lead_time.setup_edit'], '/phone-stats/setup': ['phone_stats.setup', 'phone_stats.setup_edit'], '/call-trends/setup': ['qa.trends_setup', 'qa.trends_setup_edit'], '/schedule': ['schedule.tab_schedule', 'schedule.tab_my', 'schedule.tab_trade', 'schedule.tab_staffing', 'schedule.tab_whos_on', 'schedule.tab_time'], '/roles': ['admin.roles', 'admin.assign', 'admin.fence_view', 'admin.fence_edit', 'admin.ws_access_view', 'admin.ws_access_edit', 'pools.view', 'pools.members', 'tags.manage', 'tags.assign'], '/sms-consents': 'settings.sms_consent', '/branding': 'settings.branding', '/alerts': ['settings.alerts', 'alerts.nudges', 'alerts.open', 'alerts.audience'], '/dashboard-settings': 'admin.dashboard_settings', '/schedule-settings': ['settings.schedule_settings', 'schedule.settings_edit', 'schedule.views_manage', 'schedule.views_access'], '/schedule-rules': 'schedule.rules_view', '/backend/quotes': 'content.quotes', '/backend/spotlight': 'content.spotlight',
  '/service-account': 'settings.turri', '/survey': 'people.edit', '/finance': 'finance.view', '/submit-purchase': 'finance.create', '/mileage': 'finance.create',
  // 12/8 (Brittney): every tab needs a box to show. These used to show by job role, or to everyone.
  '/help': ['help.open', 'help.queue', 'help.reporting'], '/updates': ['updates.view', 'updates.create'], '/chat': 'chat.view',
  '/projects': ['tasks.view', 'projects.create', 'projects.edit'], '/people': ['settings.people', 'people.edit', 'people.create', 'people.delete'],
  '/clients': ['clients.view', 'settings.clients'], '/positions': ['settings.positions', 'positions.edit'], '/meetings': ['meetings.view', 'meetings.view_all'],
  '/tokens': 'rewards.view', '/forms': ['forms.view', 'forms.manage'], '/intake': ['intake.view', 'intake.manage'], '/exec-desk': ['exec.view', 'exec.manage'], '/workforce': 'workforce.view', '/w/insights': 'insights.view',
  '/scorecard': ['scorecard.tab_mine', 'scorecard.tab_agents'], '/get-to-know-you': 'profile.gtky_view_all',
  // '/cedar-park-availability' is left out on purpose: cp_form_ok() decides (team + certified agents), not a box
  '/business-reviews': 'biz_review.view', '/schedule-builder': 'schedule.create', '/call-qa': ['qa.view', 'callqa.view_all', 'callqa.tab_briefing', 'callqa.tab_dashboard', 'callqa.tab_overview', 'callqa.tab_scorecards', 'callqa.tab_humanai', 'callqa.tab_opportunities', 'callqa.tab_missed', 'callqa.tab_conversion', 'callqa.tab_bookings', 'callqa.tab_calls', 'callqa.tab_fails'],
}

export default function Sidebar({ open, onNavigate }) {
  const branding = useBranding()   // company logo (Configuration → Branding)
  const isDark = useIsDark()       // light mode → Logo, dark mode → Logo for dark
  const lineIcons = branding?.nav_icon_style === 'bw'   // "Line icons" option
  const { isAdmin, level, roles, user, signOut, appRole } = useAuth()
  const navigate = useNavigate()
  const { total: unreadTotal } = useUnread()
  const location = useLocation()
  // RSN pipeline is gated by a DB check (not the role matrix); null = still loading → hidden.
  const rsnOk = useRsnAccess()
  const socialOk = useSocialAccess() // '__social' = admins + social_users
  const driveOk = useDriveAccess() // '__drive' = staff only (no agents/clients)
  const cedarOk = useCedarParkAccess() // Cedar Park form: team + agents who passed its certification
  const pay = usePayReview() // '__pay_mine' = agent with an invoice they can see
  const hub = useAgentHub() // '__hub_mine' = agent with the coaching hub on, '__hub_staff' = coaches
  const broccoliOk = useBroccoliAccess() // '__broccoli' = admins + broccoli_users
  const turriOk = useTurriApprover() // '__turri' = Turri's approvers only
  // Finance links are gated by the database too: '__finance' = Admins/Owners, '__finance_submit' = roles allowed to submit purchases.
  const fin = useFinanceAccess()
  const isOwner = level >= 100 || (roles || []).includes('owner')
  // One place that answers "can this person see an item with this perm key?"
  //   '__rsn'    → DB-gated RSN access
  //   '__admin'  → admins/owners only (e.g. Roles & permissions)
  //   '__caller' → anyone allowed to place calls (not agents/clients/CSRs)
  //   '__dialer' → callers, plus agents assigned to at least one dialer campaign
  // Agents see the Dialer only once a manager puts them on a campaign.
  const [onCampaign, setOnCampaign] = useState(false)
  const [inQueue, setInQueue] = useState(false)   // takes calls on an inbound line → My phone
  useEffect(() => {
    if (!user?.id) return
    let active = true
    supabase.from('dial_campaign_agents').select('campaign_id').eq('profile_id', user.id).limit(1)
      .then(({ data }) => { if (active) setOnCampaign(!!(data && data.length)) })
    supabase.from('inbound_queue_members').select('line_id').eq('profile_id', user.id).limit(1)
      .then(({ data }) => { if (active) setInQueue(!!(data && data.length)) }, () => {})
    return () => { active = false }
  }, [user?.id])
  // Self-service permissions (2026-10-29): when the new roles system is on, pages that used to
  // be "everyone" or "admins only" follow the person's checkboxes too.

  const permOk = (p, to) => {
    // 12/8: My phone / Dialer also need them on an inbound line or dialer campaign (same rule as before), unless "phone.anytime".
    if (usingNewPermissions() && to === '/my-phone') return hasPerm('myphone.view') && (hasPerm('phone.anytime') || inQueue || onCampaign)
    if (usingNewPermissions() && to === '/dialer') return hasPerm('dialer.view') && (hasPerm('phone.anytime') || onCampaign)
    if (to === '/cedar-park-availability') return cedarOk === true
    if (to === '/scorecard/mine' && hub?.mine) return false // their scorecard is in My coaching, on the new score sheet
    if (usingNewPermissions() && NEW_PAGE_PERMS[to]) return [].concat(NEW_PAGE_PERMS[to]).some(k => hasPerm(k))
    return permOkOld(p)
  }
  const permOkOld = (p) =>
    p === '__rsn' ? rsnOk === true
    : p === '__social' ? socialOk === true
    : p === '__drive' ? driveOk === true
    : p === '__quality' ? user?.id === '2825c623-847e-4747-9234-ee5579f1afcb'
    : p === '__broccoli' ? broccoliOk === true
    : p === '__pay_mine' ? pay?.mine === true
    : p === '__hub_mine' ? hub?.mine === true
    : p === '__hub_practice' ? (hub?.mine === true && hub?.practice === true)
    : p === '__hub_staff' ? hub?.staff === true
    : p === '__turri' ? turriOk === true
    : p === '__finance' ? fin?.manager === true
    : p === '__finance_submit' ? fin?.submitter === true
    : p === '__admin' ? (isAdmin || isOwner)
    : p === '__eod' ? (isAdmin || isOwner || !String(appRole || '').toLowerCase().split(',').map(r => r.trim()).every(r => r === 'agent'))
    : p === '__updates_post' ? (isAdmin || isOwner || String(appRole || '').toLowerCase().split(',').map(r => r.trim()).some(r => ['admin', 'asc', 'certification'].includes(r)))
    : p === '__caller' ? !NO_CALL_ROLES.includes(appRole)
    : p === '__dialer' ? (!NO_CALL_ROLES.includes(appRole) || onCampaign)
    : p === '__portal' ? isPortalStaff(isAdmin, appRole)
    : p === '__wfm' ? (!NO_CALL_ROLES.includes(appRole) || isPortalStaff(isAdmin, appRole))
    : p === '__phone' ? (!NO_CALL_ROLES.includes(appRole) || onCampaign || inQueue)
    : (!p || canAny(appRole, p))
  // One shared ordering now; both names resolve to the same array.
  const [oneMenu] = useOneMenu()
  const navLayout = useNavLayout()
  const wsTabs = useWorkspaceTabs()
  const NAV = oneMenu ? layoutToNav(navLayout.layout, wsTabs.off) : (isAdmin || level >= 100 || (roles || []).includes('owner')) ? NAV_ADMIN : NAV_DEFAULT
  // Page origin labels retired (Brittney 12/8).
  const showTags = false
  const tagEl = (t) => (oneMenu && showTags && t && TAGS[t]) ? <span className={'nav-tag nav-tag-' + t} title={TAGS[t][1]}>{TAGS[t][0]}</span> : null
  // Show the person's real name. useAuth only gives us the auth user (email),
  // so pull full_name from their profile. Fall back to the email prefix only
  // if the profile has no name yet.
  const [fullName, setFullName] = useState(null)
  useEffect(() => {
    if (!user?.id) return
    let active = true
    supabase.from('profiles').select('full_name').eq('id', user.id).single()
      .then(({ data }) => { if (active && data?.full_name) setFullName(data.full_name) })
    return () => { active = false }
  }, [user?.id])
  const name = fullName || user?.email?.split('@')[0] || 'User'
  const initial = (name.trim()[0] || 'U').toUpperCase()
  // Theme toggle (System → Light → Dark)
  // Which collapsible sections are open. Several can be open at once.
  const [openSections, setOpenSections] = useState({})
  const toggleSection = (key) => setOpenSections(prev => ({ ...prev, [key]: !prev[key] }))
  // Auto-open whichever section contains the current page, so you're never
  // sitting on a page whose section is collapsed.
  useEffect(() => {
    const path = location.pathname
    setOpenSections(prev => {
      let next = prev
      for (const grp of NAV) {
        for (const item of grp.items) {
          const kids = item.type === 'section' ? item.children : (item.subs || [])
          const key = item.type === 'section' ? item.key : 'p:' + item.to
          if (kids.some(c => c.to === path) && !prev[key]) next = { ...next, [key]: true }
        }
      }
      return next
    })
  }, [location.pathname])
  // Collapsible groups (Brittney 12/1): click a group name to fold it. Remembered per browser; the group holding
  // the page you're on opens itself so you're never on a page you can't see in the menu.
  const [closedGroups, setClosedGroups] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('cc_nav_closed') || '[]')) } catch { return new Set() } })
  const flipGroup = (g) => setClosedGroups(prev => {
    const n = new Set(prev); if (n.has(g)) n.delete(g); else n.add(g)
    try { localStorage.setItem('cc_nav_closed', JSON.stringify([...n])) } catch { /* private window */ }
    return n
  })
  useEffect(() => {
    const path = location.pathname
    const here = NAV.find(grp => grp.items.some(it => it.to === path || (it.children || it.subs || []).some(c => c.to === path)))?.group
    if (here && closedGroups.has(here)) flipGroup(here)
  }, [location.pathname]) // eslint-disable-line react-hooks/exhaustive-deps
  // Is a single item visible to this person? Used to decide whether a group
  // header should render at all.
  const itemVisible = (item) => {
    if (item.type === 'link') return permOk(item.perm, item.to) || (item.subs || []).some(c => permOk(c.perm, c.to))
    return item.children.some(c => permOk(c.perm, c.to))
  }
  // Share this person's allowed pages with the universal search (so its "Pages" results
  // always match their menu exactly). 2026-10-30
  _navIndex = NAV.flatMap(grp => (grp.items || []).flatMap(item => item.type === 'link'
    ? [item, ...(item.subs || [])].filter(x => permOk(x.perm, x.to)).map(x => ({ label: x.label, to: x.to, ic: x.ic, group: grp.group || '' }))
    : (item.children || []).filter(c => permOk(c.perm, c.to)).map(c => ({ label: c.label, to: c.to, ic: c.ic || item.ic, group: item.label }))))
  {
    const okLabels = new Set(_navIndex.map(x => x.label.toLowerCase()))
    const seen = new Set()
    _blockedIndex = NAV.flatMap(grp => (grp.items || []).flatMap(item => item.type === 'link'
      ? [item, ...(item.subs || [])].filter(x => x.perm !== '__quality' && !permOk(x.perm, x.to)).map(x => ({ label: x.label, to: x.to }))
      : (item.children || []).filter(c => !permOk(c.perm, c.to)).map(c => ({ label: c.label, to: c.to }))))
      .filter(x => x.label && !okLabels.has(x.label.toLowerCase()) && !seen.has(x.label.toLowerCase()) && seen.add(x.label.toLowerCase()))
  }
  // Render one nav item (link or collapsible section).
  const renderItem = (item) => {
    // --- single top-level link ---
    if (item.type === 'link' && item.subs) {
      // 12/8: a page with sub tabs. The page opens as usual; the caret shows or hides its sub tabs.
      const subs = item.subs.filter(c => permOk(c.perm, c.to))
      if (!permOk(item.perm, item.to)) return subs.length ? <Fragment key={item.to}>{subs.map(c => renderItem({ type: 'link', ...c }))}</Fragment> : null
      if (!subs.length) return renderItem({ ...item, subs: undefined })
      const k = 'p:' + item.to, isOpen = !!openSections[k]
      return (
        <div key={item.to} className="nav-section">
          <div style={{ display: 'flex', alignItems: 'stretch' }}>
            <NavLink to={item.to} end={item.end} onClick={() => onNavigate && onNavigate()}
              className={({ isActive }) => 'nav-item' + (isActive ? ' on' : '')} style={{ flex: 1, minWidth: 0 }}>
              <NavIcon ic={item.ic} line={lineIcons} /> {item.label}
              <span style={{ marginLeft: 'auto' }}>{tagEl(item.tag)}</span>
            </NavLink>
            <button type="button" className="nav-item" onClick={() => toggleSection(k)} aria-expanded={isOpen}
              aria-label={(isOpen ? 'Hide ' : 'Show ') + item.label + ' sub tabs'} style={{ width: 'auto', flex: 'none', padding: '0 10px', justifyContent: 'center' }}>
              <span className="nav-caret" style={{ transition: 'transform .15s ease', transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)', fontSize: 11, opacity: .7 }}>▸</span>
            </button>
          </div>
          {isOpen && (
            <div className="nav-section-body">
              {subs.map(c => (
                <NavLink key={c.to} to={c.to} end={c.end} onClick={() => onNavigate && onNavigate()}
                  className={({ isActive }) => 'nav-item nav-subitem' + (isActive ? ' on' : '')} style={{ paddingLeft: 34 }}>
                  {c.label}
                </NavLink>
              ))}
            </div>
          )}
        </div>
      )
    }
    if (item.type === 'link') {
      if (!permOk(item.perm, item.to)) return null
      return (
        <NavLink key={item.to} to={item.to} end={item.end}
          onClick={() => onNavigate && onNavigate()}
          className={({ isActive }) => 'nav-item' + (isActive ? ' on' : '')}>
          <NavIcon ic={item.ic} line={lineIcons} /> {item.label}
          {item.to !== '/chat' || !(unreadTotal > 0) ? <span style={{ marginLeft: 'auto' }}>{tagEl(item.tag)}</span> : null}
          {item.to === '/chat' && unreadTotal > 0 && (
            <span style={{ marginLeft: 'auto', background: '#DC2626', color: '#fff', fontSize: 11, fontWeight: 700, minWidth: 18, height: 18, borderRadius: 9, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px' }}>
              {unreadTotal > 99 ? '99+' : unreadTotal}
            </span>
          )}
        </NavLink>
      )
    }
    // --- collapsible section ---
    const children = item.children.filter(c => permOk(c.perm, c.to))
    if (!children.length) return null
    const isOpen = !!openSections[item.key]
    return (
      <div key={item.key} className="nav-section">
        <button type="button" className="nav-item nav-section-head" onClick={() => toggleSection(item.key)}
          aria-expanded={isOpen}>
          <NavIcon ic={item.ic} line={lineIcons} /> {item.label}
          <span style={{ marginLeft: 'auto' }}>{tagEl(item.tag)}</span>
          <span className="nav-caret" style={{ marginLeft: oneMenu && showTags && item.tag ? 6 : 'auto', transition: 'transform .15s ease', transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)', fontSize: 11, opacity: .7 }}>▸</span>
        </button>
        {isOpen && (
          <div className="nav-section-body">
            {children.map(c => (
              <NavLink key={c.to} to={c.to} end={c.end}
                onClick={() => onNavigate && onNavigate()}
                className={({ isActive }) => 'nav-item nav-subitem' + (isActive ? ' on' : '')}
                style={{ paddingLeft: 34 }}>
                {c.label}
              </NavLink>
            ))}
          </div>
        )}
      </div>
    )
  }
  return (
    <aside className={'sidebar' + (open ? ' open' : '')}>
      <div className="brand">
        <img className="brand-logo" src={logoFor(branding, isDark)} alt={branding?.company_name || 'Opsis'}
          style={isDark && branding?.logo_dark_url ? { background: 'transparent' } : undefined} />{/* 12/14 (ADM-06): the dark-mode logo has white lettering, so no white frame behind it */}
      </div>
      {/* Only THIS region scrolls when the nav outgrows the window — the page
          itself never gets a scrollbar, and the user chip stays pinned below. */}
      <div className="nav-scroll">
        {NAV.map(grp => {
          // Hide the whole group (label included) if nothing in it is visible.
          const anyVisible = grp.items.some(itemVisible)
          if (!anyVisible) return null
          return (
            <div key={grp.group} className="nav-group">
              {grp.group ? (
                <button type="button" className={'nav-group-label' + (closedGroups.has(grp.group) ? ' closed' : '')}
                  onClick={() => flipGroup(grp.group)} aria-expanded={!closedGroups.has(grp.group)}
                  title={closedGroups.has(grp.group) ? 'Show this group' : 'Hide this group'}>
                  <span>{grp.group}</span>
                  <span className="nav-group-caret" aria-hidden="true">▾</span>
                </button>
              ) : null}
              {!(grp.group && closedGroups.has(grp.group)) && grp.items.map(renderItem)}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
