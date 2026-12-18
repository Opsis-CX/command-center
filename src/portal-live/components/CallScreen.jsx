// ============================================================
//  CallScreen — the guided call screen agents work from (inbound AND outbound).
//  Driven by a script's config (call_scripts.config, edited on /scripts):
//
//    eyebrow, title, subtitle, kpi, knowledge_url, callback_number,
//    booking_url, booking_label,
//    alerts      [{label, text, tone: info|warn|danger}]
//    principles  [{title, text}]
//    steps       [{title, blocks: [{type: say|ask|note|check, text | items[]}]}]
//    voicemail   {text, max_seconds, dont}
//    objections  [{q, a}]
//    facts       [{label, value, tone?}]
//    zips        ['66002', …]   → zip code lookup
//    fields      [{key, label, type: text|select, options[], required}]  → qualifiers
//    dispositions (inbound) — outbound uses the campaign's dispositions
//
//  Merge tags in any text: {{first_name}} {{last_name}} {{customer_name}} {{agent_name}}
//  {{agent_first}} {{brand}} {{callback_number}} {{reason}} {{lead_source}}
//  {{menu_option}} {{company}} … and {{any_key}} from the contact's data or qualifiers.
// ============================================================
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import BestTimes, { slotText } from './BestTimes'
import { supabase } from '../lib/supabase'

export const MERGE_TAGS = ['first_name', 'last_name', 'customer_name', 'agent_name', 'agent_first', 'brand', 'callback_number', 'reason', 'lead_source', 'menu_option', 'company', 'address', 'email', 'phone', 'slot_1', 'slot_2', 'appointment']

// {{agent.Name}} → agent_name, {{agent.FirstName}} → agent_first, {{customer.Name}} → customer_name,
// {{customer.FirstName}} → first_name, {{caller.phone}} → phone … (Becky 12/16)
export function tagAlias(k) {
  const s = String(k || '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
  const m = s.match(/^(agent|customer|caller|contact)[._](.+)$/)
  if (!m) return s
  const r = m[2]
  if (m[1] === 'agent') return r === 'name' || r === 'full_name' ? 'agent_name' : r === 'first' || r === 'first_name' ? 'agent_first' : 'agent_' + r
  return r === 'name' || r === 'full_name' ? 'customer_name' : r === 'first' ? 'first_name' : r === 'last' ? 'last_name' : r
}
// Splits text into plain + merged parts so merged values can be highlighted.
export function mergeParts(text, ctx) {
  const out = []
  const re = /\{\{\s*([\w.]+)\s*\}\}|@Customer\.([\w]+)@|@Agent\.([\w]+)@/g
  let last = 0, m
  const s = String(text || '')
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) })
    const raw = m[1] || (m[2] ? m[2] : m[3] === 'full_name' ? 'agent_name' : m[3] ? `agent_${m[3]}` : '')
    // Becky 12/16: {{agent.Name}}, {{customer.FirstName}}… also work (any case, dots or underscores).
    const key = tagAlias(raw)
    const val = ctx?.[raw] ?? ctx?.[key] ?? ctx?.[key.replace(/^data\./, '')]
    out.push(val != null && val !== '' ? { t: String(val), merged: true } : { t: `[${key.replace(/_/g, ' ')}]`, missing: true })
    last = re.lastIndex
  }
  if (last < s.length) out.push({ t: s.slice(last) })
  return out
}
const mmssAcw = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
export function mergeText(text, ctx) { return mergeParts(text, ctx).map(p => p.t).join('') }

function Merged({ text, ctx }) {
  return mergeParts(text, ctx).map((p, i) => p.merged
    ? <strong key={i} style={{ color: 'var(--cs-accent, #0e7490)' }}>{p.t}</strong>
    : p.missing ? <span key={i} style={{ background: 'rgba(234,179,8,0.2)', borderRadius: 4, padding: '0 3px' }}>{p.t}</span>
      : <span key={i}>{p.t}</span>)
}

// 11/28 (Becky): after-call reminder chime (Web Audio, no file to load)
function chime() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return
    const ac = new AC()
    ;[[880, 0], [660, 0.22], [880, 0.44]].forEach(([f, t]) => {
      const o = ac.createOscillator(), g = ac.createGain()
      o.type = 'sine'; o.frequency.value = f
      g.gain.setValueAtTime(0.0001, ac.currentTime + t); g.gain.exponentialRampToValueAtTime(0.35, ac.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.2)
      o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.22)
    })
    setTimeout(() => ac.close(), 1200)
  } catch { /* sound blocked */ }
}
function copy(t) { try { navigator.clipboard?.writeText(t) } catch { /* ignore */ } }
export function prettyPhone(p) {
  const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : (p || '')
}
const DISPO_GROUPS = [
  { key: 'sales', label: 'Wanted service or a new door', color: 'light-dark(#15803d, #20c55e)' },
  { key: 'service', label: 'Existing customer', color: 'light-dark(#0e7490, #1da4c9)' },
  { key: 'none', label: 'Not a customer / no answer', color: 'light-dark(#64748b, #9fb4bb)' },
]
const TONES = {
  info: { bg: 'rgba(8,145,178,0.08)', border: 'rgba(8,145,178,0.35)', chip: '#0e7490', text: '#0e7490' },
  warn: { bg: 'rgba(234,179,8,0.10)', border: 'rgba(202,138,4,0.4)', chip: '#a16207', text: '#a16207' },
  danger: { bg: 'rgba(220,38,38,0.07)', border: 'rgba(220,38,38,0.4)', chip: '#b91c1c', text: '#b91c1c' },
}

// ---------------------------------------------------------------
//  props:
//   script        config object (may be null → a plain fallback is shown)
//   ctx           merge values
//   context       [{label, value}] — the "lead context" row (read-only)
//   contact       {phone, email, address} | null    contactNote: shown when null
//   callBar       node — call status + buttons (top of the right column)
//   extra         node — extra right-column cards (AI summary, history…)
//   dispositions  [{code, label, outcome, is_contact, color}]
//   canSave       bool — call ended, disposition can be saved
//   onSave({code, notes, fields, callbackAt}) → Promise   saving / error
//   saveLabel     text for the save button
//   showVoicemail bool
//   preview       bool — builder preview (no saving)
// ---------------------------------------------------------------
// 12/17 (Becky): new portals (body.portal-modern) — the disposition is a drop-down card at the bottom right
const MODERN = () => typeof document !== 'undefined' && document.body.classList.contains('portal-modern')

export default function CallScreen({
  script, ctx = {}, context = [], contact, contactNote = 'Shows once you are on the call.',
  callBar, extra, dispositions = [], canSave = false, onSave, saving = false, error = '', saveLabel = 'Save disposition',
  showVoicemail = true, preview = false, saveHint = '',
  pauseAfter = null, onPauseAfter = null,   // 12/15 (Becky): "Not ready after this call", picked before the disposition
}) {
  const sc = script || {}
  const steps = sc.steps?.length ? sc.steps : [{ title: 'Call', blocks: [{ type: 'note', text: 'No script yet — add one on the Scripts page.' }] }]
  const [step, setStep] = useState(0)
  const [fields, setFields] = useState({})
  const [code, setCode] = useState('')
  // 12/17 (Becky): new portals put the disposition card in the right column, under the caller info, all call long
  const [slot, setSlot] = useState(null)
  useEffect(() => { if (!MODERN()) return; const find = () => setSlot(document.getElementById('csr-dispo-slot')); find(); const t = setInterval(find, 1000); return () => clearInterval(t) }, [])
  const [notes, setNotes] = useState('')
  // 12/17 (Becky, Turri): new portals — Turri's wrap-up pre-picks the disposition and fills empty notes; the agent still saves
  useEffect(() => {
    if (!MODERN()) return
    const on = e => {
      const lbl = String(e.detail?.label || '').toLowerCase()
      const m = (dispositions || []).find(x => String(x.label || x.code).toLowerCase() === lbl)
      if (m) setCode(c => c || m.code)
      if (e.detail?.notes) setNotes(n => n || e.detail.notes)
    }
    window.addEventListener('turri-dispo', on)
    return () => window.removeEventListener('turri-dispo', on)
  }, [dispositions])
  const [callbackAt, setCallbackAt] = useState('')
  const [zip, setZip] = useState('')
  const [openObj, setOpenObj] = useState(-1)
  const [checks, setChecks] = useState({})
  // 11/28 one script (Becky): live assist works INSIDE the script — answers pop into the step you're on,
  // checklist items tick themselves, and the voicemail script stays folded during a live call
  const [liveObj, setLiveObj] = useState(null)      // { q, a, at } the caller's question, answered in the current step
  const [covered, setCovered] = useState(null)      // { checklist, fields, doors } from the live call panel
  const [docked, setDocked] = useState(false)       // a live call is on (call panel docked)
  const [vmOpen, setVmOpen] = useState(false)
  // 11/28 (Becky): after-call work — 30 seconds after the call ends with no disposition saved, chime + pop-up, every 30s until saved
  const wasSave = useRef(canSave)
  const dispoRef = useRef(null)
  const [acwSince, setAcwSince] = useState(null)
  const [nag, setNag] = useState(false)
  const lastNag = useRef(0)
  const [, acwTick] = useState(0)
  useEffect(() => {
    if (canSave && wasSave.current === false && !preview) { setAcwSince(Date.now()); lastNag.current = 0 }
    if (!canSave) { setAcwSince(null); setNag(false) }
    wasSave.current = canSave
  }, [canSave, preview])
  useEffect(() => {
    if (!acwSince) return
    const t = setInterval(() => {
      acwTick(x => x + 1)
      const secs = Math.floor((Date.now() - acwSince) / 1000)
      const bucket = Math.floor(secs / 30)
      if (bucket >= 1 && bucket !== lastNag.current) { lastNag.current = bucket; setNag(true); chime() }
    }, 1000)
    return () => clearInterval(t)
  }, [acwSince])
  useEffect(() => {
    if (!nag) return
    const old = document.title; let on = false
    const t = setInterval(() => { on = !on; document.title = on ? '⚠ Disposition your call' : old }, 1000)
    return () => { clearInterval(t); document.title = old }
  }, [nag])
  // 11/28: the script fills itself — the CSR's own name, what the caller confirmed, and the openings from Dispatch Hub
  const [me, setMe] = useState(null)
  const [slots, setSlots] = useState([])
  const [booked, setBooked] = useState(null)
  useEffect(() => {
    if (preview || ctx.agent_first) return
    supabase.auth.getUser().then(async ({ data }) => {
      const uid = data?.user?.id; if (!uid) return
      const { data: p } = await supabase.from('profiles').select('full_name').eq('id', uid).maybeSingle()
      const n = String(p?.full_name || '').replace(/\s*\(.*\)\s*$/, '').trim()
      if (n) setMe({ agent_name: n, agent_first: n.split(' ')[0] })
    })
  }, [preview, ctx.agent_first])
  const cd = covered?.fields || {}
  const cdv = k => (cd[k]?.value || '')
  const mctx = useMemo(() => {
    const nm = cdv('name')
    return {
      ...(me || {}), ...ctx, ...fields,
      ...(nm && !ctx.first_name ? { first_name: nm.split(' ')[0], customer_name: nm } : {}),
      ...(cdv('address') ? { address: cdv('address') } : {}), ...(cdv('email') ? { email: cdv('email') } : {}), ...(cdv('phone') ? { phone: cdv('phone') } : {}),
      ...(slots[0] ? { slot_1: slotText(slots[0]) } : {}), ...(slots[1] ? { slot_2: slotText(slots[1]) } : {}),
      ...(booked ? { appointment: slotText(booked) } : slots[0] ? {} : {}),
    }
  }, [ctx, fields, me, covered, slots, booked]) // eslint-disable-line react-hooks/exhaustive-deps

  const zips = useMemo(() => new Set((sc.zips || []).map(z => String(z).trim()).filter(Boolean)), [sc.zips])
  const dispo = dispositions.find(d => d.code === code)
  // 11/25 (Becky): no customer-info fields on the call screen — the team books and enters customers in Acumatica
  const missingRequired = []
  const cb = sc.callback_number || ctx.callback_number

  async function save() {
    if (!onSave) return
    const ok = await onSave({ code, notes, fields, callbackAt: dispo?.outcome === 'callback' && callbackAt ? new Date(callbackAt).toISOString() : null })
    if (ok !== false) try { window.dispatchEvent(new CustomEvent('cx-dispo-saved', { detail: { code, label: dispo?.label || code, notes } })) } catch { /* */ }
  }

  const cur = steps[Math.min(step, steps.length - 1)]
  useEffect(() => {
    const on = e => { const q = String(e.detail?.q || '').toLowerCase(); const k = (sc.objections || []).findIndex(o => String(o.q || '').toLowerCase() === q); if (k >= 0) setOpenObj(k); if (e.detail?.a) setLiveObj({ q: e.detail.q, a: e.detail.a, at: Date.now() }) }
    window.addEventListener('cx-rebuttal', on)
    return () => window.removeEventListener('cx-rebuttal', on)
  }, [sc.objections])
  useEffect(() => { if (!liveObj) return; const t = setTimeout(() => setLiveObj(o => (o && o.at === liveObj.at ? null : o)), 90000); return () => clearTimeout(t) }, [liveObj])
  useEffect(() => {
    const on = e => setCovered(e.detail || null)
    window.addEventListener('cx-covered', on)
    const sync = () => setDocked(document.body.classList.contains('cx-docked'))
    sync()
    const mo = new MutationObserver(sync); mo.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => { window.removeEventListener('cx-covered', on); mo.disconnect() }
  }, [])
  // a checklist item ticks itself when the call covered it: caller details confirmed, or live assist marked the matching step done
  const autoTick = text => {
    if (!covered) return false
    const t = String(text || '').toLowerCase()
    const f = covered.fields || {}
    const ok = k => ['confirmed', 'edited'].includes(f[k]?.status)
    const need = [['address', /address/], ['phone', /phone|number/], ['email', /email/], ['name', /\bname\b/]].filter(([, re]) => re.test(t))
    if (need.length && need.every(([k]) => ok(k))) return true
    const words = s => new Set(String(s || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !['with', 'that', 'this', 'your', 'their', 'then', 'them'].includes(w)))
    const tw = words(t)
    return (covered.checklist || []).some(c => { if (!c.done) return false; let hit = 0; words(c.label).forEach(w => { if (tw.has(w)) hit++ }); return hit >= 2 })
  }
  // 11/25: live assist knows which step the call is on — move forward with it (never backward; the CSR can still click)
  useEffect(() => {
    // 11/28: one step at a time — the script never skips steps on its own (11/30: the panel now sends this with every
    // suggestion, not only when the step number changes, so the script keeps catching up one step per suggestion)
    const on = e => { const n = Number(e.detail?.step_no) - 1; if (Number.isFinite(n) && n >= 0 && n < steps.length) setStep(s => (n > s ? s + 1 : s)) }
    window.addEventListener('cx-step', on)
    return () => window.removeEventListener('cx-step', on)
  }, [steps.length])
  // 11/25 cleanup: a rule shows on the step it's about (alert.step = step number or title, else matched by words),
  // so the CSR sees the zip rule while finding the need and the 2-days-out rule while offering times.
  const alertStep = a => {
    if (a.step != null && a.step !== '') {
      const n = Number(a.step); if (Number.isFinite(n)) return n - 1
      const k = steps.findIndex(s => (s.title || '').toLowerCase().includes(String(a.step).toLowerCase())); if (k >= 0) return k
    }
    const t = `${a.label || ''} ${a.text || ''}`.toLowerCase()
    const find = re => steps.findIndex(s => re.test(`${s.title || ''} ${(s.blocks || []).map(b => b.text || (b.items || []).join(' ')).join(' ')}`.toLowerCase()))
    if (/\bzip|service area/.test(t)) return find(/zip|address|service area|need|issue|problem/)
    if (/days? out|business days?|first open|schedul|book/.test(t)) return find(/offer|schedul|appointment|book|time|date/)
    return -1
  }
  const stepAlerts = (sc.alerts || []).map(a => ({ a, at: alertStep(a) }))
  const Rule = ({ a }) => { const t = TONES[a.tone] || TONES.info; return (
    <div style={{ ...S.alert, background: t.bg, borderColor: t.border }}>
      {a.label && <span style={{ ...S.alertChip, background: t.chip }}>{a.label}</span>}
      <span style={{ color: t.text, fontWeight: 700 }}><Merged text={a.text} ctx={mctx} /></span>
    </div>) }
  const zipBox = zips.size > 0 && (
    <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <input value={zip} onChange={e => setZip(e.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="Zip code" inputMode="numeric"
        style={{ ...S.input, width: 130, marginTop: 0, fontSize: 17, textAlign: 'center', letterSpacing: 2 }} />
      {zip.length === 5 && (zips.has(zip)
        ? <span style={{ fontWeight: 700, color: '#15803d' }}>✓ In the service area</span>
        : <span style={{ fontWeight: 700, color: '#b91c1c' }}>✗ NOT in the service area</span>)}
    </div>)
  const zipStep = zips.size > 0 ? Math.max(0, stepAlerts.find(x => /zip|service area/i.test(`${x.a.label || ''} ${x.a.text || ''}`))?.at ?? 0) : -1
  // 11/27 (Becky): best times from Field Service on the booking step (after the info is collected)
  const bookStep = (() => { const k = steps.findIndex(s => /offer|schedul|appointment|book/.test(`${s.title || ''}`.toLowerCase())); return k >= 0 ? k : Math.max(zipStep, steps.length - 2) })()
  // the zip comes from the confirmed address when the caller gave one
  useEffect(() => { const z = (cdv('address').match(/\b(\d{5})(?:-\d{4})?\b(?!.*\b\d{5}\b)/) || [])[1]; if (z && !zip) setZip(z) }, [covered]) // eslint-disable-line react-hooks/exhaustive-deps
  const bestTimes = !preview && ctx.brand ? <BestTimes brand={ctx.brand} zip={zip} setZip={setZip} name={cdv('name') || ctx.customer_name || [ctx.first_name, ctx.last_name].filter(Boolean).join(' ')} phone={cdv('phone') || ctx.phone || ctx.callback_number || ''} address={cdv('address')} problem={cdv('issue')} onSlots={setSlots} onBooked={setBooked} /> : null
  const firstLine = st => { const b = (st.blocks || []).find(x => x.type === 'say') || (st.blocks || [])[0]; return b ? (b.text || (b.items || [])[0] || '') : '' }

  return (
    <div className="cs-root" style={{ '--cs-accent': '#0e7490' }}>
      {/* ---------- header: one thin line (11/25 declutter) ---------- */}
      <div style={S.topline}>
        <span style={{ fontWeight: 800 }}>{sc.title || 'Call'}</span>
        {sc.eyebrow && <span style={{ opacity: 0.6 }}>{sc.eyebrow}</span>}
        <span style={{ flex: 1 }} />
        <a href={sc.knowledge_url || '/knowledge'} target="_blank" rel="noreferrer" style={{ color: 'light-dark(#0e7490, #1da4c9)', fontWeight: 700, fontSize: 13 }}>Knowledge Base ↗</a>
      </div>

      {/* when the live call panel is docked on the right (CX calls), this screen is one column: call bar, script, disposition */}
      <style>{'@media (max-width: 900px){.cs-grid{grid-template-columns:minmax(0,1fr) !important}} body.cx-docked .cs-root{padding-right:404px} body.cx-docked .cs-grid{grid-template-columns:minmax(0,1fr) !important} body.cx-docked .cs-side{display:none !important} body.cx-docked .csr-wrap{max-width:none !important;margin:0 !important;padding-left:24px !important} body.cx-docked .csr-wrap .cs-callbar{display:none !important} body.cx-docked .sp-fab{display:none !important}'}</style>
      <div className="cs-grid" style={S.grid}>
        {/* ================= main column ================= */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, minWidth: 0, overflowWrap: 'anywhere' }}>
          {callBar && <div className="cs-callbar" style={S.card}>{callBar}</div>}
          {/* rules that aren't tied to a step, the booking link, and details to fill in */}
          {stepAlerts.some(x => x.at < 0) && <div style={S.card}>
            {stepAlerts.filter(x => x.at < 0).map((x, i) => <Rule key={i} a={x.a} />)}
          </div>}

          {/* the whole script: the step you're on is open and large, the rest are one quiet line (11/25 cleanup) */}
          <div style={{ ...S.card, padding: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px 8px' }}>
              <div style={{ ...S.cardTitle, marginBottom: 0 }}>Script</div>
              <div style={{ flex: 1 }} />
              <span style={{ fontSize: 12.5, opacity: 0.7 }}>Step {step + 1} of {steps.length}</span>
            </div>
            {steps.map((st, si) => si === step ? (
              <div key={si} style={S.stepCur}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ ...S.stepNum, ...S.stepNumOn }}>{si + 1}</span>
                  <span style={{ fontWeight: 800, fontSize: 17 }}>{st.title}</span>
                </div>
                <div style={{ marginLeft: 34 }}>
                  {liveObj && (
                    <div role="status" style={{ marginTop: 10, padding: '10px 12px', borderRadius: 10, background: 'light-dark(#fff6ec, #33240f)', border: '1px solid light-dark(#f3d7b6, #6b4a1f)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                      <span style={{ flex: 1 }}><b style={{ color: 'light-dark(#7a3f0b, #f0b46b)' }}>They asked: {liveObj.q}</b><span style={{ display: 'block', fontSize: 16, marginTop: 3 }}>“<Merged text={liveObj.a} ctx={mctx} />”</span></span>
                      <button onClick={() => setLiveObj(null)} aria-label="Close" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', fontSize: 16 }}>×</button>
                    </div>
                  )}
                  {/* 11/30 (Becky): pushback buttons — one tap shows the brand's answer right here, no waiting for trigger words */}
                  {docked && (sc.objections || []).length > 0 && (
                    <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }} aria-label="Caller pushback">
                      <span style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', opacity: 0.7, marginRight: 2 }}>They say</span>
                      {sc.objections.slice(0, 8).map((o, oi) => (
                        <button key={oi} onClick={() => setLiveObj({ q: o.q, a: o.a, at: Date.now() })} title={o.a}
                          style={{ border: '1px solid light-dark(#f3d7b6, #6b4a1f)', background: liveObj && liveObj.q === o.q ? 'light-dark(#fde7c8, #4a3315)' : 'light-dark(#fff6ec, #2a1f10)', color: 'inherit', borderRadius: 999, padding: '6px 11px', fontSize: 12.5, cursor: 'pointer', minHeight: 32 }}>
                          {String(o.q).replace(/^["“]|["”]$/g, '')}
                        </button>
                      ))}
                    </div>
                  )}
                  {(st.blocks || []).map((b, i) => (
                    <div key={i} style={{ marginTop: 10 }}>
                      {b.type === 'say' && <blockquote style={S.say}>"<Merged text={b.text} ctx={mctx} />"</blockquote>}
                      {b.type === 'note' && <div style={S.note}><Merged text={b.text} ctx={mctx} /></div>}
                      {b.type === 'ask' && (
                        <ul style={S.ask}>{(b.items || []).map((q, j) => <li key={j} style={{ margin: '4px 0' }}><Merged text={q} ctx={mctx} /></li>)}</ul>
                      )}
                      {b.type === 'check' && (
                        <div>{(b.items || []).map((q, j) => {
                          const k = `${si}.${i}.${j}`
                          const on = checks[k] ?? autoTick(mergeText(q, mctx))
                          return (
                            <label key={j} style={S.check}>
                              <input type="checkbox" checked={!!on} onChange={e => setChecks(c => ({ ...c, [k]: e.target.checked }))} />
                              <span style={{ textDecoration: on ? 'line-through' : 'none', opacity: on ? 0.6 : 1 }}><Merged text={q} ctx={mctx} /></span>
                            </label>
                          )
                        })}</div>
                      )}
                    </div>
                  ))}
                  {stepAlerts.filter(x => x.at === si).map((x, i) => <Rule key={i} a={x.a} />)}
                  {si === zipStep && zipBox}
                  {si === bookStep && bestTimes}
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
                    <button onClick={() => setStep(s => Math.max(0, s - 1))} disabled={step === 0} style={{ ...S.btn, opacity: step === 0 ? 0.4 : 1 }}>← Back</button>
                    {step < steps.length - 1 && <button onClick={() => setStep(s => s + 1)} style={{ ...S.btn, background: '#0e7490', color: '#fff', borderColor: '#0e7490' }}>Next: {steps[step + 1].title} →</button>}
                  </div>
                </div>
              </div>
            ) : (
              <button key={si} onClick={() => setStep(si)} style={S.stepRow}>
                <span style={{ ...S.stepNum, ...(si < step ? S.stepNumDone : {}) }}>{si < step ? '✓' : si + 1}</span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 700, fontSize: 14, opacity: si < step ? 0.6 : 1 }}>{st.title}</span>
                  {firstLine(st) && <span style={{ display: 'block', fontSize: 13, opacity: 0.6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><Merged text={firstLine(st)} ctx={mctx} /></span>}
                </span>
              </button>
            ))}
          </div>

          {/* disposition */}
          {nag && acwSince && canSave && (
            <div role="alertdialog" aria-modal="true" aria-labelledby="acw-title" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
              <div style={{ width: 420, maxWidth: '100%', background: 'var(--card, #fff)', color: 'inherit', borderRadius: 16, padding: 22, boxShadow: '0 20px 60px rgba(0,0,0,0.3)', display: 'grid', gap: 10 }}>
                <div id="acw-title" style={{ fontWeight: 800, fontSize: 18 }}>Your last call isn’t dispositioned yet</div>
                <div style={{ fontSize: 14, opacity: 0.85 }}>It ended {mmssAcw(Math.floor((Date.now() - acwSince) / 1000))} ago. Pick what happened and save it so you can take the next call.</div>
                <button autoFocus onClick={() => { setNag(false); dispoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }} style={{ ...S.saveBtn, marginTop: 4 }}>Disposition now</button>
              </div>
            </div>
          )}
          {(() => {
            if (preview || !dispositions.length || !(canSave || MODERN())) return null
            const card = (
            <div ref={el => { dispoRef.current = el; if (el && !el.dataset.seen) { el.dataset.seen = '1'; setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) } }} style={{ ...S.card, order: MODERN() ? 99 : -1, scrollMarginTop: 80, borderColor: canSave ? 'rgba(14,116,144,0.5)' : undefined, ...(MODERN() ? { alignSelf: 'flex-end', width: '100%', maxWidth: 460, marginLeft: 'auto' } : {}) }}>
              <div style={S.cardTitle}>Disposition {!canSave && <span style={S.cardHint}>{saveHint || 'pick now, save after the call'}</span>}</div>
              {/* Grouped (2026-11-10): GarageCo dispositions carry a group — sales / service / none —
                  so one tap records both what the caller wanted and how it ended (intent → booking rates). */}
              {MODERN() ? (
                <select aria-label="Disposition" value={code || ''} onChange={e => setCode(e.target.value)} style={{ ...S.input, fontSize: 15, minHeight: 44, fontWeight: 700 }}>
                  <option value="">Pick what happened…</option>
                  {dispositions.map(d => <option key={d.code} value={d.code}>{d.label}</option>)}
                </select>
              ) : (dispositions.some(d => d.group) ? DISPO_GROUPS.filter(g => dispositions.some(d => (d.group || 'none') === g.key)) : [{ key: null }]).map(g => (
                <div key={g.key || 'all'} style={{ marginBottom: g.key ? 8 : 0 }}>
                  {g.key && <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: g.color, margin: '2px 0 5px' }}>{(dispositions.find(d => (d.group || 'none') === g.key && d.group_label) || {}).group_label || g.label}</div>}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {dispositions.filter(d => !g.key || (d.group || 'none') === g.key).map(d => (
                      <button key={d.code} onClick={() => setCode(d.code)}
                        style={{ ...S.chip, ...(code === d.code ? { background: d.color || g.color || '#0e7490', borderColor: d.color || g.color || '#0e7490', color: '#fff' } : {}) }}>
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {MODERN() && dispo?.definition && <div style={{ fontSize: 12.5, opacity: 0.75, marginTop: 6 }}>{dispo.definition}</div>}
              {dispo?.outcome === 'callback' && (
                <label style={{ ...S.fieldLbl, marginTop: 10 }}>Callback date & time (your time)
                  <input type="datetime-local" value={callbackAt} onChange={e => setCallbackAt(e.target.value)} style={S.input} />
                </label>
              )}
              <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} placeholder="Notes"
                style={{ ...S.input, marginTop: 10, resize: 'vertical' }} />
              {missingRequired.length > 0 && code && dispo?.is_contact && (
                <div style={{ fontSize: 12.5, color: 'light-dark(#b45309, #e07524)', marginTop: 6 }}>Still needed: {missingRequired.map(f => f.label).join(', ')}</div>
              )}
              {error && <div style={S.error}>{error}</div>}
              {onPauseAfter && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, padding: '8px 10px', borderRadius: 8, cursor: 'pointer', fontSize: 13.5, fontWeight: 700,
                  border: '1px solid ' + (pauseAfter ? '#b45309' : 'light-dark(#e2e8f0, #2a3439)'), background: pauseAfter ? 'light-dark(#fef3c7, #393213)' : 'transparent', color: pauseAfter ? 'light-dark(#b45309, #e07524)' : 'inherit' }}>
                  <input type="checkbox" checked={!!pauseAfter} onChange={e => onPauseAfter(e.target.checked)} />
                  Go Not ready after this call
                </label>
              )}
              <button onClick={save} disabled={!canSave || !code || saving || (dispo?.is_contact && missingRequired.length > 0)}
                style={{ ...S.saveBtn, opacity: (!canSave || !code || saving || (dispo?.is_contact && missingRequired.length > 0)) ? 0.5 : 1 }}>
                {saving ? 'Saving…' : saveLabel}
              </button>
            </div>
            )
            return MODERN() && slot ? createPortal(card, slot) : card
          })()}

          {/* tip cards (principles) are for training — Scripts preview only, not the live call */}
          {preview && (sc.principles || []).length > 0 && (
            <div style={S.principles}>
              {sc.principles.map((p, i) => (
                <div key={i} style={S.principle}>
                  <div style={S.principleTitle}>{p.title}</div>
                  <div style={{ fontSize: 13, opacity: 0.85 }}>{p.text}</div>
                </div>
              ))}
            </div>
          )}

          {/* voicemail */}
          {showVoicemail && sc.voicemail?.text && docked && !vmOpen && (
            <button onClick={() => setVmOpen(true)} style={{ ...S.btn, justifySelf: 'start' }}>No answer? Show the voicemail script</button>
          )}
          {showVoicemail && sc.voicemail?.text && (!docked || vmOpen) && (
            <div style={{ ...S.card, borderColor: 'rgba(202,138,4,0.45)', background: 'rgba(234,179,8,0.05)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={S.cardTitle}><span style={S.vmBadge}>VM</span> No answer — leave this voicemail</div>
                {sc.voicemail.max_seconds && <span style={S.vmChip}>Under {sc.voicemail.max_seconds} seconds</span>}
              </div>
              <blockquote style={{ ...S.say, borderColor: '#a16207', fontSize: 17 }}>"<Merged text={sc.voicemail.text} ctx={{ ...mctx, callback_number: prettyPhone(cb) || ctx.callback_number }} />"</blockquote>
              {cb && (
                <div style={S.cbRow}>
                  <span style={S.ctxLabel}>Callback number — say it twice, slowly</span>
                  <strong style={{ fontSize: 18, letterSpacing: 0.5 }}>{prettyPhone(cb)}</strong>
                  <button onClick={() => copy(prettyPhone(cb))} style={{ ...S.btn, background: '#a16207', color: '#fff', borderColor: '#a16207' }}>Copy #</button>
                </div>
              )}
              {sc.voicemail.dont && <div style={{ ...S.note, marginTop: 10 }}><strong>Do not:</strong> {sc.voicemail.dont.replace(/^Do not:?\s*/i, '')}</div>}
            </div>
          )}

          {/* objections */}
          {(sc.objections || []).length > 0 && (
            <div style={S.card}>
              <div style={S.cardTitle}>If they say…</div>
              {sc.objections.map((o, i) => (
                <div key={i} style={{ borderTop: i ? '1px solid rgba(100,116,139,0.15)' : 'none' }}>
                  <button onClick={() => setOpenObj(openObj === i ? -1 : i)} style={S.objQ}>
                    <span>"{o.q}"</span><span style={{ opacity: 0.5 }}>{openObj === i ? '−' : '+'}</span>
                  </button>
                  {openObj === i && <div style={{ ...S.say, margin: '0 0 10px' }}><Merged text={o.a} ctx={mctx} /></div>}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ================= right column ================= */}
        <div className="cs-side" style={{ display: 'grid', gap: 12, alignContent: 'start', minWidth: 0 }}>

          {/* zip lookup */}
          {false && zips.size > 0 && (
            <div style={S.card}>
              <div style={{ ...S.cardTitle, display: 'flex', justifyContent: 'space-between' }}>Zip code lookup <span style={S.cardHint}>{zips.size} zips on file</span></div>
              <input value={zip} onChange={e => setZip(e.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="Type a zip code" inputMode="numeric"
                style={{ ...S.input, fontSize: 20, textAlign: 'center', letterSpacing: 2 }} />
              {zip.length === 5 && (zips.has(zip)
                ? <div style={{ ...S.zipRes, background: 'rgba(22,163,74,0.1)', color: '#15803d' }}>✓ {zip} is in the service area</div>
                : <div style={{ ...S.zipRes, background: 'rgba(220,38,38,0.08)', color: '#b91c1c' }}>✗ {zip} is NOT in the service area</div>)}
            </div>
          )}

          {/* facts */}
          {(sc.facts || []).length > 0 && (
            <div style={S.card}>
              <div style={S.cardTitle}>{ctx.brand ? `${ctx.brand} facts` : 'Facts'}</div>
              {sc.facts.map((f, i) => {
                const t = f.tone ? (TONES[f.tone] || TONES.info) : null
                return (
                  <div key={i} style={{ ...S.fact, ...(t ? { background: t.bg, borderColor: t.border } : {}) }}>
                    <div style={{ ...S.ctxLabel, ...(t ? { color: t.text } : {}) }}>{f.label}</div>
                    <div style={{ fontSize: 13.5, fontWeight: t ? 700 : 500, color: t ? t.text : 'inherit' }}><Merged text={f.value} ctx={mctx} /></div>
                  </div>
                )
              })}
            </div>
          )}

          {extra}
        </div>
      </div>
    </div>
  )
}

const S = {
  topline: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '6px 2px 10px', fontSize: 14 },
  hero: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '18px 22px', borderRadius: 16, color: '#fff', background: 'linear-gradient(120deg, #0b3954 0%, #0e7490 60%, #0891b2 100%)', marginBottom: 12 },
  eyebrow: { fontSize: 11.5, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: '#67e8f9' },
  title: { fontSize: 24, fontWeight: 800, lineHeight: 1.2, marginTop: 2 },
  subtitle: { fontSize: 13.5, opacity: 0.9, marginTop: 4, maxWidth: 720 },
  kpi: { padding: '7px 12px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(255,255,255,0.1)', fontSize: 12.5, fontWeight: 700 },
  kb: { padding: '8px 14px', borderRadius: 999, background: '#22d3ee', color: '#083344', fontWeight: 800, fontSize: 13, textDecoration: 'none' },
  grid: { display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', gap: 16, alignItems: 'start' },
  card: { padding: 18, borderRadius: 14, border: '1px solid light-dark(#dfe6e9, #2a3439)', background: 'var(--card, #fff)', boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.05)' },
  cardTitle: { fontSize: 11, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'light-dark(#245866, #9fb4bb)', marginBottom: 10 },
  cardHint: { textTransform: 'none', letterSpacing: 0, fontWeight: 500, color: 'inherit', opacity: 0.6, fontSize: 12 },
  ctxGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, marginBottom: 10 },
  ctxLabel: { fontSize: 10.5, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', opacity: 0.6 },
  ctxValue: { marginTop: 3, padding: '7px 10px', borderRadius: 8, border: '1px solid rgba(100,116,139,0.25)', fontSize: 14, minHeight: 20, wordBreak: 'break-word' },
  alert: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 10, border: '1px solid', marginTop: 8, fontSize: 14.5 },
  alertChip: { color: '#fff', fontSize: 10.5, fontWeight: 800, letterSpacing: 0.5, padding: '3px 8px', borderRadius: 6, whiteSpace: 'nowrap' },
  bookBtn: { display: 'inline-block', padding: '10px 16px', borderRadius: 10, background: 'linear-gradient(120deg, #0e7490, #22d3ee)', color: '#fff', fontWeight: 800, fontSize: 13.5, textDecoration: 'none' },
  fieldGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 },
  fieldLbl: { display: 'block', fontSize: 12, fontWeight: 700 },
  input: { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(100,116,139,0.35)', background: 'transparent', color: 'inherit', fontSize: 14, fontFamily: 'inherit' },
  stepCur: { padding: '16px 16px 16px 12px', borderRadius: 12, border: '2px solid light-dark(#9EDCEB, #1d5a6b)', background: 'light-dark(#F5FCFE, #12262c)', margin: '2px 0' },
  stepRow: { display: 'flex', alignItems: 'flex-start', gap: 10, width: '100%', padding: '9px 10px', border: 'none', background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer', borderRadius: 10, fontFamily: 'inherit' },
  stepBtn: { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', borderRadius: 999, background: 'transparent', color: 'inherit', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', opacity: 0.7 },
  stepOn: { opacity: 1, background: 'light-dark(#e5f1f8, #12262c)' },
  stepNum: { flex: 'none', width: 24, height: 24, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12.5, background: 'rgba(100,116,139,0.15)' },
  stepNumOn: { background: '#0077B6', color: '#fff' },
  stepNumDone: { background: '#1F9D63', color: '#fff' },
  principles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 },
  principle: { padding: 12, borderRadius: 12, border: '1px solid light-dark(#dfe6e9, #2a3439)', background: 'light-dark(#f4f7f8, #12262c)' },
  principleTitle: { fontSize: 11, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'light-dark(#245866, #9fb4bb)', marginBottom: 4 },
  say: { margin: 0, padding: '12px 16px', borderLeft: '3px solid #13D9E8', background: 'light-dark(#f4f7f8, #12262c)', borderRadius: '0 10px 10px 0', fontSize: 16, lineHeight: 1.55 },
  note: { padding: '8px 12px', borderRadius: 10, border: '1px dashed rgba(100,116,139,0.4)', fontSize: 13.5, opacity: 0.9 },
  ask: { margin: 0, paddingLeft: 20, fontSize: 14.5, lineHeight: 1.5 },
  check: { display: 'flex', gap: 8, alignItems: 'flex-start', margin: '6px 0', fontSize: 14, cursor: 'pointer' },
  btn: { padding: '0 14px', minHeight: 40, borderRadius: 10, border: '1px solid light-dark(#dfe6e9, #3a464c)', background: 'light-dark(#fff, transparent)', color: 'inherit', fontWeight: 600, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit' },
  vmBadge: { display: 'inline-block', marginRight: 6, padding: '2px 6px', borderRadius: 999, background: '#a16207', color: '#fff', fontSize: 11 },
  vmChip: { fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 999, border: '1px solid rgba(202,138,4,0.5)', color: 'light-dark(#a16207, #c9821d)', whiteSpace: 'nowrap' },
  cbRow: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 10, padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(202,138,4,0.35)' },
  objQ: { display: 'flex', justifyContent: 'space-between', width: '100%', padding: '10px 2px', border: 'none', background: 'none', color: 'inherit', fontWeight: 700, fontSize: 14, textAlign: 'left', cursor: 'pointer' },
  chip: { padding: '8px 13px', borderRadius: 999, border: '1px solid light-dark(#dfe6e9, #3a464c)', background: 'light-dark(#fff, transparent)', color: 'inherit', cursor: 'pointer', fontSize: 13, fontWeight: 600, fontFamily: 'inherit' },
  saveBtn: { marginTop: 10, width: '100%', minHeight: 46, borderRadius: 10, border: 'none', background: '#1F9D63', color: '#fff', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'inherit' },
  error: { marginTop: 8, padding: '8px 10px', borderRadius: 8, background: 'rgba(220,38,38,0.1)', color: '#b91c1c', fontSize: 12.5 },
  copyRow: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 10, border: '1px solid rgba(100,116,139,0.2)', marginTop: 6 },
  copyBtn: { border: 'none', background: 'none', color: 'light-dark(#0077B6, #1da4c9)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' },
  zipRes: { marginTop: 8, padding: '8px 10px', borderRadius: 8, fontWeight: 700, fontSize: 13.5 },
  fact: { padding: '10px 12px', borderRadius: 10, border: '1px solid light-dark(#dfe6e9, #2a3439)', background: 'light-dark(#f4f7f8, transparent)', marginTop: 8 },
}
