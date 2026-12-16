import React, { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { NewAudit } from './QualityAudit'

// ============================================================
// LIVE LISTEN (Quality > Live Listen) — 12/16 (Kerri's ask, Becky approved)
// Listen silently to an Opsis CX agent's live Five9 call and audit it as you go.
//   * Agents list: who is signed into Five9 now (edge fn live-listen {action:'agents'}).
//   * Listen: Five9 silent monitor. Five9 rings the Live Listen Twilio number (+1 656-265-6158),
//     live-listen-voice hands the call to THIS page's own Twilio identity (ll_<user id>), and the page
//     answers it automatically. The softphone (u_<user id>) never rings for it.
//   * Listen only — Whisper and Barge are intentionally not offered (Becky 12/16).
//   * The audit is the normal Quality audit form, prefilled, saved to qa_audits with source 'live_listen',
//     so it lands on the agent's scorecard and Quality Feedback (where they acknowledge it).
//   * One Five9 supervisor login => one listener at a time. The page says who is listening.
// ============================================================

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

async function ll(action, body = {}) {
  const { data, error } = await supabase.functions.invoke('live-listen', { body: { action, ...body } })
  if (error) {
    let msg = error.message
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error } catch { /* keep message */ }
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

const ON_CALL = /on call|talking|on hold|hold|wrap|after call/i
const stateOrder = s => (/on call|talking/i.test(s) ? 0 : /hold/i.test(s) ? 1 : /wrap|after call/i.test(s) ? 2 : /ready/i.test(s) && !/not/i.test(s) ? 3 : 4)
const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]?.toUpperCase()).join('')
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export default function LiveListen() {
  const [agents, setAgents] = useState([])
  const [loadErr, setLoadErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [frozen, setFrozen] = useState(false)
  const [busy, setBusy] = useState(null)          // someone else's name when they are listening
  const [filter, setFilter] = useState('oncall')   // oncall | all
  const [target, setTarget] = useState(null)       // { username, name }
  const [phase, setPhase] = useState('idle')        // idle | starting | listening | error
  const [err, setErr] = useState('')
  const [secs, setSecs] = useState(0)
  const [auditKey, setAuditKey] = useState(0)
  const deviceRef = useRef(null)
  const callRef = useRef(null)
  const timerRef = useRef(null)

  const loadAgents = useCallback(async () => {
    try {
      const d = await ll('agents')
      const list = (d.agents || []).slice().sort((a, b) => stateOrder(a.state) - stateOrder(b.state) || String(a.name).localeCompare(String(b.name)))
      setAgents(list); setFrozen(!!d.frozen); setBusy(d.busy || null); setLoadErr('')
    } catch (e) { setLoadErr(e.message) } finally { setLoading(false) }
  }, [])

  useEffect(() => { loadAgents() }, [loadAgents])
  useEffect(() => {
    if (phase !== 'idle' && phase !== 'error') return undefined
    const t = setInterval(loadAgents, 15000)
    return () => clearInterval(t)
  }, [phase, loadAgents])

  const stopTimer = () => { clearInterval(timerRef.current); timerRef.current = null }
  const ended = useCallback((msg) => {
    stopTimer(); callRef.current = null
    setPhase(msg ? 'error' : 'idle'); if (msg) setErr(msg)
  }, [])

  // This page's own Twilio device (identity ll_<user id>). It answers the Five9 listening call on its own.
  const getDevice = useCallback(async () => {
    if (deviceRef.current) return deviceRef.current
    const Twilio = await loadSdk()
    const { token } = await ll('token')
    const device = new Twilio.Device(token, { codecPreferences: ['opus', 'pcmu'], logLevel: 'error', closeProtection: true })
    device.on('tokenWillExpire', async () => { try { device.updateToken((await ll('token')).token) } catch { /* next listen gets a new one */ } })
    device.on('error', e => setErr(e?.message || 'Listening line error'))
    device.on('incoming', call => {
      const p = call.customParameters || new Map()
      if (!p.get('liveListen') || callRef.current) { try { call.reject() } catch { /* */ } return }
      callRef.current = call
      call.on('accept', () => {
        setPhase('listening'); setSecs(0); stopTimer()
        timerRef.current = setInterval(() => setSecs(s => s + 1), 1000)
      })
      call.on('disconnect', () => ended())
      call.on('cancel', () => ended())
      call.on('error', e => ended(e?.message || 'The listening line dropped.'))
      call.accept()
      // the page never sends audio: mute the microphone side
      setTimeout(() => { try { call.mute(true) } catch { /* */ } }, 300)
    })
    await device.register()
    deviceRef.current = device
    return device
  }, [ended])

  useEffect(() => () => {
    stopTimer()
    try { callRef.current?.disconnect() } catch { /* */ }
    try { deviceRef.current?.destroy() } catch { /* */ }
  }, [])

  async function listen(a) {
    if (phase === 'starting' || phase === 'listening') return
    setErr(''); setTarget({ username: a.username, name: a.name }); setPhase('starting')
    try {
      await getDevice()
      await ll('listen', { agent_username: a.username, agent_name: a.name })
      // the call arrives on its own; if Five9 has not connected in 25s, say so
      setTimeout(() => setPhase(p => (p === 'starting' ? 'error' : p)), 25000)
    } catch (e) {
      setPhase('error'); setErr(e.message)
    }
  }

  async function stop() {
    try { callRef.current?.disconnect() } catch { /* */ }
    stopTimer(); callRef.current = null
    setPhase('idle')
    try { await ll('stop') } catch (e) { setErr(e.message) }
    loadAgents()
  }

  const shown = filter === 'oncall' ? agents.filter(a => ON_CALL.test(a.state)) : agents
  const live = phase === 'listening' || phase === 'starting'
  const card = { background: 'var(--card-bg, var(--surface))', border: '1px solid var(--line)', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)' }

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">Live Listen</h1>
        <p className="page-sub">Listen to an agent's live Five9 call and audit it as you go. The audit goes to the agent's scorecard and Quality Feedback.</p>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        {/* ---------- agents ---------- */}
        <section style={{ flex: '1 1 330px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="tag-picker">
            <button className="tag-opt" onClick={() => setFilter('oncall')} style={filter === 'oncall' ? { borderColor: 'var(--accent)', background: 'var(--accent-bg)', color: 'var(--accent)' } : null}>On a call</button>
            <button className="tag-opt" onClick={() => setFilter('all')} style={filter === 'all' ? { borderColor: 'var(--accent)', background: 'var(--accent-bg)', color: 'var(--accent)' } : null}>Everyone signed in</button>
          </div>
          <div style={{ ...card, overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '14px 18px 10px', gap: 8 }}>
              <div style={{ fontFamily: 'var(--font-head)', fontWeight: 600, fontSize: 15 }}>{filter === 'oncall' ? 'On a call now' : 'Signed into Five9'}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }} title="Agent states come from Five9. While someone is listening, the list pauses: checking Five9 would end the listen.">
                {frozen ? 'Paused while listening ⓘ' : 'From Five9 · every 15s ⓘ'}
              </div>
            </div>
            {loading && <div style={{ padding: '14px 18px', fontSize: 13, color: 'var(--ink-soft)' }}>Loading agents…</div>}
            {loadErr && <div style={{ padding: '14px 18px', fontSize: 13, color: 'var(--failed)' }}>{loadErr}</div>}
            {!loading && !loadErr && !shown.length && (
              <div style={{ padding: '14px 18px', fontSize: 13, color: 'var(--ink-soft)', borderTop: '1px solid var(--line-soft)' }}>
                {filter === 'oncall' ? 'Nobody is on a call right now.' : 'Nobody is signed into Five9.'}
              </div>
            )}
            {shown.map(a => {
              const me = target?.username === a.username && live
              const onCall = ON_CALL.test(a.state)
              return (
                <div key={a.username} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px', borderTop: '1px solid var(--line-soft)', background: me ? 'var(--accent-bg)' : 'transparent' }}>
                  <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--needed-bg)', color: 'var(--needed)', display: 'grid', placeItems: 'center', fontWeight: 600, fontSize: 12.5, flex: 'none' }}>{initials(a.name)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{a.name || a.username}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
                      {a.state}{a.reason ? ` · ${a.reason}` : ''}
                    </div>
                  </div>
                  <button
                    className={me ? 'btn' : 'btn btn-cta'}
                    disabled={!onCall || (live && !me) || !!busy}
                    title={busy ? `${busy} is listening right now. Only one person can listen at a time.` : !onCall ? 'You can listen once this agent is on a call.' : ''}
                    onClick={() => (me ? null : listen(a))}
                    aria-label={`Listen to ${a.name || a.username}`}
                    style={me ? { background: 'var(--ink)', color: 'var(--cyan)', minHeight: 40 } : { minHeight: 40, opacity: (!onCall || (live && !me) || busy) ? 0.45 : 1 }}
                  >
                    {me ? (phase === 'starting' ? 'Connecting…' : 'Listening') : 'Listen'}
                  </button>
                </div>
              )
            })}
          </div>
          {busy && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', padding: '0 4px' }}>{busy} is listening right now. Only one person can listen at a time.</div>}
          <div style={{ fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.5, padding: '0 4px' }}>
            Listening is silent: the agent and customer can't hear you. Audio plays in this tab, so keep it open and your sound on.
          </div>
        </section>

        {/* ---------- now listening + audit ---------- */}
        <section style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: 'linear-gradient(135deg, #0f1420, #0a1a20)', color: '#eafeff', borderRadius: 'var(--radius)', padding: '16px 18px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, boxShadow: live ? '0 0 0 1px rgba(34,227,227,.20), 0 14px 40px -12px rgba(34,227,227,.38)' : 'var(--shadow)' }}>
            {phase === 'listening' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'rgba(225,92,77,.18)', color: '#ffb3a8', padding: '4px 11px', borderRadius: 999, fontSize: 11.5, fontWeight: 600 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#e15c4d' }} />LIVE
              </div>
            )}
            <div style={{ flex: 1, minWidth: 170 }}>
              <div style={{ fontSize: 11.5, color: '#9fb4bb' }}>{phase === 'listening' ? 'Now listening' : phase === 'starting' ? 'Connecting to Five9…' : 'Not listening'}</div>
              <div style={{ fontFamily: 'var(--font-head)', fontSize: 18, fontWeight: 600 }}>{live ? target?.name : 'Pick an agent who is on a call'}</div>
            </div>
            {phase === 'listening' && <div style={{ fontFamily: 'var(--font-head)', fontSize: 22, fontWeight: 700, color: '#22e3e3' }}>{mmss(secs)}</div>}
            {live && (
              <button className="btn" onClick={stop} style={{ background: 'var(--failed)', color: '#fff', minHeight: 40 }}>Stop listening</button>
            )}
          </div>
          {err && (
            <div style={{ ...card, padding: '12px 16px', borderColor: 'var(--failed)', color: 'var(--failed)', fontSize: 13.5 }}>{err}</div>
          )}
          {phase === 'error' && !err && (
            <div style={{ ...card, padding: '12px 16px', color: 'var(--failed)', fontSize: 13.5 }}>Five9 didn't connect the listening line in time. Press Stop listening, then try again.</div>
          )}

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
              <h2 style={{ margin: 0, fontFamily: 'var(--font-head)', fontSize: 18, fontWeight: 600 }}>Live audit{target?.name ? ` · ${target.name}` : ''}</h2>
              <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Same form and questions as Quality audits</span>
            </div>
            <NewAudit
              key={`${target?.username || 'none'}-${auditKey}`}
              prefill={{ agent_name: target?.name || '', source: 'live_listen', call_date: new Date().toISOString().slice(0, 10) }}
              onDone={() => setAuditKey(k => k + 1)}
            />
          </div>
        </section>
      </div>
    </div>
  )
}
