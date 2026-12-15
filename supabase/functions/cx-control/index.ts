// ============================================================
//  SUPABASE EDGE FUNCTION: cx-control   (verify_jwt — called by the browser)
//  Live call controls for CX-engine calls (conference based):
//    hold / unhold · mute / unmute (a participant) · transfer (warm | cold | conference)
//    to a CSR, an outside number or back to a queue · complete / cancel transfer
//    monitor mode (listen | whisper | barge) · pause / resume recording (PCI)
//    transcript on · voicemail drop (outbound) · end call
//  v5 (12/15): transfer to an EXTENSION or a GROUP of extensions (GMs, sales, techs, billing). Every leg rings at once
//    (computer via the browser phone, cell via a screened call: press 1), first to answer wins (cx-ext-voice cancels the rest).
//    ext_voicemail sends the caller to a person's or group's voicemail.
//  Every action checks cx_can_see() as the signed-in user and is written to cx_events.
//  SECRETS: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const FN = `${SUPABASE_URL}/functions/v1`
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const SID = () => (Deno.env.get('TWILIO_ACCOUNT_SID') || '').trim()
const TOKEN = () => (Deno.env.get('TWILIO_AUTH_TOKEN') || '').trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HOLD_MUSIC = 'http://com.twilio.sounds.music.s3.amazonaws.com/MARKOVICHAMP-Borghestral.mp3'
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const clientId = (uid: string) => `client:u_${uid.replace(/-/g, '_')}`
const cxUrl = (q: Record<string, string>) => `${FN}/cx-voice?` + new URLSearchParams(q).toString()
const xvUrl = (q: Record<string, string>) => `${FN}/cx-ext-voice?` + new URLSearchParams(q).toString()
function toE164US(raw: string | null | undefined): string | null {
  if (!raw) return null
  const d = String(raw).replace(/\D/g, '')
  const ten = d.length === 10 ? d : (d.length === 11 && d.startsWith('1') ? d.slice(1) : null)
  if (!ten || !/^[2-9]\d{2}[2-9]\d{6}$/.test(ten) || /^(900|976)/.test(ten)) return null
  return '+1' + ten
}
async function tw(path: string, params: Record<string, unknown> = {}, method = 'POST') {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue
    if (Array.isArray(v)) v.forEach(x => body.append(k, String(x))); else body.append(k, String(v))
  }
  const u = `https://api.twilio.com/2010-04-01/Accounts/${SID()}${path}` + (method === 'GET' && [...body].length ? '?' + body.toString() : '')
  const res = await fetch(u, { method, headers: { Authorization: 'Basic ' + btoa(`${SID()}:${TOKEN()}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: method === 'GET' || method === 'DELETE' ? undefined : body })
  const text = await res.text(); let j: any = null; try { j = text ? JSON.parse(text) : null } catch { /* */ }
  if (!res.ok) console.error('cx-control: twilio', method, path, res.status, text.slice(0, 300))
  return { ok: res.ok, status: res.status, json: j }
}

// Extension state, same rules as public.cx_ext_state(): off · on_call · busy · available
async function extState(e: any): Promise<string> {
  if (!e.active || e.status === 'off') return 'off'
  const { data } = await admin.rpc('cx_ext_on_call', { p_ext: e.id })
  if (data) return 'on_call'
  return e.status === 'busy' ? 'busy' : 'available'
}
// Where an extension rings: computer (needs a login), cell, or both
function legsFor(e: any): { kind: 'transfer' | 'external'; to: string; profileId: string | null }[] {
  const out: { kind: 'transfer' | 'external'; to: string; profileId: string | null }[] = []
  const cell = toE164US(e.cell)
  if (e.profile_id && (e.ring_on === 'web' || e.ring_on === 'both')) out.push({ kind: 'transfer', to: clientId(e.profile_id), profileId: e.profile_id })
  if (cell && (e.ring_on === 'cell' || e.ring_on === 'both' || !e.profile_id)) out.push({ kind: 'external', to: cell, profileId: null })
  return out
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const auth = req.headers.get('Authorization') || ''
  const userClient = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
  const { data: { user } } = await userClient.auth.getUser()
  if (!user) return json({ error: 'Please sign in again.' }, 401)
  let body: any = {}
  try { body = await req.json() } catch { /* */ }
  const action = String(body.action || '')
  const iid = String(body.interaction_id || '')
  if (!UUID.test(iid)) return json({ error: 'Missing call.' }, 400)
  const { data: canSee } = await userClient.rpc('cx_can_see', { p_interaction: iid })
  if (!canSee) return json({ error: 'You are not on this call.' }, 403)

  const { data: i } = await admin.from('cx_interactions').select('*').eq('id', iid).maybeSingle()
  if (!i) return json({ error: 'Call not found.' }, 404)
  if (!['connected', 'held', 'ringing'].includes(i.status) && action !== 'transcribe_on') return json({ error: 'This call has ended.' }, 409)
  const line = i.line_id ? (await admin.from('inbound_lines').select('*').eq('id', i.line_id).maybeSingle()).data : null
  const camp = i.campaign_id ? (await admin.from('dial_campaigns').select('*').eq('id', i.campaign_id).maybeSingle()).data : null
  const cfg = line?.cx || camp?.cx || {}
  const event = (a: string, detail: unknown = null) => admin.from('cx_events').insert({ interaction_id: iid, actor: user.id, action: a, detail })
  const patchI = (p: Record<string, unknown>) => admin.from('cx_interactions').update({ ...p, updated_at: new Date().toISOString() }).eq('id', iid)

  let confSid = i.conf_sid
  if (!confSid) {
    const r = await tw('/Conferences.json', { FriendlyName: i.conf_name || `cx_${iid}`, Status: 'in-progress' }, 'GET')
    confSid = r.json?.conferences?.[0]?.sid || null
    if (confSid) await patchI({ conf_sid: confSid })
  }
  const parts = (await admin.from('cx_participants').select('*').eq('interaction_id', iid).is('left_at', null)).data || []
  const customer = parts.find((p: any) => p.kind === 'customer')
  const me = parts.find((p: any) => p.profile_id === user.id && p.kind !== 'supervisor') || parts.find((p: any) => p.profile_id === user.id)
  const P = (callSid: string, p: Record<string, unknown>) => tw(`/Conferences/${confSid}/Participants/${callSid}.json`, p)
  const holdMusic = cfg.hold_music_url || HOLD_MUSIC
  const holdCustomer = async (on: boolean) => {
    if (!customer?.call_sid || !confSid) return { ok: false }
    return await P(customer.call_sid, on ? { Hold: 'true', HoldUrl: holdMusic, HoldMethod: 'GET' } : { Hold: 'false' })
  }
  const from = toE164US(line?.twilio_number) || toE164US(i.pending?.caller_id) || toE164US(camp?.caller_id_number) || toE164US(Deno.env.get('TWILIO_FROM_NUMBER'))

  try {
    if (!confSid && !['transcribe_on'].includes(action)) return json({ error: 'The call is still connecting. Try again in a second.' }, 409)

    if (action === 'hold' || action === 'unhold') {
      const target = body.participant_id ? parts.find((p: any) => p.id === body.participant_id) : customer
      if (!target?.call_sid) return json({ error: 'Nobody to hold.' }, 400)
      const r = await P(target.call_sid, action === 'hold' ? { Hold: 'true', HoldUrl: holdMusic, HoldMethod: 'GET' } : { Hold: 'false' })
      if (!r.ok) return json({ error: 'Twilio refused the hold.' }, 502)
      await event(action, { participant: target.id })
      return json({ ok: true })
    }

    if (action === 'mute' || action === 'unmute') {
      const target = body.participant_id ? parts.find((p: any) => p.id === body.participant_id) : me
      if (!target?.call_sid) return json({ error: 'Participant not found.' }, 400)
      const r = await P(target.call_sid, { Muted: action === 'mute' ? 'true' : 'false' })
      if (r.ok) await admin.from('cx_participants').update({ muted: action === 'mute' }).eq('id', target.id)
      return json({ ok: r.ok })
    }

    // ----- extensions (12/15): a person or a group, every leg at once -----
    if (action === 'transfer' && (UUID.test(String(body.target?.ext_id || '')) || UUID.test(String(body.target?.group_id || '')))) {
      const type = ['warm', 'cold', 'conference'].includes(body.type) ? body.type : 'warm'
      const t = body.target
      let exts: any[] = [], label = ''
      if (t.ext_id) {
        const { data: e } = await admin.from('cx_extensions').select('*').eq('id', t.ext_id).eq('client_id', i.client_id).maybeSingle()
        if (!e || !e.active) return json({ error: 'That extension is not active.' }, 400)
        const st = await extState(e)
        if (st !== 'available' && st !== 'busy') return json({ error: st === 'on_call' ? `${e.name} is on a call. Send them to voicemail instead.` : `${e.name} is off. Send them to voicemail instead.` }, 409)
        exts = [e]; label = e.name
      } else {
        const { data: g } = await admin.from('cx_ext_groups').select('*').eq('id', t.group_id).eq('client_id', i.client_id).maybeSingle()
        if (!g || !g.active) return json({ error: 'That group is not active.' }, 400)
        const { data: mem } = await admin.from('cx_ext_group_members').select('ext_id').eq('group_id', g.id)
        const { data: es } = await admin.from('cx_extensions').select('*').in('id', (mem || []).map((m: any) => m.ext_id)).eq('active', true)
        for (const e of es || []) if ((await extState(e)) === 'available') exts.push(e)
        label = g.name
        if (!exts.length) return json({ error: `Nobody in ${g.name} is available. Send them to the group's voicemail instead.` }, 409)
      }
      const legs = exts.flatMap((e: any) => legsFor(e).map(l => ({ ...l, ext: e })))
      if (!legs.length) return json({ error: `${label} has no computer login or cell to ring. Ask an admin to add a cell number.` }, 400)
      if (legs.length > 20) legs.length = 20
      const ringSet = crypto.randomUUID()
      if (type !== 'conference') await holdCustomer(true)
      const ids: string[] = []
      for (const l of legs) {
        const { data: tp } = await admin.from('cx_participants').insert({ interaction_id: iid, kind: l.kind, profile_id: l.profileId, number: l.kind === 'external' ? l.to : null,
          label: l.ext.name + (l.kind === 'external' ? ' (cell)' : ''), status: 'ringing', ext_id: l.ext.id, ring_set: ringSet }).select('id').single()
        if (!tp?.id) continue
        let r
        if (l.kind === 'transfer') {
          r = await tw(`/Conferences/${confSid}/Participants.json`, {
            From: from, To: l.to, Label: `tr:${tp.id}`, EarlyMedia: 'true', Beep: 'false', Timeout: 25,
            StartConferenceOnEnter: 'true', EndConferenceOnExit: 'false',
            StatusCallback: xvUrl({ step: 'legst', i: iid, p: tp.id }), StatusCallbackMethod: 'POST', StatusCallbackEvent: ['answered', 'completed'],
          })
        } else {
          r = await tw('/Calls.json', {
            From: from, To: l.to, Timeout: 25, Url: xvUrl({ step: 'xscreen', i: iid, p: tp.id }), Method: 'POST',
            StatusCallback: xvUrl({ step: 'legst', i: iid, p: tp.id }), StatusCallbackMethod: 'POST', StatusCallbackEvent: ['completed'],
          })
        }
        if (!r.ok) { await admin.from('cx_participants').update({ status: 'failed', left_at: new Date().toISOString() }).eq('id', tp.id); continue }
        await admin.from('cx_participants').update({ call_sid: r.json?.call_sid || r.json?.sid || null }).eq('id', tp.id)
        ids.push(tp.id)
      }
      if (!ids.length) {
        if (type !== 'conference') await holdCustomer(false)
        return json({ error: `Could not reach ${label}.` }, 502)
      }
      if (type === 'cold') {
        await patchI({ pending: { ...(i.pending || {}), cold_ring_set: ringSet } })
        if (me?.call_sid) await tw(`/Conferences/${confSid}/Participants/${me.call_sid}.json`, {}, 'DELETE')
      }
      await event('transfer_' + type, { to: t.ext_id || t.group_id, kind: t.ext_id ? 'extension' : 'group', label, legs: ids.length })
      return json({ ok: true, ring_set: ringSet, legs: ids.length })
    }

    if (action === 'ext_voicemail') {
      const extId = UUID.test(String(body.ext_id || '')) ? body.ext_id : null
      const groupId = UUID.test(String(body.group_id || '')) ? body.group_id : null
      if (!extId && !groupId) return json({ error: 'Pick a person or group.' }, 400)
      if (!customer?.call_sid) return json({ error: 'The caller is not on the line.' }, 400)
      const ok = extId ? (await admin.from('cx_extensions').select('id').eq('id', extId).eq('client_id', i.client_id).maybeSingle()).data
        : (await admin.from('cx_ext_groups').select('id').eq('id', groupId).eq('client_id', i.client_id).maybeSingle()).data
      if (!ok) return json({ error: 'Not found.' }, 404)
      const { data: v } = await admin.from('cx_ext_voicemails').insert({ client_id: i.client_id, ext_id: extId, group_id: groupId, interaction_id: iid,
        from_number: i.customer_phone, caller_name: i.customer_name }).select('id').single()
      const r = await tw(`/Calls/${customer.call_sid}.json`, { Url: xvUrl({ step: 'xvm', v: v!.id }), Method: 'POST' })
      if (!r.ok) { await admin.from('cx_ext_voicemails').delete().eq('id', v!.id); return json({ error: 'Could not send the caller to voicemail.' }, 502) }
      await event('to_ext_voicemail', { ext_id: extId, group_id: groupId })
      return json({ ok: true })
    }

    if (action === 'transfer') {
      const type = ['warm', 'cold', 'conference'].includes(body.type) ? body.type : 'warm'
      const t = body.target || {}
      // back to a queue: the caller re-enters the ACD (hold music, next available CSR)
      if (t.queue || t.line_id) {
        if (!customer?.call_sid || i.direction !== 'in') return json({ error: 'Queue transfers are for inbound calls.' }, 400)
        const toLine = UUID.test(String(t.line_id || '')) ? t.line_id : i.line_id
        await patchI({ status: 'queued', line_id: toLine, queue: t.queue || null, skill: t.skill || null, agent_id: null, offered_to: [], queued_at: new Date().toISOString(),
          transfers: (i.transfers || 0) + 1, call_sid: customer.call_sid, answered_at: null })
        await tw(`/Calls/${customer.call_sid}.json`, { Url: cxUrl({ step: 'requeue', i: iid }), Method: 'POST' })
        await event('transfer_queue', { line_id: toLine, queue: t.queue || null })
        return json({ ok: true, requeued: true })
      }
      let to: string | null = null, label = '', profileId: string | null = null, kind = 'transfer'
      if (t.profile_id && UUID.test(t.profile_id)) {
        const { data: p } = await admin.from('profiles').select('id, full_name, is_active').eq('id', t.profile_id).maybeSingle()
        if (!p || p.is_active === false) return json({ error: 'That person cannot take calls.' }, 400)
        to = clientId(p.id); label = p.full_name; profileId = p.id
      } else {
        to = toE164US(t.number); label = t.label || (to ? `…${to.slice(-4)}` : '')
        kind = 'external'
        const allowed = [...(line?.cx?.transfer_numbers || []), ...(camp?.cx?.transfer_numbers || [])].map((x: any) => toE164US(x.number))
        const staff = (await admin.rpc('can_place_calls', { p_uid: user.id })).data
        if (!to) return json({ error: 'Enter a 10-digit U.S. number.' }, 400)
        if (!staff && !allowed.includes(to)) return json({ error: 'That number is not on this line\'s transfer list. Ask an admin to add it in Phone setup.' }, 403)
      }
      if (type !== 'conference') await holdCustomer(true)
      const { data: tp } = await admin.from('cx_participants').insert({ interaction_id: iid, kind, profile_id: profileId, number: profileId ? null : to, label, status: 'ringing' }).select('id').single()
      const r = await tw(`/Conferences/${confSid}/Participants.json`, {
        From: from, To: to, Label: `${kind === 'external' ? 'ext' : 'tr'}:${tp?.id}`, EarlyMedia: 'true', Beep: 'false', Timeout: 25,
        StartConferenceOnEnter: 'true', EndConferenceOnExit: 'false',
        StatusCallback: cxUrl({ step: 'trst', i: iid, p: tp?.id || '' }), StatusCallbackMethod: 'POST', StatusCallbackEvent: ['completed'],
      })
      if (!r.ok) {
        await admin.from('cx_participants').update({ status: 'failed', left_at: new Date().toISOString() }).eq('id', tp?.id)
        if (type !== 'conference') await holdCustomer(false)
        return json({ error: 'Could not reach that person.' }, 502)
      }
      await admin.from('cx_participants').update({ call_sid: r.json?.call_sid || null }).eq('id', tp?.id)
      if (type === 'cold') {
        await patchI({ pending: { ...(i.pending || {}), unhold_on_join: tp?.id } })
        if (me?.call_sid) await tw(`/Conferences/${confSid}/Participants/${me.call_sid}.json`, {}, 'DELETE')
      }
      await event('transfer_' + type, { to: profileId || to, label })
      return json({ ok: true, participant_id: tp?.id })
    }

    if (action === 'complete_transfer') {
      // warm transfer: caller comes off hold and the CSR leaves
      await holdCustomer(false)
      if (me?.call_sid) await tw(`/Conferences/${confSid}/Participants/${me.call_sid}.json`, {}, 'DELETE')
      await event('transfer_complete_click')
      return json({ ok: true })
    }

    if (action === 'cancel_transfer' || action === 'remove') {
      const target = parts.find((p: any) => p.id === body.participant_id)
      if (!target?.call_sid) return json({ error: 'Participant not found.' }, 400)
      if (target.kind === 'customer') return json({ error: 'Use End call for the customer.' }, 400)
      // 12/15: a ring set (extension / group) is canceled as a whole
      const set = target.ring_set ? parts.filter((p: any) => p.ring_set === target.ring_set) : [target]
      for (const x of set) {
        if (!x.call_sid) continue
        if (x.joined_at) await tw(`/Conferences/${confSid}/Participants/${x.call_sid}.json`, {}, 'DELETE')
        else { const r = await tw(`/Calls/${x.call_sid}.json`, { Status: 'canceled' }); if (!r.ok) await tw(`/Calls/${x.call_sid}.json`, { Status: 'completed' }) }
        await admin.from('cx_participants').update({ status: 'canceled', left_at: new Date().toISOString() }).eq('id', x.id)
      }
      if (action === 'cancel_transfer') await holdCustomer(false)
      await event(action, { participant: target.id, legs: set.length })
      return json({ ok: true })
    }

    if (action === 'monitor_mode') {
      const mode = ['listen', 'whisper', 'barge'].includes(body.mode) ? body.mode : 'listen'
      // 12/4: staff need the box for this mode; portal supervisors unchanged
      const { data: modeOk } = await userClient.rpc('sup_monitor_allowed_me', { p_mode: mode })
      if (modeOk === false) return json({ error: `You don't have the box to ${mode} on calls.` }, 403)
      const sp = parts.find((p: any) => p.kind === 'supervisor' && p.profile_id === user.id)
      if (!sp?.call_sid) return json({ error: 'Join the call first.' }, 400)
      const agentLeg = parts.find((p: any) => p.kind === 'agent' && p.profile_id === i.agent_id)?.call_sid
      const r = await P(sp.call_sid, mode === 'barge' ? { Muted: 'false', Coaching: 'false' }
        : mode === 'whisper' ? { Muted: 'false', Coaching: 'true', CallSidToCoach: agentLeg } : { Muted: 'true', Coaching: 'false' })
      if (r.ok) await admin.from('cx_participants').update({ mode, muted: mode === 'listen' }).eq('id', sp.id)
      await event('monitor_mode', { mode })
      return json({ ok: r.ok })
    }

    if (action === 'pause_recording' || action === 'resume_recording') {
      if (!i.recording_sid) return json({ error: 'This call is not being recorded.' }, 400)
      const r = await tw(`/Conferences/${confSid}/Recordings/${i.recording_sid}.json`,
        action === 'pause_recording' ? { Status: 'paused', PauseBehavior: 'skip' } : { Status: 'in-progress' })
      if (!r.ok) return json({ error: 'Could not change the recording.' }, 502)
      await patchI({ recording_paused: action === 'pause_recording', pending: { ...(i.pending || {}), pci_resume_at: action === 'pause_recording' ? new Date(Date.now() + 5 * 60_000).toISOString() : null } })
      await event(action, { reason: body.reason || 'manual' })
      return json({ ok: true })
    }

    if (action === 'transcribe_on') {
      const cust = i.direction === 'in' ? i.call_sid : customer?.call_sid
      if (!cust || i.transcribing) return json({ ok: !!i.transcribing })
      const base = { StatusCallbackUrl: `${FN}/cx-transcript?i=${iid}`, StatusCallbackMethod: 'POST', Track: 'both_tracks', LanguageCode: 'en-US', PartialResults: 'false', Name: `cx_${iid}` }
      let r = await tw(`/Calls/${cust}/Transcriptions.json`, { ...base, TranscriptionEngine: 'deepgram', SpeechModel: 'nova-3' })
      if (!r.ok) r = await tw(`/Calls/${cust}/Transcriptions.json`, { ...base, TranscriptionEngine: 'google', SpeechModel: 'telephony' })
      if (r.ok) await patchI({ transcribing: true, transcription_sid: r.json?.sid || null })
      await event('transcription_on', { manual: true, ok: r.ok })
      return json({ ok: r.ok })
    }

    if (action === 'vm_drop') {
      // outbound: play the campaign's voicemail message to the machine, then hang up that leg (frees the CSR)
      const c = camp?.cx || {}
      const audio = String(c.vm_drop_audio || '')
      const text = String(c.vm_drop_text || '').slice(0, 900)
      if (i.direction !== 'out' || !customer?.call_sid) return json({ error: 'Voicemail drop is for outbound calls.' }, 400)
      if (!/^https:\/\//.test(audio) && !text.trim()) return json({ error: 'This campaign has no voicemail message yet (Phone setup → Advanced engine).' }, 400)
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      const msgXml = /^https:\/\//.test(audio) ? `<Play>${esc(audio)}</Play>` : `<Say>${esc(text)}</Say>`
      const r = await tw(`/Calls/${customer.call_sid}.json`, { Twiml: `<?xml version="1.0" encoding="UTF-8"?><Response>${msgXml}<Hangup/></Response>` })
      if (!r.ok) return json({ error: 'Twilio refused the voicemail drop.' }, 502)
      await patchI({ pending: { ...(i.pending || {}), vm_dropped: true } })
      await event('vm_dropped', { auto: false })
      return json({ ok: true })
    }

    if (action === 'end') {
      await tw(`/Conferences/${confSid}.json`, { Status: 'completed' })
      await event('end_call')
      return json({ ok: true })
    }

    return json({ error: 'Unknown action.' }, 400)
  } catch (e) {
    console.error('cx-control', action, String(e))
    return json({ error: 'Something went wrong.' }, 500)
  }
})
