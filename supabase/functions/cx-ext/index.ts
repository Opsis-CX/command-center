// ============================================================
//  SUPABASE EDGE FUNCTION: cx-ext   (verify_jwt — called by the browser)
//  12/15 (Becky): "Call customer" for extensions (GMs, sales, technicians, billing).
//  We ring the person first — their cell (they press 1) or their computer — then cx-ext-voice dials the customer
//  with the brand's caller ID (the extension's direct number if it has one). Both sides recorded.
//    { action: 'bridge', to: '<number>', via?: 'cell' | 'web' }   → { ok, call_id }
//    { action: 'cancel', call_id }
//    { action: 'vm_audio', id }   → { b64 } (their own voicemail or a group's they're in)
//  SECRETS: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const FN = `${SUPABASE_URL}/functions/v1`
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const SID = () => (Deno.env.get('TWILIO_ACCOUNT_SID') || '').trim()
const TOKEN = () => (Deno.env.get('TWILIO_AUTH_TOKEN') || '').trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const cxUrl = (q: Record<string, string>) => `${FN}/cx-ext-voice?` + new URLSearchParams(q).toString()
function toE164US(raw: string | null | undefined): string | null {
  if (!raw) return null
  const d = String(raw).replace(/\D/g, '')
  const ten = d.length === 10 ? d : (d.length === 11 && d.startsWith('1') ? d.slice(1) : null)
  if (!ten || !/^[2-9]\d{2}[2-9]\d{6}$/.test(ten) || /^(900|976)/.test(ten)) return null
  return '+1' + ten
}
async function tw(path: string, params: Record<string, unknown> = {}) {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) { if (v == null) continue; if (Array.isArray(v)) v.forEach(x => body.append(k, String(x))); else body.append(k, String(v)) }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID()}${path}`, { method: 'POST', headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body })
  const text = await res.text(); let j: any = null; try { j = text ? JSON.parse(text) : null } catch { /* */ }
  if (!res.ok) console.error('cx-ext: twilio', path, res.status, text.slice(0, 300))
  return { ok: res.ok, status: res.status, json: j }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const userClient = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } })
  const { data: { user } } = await userClient.auth.getUser()
  if (!user) return json({ error: 'Please sign in again.' }, 401)
  let body: any = {}; try { body = await req.json() } catch { /* */ }
  const { data: e } = await admin.from('cx_extensions').select('*').eq('profile_id', user.id).eq('active', true).order('updated_at', { ascending: false }).limit(1).maybeSingle()
  if (!e) return json({ error: 'You don\'t have an extension yet. Ask your admin.' }, 403)

  if (body.action === 'cancel') {
    if (!UUID.test(String(body.call_id || ''))) return json({ error: 'Missing call.' }, 400)
    const { data: c } = await admin.from('cx_ext_calls').select('*').eq('id', body.call_id).eq('ext_id', e.id).maybeSingle()
    if (!c) return json({ error: 'Call not found.' }, 404)
    if (c.call_sid) { const r = await tw(`/Calls/${c.call_sid}.json`, { Status: 'canceled' }); if (!r.ok) await tw(`/Calls/${c.call_sid}.json`, { Status: 'completed' }) }
    await admin.from('cx_ext_calls').update({ status: 'canceled', ended_at: new Date().toISOString() }).eq('id', c.id).in('status', ['starting', 'ringing_me', 'connected'])
    return json({ ok: true })
  }

  // voicemail audio (the person's own, or a group they're in) — Twilio recordings need our auth, so we pass the bytes through
  if (body.action === 'vm_audio') {
    if (!UUID.test(String(body.id || ''))) return json({ error: 'Missing voicemail.' }, 400)
    const { data: v } = await admin.from('cx_ext_voicemails').select('*').eq('id', body.id).maybeSingle()
    if (!v || !v.recording_url) return json({ error: 'That voicemail has no recording.' }, 404)
    let mine = v.ext_id === e.id
    if (!mine && v.group_id) mine = !!(await admin.from('cx_ext_group_members').select('ext_id').eq('group_id', v.group_id).eq('ext_id', e.id).maybeSingle()).data
    if (!mine) return json({ error: 'Not your voicemail.' }, 403)
    const res = await fetch(String(v.recording_url).replace(/\.(mp3|wav)$/, '') + '.mp3', { headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`) } })
    if (!res.ok) return json({ error: 'Could not load the recording.' }, 502)
    const buf = new Uint8Array(await res.arrayBuffer())
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return json({ ok: true, type: 'audio/mpeg', b64: btoa(bin) })
  }

  if (body.action !== 'bridge') return json({ error: 'Unknown action.' }, 400)
  const to = toE164US(body.to)
  if (!to) return json({ error: 'Enter a 10-digit U.S. number.' }, 400)
  const cell = toE164US(e.cell)
  const via = body.via === 'web' || body.via === 'cell' ? body.via : (e.ring_on === 'web' || !cell ? 'web' : 'cell')
  if (via === 'cell' && !cell) return json({ error: 'Add your cell number first.' }, 400)
  if (to === cell) return json({ error: 'That\'s your own cell.' }, 400)
  // caller ID: the person's direct number, else their location's line, else their brand's line
  let from = toE164US(e.direct_number)
  if (!from) {
    const { data: lines } = await admin.from('inbound_lines').select('twilio_number, brand, location').eq('client_id', e.client_id).eq('active', true)
    const pick = (lines || []).find((l: any) => l.brand === e.brand && l.location === e.location) || (lines || []).find((l: any) => l.brand === e.brand)
    from = toE164US(pick?.twilio_number) || toE164US(Deno.env.get('TWILIO_FROM_NUMBER'))
  }
  if (!from) return json({ error: 'No caller ID is set up for your brand yet.' }, 400)
  const recent = (await admin.from('cx_ext_calls').select('id', { count: 'exact', head: true }).eq('ext_id', e.id).gt('created_at', new Date(Date.now() - 60_000).toISOString())).count || 0
  if (recent >= 5) return json({ error: 'Too many calls in a minute. Wait a moment.' }, 429)
  const { data: c } = await admin.from('cx_ext_calls').insert({ client_id: e.client_id, ext_id: e.id, direction: 'out', via, to_number: to, from_number: from, status: 'ringing_me' }).select('id').single()
  const r = await tw('/Calls.json', {
    To: via === 'cell' ? cell : `client:u_${user.id.replace(/-/g, '_')}`, From: from, Timeout: 30,
    Url: cxUrl({ step: 'xbridge', c: c!.id }), Method: 'POST',
    StatusCallback: cxUrl({ step: 'xbst', c: c!.id }), StatusCallbackMethod: 'POST', StatusCallbackEvent: ['completed'],
  })
  if (!r.ok) { await admin.from('cx_ext_calls').update({ status: 'failed', ended_at: new Date().toISOString() }).eq('id', c!.id); return json({ error: 'Could not start the call.' }, 502) }
  await admin.from('cx_ext_calls').update({ call_sid: r.json?.sid || null }).eq('id', c!.id)
  return json({ ok: true, call_id: c!.id, via })
})
