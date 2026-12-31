import { useState, useEffect, useRef } from 'react'
import OnboardingProgress from './components/OnboardingProgress'
import TwoStepGate from './components/TwoStep'
import { useWorkspaceTabs, offMatch } from './lib/workspaceTabs'
import ToolsOnOff, { TabOff } from './modules/ToolsOnOff'
import { Routes, Route, useLocation, Navigate } from 'react-router-dom'
import { initTheme } from './lib/theme'
import { supabase } from './lib/supabase'
import ChangePassword from './components/ChangePassword'
import { useAuth } from './lib/auth'
import Login from './components/Login'
import ResetPassword from './components/ResetPassword'
import Sidebar from './components/Sidebar'
import Certifications from './modules/Certifications'
import MyCertifications from './modules/MyCertifications'
import MyCourses from './modules/MyCourses'
import Dashboard from './modules/Dashboard'
import TestLead from './modules/TestLead'
import { Placeholder } from './modules/Placeholders'

// Shown instead of a page when the signed-in role isn't allowed to see it.
// Previously these routes simply weren't registered, so a denied user fell
// through to "*" and landed on the Dashboard with no explanation — which reads
// as "the app is broken" rather than "you don't have access".
const NoAccess = () => (
  <Placeholder
    title="No access"
    note="You don't have access to this area. If you think that's wrong, contact an admin."
  />
)
import PeopleTags from './modules/PeopleTags'
import CourseBuilder from './modules/CourseBuilder'
import Schedule from './modules/Schedule'
import ScheduleBuilder from './modules/ScheduleBuilder'
import Positions from './modules/Positions'
import ScheduleInsights from './modules/ScheduleInsights'
import Chat from './modules/Chat'
import { canAny, hasPerm, usingNewPermissions } from './lib/permissions'
import Settings from './modules/Settings'
import RolesPermissions from './modules/RolesPermissions'
import RolesManager from './modules/RolesManager'
import TurriSettings from './modules/TurriSettings'
import TurriRequests from './modules/TurriRequests'
import Projects from './modules/Projects'
import Clients from './modules/Clients'
import Reporting from './modules/Reporting'
import HourlyReports from './modules/HourlyReports'
import Updates from './modules/Updates'
import Notes from './modules/Notes'
import Calendar from './modules/Calendar'
import WeeklySync from './modules/WeeklySync'
import TeamGoals from './modules/TeamGoals'
import MyYearPage from './modules/MyYearPage'
import { MyYearDaily } from './components/MyYear'
import BusinessReviews from './modules/BusinessReviews'
import BroccoliImports from './modules/BroccoliImports'
import Notifications from './modules/Notifications'
import KnowledgeBase from './modules/KnowledgeBase'
import Scorecard from './modules/Scorecard'
import MyScorecard from './modules/MyScorecard'
import ScorecardPage from './modules/ScorecardPage'
import ScorecardSetup from './modules/ScorecardSetup'
import ClientDashboardSetup from './modules/ClientDashboardSetup'
import BizReviewSetup from './modules/BizReviewSetup'
import WallboardSetup from './modules/WallboardSetup'
import SupervisorSetup from './modules/SupervisorSetup'
import ChatSetup from './modules/ChatSetup'
import MeetingsSetup from './modules/MeetingsSetup'
import KnowledgeBaseSetup from './modules/KnowledgeBaseSetup'
import ProfileSetup from './modules/ProfileSetup'
import HelpSetup from './modules/HelpSetup'
import CallTrendsSetup from './modules/CallTrendsSetup'
import PhoneStatsSetup from './modules/PhoneStatsSetup'
import LeadTimeSetup from './modules/LeadTimeSetup'
import BrandsSetup from './modules/BrandsSetup'
import CallbacksSetup from './modules/CallbacksSetup'
import CardCaptureSetup from './modules/CardCaptureSetup'
import PageSetup, { PRICE_TALK_SPEC, REVENUE_SPEC, QUALITY_SPEC, CALLREV_SPEC, CALIB_SPEC, CALLQA_SPEC, PRACTICE_SPEC, AICSR_SPEC, S2L_SPEC, COACHING_SPEC, HUB_SPEC, COACHVIEW_SPEC, LEARNING_SPEC, MYPHONE_SPEC, DIALER_SPEC, CAMPAIGNS_SPEC, INBOUND_SPEC, PHONEDIR_SPEC, WEBCHAT_SPEC, TASKS_SPEC, CLIENTRPT_SPEC, FINANCE_SPEC, PURCHASE_SPEC, HIRING_SPEC, REPORTING_SPEC, HOURLY_SPEC, SALES_SPEC, SOCIAL_SPEC } from './modules/PageSetup'
import Directory from './modules/Directory'
import QualityAudit from './modules/QualityAudit'
import LiveListen, { LiveListenBar } from './modules/LiveListen'
import CallQA from './modules/CallQA'
import OpsisCallQA from './modules/OpsisCallQA'
import MyInvoices, { InvoiceReadyCard } from './modules/MyInvoices'   // weekly invoice review (12/31)
import AgentHub, { AgentHubTeam } from './modules/AgentHub'   // Opsis CX agents' own coaching hub (12/30)
// Opsis QA client portal v2 (2026-10-20): new look for garageco.opsiscx.com. Client logins get it
// when clients.portal_v2 = true; Opsis QA staff can preview it at /opsis-qa.
// GarageCo's standalone portal (and the other standalone portal views) run live's portal frozen at go-live — see src/portal-live/README.md.
// Command Center's own workspace view (WorkspacePage) uses the staging copy in ./modules/OpsisQAPortal.
import OpsisQAPortal from './portal-live/modules/OpsisQAPortal'
// One-platform shell (Becky's merged mockup, 11/24): new Overview + client portal pages inside Command Center at /w/<page>
import Overview from './modules/Overview'
import WorkspacePage from './modules/WorkspacePage'
import WorkforcePage from './modules/WorkforcePage'
import CcClients from './modules/CcClients'
import SidebarMenuEditor from './modules/SidebarMenuEditor'
import { AdminFrame, AdminHome, canOpenSetting, isAdminPath } from './components/AdminSettings'
import { isPortalStaff } from './components/PortalMenu'
import { useOneMenu, NEW_PAGE_PERMS } from './components/Sidebar'
import { useCallAssignments } from './lib/callAssign'
import HelpCenter from './modules/HelpCenter'
import Coaching from './modules/Coaching'
import Tokens from './modules/Tokens'
import TeamFavorites from './modules/TeamFavorites'
import Meetings from './modules/Meetings'
import TimeAdmin from './modules/TimeAdmin'
import NewHireSurvey from './modules/NewHireSurvey'
// Polls, Surveys & Forms (2026-12-03) — builder, answer page, results/gallery, public link /f/:token
import { FormsHome, FormBuilder, FormRespond, FormResults, PublicForm } from './modules/Forms'
import SignContract from './modules/SignContract'
// Client Intake Hub (Becky 12/9) — sellable module + its public pages (intake form, booking, client page)
import IntakeHub from './modules/IntakeHub'
import ExecDesk from './modules/ExecDesk'
import DeskPortal, { deskSubdomain } from './components/DeskPortal'
import { PublicIntake, PublicBooking, ClientPage } from './modules/IntakePublic'
// GarageCo CSR coaching scorecards (2026-09-27). One module, three views:
// CSR (own only), client manager (their brand / all brands), Opsis QA staff (edit).
import CsrScorecard from './modules/CsrScorecard'
// GarageCo CSR phone (log in/out for the day, take and make calls) — 2026-11-10
import CsrPhone from './modules/CsrPhone'
// "View as" Admin / RM / GM / CSR (your own +rm/+gm/+csr logins) — 2026-11-10
import AccountSwitcher from './components/AccountSwitcher'
// --- Who's On: live check-ins (LiveStatus) + Slack-style team presence board ---
import LiveStatus from './modules/LiveStatus'
import WhosOnBoard from './modules/WhosOnBoard'
import { usePresenceHeartbeat, TeamStatus } from './components/Presence'
import { StaffPortal } from './components/PortalMenu'
import AppHeader from './components/AppHeader'
import { RefreshProvider, RefreshBoundary } from './lib/refresh'
import PushEnrollmentBanner from './components/PushEnrollmentBanner'
import Seasonal from './components/Seasonal'
import NewYearCountdown from './components/NewYearCountdown'
import PortalThanksgiving from './components/PortalThanksgiving'
import MeetingReminder from './components/MeetingReminder'
import LsaReminderPopup from './components/LsaReminderPopup'
import NewLeadPopup from './components/NewLeadPopup'
import PhotoNudge from './components/PhotoNudge'
import UpdatePopup from './components/UpdatePopup'
import ReminderPopup from './components/ReminderPopup'
import TurriGuide from './components/TurriGuide' // 12/9 first-login + page tours
import GuideSetup from './modules/GuideSetup' // Configuration › Turri guide
import AccountAutomations from './modules/AccountAutomations' // Configuration › Inactive & banned (12/9)
import { UnreadProvider } from './lib/unread'
// --- hiring pipeline ---
import ApplicationForm from './modules/ApplicationForm'
import AssessmentForm from './modules/AssessmentForm'
import HiringDashboard from './modules/HiringDashboard'
import MockCallScheduler from './modules/MockCallScheduler'
import TradeBoardChannel from './modules/TradeBoardChannel'
// --- sales pipeline ---
import SalesDashboard from './modules/SalesDashboard'
// Website chat inbox - conversations from opsiscx.com, where Turri hands off
// to a person. Gated by the 'web_chat' page-key in lib/permissions.js.
import WebChat from './modules/WebChat'
// --- RSN pipeline (tag/role-gated variant of Sales with LinkedIn stages) ---
import RsnPipeline from './modules/RsnPipeline'
import { useRsnAccess } from './lib/rsnAccess'
// --- Finance (Admins/Owners) and the staff purchase form; both gated by the database ---
import Finance from './modules/Finance'
import SubmitPurchase from './modules/SubmitPurchase'
import Mileage from './modules/Mileage'
import Profile from './modules/Profile'
import { useFinanceAccess } from './lib/financeAccess'
// --- SMS consent (2026-10-15) ---
// Public opt-in form at /sms-consent (Twilio A2P 10DLC reviewers must be able to
// reach it without a login), admin report at /sms-consents, and a dismissible
// banner nudging signed-in staff who haven't answered yet. Records live in the
// append-only sms_consents table; profiles.sms_enabled follows the latest answer.
import SmsConsentForm from './modules/SmsConsentForm'
import SmsConsentReport from './modules/SmsConsentReport'
import { DailyQuotes, Spotlight } from './modules/Backend'
import Branding from './modules/Branding'
import AlertSettings from './modules/AlertSettings'
import DashboardSettings from './modules/DashboardSettings'
import ScheduleSettings from './modules/ScheduleSettings'
import ScheduleRules from './modules/ScheduleRules'
import ChatSupportLines from './modules/ChatSupportLines'
import ChatWordRules from './modules/ChatWordRules'
import Integrations from './modules/Integrations'
import TaskAreas from './modules/TaskAreas' // Configuration › Task areas (Brittney 12/8)
import CedarParkAvailability from './modules/CedarParkAvailability' // Cedar Park same-day + callback form: team + certified agents (Becky 12/22)
import TaskHoursCaps from './modules/TaskHoursCaps' // weekly task hours cap + overtime approvals (Brittney 12/8)
import { EodPage } from './modules/EodReports'
import { initBranding } from './lib/branding'
import SmsConsentBanner from './components/SmsConsentBanner'
// --- Browser calling (2026-10-15) ---
// Twilio Voice JS SDK, click-to-call. Everyone EXCEPT agents, clients and CSRs can
// call (trainees never reach AuthedApp). Phone numbers are never sent to the
// browser — buttons pass a profile id and the server looks the number up.
// Typing a raw number on the dial pad is admin-only. All of this is also enforced
// server-side (can_place_calls() + the voice-token / voice-twiml edge functions).
// Add a call button anywhere:  import { CallButton } from './lib/voice'
//                              <CallButton profileId={p.id} name={p.full_name} />
import { VoiceProvider, RingBounce } from './lib/voice'
import Softphone from './components/Softphone'
import Phone from './modules/Phone'
// --- Dialer (Opsis Voice phase 1, 2026-10-15) ---
// Dialer = agent workspace (Ready → next contact → call → disposition).
// Campaigns = managers build campaigns, assign agents, load the queue, HubSpot webhook.
// Agents can only dial contacts the server hands them on campaigns they're assigned to;
// the calling token itself is gated by can_use_softphone() in the database.
import Dialer from './modules/Dialer'
import Campaigns from './modules/Campaigns'
// Inbound = business line routing + AI receptionist (page itself checks line membership / manager).
import Inbound from './modules/Inbound'
// Scripts = the guided call screens agents see (inbound + outbound); managers build them here.
import Scripts from './modules/Scripts'
// Call Reports = Five9-style custom reports (Call Log, Agent Occupancy, List Details) + scheduled emails.
import CallReports from './modules/CallReports'
// Workforce = Erlang C forecasting, staffing and capacity planning (inbound, outbound, speed to lead). 2026-11-09
// AI Speed to Lead = the AI agent that calls new leads in seconds, books, and hands off to live agents. 2026-11-09
import AiSpeedToLead from './modules/AiSpeedToLead'
const NO_CALL_ROLES = ['agent', 'client', 'csr']
const canPlaceCalls = appRole => !NO_CALL_ROLES.includes(appRole)
// Wraps the signed-in app in the calling provider. The Twilio library only loads on a
// first call. canCallPeople = team click-to-call (not agents); canDialNumbers = admins.
function MaybeVoice({ enabled, canCallPeople, canDialNumbers, children }) {
  return enabled
    ? <VoiceProvider canCallPeople={canCallPeople} canDialNumbers={canDialNumbers}>{children}<Softphone /></VoiceProvider>
    : children
}
// A tiny wrapper so the assessment route can read :appId from the URL and
// pass it into the form as a prop.
import { useParams } from 'react-router-dom'
import TechDay from './modules/TechDay'
import { useSocialAccess } from './lib/socialAccess'
import { useDriveAccess } from './lib/driveAccess'
import { useCedarParkAccess } from './lib/cedarParkAccess'
import TeamDrive from './modules/TeamDrive' // Team Drive: internal file + doc sharing (2026-12-18, staff only — no agents/clients)
import { useBroccoliAccess } from './lib/broccoliAccess'
import Social from './modules/Social' // Social posting: Facebook + Instagram scheduler (2026-12-03, admins only)
import VersionNotice from './components/VersionNotice'
import OwnerSettings from './modules/OwnerSettings'
// /profile = your own page; /profile/:id = anyone's page (Admins and Owners only; the database enforces it)
function ProfileRoute() {
  const { id } = useParams()
  return <Profile key={id || 'me'} profileId={id} />
}
function AssessmentRoute() {
  const { appId } = useParams()
  return <AssessmentForm applicationId={appId} />
}
// Public fallback for the old emailed /mock-call/:appId link. The normal path
// is now the "Schedule my mock call" tab inside the onboarding shell — by this
// stage candidates have a Command Center login, so they book there the same way
// they do their certification.
function MockCallRoute() {
  const { appId } = useParams()
  return <MockCallScheduler appId={appId} />
}
// Who's On — live check-in / current-task view (LiveStatus, shift-based) PLUS the
// team presence board (who's online, self-set status, OOO). LiveStatus self-scopes:
// admins/managers see the whole team. Gated by the 'live_status' page-key.
function LiveStatusPage() {
  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <h1 className="page-title">Who's On</h1>
        <p className="page-sub">Live check-ins and what each person is working on right now.</p>
      </div>
      <LiveStatus />
      <div style={{ marginTop: 28, marginBottom: 12 }}>
        <h2 className="page-title" style={{ fontSize: 20 }}>Team status</h2>
        <p className="page-sub">Who's online, everyone's self-set status, and who's out of office. Set your own from the button up top.</p>
      </div>
      <TeamStatus />
    </div>
  )
}
export default function App() {
  const { session, loading, isAdmin, appRole, clientId, inTraining, signOut } = useAuth()
  const [navOpen, setNavOpen] = useState(false)
  const location = useLocation()
  // apply the saved light/dark/system theme as early as possible
  useEffect(() => { initTheme(); initBranding() }, [])
  if (loading) return <div className="loading-screen">Loading…</div>
  // ---- PUBLIC routes (no login required) ----
  // These must be checked BEFORE the login gate so job applicants who aren't
  // signed in can reach the application and assessment forms.
  // /sms-consent is the agent SMS opt-in page — public on purpose (carrier/Twilio
  // review). Note it's an exact match: the admin report at /sms-consents is NOT public.
  const publicPaths = ['/apply', '/assessment', '/sms-consent', '/tech', '/f', '/intake-form', '/book', '/client', '/sign'] // /sign/:token = sign a contract // /f/:token = public poll/survey/form link // /tech/:token = FSM tech/rep phone page (secret link)
  const isPublic = publicPaths.some(p => location.pathname === p || location.pathname.startsWith(p + '/'))
  // /mock-call is public ONLY for someone with no session at all (the legacy
  // emailed link). Anyone signed in — client portal, trainee, staff — must fall
  // through to their own shell below, so this can never pre-empt the
  // appRole === 'client' gate.
  const isMockPublic = !session && (location.pathname === '/mock-call' || location.pathname.startsWith('/mock-call/'))
  // Password-reset landing page (the "Forgot password?" email link). It has to
  // render before the login gate: the link signs the person in with a short
  // recovery session, and without this route they were dropped into the app
  // (or the login screen) with no way to set the new password.
  if (location.pathname === '/reset-password') return <ResetPassword />
  if (isPublic || isMockPublic) {
    return (
      <Routes>
        <Route path="/apply" element={<ApplicationForm />} />
        <Route path="/assessment/:appId" element={<AssessmentRoute />} />
        <Route path="/assessment" element={<AssessmentForm />} />
        <Route path="/sms-consent" element={<SmsConsentForm />} />
        <Route path="/tech/:token" element={<TechDay />} />
        <Route path="/f/:token" element={<PublicForm />} />
        <Route path="/intake-form/:token" element={<PublicIntake />} />
        <Route path="/book/:token" element={<PublicBooking />} />
        <Route path="/client/:token" element={<ClientPage />} />
        <Route path="/sign/:token" element={<SignContract />} />
        <Route path="/mock-call/:appId" element={<MockCallRoute />} />
        <Route path="/mock-call" element={<Login />} />
      </Routes>
    )
  }
  // Executive Desk portal (Becky 12/10): <desk>.opsiscx.com shows only that desk, branded, with its own sign-in page.
  const deskSub = deskSubdomain()
  if (deskSub) return <DeskPortal sub={deskSub} session={session} />
  if (!session) return <Login />
  // External CSR login (a brand's front-desk employee in the GarageCo coaching
  // program): a branded shell that shows ONLY their own coaching scorecard.
  // Must come before every other gate. The database enforces this too — CSR
  // logins are blocked from every table/RPC except their scorecard.
  if (appRole === 'csr') return <CsrPortal session={session} />
  // Opsis QA portal v2 preview for Opsis QA staff — exactly what a client account admin sees
  // (GarageCo by default). Full-screen, outside the Command Center shell. Changes made here are real.
const isQaStaff = isAdmin || ['owner', 'admin', 'asc', 'certification', 'quality', 'marketing', 'support'].includes(String(appRole || '').toLowerCase())
  // 12/7 (Brittney/Kerri): a portal scorecard link (garageco.opsiscx.com/#v=csr&agent=…, e.g. from Turri's
  // weekly CSR posts) opened by Opsis staff used to land on Command Center's home page. Staff now go straight to
  // the same view in the portal preview; client logins keep getting their own portal, as before.
  if (location.pathname === '/' && isQaStaff && !inTraining && /^#v=/.test(location.hash || '')) {
    return <Navigate to={{ pathname: '/opsis-qa', hash: location.hash }} replace />
  }
  if (location.pathname === '/opsis-qa' && isQaStaff && !inTraining) {
    // ?client=<id> picks the portal (Portals ▾ menu); no param = GarageCo, as before.
    // the Thanksgiving banner shows here too, so staff can see exactly what the client portal shows
    return <TwoStepGate session={session}><StaffPortal OpsisQAPortal={OpsisQAPortal} defaultLogo={OPSIS_CX_PORTAL_LOGO} hasCsrs={canAny(appRole, 'quality_audit.call_reviews')} onSignOut={() => signOut()} /><PortalThanksgiving /></TwoStepGate>
  }
  // External client-portal login: a branded, single-purpose shell that shows ONLY
  // Call QA (their own data, RLS-enforced — CallRail/LightSpeed only, never Five9)
  // plus the CSR Scorecards for the CSRs they manage.
  // No sidebar, no other modules.
  if (appRole === 'client') return <ClientPortal session={session} clientId={clientId} />
  // New hires in the pipeline are locked to a Certification-only view until an
  // admin marks them Hired (which clears in_training). No sidebar, no other modules.
  if (inTraining) return <TraineePortal session={session} />
  // Two-step login (12/18, optional): only people who turned it on are asked for their authenticator-app code.
  return <TwoStepGate session={session}><AuthedApp session={session} isAdmin={isAdmin} appRole={appRole} navOpen={navOpen} setNavOpen={setNavOpen} location={location} /></TwoStepGate>
}
// CSR portal — branded, single-page shell with the CSR's own coaching scorecard.
function CsrPortal({ session }) {
  const { signOut } = useAuth()
  const [brand, setBrand] = useState(null)          // { portal_name, portal_accent, portal_logo_url }
  const [mustChange, setMustChange] = useState(null) // null = still checking
  // Phone tab (2026-11-10): CSRs set up to take or make calls get the phone first.
  const [hasPhone, setHasPhone] = useState(false)
  const [phoneChecked, setPhoneChecked] = useState(false)
  // New CSR view (Becky 11/30): one left menu (Phone if on, Coaching Hub, Practice). RPC csr_view_get says
  // whether this login gets it (test logins now, a company switch later) and whether the phone is allowed.
  const [view, setView] = useState(null) // { new_view, phone_allowed }
  const [tab, setTab] = useState(() => { try { return localStorage.getItem('csr-tab') || 'phone' } catch { return 'phone' } })
  const pickTab = (t) => { setTab(t); try { localStorage.setItem('csr-tab', t) } catch { /* private mode */ } }

  useEffect(() => {
    let active = true
    supabase.from('profiles').select('must_change_password').eq('id', session.user.id).single()
      .then(({ data }) => { if (active) setMustChange(!!data?.must_change_password) })
      .catch(() => { if (active) setMustChange(false) })
    supabase.rpc('csr_phone_get')
      .then(({ data }) => { if (active) { setHasPhone(!!(data && (data.manual || (data.lines || []).length))); setPhoneChecked(true) } })
      .catch(() => { if (active) setPhoneChecked(true) })
    supabase.rpc('csr_view_get')
      .then(({ data }) => { if (active) setView(data || {}) })
      .catch(() => { if (active) setView({}) })
    return () => { active = false }
  }, [session.user.id])

  useEffect(() => {
    let active = true
    // CSRs can't read the clients table directly; branding comes from an RPC.
    supabase.rpc('csr_portal_branding')
      .then(({ data }) => { if (active) setBrand(data || {}) })
      .catch(() => { if (active) setBrand({}) })
    return () => { active = false }
  }, [session.user.id])

  if (mustChange === null || brand === null || view === null || !phoneChecked) return <div className="loading-screen">Loading…</div>
  if (mustChange) return <ChangePassword forced onDone={() => setMustChange(false)} />
  if (view.new_view) return <OpsisQAPortal csrSelf csrPhone={hasPhone && !!view.phone_allowed} csrHub={view.hub !== false} logo={brand.portal_logo_url || undefined} onSignOut={() => signOut()} />

  const accent = brand.portal_accent || '#0f766e'
  const name = brand.portal_name || 'GarageCo'
  return (
    <div style={{ minHeight: '100vh', background: 'light-dark(#f1f5f9, #1b2327)' }}>
      <header style={{ background: accent, color: '#fff', padding: '0 20px', minHeight: 58, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {brand.portal_logo_url
            ? <img src={brand.portal_logo_url} alt={name} style={{ height: 32, width: 'auto', borderRadius: 4, background: '#fff', padding: 2 }} />
            : <div style={{ fontWeight: 800, fontSize: 18, letterSpacing: 0.3 }}>{name}</div>}
          {hasPhone
            ? <div style={{ display: 'flex', gap: 6 }}>
                {[['phone', 'Phone'], ['scorecard', 'My Scorecard']].map(([k, l]) => (
                  <button key={k} onClick={() => pickTab(k)} style={{ background: tab === k ? '#fff' : 'rgba(255,255,255,0.12)', color: tab === k ? accent : '#fff', border: '1px solid rgba(255,255,255,0.35)', padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontWeight: 700, fontSize: 13 }}>{l}</button>
                ))}
              </div>
            : <span style={{ fontSize: 13, opacity: 0.85 }}>My Coaching Scorecard</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <AccountSwitcher />
          <span style={{ fontSize: 13, opacity: 0.9 }}>{session.user.email}</span>
          <button onClick={() => signOut()} style={{ background: 'rgba(255,255,255,0.18)', color: '#fff', border: '1px solid rgba(255,255,255,0.35)', padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Sign out</button>
        </div>
      </header>
      {hasPhone
        ? <MaybeVoice enabled canCallPeople={false} canDialNumbers={false}>
            {/* keep the phone mounted while on the Scorecard so calls still ring */}
            {/* a ringing call jumps the CSR to the Phone tab (guided call screen + script) — Becky 11/22 */}
            <RingBounce onRing={() => pickTab('phone')} />
            <div style={{ display: tab === 'phone' ? 'block' : 'none' }}><CsrPhone accent={accent} /></div>
            {tab !== 'phone' && <CsrScorecard supabase={supabase} mode="csr" accent={accent} />}
          </MaybeVoice>
        : <CsrScorecard supabase={supabase} mode="csr" accent={accent} />}
      <footer style={{ textAlign: 'center', color: '#94a3b8', fontSize: 12, padding: '24px 0 32px' }}>Powered by Opsis CX</footer>
    </div>
  )
}
// External client portal — a branded, single-page shell that renders ONLY the
// Call QA module in portal mode, plus CSR Scorecards. Clients see their own calls
// (RLS-enforced), can export and add notes, but never manager controls or any other module.
// Default portal logo for any company that hasn't uploaded its own: Opsis CX, never another client's (Becky 11/23).
const OPSIS_CX_PORTAL_LOGO = 'https://dqvuviyqrcrgapmxkoyx.supabase.co/storage/v1/object/public/portal-assets/9726e6eb-1364-4dba-8ddb-10c07a408ecb/logo-1793310857674.png'
function ClientPortal({ session, clientId }) {
  const { signOut, user } = useAuth()   // user is needed by PushEnrollmentBanner below
  const [brand, setBrand] = useState(null)          // { portal_name, portal_accent, portal_logo_url, name }
  const [mustChange, setMustChange] = useState(null) // null = still checking
  const [hasCsrs, setHasCsrs] = useState(false)       // only show the tab when this login manages CSRs
  // The classic Call QA view was retired 12/17/2026 (Becky): every client login gets the Opsis QA portal.

  useEffect(() => {
    let active = true
    supabase.from('profiles').select('must_change_password').eq('id', session.user.id).single()
      .then(({ data }) => { if (active) setMustChange(!!data?.must_change_password) })
      .catch(() => { if (active) setMustChange(false) })
    return () => { active = false }
  }, [session.user.id])

  useEffect(() => {
    let active = true
    if (!clientId) { setBrand({}); return }
    supabase.from('clients').select('name, portal_name, portal_accent, portal_logo_url, portal_v2').eq('id', clientId).maybeSingle()
      .then(({ data }) => { if (active) setBrand(data || {}) })
      .catch(() => { if (active) setBrand({}) })
    return () => { active = false }
  }, [clientId])

  useEffect(() => {
    let active = true
    supabase.rpc('csr_roster')
      .then(({ data }) => { if (active) setHasCsrs(Array.isArray(data) && data.length > 0) })
      .catch(() => {})
    return () => { active = false }
  }, [session.user.id])

  if (mustChange === null || brand === null) return <div className="loading-screen">Loading…</div>
  if (mustChange) return <ChangePassword forced onDone={() => setMustChange(false)} />

  return <><OpsisQAPortal logo={brand.portal_logo_url || undefined} hasCsrs={hasCsrs} csrMode="manager"
    onSignOut={() => signOut()} /><PortalThanksgiving /></>
}
// New-hire onboarding shell — a Certification-only view. New hires keep their agent
// account (so certification data works exactly as it does for agents) but are locked
// here — no sidebar, no other modules — until an admin marks them Hired, which clears
// in_training (finish_onboarding). Questions route to onboarding@opsiscx.com.
function TraineePortal({ session }) {
  const { signOut } = useAuth()
  // 12/30 (Becky, Kelly Crandall): "Start the course" sent new hires to /my-courses, but this screen only has
  // tabs, so nothing happened. Now the button opens the course here, and those two web addresses pick the tab.
  const loc = useLocation()
  const [tab, setTab] = useState(loc.pathname === '/my-courses' ? 'courses' : 'certs')
  const [startCert, setStartCert] = useState(null), tabsRef = useRef(null)
  useEffect(() => { if (loc.pathname === '/my-courses') setTab('courses'); else if (loc.pathname === '/my-certifications') setTab('certs') }, [loc.pathname, loc.key])
  const openCourse = (certId) => { setStartCert(certId || null); setTab('courses'); setTimeout(() => tabsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60) }   // on a phone the course sits below the checklist, so bring it into view
  const [mustChange, setMustChange] = useState(null)
  // Is this person at the mock-call step? If so they get a booking tab here —
  // same place they do their certification, no separate link to keep track of.
  const [mock, setMock] = useState(null)   // {ok, status, booked, provider_name}
  useEffect(() => {
    let active = true
    supabase.from('profiles').select('must_change_password').eq('id', session.user.id).single()
      .then(({ data }) => { if (active) setMustChange(!!data?.must_change_password) })
      .catch(() => { if (active) setMustChange(false) })
    return () => { active = false }
  }, [session.user.id])
  // 12/30: checked again when they come back to the page and once a minute, so the tab appears as soon as we move
  // them to Mock call. (It used to check only when the page first loaded, so an open page never showed it.)
  useEffect(() => {
    let active = true, had = false
    const check = () => supabase.rpc('get_my_mock_application')
      .then(({ data, error }) => {
        if (!active || error) return
        setMock(data || { ok: false })
        // Land straight on booking when that's the step they're on — either
        // because they followed the email link or because it's simply what's
        // next for them. Only the first time, so we never pull them off another tab.
        if (data?.ok && !data?.booked && !had) setTab('mock')
        had = !!data?.ok
      }, () => {})
    const back = () => { if (document.visibilityState === 'visible') check() }
    check()
    const t = setInterval(back, 60000)
    document.addEventListener('visibilitychange', back)
    return () => { active = false; clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [session.user.id])
  // 2026-09-03 (Becky): once the certification is PASSED, a hire may start
  // taking intervals ("nesting") before the pipeline reaches Hired — so the
  // Schedule and Trade Board unlock here. Everything else stays locked.
  const [certPassed, setCertPassed] = useState(false)
  useEffect(() => {
    let active = true
    supabase.from('agent_cert_records').select('id').eq('profile_id', session.user.id).eq('status', 'passed').limit(1)
      .then(({ data }) => { if (active) setCertPassed(!!(data && data.length)) })
      .catch(() => {})
    return () => { active = false }
  }, [session.user.id])
  if (mustChange === null) return <div className="loading-screen">Loading…</div>
  if (mustChange) return <ChangePassword forced onDone={() => setMustChange(false)} />

  const tabBtn = (k, label) => (
    <button onClick={() => { setStartCert(null); setTab(k) }} style={{ background: tab === k ? '#0077B6' : 'transparent', color: tab === k ? '#fff' : '#0f172a', border: '1px solid #0077B6', padding: '6px 14px', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>{label}</button>
  )
  return (
    <div style={{ minHeight: '100vh', background: 'light-dark(#f1f5f9, #1b2327)' }}>
      <header style={{ background: '#0077B6', color: '#fff', padding: '0 20px', height: 58, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>Opsis Command Center</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span style={{ fontSize: 13, opacity: 0.9 }}>{session.user.email}</span>
          <button onClick={() => signOut()} style={{ background: 'rgba(255,255,255,0.18)', color: '#fff', border: '1px solid rgba(255,255,255,0.35)', padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Sign out</button>
        </div>
      </header>
      <div style={{ maxWidth: 1000, margin: '0 auto', padding: '20px 16px 40px' }}>
        <div style={{ background: 'light-dark(#eff6ff, #1b2327)', border: '1px solid light-dark(#bfdbfe, #2b4464)', color: 'light-dark(#1e3a8a, #7591e1)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 14 }}>
          {mock?.ok && !mock?.booked && mock?.ai
            ? <>🎧 You're almost done! Your last step is a short <strong>mock call</strong> from Five9. Your number, code and steps are on the <strong>My mock call</strong> tab below.</>
            : mock?.ok && !mock?.booked
            ? <>🎧 You're almost done! Your last step is a <strong>mock call</strong> with {mock.provider_name || 'our team'} — pick a time on the <strong>Schedule my mock call</strong> tab below.</>
            : mock?.ok && mock?.booked
              ? <>🎧 Your <strong>mock call</strong> is booked — see the details on the <strong>My mock call</strong> tab below.</>
              : <>👋 Welcome! Your first step is <strong>certification</strong> — complete it below to move forward in onboarding. The rest of Command Center unlocks once you're all set.</>}
          <div style={{ marginTop: 6 }}>Questions? Email <a href="mailto:onboarding@opsiscx.com" style={{ color: 'light-dark(#1d4ed8, #7090eb)', fontWeight: 600 }}>onboarding@opsiscx.com</a>.</div>
        </div>
        <OnboardingProgress onGo={(k) => { if (k === 'courses') openCourse('next'); else if (k !== 'mock' || mock?.ok) setTab(k) }} />
        <div ref={tabsRef} style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', scrollMarginTop: 12 }}>
          {tabBtn('certs', 'My Certifications')}
          {tabBtn('courses', 'My Courses')}
          {mock?.ok && tabBtn('mock', (mock?.booked || mock?.ai) ? '🎧 My mock call' : '🎧 Schedule my mock call')}
          {certPassed && tabBtn('schedule', '◷ Schedule')}
          {certPassed && tabBtn('trades', '🔁 Trade Board')}
        </div>
        {certPassed && (tab === 'schedule' || tab === 'trades') && (
          <div style={{ background: 'light-dark(#f0fdf4, #13391f)', border: '1px solid light-dark(#bbf7d0, #2b643f)', color: 'light-dark(#14532d, #2db964)', borderRadius: 12, padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
            🎉 Certification passed! You can look at the schedule now. You can pick up intervals as soon as you pass your mock call and we mark you as hired.
          </div>
        )}
        {tab === 'mock' ? <MockCallScheduler embedded />
          : tab === 'schedule' && certPassed ? <Schedule />
          : tab === 'trades' && certPassed ? <TradeBoardChannel />
          : tab === 'certs' ? <MyCertifications onStart={openCourse} /> : <MyCourses key={startCert || 'all'} startCert={startCert} />}
      </div>
      <footer style={{ textAlign: 'center', color: '#94a3b8', fontSize: 12, padding: '24px 0 32px' }}>Opsis CX</footer>
    </div>
  )
}
// Everything behind the login gate. Split out so the must-change-password
// check can run with a session guaranteed to exist.
function AuthedApp({ session, isAdmin, appRole, navOpen, setNavOpen, location }) {
  // Dashboard (redesign 2026-11-04): Overview or Client/Project access (new permissions), else the old rule.
  // One-platform menu (11/24): Overview is the home page; the staffing Dashboard moves to /dashboard.
  const [oneMenu] = useOneMenu()
  const callAs = useCallAssignments(session?.user?.id)
  const wsTabs = useWorkspaceTabs()   // Tools & plans (12/3): pages turned off for this workspace
  const { level, roles } = useAuth()   // Admin settings pages check their own checkbox (12/1)
  const canSeeDashboard = usingNewPermissions() ? (hasPerm('dashboard.overview') || hasPerm('dashboard.client')) : canAny(appRole, 'dashboard')
  // RSN pipeline visibility — DB-gated (admins, marketing role, or 'access/rsn' tag).
  const rsnOk = useRsnAccess()
  const socialOk = useSocialAccess() // admins + social_users
  const cedarOk = useCedarParkAccess() // Cedar Park form: team + certified agents
  const driveOk = useDriveAccess() // Team Drive: staff only (DB: is_staff())
  const broccoliOk = useBroccoliAccess() // admins + broccoli_users (Sarah, Kerri)
  const fin = useFinanceAccess()   // null while checking, then { manager, submitter }
  // Presence heartbeat — quietly marks this user online while the app is open
  // (feeds the Who's On page and presence dots).
  usePresenceHeartbeat()
  // Agents handed the shared temporary password must set their own before
  // they can use the app. Checked once, on load.
  const [mustChange, setMustChange] = useState(null) // null = still checking
  useEffect(() => {
    let active = true
    supabase.from('profiles').select('must_change_password').eq('id', session.user.id).single()
      .then(({ data }) => { if (active) setMustChange(!!data?.must_change_password) })
      .catch(() => { if (active) setMustChange(false) }) // never lock someone out on an error
    return () => { active = false }
  }, [session.user.id])
  if (mustChange === null) return <div className="loading-screen">Loading…</div>
  if (mustChange) return <ChangePassword forced onDone={() => setMustChange(false)} />
  return (
    <MaybeVoice enabled canCallPeople={canPlaceCalls(appRole)} canDialNumbers={!!isAdmin}>
    <UnreadProvider>
    <RefreshProvider>
      {/* Full-screen meeting alert at T-10 and T-2. Internal staff only —
          it sits inside AuthedApp, which the client portal never reaches. */}
      <MeetingReminder />
      <LsaReminderPopup />
      {/* 12/24: giant alert for new website leads. Who gets it: lead_alert_recipients() in the database */}
      <NewLeadPopup />
      <PhotoNudge />
      <UpdatePopup />
      <VersionNotice />
      {/* holiday decorations (date-based; each person can turn off in Settings) */}
      <Seasonal />
      <NewYearCountdown />
      <ReminderPopup />
      {/* 12/28 (Becky): vision board once a day. Who has it: my_year_settings in the database */}
      <MyYearDaily />
      <TurriGuide />
      {/* 12/16: keeps a Live Listen call playing (with Open / Stop) while the auditor is on other pages */}
      <LiveListenBar />
      <div className="app">
        <Sidebar open={navOpen} onNavigate={() => setNavOpen(false)} />
        {/* tap-to-close backdrop, only visible on mobile when the nav is open */}
        {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} />}
        <main className="main">
          {/* Two-row header (2026-11-02): navigation bar + work bar. See components/AppHeader.jsx */}
          <AppHeader title={titleFor(location.pathname)} onToggleNav={() => setNavOpen(o => !o)} showChat={canAny(appRole, 'chat')} />
          <div className="content">
            {/* Nudge for anyone who hasn't answered the SMS opt-in yet. Never opts
                anyone in by itself — it links to the real consent form. */}
            <SmsConsentBanner userId={session.user.id} />
            {/* Per-device notifications: turns on quietly where already allowed, otherwise
                a one-tap banner. Never shows on a device where they turned it off. */}
            <PushEnrollmentBanner profileId={session.user.id} />
            {['/', '/overview', '/my-coaching'].includes(location.pathname) && <InvoiceReadyCard />}
            <RefreshBoundary>
            <AdminFrame path={location.pathname}>
            {isAdminPath(location.pathname) && !canOpenSetting(location.pathname, { isAdmin, isOwner: (level >= 100 || (roles || []).includes('owner')), appRole }) ? <NoAccess /> :
             oneMenu && offMatch(wsTabs.off, location.pathname) ? <TabOff path={offMatch(wsTabs.off, location.pathname)} /> :
             // 12/8 (Brittney): on the new permission system a page opens only with one of its boxes (same list the sidebar uses).
             usingNewPermissions() && location.pathname !== '/' && NEW_PAGE_PERMS[location.pathname.replace(/\/+$/, '') || '/'] && ![].concat(NEW_PAGE_PERMS[location.pathname.replace(/\/+$/, '') || '/']).some(k => hasPerm(k)) ? <NoAccess /> :
            <Routes>
              <Route path="/admin" element={<AdminHome />} />
              <Route path="/owner-settings" element={<OwnerSettings />} />
              <Route path="/sidebar-menu" element={<SidebarMenuEditor />} />
              <Route path="/tools" element={<ToolsOnOff />} />
              <Route path="/cc-clients" element={(isAdmin || canAny(appRole, 'clients.view_only')) ? <CcClients /> : <NoAccess />} />
              <Route path="/" element={canSeeDashboard ? (oneMenu ? <Overview /> : <Dashboard />) : <Profile />} />
              {/* Schedule cleanup (12/1): with the one-platform menu these pages are tabs on Schedule. */}
              <Route path="/dashboard" element={oneMenu ? <Navigate to="/schedule?tab=staffing" replace /> : canSeeDashboard ? <Dashboard /> : <NoAccess />} />
              {/* 12/14 (Becky): My phone mirrors the GarageCo portal's phone exactly (CsrPhone); the old AgentPhone page is kept in the repo for now */}
              <Route path="/my-phone" element={(usingNewPermissions() ? hasPerm('myphone.view') && (hasPerm('phone.anytime') || callAs.inQueue || callAs.onCampaign || !callAs.loaded) : true) ? <CsrPhone accent="#021116" /> : <NoAccess />} />
              <Route path="/overview" element={canSeeDashboard ? <Overview /> : <NoAccess />} />
              <Route path="/w/:view" element={(usingNewPermissions() || isPortalStaff(isAdmin, appRole)) ? <WorkspacePage /> : <NoAccess />} />
              <Route path="/calendar" element={<Calendar />} />
              {/* Mock-call booking for anyone signed in but no longer in_training
                  (e.g. unlocked early) — trainees get it as a tab instead. */}
              <Route path="/mock-call" element={<MockCallScheduler embedded />} />
              <Route path="/mock-call/:appId" element={<MockCallRoute />} />
              <Route path="/settings" element={<Settings />} />
                            <Route path="/profile" element={<Profile />} />
              <Route path="/profile/:id" element={<ProfileRoute />} />
              {/* Self-service roles (new permissions system) — falls back to the old page where it isn't switched on yet */}
              <Route path="/roles" element={usingNewPermissions()
                ? ((hasPerm('admin.roles') || hasPerm('admin.assign') || hasPerm('admin.fence_view') || hasPerm('admin.fence_edit') || hasPerm('admin.ws_access_view') || hasPerm('admin.ws_access_edit') || hasPerm('pools.view') || hasPerm('pools.members') || hasPerm('tags.manage') || hasPerm('tags.assign')) ? <RolesManager /> : <NoAccess />)
                : (isAdmin ? <RolesPermissions /> : <NoAccess />)} />
              {/* Service account now lives on the Turri settings page (12/3) */}
              <Route path="/service-account" element={<Navigate to="/turri?tab=account" replace />} />
              <Route path="/turri" element={isAdmin ? <TurriSettings /> : <NoAccess />} />
              {/* @Turri change requests waiting for approval (12/4); RLS shows approvers everything, others only their own */}
              <Route path="/turri-requests" element={<TurriRequests />} />
              {/* Team Drive — staff only, no agents or clients (DB: is_staff() + drive_access()) */}
              <Route path="/drive" element={driveOk === null ? <p className="page-sub">Loading…</p> : driveOk ? <TeamDrive /> : <NoAccess />} />
              {/* Social — admins + people in social_users (DB: can_use_social()) */}
              <Route path="/social" element={socialOk === null ? <p className="page-sub">Loading…</p> : socialOk ? <Social /> : <NoAccess />} />
              {/* SMS Consent report — admin only. Also enforced server-side:
                  sms_consents / sms_consent_status are readable only by is_app_admin(). */}
              <Route path="/sms-consents" element={isAdmin ? <SmsConsentReport /> : <NoAccess />} />
              {/* Backend (2026-11-04): content that powers Command Center */}
              <Route path="/chat-words" element={(usingNewPermissions() ? (hasPerm('settings.chat_words') || hasPerm('chat.words_manage')) : isAdmin) ? <ChatWordRules /> : <NoAccess />} />
              <Route path="/chat-support" element={(usingNewPermissions() ? (hasPerm('settings.chat_support') || hasPerm('chat.support_manage')) : isAdmin) ? <ChatSupportLines /> : <NoAccess />} />
              <Route path="/integrations" element={(usingNewPermissions() ? ['settings.integrations', 'integrations.view'].some(k => hasPerm(k)) : isAdmin) ? <Integrations /> : <NoAccess />} />
              <Route path="/schedule-rules" element={(usingNewPermissions() ? (hasPerm('settings.schedule_rules') || hasPerm('schedule.rules_view')) : isAdmin) ? <ScheduleRules /> : <NoAccess />} />
              <Route path="/schedule-settings" element={(usingNewPermissions() ? ['settings.schedule_settings', 'schedule.settings_edit', 'schedule.views_manage', 'schedule.views_access'].some(k => hasPerm(k)) : isAdmin) ? <ScheduleSettings /> : <NoAccess />} />
              <Route path="/dashboard-settings" element={(usingNewPermissions() ? (hasPerm('settings.dashboard') || hasPerm('admin.dashboard_settings')) : isAdmin) ? <DashboardSettings /> : <NoAccess />} />
              <Route path="/alerts" element={(usingNewPermissions() ? ['settings.alerts', 'alerts.nudges', 'alerts.open', 'alerts.audience'].some(k => hasPerm(k)) : isAdmin) ? <AlertSettings /> : <NoAccess />} />
              <Route path="/branding" element={(usingNewPermissions() ? ['settings.branding', 'branding.colors', 'branding.logo', 'branding.sidebar'].some(k => hasPerm(k)) : isAdmin) ? <Branding /> : <NoAccess />} />
              <Route path="/backend/quotes" element={(usingNewPermissions() ? (hasPerm('settings.quotes') || hasPerm('content.quotes')) : isAdmin) ? <DailyQuotes /> : <NoAccess />} />
              <Route path="/backend/spotlight" element={(usingNewPermissions() ? (hasPerm('settings.spotlight') || hasPerm('content.spotlight')) : isAdmin) ? <Spotlight /> : <NoAccess />} />
              {/* Phone — click-to-call directory + call history. Everyone except agents/clients/CSRs
                  (matches can_place_calls() on the server). */}
              <Route path="/phone" element={(usingNewPermissions() ? hasPerm('phonedir.view') : canPlaceCalls(appRole)) ? <Phone /> : <NoAccess />} />
              {/* Dialer — anyone; the page shows only campaigns they're assigned to (dialer_my_campaigns). */}
              <Route path="/dialer" element={(usingNewPermissions() ? hasPerm('dialer.view') && (hasPerm('phone.anytime') || callAs.onCampaign || !callAs.loaded) : true) ? <Dialer /> : <NoAccess />} />
              {/* Campaigns — managers (same rule as Phone; RLS can_manage_dialer() enforces it). */}
              <Route path="/campaigns" element={(usingNewPermissions() ? hasPerm('campaigns.view') : canPlaceCalls(appRole)) ? <Campaigns /> : <NoAccess />} />
              {/* Inbound — line members + managers (page + RPCs enforce it). */}
              <Route path="/inbound" element={(usingNewPermissions() ? hasPerm('inbound.view') : true) ? <Inbound /> : <NoAccess />} />
              {/* Scripts — managers (RLS can_manage_dialer() on call_scripts enforces it). */}
              <Route path="/scripts" element={canPlaceCalls(appRole) ? <Scripts /> : <NoAccess />} />
              {/* Test a web lead — any signed-in team member can submit themselves as an Opsis Overhead Doors (made-up brand) test lead. */}
              <Route path="/test-lead" element={<TestLead />} />
              {/* Call Reports — managers (report_data RPC checks can_manage_dialer()). */}
              <Route path="/workforce" element={(usingNewPermissions() ? hasPerm('workforce.view') : (canPlaceCalls(appRole) || isPortalStaff(isAdmin, appRole))) ? <WorkforcePage /> : <NoAccess />} />
              <Route path="/ai-speed-to-lead" element={(usingNewPermissions() ? hasPerm('s2l.view') : canPlaceCalls(appRole)) ? <AiSpeedToLead /> : <NoAccess />} />
              <Route path="/reporting/calls" element={canPlaceCalls(appRole) ? <CallReports /> : <NoAccess />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="/knowledge" element={<KnowledgeBase />} />
              {/* Scorecard merge (12/2, staging): with the one-platform menu the old Scorecard is retired — managers go to
                  the CSR Scorecards, agents to their own card. The classic menu keeps the old page.
                  12/2: one Scorecard page with My scorecard + Agents tabs; /my-scorecard and /w/csrs land on it. */}
              <Route path="/scorecard" element={oneMenu ? <ScorecardPage /> : canAny(appRole, 'service_performance_scorecard') ? <Scorecard /> : <NoAccess />} />
              {/* 12/30 (Becky): agents' own coaching hub. ah_access() in the database decides who gets in. */}
              <Route path="/my-invoices" element={<MyInvoices />} />
              <Route path="/my-coaching/*" element={<AgentHub />} />
              <Route path="/agent-coaching/*" element={<AgentHubTeam />} />
              <Route path="/scorecard/mine" element={<ScorecardPage fixedTab="mine" />} />
              <Route path="/scorecard/agents" element={<ScorecardPage fixedTab="agents" />} />
              <Route path="/scorecard/setup" element={<ScorecardSetup />} />
              <Route path="/client-dashboard/setup" element={isPortalStaff(isAdmin, appRole) ? <ClientDashboardSetup /> : <NoAccess />} />
              <Route path="/business-reviews/setup" element={isPortalStaff(isAdmin, appRole) ? <BizReviewSetup /> : <NoAccess />} />
              <Route path="/wallboard/setup" element={isPortalStaff(isAdmin, appRole) ? <WallboardSetup /> : <NoAccess />} />
              <Route path="/supervisor/setup" element={isPortalStaff(isAdmin, appRole) ? <SupervisorSetup /> : <NoAccess />} />
              <Route path="/coaching/setup" element={(usingNewPermissions() ? ['coaching.setup', 'coaching.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={COACHING_SPEC} /> : <NoAccess />} />
              <Route path="/coaching-hub/setup" element={(usingNewPermissions() ? ['hub.setup', 'hub.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={HUB_SPEC} /> : <NoAccess />} />
              <Route path="/coach-view/setup" element={(usingNewPermissions() ? ['coachview.setup', 'coachview.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={COACHVIEW_SPEC} /> : <NoAccess />} />
              <Route path="/learning/setup" element={(usingNewPermissions() ? ['learning.setup', 'learning.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={LEARNING_SPEC} /> : <NoAccess />} />
              <Route path="/ai-csr/setup" element={(usingNewPermissions() ? ['aicsr.setup', 'aicsr.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={AICSR_SPEC} /> : <NoAccess />} />
              <Route path="/ai-speed-to-lead/setup" element={(usingNewPermissions() ? ['s2l.setup', 's2l.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={S2L_SPEC} /> : <NoAccess />} />
              <Route path="/call-qa/setup" element={(usingNewPermissions() ? ['callqa.setup', 'callqa.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={CALLQA_SPEC} /> : <NoAccess />} />
              <Route path="/practice/setup" element={(usingNewPermissions() ? ['practice.setup', 'practice.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={PRACTICE_SPEC} /> : <NoAccess />} />
              <Route path="/quality/setup" element={(usingNewPermissions() ? ['quality.setup', 'quality.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={QUALITY_SPEC} /> : <NoAccess />} />
              <Route path="/call-reviews/setup" element={(usingNewPermissions() ? ['callrev.setup', 'callrev.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={CALLREV_SPEC} /> : <NoAccess />} />
              <Route path="/calibration/setup" element={(usingNewPermissions() ? ['calib.setup', 'calib.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={CALIB_SPEC} /> : <NoAccess />} />
              <Route path="/price-talk/setup" element={(usingNewPermissions() ? ['pricetalk.setup', 'pricetalk.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={PRICE_TALK_SPEC} /> : <NoAccess />} />
              <Route path="/revenue/setup" element={(usingNewPermissions() ? ['revenue.setup', 'revenue.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={REVENUE_SPEC} /> : <NoAccess />} />
              <Route path="/card-capture/setup" element={(usingNewPermissions() ? ['cardcap.setup', 'cardcap.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <CardCaptureSetup /> : <NoAccess />} />
              <Route path="/my-phone/setup" element={(usingNewPermissions() ? ['myphone.setup', 'myphone.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={MYPHONE_SPEC} /> : <NoAccess />} />
              <Route path="/dialer/setup" element={(usingNewPermissions() ? ['dialer.setup', 'dialer.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={DIALER_SPEC} /> : <NoAccess />} />
              <Route path="/campaigns/setup" element={(usingNewPermissions() ? ['campaigns.setup', 'campaigns.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={CAMPAIGNS_SPEC} /> : <NoAccess />} />
              <Route path="/inbound/setup" element={(usingNewPermissions() ? ['inbound.setup', 'inbound.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={INBOUND_SPEC} /> : <NoAccess />} />
              <Route path="/phone/setup" element={(usingNewPermissions() ? ['phonedir.setup', 'phonedir.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={PHONEDIR_SPEC} /> : <NoAccess />} />
              <Route path="/web-chat/setup" element={(usingNewPermissions() ? ['webchat.setup', 'webchat.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={WEBCHAT_SPEC} /> : <NoAccess />} />
              <Route path="/client-reports/setup" element={(usingNewPermissions() ? ['clientrpt.setup', 'clientrpt.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={CLIENTRPT_SPEC} /> : <NoAccess />} />
              <Route path="/tasks/setup" element={(usingNewPermissions() ? ['cftasks.setup', 'cftasks.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={TASKS_SPEC} /> : <NoAccess />} />
              <Route path="/finance/setup" element={(usingNewPermissions() ? ['finance.setup', 'finance.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={FINANCE_SPEC} /> : <NoAccess />} />
              <Route path="/submit-purchase/setup" element={(usingNewPermissions() ? ['purchase.setup', 'purchase.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={PURCHASE_SPEC} /> : <NoAccess />} />
              <Route path="/hiring/setup" element={(usingNewPermissions() ? ['hiring.setup', 'hiring.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={HIRING_SPEC} /> : <NoAccess />} />
              <Route path="/reporting/setup" element={(usingNewPermissions() ? ['reporting.setup', 'reporting.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={REPORTING_SPEC} /> : <NoAccess />} />
              <Route path="/reporting/hourly/setup" element={(usingNewPermissions() ? ['hourly.setup', 'hourly.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={HOURLY_SPEC} /> : <NoAccess />} />
              <Route path="/sales-setup" element={(usingNewPermissions() ? ['sales.setup', 'sales.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={SALES_SPEC} /> : <NoAccess />} />
              <Route path="/social/setup" element={(usingNewPermissions() ? ['social.setup', 'social.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PageSetup spec={SOCIAL_SPEC} /> : <NoAccess />} />
              <Route path="/account-automations/setup" element={(usingNewPermissions() ? ['accounts.setup', 'accounts.setup_edit', 'accounts.setup_history'].some(k => hasPerm(k)) : isAdmin) ? <AccountAutomations /> : <NoAccess />} />
              <Route path="/guide/setup" element={(usingNewPermissions() ? ['guide.setup', 'guide.setup_edit', 'guide.setup_progress'].some(k => hasPerm(k)) : isAdmin) ? <GuideSetup /> : <NoAccess />} />
              <Route path="/cedar-park-availability" element={cedarOk === null ? <p className="page-sub">Loading…</p> : cedarOk ? <CedarParkAvailability /> : <NoAccess />} />
              <Route path="/task-areas/setup" element={(usingNewPermissions() ? ['taskareas.setup', 'taskareas.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <TaskAreas /> : <NoAccess />} />
              <Route path="/task-hours/setup" element={(usingNewPermissions() ? ['taskcap.setup', 'taskcap.setup_edit', 'taskcap.approve'].some(k => hasPerm(k)) : isAdmin) ? <TaskHoursCaps /> : <NoAccess />} />
              <Route path="/callbacks/setup" element={(usingNewPermissions() ? ['callbacks.setup', 'callbacks.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <CallbacksSetup /> : <NoAccess />} />
              <Route path="/brands/setup" element={(usingNewPermissions() ? ['brands.setup', 'brands.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <BrandsSetup /> : <NoAccess />} />
              <Route path="/lead-time/setup" element={(usingNewPermissions() ? ['lead_time.setup', 'lead_time.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <LeadTimeSetup /> : <NoAccess />} />
              <Route path="/phone-stats/setup" element={(usingNewPermissions() ? ['phone_stats.setup', 'phone_stats.setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <PhoneStatsSetup /> : <NoAccess />} />
              <Route path="/call-trends/setup" element={(usingNewPermissions() ? ['qa.trends_setup', 'qa.trends_setup_edit'].some(k => hasPerm(k)) : isAdmin) ? <CallTrendsSetup /> : <NoAccess />} />
              <Route path="/help/setup" element={(usingNewPermissions() ? ['help.setup', 'help.setup_rules', 'help.setup_categories', 'help.setup_sla'].some(k => hasPerm(k)) : isAdmin) ? <HelpSetup /> : <NoAccess />} />
              <Route path="/profiles/setup" element={(usingNewPermissions() ? ['profile.setup', 'profile.setup_sections', 'profile.setup_fields', 'profile.setup_gtky', 'profile.setup_checklist', 'profile.setup_directory', 'profile.setup_availability'].some(k => hasPerm(k)) : isAdmin) ? <ProfileSetup /> : <NoAccess />} />
              <Route path="/directory" element={<Directory />} />{/* the server checks the box + Directory on/off */}
              <Route path="/knowledge/setup" element={(usingNewPermissions() ? ['kb.setup', 'kb.setup_features', 'kb.setup_new', 'kb.setup_trash_limits', 'kb.manage'].some(k => hasPerm(k)) : isAdmin) ? <KnowledgeBaseSetup /> : <NoAccess />} />
              <Route path="/meetings/setup" element={(usingNewPermissions() ? ['meetings.setup', 'meetings.setup_notetaker', 'meetings.setup_accounts', 'meetings.setup_adding', 'meetings.setup_ai', 'meetings.setup_sharing'].some(k => hasPerm(k)) : isAdmin) ? <MeetingsSetup /> : <NoAccess />} />
              <Route path="/chat/setup" element={(usingNewPermissions() ? ['chat.setup', 'chat.setup_support', 'chat.setup_features', 'chat.setup_limits'].some(k => hasPerm(k)) : isAdmin) ? <ChatSetup /> : <NoAccess />} />
              <Route path="/my-scorecard" element={oneMenu ? <Navigate to="/scorecard/mine" replace /> : <MyScorecard />} />
              <Route path="/help" element={<HelpCenter />} />
              <Route path="/live-listen" element={(usingNewPermissions() ? ['live_listen.use', 'audits.view'].some(k => hasPerm(k)) : (canAny(appRole, 'quality_audit.view_own') || canAny(appRole, 'quality_audit.call_reviews'))) ? <LiveListen /> : <NoAccess />} />
              <Route path="/quality" element={(usingNewPermissions() ? hasPerm('audits.view') : (canAny(appRole, 'quality_audit.view_own') || canAny(appRole, 'quality_audit.call_reviews'))) ? <QualityAudit /> : <NoAccess />} />
              {/* Internal Call QA (AI) — full manager view incl. Rubric, all campaigns (GarageCo / Lavin / Open Invoices). */}
              {/* 12/30 (Becky): Opsis CX's own calls get their own fast page. The old page stays at /call-qa/classic; people who can't see every agent keep it. */}
              <Route path="/call-qa" element={canAny(appRole, 'quality_audit.call_reviews') ? ((usingNewPermissions() ? hasPerm('callqa.view_all') : true) ? <OpsisCallQA /> : <CallQA />) : <NoAccess />} />
              <Route path="/call-qa/classic" element={canAny(appRole, 'quality_audit.call_reviews') ? <CallQA /> : <NoAccess />} />
              {/* GarageCo CSR coaching scorecards — coaches set focus, notes, activities and
                  first-1:1 dates here. Editing is also enforced server-side (can_manage_qa()). */}
              <Route path="/csr-scorecards" element={canAny(appRole, 'quality_audit.call_reviews') ? <CsrScorecard supabase={supabase} mode="staff" /> : <NoAccess />} />
              <Route path="/schedule" element={<Schedule />} />
              <Route path="/chat" element={canAny(appRole, 'chat') ? <Chat /> : <NoAccess />} />
              <Route path="/certifications" element={(usingNewPermissions() ? hasPerm('learning.page_certs') : canAny(appRole, 'certifications.all')) ? <Certifications /> : <NoAccess />} />
              <Route path="/courses" element={(usingNewPermissions() ? hasPerm('learning.page_builder') : canAny(appRole, 'certifications.builder')) ? <CourseBuilder /> : <NoAccess />} />
              <Route path="/my-certifications" element={(usingNewPermissions() ? hasPerm('learning.page_mycerts') : canAny(appRole, 'certifications.assigned_to_complete')) ? <MyCertifications /> : <NoAccess />} />
              <Route path="/my-courses" element={(usingNewPermissions() ? hasPerm('learning.page_mycourses') : canAny(appRole, 'certifications.assigned_to_complete')) ? <MyCourses /> : <NoAccess />} />
              <Route path="/projects" element={canAny(appRole, 'project_management') ? <Projects /> : <NoAccess />} />
              <Route path="/clients" element={canAny(appRole, 'clients.view_only') ? <Clients /> : <NoAccess />} />
              <Route path="/updates" element={<Updates />} />
              {/* Opsis Weekly retired from the menu (2026-11-04) — old links land on My Profile */}
              <Route path="/home" element={<Profile />} />
              <Route path="/notes" element={<Notes />} />
              <Route path="/coaching" element={(usingNewPermissions() ? hasPerm('coaching.view') : canAny(appRole, 'coaching')) ? <Coaching /> : <NoAccess />} />
              <Route path="/meetings" element={canAny(appRole, 'meetings') ? <Meetings /> : <NoAccess />} />
              <Route path="/whos-on" element={(usingNewPermissions() ? hasPerm('schedule.tab_whos_on') : isAdmin) ? <div><div style={{ marginBottom: 12 }}><h1 className="page-title">Live Dashboard</h1><p className="page-sub">Who is scheduled, who is Ready in Five9, and what to expect for the rest of the day.</p></div><WhosOnBoard /></div> : <NoAccess />} />
              <Route path="/live" element={oneMenu ? <Navigate to="/schedule?tab=whos-on" replace /> : canAny(appRole, 'live_status') ? <LiveStatusPage /> : <NoAccess />} />
              {/* Time (admin) — find/adjust anyone's tracked time, stop runaway timers.
                  The Sidebar has linked here since the module landed, but the route was
                  never registered, so /time fell through to "*" and rendered Dashboard.
                  TimeAdmin re-checks isAdmin itself and RLS enforces it server-side. */}
              <Route path="/time" element={oneMenu ? <Navigate to="/schedule?tab=time" replace /> : <TimeAdmin />} />
              {/* New Hire Survey — open to any signed-in user. Agents arrive from the
                  notification link and see only the form; admins/reporting also get
                  the aggregate results below it. Responses are anonymous by DB design. */}
              <Route path="/survey" element={<NewHireSurvey />} />
              {/* Polls & Surveys — everyone answers what's sent to them; staff build (RLS enforces both). */}
              {/* Client Intake Hub — boxes intake.view / intake.manage (old system: admins). Data is per workspace; RLS enforces. */}
              <Route path="/intake" element={(usingNewPermissions() ? ['intake.view', 'intake.manage'].some(k => hasPerm(k)) : isAdmin) ? <IntakeHub /> : <NoAccess />} />
              {/* Executive Desk (Becky 12/10) — boxes exec.view / exec.manage (old system: admins). Which desks: exec_desk_members; RLS (_exec_ok) enforces. */}
              <Route path="/exec-desk" element={(usingNewPermissions() ? ['exec.view', 'exec.manage'].some(k => hasPerm(k)) : isAdmin) ? <ExecDesk /> : <NoAccess />} />
              <Route path="/forms" element={<FormsHome />} />
              <Route path="/forms/new" element={<FormBuilder key="new" />} />
              <Route path="/forms/:id/edit" element={<FormBuilder />} />
              <Route path="/forms/:id/results" element={<FormResults />} />
              <Route path="/forms/:id" element={<FormRespond />} />
              <Route path="/tokens" element={canAny(appRole, 'tokens') ? <Tokens /> : <NoAccess />} />
              <Route path="/get-to-know-you" element={<TeamFavorites />} />{/* everyone; RLS lets you write only your own card */}
              <Route path="/reporting" element={(usingNewPermissions() ? hasPerm('reporting.view') : canAny(appRole, 'reporting')) ? <Reporting /> : <NoAccess />} />
              <Route path="/reporting/hourly" element={(usingNewPermissions() ? hasPerm('hourly.view') : canAny(appRole, 'reporting')) ? <HourlyReports /> : <NoAccess />} />
              <Route path="/people" element={canAny(appRole, 'people_and_tags.view_only') ? <PeopleTags /> : <NoAccess />} />
              <Route path="/hiring" element={(usingNewPermissions() ? hasPerm('hiring.view') : canAny(appRole, 'hiring')) ? <HiringDashboard /> : <NoAccess />} />
              {/* Sales pipeline. Gated by the 'sales' page-key — add it to lib/permissions.js
                  and grant it to the right roles, exactly like 'hiring'. To open it to
                  everyone temporarily, replace this line with:
                  <Route path="/sales" element={<SalesDashboard />} /> */}
              <Route path="/sales/*" element={(usingNewPermissions() ? hasPerm('sales.view') : canAny(appRole, 'sales')) ? <SalesDashboard /> : <NoAccess />} />
              {/* Website chat inbox. Same audience as Sales - a website visitor is a
                  prospect. The database gate is can_see_sales_pipeline(), so keep the
                  'web_chat' page-key in step with it or the page loads empty. */}
              <Route path="/web-chat" element={(usingNewPermissions() ? hasPerm('webchat.view') : canAny(appRole, 'web_chat')) ? <WebChat /> : <NoAccess />} />
              {/* RSN pipeline — gated by can_access_rsn_pipeline() (RsnPipeline re-checks on direct hits). */}
              <Route path="/rsn" element={rsnOk ? <RsnPipeline /> : <NoAccess />} />
              <Route path="/finance" element={fin === null ? <p className="page-sub">Loading…</p> : fin.manager ? <Finance /> : <NoAccess />} />
              <Route path="/submit-purchase" element={fin === null ? <p className="page-sub">Loading…</p> : fin.submitter ? <SubmitPurchase /> : <NoAccess />} />
              <Route path="/mileage" element={fin === null ? <p className="page-sub">Loading…</p> : fin.submitter ? <Mileage /> : <NoAccess />} />
              <Route path="/eod" element={<EodPage />} />
              <Route path="/my-2027" element={<MyYearPage />} />
              <Route path="/goals" element={(usingNewPermissions() ? hasPerm('team.weekly_sync') : canAny(appRole, 'weekly_sync')) ? <TeamGoals /> : <NoAccess />} />
              <Route path="/weekly-sync" element={(usingNewPermissions() ? hasPerm('team.weekly_sync') : canAny(appRole, 'weekly_sync')) ? <WeeklySync /> : <NoAccess />} />{/* 12/15: same check as the profile menu (the "Use Weekly Sync" box) */}
              <Route path="/business-reviews" element={(usingNewPermissions() ? hasPerm('biz_review.view') : isAdmin) ? <BusinessReviews /> : <NoAccess />} />
              <Route path="/broccoli-imports" element={broccoliOk === null ? <p className="page-sub">Loading…</p> : broccoliOk ? <BroccoliImports /> : <NoAccess />} />
              <Route path="/acumatica-imports" element={<Navigate to="/broccoli-imports#acumatica-imports" replace />} />
              <Route path="/schedule-builder" element={canAny(appRole, 'schedule.create_schedules') ? <ScheduleBuilder /> : <NoAccess />} />
              <Route path="/positions" element={canAny(appRole, 'positions.view_only') ? <Positions /> : <NoAccess />} />
              <Route path="/insights" element={oneMenu ? <Navigate to="/schedule?tab=staffing&view=insights" replace /> : (canAny(appRole, 'schedule.all') || canAny(appRole, 'schedule.view_insights_assigned')) ? <ScheduleInsights /> : <NoAccess />} />
              <Route path="*" element={canSeeDashboard ? <Dashboard /> : <Profile />} />
            </Routes>}
            </AdminFrame>
            </RefreshBoundary>
          </div>
        </main>
      </div>
    </RefreshProvider>
    </UnreadProvider>
    </MaybeVoice>
  )
}
function titleFor(path) {
  const map = {
    '/': 'Overview', '/admin': 'Admin settings', '/whos-on': 'Live Dashboard', '/cedar-park-availability': 'Cedar Park availability', '/owner-settings': 'Owner settings', '/sidebar-menu': 'Sidebar menu', '/tools': 'Tools & plans', '/cc-clients': 'Contact center clients', '/dashboard': 'Dashboard', '/my-phone': 'My phone', '/my-scorecard': 'My scorecard', '/scorecard/setup': 'Scorecards', '/client-dashboard/setup': 'Client dashboard setup', '/business-reviews/setup': 'Business reviews setup', '/wallboard/setup': 'Wallboard setup', '/supervisor/setup': 'Supervisor setup', '/chat/setup': 'Chat setup', '/meetings/setup': 'Meetings setup', '/knowledge/setup': 'Knowledge Base setup', '/profiles/setup': 'Profile setup', '/help/setup': 'Help Center setup', '/call-trends/setup': 'Call trends setup', '/phone-stats/setup': 'Phone stats setup', '/lead-time/setup': 'Booking lead time setup', '/brands/setup': 'Brands setup', '/my-phone/setup': 'My phone setup', '/dialer/setup': 'Dialer setup', '/campaigns/setup': 'Campaigns setup', '/inbound/setup': 'Inbound setup', '/phone/setup': 'Team directory setup', '/web-chat/setup': 'Web Chat setup', '/client-reports/setup': 'Client reports setup', '/tasks/setup': 'Client follow-up tasks setup', '/finance/setup': 'Finance setup', '/submit-purchase/setup': 'Submit a purchase setup', '/hiring/setup': 'Hiring setup', '/reporting/setup': 'Reporting hub setup', '/reporting/hourly/setup': 'Hourly setup', '/sales-setup': 'Sales setup', '/social/setup': 'Social setup', '/task-hours/setup': 'Task hours cap', '/task-areas/setup': 'Task areas', '/guide/setup': 'Turri guide', '/account-automations/setup': 'Inactive & banned', '/callbacks/setup': 'Callbacks setup', '/card-capture/setup': 'Card capture setup', '/price-talk/setup': 'Price talk setup', '/revenue/setup': 'Revenue setup', '/quality/setup': 'Quality audits setup', '/live-listen': 'Live Listen', '/call-qa/setup': 'Call QA (AI) setup', '/ai-csr/setup': 'AI CSR setup', '/coaching/setup': 'Coaching setup', '/coaching-hub/setup': 'Coaching Hub setup', '/coach-view/setup': 'Coach view setup', '/learning/setup': 'Courses & Certifications setup', '/ai-speed-to-lead/setup': 'AI Speed to Lead setup', '/practice/setup': 'Practice calls setup', '/call-reviews/setup': 'Call reviews setup', '/calibration/setup': 'Calibration setup', '/directory': 'Directory', '/scorecard/mine': 'My scorecard', '/my-invoices': 'My invoices', '/my-coaching': 'My coaching', '/my-coaching/scorecard': 'My scorecard', '/my-coaching/calls': 'My calls', '/my-coaching/sessions': 'My sessions', '/my-coaching/wins': 'My wins', '/my-coaching/practice': 'Practice calls', '/my-coaching/redo': 'Redo calls', '/my-coaching/ask': 'Ask my coach', '/agent-coaching': 'Agent coaching hub', '/scorecard/agents': 'Agent Metrics', '/overview': 'Overview', '/certifications': 'Certifications',
    '/courses': 'Course builder', '/projects': 'Project Management', '/clients': 'Clients', '/people': 'People & tags',
    '/my-certifications': 'My certifications', '/my-courses': 'My courses', '/schedule': 'Schedule',
    '/chat': 'Chat', '/updates': 'Updates', '/home': 'Opsis Weekly', '/notes': 'My Notes', '/schedule-builder': 'Schedule builder', '/positions': 'Positions', '/insights': 'Schedule insights', '/reporting': 'Reporting', '/reporting/hourly': 'Hourly Reports', '/weekly-sync': 'Weekly Sync', '/goals': 'Team Goals', '/my-2027': 'My 2027', '/business-reviews': 'Business reviews',
    '/hiring': 'Hiring', '/sales': 'Sales', '/help': 'Help Center', '/roles': 'Access & Permissions', '/service-account': 'Service account', '/turri': 'Turri settings', '/turri-requests': 'Turri requests',
    '/web-chat': 'Web Chat', '/sms-consents': 'SMS Consent', '/branding': 'Branding', '/alerts': 'Notifications', '/dashboard-settings': 'Dashboard settings', '/schedule-settings': 'Schedule settings', '/chat-support': 'Chat support lines', '/chat-words': 'Chat word rules', '/integrations': 'Integrations', '/schedule-rules': 'Schedule rules', '/eod': 'End of Day Report', '/backend/quotes': 'Daily Quotes', '/backend/spotlight': 'Spotlight', '/phone': 'Phone', '/dialer': 'Agent workspace', '/campaigns': 'Campaigns', '/inbound': 'Inbound', '/scripts': 'Scripts', '/reporting/calls': 'Call Reports', '/test-lead': 'Test a web lead',
    '/coaching': 'Coaching', '/tokens': 'Tokens', '/get-to-know-you': 'Get to Know You', '/call-qa': 'Call QA (AI)', '/csr-scorecards': 'CSR Scorecards', '/rsn': 'RSN Pipeline', '/finance': 'Finance', '/profile': 'My profile', '/submit-purchase': 'Submit a purchase', '/mileage': 'Mileage', '/meetings': 'Meetings', '/live': "Who's On", '/mock-call': 'Mock call', '/time': 'Time', '/survey': 'New Hire Survey', '/forms': 'Polls & Surveys', '/social': 'Social', '/drive': 'Team Drive', '/intake': 'Client Intake Hub', '/exec-desk': 'Executive Desk',
  }
  // Sales is now a tabbed shell with nested routes (/sales/dashboard,
  // /sales/scorecard, etc.) -- Pipeline itself stays at the bare /sales so
  // existing bookmarks keep working, but every nested tab should still read
  // "Sales" in the header rather than falling through to "Command Center".
  if (path.startsWith('/agent-coaching/')) return 'Agent coaching hub'
  if (path.startsWith('/w/')) {
    const W = { insights: 'Insights', reviews: 'Business reviews', trends: 'Call trends', quality: 'Weekly quality', phone: 'Phone stats', csrs: 'Agents', csr: 'Agent', calls: 'Call reviews', calib: 'Calibration', hub: 'Coaching Hub', hubqs: 'Coaching Hub', practice: 'Practice calls', receptionist: 'AI CSR', wallboard: 'Wallboard', reporting: 'Client reports', connect: 'Connect your calls', callflow: 'Call flow', qasettings: 'QA settings', team: 'Client team & access', brandset: 'Client portal settings', overview: 'Client overview', brands: 'Brands', brand: 'Brand', cardcap: 'Card capture', pricetalk: 'Price talk', money: 'Revenue', kb: 'Knowledge base', aistl: 'AI Speed to Lead', wfm: 'Workforce', coach: 'Coach view', tasks: 'Tasks', callbacks: 'Callbacks', leadtime: 'Booking lead time', repeat: 'Repeat callers', kpi: 'KPI', supervisor: 'Supervisor', phonesetup: 'Phone setup' }
    return W[path.slice(3)] || 'Client workspace'
  }
  if (path.startsWith('/sales/')) return 'Sales'
  if (path.startsWith('/forms/')) return 'Polls & Surveys'
  return map[path] || 'Command Center'
}
