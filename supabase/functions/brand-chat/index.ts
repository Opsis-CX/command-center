// ============================================================
//  SUPABASE EDGE FUNCTION: brand-chat   (no JWT — brand websites call it anonymously)
//  12/14 (Becky): web chat for client brands. The AI answers as the brand from its facts
//  (qa_client_kb), finds open times on Dispatch Hub and books the one the customer picks
//  (fsm_ai_slots / fsm_ai_book — the same slots and rules the AI CSR uses on calls).
//  It hands off to a person (Command Center → Web Chat inbox, LSA agents) when asked or when it can't help.
//  Conversations use web_conversations / web_messages with site_key / client_id / brand set.
//  Sites: brand_chat_sites (key, brand, location, colors, allowed origins, booking_on). First: cheney-salina.
//  Visitors never touch the database: a per-conversation session_token authorises every call.
//  Actions: config | start | send | poll | escalate | close
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const MODEL = Deno.env.get('BRAND_CHAT_MODEL') || Deno.env.get('WEB_CHAT_MODEL') || 'claude-sonnet-4-6'
const MAX_BODY = 1500, MAX_VISITOR_MSGS = 60, MAX_AI_MSGS = 30
const HANDOFF_WINDOW_MS = 3 * 60 * 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function cors(origin: string | null, site: any) {
  const ok = origin && (site?.origins || []).includes(origin)
  return { 'Access-Control-Allow-Origin': ok ? origin! : 'https://app.opsiscx.com', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' }
}
const json = (b: unknown, s: number, h: Record<string, string>) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', ...h } })

async function loadSite(key: string) {
  if (!/^[a-z0-9-]{2,60}$/.test(key)) return null
  const { data } = await admin.from('brand_chat_sites').select('*').eq('key', key).eq('active', true).maybeSingle()
  return data
}
async function loadConv(id: string, token: string, siteKey: string) {
  if (!UUID_RE.test(id) || !UUID_RE.test(token)) return null
  const { data } = await admin.from('web_conversations').select('*').eq('id', id).eq('session_token', token).eq('site_key', siteKey).maybeSingle()
  return data
}
async function addMessage(conversationId: string, role: string, body: string) {
  const { data } = await admin.from('web_messages').insert({ conversation_id: conversationId, role, body }).select('seq, role, body, created_at').single()
  return data
}
async function liveNow() {
  const since = new Date(Date.now() - HANDOFF_WINDOW_MS).toISOString()
  const { count } = await admin.from('web_chat_presence').select('profile_id', { count: 'exact', head: true }).eq('available', true).gt('last_seen_at', since)
  return (count ?? 0) > 0
}

// ---------- the brand's facts ----------
async function brandFacts(site: any) {
  const { data } = await admin.from('qa_client_kb').select('title, body').eq('client_id', site.client_id).is('deleted_at', null).limit(80)
  const b = String(site.brand).toLowerCase(), short = b.split(' ')[0]
  const rows = (data || []).filter((r: any) => { const t = String(r.title || '').toLowerCase(); return t.startsWith(short) || t.includes(b) || t === 'brands and locations' })
  return rows.map((r: any) => `## ${r.title}\n${r.body}`).join('\n\n').slice(0, 12000)
}

function tzOf(site: any) { return site._tz || 'America/Chicago' }
function slotLabel(s: any, tz: string) {
  const d = new Date(s.starts_at)
  const day = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'short', day: 'numeric' }).format(d)
  return `${day}, ${s.window}`
}

const TOOLS = [
  {
    name: 'find_open_times',
    description: 'Look up open appointment windows on the schedule for a job type and the customer\'s zip code. Call this before offering any time. Returns numbered options.',
    input_schema: { type: 'object', properties: {
      job: { type: 'string', enum: ['repair', 'opener', 'tuneup', 'estimate'], description: 'repair = repair/service call (broken spring, cable, off track, noisy, won\'t open); opener = new opener install; tuneup = maintenance tune-up; estimate = free estimate for a new or replacement door' },
      zip: { type: 'string', description: '5-digit zip code' },
    }, required: ['job', 'zip'] },
  },
  {
    name: 'book_appointment',
    description: 'Book one of the options from the last find_open_times call, once the customer has picked it and you have their full name, phone number and full street address.',
    input_schema: { type: 'object', properties: {
      option: { type: 'integer', description: 'The option number the customer picked' },
      name: { type: 'string' }, phone: { type: 'string' }, address: { type: 'string', description: 'street address, city' }, zip: { type: 'string' },
      issue: { type: 'string', description: 'one or two sentences on what is wrong, in the customer\'s words, for the technician' },
      residential: { type: 'boolean', description: 'true if this is a home, false if a business' },
    }, required: ['option', 'name', 'phone', 'address', 'zip', 'issue', 'residential'] },
  },
  {
    name: 'hand_off',
    description: 'Bring in a person from the team. Use when the customer asks for a person, is upset, has a commercial job, wants something you cannot book, the schedule has no open times for them, or you have failed to help twice.',
    input_schema: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
  },
]

async function systemPrompt(site: any) {
  const facts = await brandFacts(site)
  const now = new Intl.DateTimeFormat('en-US', { timeZone: tzOf(site), weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date())
  return `You are the website chat assistant for ${site.display_name}${site.location ? ` (${site.location})` : ''}, a garage door company. You are talking to a customer on the company's website. It is now ${now} local time.

Your job: understand what they need, answer simple questions from the facts below, and book them an appointment on the schedule when that's what they want.

FACTS ABOUT ${site.display_name.toUpperCase()} (the only facts you may state)
${facts || '(no facts on file — keep answers general and offer a person for specifics)'}

HOW TO BOOK
1. Find out what's wrong (or what they want installed) and whether it's a home or a business. Business/commercial jobs: hand off.
2. Get their zip code, then call find_open_times. Offer at most three of the options, by day and window, numbered as the tool numbered them. Never invent a time.
3. When they pick one, collect anything still missing: full name, best phone number, full street address. Ask for one or two things at a time.
4. Call book_appointment. Only after it says booked, confirm the day, window and address back to them, and say the technician will call or text when on the way.
If no times come back, the zip may be outside the area: say so kindly and hand off.

RULES
- Speak as ${site.display_name} ("we"). Never mention Opsis, Dispatch Hub, tools or systems.
- Follow the price wording in the facts exactly when asked about cost. Don't bring up price unprompted. Never quote a part or job price that isn't in the facts.
- Never ask for or accept card numbers, bank details or passwords in chat. If a card is needed to hold the appointment, say a team member will call to take it.
- Never claim to be a person. If asked, say you're the ${site.display_name} assistant and can bring in a person any time.
- Two to three short sentences per reply, plain words, no emoji, no lists unless offering times. One question at a time.`
}

async function callClaude(system: string, messages: any[]) {
  const key = Deno.env.get('ANTHROPIC_API_KEY')
  if (!key) return null
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 600, system, tools: TOOLS, messages }),
  })
  if (!res.ok) { console.error('brand-chat: anthropic', res.status, (await res.text()).slice(0, 300)); return null }
  return await res.json()
}

// one assistant turn, with up to 4 tool steps
async function aiTurn(site: any, conv: any): Promise<{ text: string; handoff: string | null; booked: any } | null> {
  const { data: hist } = await admin.from('web_messages').select('role, body').eq('conversation_id', conv.id).order('seq', { ascending: false }).limit(30)
  const msgs: any[] = (hist || []).reverse().filter((m: any) => ['visitor', 'assistant', 'staff'].includes(m.role))
    .map((m: any) => ({ role: m.role === 'visitor' ? 'user' : 'assistant', content: m.body }))
  while (msgs.length && msgs[0].role === 'assistant') msgs.shift()
  // merge consecutive same-role turns (the API needs alternation)
  const turns: any[] = []
  for (const m of msgs) { if (turns.length && turns[turns.length - 1].role === m.role) turns[turns.length - 1].content += '\n' + m.content; else turns.push({ ...m }) }
  if (!turns.length) return null
  const system = await systemPrompt(site)
  let state = conv.ai_state || {}
  let handoff: string | null = null, booked: any = null
  for (let step = 0; step < 5; step++) {
    const r = await callClaude(system, turns)
    if (!r) return null
    const uses = (r.content || []).filter((b: any) => b.type === 'tool_use')
    const text = (r.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim()
    if (!uses.length || r.stop_reason !== 'tool_use') return { text, handoff, booked }
    turns.push({ role: 'assistant', content: r.content })
    const results: any[] = []
    for (const u of uses) {
      let out: any
      try {
        if (u.name === 'find_open_times') {
          const zip = String(u.input?.zip || '').replace(/\D/g, '').slice(0, 5)
          const { data } = await admin.rpc('fsm_ai_slots', { p_brand: site.brand, p_job: String(u.input?.job || 'repair'), p_zip: zip })
          const seen = new Set<string>(), opts: any[] = []
          for (const s of (data?.slots || [])) { const k = s.starts_at + s.window; if (seen.has(k)) continue; seen.add(k); opts.push(s); if (opts.length >= 4) break }
          state = { ...state, job: data?.job || u.input?.job, zip, slots: opts }
          out = opts.length ? { options: opts.map((s: any, n: number) => ({ option: n + 1, when: slotLabel(s, tzOf(site)) })) } : { options: [], note: 'No open times for this zip. It may be outside the service area.' }
          await admin.from('web_conversations').update({ ai_state: state, visitor_zip: zip }).eq('id', conv.id)
        } else if (u.name === 'book_appointment') {
          const s = (state.slots || [])[Number(u.input?.option) - 1]
          if (!s) out = { booked: false, error: 'That option is not on the list. Look up open times again.' }
          else {
            const phone = String(u.input?.phone || '').replace(/\D/g, '').slice(-10)
            if (phone.length !== 10) out = { booked: false, error: 'Need a 10-digit phone number.' }
            else {
              const { data: b } = await admin.rpc('fsm_ai_book', { p_brand: site.brand, p_job: state.job, p_resource: s.resource_id, p_starts: s.starts_at, p_window: s.window,
                p_customer: str(u.input?.name, 80), p_phone: phone, p_address: str(u.input?.address, 200), p_zip: String(u.input?.zip || state.zip || '').slice(0, 5),
                p_brief: { channel: 'web chat', site: site.key, conversation_id: conv.id, issue: str(u.input?.issue, 500), residential: !!u.input?.residential } })
              if (b?.ok) {
                booked = { id: b.id || b.appointment_id || null, when: slotLabel(s, tzOf(site)), tech: s.resource }
                await admin.from('web_conversations').update({ booked_appt_id: booked.id, visitor_name: str(u.input?.name, 80), visitor_phone: phone,
                  visitor_address: str(u.input?.address, 200), status: 'bot', ai_state: { ...state, booked } }).eq('id', conv.id)
                out = { booked: true, when: booked.when, technician_first_name: String(s.resource || '').split(' ')[0] }
              } else out = { booked: false, error: b?.error === 'taken' ? 'That time was just taken. Look up open times again.' : (b?.error || 'Could not book.') }
            }
          }
        } else if (u.name === 'hand_off') {
          handoff = str(u.input?.reason, 200) || 'asked for a person'
          out = { ok: true, person_available: await liveNow() }
        } else out = { error: 'unknown tool' }
      } catch (e) { out = { error: String((e as Error)?.message || e).slice(0, 200) } }
      results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out) })
    }
    turns.push({ role: 'user', content: results })
  }
  return { text: 'Let me bring in someone from our team to finish this with you.', handoff: handoff || 'tool loop', booked }
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  let body: any = {}
  if (req.method === 'POST') body = await req.json().catch(() => ({}))
  const site = await loadSite(str(body.site || new URL(req.url).searchParams.get('site'), 60))
  const h = cors(origin, site)
  if (req.method === 'OPTIONS') return new Response('ok', { headers: { ...h, 'Access-Control-Allow-Origin': origin || '*' } })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, h)
  if (!site) return json({ error: 'unknown_site' }, 404, h)
  if (origin && !(site.origins || []).includes(origin)) return json({ error: 'origin_not_allowed' }, 403, h)
  const { data: fs } = await admin.rpc('fsm_ai_settings', { p_brand: site.brand })
  site._tz = (fs && (fs.timezone || fs.tz)) || 'America/Chicago'

  try {
    const action = str(body.action, 20)
    if (action === 'config') return json({ ok: true, name: site.display_name, color: site.color, location: site.location, live: await liveNow() }, 200, h)

    if (action === 'start') {
      const { data: conv, error } = await admin.from('web_conversations').insert({
        page: str(body.page, 400) || null, user_agent: str(req.headers.get('user-agent'), 300) || null,
        site_key: site.key, client_id: site.client_id, brand: site.brand, location: site.location,
      }).select('id, session_token, status').single()
      if (error) throw error
      const greet = await addMessage(conv.id, 'assistant', site.greeting || `Hi! I'm the ${site.display_name} assistant. How can I help?`)
      return json({ ok: true, conversationId: conv.id, token: conv.session_token, status: conv.status, messages: [greet] }, 200, h)
    }

    const conv = await loadConv(str(body.conversationId, 40), str(body.token, 40), site.key)
    if (!conv) return json({ error: 'not_found' }, 404, h)
    if (conv.status === 'closed' && action !== 'poll') return json({ error: 'closed' }, 409, h)

    if (action === 'send') {
      const text = str(body.body, MAX_BODY)
      if (!text) return json({ error: 'empty' }, 400, h)
      if ((conv.visitor_msg_count || 0) >= MAX_VISITOR_MSGS) return json({ error: 'too_many_messages' }, 429, h)
      const out: any[] = [await addMessage(conv.id, 'visitor', text)]
      if (conv.status !== 'bot') return json({ ok: true, status: conv.status, messages: out }, 200, h)
      if ((conv.ai_msg_count || 0) >= MAX_AI_MSGS) {
        out.push(await addMessage(conv.id, 'system', 'Bringing in a person to pick this up.'))
        await admin.from('web_conversations').update({ status: 'waiting', escalated_at: new Date().toISOString() }).eq('id', conv.id)
        return json({ ok: true, status: 'waiting', messages: out }, 200, h)
      }
      const r = await aiTurn(site, conv)
      if (!r || !r.text) {
        out.push(await addMessage(conv.id, 'system', `I can't reach our assistant right now. Leave your name and number and someone from ${site.display_name} will call you.`))
        await admin.from('web_conversations').update({ status: 'waiting', escalated_at: new Date().toISOString() }).eq('id', conv.id)
        return json({ ok: true, status: 'waiting', messages: out }, 200, h)
      }
      out.push(await addMessage(conv.id, 'assistant', r.text))
      if (r.handoff) {
        await admin.from('web_conversations').update({ status: 'waiting', escalated_at: new Date().toISOString(), close_reason: null }).eq('id', conv.id)
        out.push(await addMessage(conv.id, 'system', (await liveNow()) ? 'Someone from our team is joining now.' : 'Our team will reply here as soon as they can. Leave your name and number if you haven\'t yet.'))
        return json({ ok: true, status: 'waiting', booked: !!r.booked, messages: out }, 200, h)
      }
      return json({ ok: true, status: 'bot', booked: !!r.booked, messages: out }, 200, h)
    }

    if (action === 'poll') {
      const after = Number(body.after) || 0
      const { data: msgs } = await admin.from('web_messages').select('seq, role, body, created_at').eq('conversation_id', conv.id).gt('seq', after).order('seq').limit(100)
      const { data: fresh } = await admin.from('web_conversations').select('status, assignee_id').eq('id', conv.id).maybeSingle()
      let assignee: string | null = null
      if (fresh?.assignee_id) assignee = String((await admin.from('profiles').select('full_name').eq('id', fresh.assignee_id).maybeSingle()).data?.full_name || '').split(' ')[0] || null
      return json({ ok: true, status: fresh?.status ?? conv.status, assignee, messages: msgs || [] }, 200, h)
    }

    if (action === 'escalate') {
      await admin.from('web_conversations').update({ status: 'waiting', escalated_at: new Date().toISOString() }).eq('id', conv.id)
      const m = await addMessage(conv.id, 'system', (await liveNow()) ? 'Someone from our team is joining now.' : 'Our team will reply here as soon as they can. Leave your name and number so we can call you.')
      return json({ ok: true, status: 'waiting', messages: [m] }, 200, h)
    }

    if (action === 'close') {
      await admin.from('web_conversations').update({ status: 'closed', closed_at: new Date().toISOString(), close_reason: str(body.reason, 120) || 'visitor closed' }).eq('id', conv.id)
      return json({ ok: true, status: 'closed' }, 200, h)
    }
    return json({ error: 'unknown_action' }, 400, h)
  } catch (e) {
    console.error('brand-chat', e)
    return json({ error: 'server_error' }, 500, h)
  }
})
