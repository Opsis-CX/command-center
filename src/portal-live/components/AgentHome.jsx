// ============================================================
//  AgentHome — the agent's home screen between calls (new portals, Becky 12/17, modeled on a service console):
//  a performance dashboard (my calls, why customers called, queues, handle time, service level, speed of
//  answer, CSAT, QA, customer mood, recent calls) and the open follow-ups list on the right.
//  Me / Team and Today / 7 days. Data: agent_home(client, scope, days) — scoped to this portal's account only.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const ACC = 'var(--gd, #00728A)'
const INK = 'light-dark(#0f172a, #e8eef0)'
const MUT = 'light-dark(#5b6b73, #9fb4bb)'
const LINE = 'light-dark(#e5eaee, #263238)'
const CARD = 'light-dark(#fff, #12191c)'
const SOFT = 'light-dark(#f5f7f9, #1a2327)'
const BLUE = '#0b72d9'
const PAL = ['#0b72d9', '#14b8a6', '#1e3a8a', '#5eead4', '#7c3aed', '#f59e0b', '#ec4899']
const mmss = s => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)
const tm = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const when = t => { const d = new Date(t); return d.toDateString() === new Date().toDateString() ? tm(t) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + tm(t) }

function Info({ text }) {
  const [on, setOn] = useState(false)
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)}>
      <span aria-label={text} tabIndex={0} onFocus={() => setOn(true)} onBlur={() => setOn(false)} style={{ width: 16, height: 16, borderRadius: 99, border: `1px solid ${MUT}`, color: MUT, fontSize: 10.5, fontWeight: 800, display: 'inline-grid', placeItems: 'center', cursor: 'help' }}>i</span>
      {on && <span role="tooltip" style={{ position: 'absolute', top: 'calc(100% + 8px)', left: '50%', transform: 'translateX(-50%)', zIndex: 40, width: 230, background: 'light-dark(#0f172a, #e8eef0)', color: 'light-dark(#fff, #0f172a)', fontSize: 12.5, fontWeight: 500, lineHeight: 1.4, padding: '8px 10px', borderRadius: 8, boxShadow: '0 8px 20px rgba(0,0,0,.2)' }}>{text}</span>}
    </span>
  )
}
function Tile({ title, def, children, span = 1, foot }) {
  return (
    <div style={{ gridColumn: `span ${span}`, background: CARD, border: `1px solid ${LINE}`, borderRadius: 14, padding: '14px 16px', display: 'flex', flexDirection: 'column', minHeight: 200, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}><b style={{ fontSize: 15.5 }}>{title}</b>{def && <Info text={def} />}</div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>{children}</div>
      {foot && <div style={{ fontSize: 12, color: MUT, marginTop: 8 }}>{foot}</div>}
    </div>
  )
}
function Big({ v, sub, color = ACC }) {
  return <div style={{ textAlign: 'center' }}><div style={{ fontSize: 64, fontWeight: 300, color, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>{v}</div>{sub && <div style={{ fontSize: 13, color: MUT, marginTop: 4 }}>{sub}</div>}</div>
}
function HBars({ rows }) {
  const max = Math.max(1, ...rows.map(r => r.n))
  if (!rows.length) return <div style={{ color: MUT, textAlign: 'center' }}>No calls yet.</div>
  return (
    <div style={{ display: 'grid', gap: 7 }}>
      {rows.map(r => (
        <div key={r.k} style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 40%) 1fr 34px', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
          <span style={{ textAlign: 'right', color: MUT, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.k}>{r.k}</span>
          <span style={{ height: 16, background: SOFT, borderRadius: 3 }}><span style={{ display: 'block', height: '100%', width: `${(100 * r.n) / max}%`, background: BLUE, borderRadius: 3 }} /></span>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{r.n}</span>
        </div>
      ))}
    </div>
  )
}
function Donut({ rows }) {
  const tot = rows.reduce((s, r) => s + r.n, 0)
  if (!tot) return <div style={{ color: MUT, textAlign: 'center' }}>No calls yet.</div>
  let a = -Math.PI / 2
  const R = 52, r0 = 32, cx = 64, cy = 64
  const arcs = rows.map((r, i) => {
    const a2 = a + (2 * Math.PI * r.n) / tot, large = a2 - a > Math.PI ? 1 : 0
    const p = (rr, ang) => `${cx + rr * Math.cos(ang)},${cy + rr * Math.sin(ang)}`
    const d = rows.length === 1 ? `M${cx},${cy - R}A${R},${R} 0 1 1 ${cx - 0.01},${cy - R}L${cx - 0.01},${cy - r0}A${r0},${r0} 0 1 0 ${cx},${cy - r0}Z`
      : `M${p(R, a)}A${R},${R} 0 ${large} 1 ${p(R, a2)}L${p(r0, a2)}A${r0},${r0} 0 ${large} 0 ${p(r0, a)}Z`
    a = a2
    return <path key={r.k} d={d} fill={PAL[i % PAL.length]} />
  })
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
      <svg width="128" height="128" viewBox="0 0 128 128">{arcs}<text x="64" y="70" textAnchor="middle" fontSize="20" fontWeight="700" fill="currentColor">{tot}</text></svg>
      <div style={{ display: 'grid', gap: 5, fontSize: 12.5 }}>{rows.map((r, i) => <span key={r.k} style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ width: 10, height: 10, borderRadius: 99, background: PAL[i % PAL.length] }} />{r.k} · {r.n}</span>)}</div>
    </div>
  )
}
function Gauge({ v, target, unit = '%', good = 'up' }) {
  if (v == null) return <Big v="—" />
  const ok = good === 'up' ? v >= target : v <= target
  return <Big v={`${v}${unit}`} sub={`Target ${good === 'up' ? '≥' : '≤'} ${target}${unit}`} color={ok ? 'light-dark(#0f7b5c, #3dd6a3)' : 'light-dark(#b45309, #e5b04a)'} />
}

export default function AgentHome({ clientId, status, registered, meName }) {
  const [scope, setScope] = useState(null)
  const [days, setDays] = useState(1)
  const [d, setD] = useState(null)
  const [at, setAt] = useState(null)
  const [err, setErr] = useState('')
  const load = useCallback(async (sc = scope, dy = days) => {
    const { data, error } = await supabase.rpc('agent_home', { p_client: clientId, p_scope: sc || 'me', p_days: dy })
    if (error) { setErr(error.message); return }
    setErr('')
    // no calls of your own this week yet: start on the team view so the screen isn't empty
    if (!sc && Number(data?.mine_7d || 0) === 0) { setScope('team'); return }
    if (!sc) setScope('me')
    setD(data); setAt(new Date())
  }, [clientId, scope, days])
  useEffect(() => { load(); const t = setInterval(() => load(), 60000); return () => clearInterval(t) }, [load])

  const seg = (on) => ({ border: 0, padding: '7px 14px', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit', background: on ? ACC : 'transparent', color: on ? '#fff' : INK })
  const my = scope === 'team' ? 'Team' : 'My'
  const range = days === 1 ? 'today' : `last ${days} days`
  const mood = d?.by_mood || {}
  const moodRows = [['Positive', mood.positive], ['Neutral', mood.neutral], ['Negative', mood.negative]].filter(([, n]) => n > 0).map(([k, n]) => ({ k, n }))

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(300px, 380px)', gap: 16, marginTop: 16, alignItems: 'start', color: INK }} className="agent-home">
      <style>{'@media (max-width: 1100px){.agent-home{grid-template-columns:minmax(0,1fr) !important}} .agent-home .tiles{grid-template-columns:repeat(3,minmax(0,1fr))} @media (max-width: 820px){.agent-home .tiles{grid-template-columns:minmax(0,1fr)}}'}</style>
      <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, padding: 16, minWidth: 0 }}>
        <div style={{ borderBottom: `1px solid ${LINE}`, marginBottom: 14 }}><span style={{ display: 'inline-block', padding: '4px 2px 10px', borderBottom: `3px solid ${ACC}`, fontWeight: 800, fontSize: 15 }}>Performance</span></div>
        <div style={{ background: SOFT, borderRadius: 12, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <span aria-hidden="true" style={{ width: 38, height: 38, borderRadius: 99, background: ACC, display: 'grid', placeItems: 'center', color: '#fff', fontSize: 18 }}>◔</span>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 12.5, color: MUT }}>Dashboard</div>
            <div style={{ fontSize: 24, fontWeight: 700 }}>{scope === 'team' ? 'Team Dashboard' : 'Agent’s Dashboard'}</div>
            <div style={{ fontSize: 12.5, color: MUT }}>As of {at ? at.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '…'} · Viewing as {meName || 'you'}</div>
          </div>
          <div style={{ display: 'inline-flex', border: `1px solid ${LINE}`, borderRadius: 999, overflow: 'hidden', background: CARD }}>
            <button style={seg(scope !== 'team')} onClick={() => { setScope('me'); load('me', days) }}>Me</button>
            <button style={seg(scope === 'team')} onClick={() => { setScope('team'); load('team', days) }}>Team</button>
          </div>
          <div style={{ display: 'inline-flex', border: `1px solid ${LINE}`, borderRadius: 999, overflow: 'hidden', background: CARD }}>
            <button style={seg(days === 1)} onClick={() => { setDays(1); load(scope, 1) }}>Today</button>
            <button style={seg(days === 7)} onClick={() => { setDays(7); load(scope, 7) }}>7 days</button>
          </div>
          <button onClick={() => load()} style={{ border: `1px solid ${LINE}`, background: CARD, color: INK, borderRadius: 999, padding: '7px 14px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Refresh</button>
        </div>
        {err && <div style={{ color: 'light-dark(#b42318, #ff9b8f)', marginBottom: 10 }}>{err}</div>}
        {!d ? <div style={{ color: MUT, padding: 30 }}>Loading…</div> : (<>
          <div className="tiles" style={{ display: 'grid', gap: 12 }}>
            <Tile title={`${my} Calls`} def="Calls answered in this period." foot={`Answered ${range}`}><Big v={d.handled} /></Tile>
            <Tile title="Why Customers Called" def="Calls by the disposition saved at the end of each call.">{<HBars rows={d.by_reason || []} />}</Tile>
            <Tile title="Calls by Queue" def="Answered calls split by the queue the caller came through.">{<Donut rows={d.by_queue || []} />}</Tile>
            <Tile title="Avg Handle Time" def="Talk time plus after-call work, averaged per answered call. Lower is faster, but not at the cost of fixing the issue." foot={`Talk + wrap-up · hold avg ${mmss(d.hold)} · wrap-up avg ${mmss(d.acw)}`}><Big v={mmss(d.aht)} /></Tile>
            <Tile title="Service Level" def="Share of answered calls picked up within 20 seconds of joining the queue."><Gauge v={d.sl} target={80} /></Tile>
            <Tile title="Speed of Answer" def="Average time callers waited in the queue before someone answered."><Big v={mmss(d.asa)} sub="Avg wait before answer" /></Tile>
            <Tile title="Customer Satisfaction" def="Average post-call survey score, 1 to 5, from customers who answered the survey."><Gauge v={d.csat} target={4.5} unit="" /></Tile>
            <Tile title="Quality Score" def="Average AI QA score on scored calls: how many checklist steps were done well."><Gauge v={d.qa} target={85} /></Tile>
            <Tile title="Customer Mood" def="How customers sounded by the end of the call, from the AI summary.">{moodRows.length ? <HBars rows={moodRows} /> : <div style={{ color: MUT, textAlign: 'center' }}>No mood readings yet.</div>}</Tile>
          </div>
          <div style={{ marginTop: 14, border: `1px solid ${LINE}`, borderRadius: 14, overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', fontWeight: 700, fontSize: 15.5, display: 'flex', gap: 8, alignItems: 'center' }}>Recent Calls <Info text="The latest answered calls in this view." /></div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                <thead><tr>{['Time', 'Customer', scope === 'team' ? 'Agent' : null, 'Disposition', 'Talk', 'CSAT'].filter(Boolean).map(h => <th key={h} style={{ textAlign: 'left', padding: '8px 16px', background: SOFT, color: MUT, fontSize: 12, fontWeight: 700 }}>{h}</th>)}</tr></thead>
                <tbody>{(d.recent || []).map(r => (
                  <tr key={r.id} style={{ borderTop: `1px solid ${LINE}` }}>
                    <td style={{ padding: '8px 16px', whiteSpace: 'nowrap' }}>{when(r.at)}</td><td style={{ padding: '8px 16px' }}>{r.customer || '—'}</td>
                    {scope === 'team' && <td style={{ padding: '8px 16px' }}>{r.agent || '—'}</td>}
                    <td style={{ padding: '8px 16px' }}>{r.dispo}</td><td style={{ padding: '8px 16px' }}>{mmss(r.talk)}</td><td style={{ padding: '8px 16px' }}>{r.csat ?? '—'}</td>
                  </tr>))}
                  {!(d.recent || []).length && <tr><td colSpan={6} style={{ padding: 16, color: MUT }}>No calls in this view yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>)}
      </section>

      <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
        <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, padding: 18, textAlign: 'center' }}>
          <span aria-hidden="true" style={{ width: 56, height: 56, borderRadius: 999, display: 'inline-grid', placeItems: 'center', background: status === 'ready' ? 'light-dark(#E3F4EC, #133920)' : SOFT, boxShadow: status === 'ready' ? '0 0 0 9px rgba(31,157,99,.10)' : 'none' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={status === 'ready' ? '#1F9D63' : '#94a3b8'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg>
          </span>
          <div style={{ fontSize: 18, fontWeight: 800, marginTop: 10 }}>{status === 'ready' ? (registered ? 'Waiting for your next call…' : 'Connecting your phone…') : 'You’re not Ready'}</div>
          <div style={{ fontSize: 13.5, color: MUT }}>{status === 'ready' ? 'Calls open the console on their own.' : 'Switch to Ready at the top to take calls.'}</div>
        </section>
        <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, overflow: 'hidden' }}>
          <div style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ fontSize: 17, flex: 1 }}>Open Follow-ups</b><Info text="Calls from the last 7 days that still need something: follow-ups, escalations, complaints, callback requests, and callers who hung up after waiting 30 seconds or more." /></div>
          <div style={{ background: SOFT, padding: '12px 16px', display: 'flex', gap: 12, alignItems: 'center' }}>
            <span aria-hidden="true" style={{ width: 40, height: 40, borderRadius: 999, background: '#ec4899', display: 'grid', placeItems: 'center', color: '#fff', fontSize: 18 }}>▣</span>
            <div><div style={{ fontWeight: 800 }}>{scope === 'team' ? 'All Open Follow-ups' : 'My Open Follow-ups'}</div><div style={{ fontSize: 12.5, color: MUT }}>{d?.open_count ?? 0} item{d?.open_count === 1 ? '' : 's'} · newest first</div></div>
          </div>
          <div style={{ maxHeight: 'calc(100vh - 360px)', overflowY: 'auto' }}>
            {(d?.open || []).map(o => (
              <div key={o.id} style={{ padding: '12px 16px', borderTop: `1px solid ${LINE}`, display: 'grid', gridTemplateColumns: '96px 1fr', rowGap: 3, fontSize: 13.5 }}>
                <span style={{ color: MUT }}>Customer:</span><span>{o.customer || `Caller …${o.last4 || ''}`}</span>
                <span style={{ color: MUT }}>Subject:</span><span style={{ color: ACC, fontWeight: 600 }}>{o.subject}</span>
                <span style={{ color: MUT }}>Priority:</span><span style={{ color: o.priority === 'High' ? 'light-dark(#b42318, #ff9b8f)' : INK, fontWeight: o.priority === 'High' ? 700 : 400 }}>{o.priority}</span>
                <span style={{ color: MUT }}>Owner:</span><span>{o.owner || 'Unassigned'}</span>
                <span style={{ color: MUT }}>Opened:</span><span>{when(o.at)}</span>
              </div>
            ))}
            {d && !(d.open || []).length && <div style={{ padding: 16, color: MUT }}>Nothing open. Nice work.</div>}
          </div>
        </section>
      </div>
    </div>
  )
}
