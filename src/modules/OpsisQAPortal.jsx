// 2026-11-16: passes portalRole (rm/gm → manager sidebar) and brandDash (RPC qa_brand_dash) for the new Dashboard page.
// Opsis QA client portal (2026-10-20) — the new look for garageco.opsiscx.com.
// Renders the vanilla app in ./opsisQaApp.js (same UI as the Opsis QA preview Rob saw) and
// feeds it real data through the authenticated edge function `opsis-qa-portal`, which scopes
// every call to the signed-in login's client and brand (portal_brand) and enforces the portal
// role (profiles.portal_role: admin / manager / viewer).
//
// Who sees it:
//   - client logins, when their client has clients.portal_v2 = true (ClientPortal in App.jsx)
//   - Opsis admins/QA staff at /opsis-qa (admin preview — they act as an account admin)
// The CSR scorecards page mounts the existing <CsrScorecard> inside the new shell.
// Coaching Hub (2026-10-21): actions starting with "hub" go to the edge function opsis-coaching-hub.
// Calibration (2026-10-22): actions starting with "calib" go to the edge function opsis-qa-calibration;
// "qaextras" (first contact resolution + sentiment on the Overview) goes to opsis-qa-insights.
// csrSelf = a CSR login: the portal shows only their own Coaching Hub (Home / Ask my coach / My wins).
// Workforce + AI Speed to Lead (2026-11-09): the same Command Center pages, mounted inside the portal shell
// (mountExt) in portal colors. Their data actions ("pwfm", "ps2l") go to the edge function opsis-portal-ops,
// which scopes everything to the login's client and brand.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { opsPerm } from '../lib/permissions'
import CsrScorecard from './CsrScorecard'
import { mountOpsisQA } from './opsisQaApp'
import Workforce, { portalWfmData } from './Workforce'
import AiSpeedToLead, { portalS2lData } from './AiSpeedToLead'
// Supervisor tools (2026-11-10): Wallboard + the phone for RMs, GMs, admins and Opsis staff.
import { MemoryRouter } from 'react-router-dom'
import SupervisorDashboard from './SupervisorDashboard'
import SupervisorWallboard from './SupervisorWallboard'
// Phone setup (2026-11-10): clients build their own inbound lines + outbound campaigns
import PhoneSetup from './PhoneSetup'
import ApptConfirmations from '../components/ApptConfirmations'
import ScreenRecordings from '../components/ScreenRecordings'
import CsrPhone from './CsrPhone'
// Call trends, coaching clips, intraday staffing and the call flow builder (2026-11-15)
import CxTrends from '../components/CxTrends'
import WeeklyQuality from './WeeklyQuality'
import { CoachingDesk, CoachingInbox } from '../components/Coaching'
import WfmIntraday from '../components/WfmIntraday'
import CallFlowBuilder from '../components/CallFlowBuilder'
import FieldService from './FieldService'
import Softphone from '../components/Softphone'
import { VoiceProvider, RingBounce } from '../lib/voice'
import { loadAccounts, switchAccount } from '../components/AccountSwitcher'
// Self-serve setup (Becky 11/23): a company with no scoring checklist yet gets the setup interview first.
import QaSetupInterview from '../components/QaSetupInterview'

// Portal palette for the mounted Command Center pages (they read these CSS variables).
const PORTAL_THEME = {
  '--accent': '#2F7D5B', '--accent-bg': '#E6F0EA', '--accent-ink': '#FFFFFF', '--ink': '#1C2421', '--ink-soft': '#5F6763',
  '--line': '#E8E4DC', '--line-soft': '#F1EEE8', '--surface': '#FFFFFF', '--canvas': '#F5F3EE', '--bg-soft': '#F7F5F0',
  '--passed': '#2F7D5B', '--passed-bg': '#E6F0EA', '--failed': '#A8441A', '--failed-bg': '#FCEBDD',
  fontFamily: 'Montserrat, Arial, sans-serif', color: 'light-dark(#1C2421, #e8eef0)',
  colorScheme: 'light', // 11/25: the portal is light-only; the phone/call panel live outside #oqa and were following the computer's dark mode
}

async function ccInvoke(body) {
  if (body?.action !== 'phone') return invoke(body)
  const { data, error } = await supabase.rpc('qa_pv_phone_cc', { p_client: body.client_id || null, p_start: body.start || null, p_end: body.end || null, p_brands: body.brands && body.brands.length ? body.brands : null })
  if (error) throw new Error(error.message)
  return data
}

// exported (11/25) so merged one-platform pages can read a client's data the same way the portal does
export async function invoke(body) {
  // Reporting (call export + scorecard reports) is served by its own read-only function.
  const fn = (body?.action === 'pwfm' || body?.action === 'ps2l') ? 'opsis-portal-ops' : body?.action === 'qaextras' ? 'opsis-qa-insights' : String(body?.action || '').startsWith('calib') ? 'opsis-qa-calibration' : body?.action === 'hubparts' ? 'hub-call-parts' : body?.action === 'coachplan' ? 'opsis-coaching-plan' : String(body?.action || '').startsWith('hub') ? 'opsis-coaching-hub' : (body?.action === 'ask' && body?.mode !== 'summary') ? 'turri-portal' : ['export', 'scorecards', 'money', 'excused', 'billing', 'jobvalues', 'invoices', 'bucketcalls', 'callchat', 'scorereq', 'xfercalls', 'factcalls', 'rubric', 'teaminvite', 'calledit', 'callmetrics'].includes(body?.action) ? 'opsis-qa-reports' : 'opsis-qa-portal'
  const { data, error } = await supabase.functions.invoke(fn, { body })
  if (error) {
    let msg = 'Something went wrong loading that.'
    const status = error.context?.status
    try { const j = await error.context.json(); if (j?.error) msg = j.error } catch { /* not JSON */ }
    const e = new Error(msg); e.status = status; throw e
  }
  return data
}

// embedded (11/24, one-platform Command Center): rendered inside Command Center's shell at /w/<view>. No portal sidebar,
// no second phone (Command Center already has one), `view` picks the page and onView reports page changes back.
export default function OpsisQAPortal({ clientId = null, logo, hasCsrs = false, csrMode = 'manager', onSignOut, onClassic, staff = false, csrSelf = false, csrPhone = false, csrHub = true, embedded = false, view = null, onView = null }) {
  const ref = useRef(null)
  const onViewRef = useRef(onView)
  onViewRef.current = onView
  // Command Center's menu picked another portal page → switch without remounting.
  useEffect(() => { if (embedded && view && ref.current && ref.current.__oqGo) ref.current.__oqGo(view) }, [embedded, view])
  const [me, setMe] = useState(null)
  const [err, setErr] = useState('')
  // portal_role rm / gm / admin / manager (client logins) or Opsis staff → supervisor tools
  const [sup, setSup] = useState(null)
  // portal_role of the signed-in login (rm / gm get a short, manager-only sidebar — Becky 11/16)
  const [prole, setProle] = useState(null)
  const [ploc, setPloc] = useState(null)
  const [profRole, setProfRole] = useState(null)
  // "View as" Admin / RM / GM / CSR — your own +rm/+gm/+csr logins (2026-11-10)
  const [accounts, setAccounts] = useState(null)
  // { needs_setup, can_edit, company } from RPC qa_setup_status; null while checking
  const [setup, setSetup] = useState(null)
  useEffect(() => { let on = true; loadAccounts().then(a => { if (on) setAccounts(a) }); return () => { on = false } }, [])
  useEffect(() => {
    let active = true
    if (csrSelf) { setSup(false); return }
    supabase.auth.getUser().then(({ data }) => {
      const uid = data?.user?.id
      if (!uid) { if (active) setSup(false); return }
      supabase.from('profiles').select('role, portal_role, portal_location').eq('id', uid).maybeSingle()
        .then(({ data: p }) => { if (active) setProle(String(p?.portal_role || '').toLowerCase() || null); if (active) setPloc(p?.portal_location || null); if (active) setProfRole(String(p?.role || '').toLowerCase() || null); if (active) setSup(!!p && (String(p.role || '').toLowerCase() !== 'client' || ['admin', 'manager', 'rm', 'gm', 'coach'].includes(p.portal_role || 'manager'))) })
        .catch(() => { if (active) setSup(false) })
    })
    return () => { active = false }
  }, [csrSelf])

  useEffect(() => {
    let active = true
    // CSRs whose Coaching Hub isn't open yet (gradual rollout, Becky 11/30): who-am-I comes from their own profile.
    const meCall = csrSelf && !csrHub
      ? Promise.all([
          supabase.auth.getUser().then(({ data }) => supabase.from('profiles').select('full_name, email, portal_brand').eq('id', data?.user?.id).maybeSingle()),
          supabase.rpc('csr_portal_branding'),
        ]).then(([{ data: p }, { data: b }]) => {
          const name = p?.full_name || p?.email || 'there'
          return { kind: 'csr', name, first: String(name).split(' ')[0], brand: p?.portal_brand || null, client_name: b?.portal_name || 'GarageCo', logo: b?.portal_logo_url || null }
        })
      : invoke(csrSelf ? { action: 'hubme' } : clientId ? { action: 'me', client_id: clientId } : { action: 'me' })
    meCall
      .then((m) => { if (active) setMe(m) })
      .catch((e) => { if (active) setErr(e.message || 'Could not load your account.') })
    return () => { active = false }
  }, [clientId])

  useEffect(() => {
    let active = true
    if (!me || csrSelf) { if (csrSelf) setSetup({ needs_setup: false }); return }
    const cid = clientId || me.client
    if (!cid) { setSetup({ needs_setup: false }); return }
    supabase.rpc('qa_setup_status', { p_client: cid })
      .then(({ data, error }) => { if (active) setSetup(error ? { needs_setup: false } : (data || { needs_setup: false })) })
    return () => { active = false }
  }, [me, clientId, csrSelf])
  // Becky 12/16: a new client workspace may not use QA at all (e.g. chat only), so Opsis staff opening a
  // workspace never get pushed into the call-scoring interview. Self-serve QA signups (client logins) still do.
  // Staff start it on purpose from QA settings ("Set up call scoring" → setup.force).
  const needsSetup = !!(setup?.needs_setup && setup?.can_edit && (!staff || setup?.force))
  const offerSetup = !!(staff && embedded && view === 'qasettings' && setup?.needs_setup && setup?.can_edit && !setup?.force)

  // Business reviews settings (12/3, STAGING): saved per workspace in Admin settings → Business reviews.
  // null = nothing saved = the page works exactly as before. Loaded before the portal mounts so the menu is right.
  const [bizCfg, setBizCfg] = useState(undefined)
  useEffect(() => {
    let active = true
    if (!me) return
    const cid = clientId || me.client
    if (csrSelf || !cid) { setBizCfg(null); return }
    supabase.rpc('biz_review_cfg_get', { p_ws: cid }).then(({ data, error }) => { if (active) setBizCfg(error ? null : (data || null)) })
    return () => { active = false }
  }, [me, clientId, csrSelf])

  // The phone lives for the whole portal visit, not just the Phone page (Becky 11/22): a Ready CSR / RM / GM
  // stays Ready and keeps ringing whatever page they click to, and a ringing call jumps them to the Phone page
  // (guided call screen + script). CsrPhone renders into phoneEl, which is parked off-screen and moved into the
  // Phone page while it's open, so the phone never unmounts.
  const phoneRef = useRef(null)
  useEffect(() => {
    // No phone on the setup interview (Becky 11/23): it mounts once setup is done.
    // CSR logins get it only when the phone is on for them (CSR view, Becky 11/30).
    if (embedded) return   // one-platform: Command Center's own phone is used
    if (csrSelf ? !csrPhone : (!sup || setup === null || needsSetup)) return
    const phoneEl = document.createElement('div')
    Object.entries(PORTAL_THEME).forEach(([k, v]) => { if (k.startsWith('--')) phoneEl.style.setProperty(k, v); else phoneEl.style[k] = v })
    const parking = document.createElement('div'); parking.style.display = 'none'; parking.appendChild(phoneEl)
    const host = document.createElement('div')
    document.body.appendChild(parking); document.body.appendChild(host)
    const toPhone = () => {
      if (/(^#|&)v=myphone(&|$)/.test(location.hash)) return
      const rest = location.hash.replace(/^#/, '').split('&').filter(p => p && !p.startsWith('v='))
      location.hash = ['v=myphone', ...rest].join('&')
    }
    const root = createRoot(host)
    root.render(
      <div style={PORTAL_THEME}>
        <MemoryRouter>
          <VoiceProvider canCallPeople={false} canDialNumbers={false}>
            {createPortal(<CsrPhone accent="#14302A" />, phoneEl)}
            <Softphone />
            <RingBounce onRing={toPhone} />
          </VoiceProvider>
        </MemoryRouter>
      </div>
    )
    phoneRef.current = { show: (el) => el.appendChild(phoneEl), park: () => parking.appendChild(phoneEl) }
    return () => { phoneRef.current = null; setTimeout(() => { root.unmount(); parking.remove(); host.remove() }, 0) }
  }, [sup, csrSelf, csrPhone, setup === null, needsSetup]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!me || !ref.current || sup === null || accounts === null || setup === null || needsSetup || bizCfg === undefined) return
    if (embedded && view) { try { history.replaceState(history.state, '', location.pathname + location.search + '#v=' + encodeURIComponent(view)) } catch { /* ignore */ } }
    const destroy = mountOpsisQA(ref.current, {
      embedded,
      onView: embedded ? (v) => { if (onViewRef.current) onViewRef.current(v) } : null,
      supervisor: !!sup,
      portalRole: prole,
      portalLocation: ploc,
      // Coach mode is off by default for everyone (Becky 11/19: Kerri & Chelsea are testing — don't change what they see).
      coachDefault: false,
      accounts,
      onSwitchAccount: switchAccount,
      // 12/7 (Brittney): inside Command Center, Phone stats reads qa_pv_phone_cc (Configuration › Phone stats + the
      // Phone stats boxes, checked on the server). GarageCo's own portal keeps the edge function exactly as it was.
      invoke: embedded ? ccInvoke : invoke,
      phoneExport: !embedded || opsPerm('phone_stats.export'),
      leadExport: !embedded || opsPerm('lead_time.export'),
      // 12/7: Configuration › Brands and the Brands boxes (Command Center only)
      brandsCfg: embedded ? supabase.from('brands_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      brandsOpen: !embedded || opsPerm('brands.open'),
      brandsAsk: !embedded || opsPerm('brands.ask'),
      brandsExport: !embedded || opsPerm('brands.export'),
      callbacksExport: !embedded || opsPerm('callbacks.export'),
      // 12/7: Configuration › Card capture and the Card capture boxes (Command Center only)
      // Tasks (Brittney 12/7): Configuration › Client follow-up tasks + tasks.* boxes, Command Center only.
      // Client reports (Brittney 12/7): Configuration › Client reports + clientrpt.* boxes, Command Center only.
      reportsCfg: embedded ? supabase.from('clientrpt_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      rptDownload: !embedded || opsPerm('clientrpt.download'), rptExport: !embedded || opsPerm('clientrpt.export'), rptTrans: !embedded || opsPerm('clientrpt.transcripts'),
      tasksCfg: embedded ? supabase.from('tasks_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      taskWork: !embedded || opsPerm('cftasks.work'), taskAssign: !embedded || opsPerm('cftasks.assign'), taskRules: !embedded || opsPerm('cftasks.rules'),
      taskDue: !embedded || opsPerm('cftasks.due'), taskAi: !embedded || opsPerm('cftasks.ai'),
      cardCfg: embedded ? supabase.from('cardcap_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      cardAgents: !embedded || opsPerm('cardcap.csrs'),
      cardCalls: !embedded || opsPerm('cardcap.calls'),
      cardExport: !embedded || opsPerm('cardcap.export'),
      // 12/7: Configuration › Price talk / › Revenue and their boxes (Command Center only)
      priceCfg: embedded ? supabase.from('pricetalk_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      priceAgents: !embedded || opsPerm('pricetalk.csrs'),
      priceCalls: !embedded || opsPerm('pricetalk.calls'),
      priceExport: !embedded || opsPerm('pricetalk.export'),
      moneyCfg: embedded ? supabase.from('revenue_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      moneyCalls: !embedded || opsPerm('revenue.calls'),
      moneyExport: !embedded || opsPerm('revenue.export'),
      // 12/7: Configuration › Call reviews / › Calibration and their boxes (Command Center only)
      callrevCfg: embedded ? supabase.from('callrev_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      callListen: !embedded || opsPerm('callrev.listen'),
      callrevRequests: !embedded || opsPerm('callrev.requests'),
      callrevExport: !embedded || opsPerm('callrev.export'),
      calibCfg: embedded ? supabase.from('calib_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      calibAudit: !embedded || opsPerm('calib.audit'),
      calibResults: !embedded || opsPerm('calib.results'),
      calibConfig: !embedded || opsPerm('calib.config'),
      // 12/7: Configuration › Practice calls and its boxes (Command Center only)
      practiceCfg: embedded ? supabase.from('practice_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      practiceTake: !embedded || opsPerm('practice.take'),
      practiceHistAll: !embedded || opsPerm('practice.history_all'),
      practiceVoices: !embedded || opsPerm('practice.voices'),
      practiceBrand: !embedded || opsPerm('practice.brand'),
      // 12/7: Configuration › AI CSR and its boxes (Command Center only)
      aicsrCfg: embedded ? supabase.from('aicsr_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      aicsrDash: !embedded || opsPerm('aicsr.dash'),
      aicsrTest: !embedded || opsPerm('aicsr.test'),
      aicsrListen: !embedded || opsPerm('aicsr.listen'),
      aicsrSettings: !embedded || opsPerm('aicsr.settings'),
      aicsrReports: !embedded || opsPerm('aicsr.reports'),
      aicsrExport: !embedded || opsPerm('aicsr.export'),
      // 12/7: Configuration › Coaching Hub / › Coach view and their boxes (Command Center only)
      hubCfg: embedded ? supabase.from('hub_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      hubAllBrands: !embedded || opsPerm('hub.all_brands'),
      hubKudos: !embedded || opsPerm('hub.kudos'),
      hubFocus: !embedded || opsPerm('hub.focus'),
      hubCotw: !embedded || opsPerm('hub.cotw'),
      hubQuestions: !embedded || opsPerm('hub.questions'),
      coachviewCfg: embedded ? supabase.from('coachview_settings').select('cfg').eq('id', true).maybeSingle().then(({ data }) => data?.cfg || null) : null,
      coachNotes: !embedded || opsPerm('coachview.notes'),
      clientId,
      role: csrSelf ? 'csr' : me.role,
      brandLock: csrSelf ? me.brand : me.brand_lock,
      clientName: me.client_name,
      csrSelf,
      csrPhone: csrSelf && !!csrPhone,
      csrHub: !csrSelf || csrHub !== false,
      userFirst: me.first || (me.name || '').split(' ')[0],
      staff: staff || me.staff,
      userName: me.name,
      email: me.email,
      logo: logo || (csrSelf ? me.logo || undefined : undefined),
      hasCsrs,
      phone: !csrSelf && me.client === 'c7c50cda-92a6-4665-baa3-3e207f853326',
      onSignOut,
      onClassic,
      // Brand Dashboard (2026-11-16): reads RPC qa_brand_dash with the signed-in user's own session, so the database
      // applies the login's access and brand lock. CSR logins don't get the page.
      // Booking progress card + export (Becky 12/14): RPC qa_booking_progress, user's own session (brand limits apply on the server).
      progress: csrSelf ? null : async ({ baseStart, baseEnd, start, end, brands }) => {
        const { data, error } = await supabase.rpc('qa_booking_progress', { p_client: clientId || me.client, p_base_start: baseStart, p_base_end: baseEnd, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null })
        if (error) { const e = new Error(error.message || 'Could not load booking progress.'); e.status = 400; throw e }
        return data
      },
      brandDash: csrSelf ? null : async ({ start, end, brands, locations }) => {
        const { data, error } = await supabase.rpc('qa_brand_dash', { p_client: clientId || me.client, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null, p_locations: locations && locations.length ? locations : null })
        if (error) { const e = new Error(error.message || 'Could not load the dashboard.'); e.status = 400; throw e }
        return data
      },
      // Coaching Notes on the CSR page (Becky 11/19): RPC qa_csr_coaching_notes with the user's own session (brand lock applies).
      csrNotes: csrSelf ? null : async (agent) => {
        const { data, error } = await supabase.rpc('qa_csr_coaching_notes', { p_client: clientId || me.client, p_agent: agent })
        if (error) { const e = new Error(error.message || 'Could not load coaching notes.'); e.status = 400; throw e }
        return data || []
      },
      // Add / edit / delete coaching notes (Becky 11/19): Opsis staff only, enforced in the RPCs.
      csrNoteSave: csrSelf ? null : async ({ agent, id, date, attended, ask_rate, title, note }) => {
        const { data, error } = await supabase.rpc('qa_csr_note_save', { p_client: clientId || me.client, p_agent: agent, p_id: id, p_date: date, p_attended: attended, p_ask_rate: ask_rate, p_title: title, p_note: note })
        if (error) throw new Error(error.message || 'Could not save the note.')
        return data
      },
      // Tasks (Becky 11/20): customer follow-ups with an owner and an outcome. cx_task_* RPCs with the user's own session.
      tasks: csrSelf ? null : (() => {
        const cid = clientId || me.client
        const rpc = async (fn, args, msg) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message || msg); return data }
        return {
          list: ({ view, brands, locations, mine }) => rpc('cx_task_list', { p_client: cid, p_view: view || 'open', p_brands: brands && brands.length ? brands : null, p_locations: locations && locations.length ? locations : null, p_mine: !!mine }, 'Could not load tasks.'),
          set: ({ id, status, outcome, assign, unassign }) => rpc('cx_task_set', { p_id: id, p_status: status || null, p_outcome: outcome || null, p_assign: assign || null, p_unassign: !!unassign }, 'Could not save the task.'),
          settings: () => rpc('cx_task_settings', { p_client: cid }, 'Could not load task settings.'),
          ruleSet: ({ brand, location, kind, assignee }) => rpc('cx_task_rule_set', { p_client: cid, p_brand: brand, p_location: location || null, p_kind: kind || null, p_assignee: assignee || null }, 'Could not save.'),
          dueSet: ({ kind, minutes, business_hours }) => rpc('cx_task_due_set', { p_client: cid, p_kind: kind, p_minutes: minutes, p_business_hours: business_hours }, 'Could not save.'),
          // Speed to Lead tasks (Becky 11/25): the AI's calls on this lead, and send it back to the AI.
          s2lTimeline: (id) => rpc('csr_s2l_task_timeline', { p_task: id }, 'Could not load the AI calls.'),
          s2lToAi: ({ id, when }) => rpc('csr_s2l_task_send_to_ai', { p_task: id, p_when: when || 'now' }, 'Could not send it back to the AI.'),
        }
      })(),
      // Team & access (Becky 11/20): real roles admin / rm / gm / coach / viewer, read and set with the user's own session.
      teamList: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_team_list', { p_client: clientId || me.client })
        if (error) throw new Error(error.message || 'Could not load the team.')
        return data
      },
      teamSet: csrSelf ? null : async ({ id, role, brand, location, brands }) => {
        const { data, error } = await supabase.rpc('qa_team_set', { p_client: clientId || me.client, p_id: id, p_role: role, p_brand: brand || null, p_location: location || null, p_brands: brands && brands.length ? brands : null })
        if (error) throw new Error(error.message || 'Could not change access.')
        return data
      },
      // Multi-brand coach (Becky 11/20): the brands this login may switch between, and the switch itself.
      myBrands: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('my_portal_brands')
        if (error) return null
        return data
      },
      pickBrand: csrSelf ? null : async (brand) => {
        const { error } = await supabase.rpc('coach_pick_brand', { p_brand: brand })
        if (error) throw new Error(error.message || 'Could not switch brands.')
      },
      csrNoteDelete: csrSelf ? null : async (id) => {
        const { error } = await supabase.rpc('qa_csr_note_delete', { p_client: clientId || me.client, p_id: id })
        if (error) throw new Error(error.message || 'Could not delete the note.')
      },
      // Business reviews (Becky 11/19): WBR/MBR/QBR/Annual + Scorecard/Booking/Containment. Admins + Opsis staff (checked in the RPCs).
      bizCfg,
      // Opsis staff: Business reviews tabs and Print / PDF follow their Access & Permissions boxes (12/3). Client logins: null = unchanged.
      bizPerm: staff ? (k) => opsPerm(k) : null,
      // custom key numbers turned on in Business reviews setup (from AI call tags)
      bizCustom: csrSelf ? null : async ({ keys, start, end, prevStart, prevEnd, brands }) => {
        const { data, error } = await supabase.rpc('biz_review_custom', { p_ws: clientId || me.client, p_keys: keys, p_start: start, p_end: end, p_prev_start: prevStart || null, p_prev_end: prevEnd || null, p_brands: brands && brands.length ? brands : null })
        if (error) throw new Error(error.message || 'Could not load custom numbers.')
        return data
      },
      bizReview: csrSelf ? null : async ({ start, end, grain, trend, brands, prevStart, prevEnd }) => {
        const { data, error } = await supabase.rpc('qa_biz_review', { p_client: clientId || me.client, p_start: start, p_end: end, p_grain: grain, p_trend_start: trend, p_brands: brands && brands.length ? brands : null, p_prev_start: prevStart || null, p_prev_end: prevEnd || null })
        if (error) { const e = new Error(error.message || 'Could not load the review.'); e.status = 400; throw e }
        return data
      },
      bizDetail: csrSelf ? null : async ({ start, end, trend, brands }) => {
        const { data, error } = await supabase.rpc('qa_biz_detail', { p_client: clientId || me.client, p_start: start, p_end: end, p_trend_start: trend, p_brands: brands && brands.length ? brands : null })
        if (error) { const e = new Error(error.message || 'Could not load the review details.'); e.status = 400; throw e }
        return data
      },
      // AI CSR dashboard (Becky 11/19): live AI CSR phone calls for the range + previous period, brand lock applied in the RPC.
      recepDash: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc('qa_recep_dash', { p_client: clientId || me.client, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null })
        if (error) { const e = new Error(error.message || 'Could not load the AI CSR dashboard.'); e.status = 400; throw e }
        return data
      },
      // Recapture (Becky 11/16, rebuilt 11/23): per-client on/off switch + the "recaptured" line under the Overview numbers.
      recapSettings: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_client_settings_get', { p_client: clientId || me.client })
        if (error) throw new Error(error.message || 'Could not load the recapture setting.')
        return data
      },
      recapSave: csrSelf ? null : async ({ on, days }) => {
        const { data, error } = await supabase.rpc('qa_client_settings_set', { p_client: clientId || me.client, p_recapture: !!on, p_days: days || 7 })
        if (error) throw new Error(error.message || 'Could not save the recapture setting.')
        return data
      },
      recapture: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc('qa_recapture', { p_client: clientId || me.client, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null })
        if (error) throw new Error(error.message || 'Could not load recapture.')
        return data
      },
      // Connect your calls (Becky 11/23): upload recordings or save a phone system API key (stored in Vault).
      callSources: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_sources_list', { p_client: clientId || me.client })
        if (error) throw new Error(error.message || 'Could not load your call connections.')
        return data
      },
      callSourceSave: csrSelf ? null : async ({ provider, config, secret, label }) => {
        const { data, error } = await supabase.rpc('qa_source_save', { p_client: clientId || me.client, p_provider: provider, p_config: config || {}, p_secret: secret, p_label: label || null })
        if (error) throw new Error(error.message || 'Could not save that connection.')
        return data
      },
      callSourceRemove: csrSelf ? null : async (id) => {
        const { error } = await supabase.rpc('qa_source_remove', { p_client: clientId || me.client, p_id: id })
        if (error) throw new Error(error.message || 'Could not disconnect.')
      },
      // Callback list + never-score numbers + excluded-call audit (Rob 11/23, items 4, 10, 11)
      callbacks: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc(embedded ? 'qa_callback_list_cc' : 'qa_callback_list', { p_client: clientId || me.client, p_from: start, p_to: end, p_brands: brands && brands.length ? brands : null })
        if (error) throw new Error(error.message || 'Could not load the callback list.')
        return data
      },
      callbackOwnerSet: csrSelf ? null : async (brand, emails) => {
        const { error } = await supabase.rpc(embedded ? 'qa_callback_owner_set_cc' : 'qa_callback_owner_set', { p_client: clientId || me.client, p_brand: brand, p_emails: emails })
        if (error) throw new Error(error.message || 'Could not save.')
      },
      infoFirst: csrSelf ? null : async ({ end, brands, weeks }) => {
        const { data, error } = await supabase.rpc('qa_info_first_trend', { p_client: clientId || me.client, p_to: end, p_weeks: weeks || 8, p_brands: brands && brands.length ? brands : null })
        if (error) throw new Error(error.message)
        return data
      },
      excludedExport: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc('qa_excluded_calls_export', { p_client: clientId || me.client, p_from: start, p_to: end, p_brands: brands && brands.length ? brands : null })
        if (error) throw new Error(error.message)
        return data
      },
      excludedNumbers: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_excluded_numbers_list', { p_client: clientId || me.client })
        if (error) throw new Error(error.message)
        return data
      },
      excludedNumberSet: csrSelf ? null : async (phone, label, active) => {
        const { error } = await supabase.rpc('qa_excluded_numbers_set', { p_client: clientId || me.client, p_phone: phone, p_label: label || null, p_active: active !== false })
        if (error) throw new Error(error.message || 'Could not save that number.')
      },
      excludedAudit: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc('qa_excluded_audit', { p_client: clientId || me.client, p_from: start, p_to: end, p_sample: 25, p_brands: brands && brands.length ? brands : null })
        if (error) throw new Error(error.message)
        return data
      },
      // Your locations (Becky 11/23)
      locationsGet: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_locations_get', { p_client: clientId || me.client })
        if (error) throw new Error(error.message)
        return data
      },
      locationsSet: csrSelf ? null : async (list) => {
        const { data, error } = await supabase.rpc('qa_locations_set', { p_client: clientId || me.client, p_locations: list })
        if (error) throw new Error(error.message || 'Could not save locations.')
        return data
      },
      // Turn-it-on gates (Becky 11/23): which data-backed pages this company can use yet
      features: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_feature_status', { p_client: clientId || me.client })
        if (error) throw new Error(error.message)
        return data
      },
      featureSet: csrSelf ? null : async (key, value) => {
        const { error } = await supabase.rpc('qa_feature_set', { p_client: clientId || me.client, p_key: key, p_value: !!value })
        if (error) throw new Error(error.message)
      },
      // Getting-started checklist (Becky 11/23)
      onboarding: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_onboarding_status', { p_client: clientId || me.client })
        if (error) throw new Error(error.message)
        return data
      },
      onboardingSet: csrSelf ? null : async (key, value) => {
        const { error } = await supabase.rpc('qa_onboarding_set', { p_client: clientId || me.client, p_key: key, p_value: !!value })
        if (error) throw new Error(error.message)
      },
      callSourceTest: csrSelf ? null : async (id) => {
        const { data, error } = await supabase.functions.invoke('callsrc-pull', { body: { source_id: id, test: true } })
        if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m } catch { /* keep */ } throw new Error(m || 'Could not reach your phone system.') }
        return data
      },
      callUpload: csrSelf ? null : async ({ file, agent, date }) => {
        const cid = clientId || me.client
        const safe = String(file.name || 'call').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)
        const path = `upload/${cid}/${crypto.randomUUID()}-${safe}`
        const up = await supabase.storage.from('qa-recordings').upload(path, file, { contentType: file.type || 'audio/mpeg', upsert: false })
        if (up.error) throw new Error(up.error.message || 'Upload failed.')
        const { data, error } = await supabase.rpc('qa_upload_register', { p_client: cid, p_path: path, p_agent: agent || null, p_started_at: date ? `${date}T12:00:00-05:00` : null })
        if (error) throw new Error(error.message || 'Could not queue that call.')
        return data
      },
      // Coach view (Becky 11/19): coaching history per CSR for the signed-in login's scope.
      coachHistory: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_coach_history', { p_client: clientId || me.client })
        if (error) throw new Error(error.message || 'Could not load coaching history.')
        return data || []
      },
      // Coaching Hub location filter (Becky 11/18): which location each CSR works at (RPC qa_csr_locations, same access + brand lock).
      csrLocations: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_csr_locations', { p_client: clientId || me.client })
        if (error) { const e = new Error(error.message || 'Could not load CSR locations.'); e.status = 400; throw e }
        return data
      },
      // 12/7: inside Command Center it's qa_lead_time_report_cc (Tools & plans + Booking lead time boxes + Configuration).
      // Booking lead time (Rob 11/17): RPC qa_lead_time_report with the user's own session (same access + brand lock).
      leadTime: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc(embedded ? 'qa_lead_time_report_cc' : 'qa_lead_time_report', { p_client: clientId || me.client, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null })
        if (error) { const e = new Error(error.message || 'Could not load booking lead time.'); e.status = 400; throw e }
        return data
      },
      // Booked but not in Acumatica (12/9): RPC qa_booking_acu_gap_get (by month and brand, loaded from Switchboard).
      acuGap: csrSelf ? null : async () => {
        const { data, error } = await supabase.rpc('qa_booking_acu_gap_get', { p_client: clientId || me.client })
        if (error) { const e = new Error(error.message || 'Could not load the Acumatica check.'); e.status = 400; throw e }
        return data
      },
      // Online booking leads (12/10): RPC qa_booking_leads (the bookings behind each row, with new door vs service).
      bookingLeads: csrSelf ? null : async ({ start, end, brands, source }) => {
        const { data, error } = await supabase.rpc('qa_booking_leads', { p_client: clientId || me.client, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null, p_source: source || 'online_booking' })
        if (error) { const e = new Error(error.message || 'Could not load the bookings.'); e.status = 400; throw e }
        return data
      },
      // Broccoli spreadsheet table (12/10): RPC qa_broccoli_table (won overflow / after hours, open resi / comm, AOV, bookings).
      broccoliTable: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc('qa_broccoli_table', { p_client: clientId || me.client, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null })
        if (error) { const e = new Error(error.message || 'Could not load the Broccoli table.'); e.status = 400; throw e }
        return data
      },
      // Sales funnel (Rob 12/9): RPC qa_funnel_baseline_get (raw → qualified → set → invoiced by brand).
      // 12/14: by date range (qa_funnel_range, daily rows loaded from Switchboard); falls back to the old baseline when no dates
      funnel: csrSelf ? null : async (o = {}) => {
        const { data, error } = o.start
          ? await supabase.rpc('qa_funnel_range', { p_client: clientId || me.client, p_start: o.start, p_end: o.end, p_brands: o.brands || null })
          : await supabase.rpc('qa_funnel_baseline_get', { p_client: clientId || me.client })
        if (error) { const e = new Error(error.message || 'Could not load the sales funnel.'); e.status = 400; throw e }
        return data
      },
      // Callback results (Rob 12/9): RPC qa_callback_report — called back / talked / booked per callback, from LightSpeed.
      callbackReport: csrSelf ? null : async ({ start, end, brands }) => {
        const { data, error } = await supabase.rpc('qa_callback_report', { p_client: clientId || me.client, p_from: start, p_to: end, p_brands: brands && brands.length ? brands : null })
        if (error) { const e = new Error(error.message || 'Could not load callback results.'); e.status = 400; throw e }
        return data
      },
      // Ask Turri: is it in Acumatica? (Becky/Rob 12/9): RPC qa_acu_lookup by phone or name.
      // Screen recording (Becky 12/14): RPC screen_rec_for_call (caller must already see the call) + a 1-hour signed link.
      screenRec: csrSelf ? null : async (callId) => {
        const { data, error } = await supabase.rpc('screen_rec_for_call', { p_call: callId })
        if (error || !data?.path) return null
        if (data.archived) {   // 12/14: moved to the 1-year archive (S3) — edge fn screen-rec-url signs the links
          const { data: a } = await supabase.functions.invoke('screen-rec-url', { body: { call: callId } })
          return a?.urls?.length ? a : null
        }
        const paths = data.paths?.length ? data.paths : [data.path]
        const { data: u } = await supabase.storage.from('screen-recordings').createSignedUrls(paths, 3600)
        const urls = (u || []).map(x => x.signedUrl).filter(Boolean)
        return urls.length ? { ...data, url: urls[0], urls } : null
      },
      acuLookup: csrSelf ? null : async (q) => {
        const { data, error } = await supabase.rpc('qa_acu_lookup', { p_client: clientId || me.client, p_q: q })
        if (error) { const e = new Error(error.message || 'Turri couldn’t look that up.'); e.status = 400; throw e }
        return data
      },
      // AI & Online Booking (Becky 12/8): RPC qa_booking_report with the user's own session (same access + brand lock; GMs = their location).
      // source: 'broccoli' (Broccoli AI calls) or 'online_booking' (GarageCo Online Booking from GoHighLevel).
      broccoli: csrSelf ? null : async ({ start, end, brands, source }) => {
        const { data, error } = await supabase.rpc('qa_booking_report', { p_client: clientId || me.client, p_start: start, p_end: end, p_brands: brands && brands.length ? brands : null, p_source: source === 'online_booking' ? 'online_booking' : 'broccoli' })
        if (error) { const e = new Error(error.message || 'Could not load booking results.'); e.status = 400; throw e }
        return data
      },
      // Workforce (Erlang C) and AI Speed to Lead, scoped to this login's client through opsis-portal-ops.
      mountExt: (kind, el, pick = {}) => {
        if (kind === 'myphone' && phoneRef.current) { const ph = phoneRef.current; ph.show(el); return () => ph.park() }
        const root = createRoot(el)
        const scoped = (b) => invoke(clientId ? { ...b, client_id: clientId } : b)
        root.render(
          <div style={PORTAL_THEME}>
            {kind === 'supervisor' ? <SupervisorDashboard clientId={clientId} brands={pick.brands} locations={pick.locations} start={pick.start} end={pick.end} />
              : kind === 'wallboard' ? <SupervisorWallboard clientId={clientId} brands={pick.brands} locations={pick.locations} />
              : kind === 'phonesetup' ? <PhoneSetup clientId={clientId} />
              : kind === 'trends' ? <CxTrends clientId={clientId} cc={embedded} />
              : kind === 'quality' ? <WeeklyQuality clientId={clientId || me.client} />
              : kind === 'coachclips' ? <CoachingDesk />
              : kind === 'mycoach' ? <CoachingInbox />
              : kind === 'intraday' ? <WfmIntraday clientId={clientId} />
              : kind === 'callflow' ? <CallFlowBuilder clientId={clientId} />
              : kind === 'field' ? <FieldService clientId={clientId || me.client} />
              : kind === 'screenrec' ? <ScreenRecordings clientId={clientId} brands={pick.brands} start={pick.start} end={pick.end} />
              : kind === 'confirm' ? <ApptConfirmations clientId={clientId || me.client} brands={pick.brands} />
              : kind === 'myphone' ? (
                <MemoryRouter>
                  <VoiceProvider canCallPeople={false} canDialNumbers={false}><CsrPhone accent="#14302A" /><Softphone /></VoiceProvider>
                </MemoryRouter>)
              : kind === 'wfm' ? <Workforce data={portalWfmData(scoped)} portal pick={pick} /> : <AiSpeedToLead data={portalS2lData(scoped)} portal />}
          </div>
        )
        return () => setTimeout(() => root.unmount(), 0)
      },
      mountCsr: (el) => {
        const root = createRoot(el)
        root.render(<CsrScorecard supabase={supabase} mode={csrMode} accent="#14302A" />)
        return () => setTimeout(() => root.unmount(), 0)
      },
    })
    return destroy
  }, [me, sup, accounts, setup, bizCfg]) // eslint-disable-line react-hooks/exhaustive-deps

  if (err) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'light-dark(#F5F3EE, #1b2327)', fontFamily: 'Montserrat, Arial, sans-serif', padding: 16 }}>
        <div style={{ background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#E8E4DC, #2a3439)', borderRadius: 14, padding: 24, maxWidth: 420, color: 'light-dark(#1C2421, #e8eef0)' }}>
          <b>{csrSelf ? 'We couldn’t open your Coaching Hub.' : 'We couldn’t open your call quality portal.'}</b>
          <p style={{ fontSize: 13, color: 'light-dark(#5F6763, #b3c1c7)', lineHeight: 1.5 }}>{err} If this keeps happening, contact the Opsis CX Support team.</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => window.location.reload()} style={{ border: '1px solid #14302A', background: '#14302A', color: '#fff', borderRadius: 10, padding: '8px 14px', cursor: 'pointer' }}>Try again</button>
            {onClassic && <button onClick={onClassic} style={{ border: '1px solid light-dark(#E1DCD2, #2a3439)', background: 'light-dark(#fff, #161d21)', borderRadius: 10, padding: '8px 14px', cursor: 'pointer' }}>Classic view</button>}
            {onSignOut && <button onClick={onSignOut} style={{ border: '1px solid light-dark(#E1DCD2, #2a3439)', background: 'light-dark(#fff, #161d21)', borderRadius: 10, padding: '8px 14px', cursor: 'pointer' }}>Sign out</button>}
          </div>
        </div>
      </div>
    )
  }
  if (!me || setup === null) return embedded ? <p className="page-sub" style={{ padding: 16 }}>Loading…</p> : <div className="loading-screen">Loading…</div>
  if (needsSetup) {
    return (
      <>
        {staff && setup?.force && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px 12px 0' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setSetup({ ...setup, force: false })}>Cancel, not now</button>
          </div>
        )}
        <QaSetupInterview clientId={clientId || me.client} company={setup.company}
          onDone={() => setSetup({ ...setup, needs_setup: false, force: false })} />
      </>
    )
  }
  return (
    <>
      {offerSetup && (
        <div style={{ margin: '0 0 14px', padding: '16px 18px', borderRadius: 12, background: 'light-dark(#E1F3FA, #0A181D)', border: '1px solid light-dark(#b9e2ef, #1d3640)', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0, flex: '1 1 320px' }}>
            <b>Call scoring isn't set up for this client yet.</b>
            <div className="page-sub" style={{ fontSize: 13, marginTop: 2 }}>Only set it up if they're using Call QA. A few questions about their calls draft the scoring checklist for you to review.</div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setSetup({ ...setup, force: true })}>Set up call scoring</button>
        </div>
      )}
      <div ref={ref} />
    </>
  )
}
