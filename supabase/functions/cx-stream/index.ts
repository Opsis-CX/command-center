// ============================================================
//  SUPABASE EDGE FUNCTION: cx-stream   (no JWT gateway check; Twilio Media Streams websocket)
//  v1 (12/15, Becky: live assist must be as fast as Practice):
//    Twilio sends the call audio (both sides) here; each side goes straight to Deepgram Nova-3 streaming;
//    every partial / finished sentence is handed to cx-transcript (?action=dg), which runs the same steps
//    as Twilio's transcription did (screen push, PCI pause, quick rebuttals, live assist, caller details).
//  Auth: stream parameters i (interaction) + t (HMAC of i with cx_internal_secret), checked on 'start'.
//  Edge functions can't stay open all call long, so at ~6 minutes this stream asks cx-transcript to start a
//  fresh one (?action=stream_rotate), keeps sending for 1.5s, then hands over.
//  SECRETS: deepgram_api_key + cx_internal_secret (integration_secrets), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const ROTATE_MS = 360_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// @ts-ignore Supabase runtime
const later = (p: Promise<unknown>) => { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(p.catch((e) => console.error('cx-stream bg', String(e)))); else p.catch(() => {}) }

let SECRETS: { dg: string, cx: string } | null = null
async function secrets() {
  if (SECRETS) return SECRETS
  const { data } = await admin.from('integration_secrets').select('key, value').in('key', ['deepgram_api_key', 'cx_internal_secret'])
  const m = Object.fromEntries((data || []).map((r: any) => [r.key, r.value]))
  SECRETS = { dg: Deno.env.get('DEEPGRAM_API_KEY') || m.deepgram_api_key || '', cx: m.cx_internal_secret || '' }
  return SECRETS
}
async function tokenFor(iid: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('cx-stream:' + iid)))
  return [...mac].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}

Deno.serve(async (req) => {
  if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('websocket only', { status: 400 })
  const { socket: tw, response } = Deno.upgradeWebSocket(req)
  let iid = '', streamSid = '', callSid = '', ok = false, sending = true, closed = false
  const dg: Record<string, WebSocket> = {}
  const acc: Record<string, string> = { customer: '', agent: '' }   // finished pieces of the sentence in progress
  const lastSent: Record<string, string> = { customer: '', agent: '' }
  const queue: Promise<unknown>[] = []
  const early: Record<string, Uint8Array[]> = { customer: [], agent: [] }   // audio that arrives before Deepgram is open
  let S: { dg: string, cx: string } | null = null
  let rotateTimer: number | undefined

  // per side: lines go to cx-transcript in order; while one is in flight only the newest partial waits
  const chain: Record<string, Promise<unknown>> = { customer: Promise.resolve(), agent: Promise.resolve() }
  const waitingPartial: Record<string, string | null> = { customer: null, agent: null }
  const post = (speaker: string, text: string, final: boolean) => fetch(`${SUPABASE_URL}/functions/v1/cx-transcript?i=${iid}&action=dg`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cx-secret': S!.cx },
    body: JSON.stringify({ speaker, text, final }),
  }).then(r => r.text()).catch(e => console.error('cx-stream: forward', String(e)))
  const forward = (speaker: string, text: string, final: boolean) => {
    text = text.trim()
    if (!text || !S) return
    if (final) {
      lastSent[speaker] = ''; waitingPartial[speaker] = null
      chain[speaker] = chain[speaker].then(() => post(speaker, text, true))
    } else {
      if (text === lastSent[speaker]) return
      lastSent[speaker] = text
      const already = waitingPartial[speaker] !== null
      waitingPartial[speaker] = text
      if (!already) chain[speaker] = chain[speaker].then(() => { const t = waitingPartial[speaker]; waitingPartial[speaker] = null; return t ? post(speaker, t, false) : null })
    }
    queue.push(chain[speaker]); later(chain[speaker])
  }

  function openDeepgram(speaker: string, hints: string[]) {
    const qs = new URLSearchParams({ model: 'nova-3', encoding: 'mulaw', sample_rate: '8000', channels: '1', interim_results: 'true', smart_format: 'true', punctuate: 'true', endpointing: '300', utterance_end_ms: '1000', vad_events: 'false', language: 'en-US' })
    for (const h of hints.slice(0, 20)) qs.append('keyterm', h)
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${qs}`, ['token', S!.dg])
    ws.binaryType = 'arraybuffer'
    early[speaker] = []
    ws.onopen = () => { for (const b of early[speaker]) { try { ws.send(b) } catch { /* */ } } early[speaker] = [] }
    ws.onmessage = (ev) => {
      let m: any; try { m = JSON.parse(String(ev.data)) } catch { return }
      if (m.type === 'UtteranceEnd') { if (acc[speaker].trim()) { forward(speaker, acc[speaker], true); acc[speaker] = '' } return }
      if (m.type !== 'Results') return
      const t = String(m.channel?.alternatives?.[0]?.transcript || '').trim()
      if (m.is_final) {
        if (t) acc[speaker] = (acc[speaker] + ' ' + t).trim()
        if (m.speech_final && acc[speaker]) { forward(speaker, acc[speaker], true); acc[speaker] = '' }
        else if (acc[speaker]) forward(speaker, acc[speaker], false)
      } else if (t) forward(speaker, (acc[speaker] + ' ' + t).trim(), false)
    }
    ws.onerror = (e) => console.error('cx-stream: deepgram error', speaker, String((e as any)?.message || e))
    ws.onclose = (e) => { if (!closed) console.error('cx-stream: deepgram closed', speaker, e.code, e.reason) }
    dg[speaker] = ws
  }

  async function finish() {
    if (closed) return
    closed = true
    clearTimeout(rotateTimer)
    for (const sp of Object.keys(dg)) {
      const ws = dg[sp]
      try { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'CloseStream' })) } catch { /* */ }
    }
    // let Deepgram send its last results, then flush anything half-finished as a final line
    await new Promise(r => setTimeout(r, 1200))
    for (const sp of ['customer', 'agent']) if (acc[sp].trim()) { forward(sp, acc[sp], true); acc[sp] = '' }
    for (const ws of Object.values(dg)) { try { ws.close() } catch { /* */ } }
    await Promise.allSettled(queue)
  }

  tw.onmessage = async (ev) => {
    let m: any; try { m = JSON.parse(String(ev.data)) } catch { return }
    if (m.event === 'start') {
      const p = m.start?.customParameters || {}
      iid = String(p.i || ''); streamSid = m.start?.streamSid || m.streamSid || ''; callSid = m.start?.callSid || ''
      S = await secrets()
      if (!UUID.test(iid) || !S.dg || !S.cx || p.t !== await tokenFor(iid, S.cx)) { console.error('cx-stream: refused start', iid); try { tw.close() } catch { /* */ }; return }
      const hints = String(p.h || '').split(',').map(x => x.trim()).filter(Boolean)
      openDeepgram('customer', hints); openDeepgram('agent', hints)
      ok = true
      rotateTimer = setTimeout(async () => {
        // hand over to a fresh stream before this function's time runs out
        try {
          const r = await fetch(`${SUPABASE_URL}/functions/v1/cx-transcript?i=${iid}&action=stream_rotate`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cx-secret': S!.cx }, body: JSON.stringify({ call_sid: callSid, old: streamSid }),
          })
          await r.text()
        } catch (e) { console.error('cx-stream: rotate', String(e)) }
        await new Promise(r => setTimeout(r, 1500))
        sending = false
        await finish()
        try { tw.close() } catch { /* */ }
      }, ROTATE_MS)
      return
    }
    if (m.event === 'media' && ok && sending) {
      const sp = m.media?.track === 'inbound' ? 'customer' : 'agent'
      const ws = dg[sp]
      if (!ws) return
      const bin = Uint8Array.from(atob(m.media.payload), c => c.charCodeAt(0))
      if (ws.readyState === WebSocket.CONNECTING) { if (early[sp].length < 250) early[sp].push(bin); return }
      if (ws.readyState !== WebSocket.OPEN) return
      try { ws.send(bin) } catch { /* */ }
      return
    }
    if (m.event === 'stop') { later(finish()) }
  }
  tw.onclose = () => { later(finish()) }
  tw.onerror = () => { later(finish()) }
  return response
})
