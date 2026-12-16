// ============================================================
// Live Listen store (12/16). Holds the listening line OUTSIDE React, so the call keeps playing when the
// auditor opens another Command Center page (Becky: "we should be able to listen even if we move to a
// different tab"). The Live Listen page and the small bar shown on every other page both read from here.
//   Audio: Five9 silent monitor -> Live Listen Twilio number -> live-listen-voice -> this browser's own
//   Twilio identity ll_<user id> (never the softphone's u_<user id>). Listen only: no Whisper/Barge.
// ============================================================
import { supabase } from './supabase'

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@twilio/voice-sdk@2.18.5/dist/twilio.min.js'
let sdkPromise = null
function loadSdk() {
  if (window.Twilio?.Device) return Promise.resolve(window.Twilio)
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = SDK_URL
      s.async = true
      s.onload = () => (window.Twilio?.Device ? resolve(window.Twilio) : reject(new Error('Calling library failed to load')))
      s.onerror = () => { sdkPromise = null; reject(new Error('Could not load the calling library. Check your connection.')) }
      document.head.appendChild(s)
    })
  }
  return sdkPromise
}

export async function ll(action, body = {}) {
  const { data, error } = await supabase.functions.invoke('live-listen', { body: { action, ...body } })
  if (error) {
    let msg = error.message
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error } catch { /* keep message */ }
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

// ---------- tiny store ----------
let state = { phase: 'idle', target: null, startedAt: null, err: '' } // phase: idle | starting | listening | error
const subs = new Set()
const set = (p) => { state = { ...state, ...p }; subs.forEach(f => f(state)) }
export const getListen = () => state
export function subscribeListen(fn) { subs.add(fn); return () => subs.delete(fn) }

let device = null
let call = null
let startTimer = null

async function getDevice() {
  if (device) return device
  const Twilio = await loadSdk()
  const { token } = await ll('token')
  const d = new Twilio.Device(token, { codecPreferences: ['opus', 'pcmu'], logLevel: 'error', closeProtection: true })
  d.on('tokenWillExpire', async () => { try { d.updateToken((await ll('token')).token) } catch { /* next listen gets a new one */ } })
  d.on('error', e => set({ err: e?.message || 'Listening line error' }))
  d.on('incoming', c => {
    const p = c.customParameters || new Map()
    if (!p.get('liveListen') || call) { try { c.reject() } catch { /* */ } return }
    call = c
    c.on('accept', () => { clearTimeout(startTimer); set({ phase: 'listening', startedAt: Date.now(), err: '' }) })
    const done = (msg) => { call = null; clearTimeout(startTimer); set(msg ? { phase: 'error', err: msg } : { phase: 'idle', startedAt: null }) }
    c.on('disconnect', () => done())
    c.on('cancel', () => done())
    c.on('error', e => done(e?.message || 'The listening line dropped.'))
    c.accept()
    // nothing is ever sent from this side
    setTimeout(() => { try { c.mute(true) } catch { /* */ } }, 300)
  })
  await d.register()
  device = d
  return d
}

export async function startListening(agent) {
  if (state.phase === 'starting' || state.phase === 'listening') return
  set({ phase: 'starting', target: { username: agent.username, name: agent.name }, err: '', startedAt: null })
  try {
    await getDevice()
    await ll('listen', { agent_username: agent.username, agent_name: agent.name })
    clearTimeout(startTimer)
    startTimer = setTimeout(() => { if (state.phase === 'starting') set({ phase: 'error', err: "Five9 didn't connect the listening line. Press Stop listening, then try again." }) }, 25000)
  } catch (e) {
    set({ phase: 'error', err: e.message })
  }
}

export async function stopListening() {
  clearTimeout(startTimer)
  try { call?.disconnect() } catch { /* */ }
  call = null
  set({ phase: 'idle', startedAt: null })
  try { await ll('stop') } catch (e) { set({ err: e.message }) }
}

// closing the whole browser tab ends the Five9 session too
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { if (state.phase === 'listening' || state.phase === 'starting') { try { call?.disconnect() } catch { /* */ } ll('stop').catch(() => {}) } })
}
