// ============================================================
//  SUPABASE EDGE FUNCTION: cx-stereo   (Rob's requirement #103, Becky 12/14)
//  Stereo (two-channel) recordings for Advanced-engine calls: the customer on one channel, everything the customer
//  hears (CSR, transfers) on the other. The engine's own conference recording (mono) keeps running unchanged and
//  stays the one AI QA uses; this is a second recording on the customer's call leg.
//
//  Called by database triggers on cx_interactions (pg_net, header x-callqa-secret):
//    {action:'start', i}   conference recording just started  → start a dual-channel recording on the customer leg
//    {action:'sync', i}    recording_paused changed (payment) → pause / resume the stereo recording to match
//  Called by Twilio (?step=rec&i=…, signed): stereo recording status → cx_interactions.stereo_url when completed.
//  Pauses use PauseBehavior=skip, so card details are never in the file.
//  SECRETS: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const PUBLIC_URL = `${SUPABASE_URL}/functions/v1/cx-stereo`
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const SID = () => (Deno.env.get('TWILIO_ACCOUNT_SID') || '').trim()
const TOKEN = () => (Deno.env.get('TWILIO_AUTH_TOKEN') || '').trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function tw(path: string, params: Record<string, string | string[]>) {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) (Array.isArray(v) ? v : [v]).forEach(x => body.append(k, x))
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID()}${path}`, {
    method: 'POST', headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  })
  const text = await res.text()
  let json: any = null; try { json = text ? JSON.parse(text) : null } catch { /* ignore */ }
  if (!res.ok) console.error('cx-stereo: twilio', path, res.status, text.slice(0, 300))
  return { ok: res.ok, json }
}
async function validSignature(req: Request, fullUrl: string, params: URLSearchParams) {
  const sig = req.headers.get('X-Twilio-Signature')
  if (!TOKEN() || !sig) return false
  let data = fullUrl
  for (const k of [...new Set([...params.keys()])].sort()) for (const v of params.getAll(k)) data += k + v
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(TOKEN()), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)))
  let s = ''; mac.forEach(b => { s += String.fromCharCode(b) })
  const expected = btoa(s)
  if (expected.length !== sig.length) return false
  let diff = 0; for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
  return diff === 0
}
const loadI = async (id: string) => (await admin.from('cx_interactions').select('id, status, recording_paused, stereo_sid, stereo_call_sid').eq('id', id).maybeSingle()).data

async function setPaused(i: any, paused: boolean) {
  if (!i?.stereo_sid || !i.stereo_call_sid) return false
  const r = await tw(`/Calls/${i.stereo_call_sid}/Recordings/${i.stereo_sid}.json`, paused ? { Status: 'paused', PauseBehavior: 'skip' } : { Status: 'in-progress' })
  return r.ok
}

async function start(id: string) {
  let i = await loadI(id)
  if (!i || i.stereo_sid || !['connected', 'held'].includes(i.status)) return { skipped: true }
  // the customer's leg can take a moment to be saved
  let callSid: string | null = null
  for (let n = 0; n < 6 && !callSid; n++) {
    callSid = (await admin.from('cx_participants').select('call_sid').eq('interaction_id', id).eq('kind', 'customer')
      .is('left_at', null).not('call_sid', 'is', null).limit(1).maybeSingle()).data?.call_sid || null
    if (!callSid) await sleep(1500)
  }
  if (!callSid) return { error: 'no customer leg' }
  const r = await tw(`/Calls/${callSid}/Recordings.json`, {
    RecordingChannels: 'dual', RecordingTrack: 'both',
    RecordingStatusCallback: `${PUBLIC_URL}?step=rec&i=${id}`, RecordingStatusCallbackMethod: 'POST',
    RecordingStatusCallbackEvent: ['in-progress', 'completed'],
  })
  if (!r.ok || !r.json?.sid) return { error: 'twilio refused' }
  await admin.from('cx_interactions').update({ stereo_sid: r.json.sid, stereo_call_sid: callSid }).eq('id', id)
  // paused for payment before the stereo recording started → pause it straight away
  i = await loadI(id)
  if (i?.recording_paused) await setPaused(i, true)
  return { started: r.json.sid }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const u = new URL(req.url)
  try {
    if (u.searchParams.get('step') === 'rec') {
      const params = new URLSearchParams(await req.text())
      if (!(await validSignature(req, PUBLIC_URL + u.search, params)) || params.get('AccountSid') !== SID()) return new Response('Forbidden', { status: 403 })
      const id = u.searchParams.get('i') || ''
      if (UUID.test(id) && params.get('RecordingStatus') === 'completed') {
        await admin.from('cx_interactions').update({ stereo_sid: params.get('RecordingSid'), stereo_url: params.get('RecordingUrl'),
          stereo_secs: Number(params.get('RecordingDuration') || 0) }).eq('id', id)
      }
      return new Response('ok')
    }
    const { data: sec } = await admin.from('integration_secrets').select('value').eq('key', 'callqa_webhook_secret').maybeSingle()
    if (!sec?.value || req.headers.get('x-callqa-secret') !== sec.value) return new Response('Forbidden', { status: 403 })
    const { action, i: id } = await req.json()
    if (!UUID.test(String(id || ''))) return Response.json({ error: 'bad id' }, { status: 400 })
    if (action === 'start') return Response.json(await start(id))
    if (action === 'sync') { const i = await loadI(id); return Response.json({ ok: await setPaused(i, !!i?.recording_paused) }) }
    return Response.json({ error: 'unknown action' }, { status: 400 })
  } catch (e) {
    console.error('cx-stereo', String(e))
    return Response.json({ error: String(e) }, { status: 500 })
  }
})
