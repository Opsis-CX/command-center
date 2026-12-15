// ============================================================
//  SUPABASE EDGE FUNCTION: cx-transcript   (no JWT gateway check; each route authenticates)
//  v14 (12/15, Becky: "Let's do that now"): Deepgram direct. A line or campaign with cx.stream_stt = true gets a
//    Twilio Media Stream (cx-stream) instead of Twilio's transcription; cx-stream sends each side to Deepgram Nova-3
//    and hands every partial / finished sentence here (?action=dg), which runs exactly the steps below.
//    ?action=stream_rotate (cx-stream, ~6 min) starts a fresh stream; ?action=stream_status restarts a stream that
//    dropped while the call is still up.
//  v13 (12/15, Becky: "agent assist is SUPER slow... in Practice it is WONDERFUL"):
//    - gate 4s → 1.5s (CX_ASSIST_EVERY_MS); a caller line that lands inside the gate is no longer dropped: it runs
//      the moment the gate opens
//    - reacts to the caller's partial words after 5 words (was 8)
//    - the brand facts / script / playbook / KB block is prompt-cached, so each suggestion starts faster
//    - caller details are filled by their own small request (every 5s, on final lines), so the coaching card
//      no longer waits behind them
//  v12 (12/11, Becky after the Kellee test call):
//    - quick rebuttals are also saved to cx_assist (kind 'rebuttal') so the screen gets them by polling when the
//      live push doesn't get through
//    - echo guard: a final line that repeats what the other side just said (speakerphone / Zoom bleed) is dropped
//    - no "No booking ask yet" once a visit day/time has been agreed; no alerts about the transcript itself
//    - no filler suggestions like "(call is closed; no next line needed)"
//    - the brand name and garage-door words are sent to the transcriber as hints
//    - the wrap-up knows the call direction and uses the caller details the CSR confirmed or fixed
//  v10 (11/30, Becky after a Cheney test call): once the card talk is hidden the card counts as TAKEN (no more card asks,
//    no false "no booking ask"); outbound calls never open with "thanks for calling"; never guess where the caller lives
//    from the phone number; steadier suggestions (only after the caller speaks, at most every 4s); no alerts about
//    the CSR's style or side talk.
//  v9 (11/29, Becky): while the recording is paused for a card, nothing the caller or CSR says is shown, saved or sent
//    to the AI; the transcript gets one line "[Recording paused · card details are not kept]". Card-word detection still
//    runs so the pause starts and ends on its own. The card form (Acumatica card file) is not touched.
//  v8 (11/28, Becky): CALLER DETAILS fill themselves from the live call (name, phone, email, address, home or
//    business, who approves, heard about us, what's going on, each door's kind/size/age/issue). Merged into
//    cx_call_details by cx_details_ai_merge, which never overwrites what the CSR confirmed or edited; pushed as 'details'.
//  v7 (11/25): QUICK REBUTTALS — the script's "If they say…" answers pop the instant the caller says the trigger
//    words (no AI wait), and the AI treats them as policy.
//  v6 (11/25): word-by-word transcripts, private Realtime push 'cx:<interaction>', streaming suggestions, script STEP,
//    PLAYBOOK, ?action=ask, AT RISK alerts (qa_program_settings.live_call_alerts), suggestion follow-through.
//  Other routes: ?action=wrap (x-cx-secret) AI wrap-up · ?action=assist / wrap_now (CSR or secret) run now.
//  SECRETS: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, ANTHROPIC_API_KEY, QUALITY_GMAIL_USER / _APP_PASS (alerts)
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const PUBLIC_URL = `${SUPABASE_URL}/functions/v1/cx-transcript`
const admin = createClient(SUPABASE_URL, SERVICE)
const SID = () => (Deno.env.get('TWILIO_ACCOUNT_SID') || '').trim()
const TOKEN = () => (Deno.env.get('TWILIO_AUTH_TOKEN') || '').trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const GARAGECO = 'c7c50cda-92a6-4665-baa3-3e207f853326'
const FAST = Deno.env.get('CX_ASSIST_MODEL') || 'claude-haiku-4-5'
const MODELS = [FAST, 'claude-sonnet-4-6']
const ASSIST_EVERY_MS = Number(Deno.env.get('CX_ASSIST_EVERY_MS') || 1500)
const DETAILS_EVERY_MS = 5000
const PCI_LINE = '[Recording paused · card details are not kept]'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// @ts-ignore Supabase runtime
const later = (p: Promise<unknown>) => { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(p.catch((e) => console.error('cx-transcript bg', String(e)))); else p.catch(() => {}) }

async function validSignature(req: Request, fullUrl: string, params: URLSearchParams) {
  const sig = req.headers.get('X-Twilio-Signature')
  if (!TOKEN() || !sig) return false
  const keys = [...new Set([...params.keys()])].sort()
  let data = fullUrl
  for (const k of keys) for (const v of params.getAll(k)) data += k + v
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(TOKEN()), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)))
  let s = ''; mac.forEach(b => { s += String.fromCharCode(b) })
  const expected = btoa(s)
  if (expected.length !== sig.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
  return diff === 0
}
async function tw(path: string, params: Record<string, string>) {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID()}${path}`, {
    method: 'POST', headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params),
  })
  const text = await res.text()
  if (!res.ok) console.error('cx-transcript: twilio', path, res.status, text.slice(0, 200))
  let j: any = null; try { j = JSON.parse(text) } catch { /* */ }
  return { ok: res.ok, json: j }
}

// ---------- push to the CSR's screen (private Realtime broadcast; RLS: cx_can_see) ----------
async function push(iid: string, event: string, payload: unknown) {
  try {
    await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: 'POST', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic: `cx:${iid}`, event, payload, private: true }] }),
    })
  } catch (e) { console.error('cx-transcript: push', String(e)) }
}

// ---------- PCI ----------
const WORDS: Record<string, string> = { zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' }
function digitsOf(text: string) {
  return text.toLowerCase().split(/[\s,.-]+/).map(w => WORDS[w] ?? w).join(' ').replace(/(\d)\s+(?=\d)/g, '$1')
}
function pciCheck(text: string) {
  const d = digitsOf(text)
  const card = /\b\d{13,19}\b/.test(d) || /\b\d{4}\s?\d{4}\s?\d{4}\s?\d{1,7}\b/.test(d)
  const words = /\b(card number|credit card|debit card|expiration|expiry|exp date|cvv|cvc|security code|three digits on the back)\b/i.test(text)
  return { card, words }
}
function mask(text: string) {
  let t = text.replace(/\b(\d[\d\s-]{8,}\d)\b/g, m => { const d = m.replace(/\D/g, ''); return d.length >= 9 ? '•••• ' + d.slice(-4) : m })
  t = t.replace(/\b(cvv|cvc|security code)(\D{0,15})(\d{3,4})\b/gi, (_m, a, b) => `${a}${b}•••`)
  return t
}

// ---------- Claude ----------
let KEY: string | null = null
async function anthropicKey() {
  if (KEY) return KEY
  KEY = Deno.env.get('ANTHROPIC_API_KEY') || (await admin.from('integration_secrets').select('value').eq('key', 'anthropic_api_key').maybeSingle()).data?.value || null
  return KEY
}
async function claude(system: string, user: string, maxTokens = 700, timeoutMs = 15000) {
  const key = await anthropicKey()
  if (!key) return null
  for (const model of MODELS) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs)
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: ctl.signal,
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
      })
      clearTimeout(t)
      if (!res.ok) { console.error('cx-transcript: anthropic', model, res.status, (await res.text()).slice(0, 200)); continue }
      const data = await res.json()
      return (data?.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
    } catch (e) { console.error('cx-transcript: anthropic failed', model, String(e)) }
  }
  return null
}
const parseJson = (text: string | null) => { if (!text) return null; const m = text.match(/\{[\s\S]*\}/); if (!m) return null; try { return JSON.parse(m[0]) } catch { return null } }

// streaming: onText gets the whole text so far, every few tokens
async function claudeStream(system: string, user: string, maxTokens: number, onText: (t: string) => void, timeoutMs = 9000) {
  const key = await anthropicKey()
  if (!key) return null
  for (const model of MODELS) {
    let full = ''
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs)
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: ctl.signal,
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        // v13: the system prompt (brand facts, script, playbook, KB) is the same all call long → prompt cache
        body: JSON.stringify({ model, max_tokens: maxTokens, stream: true, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: user }] }),
      })
      if (!res.ok || !res.body) { clearTimeout(t); console.error('cx-transcript: stream', model, res.status, (await res.text()).slice(0, 200)); continue }
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        let nl
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1)
          if (!line.startsWith('data:')) continue
          try { const ev = JSON.parse(line.slice(5)); if (ev.type === 'content_block_delta' && ev.delta?.text) { full += ev.delta.text; onText(full) } } catch { /* */ }
        }
      }
      clearTimeout(t)
      return full
    } catch (e) { console.error('cx-transcript: stream failed', model, String(e)); if (full) return full }
  }
  return null
}

// per-call context cache (warm workers reuse it for the whole call)
const CTX = new Map<string, { at: number, v: any }>()
async function context(i: any) {
  const hit = CTX.get(i.id)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.v
  const [lineR, campR] = await Promise.all([
    i.line_id ? admin.from('inbound_lines').select('name, brand, location, menu, dispositions, cx').eq('id', i.line_id).maybeSingle() : Promise.resolve({ data: null }),
    i.campaign_id ? admin.from('dial_campaigns').select('name, brand, kind, dispositions, script_id, cx').eq('id', i.campaign_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const line: any = lineR.data, camp: any = campR.data
  const cfg = line?.cx || camp?.cx || {}
  const brand = i.brand || line?.brand || camp?.brand || ''
  const [scriptR, kbR, rubR, playR, agentR] = await Promise.all([
    camp?.script_id ? admin.from('call_scripts').select('name, config').eq('id', camp.script_id).maybeSingle()
      : brand ? admin.from('call_scripts').select('name, config').eq('active', true).ilike('brand', `%${String(brand).split(' ')[0]}%`).limit(1).maybeSingle() : Promise.resolve({ data: null }),
    i.client_id ? admin.from('qa_client_kb').select('title, body').eq('client_id', i.client_id).is('deleted_at', null).limit(30) : Promise.resolve({ data: [] }),
    i.client_id ? admin.from('ai_qa_rubric').select('campaign, key, label, guidance, section, sort_order').eq('client_id', i.client_id).not('campaign', 'ilike', '%retired%').order('sort_order') : Promise.resolve({ data: [] }),
    brand ? admin.from('cx_playbook').select('situation, csr_line, why, agent').eq('brand', brand).order('situation').limit(30) : Promise.resolve({ data: [] }),
    i.agent_id ? admin.from('profiles').select('full_name').eq('id', i.agent_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const script: any = scriptR.data
  let sc = script?.config || {}
  // inbound: the same script the CSR sees (menu option for the call's queue, else the line's first menu script)
  if (line?.menu && Array.isArray(line.menu)) {
    const isId = (x: any) => /^[0-9a-f-]{36}$/i.test(String(x?.script_id || ''))
    const opt = line.menu.find((x: any) => i.queue && x?.queue === i.queue && isId(x)) || line.menu.find(isId)
    if (opt) {
      const { data: s2 } = await admin.from('call_scripts').select('config').eq('id', opt.script_id).eq('active', true).maybeSingle()
      if ((s2 as any)?.config?.steps) sc = (s2 as any).config
    }
  }
  const facts = (sc.facts || []).map((f: any) => `- ${f.label}: ${f.value}`).join('\n')
  // quick rebuttals = the script's "If they say…" list (Scripts page); k = trigger words for the instant pop
  const rebuttals = (sc.objections || []).filter((o: any) => o?.q && o?.a).map((o: any) => ({ q: String(o.q), a: String(o.a), k: o.k ? String(o.k) : null }))
  const stepsList = (sc.steps || []).map((s: any) => s.title)
  const steps = stepsList.map((t: string, n: number) => `${n + 1}. ${t}`).join('\n')
  const kb = ((kbR.data as any[]) || []).map((k: any) => `## ${k.title}\n${String(k.body || '').slice(0, 900)}`).join('\n\n').slice(0, 7000)
  const rubAll: any[] = (rubR.data as any[]) || []
  const want = cfg.rubric_campaign || rubAll[0]?.campaign
  const rubric = rubAll.filter((r: any) => r.campaign === want)
  const plays: any[] = (playR.data as any[]) || []
  const dispos = (line?.dispositions || camp?.dispositions || []).map((d: any) => d.label || d.code || d).filter(Boolean)
  const v = { line, camp, cfg, brand, rebuttals, facts, steps, stepsCount: stepsList.length, kb, rubric, plays, dispos, agentName: (agentR.data as any)?.full_name || null }
  CTX.set(i.id, { at: Date.now(), v })
  if (CTX.size > 200) CTX.delete(CTX.keys().next().value as string)
  return v
}

async function transcriptText(iid: string, limit = 60) {
  const { data } = await admin.from('cx_transcript').select('speaker, text').eq('interaction_id', iid).order('id', { ascending: false }).limit(limit)
  return (data || []).reverse().map((t: any) => `${t.speaker === 'customer' ? 'Customer' : 'CSR'}: ${t.text}`).join('\n')
}

// v12: a visit day/time has been agreed on this call (so the booking ask happened)
const DAY = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|this afternoon|this morning|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2})\b/i
const TIME = /\b(\d{1,2}(:\d\d)?\s?(a\.?m\.?|p\.?m\.?)|noon|morning|afternoon|evening|between \d{1,2})\b/i
function visitAgreed(convo: string) {
  return convo.split('\n').some(l => DAY.test(l) && TIME.test(l) && /\b(book|booked|schedul|appointment|visit|technician|tech|out there|come out|window|works|sounds good|set you up|got you down)\b/i.test(l))
}

const RULES = (i: any) => `Never invent prices, policies, availability or promises: use only BRAND FACTS, KNOWLEDGE and PLAYBOOK. If the answer isn't there, say "Check with the office".
Never name a specific open day or time slot: you can't see the schedule. Tell the CSR to check the calendar and offer the first opening that follows the booking rules.
The CSR books in the company's own system, not here.
REBUTTALS are company policy: when the caller raises one, use its answer. Never tell the caller that information (email, phone, address, card) isn't needed or that the technician will get it unless BRAND FACTS say so.
CARD ON FILE: asking for a credit or debit card to hold the appointment is REQUIRED on residential service bookings (see KNOWLEDGE for exceptions such as warranty or memberships). It is never a compliance problem — never alert on it or tell the CSR not to ask. The only card rules: don't read the full card number back, and never ask for SSNs or passwords. A caller declining to give a card does not undo a booking.
Never guess where the caller lives from their phone number or area code. Use only the city, ZIP or address said on this call.
The transcript is machine speech-to-text: lines may be misheard or repeated on both sides. Work around that silently; never alert or comment on the transcript itself.
Call direction: ${i.direction === 'in' ? 'inbound (customer called us)' : 'outbound (we called them). Never say "thanks for calling" or "how can I help you today": the CSR called the customer, so the opening is "Hi, this is <CSR first name> with <brand>" plus why we are calling (their request, their missed call, or a callback)'}. No exclamation points.`

function rebuttalText(r: any[]) {
  return (r || []).length ? r.map((x: any) => `- Caller: "${x.q}" → CSR: "${x.a}"`).join('\n') : '- none on file'
}
// instant rebuttal: the caller's words match a rebuttal's trigger words → push it to the CSR now (no AI wait)
// v12: also saved to cx_assist so the screen picks it up by polling when the push doesn't get through
const SENT = new Map<string, number>()
async function quickRebuttal(i: any, text: string) {
  const ctx = await context(i)
  for (const r of ctx.rebuttals || []) {
    if (!r.k) continue
    let re: RegExp; try { re = new RegExp(r.k, 'i') } catch { continue }
    if (!re.test(text)) continue
    const key = i.id + '|' + r.q
    if (Date.now() - (SENT.get(key) || 0) < 45000) return
    SENT.set(key, Date.now()); if (SENT.size > 2000) SENT.clear()
    await push(i.id, 'rebuttal', { q: r.q, a: r.a })
    await admin.from('cx_assist').insert({ interaction_id: i.id, kind: 'rebuttal', payload: { q: r.q, a: r.a } })
    return
  }
}
function playbookText(plays: any[]) {
  return plays.length ? plays.map((p: any, n: number) => `${n + 1}. [${p.situation}] "${p.csr_line}"`).join('\n') : '- none yet'
}

// ---------- v8: caller details known so far (what the AI heard + what the CSR confirmed or fixed) ----------
const DETAIL_KEYS = ['name', 'phone', 'email', 'address', 'home_business', 'approver', 'heard_about', 'issue']
function knownDetails(d: any) {
  const f = d?.fields || {}
  const o: any = {}
  for (const k of DETAIL_KEYS) if (f[k]?.value) o[k] = f[k].value
  return { details: o, doors: Array.isArray(d?.doors) ? d.doors.map((x: any) => ({ kind: x.kind || '', size: x.size || '', age: x.age || '', issue: x.issue || '' })) : [] }
}
// v12: only what the CSR typed or confirmed
function csrDetails(d: any) {
  const f = d?.fields || {}
  const o: any = {}
  for (const k of DETAIL_KEYS) if (f[k]?.value && ['edited', 'confirmed'].includes(f[k]?.status)) o[k] = f[k].value
  return o
}
function cleanDoors(v: any) {
  if (!Array.isArray(v)) return []
  return v.slice(0, 8).map((x: any) => ({ kind: String(x?.kind || '').slice(0, 30), size: String(x?.size || '').slice(0, 30), age: String(x?.age || '').slice(0, 30), issue: String(x?.issue || '').slice(0, 120), status: 'heard' }))
    .filter((x: any) => x.kind || x.size || x.age || x.issue)
}

// v12: echo guard — same words on the other track a moment ago = speakerphone / Zoom bleed, not a new line
const ECHO_WORDS = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9\s']/g, ' ').split(/\s+/).filter(w => w.length > 1)
async function isEcho(iid: string, speaker: string, text: string) {
  const mine = ECHO_WORDS(text)
  if (mine.length < 3) return false
  const { data } = await admin.from('cx_transcript').select('speaker, text, at').eq('interaction_id', iid).order('id', { ascending: false }).limit(6)
  const a = new Set(mine)
  for (const t of (data || []) as any[]) {
    if (t.speaker === speaker || !t.text || t.text === PCI_LINE) continue
    if (t.at && Date.now() - new Date(t.at).getTime() > 15000) continue
    const b = new Set(ECHO_WORDS(t.text))
    if (b.size < 3) continue
    let hit = 0; a.forEach(w => { if (b.has(w)) hit++ })
    if (hit / Math.min(a.size, b.size) >= 0.7) return true
  }
  return false
}
// v12: filler the model writes when there's nothing to say
const FILLER = (s: string) => !s || /^\(.*\)$/.test(s.trim()) || /no (next|further) line|call (is|has) (closed|over|ended)|nothing (else )?to say|^n\/?a$|^none\.?$/i.test(s)

// ---------- live assist ----------
async function runAssist(iid: string, force = false, pre: any = null, partial: { speaker: string, text: string } | null = null) {
  const i = pre || (await admin.from('cx_interactions').select('*').eq('id', iid).maybeSingle()).data
  if (!i || (!force && !['connected', 'held'].includes(i.status))) return
  const [ctx, convo0, detR] = await Promise.all([context(i), transcriptText(iid, 24), admin.from('cx_call_details').select('fields, doors').eq('interaction_id', iid).maybeSingle()])
  const convo = convo0 + (partial?.text ? `\n${partial.speaker === 'customer' ? 'Customer' : 'CSR'} (still talking): ${partial.text}` : '')
  if (!convo.trim()) return
  const known = knownDetails(detR.data)
  // v10: card talk was hidden for security = the card was taken; never ask again
  const cardTaken = !!i.pending?.card_taken || convo.includes(PCI_LINE)
  // v12: a visit day/time agreed = booked; no "no booking ask"
  const booked = !!i.pending?.visit_agreed || visitAgreed(await transcriptText(iid, 200))
  if (booked && !i.pending?.visit_agreed) later(admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { visit_agreed: true } }))
  const system = `You are a real-time coach whispering to a contact-center CSR during a live phone call${ctx.brand ? ` for ${ctx.brand}` : ''}. The CSR glances at your card between sentences: be brief, concrete, and in the brand's voice.
${RULES(i)}

BRAND FACTS
${ctx.facts || '- none on file'}

SCRIPT STEPS
${ctx.steps || '- none on file'}

QA CHECKLIST (what a great call covers)
${ctx.rubric.map((r: any) => `- [${r.key}] ${r.label}${r.guidance ? ': ' + String(r.guidance).slice(0, 140) : ''}`).join('\n') || '- greet, find the need, ask for the booking, confirm details, close'}

REBUTTALS (company policy — exact answers to common caller questions)
${rebuttalText(ctx.rebuttals)}

PLAYBOOK (what this brand's top CSRs actually said in these moments)
${playbookText(ctx.plays)}

KNOWLEDGE
${ctx.kb || '- none on file'}


Answer in EXACTLY this format, first three lines first, nothing else:
NEXT: <the single most useful thing to do right now, max 12 words>
SAY: <one natural sentence the CSR can say next, max 25 words; if a PLAYBOOK line fits this moment, adapt it. If the call is over or there is nothing useful to say, leave it empty>
STEP: <number of the SCRIPT STEP the call is on now, or 0 if unclear>
JSON: {"checklist":[{"key":"<rubric key>","label":"<max 5 words>","done":true|false}],"sentiment":<-1..1>,"play":<number of the PLAYBOOK line that fits this exact moment, or null>,"facts":[{"label":"","value":""}] (0-2, only from BRAND FACTS/KNOWLEDGE),"alerts":["<only real issues: upset caller, wrong info said. Never about the card ask, the CSR's style or organization, side talk, the transcript, or where the caller lives.>"],"risk":null|"upset"|"no_booking_ask","risk_reason":"<max 12 words, only with risk>"}
risk "upset": the caller is clearly angry or about to hang up unhappy. risk "no_booking_ask": the caller has a real need, the call is wrapping up, and the CSR has NOT asked to book (offering a time counts as asking; an agreed visit day/time means it is booked, even if the caller declined a card). Otherwise null.`
  let lastPush = 0, lastNext = '', lastSay = ''
  const head = (t: string) => ({ next: (t.match(/NEXT:\s*(.*)/)?.[1] || '').trim(), say: (t.match(/SAY:\s*(.*)/)?.[1] || '').trim() })
  const cardLine = cardTaken ? 'CARD: ALREADY TAKEN on this call (the card talk was hidden for security). Never ask for a card again; move on to the recap and thank-you.' : 'CARD: not taken yet.'
  const bookLine = booked ? 'BOOKING: a visit day/time has been agreed on this call — it is booked.' : 'BOOKING: no visit agreed yet.'
  const full = await claudeStream(system, `${cardLine}\n${bookLine}\n\nKNOWN DETAILS: ${JSON.stringify(known)}\n\nLIVE TRANSCRIPT (most recent last):\n${convo.slice(-6000)}`, 420, (t) => {
    const h = head(t)
    if ((h.next !== lastNext || h.say !== lastSay) && Date.now() - lastPush > 120) {
      lastPush = Date.now(); lastNext = h.next; lastSay = h.say
      const say = h.say.replace(/^"|"$/g, '')
      later(push(iid, 'assist_partial', { next: FILLER(h.next) ? '' : h.next, say: FILLER(say) ? '' : say }))
    }
  })
  if (!full) return
  const h = head(full)
  const step_no = Number(full.match(/STEP:\s*(\d+)/)?.[1] || 0) || null
  const j = parseJson(full.slice(full.indexOf('JSON:') >= 0 ? full.indexOf('JSON:') + 5 : 0)) || {}
  const out: any = { next: h.next, say: h.say.replace(/^"|"$/g, ''), step_no: step_no && step_no <= (ctx.stepsCount || 99) ? step_no : null,
    checklist: Array.isArray(j.checklist) ? j.checklist : [], sentiment: j.sentiment, facts: Array.isArray(j.facts) ? j.facts.slice(0, 2) : [],
    alerts: Array.isArray(j.alerts) ? j.alerts : [] }
  const pn = Number(j.play)
  if (Number.isFinite(pn) && ctx.plays[pn - 1]) { const p = ctx.plays[pn - 1]; out.play = { situation: p.situation, line: p.csr_line, why: p.why, agent: p.agent } }
  // the card ask is required: drop anything telling the CSR not to take a card
  out.alerts = out.alerts.filter((a: any) => !(typeof a === 'string' && /card/i.test(a) && /(never|don.t|do not|verbal|compliance|pci)/i.test(a)))
  if (/card/i.test(out.next) && /(never|don.t|do not)/i.test(out.next)) { out.next = 'Ask for a card to hold the appointment, then confirm the details.'; out.say = '' }
  // v10: card already taken → never ask for it again, no alerts about it
  if (cardTaken) {
    if (/card/i.test(out.next) || /card/i.test(out.say)) { out.next = 'Recap the visit, then thank them.'; out.say = '' }
    out.alerts = out.alerts.filter((a: any) => !(typeof a === 'string' && /card/i.test(a)))
  }
  // v10/v12: never coach on style, the transcript, or guess the caller's location from the phone number
  out.alerts = out.alerts.filter((a: any) => !(typeof a === 'string' && /(area code|ramblin|disorganiz|side (talk|conversation)|explaining|refocus|tampa|garbled|transcri|test call|rehears|speech.to.text|duplicat|echo)/i.test(a)))
  if (booked) out.alerts = out.alerts.filter((a: any) => !(typeof a === 'string' && /(book|appointment|schedul)/i.test(a) && /(not|no|hasn|haven|unclear|confirm)/i.test(a)))
  if (i.direction !== 'in' && /thanks? (you )?for calling/i.test(out.say)) out.say = ''
  // v12: no filler lines
  if (FILLER(out.say)) out.say = ''
  if (FILLER(out.next)) out.next = ''
  // v8: caller details → cx_call_details (never over what the CSR confirmed or fixed) → the CSR's screen
  if (j.details && typeof j.details === 'object') {
    const det: any = {}
    for (const k of DETAIL_KEYS) { const v = j.details[k]; if (typeof v === 'string' && v.trim()) det[k] = mask(v.trim()).slice(0, 300) }
    later((async () => {
      const { data: merged, error } = await admin.rpc('cx_details_ai_merge', { p_interaction: iid, p_fields: det, p_doors: cleanDoors(j.doors) })
      if (error) console.error('cx-transcript: details merge', error.message)
      else if (merged) await push(iid, 'details', { fields: merged.fields, doors: merged.doors })
    })())
  }
  const { data: ins } = await admin.from('cx_assist').insert({ interaction_id: iid, kind: 'assist', payload: out }).select('id').single()
  await push(iid, 'assist', { id: ins?.id, payload: out })
  const sent = Number(out.sentiment)
  await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { last_say: out.say || null, last_say_id: ins?.id || null }, p_shown: out.say ? 1 : 0 })
  if (Number.isFinite(sent)) await admin.from('cx_interactions').update({ sentiment: Math.max(-1, Math.min(1, sent)) }).eq('id', iid)
  const alerts = out.alerts.filter((a: any) => typeof a === 'string' && a.trim())
  if (alerts.length) {
    const { data: last } = await admin.from('cx_assist').select('payload').eq('interaction_id', iid).eq('kind', 'alert').order('id', { ascending: false }).limit(1).maybeSingle()
    if (last?.payload?.text !== alerts[0]) {
      await admin.from('cx_assist').insert({ interaction_id: iid, kind: 'alert', payload: { text: alerts[0], all: alerts } })
      await push(iid, 'alert', { text: alerts[0] })
    }
  }
  if (j.risk === 'upset' || (j.risk === 'no_booking_ask' && !cardTaken && !booked)) later(atRisk(iid, String(j.risk), String(j.risk_reason || ''), ctx))
}

// ---------- 5: at-risk calls → live board + email to the RM and the CSR's GM ----------
async function mail(to: string[], subject: string, html: string) {
  const user = Deno.env.get('QUALITY_GMAIL_USER') || Deno.env.get('GMAIL_USER')
  const pass = Deno.env.get('QUALITY_GMAIL_APP_PASS') || Deno.env.get('GMAIL_APP_PASS')
  if (!user || !pass) throw new Error('email is not configured')
  const c = new SMTPClient({ connection: { hostname: 'smtp.gmail.com', port: 465, tls: true, auth: { username: user, password: pass } } })
  await c.send({ from: `Opsis Live <${user}>`, to, subject, html })
  await c.close()
}
async function leadersFor(brand: string, agent: string | null) {
  const [{ data: L }, { data: C }] = await Promise.all([
    admin.from('qa_brand_leaders').select('email, location').eq('brand', brand).eq('active', true),
    agent ? admin.from('qa_csr_locations').select('location').eq('client_id', GARAGECO).eq('brand', brand).ilike('agent', agent).limit(1) : Promise.resolve({ data: [] }),
  ])
  const loc = ((C as any[]) || [])[0]?.location || null
  const ok = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)
  const to = (L || []).filter((r: any) => !r.location || (loc && String(r.location).toLowerCase() === String(loc).toLowerCase()))
    .map((r: any) => String(r.email).trim().toLowerCase()).filter(ok)
  return { to: [...new Set(to)], location: loc }
}
async function atRisk(iid: string, kind: string, reason: string, ctx: any) {
  const { data: i } = await admin.from('cx_interactions').select('id, brand, pending, customer_name, customer_phone, agent_id, status').eq('id', iid).maybeSingle()
  if (!i || !['connected', 'held'].includes(i.status)) return
  if (kind === 'no_booking_ask' && (i.pending?.card_taken || i.pending?.visit_agreed)) return
  const done: string[] = i.pending?.at_risk_sent || []
  const label = kind === 'upset' ? 'Caller is upset' : 'No booking ask yet'
  await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { at_risk: { kind, label, reason, at: new Date().toISOString() }, at_risk_sent: [...new Set([...done, kind])] } })
  await push(iid, 'at_risk', { kind, label, reason })
  if (done.includes(kind)) return
  const cfg: any = (await admin.from('qa_program_settings').select('value').eq('key', 'live_call_alerts').maybeSingle()).data?.value || {}
  if (!cfg.enabled || !(cfg.kinds || []).includes(kind)) return
  const brand = i.brand || ctx.brand || ''
  const { to, location } = await leadersFor(brand, ctx.agentName)
  const trial = cfg.mode !== 'live'
  const send = trial ? (cfg.trial_to || []) : to
  if (!send.length) return
  const who = ctx.agentName || 'A CSR'
  const subject = `${trial ? '[TRIAL] ' : ''}Live call ${kind === 'upset' ? 'going badly' : 'at risk'}: ${who} · ${brand}${trial ? ` → would go to ${to.join(', ') || 'no leader on file'}` : ''}`
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;color:#1C2421;line-height:1.5">
<div style="font-size:18px;font-weight:800">${esc(label)} — happening now</div>
<div style="color:#6B726E;font-size:13px;padding:2px 0 12px">${esc(brand)}${location ? ' · ' + esc(location) : ''} · CSR ${esc(who)} · caller ${esc(i.customer_name || '…' + String(i.customer_phone || '').slice(-4))}</div>
<div style="padding:12px 14px;border-radius:10px;background:#FFF7ED;border:1px solid #FED7AA">${esc(reason || label)}</div>
<p>Open the live board to listen in or whisper to the CSR: <a href="https://garageco.opsiscx.com/">garageco.opsiscx.com</a></p>
<div style="font-size:11.5px;color:#8A918D">Opsis live call alerts · one email per call per issue.</div></div>`
  try { await mail(send, subject, html) } catch (e) { console.error('cx-transcript: alert mail', String(e)) }
}

// ---------- 7: did the CSR say (roughly) what was suggested? ----------
const STOP = new Set('the a an and or to of i you we it is are be for on in that this with your my so just can will do have at me us our if as but not no yes ok okay um uh'.split(' '))
const words = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9\s']/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w))
function followed(said: string, suggested: string) {
  const a = new Set(words(said)), b = new Set(words(suggested))
  if (b.size < 3 || a.size < 2) return false
  let hit = 0; b.forEach(w => { if (a.has(w)) hit++ })
  return hit / b.size >= 0.4
}

// ---------- 4: ask anything ----------
async function runAsk(i: any, q: string) {
  const ctx = await context(i)
  const convo = await transcriptText(i.id, 12)
  const system = `You answer a contact-center CSR's quick question during a live call${ctx.brand ? ` for ${ctx.brand}` : ''}. Answer in 1-2 short sentences they can read in a glance.
${RULES(i)}
If BRAND FACTS, KNOWLEDGE and PLAYBOOK don't answer it, say so in one sentence and suggest checking with the office.

BRAND FACTS
${ctx.facts || '- none on file'}

REBUTTALS
${rebuttalText(ctx.rebuttals)}

PLAYBOOK
${playbookText(ctx.plays)}

KNOWLEDGE
${ctx.kb || '- none on file'}

Reply with ONLY JSON: {"answer":"<1-2 sentences>","say":"<optional sentence to say to the caller, or empty>"}`
  const out = parseJson(await claude(system, `CALL SO FAR:\n${convo.slice(-2500)}\n\nCSR QUESTION: ${q.slice(0, 400)}`, 260, 8000))
  if (out) await admin.from('cx_assist').insert({ interaction_id: i.id, kind: 'ask', payload: { q: q.slice(0, 400), ...out } })
  return out || { answer: 'Could not answer right now. Try again.' }
}

// ---------- wrap-up ----------
async function runWrap(iid: string, force = false) {
  const i = (await admin.from('cx_interactions').select('*').eq('id', iid).maybeSingle()).data
  if (!i) return null
  if (!force) {
    const { data: done } = await admin.from('cx_assist').select('id').eq('interaction_id', iid).eq('kind', 'wrap').limit(1)
    if (done?.length) return null
    const { data: claim } = await admin.from('cx_interactions').update({ pending: { ...(i.pending || {}), wrap_started: new Date().toISOString() } }).eq('id', iid).is('pending->>wrap_started', null).select('id')
    if (!claim?.length) return null
  }
  const convo = await transcriptText(iid, 400)
  if (!convo) return null
  const ctx = await context(i)
  // v12: what the CSR typed or confirmed beats what the transcriber heard
  const { data: detRow } = await admin.from('cx_call_details').select('fields').eq('interaction_id', iid).maybeSingle()
  const csr = csrDetails(detRow)
  const dirLine = i.direction === 'in' ? 'This was an INBOUND call: the customer called us.' : 'This was an OUTBOUND call: the CSR called the customer. Never write that the customer "called"; write "The CSR called <name> about…" or "<name> was reached about…".'
  const system = `You write the after-call wrap-up for a contact-center CSR${i.brand ? ` at ${i.brand}` : ''}. Use only what was said on the call.
${dirLine}
The transcript is machine speech-to-text: names, emails and the brand may be misheard, and some lines may be repeated on both sides. CONFIRMED DETAILS were typed or checked by the CSR: always use their spelling and values over the transcript.
Reply with ONLY one JSON object:
{"summary":"<2-3 sentences: who, what they needed, what happened>",
 "disposition":"<exactly one of: ${ctx.dispos.join(' | ') || 'Booked | Not booked | Callback | Existing customer | Not a customer | Other'}>",
 "booked":true|false,
 "follow_ups":["<concrete next steps with who/when>"],
 "customer":{"name":null,"address":null,"email":null,"best_callback":null},
 "details":{"name":"","phone":"","email":"","address":"","home_business":"","approver":"","heard_about":"","issue":""},
 "doors":[{"kind":"","size":"","age":"","issue":""}],
 "notes":"<wrap-up notes the CSR can paste, plain sentences>",
 "sentiment":<-1.0 to 1.0>,
 "coaching":"<one sentence: the best thing the CSR did, and one thing to try next time; never about the phone system or transcript>"}
Booked = the caller knows what day the visit is. A promise to call back later to schedule is not booked. Declining a card does not undo a booking.
details/doors: only what was said; "" when not said.`
  const out = parseJson(await claude(system, `CONFIRMED DETAILS: ${JSON.stringify(csr)}\n\nTRANSCRIPT:\n${convo.slice(-14000)}`, 1100))
  if (!out) return null
  // v12: force the CSR's values into the wrap-up
  out.details = { ...(out.details || {}), ...csr }
  out.customer = { ...(out.customer || {}), ...(csr.name ? { name: csr.name } : {}), ...(csr.email ? { email: csr.email } : {}), ...(csr.address ? { address: csr.address } : {}) }
  // v8: a last full-call pass fills any caller details the live pass missed (CSR's confirmed/edited values stay)
  if (out.details && typeof out.details === 'object') {
    const det: any = {}
    for (const k of DETAIL_KEYS) { const v = out.details[k]; if (typeof v === 'string' && v.trim()) det[k] = mask(v.trim()).slice(0, 300) }
    const { data: merged } = await admin.rpc('cx_details_ai_merge', { p_interaction: iid, p_fields: det, p_doors: cleanDoors(out.doors) })
    if (merged) await push(iid, 'details', { fields: merged.fields, doors: merged.doors })
  }
  await admin.from('cx_assist').insert({ interaction_id: iid, kind: 'wrap', payload: out })
  await push(iid, 'wrap', out)
  await admin.from('cx_interactions').update({ summary: String(out.summary || '').slice(0, 2000), ai_wrap: out, sentiment: Number.isFinite(Number(out.sentiment)) ? Number(out.sentiment) : i.sentiment }).eq('id', iid)
  if (i.inbound_call_id) await admin.from('inbound_calls').update({ ai_summary: String(out.summary || '').slice(0, 2000) }).eq('id', i.inbound_call_id)
  return out
}

// v13: caller details on their own small request, so the coaching card never waits behind them
const DET_AT = new Map<string, number>()
const DET_SYSTEM = `You fill in a contact-center call's caller details from a live transcript.
CALLER DETAILS: keep the caller's details up to date from what was actually SAID on this call. Start from KNOWN DETAILS and add or correct only from the transcript; never guess or invent. Write emails as an address ("dana at gmail" -> dana@gmail.com), phone numbers as digits, and the service address as said. home_business = "home" or "business". approver = who approves the work / will be there. issue = what is wrong or what they want, max 12 words. doors = every door mentioned so far: kind (single, double, commercial...), size (e.g. 16x7), age (e.g. 12 years), issue. Leave anything not said as "".
Answer with JSON only: {"details":{"name":"","phone":"","email":"","address":"","home_business":"","approver":"","heard_about":"","issue":""},"doors":[{"kind":"","size":"","age":"","issue":""}]}`
async function runDetails(iid: string) {
  const [convo, detR] = await Promise.all([transcriptText(iid, 40), admin.from('cx_call_details').select('fields, doors').eq('interaction_id', iid).maybeSingle()])
  if (!convo.trim()) return
  const j = parseJson(await claude(DET_SYSTEM, `KNOWN DETAILS: ${JSON.stringify(knownDetails(detR.data))}\n\nTRANSCRIPT (most recent last):\n${convo.slice(-6000)}`, 350, 10000))
  if (!j?.details || typeof j.details !== 'object') return
  const det: any = {}
  for (const k of DETAIL_KEYS) { const v = j.details[k]; if (typeof v === 'string' && v.trim()) det[k] = mask(v.trim()).slice(0, 300) }
  const { data: merged, error } = await admin.rpc('cx_details_ai_merge', { p_interaction: iid, p_fields: det, p_doors: cleanDoors(j.doors) })
  if (error) console.error('cx-transcript: details merge', error.message)
  else if (merged) await push(iid, 'details', { fields: merged.fields, doors: merged.doors })
}
function maybeDetails(i: any) {
  if (!['connected', 'held'].includes(i.status)) return
  const last = DET_AT.get(i.id) || 0
  if (Date.now() - last < DETAILS_EVERY_MS) return
  DET_AT.set(i.id, Date.now())
  later(runDetails(i.id))
}

// claim the assist slot (at most one every ASSIST_EVERY_MS per call) and run it in the background
// v13: a line that lands inside the gate waits for it to open instead of being dropped
const WAITING = new Set<string>()
async function maybeAssist(i: any, partial: { speaker: string, text: string } | null) {
  const since = i.last_assist_at ? Date.now() - new Date(i.last_assist_at).getTime() : 1e9
  if (!['connected', 'held'].includes(i.status)) return
  if (since <= ASSIST_EVERY_MS) {
    if (!partial && !WAITING.has(i.id)) {
      WAITING.add(i.id)
      later((async () => {
        await new Promise((r) => setTimeout(r, ASSIST_EVERY_MS - since + 60))
        WAITING.delete(i.id)
        const fresh = (await admin.from('cx_interactions').select('*').eq('id', i.id).maybeSingle()).data
        if (fresh) await maybeAssist(fresh, null)
      })())
    }
    return
  }
  const q = admin.from('cx_interactions').update({ last_assist_at: new Date().toISOString() }).eq('id', i.id)
  const { data: claimed } = await (i.last_assist_at ? q.eq('last_assist_at', i.last_assist_at) : q.is('last_assist_at', null)).select('id')
  if (claimed?.length) later(runAssist(i.id, false, i, partial))
}

async function pciPause(i: any, card: boolean) {
  if (!i.recording_sid || i.recording_paused || !i.conf_sid) return
  const line = i.line_id ? (await admin.from('inbound_lines').select('cx').eq('id', i.line_id).maybeSingle()).data : null
  const camp = i.campaign_id ? (await admin.from('dial_campaigns').select('cx').eq('id', i.campaign_id).maybeSingle()).data : null
  if ((line?.cx || camp?.cx || {}).pci_auto === false) return
  const r = await tw(`/Conferences/${i.conf_sid}/Recordings/${i.recording_sid}.json`, { Status: 'paused', PauseBehavior: 'skip' })
  if (!r.ok) return
  // v10: card talk = the card is being taken → card_taken stops further card asks and the "no booking ask" alert
  await admin.from('cx_interactions').update({ recording_paused: true, pending: { ...(i.pending || {}), card_taken: true, pci_paused_at: new Date().toISOString(), pci_resume_at: new Date(Date.now() + 3 * 60_000).toISOString() } }).eq('id', i.id)
  await admin.from('cx_events').insert({ interaction_id: i.id, action: 'recording_paused', detail: { auto: true, reason: card ? 'card_number' : 'card_words' } })
  const text = 'Card details detected — recording paused. It resumes on its own once the card talk is over, or press Resume recording.'
  await admin.from('cx_assist').insert({ interaction_id: i.id, kind: 'alert', payload: { text, pci: true } })
  await push(i.id, 'alert', { text, pci: true })
}

// v9: one placeholder line per pause instead of what was said
async function pciPlaceholder(iid: string, speaker: string) {
  const { data: last } = await admin.from('cx_transcript').select('text').eq('interaction_id', iid).order('id', { ascending: false }).limit(1).maybeSingle()
  if (last?.text === PCI_LINE) return
  const { data: ph } = await admin.from('cx_transcript').insert({ interaction_id: iid, speaker, text: PCI_LINE }).select('id').single()
  later(push(iid, 'line', { id: ph?.id, speaker, text: PCI_LINE, at: new Date().toISOString() }))
}

async function authed(req: Request, iid: string) {
  const sec = (await admin.from('integration_secrets').select('value').eq('key', 'cx_internal_secret').maybeSingle()).data?.value
  if (sec && req.headers.get('x-cx-secret') === sec) return 'secret'
  const userClient = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } })
  const { data: ok } = await userClient.rpc('cx_can_see', { p_interaction: iid })
  return ok ? 'user' : null
}

// v12: words the transcriber should expect (brand, location, garage-door terms)
async function hintsFor(iid: string) {
  const { data: i } = await admin.from('cx_interactions').select('brand, line_id, campaign_id').eq('id', iid).maybeSingle()
  const [lineR, campR] = await Promise.all([
    i?.line_id ? admin.from('inbound_lines').select('brand, location').eq('id', i.line_id).maybeSingle() : Promise.resolve({ data: null }),
    i?.campaign_id ? admin.from('dial_campaigns').select('brand').eq('id', i.campaign_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const brand = i?.brand || (lineR.data as any)?.brand || (campR.data as any)?.brand || ''
  const list = [brand, (lineR.data as any)?.location, brand.split(' ')[0], 'garage door', 'opener', 'torsion spring', 'extension spring', 'cable', 'roller', 'track', 'tune-up', 'technician', 'service call', 'LiftMaster', 'Chamberlain', 'Genie']
  return [...new Set(list.map((x: any) => String(x || '').trim()).filter(Boolean))].join(',').slice(0, 500)
}

// v14: one path for every transcribed line, whether it came from Twilio's transcription or Deepgram (cx-stream)
async function processLine(iid: string, speaker: string, text: string, isFinal: boolean) {
  const { card, words: cardWords } = pciCheck(text)

  if (!isFinal) {
    // word-by-word: show it now, and let the coach react before the caller even finishes
    const i = (await admin.from('cx_interactions').select('*').eq('id', iid).maybeSingle()).data
    if (!i) return
    if (card || cardWords) await pciPause(i, card)
    // v9: nothing is shown or sent to the AI while the recording is paused (or when a card number is heard)
    if (i.recording_paused || card) return
    later(push(iid, 'partial', { speaker, text: mask(text).slice(0, 600) }))
    if (speaker === 'customer') later(quickRebuttal(i, text))
    if (speaker === 'customer' && text.split(/\s+/).length >= 5) await maybeAssist(i, { speaker, text: mask(text) })
    return
  }

  const i = (await admin.from('cx_interactions').select('*').eq('id', iid).maybeSingle()).data
  if (!i) return
  // v9: while paused (or when a card number is heard) nothing said is kept; one placeholder line per pause
  if (i.recording_paused || card) {
    if (!i.recording_paused) await pciPause(i, card)
    // resume once card talk is over (no card words/digits for this line, 25s+ after an automatic pause)
    let resumed = false
    if (i.recording_paused && !card && !cardWords && i.recording_sid && i.conf_sid && i.pending?.pci_paused_at && Date.now() - new Date(i.pending.pci_paused_at).getTime() > 25000) {
      const r = await tw(`/Conferences/${i.conf_sid}/Recordings/${i.recording_sid}.json`, { Status: 'in-progress' })
      if (r.ok) {
        await admin.from('cx_interactions').update({ recording_paused: false, pending: { ...(i.pending || {}), pci_paused_at: null, pci_resume_at: null } }).eq('id', iid)
        await admin.from('cx_events').insert({ interaction_id: iid, action: 'recording_resumed', detail: { auto: true, reason: 'card_talk_over' } })
        i.recording_paused = false; resumed = true
      }
    }
    if (!resumed) { await pciPlaceholder(iid, speaker); return }
  }

  // v12: the other side's words bleeding into this track (speakerphone, Zoom) — keep the first copy only
  if (await isEcho(iid, speaker, mask(text))) return

  const insR = await admin.from('cx_transcript').insert({ interaction_id: iid, speaker, text: mask(text).slice(0, 2000) }).select('id').single()
  later(push(iid, 'line', { id: insR.data?.id, speaker, text: mask(text).slice(0, 2000), at: new Date().toISOString() }))
  // 7: the CSR said (roughly) the suggested line
  if (speaker === 'agent' && i.pending?.last_say && i.pending?.last_say_id && i.pending?.credited !== i.pending.last_say_id && followed(text, i.pending.last_say)) {
    await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { credited: i.pending.last_say_id }, p_followed: 1 })
    i.pending = { ...(i.pending || {}), credited: i.pending.last_say_id }
  }
  if (speaker === 'customer') later(quickRebuttal(i, text))
  // v10: a new suggestion only after the caller says something (the CSR's own lines don't reshuffle the card)
  if (speaker === 'customer') await maybeAssist(i, null)
  maybeDetails(i)
  if (cardWords) await pciPause(i, false)
}

// ---------- v14: Deepgram direct through a Twilio Media Stream (cx-stream) ----------
async function streamOn(i: any) {
  if (Deno.env.get('CX_STREAM_STT') === 'all') return true
  const [l, c] = await Promise.all([
    i?.line_id ? admin.from('inbound_lines').select('cx').eq('id', i.line_id).maybeSingle() : Promise.resolve({ data: null }),
    i?.campaign_id ? admin.from('dial_campaigns').select('cx').eq('id', i.campaign_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  return !!((l.data as any)?.cx?.stream_stt || (c.data as any)?.cx?.stream_stt)
}
async function streamToken(iid: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('cx-stream:' + iid)))
  return [...mac].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}
async function startStream(iid: string, callSid: string) {
  const sec = (await admin.from('integration_secrets').select('value').eq('key', 'cx_internal_secret').maybeSingle()).data?.value
  if (!sec || !callSid) return false
  const { data: i } = await admin.from('cx_interactions').select('pending').eq('id', iid).maybeSingle()
  const n = Number(i?.pending?.stream_n || 0) + 1
  if (n > 30) return false
  let hints = ''; try { hints = await hintsFor(iid) } catch { /* */ }
  const r = await tw(`/Calls/${callSid}/Streams.json`, {
    Url: `${SUPABASE_URL.replace(/^http/, 'ws')}/functions/v1/cx-stream`, Track: 'both_tracks', Name: `cx_${iid.slice(0, 8)}_s${n}`,
    StatusCallback: `${PUBLIC_URL}?i=${iid}&action=stream_status`, StatusCallbackMethod: 'POST',
    'Parameter1.Name': 'i', 'Parameter1.Value': iid, 'Parameter2.Name': 't', 'Parameter2.Value': await streamToken(iid, sec),
    'Parameter3.Name': 'h', 'Parameter3.Value': hints.slice(0, 400),
  })
  await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { stream_sid: r.json?.sid || null, stream_call_sid: callSid, stream_n: n, stt: 'deepgram_direct' } })
  await admin.from('cx_interactions').update({ transcribing: r.ok }).eq('id', iid)
  return r.ok
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const u = new URL(req.url)
  const iid = u.searchParams.get('i') || ''
  const action = u.searchParams.get('action') || ''
  if (!UUID.test(iid)) return json({ error: 'bad interaction' }, 400)

  if (action === 'wrap') {
    const sec = (await admin.from('integration_secrets').select('value').eq('key', 'cx_internal_secret').maybeSingle()).data?.value
    if (!sec || req.headers.get('x-cx-secret') !== sec) return new Response('Forbidden', { status: 403 })
    later(runWrap(iid))
    return json({ ok: true })
  }
  if (action === 'dg' || action === 'stream_rotate') {
    const sec = (await admin.from('integration_secrets').select('value').eq('key', 'cx_internal_secret').maybeSingle()).data?.value
    if (!sec || req.headers.get('x-cx-secret') !== sec) return new Response('Forbidden', { status: 403 })
    let b: any = {}; try { b = await req.json() } catch { /* */ }
    if (action === 'stream_rotate') return json({ ok: await startStream(iid, String(b.call_sid || '')) })
    const text = String(b.text || '').trim()
    if (text && ['customer', 'agent'].includes(b.speaker)) await processLine(iid, b.speaker, text, !!b.final)
    return json({ ok: true })
  }
  if (action === 'assist' || action === 'wrap_now' || action === 'ask') {
    const who = await authed(req, iid)
    if (!who) return json({ error: 'Not allowed' }, 403)
    if (action === 'wrap_now') return json({ ok: true, wrap: await runWrap(iid, true) })
    if (action === 'ask') {
      let b: any = {}; try { b = await req.json() } catch { /* */ }
      const q = String(b.q || '').trim()
      if (!q) return json({ error: 'Type a question.' }, 400)
      const i = (await admin.from('cx_interactions').select('*').eq('id', iid).maybeSingle()).data
      if (!i) return json({ error: 'Call not found.' }, 404)
      return json({ ok: true, ...(await runAsk(i, q)) })
    }
    await runAssist(iid, who === 'secret')
    return json({ ok: true })
  }

  // ----- Twilio real-time transcription callback -----
  const params = new URLSearchParams(await req.text())
  if (!(await validSignature(req, PUBLIC_URL + u.search, params))) return new Response('Forbidden', { status: 403 })
  if (params.get('AccountSid') !== SID()) return new Response('Forbidden', { status: 403 })
  const ev = params.get('TranscriptionEvent') || ''
  const tsid = params.get('TranscriptionSid') || ''

  if (action === 'stream_status') {
    // a stream that stopped while the call is still up (not one we rotated out) → start a new one
    const sev = params.get('StreamEvent') || ''
    if (sev === 'stream-stopped' || sev === 'stream-error') {
      const { data: i } = await admin.from('cx_interactions').select('status, pending').eq('id', iid).maybeSingle()
      const callSid = i?.pending?.stream_call_sid || params.get('CallSid') || ''
      if (i && params.get('StreamSid') === i.pending?.stream_sid && ['connected', 'held'].includes(i.status) && callSid) {
        later((async () => {
          const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID()}/Calls/${callSid}.json`, { headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`) } })
          const c = await res.json().catch(() => null)
          if (c?.status === 'in-progress') await startStream(iid, callSid)
          else await admin.from('cx_interactions').update({ transcribing: false }).eq('id', iid)
        })())
      }
    }
    return new Response('ok')
  }

  if (ev === 'transcription-started') {
    // 1: swap the call's first transcription for one with partial results (word-by-word), once per call
    const i = (await admin.from('cx_interactions').select('id, pending, line_id, campaign_id').eq('id', iid).maybeSingle()).data
    const callSid = params.get('CallSid') || ''
    if (!i || !callSid) return new Response('ok')
    // v14: Deepgram direct for this line → stop Twilio's transcription and stream the audio instead
    if (i.pending?.stream_sid || await streamOn(i)) {
      later((async () => {
        await tw(`/Calls/${callSid}/Transcriptions/${tsid}.json`, { Status: 'stopped' })
        if (!i.pending?.stream_sid) {
          await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { partial_swap: true } })
          const ok = await startStream(iid, callSid)
          if (!ok) {
            // fall back to Twilio's word-by-word transcription so the call still gets assist
            const base = { StatusCallbackUrl: `${PUBLIC_URL}?i=${iid}`, StatusCallbackMethod: 'POST', Track: 'both_tracks', LanguageCode: 'en-US', PartialResults: 'true', Name: `cx_${iid}_live` }
            const r = await tw(`/Calls/${callSid}/Transcriptions.json`, { ...base, TranscriptionEngine: 'deepgram', SpeechModel: 'nova-3' })
            await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { partial_tsid: r.json?.sid || null, stt: 'twilio_fallback' } })
            await admin.from('cx_interactions').update({ transcribing: r.ok, transcription_sid: r.json?.sid || null }).eq('id', iid)
          }
        }
      })())
      return new Response('ok')
    }
    if (i.pending?.partial_tsid === tsid || i.pending?.partial_swap) { await admin.from('cx_interactions').update({ transcribing: true }).eq('id', iid); return new Response('ok') }
    await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { partial_swap: true } })
    later((async () => {
      await tw(`/Calls/${callSid}/Transcriptions/${tsid}.json`, { Status: 'stopped' })
      const base = { StatusCallbackUrl: `${PUBLIC_URL}?i=${iid}`, StatusCallbackMethod: 'POST', Track: 'both_tracks', LanguageCode: 'en-US', PartialResults: 'true', Name: `cx_${iid}_live` }
      let hints = ''; try { hints = await hintsFor(iid) } catch { /* */ }
      let r = hints ? await tw(`/Calls/${callSid}/Transcriptions.json`, { ...base, TranscriptionEngine: 'deepgram', SpeechModel: 'nova-3', Hints: hints }) : { ok: false, json: null }
      if (!r.ok) r = await tw(`/Calls/${callSid}/Transcriptions.json`, { ...base, TranscriptionEngine: 'deepgram', SpeechModel: 'nova-3' })
      if (!r.ok) r = await tw(`/Calls/${callSid}/Transcriptions.json`, { ...base, TranscriptionEngine: 'google', SpeechModel: 'telephony', ...(hints ? { Hints: hints } : {}) })
      if (!r.ok) r = await tw(`/Calls/${callSid}/Transcriptions.json`, { ...base, TranscriptionEngine: 'google', SpeechModel: 'telephony' })
      if (!r.ok) r = await tw(`/Calls/${callSid}/Transcriptions.json`, { ...base, PartialResults: 'false', TranscriptionEngine: 'deepgram', SpeechModel: 'nova-3' })
      await admin.rpc('cx_pending_merge', { p_id: iid, p_patch: { partial_tsid: r.json?.sid || null, hints: !!hints } })
      await admin.from('cx_interactions').update({ transcribing: r.ok, transcription_sid: r.json?.sid || null }).eq('id', iid)
    })())
    return new Response('ok')
  }
  if (ev === 'transcription-stopped' || ev === 'transcription-error') {
    // ignore the stop of the transcription we swapped out
    const { data: i } = await admin.from('cx_interactions').select('transcription_sid, pending').eq('id', iid).maybeSingle()
    if (i && !i.pending?.stream_sid && (!tsid || tsid === i.transcription_sid || (i.pending?.partial_tsid && tsid === i.pending.partial_tsid))) await admin.from('cx_interactions').update({ transcribing: false }).eq('id', iid)
    return new Response('ok')
  }
  if (ev !== 'transcription-content') return new Response('ok')
  let text = ''
  try { text = String(JSON.parse(params.get('TranscriptionData') || '{}').transcript || '').trim() } catch { /* */ }
  if (!text) return new Response('ok')
  const speaker = params.get('Track') === 'inbound_track' ? 'customer' : 'agent'
  await processLine(iid, speaker, text, params.get('Final') !== 'false')
  return new Response('ok')
})
