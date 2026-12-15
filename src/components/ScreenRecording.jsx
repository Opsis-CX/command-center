// ============================================================
//  Screen recording on calls (Becky 12/14, Rob's requirements 86 + 94).
//  Off unless the client's admin turns it on (Phone setup → Advanced engine → Screen recording).
//  When it's off this asks the server once per call and renders nothing.
//  When it's on: the CSR shares each of their screens once per page load (browsers require a click per screen, and
//  share one monitor at a time, so a CSR with 2 screens shares twice). Each screen records to its own file from call
//  connect through ~1 minute of wrap-up, paused while the call recording is paused for payment, at 4 frames a second
//  and ~250 kbps per screen (about 2 MB a minute), uploaded after the call: <call>.webm, <call>-2.webm…
//  Separate recorders (no canvas mixing) keep working while the portal tab is in the background, e.g. in Acumatica.
//  12/14: the CSR's browser tells the server every minute how many screens it shares vs how many it has
//  (window.screen.isExtended = 2+ monitors), so the Supervisor page can flag anyone not sharing every screen.
//  Mounted with no call (standby) on the CSR phone page, so CSRs can share before their first call.
// ============================================================
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

let shared = []                 // shared screen streams, kept across calls for this page load (max 4)
const listeners = new Set()
const notify = () => listeners.forEach(f => f(shared.slice()))
const mountListeners = new Set()
const WRAP_MS = 60000
let callMounts = 0              // mounts tied to a call; the standby banner hides while one is showing
let reportOn = false, reportTimer = null

function report() {
  const have = typeof window !== 'undefined' && window.screen?.isExtended ? 2 : 1
  supabase.rpc('screen_share_report', { p_shared: shared.length, p_screens: Math.max(have, shared.length) }).then(() => {}, () => {})
}
function startReporting() {
  if (reportOn) return
  reportOn = true; report()
  reportTimer = setInterval(report, 60000)
  listeners.add(report)
}

async function shareScreen() {
  const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 4, width: { max: 1600 }, height: { max: 1000 } }, audio: false })
  s.getVideoTracks().forEach(t => t.addEventListener('ended', () => { shared = shared.filter(x => x !== s); notify() }))
  shared = [...shared, s].slice(0, 4); notify()
  return s
}

export default function ScreenRecording({ iid, paused, ended }) {
  const [cfg, setCfg] = useState(null)
  const [streams, setStreams] = useState(shared.slice())
  const [state, setState] = useState('')       // '' | recording | paused | uploading | saved | error
  const [msg, setMsg] = useState('')
  const rec = useRef(null)                      // { iid, mrs: [{mr, chunks}], t0, pauses, pausedAt }

  const [, bump] = useState(0)
  useEffect(() => { const f = s => setStreams(s); listeners.add(f); return () => listeners.delete(f) }, [])
  useEffect(() => { const f = () => bump(x => x + 1); mountListeners.add(f); return () => mountListeners.delete(f) }, [])
  useEffect(() => {
    if (!iid) return
    callMounts++; mountListeners.forEach(f => f())
    return () => { callMounts--; mountListeners.forEach(f => f()) }
  }, [iid])
  useEffect(() => {
    setCfg(null)
    let alive = true
    const q = iid ? supabase.rpc('screen_rec_config', { p_interaction: iid }) : supabase.rpc('screen_rec_my_setting')
    q.then(({ data }) => { if (alive) setCfg(data || { on: false }) }, () => {})
    return () => { alive = false }
  }, [iid])
  useEffect(() => { if (cfg?.on) startReporting() }, [cfg])

  function newRecorder(stream) {
    const type = ['video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported?.(t)) || ''
    const mr = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: (cfg?.kbps || 250) * 1000 })
    const one = { mr, chunks: [] }
    mr.ondataavailable = e => { if (e.data && e.data.size) one.chunks.push(e.data) }
    mr.start(10000)
    if (paused) { try { mr.pause() } catch { /* ignore */ } }
    return one
  }

  // start for this call, and add a recorder if a second screen is shared mid-call
  useEffect(() => {
    if (!cfg?.on || !streams.length || !iid || ended || typeof MediaRecorder === 'undefined') return
    try {
      const r = rec.current
      if (r?.iid === iid) {
        streams.forEach(s => { if (!r.mrs.some(x => x.stream === s)) r.mrs.push({ ...newRecorder(s), stream: s }) })
        return
      }
      rec.current = { iid, mrs: streams.map(s => ({ ...newRecorder(s), stream: s })), t0: Date.now(), pauses: [], pausedAt: null }
      setState('recording'); setMsg('')
    } catch (e) { setState('error'); setMsg(e.message) }
  }, [cfg, streams, iid, ended])

  // pause during payment
  useEffect(() => {
    const r = rec.current; if (!r) return
    const at = Math.round((Date.now() - r.t0) / 1000)
    r.mrs.forEach(({ mr }) => { try { if (paused && mr.state === 'recording') mr.pause(); else if (!paused && mr.state === 'paused') mr.resume() } catch { /* ignore */ } })
    if (paused && r.pausedAt == null) { r.pausedAt = at; setState('paused') }
    else if (!paused && r.pausedAt != null) { r.pauses.push({ from: r.pausedAt, to: at }); r.pausedAt = null; setState('recording') }
  }, [paused])

  // stop ~1 minute into wrap-up, or when a new call starts
  useEffect(() => {
    const r = rec.current; if (!r || r.iid !== iid || !ended) return
    const t = setTimeout(() => finish(r), WRAP_MS)
    return () => clearTimeout(t)
  }, [ended, iid])
  useEffect(() => { const my = iid; return () => { const r = rec.current; if (r && r.iid === my) finish(r) } }, [iid])

  async function finish(r) {
    if (!r || r.done) return
    r.done = true
    const secs = Math.round((Date.now() - r.t0) / 1000)
    if (r.pausedAt != null) r.pauses.push({ from: r.pausedAt, to: secs })
    await Promise.all(r.mrs.map(({ mr }) => new Promise(res => { mr.onstop = res; try { mr.state === 'inactive' ? res() : mr.stop() } catch { res() } })))
    if (rec.current === r) rec.current = null
    const blobs = r.mrs.map(x => new Blob(x.chunks, { type: 'video/webm' })).filter(b => b.size)
    if (!blobs.length) return
    setState('uploading')
    let bytes = 0
    for (let n = 0; n < blobs.length; n++) {
      const name = n === 0 ? `${r.iid}.webm` : `${r.iid}-${n + 1}.webm`
      const { error } = await supabase.storage.from('screen-recordings').upload(name, blobs[n], { contentType: 'video/webm', upsert: false })
      if (error && !/exists/i.test(error.message)) { setState('error'); setMsg(`Screen recording didn’t upload: ${error.message}`); return }
      bytes += blobs[n].size
    }
    const { error: e2 } = await supabase.rpc('screen_rec_saved', { p_interaction: r.iid, p_secs: secs, p_bytes: bytes, p_pauses: r.pauses, p_screens: blobs.length })
    if (e2) { setState('error'); setMsg(e2.message); return }
    setState('saved')
  }

  const share = () => shareScreen().catch(e => setMsg(/denied|cancel/i.test(e.message) ? 'Screen sharing was cancelled.' : e.message))
  if (!cfg?.on) return null
  if (!iid && callMounts > 0) return null
  if (!streams.length) {
    return (
      <div style={S.box}>
        <span><b>Your company records your screen on calls.</b> Click Share screen and pick “Entire screen”. One screen is all you need; if you use two monitors you can add the second after. It only records while you’re on a call.</span>
        <button style={S.btn} onClick={share}>Share screen</button>
        {msg && <span style={{ color: 'light-dark(#b91c1c, #e86464)' }}>{msg}</span>}
      </div>
    )
  }
  const n = streams.length
  const label = state === 'paused' ? '⏸ Screen recording paused for payment' : state === 'uploading' ? 'Saving screen recording…' : state === 'saved' ? '✓ Screen recording saved' : state === 'error' ? msg : `● Recording ${n} screen${n > 1 ? 's' : ''}`
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ ...S.pill, ...(state === 'error' ? { color: 'light-dark(#b91c1c, #e86464)' } : {}) }} title="Your screen is recorded on calls for quality and coaching. Card details are never recorded.">{label}</span>
      {n < 4 && <button style={S.link} onClick={share}>{n === 1 ? 'Add a second screen (optional)' : 'Add another screen'}</button>}
    </span>
  )
}

const S = {
  box: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, background: 'light-dark(#FFF8E8, #392d13)', border: '1px solid light-dark(#F0DDB0, #64532b)', borderRadius: 10, padding: '8px 12px', margin: '6px 0' },
  btn: { padding: '6px 12px', fontSize: 12.5, fontWeight: 700, borderRadius: 8, border: 'none', background: '#0089A6', color: '#fff', cursor: 'pointer' },
  pill: { display: 'inline-block', fontSize: 11.5, fontWeight: 700, borderRadius: 999, padding: '2px 9px', background: 'light-dark(#FFE3DE, #3d1712)', color: 'light-dark(#8A2A1C, #ff9b8c)' },
  link: { background: 'none', border: 'none', padding: 0, fontSize: 11.5, fontWeight: 700, color: 'light-dark(#006E86, #7dd3e6)', textDecoration: 'underline', cursor: 'pointer' },
}
