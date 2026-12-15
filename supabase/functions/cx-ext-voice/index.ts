// ============================================================
//  SUPABASE EDGE FUNCTION: cx-ext-voice   (Twilio webhooks — no JWT, Twilio-signed)
//  12/15 (Becky): extensions for GMs, sales, technicians, billing. Kept apart from cx-voice so the live CSR
//  engine isn't touched. cx-voice still handles the conference itself (participant-join / leave).
//
//  RING SETS  A transfer to a person or group rings every leg at once (computer + cell, every Available member).
//    legst      status of a leg: 'answered' (computer leg) → claim it, cancel the others;
//               'completed' with no answer → when the whole set has failed, the caller comes back off hold
//               (or goes back to the queue / ends, same as cx-voice's trst).
//    xscreen    a cell leg answered → "Press 1 to take it" so a personal voicemail can't grab the caller
//    xscreen2   pressed 1 → claim, cancel the others, join the conference
//  VOICEMAIL  xvm / xvmsave / xvmtr — the caller leaves a message for a person or group (cx_ext_voicemails)
//  CALL CUSTOMER  xbridge / xbridge2 / xbdone / xbst / xbrec — the person's own leg answered (cell: press 1)
//    → dial the customer with the brand's caller ID, both sides recorded (cx_ext_calls)
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const FN = `${SUPABASE_URL}/functions/v1`
const PUBLIC_URL = `${FN}/cx-ext-voice`
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const SID = () => (Deno.env.get('TWILIO_ACCOUNT_SID') || '').trim()
const TOKEN = () => (Deno.env.get('TWILIO_AUTH_TOKEN') || '').trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ENDED = ['completed', 'busy', 'failed', 'no-answer', 'canceled']
const twiml = (body: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, { headers: { 'Content-Type': 'text/xml' } })
const xml = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const url = (q: Record<string, string>) => PUBLIC_URL + '?' + new URLSearchParams(q).toString()
const cxVoice = (q: Record<string, string>) => `${FN}/cx-voice?` + new URLSearchParams(q).toString()
// Local names TTS gets wrong (same respellings cx-voice uses for the basic voice)
const pron = (s: string) => s.replace(/\bCheney\b/g, 'Cheenee').replace(/\bSalina\b/g, 'Suh-lyna')
const say = (text: string) => `<Say>${pron(xml(text))}</Say>`
const sayHang = (text: string) => twiml(say(text) + '<Hangup/>')
const ok = () => new Response('ok')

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
async function tw(path: string, params: Record<string, unknown> = {}, method = 'POST') {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) { if (v == null) continue; if (Array.isArray(v)) v.forEach(x => body.append(k, String(x))); else body.append(k, String(v)) }
  const u = `https://api.twilio.com/2010-04-01/Accounts/${SID()}${path}` + (method === 'GET' && [...body].length ? '?' + body.toString() : '')
  const res = await fetch(u, { method, headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: method === 'GET' || method === 'DELETE' ? undefined : body })
  const text = await res.text(); let j: any = null; try { j = text ? JSON.parse(text) : null } catch { /* */ }
  if (!res.ok) console.error('cx-ext-voice: twilio', method, path, res.status, text.slice(0, 300))
  return { ok: res.ok, status: res.status, json: j }
}
const loadI = async (id: string | null) => (id && UUID.test(id) ? (await admin.from('cx_interactions').select('*').eq('id', id).maybeSingle()).data : null)
const loadP = async (id: string | null) => (id && UUID.test(id) ? (await admin.from('cx_participants').select('*').eq('id', id).maybeSingle()).data : null)
const ev = (interaction_id: string, action: string, detail: unknown = null) => admin.from('cx_events').insert({ interaction_id, actor: null, action, detail })
async function confSid(i: any) {
  if (i.conf_sid) return i.conf_sid
  const r = await tw('/Conferences.json', { FriendlyName: i.conf_name || `cx_${i.id}`, Status: 'in-progress' }, 'GET')
  return r.json?.conferences?.[0]?.sid || null
}
async function hangup(sid: string | null) {
  if (!sid) return
  const r = await tw(`/Calls/${sid}.json`, { Status: 'canceled' })
  if (!r.ok) await tw(`/Calls/${sid}.json`, { Status: 'completed' })
}
// The winner of a ring set: stop the other legs; on a cold transfer take the caller off hold now.
async function won(i: any, p: any) {
  const now = new Date().toISOString()
  const { data: sibs } = await admin.from('cx_participants').update({ status: 'canceled', left_at: now })
    .eq('ring_set', p.ring_set).neq('id', p.id).is('left_at', null).is('joined_at', null).select('id, call_sid')
  for (const x of sibs || []) await hangup(x.call_sid)
  if (i.pending?.cold_ring_set && i.pending.cold_ring_set === p.ring_set) {
    const sid = await confSid(i)
    const cust = (await admin.from('cx_participants').select('call_sid').eq('interaction_id', i.id).eq('kind', 'customer').is('left_at', null).limit(1).maybeSingle()).data
    if (sid && cust?.call_sid) await tw(`/Conferences/${sid}/Participants/${cust.call_sid}.json`, { Hold: 'false' })
    const held = i.hold_started_at ? Math.round((Date.now() - new Date(i.hold_started_at).getTime()) / 1000) : 0
    await admin.from('cx_interactions').update({ pending: { ...(i.pending || {}), cold_ring_set: null }, agent_id: p.profile_id || i.agent_id,
      hold_started_at: null, hold_secs: (i.hold_secs || 0) + held, status: 'connected', updated_at: now }).eq('id', i.id)
  }
  await ev(i.id, 'ext_answered', { participant: p.id, ext_id: p.ext_id, via: p.kind === 'external' ? 'cell' : 'computer' })
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const reqUrl = new URL(req.url)
  const step = reqUrl.searchParams.get('step') || ''
  const params = new URLSearchParams(await req.text())
  if (!(await validSignature(req, PUBLIC_URL + reqUrl.search, params))) { console.error('cx-ext-voice: bad signature', step); return new Response('Forbidden', { status: 403 }) }
  if (params.get('AccountSid') !== SID()) return new Response('Forbidden', { status: 403 })
  const iid = reqUrl.searchParams.get('i')
  const pid = reqUrl.searchParams.get('p')

  try {
    // ----- a ring-set leg changed -----
    if (step === 'legst') {
      const i = await loadI(iid); const p = await loadP(pid)
      if (!i || !p) return ok()
      const st = params.get('CallStatus') || ''
      if (st === 'in-progress' || params.get('StatusCallbackEvent') === 'participant-join' || params.get('CallStatus') === 'answered') {
        if (p.left_at || p.status === 'canceled') return ok()
        const { data: claimed } = await admin.rpc('cx_ext_claim', { p_id: p.id })
        if (!claimed) { await hangup(p.call_sid || params.get('CallSid')); return ok() }
        await won(i, p)
        return ok()
      }
      if (!ENDED.includes(st)) return ok()
      if (p.status === 'canceled' || p.joined_at) return ok()
      await admin.from('cx_participants').update({ status: 'no_answer', left_at: new Date().toISOString() }).eq('id', p.id).is('left_at', null)
      const { data: others } = await admin.from('cx_participants').select('id').eq('ring_set', p.ring_set).neq('id', p.id).or('left_at.is.null,joined_at.not.is.null,status.eq.won')
      if ((others || []).length) return ok()
      // nobody in the set answered → caller back to the CSR (or back to the queue / end if the CSR already left)
      await ev(i.id, 'transfer_no_answer', { ext_id: p.ext_id, ring_set: p.ring_set })
      const sid = await confSid(i)
      const cust = (await admin.from('cx_participants').select('call_sid').eq('interaction_id', i.id).eq('kind', 'customer').is('left_at', null).limit(1).maybeSingle()).data
      if (sid && cust?.call_sid) await tw(`/Conferences/${sid}/Participants/${cust.call_sid}.json`, { Hold: 'false' })
      if (i.pending?.cold_ring_set === p.ring_set) await admin.from('cx_interactions').update({ pending: { ...(i.pending || {}), cold_ring_set: null } }).eq('id', i.id)
      const { data: rest } = await admin.from('cx_participants').select('id').eq('interaction_id', i.id).is('left_at', null).in('kind', ['agent', 'transfer', 'external'])
      if (!(rest || []).length) {
        if (i.direction === 'in' && cust?.call_sid) {
          await admin.from('cx_interactions').update({ status: 'queued', agent_id: null, offered_to: [], queued_at: new Date().toISOString(), call_sid: cust.call_sid }).eq('id', i.id)
          await tw(`/Calls/${cust.call_sid}.json`, { Url: cxVoice({ step: 'requeue', i: i.id }), Method: 'POST' })
        } else if (sid) await tw(`/Conferences/${sid}.json`, { Status: 'completed' })
      }
      return ok()
    }

    // ----- a cell leg answered: screen it -----
    if (step === 'xscreen' || step === 'xscreen2') {
      const i = await loadI(iid); const p = await loadP(pid)
      if (!i || !p || p.left_at || p.status === 'canceled' || !['connected', 'held', 'ringing'].includes(i.status)) return sayHang('This call was already answered. Goodbye.')
      if (step === 'xscreen') {
        const who = [i.brand, i.location].filter(Boolean).join(' ')
        const caller = i.customer_name || (i.customer_phone ? 'a caller ending in ' + String(i.customer_phone).slice(-4).split('').join(' ') : 'a caller')
        return twiml(`<Gather numDigits="1" timeout="8" action="${xml(url({ step: 'xscreen2', i: i.id, p: p.id }))}" method="POST">` +
          say(`${who ? who + ' call' : 'A call'} transferred to you from ${caller}. Press 1 to take it.`) + `</Gather>` + say('Goodbye.') + '<Hangup/>')
      }
      if (params.get('Digits') !== '1') return sayHang('Goodbye.')
      const { data: claimed } = await admin.rpc('cx_ext_claim', { p_id: p.id })
      if (!claimed) return sayHang('Someone else already took this call. Goodbye.')
      await won(i, p)
      return twiml(`<Dial><Conference participantLabel="ext:${p.id}" startConferenceOnEnter="true" endConferenceOnExit="false" beep="false">${xml(i.conf_name || `cx_${i.id}`)}</Conference></Dial>`)
    }

    // ----- the caller was sent to a person's or group's voicemail -----
    if (step === 'xvm') {
      const vid = reqUrl.searchParams.get('v') || ''
      const { data: v } = UUID.test(vid) ? await admin.from('cx_ext_voicemails').select('*').eq('id', vid).maybeSingle() : { data: null }
      if (!v) return sayHang('Sorry, we could not take a message. Please call back.')
      const who = v.ext_id ? (await admin.from('cx_extensions').select('name').eq('id', v.ext_id).maybeSingle()).data?.name
        : (await admin.from('cx_ext_groups').select('name').eq('id', v.group_id).maybeSingle()).data?.name
      return twiml(say(`Please leave a message for ${who || 'our team'} after the tone, with your name and the best number to reach you.`) +
        `<Record maxLength="180" playBeep="true" timeout="6" transcribe="true" transcribeCallback="${xml(url({ step: 'xvmtr', v: v.id }))}" action="${xml(url({ step: 'xvmsave', v: v.id }))}" method="POST"/>` +
        say('We did not get a message. Goodbye.') + '<Hangup/>')
    }
    if (step === 'xvmsave') {
      const vid = reqUrl.searchParams.get('v') || ''
      if (UUID.test(vid)) await admin.from('cx_ext_voicemails').update({ recording_url: params.get('RecordingUrl'), recording_sid: params.get('RecordingSid'), secs: Number(params.get('RecordingDuration') || 0) || null }).eq('id', vid)
      return sayHang('Thank you. Your message was sent. Goodbye.')
    }
    if (step === 'xvmtr') {
      const vid = reqUrl.searchParams.get('v') || ''
      const t = (params.get('TranscriptionText') || '').slice(0, 1000)
      if (UUID.test(vid) && t) await admin.from('cx_ext_voicemails').update({ transcript: t }).eq('id', vid)
      return ok()
    }

    // ----- "Call customer": the person's own leg answered → dial the customer -----
    if (step === 'xbridge' || step === 'xbridge2') {
      const cid = reqUrl.searchParams.get('c') || ''
      const { data: c } = UUID.test(cid) ? await admin.from('cx_ext_calls').select('*').eq('id', cid).maybeSingle() : { data: null }
      if (!c || c.status !== 'ringing_me') return sayHang('This call was canceled.')
      const tail = String(c.to_number || '').slice(-4).split('').join(' ')
      if (step === 'xbridge' && c.via === 'cell') {
        return twiml(`<Gather numDigits="1" timeout="10" action="${xml(url({ step: 'xbridge2', c: c.id }))}" method="POST">` +
          say(`Press 1 to call the customer at the number ending in ${tail}.`) + `</Gather>` + say('Canceled. Goodbye.') + '<Hangup/>')
      }
      if (step === 'xbridge2' && params.get('Digits') !== '1') {
        await admin.from('cx_ext_calls').update({ status: 'canceled', ended_at: new Date().toISOString() }).eq('id', c.id)
        return sayHang('Canceled. Goodbye.')
      }
      await admin.from('cx_ext_calls').update({ status: 'connected' }).eq('id', c.id)
      return twiml(say('Connecting.') + `<Dial callerId="${xml(c.from_number)}" timeout="40" record="record-from-answer-dual" recordingStatusCallback="${xml(url({ step: 'xbrec', c: c.id }))}" recordingStatusCallbackMethod="POST" action="${xml(url({ step: 'xbdone', c: c.id }))}" method="POST"><Number>${xml(c.to_number)}</Number></Dial>`)
    }
    if (step === 'xbdone' || step === 'xbst') {
      const cid = reqUrl.searchParams.get('c') || ''
      if (UUID.test(cid)) {
        const { data: c } = await admin.from('cx_ext_calls').select('*').eq('id', cid).maybeSingle()
        if (c && !['ended', 'canceled', 'no_answer', 'failed', 'busy'].includes(c.status)) {
          if (step === 'xbdone') {
            const ds = params.get('DialCallStatus') || 'completed'
            await admin.from('cx_ext_calls').update({ status: ds === 'completed' ? 'ended' : ds.replace('-', '_'), secs: Number(params.get('DialCallDuration') || 0) || null, ended_at: new Date().toISOString() }).eq('id', c.id)
          } else if (ENDED.includes(params.get('CallStatus') || '')) {
            await admin.from('cx_ext_calls').update({ status: c.status === 'connected' ? 'ended' : 'no_answer', ended_at: new Date().toISOString() }).eq('id', c.id)
          }
        }
      }
      return step === 'xbdone' ? twiml('<Hangup/>') : ok()
    }
    if (step === 'xbrec') {
      const cid = reqUrl.searchParams.get('c') || ''
      if (UUID.test(cid) && params.get('RecordingStatus') === 'completed') await admin.from('cx_ext_calls').update({ recording_url: params.get('RecordingUrl'), recording_sid: params.get('RecordingSid') }).eq('id', cid)
      return ok()
    }
    return ok()
  } catch (e) {
    console.error('cx-ext-voice', step, String(e))
    return step.startsWith('x') && !['xvmtr', 'xbrec', 'xbst'].includes(step) ? sayHang('Sorry, something went wrong. Goodbye.') : ok()
  }
})
