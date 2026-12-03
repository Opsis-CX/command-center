// Client dashboard helpers (Brittney 12/3, STAGING) — shared by ClientDashboard and ClientDashboardSetup.
// Data: client_dash_get / client_dash_detail; settings per workspace + scope ('overall', a project id, 'other').
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useScorecardWorkspace } from './scorecard'

export const SECTION_INFO = {
  cards: ['Number cards', 'The numbers you picked, with goals and status'],
  na: ['Not available cards', 'Numbers waiting on data we don’t have yet'],
  projects: ['By project table', 'Only on All projects (Opsis CX)'],
  brands: ['By brand table', 'Every brand, judged by the same goals'],
  steps: ['Call flow steps', 'How often each QA form step was done'],
  mood: ['Sentiment & caller mood', 'Start vs end of the call'],
  trend: ['Daily trend', 'Day-by-day lines for the numbers you pick'],
  fcr: ['First contact resolution', 'Callers who didn’t call back within 7 days'],
  reviews: ['Calls to review', 'Winnable calls that didn’t book'],
  coach: ['Agents to coach', 'Lowest QA scores this period (10+ calls)'],
  highlights: ['Highlights', 'Plain-English summary of what changed'],
}

// what a custom number can count (matches _client_dash_cond on the server)
export const CUSTOM_FIELDS = [
  ['fee_obj', 'The caller objected to the fee', null],
  ['asked_for_booking', 'The agent asked for the booking', null],
  ['booked', 'The call booked', null],
  ['xfer_out', 'The call was transferred', null],
  ['no_contact', 'Nobody was reached', null],
  ['asked_for_cc', 'The card was asked for', null],
  ['collected_cc', 'The card was collected', null],
  ['winnable', 'The call was winnable', null],
  ['step_yes', 'A call flow step was done…', 'step'],
  ['step_no', 'A call flow step was missed…', 'step'],
  ['topic', 'A topic came up…', 'topic'],
  ['objection', 'An objection came up…', 'objection'],
  ['improvement', 'A coaching tag was given…', 'improvement'],
  ['strength', 'A strength tag was given…', 'strength'],
  ['not_booked_reason', 'The reason it didn’t book was…', 'not_booked_reason'],
  ['job_type', 'The job type was…', 'job_type'],
  ['category', 'The call category was…', 'category'],
]
export const CUSTOM_BASES = [['all', 'All conversations'], ['opp', 'Booking chances'], ['decided', 'Booking chances that booked or didn’t'], ['notbooked', 'Calls that didn’t book']]

export const STEPNAMES = { verify: 'Verify details', knowledge: 'Knowledge & policy', professionalism: 'Professionalism', rebuttals: 'Ask for the appointment', closing: 'Closing', document: 'Documentation', timewindow: 'Calling window', booking_questions: 'Booking questions', callflow: 'Open-ended questions', transfer: 'Transfer to the brand', asked_for_role: 'Asked for the right role', gatekeeper_value: 'Got value from gatekeeper', clear_intro: 'Clear introduction', tailored_value: 'Tailored value', objection_handling: 'Handled objections', asked_for_meeting: 'Asked for the meeting', locked_next_step: 'Locked the next step', professional_close: 'Professional close', introduce: 'Introduce', listen: 'Listen', collect_info: 'Collect info', sell_appointment: 'Sell the appointment', sell_offer: 'Offer the booking', sell_ask: 'Ask for the booking', sell_card: 'Card on file', sell_objection: 'Overcome the objection', sell_expert: 'Tech is the expert', confirm_thank: 'Confirm and thank', greeting: 'Greeting', empathy: 'Acknowledge / empathy', verify_approver: 'Verify + confirm approver', discovery: 'Discovery', set_expectations: 'Set expectations', explain_fee: 'Explain the fee', offer_appt: 'Offer next appointment', ask_booking: 'Ask for the booking', capture_payment: 'Capture payment', confirm_details: 'Confirm appointment details', thank_close: 'Thank customer + close' }
export const stepName = (k) => STEPNAMES[k] || String(k || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

export function customDesc(def) {
  const f = CUSTOM_FIELDS.find(x => x[0] === def?.field)
  const base = CUSTOM_BASES.find(x => x[0] === (def?.base || 'all'))
  const what = f ? (f[2] ? f[1].replace('…', ': ') + (def.field === 'step_yes' || def.field === 'step_no' ? stepName(def.value) : (def.value || '')) : f[1]) : 'Custom'
  return (def?.show === 'count' ? 'Count of ' : 'Share of ') + (base ? base[1].toLowerCase() : 'conversations') + ' where ' + what.charAt(0).toLowerCase() + what.slice(1)
}

// built-in numbers + this workspace's custom ones, as one catalog
export function fullCatalog(info) {
  const base = (info?.catalog || []).map(c => ({ ...c }))
  const cust = (info?.custom || []).map(c => ({
    key: c.key, label: c.label, sub: customDesc(c.def), unit: c.def?.show === 'count' ? 'count' : 'pct',
    better: c.def?.better === 'higher' ? 'higher' : c.def?.better === 'none' ? null : 'lower', needs: null, custom: true, def: c.def,
  }))
  return [...base, ...cust]
}

const DEFAULT_SECTIONS = Object.keys(SECTION_INFO)
export function mergeSections(list) {
  const out = (Array.isArray(list) ? list : []).filter(s => SECTION_INFO[s?.key]).map(s => ({ key: s.key, on: s.on !== false }))
  DEFAULT_SECTIONS.forEach(k => { if (!out.some(s => s.key === k)) out.push({ key: k, on: true }) })
  return out
}

// this scope's settings (its own, else Overall's, else the defaults), with every number listed
export function cfgFor(info, scope) {
  const d = info?.default || {}
  const own = info?.configs?.[scope]
  const base = own || info?.configs?.overall || d
  const cat = fullCatalog(info)
  const byKey = Object.fromEntries((base.metrics || []).map(m => [m.key, m]))
  const defs = Object.fromEntries((d.metrics || []).map(m => [m.key, m]))
  const ordered = (base.metrics || []).map(m => m.key).filter(k => cat.some(c => c.key === k))
  cat.forEach(c => { if (!ordered.includes(c.key)) ordered.push(c.key) })
  // a custom number not in this scope's saved list yet (just added) starts on
  const metrics = ordered.map(k => ({ key: k, show: !!cat.find(c => c.key === k)?.custom, ...defs[k], ...byKey[k] }))
  return {
    name: base.name ?? d.name, period_days: base.period_days ?? d.period_days, overall: base.overall || d.overall || 'worst',
    compare: base.compare ?? d.compare ?? true, trend: Array.isArray(base.trend) ? base.trend : (d.trend || []),
    sections: mergeSections(Array.isArray(base.sections) ? base.sections : d.sections), metrics, own: !!own,
  }
}

const blank = (x) => x === null || x === undefined || x === ''
export function fmtVal(c, v) {
  if (blank(v)) return '—'
  const n = Number(v)
  switch (c?.unit) {
    case 'pct': return (n >= 10 ? n.toFixed(0) : n.toFixed(1)) + '%'
    case 'score': return n.toFixed(1)
    case 'num': return n.toFixed(2)
    case 'count': return Math.round(n).toLocaleString()
    case 'money': return '$' + Math.round(n).toLocaleString()
    case 'min': return n < 1 ? Math.round(n * 60) + 's' : n < 60 ? n.toFixed(1) + ' min' : (n / 60).toFixed(1) + ' hr'
    case 'sec': return Math.floor(n / 60) + 'm ' + String(Math.round(n % 60)).padStart(2, '0') + 's'
    default: return String(v)
  }
}
const tail = (c) => ({ pct: '%', min: ' min', sec: ' sec' }[c?.unit] || '')
export function fmtGoal(c, m) {
  if (blank(m?.goal) || !c?.better) return 'No goal set'
  return 'Goal: ' + (c.better === 'lower' ? 'under ' : '') + (c.unit === 'money' ? '$' : '') + m.goal + tail(c) + (c.better === 'higher' ? ' or more' : '')
}
export function fmtChange(c, cur, prev) {
  if (blank(cur) || blank(prev)) return null
  const d = Number(cur) - Number(prev)
  const unit = c?.unit === 'pct' ? ' pts' : c?.unit === 'count' ? '' : c?.unit === 'min' ? ' min' : ''
  if (c?.unit === 'count') {
    if (!Number(prev)) return null
    const p = 100 * d / Number(prev)
    if (Math.abs(p) < 0.5) return { text: 'no change', tone: 0 }
    return { text: (p > 0 ? '▲ ' : '▼ ') + Math.abs(p).toFixed(0) + '%', tone: 0 }
  }
  const dec = c?.unit === 'num' ? 2 : 1
  if (Math.abs(d) < (dec === 2 ? 0.01 : 0.05)) return { text: 'no change', tone: 0 }
  const good = c?.better === 'higher' ? d > 0 : c?.better === 'lower' ? d < 0 : null
  return { text: (d > 0 ? '▲ ' : '▼ ') + Math.abs(d).toFixed(dec) + unit, tone: good === null ? 0 : good ? 1 : -1 }
}
// 'ok' | 'watch' | 'bad' | null
export function statusOf(c, m, v) {
  if (blank(v) || !c?.better) return null
  const ok = blank(m?.ok) ? null : Number(m.ok), bad = blank(m?.bad) ? null : Number(m.bad)
  if (ok === null && bad === null) return null
  const n = Number(v)
  if (c.better === 'higher') { if (ok !== null && n >= ok) return 'ok'; if (bad !== null && n < bad) return 'bad'; return 'watch' }
  if (ok !== null && n <= ok) return 'ok'; if (bad !== null && n > bad) return 'bad'; return 'watch'
}
export function overallOf(list, rule) {
  const ss = list.filter(Boolean)
  if (!ss.length) return null
  if (rule === 'most') {
    const cnt = { ok: 0, watch: 0, bad: 0 }; ss.forEach(s => { cnt[s]++ })
    return ['ok', 'watch', 'bad'].reduce((best, s) => (cnt[s] > cnt[best] ? s : best), 'ok')
  }
  return ss.includes('bad') ? 'bad' : ss.includes('watch') ? 'watch' : 'ok'
}
export const isNa = (c, d) => !!c?.needs && (!d || blank(d.v))

export const STATUS = {
  ok: { label: 'On track', bg: '#DDF3E6', ink: '#14623F' },
  watch: { label: 'Watch', bg: '#FFF0CC', ink: '#7A4B00' },
  bad: { label: 'Needs attention', bg: '#FBE1DC', ink: '#8A2A1B' },
}

export function useClientDash(days) {
  const { ws, wsName, isOpsis } = useScorecardWorkspace()
  const [info, setInfo] = useState(null)
  const [err, setErr] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    setErr(null)
    supabase.rpc('client_dash_get', { p_ws: ws, p_days: days || null }).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else setInfo(data)
    })
    return () => { live = false }
  }, [ws, days, tick])
  return { ws, wsName, isOpsis, info, err, reload: () => setTick(t => t + 1) }
}
