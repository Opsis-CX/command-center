// ============================================================
//  Screen recording on calls (Becky 12/14, Rob's requirements 86 + 94).
//  Off unless the client's admin turns it on (Phone setup → Advanced engine → Screen recording).
//  When it's off this asks the server once per call and renders nothing.
//  When it's on: the CSR shares their screen once per page load (browsers require a click for that); each call is
//  recorded from connect through ~1 minute of wrap-up, paused while the call recording is paused for payment,
//  at 4 frames a second and ~250 kbps (about 2 MB a minute), then uploaded as one file after the call.
// ============================================================
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

let shared = null               // the shared screen stream, kept across calls for this page load
const listeners = new Set()
const notify = () => listeners.forEach(f => f(shared))
const WRAP_MS = 60000

async function shareScreen() {
  const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 4, width: { max: 1600 }, height: { max: 1000 } }, audio: false })
  s.getVideoTracks().forEach(t => t.addEventListener('ended', () => { if (shared === s) { shared = null; notify() } }))
  shared = s; notify()
  return s
}

export default function ScreenRecording({ iid, paused, ended }) {
  const [cfg, setCfg] = useState(null)
  const [stream, setStream] = useState(shared)
  const [state, setState] = useState('')       // '' | recording | paused | uploading | saved | error
  const [msg, setMsg] = useState('')
  const rec = useRef(null)                      // { iid, mr, chunks, t0, pauses, pausedAt }

  useEffect(() => { const f = s => setStream(s); listeners.add(f); return () => listeners.delete(f) }, [])
  useEffect(() => {
    setCfg(null)
    if (!iid) return
    let alive = true
    supabase.rpc('screen_rec_config', { p_interaction: iid }).then(({ data }) => { if (alive) setCfg(data || { on: false }) })
    return () => { alive = false }
  }, [iid])

  // start for this call
  useEffect(() => {
    if (!cfg?.on || !stream || !iid || ended || rec.current?.iid === iid) return
    if (typeof MediaRecorder === 'undefined') return
    const type = ['video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported?.(t)) || ''
    try {
      const mr = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: (cfg.kbps || 250) * 1000 })
      const r = { iid, mr, chunks: [], t0: Date.now(), pauses: [], pausedAt: null }
      mr.ondataavailable = e => { if (e.data && e.data.size) r.chunks.push(e.data) }
      mr.start(10000)
      rec.current = r; setState('recording'); setMsg('')
    } catch (e) { setState('error'); setMsg(e.message) }
  }, [cfg, stream, iid, ended])

  // pause during payment
  useEffect(() => {
    const r = rec.current; if (!r || r.mr.state === 'inactive') return
    const at = Math.round((Date.now() - r.t0) / 1000)
    if (paused && r.mr.state === 'recording') { r.mr.pause(); r.pausedAt = at; setState('paused') }
    else if (!paused && r.mr.state === 'paused') { r.mr.resume(); r.pauses.push({ from: r.pausedAt, to: at }); r.pausedAt = null; setState('recording') }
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
    await new Promise(res => { r.mr.onstop = res; try { r.mr.state === 'inactive' ? res() : r.mr.stop() } catch { res() } })
    if (rec.current === r) rec.current = null
    const blob = new Blob(r.chunks, { type: 'video/webm' })
    if (!blob.size) return
    setState('uploading')
    const { error } = await supabase.storage.from('screen-recordings').upload(`${r.iid}.webm`, blob, { contentType: 'video/webm', upsert: false })
    if (error && !/exists/i.test(error.message)) { setState('error'); setMsg(`Screen recording didn’t upload: ${error.message}`); return }
    const { error: e2 } = await supabase.rpc('screen_rec_saved', { p_interaction: r.iid, p_secs: secs, p_bytes: blob.size, p_pauses: r.pauses })
    if (e2) { setState('error'); setMsg(e2.message); return }
    setState('saved')
  }

  if (!cfg?.on) return null
  if (!stream) {
    return (
      <div style={S.box}>
        <span><b>Your company records your screen on calls.</b> Share your screen once (pick “Entire screen” so Acumatica is included). It only records while you’re on a call.</span>
        <button style={S.btn} onClick={() => shareScreen().catch(e => setMsg(e.message === 'Permission denied' ? 'Screen sharing was cancelled.' : e.message))}>Share screen</button>
        {msg && <span style={{ color: 'light-dark(#b91c1c, #e86464)' }}>{msg}</span>}
      </div>
    )
  }
  const label = state === 'paused' ? '⏸ Screen recording paused for payment' : state === 'uploading' ? 'Saving screen recording…' : state === 'saved' ? '✓ Screen recording saved' : state === 'error' ? msg : '● Screen recording'
  return <span style={{ ...S.pill, ...(state === 'error' ? { color: 'light-dark(#b91c1c, #e86464)' } : {}) }} title="Your screen is recorded on calls for quality and coaching. Card details are never recorded.">{label}</span>
}

const S = {
  box: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, background: 'light-dark(#FFF8E8, #392d13)', border: '1px solid light-dark(#F0DDB0, #64532b)', borderRadius: 10, padding: '8px 12px', margin: '6px 0' },
  btn: { padding: '6px 12px', fontSize: 12.5, fontWeight: 700, borderRadius: 8, border: 'none', background: '#0089A6', color: '#fff', cursor: 'pointer' },
  pill: { display: 'inline-block', fontSize: 11.5, fontWeight: 700, borderRadius: 999, padding: '2px 9px', background: 'light-dark(#FFE3DE, #3d1712)', color: 'light-dark(#8A2A1C, #ff9b8c)' },
}
