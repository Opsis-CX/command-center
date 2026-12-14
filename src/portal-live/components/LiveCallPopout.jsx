// ============================================================
//  Live sentiment on the Supervisor page (Becky 12/14, Rob's requirement 105).
//  MoodChip: the word + color for a live call's mood, with its trend.
//  LiveCallPopout: opens when a supervisor clicks a live call — mood over the call, the last lines of the
//  transcript, what live assist is prompting the CSR, and Listen / Whisper / Barge.
//  Light on purpose: no new AI calls (cx-transcript already scores sentiment), and the detail RPC only runs
//  every 5 seconds while a pop-out is open.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export const MOOD = {
  Upset: { bg: 'light-dark(#FFE3DE, #3d1712)', fg: 'light-dark(#8A2A1C, #ff9b8c)' },
  Tense: { bg: 'light-dark(#FFF0C2, #3a2e0c)', fg: 'light-dark(#6B4700, #f2c55c)' },
  Neutral: { bg: 'light-dark(#E6EEF1, #243034)', fg: 'light-dark(#2E3D44, #c3d0d5)' },
  Calm: { bg: 'light-dark(#D7F2E3, #123323)', fg: 'light-dark(#14532D, #8fdcae)' },
}
const TREND = { better: '↑ Getting better', worse: '↓ Getting worse', steady: '→ No change' }
const mmss = s => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)
const word = s => (s == null ? null : s <= -0.5 ? 'Upset' : s < -0.15 ? 'Tense' : s < 0.3 ? 'Neutral' : 'Calm')

export function MoodChip({ mood, trend }) {
  if (!mood) return <span style={{ color: 'light-dark(#64748b, #9fb4bb)' }}>—</span>
  const c = MOOD[mood] || MOOD.Neutral
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 3 }}>
      <span style={{ background: c.bg, color: c.fg, fontWeight: 700, borderRadius: 999, padding: '2px 10px', fontSize: 12.5, alignSelf: 'flex-start' }}>{mood}</span>
      {trend && trend !== 'steady' && <span style={{ fontSize: 11.5, fontWeight: 600, color: trend === 'worse' ? MOOD.Upset.fg : MOOD.Calm.fg }}>{TREND[trend]}</span>}
    </span>
  )
}

// Turns the mood log [{t, s}] into colored stretches for the timeline bar.
function stretches(log, secs) {
  const pts = (log || []).filter(p => p && p.t != null)
  if (!pts.length) return []
  const out = []
  pts.forEach((p, n) => {
    const w = word(Number(p.s)), end = n + 1 < pts.length ? pts[n + 1].t : Math.max(secs || p.t, p.t + 1)
    const last = out[out.length - 1]
    if (last && last.mood === w) last.end = end
    else out.push({ mood: w, start: n === 0 ? 0 : p.t, end })
  })
  return out
}

export default function LiveCallPopout({ call, clientId, modes = ['listen', 'whisper', 'barge'], canMonitor, monitoring, onJoin, onLeave, onClose }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    const load = async () => {
      const { data, error } = await supabase.rpc('cx_live_call_detail', clientId ? { p_id: call.id, p_client: clientId } : { p_id: call.id })
      if (!live) return
      if (error) setErr(error.message); else { setErr(''); setD(data) }
    }
    load(); const t = setInterval(load, 5000)
    return () => { live = false; clearInterval(t) }
  }, [call.id, clientId])
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const parts = stretches(d?.mood_log, d?.secs)
  const ended = d && !['connected', 'held', 'ringing', 'queued'].includes(d.status)

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(2, 17, 22, 0.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 80 }}>
      <div role="dialog" aria-label="Live call detail" onClick={e => e.stopPropagation()}
        style={{ width: 640, maxWidth: '92vw', maxHeight: '80vh', overflowY: 'auto', background: 'light-dark(#FCFEFE, #161d21)', color: 'light-dark(#021116, #e8eef0)', borderRadius: 16, padding: '22px 24px', display: 'grid', gap: 14, boxShadow: '0 20px 50px rgba(2, 17, 22, 0.25)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{call.agent || 'CSR'} · {[call.brand, call.location].filter(Boolean).join(' · ') || call.customer}</div>
            <div style={{ fontSize: 13.5, color: 'light-dark(#3A4A52, #b3c1c7)', marginTop: 4 }}>
              {call.customer} · on the call {mmss(d?.secs ?? call.wait_secs)}{d?.recording_paused ? ' · recording paused for payment' : ''}{ended ? ' · call ended' : ''}
            </div>
          </div>
          <span style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <MoodChip mood={d?.mood || call.mood} trend={call.trend} />
            <button aria-label="Close" onClick={onClose} style={{ width: 40, height: 40, borderRadius: 10, border: '1px solid light-dark(#CFE6EE, #3a464c)', background: 'transparent', color: 'inherit', fontSize: 16, cursor: 'pointer' }}>✕</button>
          </span>
        </div>

        <div>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Mood over the call</div>
          {parts.length ? (
            <>
              <div style={{ display: 'flex', height: 16, borderRadius: 6, overflow: 'hidden' }}>
                {parts.map((p, n) => <div key={n} style={{ flex: Math.max(1, p.end - p.start), background: (MOOD[p.mood] || MOOD.Neutral).bg }} title={`${p.mood} ${mmss(p.start)}–${mmss(p.end)}`} />)}
              </div>
              <div style={{ fontSize: 12, color: 'light-dark(#3A4A52, #b3c1c7)', marginTop: 6 }}>
                {parts.map(p => `${p.mood} ${mmss(p.start)}–${mmss(p.end)}`).join(' · ')}
              </div>
            </>
          ) : <div style={{ fontSize: 12.5, color: 'light-dark(#64748b, #9fb4bb)' }}>Mood shows once the caller has said a few things.</div>}
        </div>

        <div style={{ background: 'light-dark(#F3F9FB, #0f1518)', borderRadius: 10, padding: '10px 14px', display: 'grid', gap: 6, fontSize: 13.5, lineHeight: 1.45 }}>
          {(d?.lines || []).length === 0 && <div style={{ color: 'light-dark(#64748b, #9fb4bb)' }}>No transcript yet.</div>}
          {(d?.lines || []).map(l => (
            <div key={l.id}><b>{l.speaker === 'customer' ? 'Customer' : (call.agent || 'CSR')}</b> — {l.text}</div>
          ))}
        </div>

        {(d?.next || d?.alert) && (
          <div style={{ background: 'light-dark(#E1F3FA, #10262d)', borderRadius: 10, padding: '10px 14px', fontSize: 13.5, display: 'grid', gap: 4 }}>
            {d?.next && <div><b>Live assist is prompting:</b> {d.next}</div>}
            {d?.alert && <div style={{ color: MOOD.Upset.fg }}><b>Alert:</b> {d.alert}</div>}
          </div>
        )}

        {canMonitor && !ended && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {['listen', 'whisper', 'barge'].filter(m => modes.includes(m)).map(m => {
              const on = monitoring?.id === call.id && monitoring.mode === m
              return (
                <button key={m} onClick={() => onJoin(call.id, m, call.customer)}
                  style={{ height: 40, padding: '0 16px', borderRadius: 10, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', border: on ? 'none' : '1px solid light-dark(#9FB9C1, #3a464c)', background: on ? '#0089A6' : 'transparent', color: on ? '#FCFEFE' : 'inherit' }}>
                  {m === 'listen' ? 'Listen' : m === 'whisper' ? 'Whisper' : 'Barge'}
                </button>
              )
            })}
            {monitoring?.id === call.id && <button onClick={onLeave} style={{ height: 40, padding: '0 16px', borderRadius: 10, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', border: '1px solid light-dark(#fecaca, #642b2b)', background: 'light-dark(#fee2e2, #391313)', color: 'inherit' }}>Stop</button>}
          </div>
        )}
        {err && <div style={{ color: 'light-dark(#b91c1c, #e86464)', fontSize: 13 }}>{err}</div>}
      </div>
    </div>
  )
}
