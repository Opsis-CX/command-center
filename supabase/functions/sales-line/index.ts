// ============================================================
//  SUPABASE EDGE FUNCTION: sales-line   (Twilio webhooks — no JWT, Twilio-signed)
//  12/30/2026 (Becky): Tiffany's direct line + "ring Tiffany first, Becky second" for New business.
//
//  1. DIRECT LINES   inbound_lines.direct_profile_id = the person. Rings their Command Center when they're Ready
//     (?step=dafter when nobody picks up) → personal voicemail (dvm / dvmtr) → notification + email with the audio.
//     cx.vm_greeting is the voicemail greeting. No menu, no AI assistant, no call recording.
//  2. MAIN LINE      The business line's webhook points here. Everything is passed straight to voice-inbound (which
//     still owns the greeting, menu, AI assistant, hours and logging) with one change: for the sales queue, people ring
//     in order of inbound_queue_members.priority instead of all at once (?step=next moves to the next person).
//     If voice-inbound can't be reached from here, Twilio is redirected to it directly.
//     To undo: point the number's "A call comes in" webhook back at voice-inbound.
//
//  Deal logging and the "Call back …" task come from the database trigger trg_sales_call_followup on inbound_calls.
//  Admin (x-cx-secret): { action: 'wire', number, url, status } sets a number's webhooks; { action: 'testcall', from, to, say }.
//  SECRETS: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN; integration_secrets elevenlabs_api_key, portal_gmail_*, cx_internal_secret
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SELF = `${SUPABASE_URL}/functions/v1/sales-line`
const MAIN = `${SUPABASE_URL}/functions/v1/voice-inbound`
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const SID = () => (Deno.env.get('TWILIO_ACCOUNT_SID') || '').trim()
const TOKEN = () => (Deno.env.get('TWILIO_AUTH_TOKEN') || '').trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ENDED = ['completed', 'busy', 'failed', 'no-answer', 'canceled']
const now = () => new Date().toISOString()
const xml = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const raw = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/xml' } })
const twiml = (body: string) => raw(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`)
const self = (q: Record<string, string>) => SELF + '?' + new URLSearchParams(q).toString()
const main = (q: Record<string, string>) => MAIN + '?' + new URLSearchParams(q).toString()
function e164(v: string | null | undefined) {
  const d = String(v ?? '').replace(/\D/g, '')
  const ten = d.length === 10 ? d : d.length === 11 && d[0] === '1' ? d.slice(1) : ''
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? '+1' + ten : null
}

// ---------- Twilio ----------
async function sign(fullUrl: string, params: URLSearchParams) {
  let data = fullUrl
  for (const k of [...new Set([...params.keys()])].sort()) for (const v of params.getAll(k)) data += k + v
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(TOKEN()), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  let s = ''
  new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))).forEach(b => { s += String.fromCharCode(b) })
  return btoa(s)
}
function same(a: string, b: string) {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
async function tw(path: string, params: Record<string, string> | null = null, method = 'GET') {
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID()}${path}`, {
    method, headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? new URLSearchParams(params) : undefined,
  })
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) }
}

// ---------- voice (ElevenLabs, saved after the first use; Polly if it fails) ----------
async function speak(voice: string, text: string) {
  const polly = `<Say voice="${/^Polly\./.test(voice) ? voice : 'Polly.Joanna-Neural'}">${xml(text)}</Say>`
  if (!/^[A-Za-z0-9]{16,32}$/.test(voice)) return polly
  try {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(voice + '|' + text)))
    const path = `${voice}/${[...h].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 40)}.mp3`
    const bucket = admin.storage.from('inbound-tts')
    let { data } = await bucket.createSignedUrl(path, 3600)
    if (!data?.signedUrl) {
      const key = (await admin.from('integration_secrets').select('value').eq('key', 'elevenlabs_api_key').maybeSingle()).data?.value
      if (!key) return polly
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_22050_32`, {
        method: 'POST', signal: AbortSignal.timeout(6000), headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5', voice_settings: { stability: 0.6, similarity_boost: 0.75, speed: 1 } }),
      })
      if (!r.ok) { console.error('sales-line: elevenlabs', r.status); return polly }
      const up = await bucket.upload(path, new Uint8Array(await r.arrayBuffer()), { contentType: 'audio/mpeg', upsert: true })
      if (up.error) return polly
      data = (await bucket.createSignedUrl(path, 3600)).data
    }
    return data?.signedUrl ? `<Play>${xml(data.signedUrl)}</Play>` : polly
  } catch (e) { console.error('sales-line: speak', String(e)); return polly }
}

// ---------- shared ----------
const loadCall = async (id: string | null) => (id && UUID.test(id) ? (await admin.from('inbound_calls').select('*').eq('id', id).maybeSingle()).data : null)
const loadLine = async (id: string) => (await admin.from('inbound_lines').select('*').eq('id', id).maybeSingle()).data
async function patch(id: string, p: Record<string, unknown>) {
  const { error } = await admin.from('inbound_calls').update(p).eq('id', id)
  if (error) console.error('sales-line: inbound_calls', error.message)
}
// Same "can take a call" rule as voice-inbound.
async function readyOf(ids: string[]) {
  if (!ids.length) return [] as string[]
  const { data } = await admin.from('dialer_agent_state').select('profile_id, state, inbound_ready, since').in('profile_id', ids)
  const ago = (t: string) => Date.now() - new Date(t || 0).getTime()
  const ok = new Set((data || []).filter((s: any) => s.inbound_ready && (s.state === 'ready' || (s.state === 'wrap' && ago(s.since) > 120_000) || (s.state === 'on_call' && ago(s.since) > 14_400_000))).map((s: any) => s.profile_id))
  return ids.filter(id => ok.has(id))
}
function callerName(m: any) {
  if (!m?.name) return 'New caller'
  return m.type === 'team' ? `${m.name} (team)` : m.type === 'applicant' ? `${m.name} (applicant)` : m.name
}
function clientXml(uid: string, call: any, line: any, label: string) {
  return `<Client statusCallbackEvent="answered" statusCallback="${xml(main({ step: 'who', c: call.id, u: uid }))}" statusCallbackMethod="POST">` +
    `<Identity>u_${uid.replace(/-/g, '_')}</Identity><Parameter name="inboundId" value="${xml(call.id)}"/>` +
    `<Parameter name="callerName" value="${xml(callerName(call.caller_match))}"/><Parameter name="queueLabel" value="${xml(label)}"/>` +
    `<Parameter name="lineName" value="${xml(line.name)}"/></Client>`
}
async function wrapUp(callId: string) {
  const c = await loadCall(callId)
  if (c?.answered_by && !c.dispositioned_at) await admin.from('dialer_agent_state').update({ state: 'wrap', since: now() }).eq('profile_id', c.answered_by).eq('state', 'on_call')
}

// ---------- main line: hand over to voice-inbound ----------
async function forward(search: string, params: URLSearchParams): Promise<string | null> {
  try {
    const r = await fetch(MAIN + search, {
      method: 'POST', signal: AbortSignal.timeout(11000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': await sign(MAIN + search, params) }, body: params.toString(),
    })
    if (!r.ok) { console.error('sales-line: voice-inbound', r.status, search); return null }
    return await r.text()
  } catch (e) { console.error('sales-line: forward', String(e)); return null }
}
const straightToMain = (search: string) => twiml(`<Redirect method="POST">${xml(MAIN + search)}</Redirect>`)
// The menu's answer comes back here so we can order the sales ring.
const catchMenu = (body: string) => body.split(`${MAIN}?step=menu`).join(`${SELF}?step=menu`)
async function salesPeople(lineId: string): Promise<{ id: string, p: number }[]> {
  const { data } = await admin.from('inbound_queue_members').select('profile_id, priority').eq('line_id', lineId).eq('queue', 'sales').order('priority')
  return (data || []).map((m: any) => ({ id: m.profile_id, p: m.priority ?? 0 }))
}
// First group of ready people whose priority is above `after`, and whether anyone comes after them.
async function nextGroup(lineId: string, after: number) {
  const all = await salesPeople(lineId)
  const ready = new Set(await readyOf(all.map(x => x.id)))
  const left = all.filter(x => x.p > after && ready.has(x.id))
  if (!left.length) return null
  const p = left[0].p
  return { ids: left.filter(x => x.p === p).map(x => x.id), p, more: all.some(x => x.p > p) }
}

// ---------- direct line: voicemail, alerts ----------
async function toVoicemail(call: any, line: any) {
  await patch(call.id, { status: 'ai', ai_fields: { ...(call.ai_fields || {}), voicemail: true } })
  const greeting = line.cx?.vm_greeting || `You've reached ${line.name}. Please leave a message after the tone.`
  return twiml(await speak(line.ai_voice, greeting) +
    `<Record maxLength="120" playBeep="true" timeout="5" transcribe="true" transcribeCallback="${xml(self({ step: 'dvmtr', c: call.id }))}" action="${xml(self({ step: 'dvm', c: call.id }))}" method="POST"/><Hangup/>`)
}
// Closes the call as missed (once). The database trigger logs it to the lead and creates the follow-up task.
async function missed(callId: string, extra: Record<string, unknown> = {}) {
  const { data } = await admin.from('inbound_calls').update({ status: 'missed', ended_at: now(), notified: true, ...extra }).eq('id', callId).eq('notified', false).select('id')
  return data?.length ? await loadCall(callId) : null
}
async function describe(call: any) {
  const { data: dealId } = await admin.rpc('sales_find_deal', { p_phone: call.from_e164 })
  const d = dealId ? (await admin.from('deals').select('organization, contact_person').eq('id', dealId).maybeSingle()).data : null
  const p = call.from_e164 ? call.from_e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : 'No caller ID'
  return { who: d ? [d.contact_person, d.organization].filter(Boolean).join(', ') : call.caller_match?.name || p, phone: p }
}
async function alertOwner(call: any, line: any, title: string, body: string, audio?: Uint8Array | null) {
  const { data: p } = await admin.from('profiles').select('email').eq('id', line.direct_profile_id).maybeSingle()
  const link = call.task_id ? `/projects?task=${call.task_id}` : '/sales'
  if (!call.ai_fields?.bell) {
    await admin.from('notifications').insert({ recipient_id: line.direct_profile_id, type: 'inbound_call', title, body: body.slice(0, 500), link, actor_name: 'Opsis CX phone line' })
  }
  if (!p?.email) return
  const { data: sec } = await admin.from('integration_secrets').select('key, value').in('key', ['portal_gmail_user', 'portal_gmail_app_pass'])
  const s: Record<string, string> = Object.fromEntries((sec || []).map((r: any) => [r.key, r.value]))
  if (!s.portal_gmail_user || !s.portal_gmail_app_pass) return
  try {
    const c = new SMTPClient({ connection: { hostname: 'smtp.gmail.com', port: 465, tls: true, auth: { username: s.portal_gmail_user, password: s.portal_gmail_app_pass } } })
    await c.send({
      from: `Opsis CX phone line <${s.portal_gmail_user}>`, to: p.email, subject: title,
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6"><p>${xml(body).replace(/\n/g, '<br>')}</p><p><a href="https://app.opsiscx.com${link}">Open the follow-up in Command Center</a></p></div>`,
      attachments: audio ? [{ filename: 'voicemail.mp3', content: audio, contentType: 'audio/mpeg', encoding: 'binary' }] : undefined,
    })
    await c.close()
  } catch (e) { console.error('sales-line: email', String(e)) }
}
async function recording(sid: string) {
  if (!/^RE[0-9a-f]{32}$/i.test(sid)) return null
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID()}/Recordings/${sid}.mp3`, { headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`) } })
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
}

// ---------- admin ----------
async function adminAction(req: Request) {
  const sec = (await admin.from('integration_secrets').select('value').eq('key', 'cx_internal_secret').maybeSingle()).data?.value
  if (!sec || !same(req.headers.get('x-cx-secret') || '', sec)) return new Response('Forbidden', { status: 403 })
  const b = await req.json().catch(() => ({}))
  const out = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } })
  const num = e164(b.number)
  if (b.action === 'wire' && num) {
    const okUrl = (u: string) => u.startsWith(SELF) || u.startsWith(MAIN)
    if (!okUrl(String(b.url)) || !okUrl(String(b.status))) return out({ ok: false, err: 'bad url' })
    const n = (await tw(`/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(num)}`)).json?.incoming_phone_numbers?.[0]
    if (!n) return out({ ok: false, err: 'number not found' })
    const r = await tw(`/IncomingPhoneNumbers/${n.sid}.json`, { VoiceUrl: b.url, VoiceMethod: 'POST', StatusCallback: b.status, StatusCallbackMethod: 'POST', ...(b.fallback ? { VoiceFallbackUrl: b.fallback, VoiceFallbackMethod: 'POST' } : {}) }, 'POST')
    return out({ ok: r.ok, before: { voice_url: n.voice_url, status: n.status_callback, fallback: n.voice_fallback_url }, now: r.json?.voice_url, status: r.json?.status_callback, fallback: r.json?.voice_fallback_url })
  }
  // calls one of OUR OWN lines and says something, to test voicemail end to end
  if (b.action === 'testcall') {
    const from = e164(b.from), to = e164(b.to)
    const { data: ours } = await admin.from('inbound_lines').select('twilio_number').in('twilio_number', [from, to].filter(Boolean) as string[])
    if (!from || !to || (ours || []).length !== 2) return out({ ok: false, err: 'both must be our lines' })
    const r = await tw('/Calls.json', { From: from, To: to, Twiml: `<Response><Pause length="${Math.min(40, Number(b.wait) || 12)}"/>${b.say ? `<Say>${xml(b.say)}</Say>` : ''}<Pause length="2"/></Response>` }, 'POST')
    return out({ ok: r.ok, sid: r.json?.sid, err: r.ok ? null : r.json?.message })
  }
  return out({ ok: false, err: 'unknown action' })
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  if (req.headers.get('x-cx-secret')) return adminAction(req)
  const u = new URL(req.url)
  const params = new URLSearchParams(await req.text())
  if (!TOKEN() || !same(req.headers.get('X-Twilio-Signature') || '', await sign(SELF + u.search, params)) || params.get('AccountSid') !== SID()) {
    console.error('sales-line: bad signature', u.search); return new Response('Forbidden', { status: 403 })
  }
  const step = u.searchParams.get('step') || ''
  const cid = u.searchParams.get('c')
  try {
    // ===== a call comes in =====
    if (!step) {
      const to = e164(params.get('To') || params.get('Called'))
      const { data: line } = await admin.from('inbound_lines').select('*').eq('active', true).eq('twilio_number', to || '').maybeSingle()
      if (!line?.direct_profile_id) {
        const body = await forward('', params)
        return body ? raw(catchMenu(body)) : straightToMain('')
      }
      const from = e164(params.get('From'))
      let { data: match } = from ? await admin.rpc('inbound_lookup_caller', { p_phone: from }) : { data: null }
      if (from && (!match || match.type === 'unknown')) {
        const { data: dealId } = await admin.rpc('sales_find_deal', { p_phone: from })
        const d = dealId ? (await admin.from('deals').select('organization, contact_person').eq('id', dealId).maybeSingle()).data : null
        if (d) match = { type: 'lead', name: [d.contact_person, d.organization].filter(Boolean).join(', '), deal_id: dealId }
      }
      const { data: call, error } = await admin.from('inbound_calls').upsert({
        line_id: line.id, call_sid: params.get('CallSid'), from_e164: from, caller_match: match || { type: 'unknown' }, status: 'ringing', queue: 'direct', menu_choice: 'Direct line',
      }, { onConflict: 'call_sid' }).select('*').single()
      if (error || !call) throw new Error(error?.message || 'no call row')
      const [uid] = await readyOf([line.direct_profile_id])
      if (!uid) return toVoicemail(call, line)
      return twiml(`<Dial timeout="${Number(line.ring_seconds) || 25}" answerOnBridge="true" action="${xml(self({ step: 'dafter', c: call.id }))}" method="POST">${clientXml(uid, call, line, 'Direct line')}</Dial>`)
    }

    // ===== main line =====
    if (step === 'menu') {
      const body = await forward(u.search, params)
      if (!body) return straightToMain(u.search)
      const call = body.includes('<Dial') ? await loadCall(cid) : null
      if (call?.queue !== 'sales') return raw(catchMenu(body))
      const g = await nextGroup(call.line_id, -1e9)
      const line = g?.more ? await loadLine(call.line_id) : null
      if (!g || !line) return raw(body)   // one group only: ring exactly as voice-inbound set it up
      return raw(body
        .replace(/<Client[\s\S]*<\/Client>/, g.ids.map(id => clientXml(id, call, line, call.menu_choice || 'New business')).join(''))
        .replace(xml(main({ step: 'after', c: call.id })), xml(self({ step: 'next', c: call.id, p: String(g.p) }))))
    }
    if (step === 'next') {
      const call = await loadCall(cid)
      const after = '?' + new URLSearchParams({ step: 'after', c: cid || '' }).toString()
      const ds = params.get('DialCallStatus') || ''
      const gone = params.get('CallStatus') === 'completed'   // the caller hung up
      const p = Number(u.searchParams.get('p') || 0)
      const line = call && !gone && !['completed', 'answered'].includes(ds) ? await loadLine(call.line_id) : null
      const g = line ? await nextGroup(call.line_id, p) : null
      if (g && line) {
        const action = g.more ? self({ step: 'next', c: call.id, p: String(g.p) }) : main({ step: 'after', c: call.id })
        const rec = line.record_calls ? ` record="record-from-answer-dual" recordingStatusCallback="${xml(main({ step: 'rec', c: call.id }))}" recordingStatusCallbackMethod="POST"` : ''
        return twiml(`<Dial timeout="${Number(line.ring_seconds) || 25}" answerOnBridge="true" action="${xml(action)}" method="POST"${rec}>${g.ids.map(id => clientXml(id, call, line, call.menu_choice || 'New business')).join('')}</Dial>`)
      }
      if (gone && !['completed', 'answered'].includes(ds)) return twiml('<Hangup/>')
      const body = await forward(after, params)
      return body ? raw(body) : straightToMain(after)
    }

    // ===== direct line =====
    if (step === 'status') {
      if (!ENDED.includes(params.get('CallStatus') || '')) return new Response('ok')
      const { data: c0 } = await admin.from('inbound_calls').select('*').eq('call_sid', params.get('CallSid') || '').maybeSingle()
      if (!c0) return new Response('ok')
      if (c0.answered_by) { await patch(c0.id, { status: 'completed', ended_at: now() }); await wrapUp(c0.id); return new Response('ok') }
      if (c0.status === 'ai') await new Promise(r => setTimeout(r, 6000))   // the voicemail itself may still be arriving
      const done = await missed(c0.id, { ai_summary: 'Hung up without leaving a message.' })
      const line = done ? await loadLine(done.line_id) : null
      if (done && line) { const w = await describe(done); await alertOwner(done, line, `Missed call: ${w.who}`, `${w.who}\n${w.phone}\nNo message left.`) }
      return new Response('ok')
    }
    const call = await loadCall(cid)
    const line = call ? await loadLine(call.line_id) : null
    if (!call || !line?.direct_profile_id) return twiml('<Hangup/>')
    if (step === 'dafter') {
      const ds = params.get('DialCallStatus') || ''
      if (['completed', 'answered'].includes(ds)) {
        await patch(call.id, { status: 'completed', ended_at: now(), talk_seconds: Number(params.get('DialCallDuration') || 0), answered_at: call.answered_at || now(), answered_by: call.answered_by || line.direct_profile_id })
        await wrapUp(call.id)
        return twiml('<Hangup/>')
      }
      if (params.get('CallStatus') === 'completed') return twiml('<Hangup/>')
      return toVoicemail(call, line)
    }
    if (step === 'dvm') {
      const secs = Number(params.get('RecordingDuration') || 0)
      if (secs < 2) return twiml('<Hangup/>')   // nothing said: the status step closes it as a missed call
      const done = await missed(call.id, { recording_url: params.get('RecordingUrl'), recording_sid: params.get('RecordingSid'), ai_done: true, ai_summary: `Left a ${secs}-second voicemail.` })
      if (done) {
        const w = await describe(done)
        await admin.from('notifications').insert({ recipient_id: line.direct_profile_id, type: 'inbound_call', title: `Voicemail: ${w.who}`, body: `${secs} seconds. The recording is on its way to your email.`, link: done.task_id ? `/projects?task=${done.task_id}` : '/sales', actor_name: 'Opsis CX phone line' })
        await patch(call.id, { ai_fields: { ...(done.ai_fields || {}), bell: true } })
      }
      return twiml('<Hangup/>')
    }
    if (step === 'dvmtr') {
      const text = (params.get('TranscriptionText') || '').trim().slice(0, 2000)
      const said = text ? `Voicemail: "${text}"` : 'Left a voicemail (it could not be transcribed).'
      if (text) {
        await patch(call.id, { ai_summary: said })
        if (call.task_id) {
          const { data: t } = await admin.from('tasks').select('notes').eq('id', call.task_id).maybeSingle()
          if (t) await admin.from('tasks').update({ notes: `${t.notes || ''}\n${said}` }).eq('id', call.task_id)
        }
      }
      const w = await describe(call)
      const audio = await recording(params.get('RecordingSid') || call.recording_sid || '').catch(() => null)
      await alertOwner(call, line, `Voicemail: ${w.who}`, `${w.who}\n${w.phone}\n\n${said}`, audio)
      return new Response('ok')
    }
    return twiml('<Hangup/>')
  } catch (e) {
    console.error('sales-line', step, String(e))
    if (['status', 'dvmtr'].includes(step)) return new Response('ok')
    return new Response('error', { status: 500 })   // Twilio then uses the number's backup route (voicemail)
  }
}
Deno.serve(handle)
