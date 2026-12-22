// ============================================================
//  ADMIN SETTINGS (Brittney 11/27, staging)
//  One place for every setup page: Integrations, Configuration, Access & Permissions, phone/QA setup,
//  client portal settings and the Opsis-only Backend. Reached from the account menu (top right) →
//  "Admin settings"; the setup pages left the sidebar so it only holds day-to-day work.
//  The pages themselves are unchanged and keep their own addresses and access checks; this adds the
//  left-hand settings menu around them (AdminFrame) and decides who sees which item (useAdminNav).
// ============================================================
import { useEffect, useState } from 'react'
import { NavLink, Navigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { canAny, hasPerm, usingNewPermissions, isAccessOwner } from '../lib/permissions'
import { isPortalStaff } from './PortalMenu'
import { useWorkspace } from '../lib/workspace'
import { useHiddenTabs } from '../lib/hiddenTabs'

// ws: true = a client workspace's setting (needs a client picked in Workspace)
// ws: true = saved per workspace (Opsis CX or the client picked in Workspace) — the portal's "Your setup" tools,
// which Opsis uses for itself too (Brittney 11/27).
export const ADMIN_NAV = [
  // 12/14 (Brittney): Sidebar menu is its own item, not under Configuration. single = a plain link, no dropdown.
  // 12/14 (Brittney): Tools on/off renamed Tools & plans; it sits under Sidebar menu for now (she'll revisit).
  { group: 'Sidebar menu', items: [
    { to: '/sidebar-menu', key: 'settings.sidebar', label: 'Sidebar menu', perm: '__admin' },
    { to: '/tools', key: 'settings.tools', label: 'Tools & plans', perm: '__admin' },
  ] },
  { group: 'Configuration', items: [
    { to: '/branding', key: 'settings.branding', label: 'Branding', perm: '__admin' },
    // 12/14 (Brittney): Dashboard sub-dropdown.
    { to: '/dashboard-settings', key: 'settings.dashboard', label: 'Dashboard', sub: 'Dashboard', perm: '__admin', edit: ['admin.dashboard_settings'] },
    { to: '/client-dashboard/setup', tab: '/w/overview', key: 'client_dash.setup', label: 'Client dashboard', sub: 'Dashboard', perm: '__admin' },
    { to: '/cc-clients', key: 'settings.cc_clients', label: 'Contact center clients', sub: 'Dashboard', perm: 'clients.view_only', edit: ['settings.cc_clients_edit'] },
    // 12/14 (Brittney): a "Schedule" sub-dropdown holds the three schedule pages; Alerts is now called Notifications.
    { to: '/alerts', key: 'settings.alerts', label: 'Notifications', sub: 'Schedule', perm: '__admin', edit: ['alerts.nudges', 'alerts.open', 'alerts.audience'] },
    { to: '/schedule-settings', key: 'settings.schedule_settings', label: 'Schedule settings', sub: 'Schedule', perm: '__admin', edit: ['schedule.settings_edit', 'schedule.views_manage', 'schedule.views_access'] },
    { to: '/schedule-rules', key: 'settings.schedule_rules', label: 'Schedule rules', sub: 'Schedule', perm: '__admin' },
    { to: '/business-reviews/setup', tab: '/w/reviews', key: 'biz_review.setup', label: 'Business reviews', perm: '__admin' },
    // 12/14 (Brittney): Telephony sub-dropdown, same pages as the sidebar's Telephony group.
    { to: '/my-phone/setup', tab: '/my-phone', key: 'myphone.setup', label: 'My phone', sub: 'Telephony', perm: '__admin', edit: ['myphone.setup_edit'] },
    { to: '/dialer/setup', tab: '/dialer', key: 'dialer.setup', label: 'Dialer', sub: 'Telephony', perm: '__admin', edit: ['dialer.setup_edit'] },
    { to: '/campaigns/setup', tab: '/campaigns', key: 'campaigns.setup', label: 'Campaigns', sub: 'Telephony', perm: '__admin', edit: ['campaigns.setup_edit'] },
    { to: '/inbound/setup', tab: '/inbound', key: 'inbound.setup', label: 'Inbound', sub: 'Telephony', perm: '__admin', edit: ['inbound.setup_edit'] },
    { to: '/phone/setup', tab: '/phone', key: 'phonedir.setup', label: 'Team directory', sub: 'Telephony', perm: '__admin', edit: ['phonedir.setup_edit'] },
    { to: '/web-chat/setup', tab: '/web-chat', key: 'webchat.setup', label: 'Web Chat', sub: 'Telephony', perm: '__admin', edit: ['webchat.setup_edit'] },
    { to: '/wallboard/setup', tab: '/w/wallboard', key: 'wallboard.setup', label: 'Wallboard', sub: 'Telephony', perm: '__admin' },
    { to: '/supervisor/setup', tab: '/w/supervisor', key: 'supervisor.setup', label: 'Supervisor', sub: 'Telephony', perm: '__admin', edit: ['supervisor.setup_basics', 'supervisor.setup_roles', 'supervisor.setup_sections', 'supervisor.setup_live', 'supervisor.setup_agents', 'supervisor.setup_lines', 'supervisor.setup_storm', 'supervisor.setup_reset'] },
    { to: '/phone-stats/setup', tab: '/w/phone', key: 'phone_stats.setup', label: 'Phone stats', sub: 'Telephony', perm: '__admin', edit: ['phone_stats.setup_edit'] },
    { to: '/callbacks/setup', tab: '/w/callbacks', key: 'callbacks.setup', label: 'Callbacks', sub: 'Telephony', perm: '__admin', edit: ['callbacks.setup_edit'] },
    { to: '/w/phonesetup', key: 'settings.phone_setup', label: 'Phone setup', sub: 'Telephony', perm: '__portal', ws: true, edit: ['portal.phone_edit'] },
    // 12/14 (Brittney): Chat & Channels sub-dropdown.
    { to: '/chat/setup', tab: '/chat', key: 'chat.setup', label: 'Chat', sub: 'Chat & Channels', perm: '__admin', edit: ['chat.setup_support', 'chat.setup_features', 'chat.setup_limits'] },
    { to: '/chat-support', key: 'settings.chat_support', label: 'Chat support lines', sub: 'Chat & Channels', perm: '__admin', edit: ['chat.support_manage'] },
    { to: '/chat-words', key: 'settings.chat_words', label: 'Chat word rules', sub: 'Chat & Channels', perm: '__admin', edit: ['chat.words_manage'] }, // words that don't post in channels (Becky 12/9)
    { to: '/cedar-park-availability', key: 'cpavail.setup', label: 'Cedar Park availability', perm: '__admin' }, // Becky 12/22: admin-only while it's tested
    { to: '/help/setup', tab: '/help', key: 'help.setup', label: 'Help Center', perm: '__admin', edit: ['help.setup_rules', 'help.setup_categories', 'help.setup_sla'] },
    // 12/14 (Brittney): Coaching & Training sub-dropdown, same pages as the sidebar's Coaching & Training group.
    { to: '/coaching/setup', tab: '/coaching', key: 'coaching.setup', label: 'Coaching', sub: 'Coaching & Training', perm: '__admin', edit: ['coaching.setup_edit'] },
    { to: '/coaching-hub/setup', tab: '/w/hub', key: 'hub.setup', label: 'Coaching Hub', sub: 'Coaching & Training', perm: '__admin', edit: ['hub.setup_edit'] },
    { to: '/coach-view/setup', tab: '/w/coach', key: 'coachview.setup', label: 'Coach view', sub: 'Coaching & Training', perm: '__admin', edit: ['coachview.setup_edit'] },
    { to: '/learning/setup', tab: '/certifications', key: 'learning.setup', label: 'Courses & Certifications', sub: 'Coaching & Training', perm: '__admin', edit: ['learning.setup_edit'] },
    { to: '/knowledge/setup', tab: '/knowledge', key: 'kb.setup', label: 'Knowledge Base', sub: 'Coaching & Training', perm: '__admin', edit: ['kb.setup_features', 'kb.setup_new', 'kb.setup_trash_limits'] },
    // 12/14 (Brittney): AI CSR sub-dropdown (AI CSR + AI Speed to Lead, the two AI agent tools).
    { to: '/ai-csr/setup', tab: '/w/receptionist', key: 'aicsr.setup', label: 'AI CSR', sub: 'AI CSR', perm: '__admin', edit: ['aicsr.setup_edit'] },
    { to: '/ai-speed-to-lead/setup', tab: '/ai-speed-to-lead', key: 's2l.setup', label: 'AI Speed to Lead', sub: 'AI CSR', perm: '__admin', edit: ['s2l.setup_edit'] },
    // 12/14 (Brittney): Call QA (AI) sub-dropdown: Call QA and the pages built on its call data.
    { to: '/call-qa/setup', tab: '/call-qa', key: 'callqa.setup', label: 'Call QA (AI)', sub: 'Call QA (AI)', perm: '__admin', edit: ['callqa.setup_edit'] },
    { to: '/call-reviews/setup', tab: '/w/calls', key: 'callrev.setup', label: 'Call reviews', sub: 'Call QA (AI)', perm: '__admin', edit: ['callrev.setup_edit'] },
    { to: '/call-trends/setup', tab: '/w/trends', key: 'qa.trends_setup', label: 'Call trends', sub: 'Call QA (AI)', perm: '__admin', edit: ['qa.trends_setup_edit'] },
    { to: '/price-talk/setup', tab: '/w/pricetalk', key: 'pricetalk.setup', label: 'Price talk', sub: 'Call QA (AI)', perm: '__admin', edit: ['pricetalk.setup_edit'] },
    { to: '/revenue/setup', tab: '/w/money', key: 'revenue.setup', label: 'Revenue', sub: 'Call QA (AI)', perm: '__admin', edit: ['revenue.setup_edit'] },
    { to: '/card-capture/setup', tab: '/w/cardcap', key: 'cardcap.setup', label: 'Card capture', sub: 'Call QA (AI)', perm: '__admin', edit: ['cardcap.setup_edit'] },
    { to: '/brands/setup', tab: '/w/brands', key: 'brands.setup', label: 'Brands', sub: 'Call QA (AI)', perm: '__admin', edit: ['brands.setup_edit'] },
    { to: '/lead-time/setup', tab: '/w/leadtime', key: 'lead_time.setup', label: 'Booking lead time', sub: 'Call QA (AI)', perm: '__admin', edit: ['lead_time.setup_edit'] },
    // 12/14 (Brittney): the old Portal items, sorted into the new dropdowns (still saved per workspace).
    { to: '/w/qasettings', key: 'settings.qa_settings', label: 'QA settings', sub: 'Call QA (AI)', perm: '__portal', ws: true, edit: ['portal.qa_settings_edit'] },
    { to: '/w/callflow', key: 'settings.call_flow', label: 'Call flow', sub: 'Call QA (AI)', perm: '__portal', ws: true, edit: ['portal.callflow_edit'] },
    { to: '/w/kb', key: 'settings.kb', label: 'Knowledge base (what the AI knows)', sub: 'Call QA (AI)', perm: '__portal', ws: true, edit: ['portal.kb_edit'] },
    { to: '/w/brandset', key: 'settings.portal_settings', label: 'Portal settings', sub: 'Call QA (AI)', perm: '__portal', ws: true, edit: ['portal.settings_edit'] },
    // 12/14 (Brittney): Quality sub-dropdown.
    { to: '/quality/setup', tab: '/quality', key: 'quality.setup', label: 'Quality audits', sub: 'Quality', perm: '__admin', edit: ['quality.setup_edit'] },
    { to: '/calibration/setup', tab: '/w/calib', key: 'calib.setup', label: 'Calibration', sub: 'Quality', perm: '__admin', edit: ['calib.setup_edit'] },
    { to: '/practice/setup', tab: '/w/practice', key: 'practice.setup', label: 'Practice calls', sub: 'Quality', perm: '__admin', edit: ['practice.setup_edit'] },
    { to: '/scorecard/setup', key: 'scorecard.setup', label: 'Scorecards', sub: 'Quality', perm: '__admin' },
    { to: '/client-reports/setup', tab: '/w/reporting', key: 'clientrpt.setup', label: 'Client reports', perm: '__admin', edit: ['clientrpt.setup_edit'] },
    { to: '/tasks/setup', tab: '/w/tasks', key: 'cftasks.setup', label: 'Client follow-up tasks', perm: '__admin', edit: ['cftasks.setup_edit'] },
    // 12/14 (Brittney): Business sub-dropdown.
    { to: '/finance/setup', tab: '/finance', key: 'finance.setup', label: 'Finance', sub: 'Business', perm: '__admin', edit: ['finance.setup_edit'] },
    { to: '/submit-purchase/setup', tab: '/submit-purchase', key: 'purchase.setup', label: 'Submit a purchase', sub: 'Business', perm: '__admin', edit: ['purchase.setup_edit'] },
    // 12/14 (Brittney): Pipelines sub-dropdown.
    { to: '/sales-setup', tab: '/sales', key: 'sales.setup', label: 'Sales', sub: 'Pipelines', perm: '__admin', edit: ['sales.setup_edit'] },
    { to: '/hiring/setup', tab: '/hiring', key: 'hiring.setup', label: 'Hiring', sub: 'Pipelines', perm: '__admin', edit: ['hiring.setup_edit'] },
    // 12/14 (Brittney): Reporting sub-dropdown.
    { to: '/reporting/setup', tab: '/reporting', key: 'reporting.setup', label: 'Reporting hub', sub: 'Reporting', perm: '__admin', edit: ['reporting.setup_edit'] },
    { to: '/reporting/hourly/setup', tab: '/reporting/hourly', key: 'hourly.setup', label: 'Hourly', sub: 'Reporting', perm: '__admin', edit: ['hourly.setup_edit'] },
    // 12/14 (Brittney): Marketing sub-dropdown.
    { to: '/social/setup', tab: '/social', key: 'social.setup', label: 'Social', sub: 'Marketing', perm: '__admin', edit: ['social.setup_edit'] },
    // 12/14 (Brittney): Project Management sub-dropdown.
    { to: '/task-areas/setup', key: 'taskareas.setup', label: 'Task areas', sub: 'Project Management', perm: '__admin', edit: ['taskareas.setup_edit'] },
    { to: '/task-hours/setup', key: 'taskcap.setup', label: 'Task hours cap', sub: 'Project Management', perm: '__admin', edit: ['taskcap.setup_edit', 'taskcap.approve'] },
    { to: '/profiles/setup', key: 'profile.setup', label: 'Profiles', perm: '__admin', edit: ['profile.setup_sections', 'profile.setup_fields', 'profile.setup_gtky', 'profile.setup_checklist', 'profile.setup_directory', 'profile.setup_availability'] },
    { to: '/meetings/setup', tab: '/meetings', key: 'meetings.setup', label: 'Meetings', perm: '__admin', edit: ['meetings.setup_notetaker', 'meetings.setup_accounts', 'meetings.setup_adding', 'meetings.setup_ai', 'meetings.setup_sharing'] },
    // 12/8: Clients moved to the profile menu (its own item)
    // 12/14 (Brittney): Automations sub-dropdown.
    { to: '/guide/setup', key: 'guide.setup', label: 'Turri guide (first-login tour)', sub: 'Automations', perm: '__admin', edit: ['guide.setup_edit', 'guide.setup_progress'] },
    { to: '/turri', key: 'settings.turri', label: 'Turri (assistant + service account)', sub: 'Automations', perm: '__admin', edit: ['settings.turri_edit', 'turri.scheduled_posts'] },
    { to: '/account-automations/setup', key: 'accounts.setup', label: 'Inactive & banned', sub: 'Automations', perm: '__admin', edit: ['accounts.setup_edit', 'accounts.setup_history'] },
  ] },
  { group: 'Backend', items: [
    // 12/9 (Brittney): Updates moved to its own item in the profile menu. The page checks who can post itself.
    { to: '/backend/quotes', key: 'settings.quotes', label: 'Daily quotes', perm: '__admin', edit: ['content.quotes'] },
    { to: '/backend/spotlight', key: 'settings.spotlight', label: 'Spotlight', perm: '__admin', edit: ['content.spotlight'] },
    { to: '/sms-consents', key: 'settings.sms_consent', label: 'SMS consent', perm: '__admin', edit: ['settings.sms_export'] },
    { to: '/survey', key: 'settings.survey', label: 'New hire survey', perm: '__admin' },
  ] },
  { group: 'Integrations', items: [
    { to: '/integrations', key: 'settings.integrations', label: 'Integrations', perm: '__admin', edit: ['integrations.connect', 'integrations.edit', 'integrations.remove'] },
    { to: '/w/connect', key: 'settings.connect', label: 'Connect your calls', perm: '__portal', ws: true },
  ] },
  { group: 'Access & Permissions', items: [
    { to: '/roles', key: 'settings.roles', label: 'Access & Permissions', perm: '__admin' },
    { to: '/people', key: 'settings.people', label: 'People & tags', perm: 'people_and_tags.view_only', edit: ['people.create', 'people.edit', 'people.delete'] },
    { to: '/positions', key: 'settings.positions', label: 'Positions', perm: 'positions.view_only', edit: ['positions.edit'] },
    { to: '/w/team', key: 'settings.team', label: 'Team & access', perm: '__portal', ws: true, edit: ['portal.team_edit'] },
  ] },
]
const ADMIN_PATHS = new Set(ADMIN_NAV.flatMap(g => g.items.map(i => i.to)))
export const isAdminPath = (path) => ADMIN_PATHS.has(path)

// Who can open a settings page (Brittney 12/1): with the new roles system, each page has its own checkbox in
// Access & Permissions → Admin settings (settings.*). Before that system is on, the old rules apply.
const BY_PATH = Object.fromEntries(ADMIN_NAV.flatMap(g => g.items.map(i => [i.to, i])))
export function canOpenSetting(path, { isAdmin, isOwner, appRole }) {
  const i = BY_PATH[path]
  if (!i) return true
  // 12/3: the "Open Admin Settings" box comes first; each page then needs its own Open box (or its Change box)
  if (usingNewPermissions()) return hasPerm('settings.open') && (hasPerm(i.key) || (i.edit || []).some(k => hasPerm(k)))
  const p = i.perm
  if (p === '__admin') return !!(isAdmin || isOwner)
  if (p === '__portal') return isPortalStaff(isAdmin, appRole)
  if (p === '__updates_post') return !!(isAdmin || isOwner || String(appRole || '').toLowerCase().split(',').map(r => r.trim()).some(r => ['admin', 'asc', 'certification'].includes(r)))
  return !p || canAny(appRole, p)
}
// 12/3: a page you can open but not change shows read-only. Each page's Change box is listed on its item (edit: [...]).
export function canChangeSetting(path) {
  const i = BY_PATH[path]
  if (!i || !i.edit || !usingNewPermissions() || isAccessOwner()) return true
  return i.edit.some(k => hasPerm(k))
}
export function useAdminNav() {
  const { isAdmin, level, roles, appRole } = useAuth()
  const ctx = { isAdmin, isOwner: level >= 100 || (roles || []).includes('owner'), appRole }
  const hidden = useHiddenTabs()   // 12/7: a tab that's off or hidden takes its Configuration page with it
  // 12/8 (Brittney): the dropdowns are in ABC order.
  // 12/14 (Brittney): items in ABC order too; a sub-dropdown sorts by its name and keeps its own pages together.
  const abc = (items) => items.slice().sort((a, b) => (a.sub || a.label).localeCompare(b.sub || b.label))
  return ADMIN_NAV.map(g => ({ ...g, items: abc(g.items.filter(i => canOpenSetting(i.to, ctx) && !(i.tab && hidden && hidden.paths.has(i.tab)))) })).filter(g => g.items.length)
    .sort((a, b) => a.group.localeCompare(b.group))
}

// /admin → the first settings page this person can open.
export function AdminHome() {
  const nav = useAdminNav()
  const first = nav[0]?.items[0]?.to
  return first ? <Navigate to={first} replace /> : <p className="page-sub">There are no settings you can change.</p>
}

// The settings menu down the left of every setup page.
export function AdminFrame({ path, children }) {
  const nav = useAdminNav()
  const { name } = useWorkspace()
  // Dropdowns (Brittney 12/1): the group holding the page you're on starts open; the rest stay closed until clicked.
  const [open, setOpen] = useState(() => new Set())
  const here = nav.find(g => g.items.some(i => i.to === path))?.group
  const hereSub = here && nav.find(g => g.group === here).items.find(i => i.to === path)?.sub
  useEffect(() => { if (here) setOpen(o => { const n = new Set(o); n.add(here); if (hereSub) n.add(here + '/' + hereSub); return n }) }, [here, hereSub])
  if (!isAdminPath(path) || !nav.length) return children
  const flip = (g) => setOpen(o => { const n = new Set(o); if (n.has(g)) n.delete(g); else n.add(g); return n })
  return (
    <div className="adm">
      <nav className="adm-nav" aria-label="Admin settings">
        <div className="adm-title">Admin settings</div>
        {nav.map(g => {
          const isOpen = open.has(g.group)
          return (
            <div key={g.group} className="adm-group">
              {g.single ? (
                <NavLink to={g.items[0].to} className={({ isActive }) => 'adm-head' + (isActive ? ' on' : '')} style={{ textDecoration: 'none' }}>
                  <span>{g.group}</span>
                </NavLink>
              ) : <>
              <button type="button" className={'adm-head' + (isOpen ? ' on' : '')} onClick={() => flip(g.group)} aria-expanded={isOpen}>
                <span>{g.group}{g.ws ? <span className="adm-ws"> · {name}</span> : null}</span>
                <span className="adm-caret" aria-hidden="true">▸</span>
              </button>
              {isOpen && g.items.map((i, ix) => {
                const link = (cls) => <NavLink key={i.to} to={i.to} className={({ isActive }) => cls + (isActive ? ' on' : '')} style={i.sub ? { paddingLeft: 30 } : undefined}>{i.label}</NavLink>
                if (!i.sub) return link('adm-item')
                // sub-dropdown (12/14): its heading shows once, where its first page sits
                const sk = g.group + '/' + i.sub, subOpen = open.has(sk)
                const first = g.items.findIndex(x => x.sub === i.sub) === ix
                return (
                  <div key={i.to}>
                    {first && (
                      <button type="button" className="adm-subhead" onClick={() => flip(sk)} aria-expanded={subOpen}
                        style={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer',
                          padding: '7px 10px 7px 20px', borderRadius: 8, fontSize: 13.5, color: 'var(--ink)', fontWeight: subOpen ? 700 : 400 }}>
                        <span>{i.sub}</span>
                        <span aria-hidden="true" style={{ fontSize: 11, opacity: .7, marginRight: 10, transform: subOpen ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }}>▸</span>
                      </button>
                    )}
                    {subOpen && link('adm-item')}
                  </div>
                )
              })}
              </>}
            </div>
          )
        })}
      </nav>
      <div className="adm-page">{canChangeSetting(path) ? children : (
        <>
          <div role="status" style={{ background: '#FFFBEB', color: '#92400E', border: '1px solid #FDE68A', borderRadius: 10, padding: '9px 14px', fontSize: 13.5, marginBottom: 12 }}>
            👁️ View only. You can look at this page, but you don't have the box to change it.
          </div>
          <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>{children}</fieldset>
        </>
      )}</div>
    </div>
  )
}
