// ============================================================
//  WallboardLive — the Wallboard for new portals (Becky 12/17). GarageCo keeps SupervisorWallboard.
//  Live (sup_now, every 5 s): queue, agents by state. Today (ov_metrics, every minute): the same numbers as the
//  Overview — service level, ASA, abandon, AHT, ACW, QA, CSAT, sentiment. Leaderboard: this week from ov_metrics.
//  TV mode = full screen. TV links (sign-in-free screens) come from CxLiveBoard.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import CxLiveBoard from './CxLiveBoard'

const LINE = 'light-dark(#E2E8EC, #1B2C33)'
const MUTED = 'light-dark(#5B6B73, #9DB2BA)'
const CARD = 'light-dark(#fff, #0A181D)'
const SOFT = 'light-dark(#F3F6F8, #0E1E24)'
const GREEN = 'light-dark(#0F7B5C, #3DD6A3)'
const RED = 'light-dark(#B42318, #ff9b8f)'
const AMBER = 'light-dark(#8A5A00, #e5b04a)'
const TEAL = 'var(--gd, #00728A)'
const mmss = s => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)
const ymd = d => d.toLocaleDateString('en-CA')
const STATE = { on_call: ['On a call', TEAL], ringing: ['Ringing', TEAL], ready: ['Ready', GREEN], wrap: ['Wrapping up', 'light-dark(#6D28D9, #b79cf5)'], not_ready: ['Not ready', AMBER], offline: ['Logged out', MUTED] }
const MEDAL = ['#D4A017', '#A8B0B8', '#C08552']
const card = { background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, padding: '14px 16px', minWidth: 0 }

function Big({ label, value, tone, sub, tv }) {
  return (
    <div style={card}>
      <div style={{ fontSize: tv ? 15 : 13, color: MUTED, fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: tv ? 46 : 32, fontWeight: 800, color: tone || 'inherit', fontVariantNumeric: 'tabular-nums', lineHeight: 1.15, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: MUTED }}>{sub}</div>}
    </div>
  )
}
const toneHi = (v, good, ok) => (v == null ? undefined : v >= good ? GREEN : v >= ok ? AMBER : RED)
const toneLo = (v, good, ok) => (v == null ? undefined : v <= good ? GREEN : v <= ok ? AMBER : RED)

export default function WallboardLive({ clientId }) {
  const [now, setNow] = useState(null)
  const [today, setToday] = useState(null)
  const [week, setWeek] = useState(null)
  const [tv, setTv] = useState(false)
  const [, tick] = useState(0)
  const loadNow = useCallback(() => supabase.rpc('sup_now', clientId ? { p_client: clientId } : {}).then(({ data }) => data && setNow(data)), [clientId])
  const loadToday = useCallback(() => {
    const t = new Date(), w = new Date(); w.setDate(t.getDate() - ((t.getDay() + 6) % 7))
    supabase.rpc('ov_metrics', { p_client: clientId || null, p_start: ymd(t), p_end: ymd(t) }).then(({ data }) => data && setToday(data))
    supabase.rpc('ov_metrics', { p_client: clientId || null, p_start: ymd(w), p_end: ymd(t) }).then(({ data }) => data && setWeek(data))
  }, [clientId])
  useEffect(() => { loadNow(); const a = setInterval(loadNow, 5000); return () => clearInterval(a) }, [loadNow])
  useEffect(() => { loadToday(); const a = setInterval(loadToday, 60000); return () => clearInterval(a) }, [loadToday])
  useEffect(() => { const a = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(a) }, [])
  useEffect(() => {
    if (!tv) return
    const el = document.documentElement
    el.requestFullscreen?.().catch(() => {})
    const off = () => { if (!document.fullscreenElement) setTv(false) }
    document.addEventListener('fullscreenchange', off)
    return () => { document.removeEventListener('fullscreenchange', off); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}) }
  }, [tv])

  const tt = now?.totals || {}, c = today?.cur || {}
  const agents = (now?.agents || []).filter(a => a.state !== 'offline')
  const since = t => (t ? Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / 1000)) : null)
  const ag = week?.agents || []
  const boards = [
    ['Most calls handled', 'this week', ag.slice().sort((a, b) => b.handled - a.handled), r => r.handled],
    ['Top QA score', 'this week · min. 10 calls', ag.filter(a => a.handled >= 10 && a.qa != null).sort((a, b) => b.qa - a.qa), r => `${r.qa}%`],
    ['Happiest customers', 'avg CSAT this week', ag.filter(a => a.csat != null).sort((a, b) => b.csat - a.csat), r => Number(r.csat).toFixed(2)],
    ['Resolved first call', 'FCR this week · min. 10 calls', ag.filter(a => a.handled >= 10 && a.fcr != null).sort((a, b) => b.fcr - a.fcr), r => `${r.fcr}%`],
  ]
  const short = n => { const p = String(n || '').split(' '); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : n }

  return (
    <div style={{ display: 'grid', gap: 14, ...(tv ? { position: 'fixed', inset: 0, zIndex: 100, overflow: 'auto', padding: 20, background: 'light-dark(#F3F6F8, #061014)' } : {}) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: tv ? 30 : 22, fontWeight: 800 }}>{new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} <span style={{ fontSize: 14, color: MUTED, fontWeight: 600 }}>live · today’s numbers refresh every minute</span></div>
        <button onClick={() => setTv(v => !v)} style={{ border: `1px solid ${LINE}`, background: CARD, color: 'inherit', borderRadius: 10, padding: '7px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 36, fontFamily: 'inherit' }}>{tv ? 'Exit TV mode' : 'TV mode'}</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <Big tv={tv} label="Calls in queue" value={tt.in_queue ?? '—'} tone={tt.in_queue > 3 ? RED : tt.in_queue > 0 ? AMBER : GREEN} />
        <Big tv={tv} label="Longest wait" value={mmss(tt.longest_wait)} tone={toneLo(tt.longest_wait, 20, 60)} />
        <Big tv={tv} label="Ready" value={tt.ready ?? '—'} tone={GREEN} />
        <Big tv={tv} label="On a call" value={tt.on_call ?? '—'} tone={TEAL} />
        <Big tv={tv} label="Wrapping up" value={tt.wrap ?? '—'} />
        <Big tv={tv} label="Not ready" value={tt.not_ready ?? '—'} tone={AMBER} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <Big tv={tv} label="Calls today" value={c.offered ?? '—'} sub={`${c.handled ?? 0} handled`} />
        <Big tv={tv} label="Service level" value={c.service_level == null ? '—' : `${c.service_level}%`} tone={toneHi(c.service_level, 80, 70)} sub="answered within target" />
        <Big tv={tv} label="Avg speed of answer" value={mmss(c.asa)} tone={toneLo(c.asa, 20, 45)} />
        <Big tv={tv} label="Abandon rate" value={c.abandon_rate == null ? '—' : `${c.abandon_rate}%`} tone={toneLo(c.abandon_rate, 5, 10)} />
        <Big tv={tv} label="AHT" value={mmss(c.aht)} sub={`ACW ${mmss(c.acw)} · hold ${mmss(c.hold)}`} />
        <Big tv={tv} label="QA score" value={c.qa == null ? '—' : `${Math.round(c.qa)}%`} tone={toneHi(c.qa, 85, 75)} />
        <Big tv={tv} label="CSAT" value={c.csat == null ? '—' : Number(c.csat).toFixed(2)} tone={toneHi(c.csat, 4.2, 3.6)} sub="out of 5" />
        <Big tv={tv} label="Happy callers" value={c.sent_pos == null ? '—' : `${c.sent_pos}%`} tone={toneHi(c.sent_pos, 70, 55)} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))', gap: 14 }}>
        <div style={card}>
          <div style={{ fontSize: tv ? 22 : 17, fontWeight: 800, marginBottom: 10 }}>🏆 Leaderboard</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
            {boards.map(([t, hint, rows, val]) => (
              <div key={t} style={{ background: SOFT, borderRadius: 12, padding: '10px 12px' }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: TEAL }}>{t}</div>
                <div style={{ fontSize: 11, color: MUTED, marginBottom: 6 }}>{hint}</div>
                {rows.slice(0, 3).map((r, i) => (
                  <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0' }}>
                    <span style={{ width: 22, height: 22, borderRadius: 999, background: MEDAL[i], color: '#fff', fontSize: 11, fontWeight: 800, display: 'inline-grid', placeItems: 'center' }}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: i === 0 ? 800 : 600, fontSize: tv ? 16 : 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{short(r.name)}</span>
                    <span style={{ fontWeight: 800, fontSize: tv ? 18 : 15, fontVariantNumeric: 'tabular-nums' }}>{val(r)}</span>
                  </div>))}
                {!rows.length && <div style={{ fontSize: 12.5, color: MUTED }}>Not enough calls yet</div>}
              </div>))}
          </div>
        </div>
        <div style={card}>
          <div style={{ fontSize: tv ? 22 : 17, fontWeight: 800, marginBottom: 10 }}>Queues right now</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: tv ? 16 : 14 }}>
            <thead><tr>{['Queue', 'Waiting', 'Longest', 'Ready', 'On calls', 'SL today'].map((h, i) => <th key={h} style={{ textAlign: i ? 'right' : 'left', color: MUTED, fontSize: 12, padding: '6px 8px', borderBottom: `1px solid ${LINE}` }}>{h}</th>)}</tr></thead>
            <tbody>{(now?.queues || []).map(q => (
              <tr key={q.line_id + q.queue}>
                <td style={{ padding: '8px', borderBottom: `1px solid ${LINE}`, fontWeight: 700 }}>{q.label}</td>
                <td style={{ padding: '8px', borderBottom: `1px solid ${LINE}`, textAlign: 'right', fontWeight: 800, color: q.waiting > 0 ? AMBER : 'inherit' }}>{q.waiting}</td>
                <td style={{ padding: '8px', borderBottom: `1px solid ${LINE}`, textAlign: 'right' }}>{q.longest ? mmss(q.longest) : '—'}</td>
                <td style={{ padding: '8px', borderBottom: `1px solid ${LINE}`, textAlign: 'right' }}>{q.ready}</td>
                <td style={{ padding: '8px', borderBottom: `1px solid ${LINE}`, textAlign: 'right' }}>{q.on_call}</td>
                <td style={{ padding: '8px', borderBottom: `1px solid ${LINE}`, textAlign: 'right', fontWeight: 800, color: toneHi(q.sl, 80, 70) }}>{q.sl == null ? '—' : `${q.sl}%`}</td>
              </tr>))}</tbody>
          </table>
        </div>
      </div>

      <div style={card}>
        <div style={{ fontSize: tv ? 22 : 17, fontWeight: 800, marginBottom: 10 }}>Agents ({agents.length} logged in)</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 }}>
          {agents.map(a => {
            const [lab, col] = STATE[a.state] || STATE.offline
            return (
              <div key={a.id} style={{ border: `1px solid ${LINE}`, borderLeft: `5px solid ${col}`, borderRadius: 12, padding: '10px 12px' }}>
                <div style={{ fontWeight: 800, fontSize: tv ? 17 : 14.5 }}>{a.name}</div>
                <div style={{ fontSize: 13, color: col, fontWeight: 700 }}>{lab}{a.state === 'not_ready' && a.reason ? ` · ${a.reason}` : ''} · {mmss(since(a.since))}</div>
                <div style={{ fontSize: 12, color: MUTED }}>{a.handled || 0} calls today{a.call_with ? ` · with ${a.call_with}` : ''}</div>
              </div>)
          })}
          {!agents.length && <div style={{ color: MUTED }}>Nobody is logged in right now.</div>}
        </div>
      </div>
      {!tv && <CxLiveBoard clientId={clientId} controls={false} links />}
    </div>
  )
}
