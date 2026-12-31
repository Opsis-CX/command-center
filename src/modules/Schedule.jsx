import { intervalTitle } from '../lib/intervalTitle'
import React, { useEffect, useState, useCallback } from 'react'
import ScheduleTeam, { ST_CSS, colorVars, useScheduleSettings } from './ScheduleTeam'
import { useScheduleRules, capOn, capHours, lockOn, lockHours, graceOn, graceMin, commitmentText, lockLabel, releaseText, canSelfPick, fillNotify, RULES } from '../lib/scheduleRules'
import { supabase, fetchAllRows } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, canAny, hasPerm, usingNewPermissions, canOld } from '../lib/permissions'
import { useSearchParams } from 'react-router-dom'
import Dashboard from './Dashboard'
import ScheduleInsights from './ScheduleInsights'
import TimeAdmin from './TimeAdmin'
import LiveStatus from './LiveStatus'
import { TeamStatus } from '../components/Presence'
import { notifyIntervalReleased, notifyNoShow, notifyIntervalAssigned } from '../lib/notify'
import { TIERED_RELEASE, ALL_AGENTS_RELEASE } from '../lib/releasePolicy'
import { createPoliteReloader } from '../lib/politePoll'
import { loadMyWave, isReleasedForMe, opensForMeAt, myWaveName, etDateDaysAgo, claimsFromQuery, stripJoin } from '../lib/releaseWave'
import { COMPANY_TZ, wallTimeToViewer } from '../lib/tz'
import { checkOutOfPreviousFirst } from '../lib/shiftCheckIn'
// Click-to-call (2026-10-15): a 📞 next to each person in the interval popover's
// Claimants list (e.g. call a no-show). useVoice() is null for agents, so
// nothing renders for them. Numbers never reach the browser.
import { useVoice, CallButton } from '../lib/voice'

// Shown before an agent accepts an interval (Schedule + Trade Board). Keep in
// step with TradeBoardChannel.jsx.
// The acceptance message follows Configuration → Schedule rules (commitment lock on/off + hours).
export const INTERVAL_COMMITMENT = { toString: () => commitmentText() }

// Convert a company-zone wall time on a given date to the viewer's local "h:mm AM".
function blockTimeInViewer(dateStr, timeStr, viewerTZ) {
  if (!timeStr) return ''
  if (!viewerTZ || viewerTZ === COMPANY_TZ) return formatTime(timeStr)
  return wallTimeToViewer(dateStr, timeStr, COMPANY_TZ, viewerTZ)
}

// ============================================================
// SCHEDULE
// Agent claim grid + My Schedule + release locking + 40h cap
// + overlap prevention + check-in. Admin sees full team grid.
//
// SAFETY NOTE: the checks in this file give agents instant
// feedback, but the DATABASE is the real authority. A trigger
// (schedule_guards.sql) enforces capacity, same-day overlap, and
// the 40-hour cap inside Postgres, so a stale page can't sneak a
// bad claim through. claimBlock() surfaces those errors clearly.
// ============================================================

// weekly cap + commitment lock come from Configuration → Schedule rules (see lib/scheduleRules)

// While realtime postgres_changes delivery is unreliable, poll so the
// grid doesn't go stale and agents rarely collide. Remove once realtime works.
// (2026-11-11) was every 20 s, from every open tab, re-downloading 11 tables each time. Reloads now go through
// createPoliteReloader: skipped while the tab is hidden, merged and spaced out, so the database is not flooded.
const POLL_MS = 60000

// ---------- date helpers (Eastern Time) ----------
function etNow() { return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })) }

function mondayOf(d) {
  const x = new Date(d); const day = x.getDay(); const diff = (day === 0 ? -6 : 1 - day)
  x.setDate(x.getDate() + diff); x.setHours(0, 0, 0, 0); return x
}

// True once the database's release_at for this interval has passed (or it has
// none). This is the SAME moment the enforce_claim_rules trigger allows agent
// claims — keeping the UI on it means an agent never sees an interval the
// database will refuse ("isn't released yet").
// 2026-12-01: also waits for the agent's release wave (Top 11:30, High 11:45, …).
function isReleased(block) { return isReleasedForMe(block) }

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function weekDates(monday) {
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d })
}

function formatTime(t) {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${period}`
}

function formatReleaseTime(date) {
  if (!date) return ''
  const isToday = date.toDateString() === etNow().toDateString()
  const timeStr = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })
  return isToday ? `today at ${timeStr} ET` : `${date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })} at ${timeStr} ET`
}

function initials(name) {
  const p = (name || '?').trim().split(/\s+/); return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '?'
}

// Hours from now until an interval starts. Same local-time parse the release
// logic uses. The server-side release_interval RPC is the real lock guard; this
// just decides whether to show the Release button.
// Schedule Lock (per the Contractor Scheduling SOP): intervals lock 4 calendar
// days (96 hours) before start. Before the lock, contractors freely release;
// once locked, the interval is committed and can only move via the Trade Board.
function hoursUntilStart(block) {
  if (!block?.block_date || !block?.start_time) return Infinity
  const s = new Date(`${block.block_date}T${block.start_time.slice(0, 5)}:00`)
  return (s.getTime() - Date.now()) / 3600000
}

// VTO (Voluntary Time Off) windows. Inside an open window the schedule lock is
// waived: an agent may hand back any interval they hold whose date falls in the
// window, for any reason, with no attendance consequence and no pay. The
// server-side release_interval RPC is the real authority (it re-checks
// active_vto_window); this copy only drives the button and the banner.
//
// Held at module scope rather than threaded through ClaimView → the day grids →
// IntervalPopover, because canReleaseBlock() is called from four component
// layers. Refreshed by load() on every poll, before the setState that re-renders.
let VTO_WINDOWS = []
function setVtoWindows(rows) { VTO_WINDOWS = rows || [] }
function vtoForBlock(block) {
  if (!block?.block_date) return null
  const now = Date.now()
  return VTO_WINDOWS.find(w =>
    (!w.schedule_id || w.schedule_id === block.schedule_id) &&
    block.block_date >= w.covers_from && block.block_date <= w.covers_to &&
    now >= new Date(w.opens_at).getTime() && now <= new Date(w.closes_at).getTime()
  ) || null
}

// Release is only allowed while the interval hasn't started AND is before the
// 4-day (96h) schedule lock — unless VTO is open for that day, which waives it.
function canReleaseBlock(block, started) {
  if (started) return false
  return !lockOn(block.schedule_id) || hoursUntilStart(block) >= lockHours(block.schedule_id) || !!vtoForBlock(block)
}

function avatarColor(name) {
  const colors = ['#0077B6', '#16A34A', '#D97706', '#7C3AED', '#DC2626', '#0891B2', '#DB2777', '#65A30D']
  let h = 0; for (const c of (name || '?')) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return colors[h % colors.length]
}

function blockHours(b) {
  const [sh, sm] = b.start_time.split(':').map(Number)
  const [eh, em] = b.end_time.split(':').map(Number)
  return Math.max(0, ((eh * 60 + em) - (sh * 60 + sm)) / 60)
}

function toMin(t) { const [h, m] = t.slice(0, 5).split(':').map(Number); return h * 60 + m }

// Hours a person has claimed inside one Mon–Sun window.
// Counts every claim status: claimed, checked_in, and no_show. A no-show still
// occupied the seat, so it still counts against their week.
function personWeekHours(profileId, weekBlocks, claims, mondayIso, sundayIso) {
  return weekBlocks
    .filter(b => b.block_date >= mondayIso && b.block_date <= sundayIso)
    .filter(b => claims.some(c => c.shift_block_id === b.id && c.profile_id === profileId))
    .reduce((s, b) => s + blockHours(b), 0)
}

// 40 -> "40", 7.5 -> "7.5", 7.25 -> "7.25". The rounding also scrubs float
// drift, so 39.999999999 renders as "40" rather than "40.00".
function fmtHours(h) { return (Math.round(h * 100) / 100).toString() }

// Map a tier's release_day text ('wednesday') to JS getDay() (0=Sun … 6=Sat).
// Falls back to Wednesday if the value is missing or unrecognized.
const DAY_INDEX = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 }
function releaseDayIndex(tier) {
  const key = (tier?.release_day || '').trim().toLowerCase()
  return key in DAY_INDEX ? DAY_INDEX[key] : 3
}

const MANAGER_TABS = new Set(['staffing', 'whos_on', 'time'])
const TAB_SUB = {
  staffing: 'Fill rate, open spots, coverage and insights for every client and project.',
  whos_on: "Who's checked in right now, what they're working on, and who hasn't checked in yet.",
  time: "Find and adjust anyone's tracked time against what they were scheduled for.",
}

// Staffing tab = the Staffing dashboard's views + Fill rate + Schedule insights, as one page.
function StaffingTab({ canDash, canFillRate, canInsights, initialView }) {
  const extra = [
    ...(canFillRate ? [{ key: 'fillrate', label: 'Fill rate', sub: 'Live coverage and staffed fill rate by client, for one day.', render: () => <FillRateView /> }] : []),
    ...(canInsights ? [{ key: 'insights', label: 'Insights', sub: 'Coverage by client and hour, fill rate by tier and role, and the full activity log.', render: () => <ScheduleInsights embedded /> }] : []),
  ]
  if (!canDash) {
    // No dashboard access: just the pieces this person can see.
    const [first] = extra
    return <StaffingExtrasOnly extra={extra} initial={initialView || first?.key} />
  }
  return <Dashboard key={initialView || 'd'} part="staffing" extraViews={extra} initialView={initialView} />
}
function StaffingExtrasOnly({ extra, initial }) {
  const [v, setV] = useState(initial)
  const cur = extra.find(x => x.key === v) || extra[0]
  if (!cur) return <p className="page-sub">Nothing here is part of your access yet.</p>
  return (
    <div>
      {extra.length > 1 && <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>{extra.map(x => <button key={x.key} className={'btn ' + (cur.key === x.key ? 'btn-primary' : 'btn-ghost')} onClick={() => setV(x.key)}>{x.label}</button>)}</div>}
      {cur.render()}
    </div>
  )
}
// Who's On tab = the dashboard's live floor (check-ins, adjust check-in, edit time) + team status. People without
// the dashboard get the Who's On list they had before.
function WhosOnTab({ canDash, canTeamStatus }) {
  return (
    <div>
      {canDash ? <Dashboard part="whos_on" fallback={<LiveStatus />} /> : <LiveStatus />}
      {canTeamStatus && <>
        <div style={{ marginTop: 28, marginBottom: 12 }}>
          <h2 className="page-title" style={{ fontSize: 20 }}>Team status</h2>
          <p className="page-sub">Who's online, everyone's self-set status, and who's out of office.</p>
        </div>
        <TeamStatus />
      </>}
    </div>
  )
}

export default function Schedule() {
  const { isAdmin, appRole } = useAuth()
  // Certification (and admin) can VIEW every published schedule read-only,
  // even ones they're not in the audience for. Claiming stays audience-gated.
  const canViewAll = canOld(isAdmin, appRole, 'schedule.view_all_schedules')
  // Roles with no release times (e.g. ASC) always have the full rolling window
  // unlocked — no daily release-time wait, no release banner.
  const noReleaseTimes = canOld(isAdmin, appRole, 'schedule.no_release_times')
  // Managers who can place agents directly onto intervals (Admin + ASC).
  const canAssign = canOld(isAdmin, appRole, 'schedule.ability_to_assign_intervals_to_agents')
  // Fill Rate command panel — Admin + ASC (schedule insights).
  // Fill Rate tab: its own checkbox in Access & Permissions (client-scoped on the server)
  const canFillRate = usingNewPermissions() ? hasPerm('schedule.fill_rate') : (isAdmin || can(appRole, 'schedule.view_insights_assigned'))
  const [me, setMe] = useState(null)
  const [profiles, setProfiles] = useState([])
  const [tiers, setTiers] = useState([])
  const [schedules, setSchedules] = useState([])
  const [blocks, setBlocks] = useState([])
  const [claims, setClaims] = useState([])
  const [trades, setTrades] = useState([])   // open interval-trade offers
  const [vtoRows, setVtoRows] = useState([]) // active VTO windows (for the banner)
  const [audience, setAudience] = useState([])
  const [certRecords, setCertRecords] = useState([])
  const [certifications, setCertifications] = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  // Schedule cleanup (Brittney 12/1, staging): the Staffing dashboard, Schedule insights, the Fill Rate tab,
  // Who's On and Time are tabs here now instead of their own menu items. ?tab= opens one directly
  // (the old addresses /dashboard, /insights, /live and /time send people here).
  // Each tab has its own checkbox in Access & Permissions → "Schedule page — which tabs they see", and each view
  // inside Staffing / Who's On / Time has its own too (Brittney 12/1). Before the new roles system, the old rules apply.
  const NEW = usingNewPermissions()
  const canDash = NEW ? (hasPerm('dashboard.overview') || hasPerm('dashboard.client')) : canAny(appRole, 'dashboard')
  const canInsights = NEW ? hasPerm('schedule.insights') : (isAdmin || canAny(appRole, 'schedule.all') || canAny(appRole, 'schedule.view_insights_assigned'))
  const canStaffing = NEW ? hasPerm('schedule.tab_staffing') : (canDash || canFillRate || canInsights)
  const canWhosOn = NEW ? hasPerm('schedule.tab_whos_on') : (isAdmin || canAny(appRole, 'live_status') || canDash)
  const canTime = NEW ? hasPerm('schedule.tab_time') : !!isAdmin
  const canTabClaim = NEW ? hasPerm('schedule.tab_schedule') : true
  const canTabMine = NEW ? hasPerm('schedule.tab_my') : true
  const canTabTrade = NEW ? hasPerm('schedule.tab_trade') : true
  const canTeamStatus = NEW ? hasPerm('schedule.team_status') : true
  const timeEdit = NEW ? hasPerm('time.edit') : !!isAdmin
  const timeStop = NEW ? hasPerm('time.stop') : !!isAdmin   // 12/4: stopping someone's timer is its own box
  const timeDelete = NEW ? hasPerm('time.delete') : !!isAdmin
  const [params, setParams] = useSearchParams()
  const URL_TAB = { staffing: 'staffing', 'whos-on': 'whos_on', time: 'time', fillrate: 'staffing', 'my-schedule': 'myshifts', trade: 'trade' }
  const allowed = (t) => ({ claim: canTabClaim, myshifts: canTabMine, trade: canTabTrade, staffing: canStaffing, whos_on: canWhosOn, time: canTime })[t] || false
  const firstTab = ['claim', 'myshifts', 'trade', 'staffing', 'whos_on', 'time'].find(allowed) || null
  const [tab, setTabState] = useState(() => { const t = URL_TAB[params.get('tab')]; return t && allowed(t) ? t : firstTab }) // claim | myshifts | trade | staffing | whos_on | time
  const [staffView, setStaffView] = useState(params.get('view') || '')
  useEffect(() => {
    const t = URL_TAB[params.get('tab')]
    if (t && allowed(t) && t !== tab) setTabState(t)
    if (params.get('view')) setStaffView(params.get('view'))
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps
  const setTab = (t) => {
    setTabState(t)
    const back = Object.entries(URL_TAB).find(([, v]) => v === t)?.[0]
    setParams(back ? { tab: back } : {}, { replace: true })
  }
  const [weekStart, setWeekStart] = useState(mondayOf(etNow()))

  // Click-to-call: { [profileId]: hasPhone } from call_directory() (no numbers).
  // Only loaded for people who can place calls.
  const voice = useVoice()
  const [callable, setCallable] = useState({})
  useEffect(() => {
    if (!voice) return
    let active = true
    supabase.rpc('call_directory').then(({ data }) => {
      if (active) setCallable(Object.fromEntries((data || []).map(r => [r.profile_id, !!r.has_phone])))
    })
    return () => { active = false }
  }, [!!voice])

  // Once the data loads, jump to the first week that actually has intervals the
  // person can claim, so nobody opens to an empty grid. Only fires once — after
  // that the agent's own ‹ › navigation is left alone.
  const didAutoJump = React.useRef(false)
  const [toast, setToast] = useState('')
  const [adminView, setAdminView] = useState('team') // internal | team | mine
  // New Team / Internal views (2026-11-05): available where the database has them (sched_scope).
  const [schedScope, setSchedScope] = useState(null)
  useScheduleRules()   // weekly cap, commitment lock, grace window, release (Configuration → Schedule rules)
  const [myWave, setMyWave] = useState(null)
  useEffect(() => { supabase.rpc('my_release_wave').then(({ data }) => { if (Array.isArray(data) && data[0]) setMyWave(data[0]) }) }, [])
  const [savedViews, setSavedViews] = useState([])   // Configuration → Schedule → Views
  useEffect(() => {
    supabase.from('schedule_views').select('*').is('archived_at', null).order('sort').order('name')
      .then(({ data, error }) => { if (!error) setSavedViews(data || []) })
  }, [])
  useEffect(() => {
    supabase.rpc('sched_scope').then(({ data, error }) => {
      if (error || !data) return
      setSchedScope(data)
      setAdminView(v => (v === 'team' && !data.team) ? (data.internal ? 'internal' : 'mine') : v)
    })
  }, [])

  // `silent` skips the loading spinner, so background polling doesn't flicker
  // Background reloads (realtime/poll) only re-fetch intervals from a week ago
  // onward and merge them in. Re-downloading every interval + claim ever made on
  // each claim was overloading the database at 11:00 release (2026-12-01).
  const fullLoaded = React.useRef(false)
  const blocksRef = React.useRef([])
  useEffect(() => { blocksRef.current = blocks }, [blocks])
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setErr('')
    const partial = silent && fullLoaded.current
    const cutoff = etDateDaysAgo(7)
    try {
      // getSession reads the local session (no network call); fall back to getUser only
      // if it is empty. A failed/slow auth request used to return null here and crash with
      // "null is not an object (evaluating 'user.id')" mid-claim.
      const { data: { session } } = await supabase.auth.getSession()
      let user = session?.user
      if (!user) { const r = await supabase.auth.getUser(); user = r?.data?.user }
      if (!user) throw new Error('Your sign-in expired. Please refresh the page and sign in again.')
      if (!partial) await loadMyWave()
      const [meRes, profRes, tierRes, schRes, blkRes, clmRes, audRes, recRes, certRes, trdRes, vtoRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).single(),
        supabase.from('profiles').select('id, full_name, email, tier_id, is_admin, is_active, release_penalty_until_thu').is('client_id', null).order('full_name'),
        supabase.from('performance_tiers').select('*').order('sort_order'),
        supabase.from('schedules').select('*').order('week_start_date', { ascending: false }),
        partial
          ? fetchAllRows(() => supabase.from('shift_blocks').select('*').gte('block_date', cutoff).order('block_date').order('start_time').order('id'))
          : fetchAllRows(() => supabase.from('shift_blocks').select('*').order('block_date').order('start_time').order('id')),
        partial
          ? fetchAllRows(() => claimsFromQuery(cutoff))
          : fetchAllRows(() => supabase.from('shift_claims').select('*').order('id')),
        supabase.from('schedule_audience').select('*'),
        supabase.from('agent_cert_records').select('*'),
        supabase.from('certifications').select('id, call_type_id, active'),
        supabase.from('interval_trades').select('*').eq('status', 'open'),
        supabase.from('vto_windows').select('*').eq('is_active', true),
      ])
      if (meRes.error) throw meRes.error
      setMe(meRes.data)
      setProfiles(profRes.data || [])
      setTiers(tierRes.data || [])
      setSchedules(schRes.data || [])
      if (partial) {
        if (blkRes.error || clmRes.error) throw (blkRes.error || clmRes.error)
        const fresh = blkRes.data || []
        const freshClaims = stripJoin(clmRes.data)
        const older = blocksRef.current.filter(b => b.block_date < cutoff)
        const oldIds = new Set(older.map(b => b.id))
        setBlocks([...older, ...fresh])
        setClaims(pc => [...pc.filter(c => oldIds.has(c.shift_block_id)), ...freshClaims])
      } else {
        // 12/23 (Jessica Coss): if intervals, claims, audience or certs don't finish loading, say so —
        // before, a failed load silently showed "no open intervals".
        const loadErr = blkRes.error || clmRes.error || schRes.error || audRes.error || recRes.error || certRes.error
        if (loadErr) {
          console.error('Schedule load failed', loadErr)
          throw new Error("The schedule didn't finish loading, so some open intervals may be missing. Please refresh the page (Ctrl + Shift + R). If this keeps happening, let a manager know.")
        }
        setBlocks(blkRes.data || [])
        setClaims(clmRes.data || [])
        fullLoaded.current = true
      }
      setTrades(trdRes.data || [])
      // Module-scope first, then state — so the re-render this triggers already
      // sees the fresh windows in canReleaseBlock()/vtoForBlock().
      setVtoWindows(vtoRes.data || [])
      setVtoRows(vtoRes.data || [])
      setAudience(audRes.data || [])
      setCertRecords(recRes.data || [])
      setCertifications(certRes.data || [])
    } catch (e) { setErr(e.message) } finally { if (!silent) setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  // Keep the grid fresh: realtime + a polling fallback. Whichever fires first
  // wins; both just call load(). Polling covers us while realtime is unreliable.
  useEffect(() => {
    const poller = createPoliteReloader(() => load(true), { pollMs: POLL_MS })
    const ch = supabase.channel('schedule-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_claims' }, poller.trigger)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_blocks' }, poller.trigger)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedules' }, poller.trigger)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'interval_trades' }, poller.trigger)
      .subscribe()
    return () => { supabase.removeChannel(ch); poller.dispose() }
  }, [load])

  function flash(m) { setToast(m); setTimeout(() => setToast(''), 3000) }

  // ---------- visibility: audience AND passed-cert (admin bypass) ----------
  function hasPassedCertForCallType(callTypeId) {
    // Graceful gating: if NO active certification gates this call type,
    // the schedule is open to everyone. Once a gating cert is defined,
    // the person must have PASSED it.
    const gatingCertIds = certifications.filter(c => c.call_type_id === callTypeId && c.active !== false).map(c => c.id)
    if (!gatingCertIds.length) return true
    return certRecords.some(r => r.profile_id === me?.id && gatingCertIds.includes(r.certification_id) && r.status === 'passed')
  }

  function inAudience(scheduleId) {
    return audience.some(a => a.schedule_id === scheduleId && a.profile_id === me?.id)
  }

  function myVisibleSchedules(forceMine) {
    const published = schedules.filter(s => s.status === 'published')
    if (isAdmin && !forceMine) return published
    // View-all roles (e.g. Certification) see every published schedule read-only.
    // They can only CLAIM where inAudience() — enforced in the claim handler.
    if (canViewAll && !forceMine) return published
    // Agents must hold the gating cert (graceful) + be in the audience.
    // All other roles skip the cert gate — their assigned schedules are
    // always available to them. Audience membership is still required.
    return published.filter(s => (noReleaseTimes || hasPassedCertForCallType(s.call_type_id)) && (isAdmin || inAudience(s.id)))
  }

  // ---------- open on the first week that has intervals ----------
  // Agents shouldn't land on an empty grid just because this week's shifts are
  // over and next week's haven't been reached yet. Find the soonest interval
  // (today or later) in a schedule they can see, and open that week instead.
  // Runs once, after the first load — manual ‹ › navigation is never overridden.
  useEffect(() => {
    if (didAutoJump.current) return
    if (loading || !me || !schedules.length || !blocks.length) return
    didAutoJump.current = true
    const visibleIds = new Set(myVisibleSchedules(isAdmin && adminView === 'mine').map(s => s.id))
    if (!visibleIds.size) return
    const todayStr = isoDate(etNow())
    const upcoming = blocks
      .filter(b => visibleIds.has(b.schedule_id) && b.block_date >= todayStr)
      .sort((a, b) => (a.block_date + a.start_time).localeCompare(b.block_date + b.start_time))
    if (!upcoming.length) return   // nothing ahead; stay on the current week
    const firstWeek = mondayOf(new Date(upcoming[0].block_date + 'T00:00:00'))
    if (isoDate(firstWeek) !== isoDate(weekStart)) setWeekStart(firstWeek)
  }, [loading, me, schedules, blocks, audience, certRecords, certifications, isAdmin, adminView]) // eslint-disable-line

  // ---------- release status (daily 14-day rolling window) ----------
  // Each agent sees unfilled intervals from today through today+13 always,
  // and today+14 once the current time passes their tier release time today.
  // Tier release_time staggers WHEN each new day unlocks; no more weekly day.
  // No-tier (new) agents default to 11:45. Times are Eastern.
  // Release status — follows Configuration → Schedule rules. Each interval carries its own release
  // time (set by the database from the rules); agents see intervals once released, and their wave
  // decides how soon after release they can pick them up (the database enforces both).
  function getMyReleaseStatus() {
    const tier = tiers.find(t => t.id === me?.tier_id)
    if (noReleaseTimes) return { unlocked: true, tier, horizonDays: 3650, releaseDate: null, nextUnlock: null, showAll: true }
    const now = Date.now()
    const early = Math.min(0, Number(myWave?.offset_min) || 0) * 60000   // first pick (12/31): opens before the release
    const upcoming = blocks.map(b => b.release_at ? new Date(b.release_at).getTime() + early : 0).filter(t => t > now).sort((a, b) => a - b)[0]
    return { unlocked: true, tier, horizonDays: 3650, releaseDate: upcoming ? new Date(upcoming) : null, nextUnlock: upcoming ? new Date(upcoming) : null, wave: myWave }
  }

  // ---------- claim helpers ----------
  function hasIntervalStarted(block) {
    const now = etNow(); const todayStr = isoDate(now)
    if (block.block_date < todayStr) return true
    if (block.block_date > todayStr) return false
    const nowMinutes = now.getHours() * 60 + now.getMinutes()
    const [h, m] = block.start_time.slice(0, 5).split(':').map(Number)
    return (h * 60 + m) <= nowMinutes
  }

  function claimedHoursInWeek(profileId, monday) {
    const wkStart = isoDate(monday); const sun = new Date(monday); sun.setDate(monday.getDate() + 6); const wkEnd = isoDate(sun)
    return personWeekHours(profileId, blocks, claims, wkStart, wkEnd)
  }

  function overlapsExisting(profileId, candidate) {
    const cs = toMin(candidate.start_time), ce = toMin(candidate.end_time)
    return blocks.some(b => {
      if (b.id === candidate.id) return false
      if (b.block_date !== candidate.block_date) return false
      if (!claims.some(c => c.shift_block_id === b.id && c.profile_id === profileId)) return false
      const bs = toMin(b.start_time), be = toMin(b.end_time)
      return cs < be && bs < ce
    })
  }

  async function claimBlock(block) {
    // Audience guard: view-all roles (Certification) can SEE every schedule,
    // but may only claim intervals on schedules they're in the audience for.
    // Admins bypass. This mirrors the DB guard and gives instant feedback.
    if (!isAdmin && !inAudience(block.schedule_id)) {
      flash("You can view this schedule but can't claim intervals on it."); return
    }
    // Fast client-side checks: instant feedback, no round trip. These can be
    // wrong if the page is stale — the database trigger is the real guard.
    if (!noReleaseTimes) {
      const rs = getMyReleaseStatus()
      const horizon = etNow(); horizon.setDate(horizon.getDate() + (rs.horizonDays ?? 13))
      if (block.block_date > isoDate(horizon)) {
        flash(`That interval isn't available yet — it unlocks at your release time.`); return
      }
      if (!isReleased(block)) {
        const at = new Date(opensForMeAt(block)).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        const w = myWaveName()
        flash(`That interval opens for you ${at} ET${w ? ` (${w} wave)` : ''}.`); return
      }
    }
    const existing = claims.filter(c => c.shift_block_id === block.id)
    if (existing.length >= block.total_spots) { flash('That interval just filled up'); load(true); return }
    // NOTE: intentionally no "already started" block here — agents may pick up
    // an interval at any time, including after it has started or ended. Late
    // check-in flagging still applies, so lateness stays visible to managers.
    if (hasIntervalStarted(block)) { /* allowed: late pickup */ }
    if (overlapsExisting(me.id, block)) { flash('Overlaps an interval you already have that day'); return }
    const weekMonday = mondayOf(new Date(block.block_date + 'T00:00:00'))
    if (capOn(block.schedule_id) && claimedHoursInWeek(me.id, weekMonday) + blockHours(block) > capHours(block.schedule_id)) {
      flash(`No more than ${capHours(block.schedule_id)} hours per week`); return
    }

    // Interval acceptance verbiage (Becky picked Option 2, 2026-09-03).
    if (!window.confirm(commitmentText(block.schedule_id) + '\n\nAccept this interval?')) return
    const { error } = await supabase.from('shift_claims').insert({ shift_block_id: block.id, profile_id: me.id, status: 'claimed' })
    if (error) {
      // The database rejected it — it knows the truth even when this page
      // doesn't (e.g. someone took the last spot a second ago). Show why.
      const msg = error.message || ''
      if (error.code === '23505') flash('You already claimed this')
      else if (msg.includes('already full')) flash('That interval just filled up')
      else if (msg.includes('overlaps')) flash('That overlaps an interval you already claimed')
      else if (msg.includes('40 hours')) flash('That would put you over 40 hours this week')
      else if (msg.includes('no longer exists')) flash('That interval was removed')
      else if (msg.includes('released yet') || msg.includes('opens for you')) flash(msg)
      else flash(msg ? `Could not claim that interval: ${msg}` : 'Could not claim that interval')
      load(true)
      return
    }
    logActivity('claimed', block)
    flash('Interval claimed'); load(true)
  }

  async function unclaimBlock(block) {
    if (hasIntervalStarted(block)) { flash("That interval already started — can't release"); return }
    // Release is only allowed before the 4-day (96h) schedule lock. Once locked,
    // the interval is committed and the agent must use the Trade board. The RPC
    // re-checks this server-side.
    const vto = vtoForBlock(block)
    if (!vto && lockOn(block.schedule_id) && hoursUntilStart(block) < lockHours(block.schedule_id)) {
      flash(`This interval is locked (${lockLabel(block.schedule_id)}) — you can't release it. Put it up for trade instead.`); return
    }
    // Inside a VTO window the lock is waived and the hand-back is penalty-free.
    // Say so plainly, including the part people ask about: it is unpaid time.
    if (!window.confirm(vto
      ? `Take VTO for this interval?\n\nIt won't count against your attendance and nobody will be asked to cover it — but it is unpaid, so you won't be paid for these hours.`
      : 'Release this interval? It goes back to the schedule for anyone to claim.')) return

    // release_interval (SECURITY DEFINER): re-validates hold + not-started + 96h lock,
    // logs a shift_cancellations audit row (fires the "released" channel post),
    // deletes the claim so the seat reopens, and voids any open trade offer.
    const { error } = await supabase.rpc('release_interval', { p_shift_block_id: block.id })
    if (error) { flash(error.message || 'Could not release'); return }
    logActivity('released', block)

    // A normal release nudges the audience to pick the interval up. A VTO
    // hand-back is deliberately NOT backfilled, so sending that nudge would be
    // telling people to cover time we've decided nobody needs to cover.
    if (!vto) {
      try {
        const { data: aud } = await supabase.from('schedule_audience').select('profile_id').eq('schedule_id', block.schedule_id)
        notifyIntervalReleased({
          eligibleIds: (aud || []).map(a => a.profile_id),
          actorId: me.id, actorName: me.full_name,
          when: `${formatTime(block.start_time)}–${formatTime(block.end_time)} on ${block.block_date}`,
          position: block.role || null,
        })
      } catch (e) { /* non-blocking */ }
    }

    flash(vto
      ? 'VTO taken — you\'re off for that interval, and it won\'t count against you'
      : 'Interval released — it\'s back on the schedule for anyone to claim')
    load(true)
  }

  // ---------- interval trading ----------
  // Put your interval up for others to take WITHOUT releasing it. If nobody
  // accepts, you still hold it and stay accountable.
  const scheduleOf = (block) => schedules.find(s => s.id === block?.schedule_id)
  const certOkForBlock = (block) => { const s = scheduleOf(block); return s ? hasPassedCertForCallType(s.call_type_id) : true }
  const myOpenTradeFor = (blockId) => trades.find(tr => tr.shift_block_id === blockId && tr.offered_by === me?.id)

  async function offerTrade(block) {
    const { error } = await supabase.rpc('offer_interval_trade', { p_shift_block_id: block.id })
    if (error) { flash(error.message || 'Could not put that up for trade'); return }
    flash('Put on the trade board — you still hold it until someone takes it'); load(true)
  }
  async function cancelTrade(trade) {
    const { error } = await supabase.rpc('cancel_interval_trade', { p_trade_id: trade.id })
    if (error) { flash(error.message || 'Could not cancel that offer'); return }
    flash('Taken off the trade board'); load(true)
  }
  async function acceptTrade(trade) {
    const { error } = await supabase.rpc('accept_interval_trade', { p_trade_id: trade.id })
    if (error) { flash(error.message || 'Could not accept that interval'); return }
    flash("Interval accepted — it's yours now"); load(true)
  }

  async function markNoShow(claim, block) {
    if (!window.confirm('Mark this person as a no-show for this interval?')) return
    const { error } = await supabase.from('shift_claims').update({ status: 'no_show' }).eq('id', claim.id)
    if (error) { flash('Could not mark no-show'); return }
    logActivity('marked_no_show', block)
    try {
      notifyNoShow({
        recipientId: claim.profile_id,
        when: `${formatTime(block.start_time)}–${formatTime(block.end_time)} on ${block.block_date}`,
      })
    } catch (e) { /* non-blocking */ }
    flash('Marked as no-show'); load(true)
  }

  async function checkIn(claimId, block) {
    // only one interval at a time: if still checked in to an earlier one, ask to check out of it first
    const mineClaim = claims.find(c => c.id === claimId)
    const guard = await checkOutOfPreviousFirst(mineClaim?.profile_id, claimId)
    if (!guard.ok) return
    if (guard.prevId) load(true)
    const { error } = await supabase.from('shift_claims').update({ checked_in_at: new Date().toISOString(), status: 'checked_in' }).eq('id', claimId)
    if (error) { flash('Error checking in'); return }
    if (block) logActivity('checked_in', block)
    flash("You're checked in!"); load(true)
  }

  // ---- Unpaid breaks: pause the check-in, resume when back ----
  const [openBreaks, setOpenBreaks] = useState({}) // claim_id -> open break row
  const loadBreaks = useCallback(async () => {
    const { data } = await supabase.from('shift_breaks').select('*').is('ended_at', null)
    const map = {}; (data || []).forEach(b => { map[b.claim_id] = b })
    setOpenBreaks(map)
  }, [])
  useEffect(() => { loadBreaks() }, [loadBreaks])

  async function startBreak(claim, block) {
    const { error } = await supabase.from('shift_breaks')
      .insert({ claim_id: claim.id, profile_id: claim.profile_id })
    if (error) { flash(error.message.includes('duplicate') ? "You're already on a break." : 'Could not start break'); return }
    if (block) logActivity('break_started', block)
    flash('Break started — see you soon! ☕'); loadBreaks()
  }

  async function endBreak(claim, block) {
    const { error } = await supabase.from('shift_breaks')
      .update({ ended_at: new Date().toISOString() })
      .eq('claim_id', claim.id).is('ended_at', null)
    if (error) { flash('Could not end break'); return }
    if (block) logActivity('break_ended', block)
    flash("Welcome back — you're checked in!"); loadBreaks()
  }

  // Grace window (minutes) on each side of scheduled end. Within → clean 'completed'.
  // Outside (early or late) → requires a note, lands as 'pending_review' for admin approval.

  async function checkOut(claimId, block, note) {
    const nowISO = new Date().toISOString()
    let status = 'completed'
    if (block) {
      const end = new Date(`${block.block_date}T${block.end_time.slice(0, 5)}:00`)
      const diffMin = Math.abs((etNow() - end) / 60000)
      if (graceOn(block.schedule_id) && diffMin > graceMin(block.schedule_id)) status = 'pending_review'   // grace window: Configuration → Schedule rules
    }
    if (status === 'pending_review' && !(note && note.trim())) {
      flash('A note is required when checking out well outside your scheduled time.')
      return { needsNote: true }
    }
    const payload = { checked_out_at: nowISO, status }
    if (note && note.trim()) payload.checkout_note = note.trim()
    const { error } = await supabase.from('shift_claims').update(payload).eq('id', claimId)
    if (error) { flash('Error checking out'); return {} }
    // Checking out while on a break ends the break too.
    await supabase.from('shift_breaks').update({ ended_at: nowISO }).eq('claim_id', claimId).is('ended_at', null)
    loadBreaks()
    if (block) logActivity('checked_out', block)
    flash(status === 'pending_review' ? "Checked out — sent to admin for review." : "You're checked out — nice work!")
    load(true)
    return { ok: true }
  }

  // ---------- manager assignment (Admin + ASC) ----------
  async function assignBlock(block, profileId) {
    const target = profiles.find(p => p.id === profileId)
    if (!target) { flash('Pick a person to assign'); return }
    const existing = claims.filter(c => c.shift_block_id === block.id)
    if (existing.length >= block.total_spots) { flash('That interval is already full'); load(true); return }
    if (existing.some(c => c.profile_id === profileId)) { flash(`${target.full_name} is already on this interval`); return }
    if (overlapsExisting(profileId, block)) { flash(`${target.full_name} already has an overlapping interval that day`); return }
    const weekMonday = mondayOf(new Date(block.block_date + 'T00:00:00'))
    if (capOn(block.schedule_id) && claimedHoursInWeek(profileId, weekMonday) + blockHours(block) > capHours(block.schedule_id)) {
      flash(`That would put ${target.full_name} over ${capHours(block.schedule_id)} hours this week`); return
    }

    const { error } = await supabase.from('shift_claims').insert({ shift_block_id: block.id, profile_id: profileId, status: 'claimed' })
    if (error) {
      const msg = error.message || ''
      if (error.code === '23505') flash(`${target.full_name} already claimed this`)
      else if (msg.includes('already full')) flash('That interval just filled up')
      else if (msg.includes('overlaps')) flash(`That overlaps an interval ${target.full_name} already has`)
      else if (msg.includes('40 hours')) flash(`That would put ${target.full_name} over 40 hours this week`)
      else flash('Could not assign that interval')
      load(true)
      return
    }
    logActivity('assigned', block, target.full_name)
    if (fillNotify(block.schedule_id)) try {
      notifyIntervalAssigned({
        recipientId: profileId, actorId: me.id, actorName: me.full_name,
        when: `${formatTime(block.start_time)}–${formatTime(block.end_time)} on ${block.block_date}`,
      })
    } catch (e) { /* non-blocking */ }
    flash(`Assigned to ${target.full_name}`); load(true)
  }

  async function unassignBlock(claim, block) {
    const target = profiles.find(p => p.id === claim.profile_id)
    if (!window.confirm(`Remove ${target?.full_name || 'this person'} from this interval?`)) return
    // Manager removal — intentionally NO shift_cancellations row, so the agent
    // isn't penalized for a scheduling decision they didn't make.
    const { error } = await supabase.from('shift_claims').delete().eq('id', claim.id)
    if (error) { flash('Could not remove them from this interval'); return }
    logActivity('unassigned', block, target?.full_name)
    flash('Removed from interval'); load(true)
  }

  async function logActivity(action, block, affectedName) {
    try {
      const schedule = block ? schedules.find(s => s.id === block.schedule_id) : null
      const blockLabel = block ? `${formatTime(block.start_time)}–${formatTime(block.end_time)} on ${block.block_date}` : null
      await supabase.from('schedule_activity_log').insert({
        actor_id: me.id, action, schedule_id: schedule?.id || null, schedule_title: schedule?.title || null,
        shift_block_id: block?.id || null, block_label: blockLabel,
        affected_profile_name: affectedName || me.full_name || null,
      })
    } catch (e) { /* non-blocking */ }
  }

  if (loading) return <p className="page-sub">Loading schedule…</p>

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20, marginBottom: 18, flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Schedule</h1>
          <p className="page-sub">{TAB_SUB[tab] || 'Claim your intervals for the week. First come, first served.'}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canTabClaim && <button className={'btn ' + (tab === 'claim' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('claim')}>Schedule</button>}
          {canTabMine && <button className={'btn ' + (tab === 'myshifts' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('myshifts')}>My schedule</button>}
          {canTabTrade && <button className={'btn ' + (tab === 'trade' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('trade')} style={{ position: 'relative' }}>
            Trade board
            {trades.filter(tr => tr.offered_by !== me?.id).length > 0 && (
              <span style={{ marginLeft: 7, background: 'var(--cta)', color: '#fff', fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '1px 7px' }}>
                {trades.filter(tr => tr.offered_by !== me?.id).length}
              </span>
            )}
          </button>}
          {canStaffing && <button className={'btn ' + (tab === 'staffing' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('staffing')}>Staffing</button>}
          {canWhosOn && <button className={'btn ' + (tab === 'whos_on' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('whos_on')}>Who's On</button>}
          {canTime && <button className={'btn ' + (tab === 'time' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('time')}>Time</button>}
        </div>
      </div>

      {!MANAGER_TABS.has(tab) && <VtoBanner rows={vtoRows} schedules={schedules} />}

      {err && <div className="card" style={{ borderColor: 'var(--failed)', marginBottom: 16 }}><b style={{ color: 'var(--failed)' }}>Error.</b><p className="page-sub" style={{ marginTop: 6 }}>{err}</p></div>}
      {toast && <div style={{ position: 'fixed', bottom: 24, right: 24, background: 'var(--ink)', color: '#fff', padding: '11px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 2000, boxShadow: '0 8px 24px rgba(0,0,0,.3)' }}>{toast}</div>}

      {!tab ? (
        <div className="card"><p className="page-sub" style={{ margin: 0 }}>None of the Schedule tabs are part of your access yet. Ask an administrator if you need them.</p></div>
      ) : tab === 'staffing' ? (
        <StaffingTab canDash={canDash} canFillRate={canFillRate} canInsights={canInsights} initialView={staffView} />
      ) : tab === 'whos_on' ? (
        <WhosOnTab canDash={canDash} canTeamStatus={canTeamStatus} />
      ) : tab === 'time' ? (
        <TimeAdmin embedded allowed canEdit={timeEdit} canStop={timeStop} canDelete={timeDelete} />
      ) : tab === 'claim' ? (
        <ClaimView
          isAdmin={isAdmin} canTeamView={isAdmin || !!me?.schedule_team_view} adminView={adminView} setAdminView={setAdminView} schedScope={schedScope} savedViews={savedViews}
          me={me} profiles={profiles} tiers={tiers}
          schedules={myVisibleSchedules(isAdmin && adminView === 'mine')} blocks={blocks} claims={claims}
          weekStart={weekStart} setWeekStart={setWeekStart}
          releaseStatus={getMyReleaseStatus()}
          claimedHoursInWeek={claimedHoursInWeek} hasIntervalStarted={hasIntervalStarted}
          onClaim={claimBlock} onUnclaim={unclaimBlock} onCheckIn={checkIn} onCheckOut={checkOut} onNoShow={markNoShow}
          canAssign={canAssign} audience={audience} onAssign={assignBlock} onUnassign={unassignBlock}
          trades={trades} onOfferTrade={offerTrade} onAcceptTrade={acceptTrade} onCancelTrade={cancelTrade} certOkForBlock={certOkForBlock} myOpenTradeFor={myOpenTradeFor}
          callable={callable}
        />
      ) : tab === 'trade' ? (
        <TradeBoardView me={me} trades={trades} blocks={blocks} profiles={profiles}
          certOkForBlock={certOkForBlock} hasIntervalStarted={hasIntervalStarted}
          onAccept={acceptTrade} onCancel={cancelTrade} viewerTZ={me?.timezone} />
      ) : (
        <MyScheduleView me={me} blocks={blocks} claims={claims} hasIntervalStarted={hasIntervalStarted} onUnclaim={unclaimBlock} onCheckIn={checkIn} onCheckOut={checkOut} openBreaks={openBreaks} onStartBreak={startBreak} onEndBreak={endBreak}
          onOfferTrade={offerTrade} onCancelTrade={cancelTrade} myOpenTradeFor={myOpenTradeFor} />
      )}
    </div>
  )
}

// Announces an open VTO window at the top of the Schedule page. Without this the
// only clue is that a Release button quietly appears on locked intervals, which
// nobody would notice.
function VtoBanner({ rows, schedules }) {
  const now = Date.now()
  const live = (rows || []).filter(w =>
    now >= new Date(w.opens_at).getTime() && now <= new Date(w.closes_at).getTime())
  if (!live.length) return null
  const dayLabel = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
  return (
    <div style={{ marginBottom: 16, display: 'grid', gap: 10 }}>
      {live.map(w => {
        const scope = w.schedule_id ? (schedules.find(s => s.id === w.schedule_id)?.title || 'your schedule') : 'all schedules'
        const closes = new Date(w.closes_at).toLocaleString('en-US', { timeZone: COMPANY_TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' })
        return (
          <div key={w.id} className="card" style={{ borderColor: 'var(--cta)', background: 'var(--cta-bg, rgba(0,119,182,.06))', padding: '13px 16px' }}>
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>🟢 VTO is open — {w.label}</div>
            <p className="page-sub" style={{ margin: 0, fontSize: 13 }}>
              For intervals {w.covers_from === w.covers_to ? `on ${dayLabel(w.covers_from)}` : `from ${dayLabel(w.covers_from)} through ${dayLabel(w.covers_to)}`} on {scope},
              you can hand back any interval you're holding — the 4-day lock is waived and you don't need a reason.
              {' '}<b>It won't count against your attendance</b>, and nobody will be asked to cover it. VTO is unpaid, so you won't be paid for hours you hand back.
              {' '}Open <b>My schedule</b> (or click your interval on the grid) and choose <b>Release</b>. Closes {closes} ET.
            </p>
          </div>
        )
      })}
    </div>
  )
}

function ClaimView(props) {
  const { isAdmin, canTeamView, adminView, setAdminView, schedScope, savedViews = [], me, profiles, schedules, blocks, claims, weekStart, setWeekStart, releaseStatus,
    claimedHoursInWeek, hasIntervalStarted, onClaim, onUnclaim, onCheckIn, onCheckOut, onNoShow,
    canAssign, audience, onAssign, onUnassign,
    trades, onOfferTrade, onAcceptTrade, onCancelTrade, certOkForBlock, myOpenTradeFor, callable } = props
  const [popBlock, setPopBlock] = useState(null)

  // Admins in 'team' view see the team grid; everyone else (agents, and
  // admins who switched to 'My view') see the personal claim grid.
  // profiles.schedule_team_view (live 11/23) lets a non-admin, e.g. Sarah VanEpps, see the Team view, view-only.
  const teamMode = canTeamView && adminView === 'team'
  // New views: Internal / Team / My — each shown only with its permission (server-checked too)
  // custom views only appear when their base (Team / Internal) is something this person can see
  const custom = (savedViews || []).filter(v => (v.base === 'internal' ? schedScope?.internal : schedScope?.team))
  const views = schedScope ? [...(schedScope.internal ? [['internal', 'Internal view', '🗂']] : []), ...(schedScope.team ? [['team', 'Team view', '👥']] : []),
    ...custom.map(v => ['view:' + v.id, v.name, v.icon]), ['mine', 'My view', '👤']] : null
  const switcher = views && views.length > 1 && (
    <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
      {views.map(([k, l, ic]) => <button key={k} className={'btn ' + (adminView === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setAdminView(k)}>{ic} {l}</button>)}
    </div>
  )
  if (views && (adminView === 'team' || adminView === 'internal') && views.some(v => v[0] === adminView)) {
    return <div>{switcher}<ScheduleTeam key={adminView} mode={adminView} /></div>
  }
  if (views && adminView.startsWith('view:') && views.some(v => v[0] === adminView)) {
    const v = custom.find(x => 'view:' + x.id === adminView)
    return <div>{switcher}<ScheduleTeam key={adminView} view={v} /></div>
  }

  if (!schedules.length) {
    return <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 30 }}>
      {isAdmin ? 'No published schedules yet. Create one in the Schedule Builder.' : "No schedule published for you yet. Check back once your admin publishes one you're part of."}
    </div></div>
  }

  const monday = weekStart
  const days = weekDates(monday)
  const todayStr = isoDate(etNow())
  const scheduleIds = new Set(schedules.map(s => s.id))
  const weekBlocks = blocks.filter(b => scheduleIds.has(b.schedule_id))

  function shiftWeek(dir) { const d = new Date(monday); d.setDate(monday.getDate() + dir * 7); setWeekStart(d) }

  return (
    <div>
      {!teamMode && !isAdmin && releaseStatus?.releaseDate && <ReleaseBanner status={releaseStatus} />}
      {(isAdmin || releaseStatus?.showAll) && <ReleaseInfo blocks={blocks} />}

      {switcher || (canTeamView && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button className={'btn ' + (adminView === 'team' ? 'btn-primary' : 'btn-ghost')} onClick={() => setAdminView('team')}>Team view</button>
          <button className={'btn ' + (adminView === 'mine' ? 'btn-primary' : 'btn-ghost')} onClick={() => setAdminView('mine')}>My view</button>
        </div>
      ))}

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button className="btn btn-ghost" onClick={() => shiftWeek(-1)}>‹</button>
          <div style={{ fontSize: 13, fontWeight: 600, minWidth: 150, textAlign: 'center' }}>
            {days[0].toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – {days[6].toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
          </div>
          <button className="btn btn-ghost" onClick={() => shiftWeek(1)}>›</button>
        </div>
        <button className="btn btn-ghost" onClick={() => setWeekStart(mondayOf(etNow()))}>Today</button>
        {!teamMode && <HoursCap hours={claimedHoursInWeek(me.id, monday)} />}
      </div>

      {teamMode
        ? <AdminGrid days={days} todayStr={todayStr} weekBlocks={weekBlocks} claims={claims} profiles={profiles} me={me} onPop={setPopBlock} />
        : <AgentGrid schedules={schedules} days={days} todayStr={todayStr} weekBlocks={weekBlocks} claims={claims} me={me} hasIntervalStarted={hasIntervalStarted} showAll={!!releaseStatus?.showAll} horizonDays={releaseStatus.horizonDays} onPop={setPopBlock} trades={trades} />}

      {popBlock && <IntervalPopover
        block={popBlock} claims={claims} profiles={profiles} me={me} canClaim={!teamMode} isAdmin={isAdmin}
        canAssign={canAssign} audience={audience}
        hasIntervalStarted={hasIntervalStarted}
        trades={trades}
        callable={callable}
        onOfferTrade={(b) => { onOfferTrade(b); setPopBlock(null) }}
        onAcceptTrade={(tr) => { onAcceptTrade(tr); setPopBlock(null) }}
        onCancelTrade={(tr) => { onCancelTrade(tr); setPopBlock(null) }}
        onClose={() => setPopBlock(null)}
        onClaim={(b) => { onClaim(b); setPopBlock(null) }}
        onUnclaim={(b) => { onUnclaim(b); setPopBlock(null) }}
        onCheckIn={(cid, b) => { onCheckIn(cid, b); setPopBlock(null) }}
        onCheckOut={(cid, b, note) => { onCheckOut(cid, b, note); setPopBlock(null) }}
        onNoShow={(claim, b) => { onNoShow(claim, b); setPopBlock(null) }}
        onAssign={(b, pid) => { onAssign(b, pid); setPopBlock(null) }}
        onUnassign={(claim, b) => { onUnassign(claim, b); setPopBlock(null) }}
      />}
    </div>
  )
}

function HoursCap({ hours }) {
  const pct = Math.min(100, Math.round((hours / capHours()) * 100))
  const over = capOn() && hours >= capHours()
  return (
    <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: over ? 'var(--failed)' : 'var(--ink-soft)' }}>{fmtHours(hours)}{capOn() ? ` / ${capHours()}` : ''} h</span>
      <div style={{ width: 120, height: 6, background: 'var(--line)', borderRadius: 3, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: pct + '%', background: over ? 'var(--failed)' : 'var(--accent)', borderRadius: 3 }} />
      </div>
    </div>
  )
}

// 12/11 (SCHED-04): people who see every interval (managers, admins) never got the agents' release banner, so they
// couldn't tell when intervals open. Show them the next release and each wave's time, from Schedule rules.
function ReleaseInfo({ blocks }) {
  if (!RULES.release_enabled) return null
  const now = Date.now()
  const next = (blocks || []).map(b => b.release_at ? new Date(b.release_at).getTime() : 0).filter(t => t > now).sort((a, b) => a - b)[0]
  const clock = (mins) => { const [h, m] = String(RULES.release_time || '11:00').split(':').map(Number); const t = h * 60 + m + (mins || 0); const hh = Math.floor(t / 60) % 24, mm = t % 60; return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}` }
  const waves = RULES.waves_enabled ? (RULES.waves || []) : []
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 13 }}>
      <div style={{ fontWeight: 700, marginBottom: 2 }}>When agents can pick up intervals</div>
      <div className="page-sub" style={{ margin: 0, fontSize: 13 }}>
        You see every interval. Agents see new intervals {releaseText()}.{next ? ` Next release: ${formatReleaseTime(new Date(next))}.` : ''}
      </div>
      {waves.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {waves.map((w, i) => (
            <span key={i} style={{ border: '1px solid var(--line)', borderRadius: 999, padding: '3px 10px', fontSize: 12.5, background: 'var(--bg-soft, var(--canvas))' }}>
              {w.name || `Wave ${i + 1}`} <b>{clock(Number(w.delay) || 0)}</b>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function ReleaseBanner({ status }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t)
  }, [])

  const relStr = status.releaseDate ? formatReleaseTime(status.releaseDate) : ''
  const w = status.wave
  const waveLine = w && w.offset_min > 0 ? ` You're in the ${w.wave_name} wave — you can pick up intervals ${w.offset_min} minutes after each release.` : w && w.offset_min < 0 ? ` You have first pick this week for reviewing your calls, so yours open ${-w.offset_min} minutes before everyone else’s.` : ''
  const diff = status.releaseDate ? status.releaseDate.getTime() - now : 0
  const h = String(Math.max(0, Math.floor(diff / 3600000))).padStart(2, '0')
  const m = String(Math.max(0, Math.floor((diff % 3600000) / 60000))).padStart(2, '0')
  const s = String(Math.max(0, Math.floor((diff % 60000) / 1000))).padStart(2, '0')
  return <div style={{ background: 'var(--accent-bg)', border: '1px solid var(--accent)', borderRadius: 12, padding: '14px 18px', marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
    <div style={{ fontSize: 13, color: 'var(--accent)', flex: 1, minWidth: 260 }}>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>{!status.tier ? 'Welcome to the team!' : 'Next release'}</div>
      New intervals are released {releaseText()}. Intervals are first come, first served, so be here on time.{waveLine} Next release: {relStr}.
    </div>
    <div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: 'var(--accent)' }}>{h}:{m}:{s}</div>
  </div>
}

// ---------- AGENT GRID ----------
function AgentGrid({ schedules, days, todayStr, weekBlocks, claims, me, hasIntervalStarted, horizonDays, onPop, trades, showAll }) {
  // Rolling-window cutoff: open intervals are visible only through today + horizonDays.
  const horizonStr = (() => {
    const d = etNow(); d.setDate(d.getDate() + (horizonDays ?? 13)); return isoDate(d)
  })()
  // Agents (horizon < 3650) are held to each interval's release_at; no-release roles aren't.
  const gateRelease = (horizonDays ?? 13) < 3650
  // Mon–Sun total for the week on screen. Shown under "Your intervals".
  const myHours = personWeekHours(me.id, weekBlocks, claims, isoDate(days[0]), isoDate(days[6]))
  const myOver = capOn() && myHours > capHours()

  // An interval up for trade (offered by someone else) shows here as grabbable too —
  // so a released interval is available on BOTH the trade board and the schedule.
  const tradeFor = (bid) => (trades || []).find(tr => tr.shift_block_id === bid && tr.offered_by !== me.id && tr.status === 'open')
  // Compact look (2026-11-05) — same table, chips and colors as the Team view (colors + density
  // come from Configuration → Schedule).
  const schedSettings = useScheduleSettings()
  const nowEt = etNow()
  const stateOf = (b) => {
    const st = new Date(`${b.block_date}T${b.start_time}`), en = new Date(`${b.block_date}T${b.end_time}`)
    return en <= nowEt ? 'past' : st <= nowEt ? 'current' : 'upcoming'
  }
  const tm = (b) => `${blockTimeInViewer(b.block_date, b.start_time, me?.timezone)} – ${blockTimeInViewer(b.block_date, b.end_time, me?.timezone)}`
  const openFor = (ds) => {
    // identical open intervals (same schedule + time) grouped into one card
    const groups = {}
    for (const b of weekBlocks) {
      if (b.block_date !== ds || b.block_date > horizonStr) continue
      if (!showAll && b.release_at && Math.min(new Date(b.release_at).getTime(), opensForMeAt(b)) > Date.now()) continue   // not released yet (first pick opens a little early)
      const cl = claims.filter(c => c.shift_block_id === b.id)
      if (cl.some(c => c.profile_id === me.id)) continue
      // "Managers assign" schedules (Schedule rules → How intervals get filled): no open spots to pick up, trades only
      const selfOk = canSelfPick(b.schedule_id)
      const left = selfOk ? b.total_spots - cl.length : 0, tr = tradeFor(b.id)
      if (left <= 0 && !tr) continue
      const k = `${b.schedule_id}|${b.start_time}|${b.end_time}|${left > 0 ? 'o' : 't'}`
      const g = groups[k] = groups[k] || { b, open: 0, trade: left <= 0 }
      g.open += Math.max(left, 0)
    }
    return Object.values(groups).sort((x, y) => x.b.start_time.localeCompare(y.b.start_time))
  }
  const mineFor = (ds) => weekBlocks.filter(b => b.block_date === ds && claims.some(c => c.shift_block_id === b.id && c.profile_id === me.id))
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
  // 12/23: name the schedule on each open interval — LSA chats and phones looked identical (Jessica Coss)
  const titleOf = (b) => intervalTitle(b.role) || (schedules || []).find(s => s.id === b.schedule_id)?.title || ''
  const totalOpen = days.reduce((n, d) => n + openFor(isoDate(d)).reduce((s, g) => s + g.open, 0), 0)
  const allAssigned = weekBlocks.length > 0 && weekBlocks.every(b => !canSelfPick(b.schedule_id))

  return (
    <div className={'st-client' + (schedSettings.density === 'comfortable' ? ' st-comfy' : '')} style={{ marginBottom: 0, ...colorVars(schedSettings.colors) }}>
      <style>{ST_CSS}</style>
      <div style={{ overflowX: 'auto' }}>
        <table className="st-grid" style={{ minWidth: 860 }}>
          <thead><tr>
            <th style={{ textAlign: 'left', paddingLeft: 14, position: 'sticky', left: 0, zIndex: 2 }}>Schedule</th>
            {days.map(d => { const ds = isoDate(d); const n = mineFor(ds).length
              return <th key={ds} className={ds === todayStr ? 'today' : ''}>{d.toLocaleDateString('en-US', { weekday: 'short' })}
                <div style={{ fontWeight: 500 }}>{d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
                <div style={{ fontWeight: 500, fontSize: 11, color: 'var(--ink-soft)' }}>{n} interval{n !== 1 ? 's' : ''}</div></th> })}
          </tr></thead>
          <tbody>
            <tr className="openrow">
              <td className="who"><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 19v-6h12v6M5 13V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v5M8 19v2M16 19v2" /></svg>
                <span>Open intervals<div className="page-sub" style={{ fontSize: 11.5, fontWeight: 500 }}>{allAssigned ? 'Your scheduler assigns your intervals' : `${totalOpen} available to claim`}</div></span></span></td>
              {days.map(d => { const ds = isoDate(d); const gs = openFor(ds)
                return <td key={ds}>{gs.length === 0 ? <span className="page-sub">—</span> : gs.map((g, i) => (
                  <div key={i} className="st-chip stack open" onClick={() => onPop(g.b)} title={`${tm(g.b)}${g.b.role ? ' · ' + intervalTitle(g.b.role) : ''}`}>
                    <span>{tm(g.b)}</span>{titleOf(g.b) && <span style={{ fontSize: 10.5, fontWeight: 600, whiteSpace: 'normal', lineHeight: 1.25 }}>{titleOf(g.b)}</span>}<span className="cnt">{g.trade ? '🔁 up for trade' : `${g.open} open`}</span>
                  </div>
                ))}</td> })}
            </tr>
            <tr>
              <td className="who">
                <span className="st-av" style={{ background: avatarColor(me.full_name || 'You'), color: '#fff' }}>{initials(me.full_name || 'You')}</span>
                <span style={{ display: 'inline-block', verticalAlign: 'middle' }}>Your intervals
                  <div className="page-sub" style={{ fontSize: 11.5, fontWeight: myOver ? 800 : 500, color: myOver ? 'var(--failed)' : undefined }}>{fmtHours(myHours)}{capOn() ? ` / ${capHours()}` : ''} h this week</div></span>
              </td>
              {days.map(d => { const ds = isoDate(d); const its = mineFor(ds)
                return <td key={ds}>{its.length === 0 ? <span className="page-sub">—</span> : its.map(b => {
                  const claim = claims.find(c => c.shift_block_id === b.id && c.profile_id === me.id)
                  const st = stateOf(b), noshow = claim?.status === 'no_show', done = !!claim?.checked_out_at
                  return (
                    <div key={b.id} className={'st-chip ' + (noshow ? 'noshow' : b.locked_at && st !== 'past' ? 'locked' : st) + (titleOf(b) ? ' titled' : '')} onClick={() => onPop(b)}
                      title={`${tm(b)}${b.role ? ' · ' + intervalTitle(b.role) : ''}${noshow ? ' · no-show' : ''}`}>
                      {tm(b)}{titleOf(b) && <span style={{ flexBasis: '100%', fontSize: 10.5, fontWeight: 600, whiteSpace: 'normal', lineHeight: 1.25 }}>{titleOf(b)}</span>}
                      {claim?.checked_in_at && !done && <span className="st-dot" />}
                      {done && <span aria-hidden="true">✓</span>}
                    </div>
                  )
                })}</td> })}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------- ADMIN GRID ----------
function AdminGrid({ days, todayStr, weekBlocks, claims, profiles, me, onPop }) {
  const wkStart = isoDate(days[0]); const wkEnd = isoDate(days[6])
  const inWeek = weekBlocks.filter(b => b.block_date >= wkStart && b.block_date <= wkEnd)
  const claimantIds = new Set(inWeek.flatMap(b => claims.filter(c => c.shift_block_id === b.id).map(c => c.profile_id)))
  const rows = [{ id: '__open__', full_name: 'Open intervals', __open: true }, ...profiles.filter(p => claimantIds.has(p.id))]

  const dayHeads = days.map(d => {
    const ds = isoDate(d); const db = inWeek.filter(b => b.block_date === ds)
    const spots = db.reduce((s, b) => s + b.total_spots, 0)
    const claimed = db.reduce((s, b) => s + claims.filter(c => c.shift_block_id === b.id).length, 0)
    return <div key={ds} className={'wg-dayhead' + (ds === todayStr ? ' today' : '')}>
      <div className="wg-dayname">{d.toLocaleDateString('en-US', { weekday: 'short' })}</div>
      <div className="wg-daydate">{d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })}</div>
      <div className="wg-daymeta">{claimed}/{spots} claimed</div>
    </div>
  })

  const body = rows.map(person => {
    // Mon–Sun total for this person, in the week currently on screen.
    // Counts claimed + checked_in + no_show: a no-show still held the seat.
    const hrs = person.__open ? 0 : personWeekHours(person.id, inWeek, claims, wkStart, wkEnd)
    const over = capOn() && hrs > capHours()

    const label = person.__open
      ? <div className="wg-rowlabel" style={{ background: 'var(--canvas)' }}>
          <div className="wg-avatar" style={{ background: 'var(--ink-soft)' }}>+</div>
          <div><div className="wg-person-name">Open intervals</div><div className="wg-person-sub">Unclaimed</div></div>
        </div>
      : <div className="wg-rowlabel">
          <div className="wg-avatar" style={{ background: avatarColor(person.full_name) }}>{initials(person.full_name)}</div>
          <div style={{ minWidth: 0 }}>
            <div className="wg-person-name">{person.full_name}</div>
            <div className="wg-person-sub" style={{ color: over ? 'var(--failed)' : undefined, fontWeight: over ? 700 : undefined }}>
              {fmtHours(hrs)}{capOn() ? ` / ${capHours()}` : ''} h
            </div>
          </div>
        </div>

    const cells = days.map(d => {
      const ds = isoDate(d)
      const cellBlocks = inWeek.filter(b => b.block_date === ds).sort((a, b) => a.start_time.localeCompare(b.start_time))
      const items = cellBlocks.map(b => {
        const cl = claims.filter(c => c.shift_block_id === b.id)
        const left = b.total_spots - cl.length
        if (person.__open) {
          if (left <= 0) return null
          return <Iv key={b.id} block={b} cls="open" spots={`${left} open`} time={`${blockTimeInViewer(b.block_date, b.start_time, me?.timezone)}–${blockTimeInViewer(b.block_date, b.end_time, me?.timezone)}`} role={intervalTitle(b.role)} onPop={onPop} />
        }
        const theirs = cl.find(c => c.profile_id === person.id)
        if (!theirs) return null
        let cls = 'taken'; if (theirs.checked_in_at) cls += ' checkedin'; if (theirs.status === 'no_show') cls = 'noshow'
        return <Iv key={b.id} block={b} cls={cls} time={`${blockTimeInViewer(b.block_date, b.start_time, me?.timezone)}–${blockTimeInViewer(b.block_date, b.end_time, me?.timezone)}`} role={intervalTitle(b.role)} onPop={onPop} />
      })
      return <div key={ds} className={'wg-cell' + (ds === todayStr ? ' today' : '') + (items.some(Boolean) ? '' : ' dim')}>{items}</div>
    })

    return <React.Fragment key={person.id}>{label}{cells}</React.Fragment>
  })

  return <div className="grid-scroll">
    <div className="week-grid">
      <div className="wg-corner">Team</div>
      {dayHeads}
      {body}
    </div>
  </div>
}

function Iv({ block, cls, spots, time, role, onPop }) {
  return <div className={'iv ' + cls} onClick={() => onPop(block)}>
    <div className="iv-time">{time}</div>
    {role && <div className="iv-sub">{role}</div>}
    {spots && <div className="iv-spots">{spots}</div>}
  </div>
}

// ---------- INTERVAL POPOVER ----------
function IntervalPopover({ block, claims, profiles, me, canClaim, isAdmin, canAssign, audience, hasIntervalStarted, trades, callable, onOfferTrade, onAcceptTrade, onCancelTrade, onClose, onClaim, onUnclaim, onCheckIn, onCheckOut, onNoShow, onAssign, onUnassign }) {
  const [assignTo, setAssignTo] = React.useState('')
  const cl = claims.filter(c => c.shift_block_id === block.id)
  const mine = cl.find(c => c.profile_id === me.id)
  const left = block.total_spots - cl.length
  const isFull = left <= 0
  const started = hasIntervalStarted(block)
  const myTrade = (trades || []).find(tr => tr.shift_block_id === block.id && tr.offered_by === me.id && tr.status === 'open')
  const othersTrade = (trades || []).find(tr => tr.shift_block_id === block.id && tr.offered_by !== me.id && tr.status === 'open')
  const names = cl.map(c => profiles.find(p => p.id === c.profile_id)?.full_name?.split(' ')[0] || '').filter(Boolean).join(', ')

  return <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
    <div className="modal" style={{ width: 380 }}>
      <div style={{ fontSize: 18, fontWeight: 700 }}>{blockTimeInViewer(block.block_date, block.start_time, me?.timezone)} – {blockTimeInViewer(block.block_date, block.end_time, me?.timezone)}</div>
      <div className="page-sub" style={{ marginBottom: 14 }}>{new Date(block.block_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, marginBottom: 16 }}>
        {block.role && <Row k="Role" v={intervalTitle(block.role)} />}
        <Row k="Spots" v={`${left > 0 ? left : 0} of ${block.total_spots} open`} />
        {names && <Row k="Claimed by" v={names} />}
        {block.notes && <Row k="Notes" v={block.notes} />}
        {mine?.checked_in_at && <Row k="Status" v="Checked in" />}
        {mine?.status === 'no_show' && <Row k="Status" v="No-show" />}
      </div>

      {(isAdmin || canAssign) && cl.length > 0 && (
        <div style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 10, marginBottom: 12 }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 }}>Claimants</div>
          {cl.map(c => {
            const p = profiles.find(x => x.id === c.profile_id)
            const status = c.status === 'no_show' ? 'No-show' : c.checked_in_at ? 'Checked in' : started ? 'Not checked in' : 'Claimed'
            return (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 12.5 }}>
                <span style={{ flex: 1 }}>{p?.full_name || 'Unknown'}</span>
                <span style={{ color: c.status === 'no_show' ? 'var(--failed)' : c.checked_in_at ? 'var(--passed)' : 'var(--ink-soft)' }}>{status}</span>
                {callable && c.profile_id in callable && c.profile_id !== me.id &&
                  <CallButton profileId={c.profile_id} name={p?.full_name} hasPhone={callable[c.profile_id]} style={{ padding: '3px 7px', fontSize: 11 }} />}
                {started && c.status !== 'no_show' && !c.checked_in_at &&
                  <button className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 8px', color: 'var(--failed)' }} onClick={() => onNoShow(c, block)}>No-show</button>}
                {canAssign && !started && !c.checked_in_at &&
                  <button className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 8px', color: 'var(--failed)' }} onClick={() => onUnassign(c, block)}>Remove</button>}
              </div>
            )
          })}
        </div>
      )}

      {canAssign && !isFull && (() => {
        const audienceIds = new Set((audience || []).filter(a => a.schedule_id === block.schedule_id).map(a => a.profile_id))
        const claimedIds = new Set(cl.map(c => c.profile_id))
        const eligible = profiles.filter(p => p.is_active !== false && audienceIds.has(p.id) && !claimedIds.has(p.id))
        return (
          <div style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 10, marginBottom: 12 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 }}>Assign to agent</div>
            {eligible.length ? (
              <div style={{ display: 'flex', gap: 8 }}>
                <select className="input" style={{ flex: 1, fontSize: 13 }} value={assignTo} onChange={e => setAssignTo(e.target.value)}>
                  <option value="">Select a person…</option>
                  {eligible.map(p => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
                </select>
                <button className="btn btn-primary" style={{ fontSize: 12.5 }} disabled={!assignTo} onClick={() => onAssign(block, assignTo)}>Assign</button>
              </div>
            ) : (
              <div className="page-sub" style={{ fontSize: 12.5 }}>No eligible people — everyone assigned to this schedule already has this interval.</div>
            )}
          </div>
        )
      })()}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
        {mine ? <>
          {!started && !mine.checked_in_at && mine.status !== 'no_show' && (
            myTrade
              ? <button className="btn btn-ghost" onClick={() => onCancelTrade(myTrade)} title="Take it back off the trade board — you keep the interval.">Take off trade board</button>
              : <>
                  {canReleaseBlock(block, started) && <button className="btn btn-ghost" onClick={() => onUnclaim(block)} title="Release this interval back to the schedule for anyone to claim. Allowed until the 4-day schedule lock; after it locks you must trade it.">Release</button>}
                  {!canReleaseBlock(block, started) && <span title={`This interval is locked (${lockLabel(block.schedule_id)}). It's part of your committed schedule — you can only move it through the Trade Board, and you stay responsible until someone claims it.`} style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, fontWeight: 700, color: 'var(--cta)', padding: '0 4px' }}>🔒 Locked</span>}
                  {!started && vtoForBlock(block) && lockOn(block.schedule_id) && hoursUntilStart(block) < lockHours(block.schedule_id) && <span title="VTO is open for this day — you can release this interval with no attendance consequence. It's unpaid." style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, fontWeight: 700, color: 'var(--passed, #16A34A)', padding: '0 4px' }}>🟢 VTO</span>}
                  <button className="btn btn-ghost" style={{ color: 'var(--accent)' }} onClick={() => onOfferTrade(block)} title="Can't make it? Put it up for trade. You still hold it (and stay accountable) until someone takes it.">🔁 Put up for trade</button>
                </>
          )}
          {started && !mine.checked_in_at && mine.status !== 'no_show' && <button className="btn btn-primary" onClick={() => onCheckIn(mine.id, block)}>Check in</button>}
          {mine.checked_in_at && !mine.checked_out_at && mine.status !== 'no_show' && <button className="btn btn-primary" onClick={() => {
            const end = new Date(`${block.block_date}T${block.end_time.slice(0, 5)}:00`)
            const out = Math.abs((etNow() - end) / 60000) > 15
            let note = ''
            if (out) { note = window.prompt("You're outside your scheduled time. Add a note (required):") || ''; if (!note.trim()) return }
            onCheckOut(mine.id, block, note)
          }}>Check out</button>}
        </> : othersTrade && canClaim ? (
          <button className="btn btn-primary" onClick={() => onAcceptTrade(othersTrade)}>{hasIntervalStarted(block) ? 'Accept (already started)' : 'Accept this interval'}</button>
        ) : (!isFull && canClaim && canSelfPick(block.schedule_id) && <button className="btn btn-primary" onClick={() => onClaim(block)}>{hasIntervalStarted(block) ? 'Claim (already started)' : 'Claim this interval'}</button>)}
      </div>
    </div>
  </div>
}

function Row({ k, v }) { return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><span style={{ color: 'var(--ink-soft)' }}>{k}</span><span>{v}</span></div> }

// ---------- TRADE BOARD ----------
// Intervals other agents have offered up for someone else to take, WITHOUT
// releasing them. Accepting transfers the seat (same rules as claiming). If
// nobody accepts, the offering agent still holds it and stays accountable.
function TradeBoardView({ me, trades, blocks, profiles, certOkForBlock, hasIntervalStarted, onAccept, onCancel, viewerTZ }) {
  const nameOf = (id) => (profiles.find(p => p.id === id) || {}).full_name || 'Someone'
  const dayLabel = (block) => new Date(block.block_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const todayStr = isoDate(etNow())

  const rows = trades
    .map(tr => ({ tr, block: blocks.find(b => b.id === tr.shift_block_id) }))
    .filter(x => x.block && x.block.block_date >= todayStr && !hasIntervalStarted(x.block))
    .sort((a, b) => (a.block.block_date + a.block.start_time).localeCompare(b.block.block_date + b.block.start_time))
  const mine = rows.filter(x => x.tr.offered_by === me?.id)
  const others = rows.filter(x => x.tr.offered_by !== me?.id)

  return <div>
    <div className="card" style={{ marginBottom: 16 }}>
      <p className="page-sub" style={{ margin: 0 }}>
        Intervals other agents have put up for grabs. Accepting one makes it yours — the same rules as claiming apply (certified for the position, under 40 hours, no overlap). Putting an interval here <b>isn’t</b> releasing it: if nobody takes it, the original agent still holds it and stays responsible for showing up.
      </p>
    </div>

    {mine.length > 0 && <>
      <div style={sectionHdr}>Your offers</div>
      <div style={tradeGrid}>
        {mine.map(({ tr, block }) => (
          <div key={tr.id} className="iv mine" style={{ padding: '14px 16px' }}>
            <div className="iv-time" style={{ fontSize: 14, fontWeight: 700 }}>{dayLabel(block)}</div>
            <div className="iv-time" style={{ fontSize: 15 }}>{blockTimeInViewer(block.block_date, block.start_time, viewerTZ)} – {blockTimeInViewer(block.block_date, block.end_time, viewerTZ)}</div>
            {block.role && <div className="iv-sub" style={{ fontSize: 12, marginBottom: 6 }}>{intervalTitle(block.role)}</div>}
            <div style={{ fontSize: 11, color: 'var(--cta)', fontWeight: 700, marginBottom: 8 }}>🔁 On the trade board — you still hold it</div>
            <button className="btn btn-ghost" style={{ width: '100%', fontSize: 12, border: '1px solid var(--line)' }} onClick={() => onCancel(tr)}>Take back</button>
          </div>
        ))}
      </div>
    </>}

    <div style={sectionHdr}>Available to take {others.length ? `(${others.length})` : ''}</div>
    {others.length === 0
      ? <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 24 }}>Nothing on the trade board right now.</div></div>
      : <div style={tradeGrid}>
          {others.map(({ tr, block }) => {
            const eligible = certOkForBlock(block)
            return (
              <div key={tr.id} className="iv" style={{ padding: '14px 16px' }}>
                <div className="iv-time" style={{ fontSize: 14, fontWeight: 700 }}>{dayLabel(block)}</div>
                <div className="iv-time" style={{ fontSize: 15 }}>{blockTimeInViewer(block.block_date, block.start_time, viewerTZ)} – {blockTimeInViewer(block.block_date, block.end_time, viewerTZ)}</div>
                {block.role && <div className="iv-sub" style={{ fontSize: 12, marginBottom: 4 }}>{intervalTitle(block.role)}</div>}
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 8 }}>Offered by {nameOf(tr.offered_by)}</div>
                {eligible
                  ? <button className="btn btn-primary" style={{ width: '100%', fontSize: 12 }} onClick={() => onAccept(tr)}>Accept this interval</button>
                  : <div style={{ fontSize: 11, color: 'var(--ink-soft)', fontStyle: 'italic' }}>You’re not certified for this position yet.</div>}
              </div>
            )
          })}
        </div>}
  </div>
}
const sectionHdr = { fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-soft)', margin: '4px 0 10px' }
const tradeGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: 12, marginBottom: 22 }

// ---------- MY SCHEDULE ----------
function MyScheduleView({ me, blocks, claims, hasIntervalStarted, onUnclaim, onCheckIn, onCheckOut, openBreaks = {}, onStartBreak, onEndBreak, onOfferTrade, onCancelTrade, myOpenTradeFor }) {
  // Week-table layout (2026-11-05): same cards and actions as before, laid out Mon–Sun like the
  // Schedule tab. Colors/density follow Configuration → Schedule.
  const schedSettings = useScheduleSettings()
  const [weekStart, setWeekStart] = useState(() => mondayOf(etNow()))
  const myClaims = claims.filter(c => c.profile_id === me.id)
  if (!myClaims.length) return <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 30 }}>No intervals claimed yet. Head to Schedule to pick up some time.</div></div>

  const entries = myClaims.map(c => ({ claim: c, block: blocks.find(b => b.id === c.shift_block_id) })).filter(e => e.block)
  const todayStr = isoDate(etNow())
  const days = weekDates(weekStart)
  const dayStrs = days.map(isoDate)
  const inWeek = (ds) => entries.filter(e => e.block.block_date === ds).sort((a, b) => a.block.start_time.localeCompare(b.block.start_time))
  const weekHours = personWeekHours(me.id, blocks, claims, dayStrs[0], dayStrs[6])
  const over = capOn() && weekHours > capHours()
  const shift = (n) => { const d = new Date(weekStart); d.setDate(d.getDate() + n * 7); setWeekStart(d) }
  // where's the next interval, if this week is empty?
  const next = entries.filter(e => e.block.block_date > dayStrs[6]).sort((a, b) => a.block.block_date.localeCompare(b.block.block_date))[0]

  return <div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
      <button className="btn btn-ghost" onClick={() => shift(-1)} aria-label="Previous week">‹</button>
      <div style={{ fontSize: 13.5, fontWeight: 700, minWidth: 150, textAlign: 'center' }}>
        {days[0].toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – {days[6].toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
      </div>
      <button className="btn btn-ghost" onClick={() => shift(1)} aria-label="Next week">›</button>
      <button className="btn btn-ghost" onClick={() => setWeekStart(mondayOf(etNow()))}>This week</button>
      {next && dayStrs.every(ds => !inWeek(ds).length) && (
        <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => setWeekStart(mondayOf(new Date(next.block.block_date + 'T12:00:00')))}>
          Next interval: {new Date(next.block.block_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} →
        </button>
      )}
    </div>
    <div className={'st-client' + (schedSettings.density === 'comfortable' ? ' st-comfy' : '')} style={{ marginBottom: 0, ...colorVars(schedSettings.colors) }}>
      <style>{ST_CSS + MY_SCHED_CSS}</style>
      <div style={{ overflowX: 'auto' }}>
        <table className="st-grid ms-grid" style={{ minWidth: 1180 }}>
          <thead><tr>
            <th style={{ textAlign: 'left', paddingLeft: 14, position: 'sticky', left: 0, zIndex: 2, width: 150 }}>My schedule</th>
            {days.map((d, i) => { const ds = dayStrs[i]; const n = inWeek(ds).length
              return <th key={ds} className={ds === todayStr ? 'today' : ''}>{d.toLocaleDateString('en-US', { weekday: 'short' })}
                <div style={{ fontWeight: 500 }}>{d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
                <div style={{ fontWeight: 500, fontSize: 11, color: 'var(--ink-soft)' }}>{n} interval{n !== 1 ? 's' : ''}</div></th> })}
          </tr></thead>
          <tbody>
            <tr>
              <td className="who" style={{ verticalAlign: 'top' }}>
                <span className="st-av" style={{ background: avatarColor(me.full_name || 'You'), color: '#fff' }}>{initials(me.full_name || 'You')}</span>
                <span style={{ display: 'inline-block', verticalAlign: 'middle' }}>Your intervals
                  <div className="page-sub" style={{ fontSize: 11.5, fontWeight: over ? 800 : 500, color: over ? 'var(--failed)' : undefined }}>{fmtHours(weekHours)}{capOn() ? ` / ${capHours()}` : ''} h this week</div></span>
              </td>
              {dayStrs.map(ds => { const its = inWeek(ds); const isPast = ds < todayStr
                return <td key={ds} className={ds === todayStr ? 'ms-today' : ''}>
                  {its.length === 0 ? <span className="page-sub">—</span> : its.map(e => (
                    <div key={e.claim.id} className="ms-card">
                      <ShiftCard block={e.block} claim={e.claim} isPast={isPast} started={isPast || hasIntervalStarted(e.block)} viewerTZ={me?.timezone}
                        onUnclaim={onUnclaim} onCheckIn={onCheckIn} onCheckOut={onCheckOut}
                        {...(isPast ? {} : { openBreak: openBreaks[e.claim.id], onStartBreak, onEndBreak, onOfferTrade, onCancelTrade, myTrade: myOpenTradeFor?.(e.block.id) })} />
                    </div>
                  ))}
                </td> })}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
}
// The cards keep their look and buttons; these just fit them neatly into the day columns.
const MY_SCHED_CSS = `
.ms-grid { table-layout: fixed; }
.ms-grid th:first-child { width: 170px; }
.ms-grid td { vertical-align: top; }
.ms-grid td.ms-today { background: color-mix(in srgb, var(--accent) 5%, var(--surface)); }
.ms-card { margin-bottom: 8px; text-align: left; }
.ms-card > .iv { padding: 10px 11px !important; }
.ms-card .iv-time { font-size: 13px !important; white-space: normal; }
.ms-card .btn { padding-left: 6px; padding-right: 6px; white-space: normal; line-height: 1.25; }
`

function workedLabel(claim) {
  if (!claim?.checked_in_at || !claim?.checked_out_at) return null
  const mins = Math.max(0, Math.round((new Date(claim.checked_out_at) - new Date(claim.checked_in_at)) / 60000))
  const h = Math.floor(mins / 60), m = mins % 60
  return h ? `${h}h ${m}m` : `${m}m`
}

function ShiftCard({ block, claim, isPast, started, viewerTZ, onUnclaim, onCheckIn, onCheckOut, openBreak, onStartBreak, onEndBreak, onOfferTrade, onCancelTrade, myTrade }) {
  const checkedIn = claim?.checked_in_at; const checkedOut = claim?.checked_out_at
  const noShow = claim?.status === 'no_show'
  const pending = claim?.status === 'pending_review'
  const approved = claim?.status === 'approved'
  const worked = workedLabel(claim)
  const [note, setNote] = React.useState('')
  const [showNote, setShowNote] = React.useState(false)

  // is now outside the 15-min grace window around scheduled end?
  const outOfWindow = (() => {
    const end = new Date(`${block.block_date}T${block.end_time.slice(0, 5)}:00`)
    return Math.abs((etNow() - end) / 60000) > 15
  })()

  async function doCheckout() {
    if (outOfWindow && !showNote) { setShowNote(true); return }   // reveal note field first
    const res = await onCheckOut(claim.id, block, note)
    if (res?.ok) { setShowNote(false); setNote('') }
  }

  return <div className="iv mine" style={{ cursor: 'default', padding: '14px 16px' }}>
    <div className="iv-time" style={{ fontSize: 15 }}>{blockTimeInViewer(block.block_date, block.start_time, viewerTZ)} – {blockTimeInViewer(block.block_date, block.end_time, viewerTZ)}</div>
    {block.role && <div className="iv-sub" style={{ fontSize: 12, marginBottom: 4 }}>{intervalTitle(block.role)}</div>}

    {checkedOut ? (
      <div style={{ fontSize: 12, margin: '8px 0', fontWeight: 600, color: pending ? 'var(--needed)' : 'var(--passed)' }}>
        {pending ? '⏳ Pending review' : approved ? '✓ Approved' : '✓ Completed'}{worked ? ` · ${worked}` : ''}
      </div>
    ) : !isPast && checkedIn ? (
      <>
        {openBreak ? (
          <div style={{ fontSize: 12, color: 'var(--needed)', fontWeight: 700, margin: '8px 0 6px' }}>
            ☕ On unpaid break · since {new Date(openBreak.started_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--passed)', fontWeight: 600, margin: '8px 0 6px' }}>✓ Checked in</div>
        )}
        {openBreak ? (
          <button className="btn btn-primary" style={{ width: '100%', fontSize: 12, marginBottom: 6 }}
            onClick={() => onEndBreak?.(claim, block)}>I'm back — resume interval</button>
        ) : (
          <button className="btn btn-ghost" style={{ width: '100%', fontSize: 12, marginBottom: 6, border: '1px solid var(--line)' }}
            onClick={() => onStartBreak?.(claim, block)}>☕ Take unpaid break</button>
        )}
        {showNote && (
          <div style={{ marginBottom: 6 }}>
            <div style={{ fontSize: 11, color: 'var(--needed)', marginBottom: 4 }}>You're outside your scheduled time — add a note (required):</div>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
              placeholder="e.g. Stayed late to finish a call"
              style={{ width: '100%', fontSize: 12, padding: 6, borderRadius: 6, border: '1px solid var(--line)', resize: 'vertical' }} />
          </div>
        )}
        <button className="btn btn-primary" style={{ width: '100%', fontSize: 12 }} onClick={doCheckout}>
          {showNote ? 'Submit checkout for review' : 'Check out'}
        </button>
      </>
    ) : !isPast && noShow ? (
      <div style={{ fontSize: 12, color: 'var(--failed)', fontWeight: 600, margin: '8px 0' }}>Marked no-show</div>
    ) : !isPast ? (
      <button className="btn btn-primary" style={{ width: '100%', fontSize: 12, marginTop: 8 }} onClick={() => onCheckIn(claim.id, block)}>I'm here — check in</button>
    ) : null}

    {isPast && checkedIn && !checkedOut && (
      <div style={{ fontSize: 12, color: 'var(--needed)', fontWeight: 600, margin: '8px 0' }}>Never checked out — admin will review</div>
    )}

    {!isPast && !started && !checkedIn && onOfferTrade && (
      myTrade
        ? <div style={{ marginTop: 6 }}>
            <div style={{ fontSize: 11, color: 'var(--cta)', fontWeight: 700, marginBottom: 4 }}>🔁 On the trade board</div>
            <button className="btn btn-ghost" style={{ width: '100%', fontSize: 12, border: '1px solid var(--line)' }} onClick={() => onCancelTrade(myTrade)}>Take back from trade board</button>
          </div>
        : <div style={{ marginTop: 6 }}>
            {!canReleaseBlock(block, started) && <div title={`This interval is locked (${lockLabel(block.schedule_id)}). It's part of your committed schedule — you can only move it through the Trade Board, and you stay responsible until someone claims it.`} style={{ fontSize: 11, color: 'var(--cta)', fontWeight: 700, marginBottom: 4 }}>🔒 Locked — trade only</div>}
            {!started && vtoForBlock(block) && lockOn(block.schedule_id) && hoursUntilStart(block) < lockHours(block.schedule_id) && <div title="VTO is open for this day — you can release this interval with no attendance consequence. It's unpaid." style={{ fontSize: 11, color: 'var(--passed, #16A34A)', fontWeight: 700, marginBottom: 4 }}>🟢 VTO open — Release is penalty-free (unpaid)</div>}
            <div style={{ display: 'flex', gap: 6 }}>
              {canReleaseBlock(block, started) && onUnclaim && <button className="btn btn-ghost" style={{ flex: 1, fontSize: 12, border: '1px solid var(--line)' }} onClick={() => onUnclaim(block)} title="Release this interval back to the schedule for anyone to claim. Allowed until the 4-day schedule lock.">Release</button>}
              <button className="btn btn-ghost" style={{ flex: 1, fontSize: 12, border: '1px solid var(--line)' }} onClick={() => onOfferTrade(block)} title="Can't make it? Put it up for trade. You still hold it (and stay accountable) until someone takes it — it shows on the Trade board and the Schedule.">🔁 {canReleaseBlock(block, started) ? 'Put up for trade' : "Can't make it? Put up for trade"}</button>
            </div>
          </div>
    )}
    {block.notes && <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginTop: 8 }}>{block.notes}</div>}
  </div>
}

// ============================================================
// FILL RATE — ASC command panel. Live schedule coverage + occupancy fill rate
// (staffed hrs ÷ scheduled slot-hrs, to-date), tier mix, and open intervals.
// Occupancy is refreshed hourly from Five9/BigQuery into sc_occupancy_today.
// One-click "Copy update" replaces the manual tracker-sheet hourly post.
// ============================================================
const TIER_ORDER = ['Top Performer', 'High Performer', 'Nesting', 'Developing Performer', 'Improvement Opportunity', 'Unranked']
const TIER_COLOR = {
  'Top Performer': '#1b5e20', 'High Performer': '#8d6e00', 'Nesting': '#4527a0',
  'Developing Performer': '#0d47a1', 'Improvement Opportunity': '#b71c1c', 'Unranked': '#6b7280',
}
// Fill rate / coverage colour: target is ~100%. Green ≥95, amber 90–95, red <90.
// cutoffs come from Configuration → Schedule → Fill Rate tab (defaults 95 / 90)
const FILL_TH = { good: 95, warn: 90 }
function rateColor(v) { return v == null ? 'var(--ink)' : v >= FILL_TH.good ? '#1b5e20' : v >= FILL_TH.warn ? '#8d6e00' : '#b71c1c' }

function FillRateView() {
  const fset = useScheduleSettings()
  FILL_TH.good = fset.fill_good ?? 95; FILL_TH.warn = fset.fill_warn ?? 90
  const lines = { staffed: true, coverage: true, open: true, tiers: true, ...(fset.fill_lines || {}) }
  const [mentionNames, setMentionNames] = useState([])
  useEffect(() => {
    const ids = fset.fill_mentions || []
    if (!ids.length) { setMentionNames([]); return }
    supabase.from('profiles').select('id, full_name').in('id', ids).then(({ data }) => setMentionNames((data || []).map(p => p.full_name)))
  }, [JSON.stringify(fset.fill_mentions || [])]) // eslint-disable-line react-hooks/exhaustive-deps
  const [day, setDay] = useState(() => isoDate(etNow()))
  const [data, setData] = useState(null)
  const [selKey, setSelKey] = useState(null)   // selected client name for the detail panel
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setErr('')
    const { data, error } = await supabase.rpc('get_fill_rate_by_client', { p_day: day })
    if (error) { setErr(error.message); setData(null) } else { setData(data) }
    setLoading(false)
  }, [day])
  useEffect(() => { load() }, [load])

  const nowEt = new Date().toLocaleString('en-US', { timeZone: COMPANY_TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const dayLabel = new Date(day + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const clients = data?.clients || []
  const sel = clients.find(c => c.client === selKey) || clients[0] || null
  const tiers = (sel?.tier_mix || []).slice().sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier))
  const opens = sel?.open_intervals || []

  function buildUpdate() {
    if (!sel) return ''
    const openStr = opens.length ? opens.map(o => `${o.start}–${o.end} (${o.open})`).join(', ') : 'none — fully covered'
    const tierStr = tiers.length ? tiers.map(t => `${t.tier.replace(' Performer', '')} ${t.pct}%`).join(' · ') : 'n/a'
    const out = [`${sel.client} Fill Rate — ${dayLabel}${data.is_today ? ` · as of ${nowEt}` : ''}`, ``]
    // which lines + who's tagged come from Configuration → Schedule → Fill Rate tab
    if (sel.uses_five9 && lines.staffed) out.push(`Fill rate: ${sel.fill_rate == null ? 'n/a' : sel.fill_rate + '%'}  (${sel.occupancy_hours_todate} / ${sel.scheduled_hours_todate} staffed hrs to-date)`)
    if (lines.coverage) out.push(`Coverage: ${sel.coverage_pct ?? 'n/a'}%  (${sel.filled_spots} of ${sel.total_spots} slots · ${sel.open_spots} open)`)
    if (lines.open) out.push(`Open intervals: ${openStr}`)
    if (lines.tiers) out.push(`Tier mix: ${tierStr}`)
    if (mentionNames.length) out.push(``, mentionNames.map(n => '@' + n).join(' '))
    return out.join('\n')
  }
  async function copyUpdate() {
    try { await navigator.clipboard.writeText(buildUpdate()); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setErr('Could not copy — select and copy manually.') }
  }

  if (loading) return <p className="page-sub">Loading fill rate…</p>
  if (err) return <div className="card" style={{ borderColor: 'var(--failed)' }}><b style={{ color: 'var(--failed)' }}>Couldn't load fill rate.</b><p className="page-sub" style={{ marginTop: 6 }}>{err}</p></div>
  if (!data) return null

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <input type="date" value={day} onChange={e => setDay(e.target.value)}
          style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', background: 'var(--canvas)' }} />
        <button className="btn btn-ghost" onClick={load}>↻ Refresh</button>
        {data.is_today && <span className="page-sub" style={{ fontSize: 12 }}>as of {nowEt} · occupancy synced {data.occupancy_updated_at ? new Date(data.occupancy_updated_at).toLocaleTimeString('en-US', { timeZone: COMPANY_TZ, hour: 'numeric', minute: '2-digit' }) : '—'}</span>}
      </div>

      {/* ALL-CLIENTS OVERVIEW — one row per client. Click a row to drill in below. */}
      <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--accent)', padding: '12px 14px 8px' }}>Fill rate by client — {dayLabel}</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
            <thead>
              <tr style={{ color: 'var(--ink-soft)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.03em' }}>
                <th style={{ padding: '6px 14px', textAlign: 'left' }}>Client</th>
                <th style={{ padding: '6px 10px', textAlign: 'right' }}>Coverage</th>
                <th style={{ padding: '6px 10px', textAlign: 'right' }}>Filled</th>
                <th style={{ padding: '6px 10px', textAlign: 'right' }}>Open</th>
                <th style={{ padding: '6px 10px', textAlign: 'right' }}>Sched hrs</th>
                <th style={{ padding: '6px 14px', textAlign: 'right' }}>Staffed fill</th>
              </tr>
            </thead>
            <tbody>
              {clients.map(c => {
                const isSel = c.client === sel?.client
                return (
                  <tr key={c.client} onClick={() => setSelKey(c.client)}
                    style={{ cursor: 'pointer', borderTop: '1px solid var(--line)', background: isSel ? 'var(--canvas)' : 'transparent' }}>
                    <td style={{ padding: '9px 14px', fontWeight: 600 }}>{c.client}{c.uses_five9 && <span style={{ marginLeft: 6, fontSize: 9.5, fontWeight: 700, color: 'var(--accent)', letterSpacing: '.04em' }}>FIVE9</span>}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 700, color: rateColor(c.coverage_pct) }}>{c.coverage_pct ?? '—'}%</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>{c.filled_spots}/{c.total_spots}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', color: c.open_spots > 0 ? 'light-dark(#b71c1c, #e76464)' : 'inherit', fontWeight: c.open_spots > 0 ? 700 : 400 }}>{c.open_spots}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>{c.scheduled_hours_full}</td>
                    <td style={{ padding: '9px 14px', textAlign: 'right', fontWeight: 700, color: c.uses_five9 ? rateColor(c.fill_rate) : 'var(--ink-soft)' }}>{c.uses_five9 ? (c.fill_rate == null ? '—' : c.fill_rate + '%') : '—'}</td>
                  </tr>
                )
              })}
              {clients.length === 0 && <tr><td colSpan={6} style={{ padding: 14, color: 'var(--ink-soft)' }}>No schedules for this day.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* DETAIL for the selected client */}
      {sel && (
        <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)' }}>Detail for</label>
          <select value={sel.client} onChange={e => setSelKey(e.target.value)}
            style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13.5, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)' }}>
            {clients.map(c => <option key={c.client} value={c.client}>{c.client}</option>)}
          </select>
          <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={copyUpdate}>{copied ? '✓ Copied' : '📋 Copy update'}</button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 14 }}>
          {sel.uses_five9 && (
            <StatCard label="Fill Rate (staffed ÷ scheduled)" big={sel.fill_rate == null ? '—' : sel.fill_rate + '%'} bigColor={rateColor(sel.fill_rate)}
              sub={data.is_today ? `${sel.occupancy_hours_todate} / ${sel.scheduled_hours_todate} hrs to-date` : 'today only'} />
          )}
          <StatCard label="Coverage (slots claimed)" big={(sel.coverage_pct ?? '—') + '%'} bigColor={rateColor(sel.coverage_pct)}
            sub={`${sel.filled_spots} of ${sel.total_spots} slots`} />
          <StatCard label="Open Slots" big={String(sel.open_spots)} bigColor={sel.open_spots > 0 ? '#b71c1c' : '#1b5e20'}
            sub={opens.length ? `${opens.length} interval${opens.length > 1 ? 's' : ''}` : 'fully covered'} />
          <StatCard label="Scheduled Hours" big={String(sel.scheduled_hours_full)} sub="planned slot-hours today" />
        </div>

        {!sel.uses_five9 && <p className="page-sub" style={{ fontSize: 12, marginTop: -4, marginBottom: 14 }}>{sel.client} isn't a Five9 dialer role, so “fill rate” here means <b>coverage</b> (slots claimed). There's no staffed-hours data for these roles.</p>}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
          {/* Open intervals to chase */}
          <div className="card">
            <div style={{ fontSize: 12.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--accent)', marginBottom: 10 }}>Unassigned Intervals</div>
            {opens.length === 0 ? (
              <p className="page-sub" style={{ fontSize: 13, margin: 0 }}>Every interval is fully covered. 🎉</p>
            ) : opens.map((o, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderTop: i ? '1px solid var(--line-soft)' : 'none', fontSize: 13.5 }}>
                <span style={{ fontWeight: 600 }}>{o.start}–{o.end}</span>
                <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 9px', borderRadius: 999, background: 'light-dark(#fdecea, #391713)', color: 'light-dark(#b71c1c, #e76464)' }}>{o.open} of {o.spots} open</span>
              </div>
            ))}
          </div>

          {/* Tier mix of scheduled hours */}
          <div className="card">
            <div style={{ fontSize: 12.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--accent)', marginBottom: 10 }}>Tier Mix (scheduled hours)</div>
            {tiers.length === 0 ? (
              <p className="page-sub" style={{ fontSize: 13, margin: 0 }}>No claimed intervals yet.</p>
            ) : (
              <div>
                <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', marginBottom: 12 }}>
                  {tiers.map((t, i) => <div key={i} title={`${t.tier} ${t.pct}%`} style={{ width: t.pct + '%', background: TIER_COLOR[t.tier] || '#6b7280' }} />)}
                </div>
                {tiers.map((t, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 0', fontSize: 13.5 }}>
                    <span><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: TIER_COLOR[t.tier] || '#6b7280', marginRight: 8 }} />{t.tier}</span>
                    <span style={{ fontWeight: 600 }}>{t.pct}% <span style={{ color: 'var(--ink-soft)', fontWeight: 400, fontSize: 12 }}>({t.hours}h)</span></span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <p className="page-sub" style={{ fontSize: 11.5, marginTop: 12 }}>
          Staffed fill rate (Five9 clients) = actual Five9 staffed hours ÷ scheduled slot-hours, to-date. Coverage = slots claimed ÷ total slots. Occupancy refreshes hourly from Five9 → BigQuery; make that export more frequent for finer intraday accuracy.
        </p>
        </>
      )}
    </div>
  )
}

function StatCard({ label, big, sub, bigColor }) {
  return (
    <div className="card" style={{ textAlign: 'center', padding: '16px 12px' }}>
      <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)' }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, margin: '6px 0 2px', color: bigColor || 'inherit' }}>{big}</div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{sub}</div>
    </div>
  )
}
