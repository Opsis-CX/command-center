// ============================================================
//  PortalOverview — the Overview for new portals (Becky 12/17). GarageCo keeps its own Overview.
//  Pick a layout (Customer support · Home services · Sales & speed to lead) or customize: add, remove and
//  reorder tiles. Saved per person (ov_layout_set); admins can save a layout as the default for everyone.
//  Data: ov_metrics(client, start, end) — current period plus the same number of days before it.
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

const TEAL = 'var(--gd, #00728A)'
const LINE = 'light-dark(#E2E8EC, #1B2C33)'
const MUTED = 'light-dark(#5B6B73, #9DB2BA)'
const SOFT = 'light-dark(#F3F6F8, #0E1E24)'
const INK = 'light-dark(#0B1A20, #E6F1F5)'
const CARD = 'light-dark(#fff, #0A181D)'
const GREEN = 'var(--gd, #00728A)'
const RED = 'light-dark(#B42318, #ff9b8f)'
const AMBER = 'light-dark(#8A5A00, #e5b04a)'
const S = {
  card: { background: CARD, color: INK, border: `1px solid ${LINE}`, borderRadius: 16, padding: '16px 18px', minWidth: 0 },
  h3: { fontSize: 15.5, fontWeight: 800, margin: 0 },
  sub: { color: MUTED, fontSize: 13, margin: '2px 0 0' },
  btn: { border: `1px solid ${LINE}`, background: CARD, color: 'inherit', borderRadius: 10, padding: '7px 12px', fontWeight: 700, cursor: 'pointer', minHeight: 36, fontFamily: 'inherit', fontSize: 13.5 },
  sm: { border: `1px solid ${LINE}`, background: CARD, color: 'inherit', borderRadius: 8, padding: '3px 9px', fontWeight: 700, cursor: 'pointer', minHeight: 30, fontFamily: 'inherit', fontSize: 12.5 },
  pri: { border: 0, background: TEAL, color: '#fff', borderRadius: 10, padding: '7px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 36, fontFamily: 'inherit', fontSize: 13.5 },
  th: { textAlign: 'left', fontSize: 12, color: MUTED, fontWeight: 700, padding: '8px 10px', borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap', background: SOFT },
  thn: { textAlign: 'right', fontSize: 12, color: MUTED, fontWeight: 700, padding: '8px 10px', borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap', background: SOFT },
  td: { padding: '9px 10px', borderBottom: `1px solid ${LINE}`, fontSize: 14 },
  tdn: { padding: '9px 10px', borderBottom: `1px solid ${LINE}`, fontSize: 14, textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
}
const mmss = s => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)
const num = v => (v == null ? '—' : Number(v).toLocaleString())
const pct = v => (v == null ? '—' : `${v}%`)
const dec = v => (v == null ? '—' : Number(v).toFixed(1))
// Business review periods: [start, end, label, compared-with label] — whole weeks (Mon–Sun), months, quarters
function reviewRange(kind) {
  const iso = d => d.toLocaleDateString('en-CA'), now = new Date(), t = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (kind === 'month') { const a = new Date(t.getFullYear(), t.getMonth() - 1, 1), b = new Date(t.getFullYear(), t.getMonth(), 0); return [iso(a), iso(b), a.toLocaleDateString([], { month: 'long', year: 'numeric' }), 'the month before'] }
  if (kind === 'quarter') { const q = Math.floor(t.getMonth() / 3), a = new Date(t.getFullYear(), (q - 1) * 3, 1), b = new Date(t.getFullYear(), q * 3, 0); return [iso(a), iso(b), `Q${((q + 3) % 4) + 1} ${a.getFullYear()}`, 'the quarter before'] }
  const dow = (t.getDay() + 6) % 7, a = new Date(t.getFullYear(), t.getMonth(), t.getDate() - dow - 7), b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6)
  return [iso(a), iso(b), `Week of ${a.toLocaleDateString([], { month: 'short', day: 'numeric' })}`, 'the week before']
}
const queueName = q => ({ main: 'Main', english: 'English', spanish: 'Spanish' }[q] || (q ? q[0].toUpperCase() + q.slice(1) : 'Main'))

// ---------------- the tiles ----------------
// fmt: how to show it · good: 'up' or 'down' (which way is better) · def: the ⓘ definition
const KPIS = {
  offered: { label: 'Calls offered', fmt: num, good: null, group: 'Volume & speed', def: 'Inbound calls that reached a queue in this period.' },
  handled: { label: 'Calls handled', fmt: num, good: 'up', group: 'Volume & speed', def: 'Inbound calls an agent answered.' },
  service_level: { label: 'Service level', fmt: pct, good: 'up', group: 'Volume & speed', def: 'Share of calls answered within the line’s target (20 seconds unless you changed it). Callers who hung up in under 5 seconds are left out.' },
  asa: { label: 'Avg speed of answer', fmt: mmss, good: 'down', group: 'Volume & speed', def: 'Average time an answered caller waited in queue before an agent picked up.' },
  abandon_rate: { label: 'Abandon rate', fmt: pct, good: 'down', group: 'Volume & speed', def: 'Share of callers who hung up in queue after 5 seconds or more, or left to get a callback.' },
  longest_wait: { label: 'Longest wait', fmt: mmss, good: 'down', group: 'Volume & speed', def: 'The longest any caller waited in queue in this period.' },
  callbacks: { label: 'Callbacks requested', fmt: num, good: 'down', group: 'Volume & speed', def: 'Callers who chose a callback instead of waiting.' },
  aht: { label: 'Avg handle time (AHT)', fmt: mmss, good: 'down', group: 'Handling time', def: 'Talk time plus hold time plus after-call work, per handled call.' },
  talk: { label: 'Avg talk time', fmt: mmss, good: null, group: 'Handling time', def: 'Time talking with the caller, per handled call. Hold time is not included.' },
  hold: { label: 'Avg hold time', fmt: mmss, good: 'down', group: 'Handling time', def: 'Time callers spent on hold, averaged over all handled calls.' },
  hold_pct: { label: 'Calls with a hold', fmt: pct, good: 'down', group: 'Handling time', def: 'Share of handled calls where the agent put the caller on hold at least once.' },
  acw: { label: 'Avg after-call work (ACW)', fmt: mmss, good: 'down', group: 'Handling time', def: 'Time agents spent wrapping up after the call: notes and disposition.' },
  transfer_rate: { label: 'Transfer rate', fmt: pct, good: 'down', group: 'Handling time', def: 'Share of handled calls that were transferred to someone else.' },
  fcr: { label: 'First contact resolution', fmt: pct, good: 'up', group: 'Quality & customer', def: 'Share of scored calls where the caller’s issue was resolved on that call, as judged by AI QA.' },
  csat: { label: 'CSAT', fmt: v => (v == null ? '—' : `${Number(v).toFixed(2)} / 5`), good: 'up', group: 'Quality & customer', def: 'Average after-call survey score, 1 to 5.' },
  csat_top: { label: 'Satisfied callers', fmt: pct, good: 'up', group: 'Quality & customer', def: 'Share of survey answers that were 4 or 5.' },
  qa: { label: 'QA score', fmt: v => (v == null ? '—' : `${Math.round(v)}%`), good: 'up', group: 'Quality & customer', def: 'Average AI QA score on your call checklist, out of 100.' },
  qa_pass: { label: 'QA pass rate', fmt: pct, good: 'up', group: 'Quality & customer', def: 'Share of scored calls at or above your passing score.' },
  sentiment: { label: 'Customer sentiment', fmt: v => (v == null ? '—' : `${Number(v).toFixed(1)} / 5`), good: 'up', group: 'Quality & customer', def: 'How the caller felt by the end of the call, 1 (very upset) to 5 (very happy), from the AI review.' },
  sent_pos: { label: 'Happy callers', fmt: pct, good: 'up', group: 'Quality & customer', def: 'Share of scored calls that ended with sentiment 4 or 5.' },
  escalations: { label: 'Escalations', fmt: num, good: 'down', group: 'Quality & customer', def: 'Scored calls handed to a supervisor.' },
  opps: { label: 'Sales opportunities', fmt: num, good: 'up', group: 'Sales & bookings', def: 'Scored calls where the caller wanted service, a purchase or a quote.' },
  booked: { label: 'Booked', fmt: num, good: 'up', group: 'Sales & bookings', def: 'Opportunities the agent booked on the call.' },
  booking_rate: { label: 'Booking rate', fmt: pct, good: 'up', group: 'Sales & bookings', def: 'Booked ÷ opportunities that ended booked or not booked.' },
  outbound: { label: 'Outbound calls', fmt: num, good: null, group: 'Sales & bookings', def: 'Calls agents placed in this period.' },
  outbound_connected: { label: 'Outbound connected', fmt: num, good: 'up', group: 'Sales & bookings', def: 'Outbound calls where someone answered.' },
}
const PANELS = {
  volume_trend: { label: 'Calls and service level by day', group: 'Charts', def: 'Bars: calls offered each day (handled in the darker part). Line: service level that day.' },
  hourly: { label: 'When customers call', group: 'Charts', def: 'Average calls offered per day in each hour, with the hour’s abandoned calls.' },
  quality_trend: { label: 'QA score and CSAT by day', group: 'Charts', def: 'Average QA score (line, out of 100) and average CSAT (dots, out of 5) each day.' },
  reasons: { label: 'Why customers call', group: 'Tables', def: 'Top contact reasons from AI QA, with how often each was resolved on the first call and its average handle time.' },
  queues: { label: 'By queue', group: 'Tables', def: 'Volume, service level, speed of answer and abandon rate for each queue.' },
  agents: { label: 'By agent', group: 'Tables', def: 'Calls handled, handle time, QA, first contact resolution, CSAT and sentiment for each agent.' },
  steps: { label: 'Call checklist: how often each step is done', group: 'Tables', def: 'For each step on your QA checklist, the share of scored calls where the agent did it. Steps that didn’t apply are left out.' },
  outcomes: { label: 'Call outcomes', group: 'Tables', def: 'How scored calls ended, from AI QA.' },
  dispositions: { label: 'Dispositions', group: 'Tables', def: 'The dispositions agents picked at the end of calls.' },
  coaching: { label: 'Coaching sent', group: 'Tables', def: 'Call clips supervisors sent to agents in this period: praise or something to fix, and whether the agent saw it, acknowledged it or replied. Click one to open the call.' },
  sentiment_mix: { label: 'How customers felt', group: 'Charts', def: 'Share of scored calls ending happy (4–5), neutral (3) or upset (1–2).' },
}
const LAYOUTS = {
  support: { label: 'Customer support', blurb: 'Service level, handle time, resolution and how customers felt.',
    tiles: ['offered', 'service_level', 'asa', 'abandon_rate', 'aht', 'acw', 'hold', 'fcr', 'csat', 'qa', 'sentiment', 'escalations',
      'volume_trend', 'reasons', 'hourly', 'sentiment_mix', 'queues', 'agents', 'steps'] },
  home: { label: 'Home services', blurb: 'Booking rate and opportunities next to speed and quality.',
    tiles: ['offered', 'handled', 'opps', 'booked', 'booking_rate', 'abandon_rate', 'aht', 'qa', 'fcr', 'sentiment',
      'volume_trend', 'outcomes', 'reasons', 'hourly', 'agents', 'steps'] },
  sales: { label: 'Sales & speed to lead', blurb: 'Outbound activity, contacts and bookings.',
    tiles: ['outbound', 'outbound_connected', 'opps', 'booked', 'booking_rate', 'aht', 'qa', 'sentiment',
      'volume_trend', 'outcomes', 'agents', 'steps'] },
}

function Info({ text }) {
  const [open, setOpen] = useState(false)
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label="What this means" onClick={e => { e.stopPropagation(); setOpen(o => !o) }} onBlur={() => setOpen(false)}
        style={{ border: 0, background: 'none', color: MUTED, cursor: 'help', padding: '0 2px', fontSize: 13, lineHeight: 1, fontFamily: 'inherit' }}>ⓘ</button>
      {open && <span role="tooltip" style={{ position: 'absolute', top: 'calc(100% + 6px)', left: -8, zIndex: 30, width: 250, background: 'light-dark(#0B1A20, #E6F1F5)', color: 'light-dark(#fff, #0B1A20)', fontSize: 12.5, fontWeight: 500, lineHeight: 1.45, padding: '8px 10px', borderRadius: 8, boxShadow: '0 6px 20px rgba(0,0,0,.18)', whiteSpace: 'normal', textAlign: 'left' }}>{text}</span>}
    </span>
  )
}

function Delta({ k, cur, prev }) {
  const m = KPIS[k]
  if (cur == null || prev == null || Number(prev) === 0 && Number(cur) === 0) return <span style={{ color: MUTED, fontSize: 12.5 }}>no earlier data</span>
  const d = Number(cur) - Number(prev)
  if (Math.abs(d) < 0.05) return <span style={{ color: MUTED, fontSize: 12.5 }}>same as before</span>
  const better = m.good == null ? null : (m.good === 'up') === (d > 0)
  const shown = m.fmt === pct ? `${Math.abs(d).toFixed(1).replace(/\.0$/, '')} pts` : m.fmt === mmss ? mmss(Math.abs(d)) : (k === 'csat' || k === 'sentiment') ? Math.abs(d).toFixed(2) : Math.round(Math.abs(d)).toLocaleString()
  return <span style={{ color: better == null ? MUTED : better ? GREEN : RED, fontSize: 12.5, fontWeight: 700 }}>{d > 0 ? '▲' : '▼'} {shown} <span style={{ color: MUTED, fontWeight: 500 }}>vs before</span></span>
}

// what clicking a tile opens (the calls behind the number)
const DRILL = {
  offered: [{ kind: 'inbound' }, 'All inbound calls'], handled: [{ kind: 'answered' }, 'Handled calls'],
  service_level: [{ kind: 'missed_sl' }, 'Calls that missed the service level', 'wait'], asa: [{ kind: 'answered' }, 'Handled calls, longest wait first', 'wait'],
  longest_wait: [{ kind: 'inbound' }, 'Calls, longest wait first', 'wait'], abandon_rate: [{ kind: 'abandoned' }, 'Abandoned calls'], callbacks: [{ kind: 'callback' }, 'Callbacks requested'],
  aht: [{ kind: 'answered' }, 'Handled calls, longest handle time first', 'aht'], talk: [{ kind: 'answered' }, 'Handled calls, longest talk first', 'talk'],
  hold: [{ kind: 'hold' }, 'Calls with a hold, longest first', 'hold'], hold_pct: [{ kind: 'hold' }, 'Calls with a hold', 'hold'], acw: [{ kind: 'answered' }, 'Handled calls, longest after-call work first', 'acw'],
  transfer_rate: [{ kind: 'transfer' }, 'Transferred calls'], fcr: [{ kind: 'not_resolved' }, 'Calls not resolved on the first contact'],
  csat: [{ kind: 'survey' }, 'Surveyed calls, lowest score first', 'csat', true], csat_top: [{ kind: 'survey' }, 'Surveyed calls', 'csat'],
  qa: [{ kind: 'scored' }, 'Scored calls, lowest QA first', 'qa', true], qa_pass: [{ kind: 'below_pass' }, 'Calls below the passing score', 'qa', true],
  sentiment: [{ kind: 'scored' }, 'Scored calls, most upset first', 'senti', true], sent_pos: [{ kind: 'scored', senti: 'pos' }, 'Calls that ended happy'],
  escalations: [{ outcome: 'Escalated' }, 'Escalated calls'], opps: [{ kind: 'scored' }, 'Scored calls'], booked: [{ kind: 'scored' }, 'Scored calls'], booking_rate: [{ kind: 'scored' }, 'Scored calls'],
  outbound: [{ kind: 'outbound' }, 'Outbound calls'], outbound_connected: [{ kind: 'outbound' }, 'Outbound calls'],
}

function Kpi({ k, d, onDrill }) {
  const m = KPIS[k]
  const dr = DRILL[k]
  return (
    <div role="button" tabIndex={0} title="See the calls behind this number" onClick={() => dr && onDrill({ f: dr[0], title: dr[1], sort: dr[2], asc: dr[3] })}
      onKeyDown={e => { if (e.key === 'Enter' && dr) onDrill({ f: dr[0], title: dr[1], sort: dr[2], asc: dr[3] }) }}
      style={{ ...S.card, padding: '14px 16px', cursor: 'pointer' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: MUTED, fontSize: 13, fontWeight: 700 }}>{m.label}<Info text={m.def} /></div>
      <div style={{ fontSize: 26, fontWeight: 800, margin: '6px 0 4px', fontVariantNumeric: 'tabular-nums' }}>{m.fmt(d.cur?.[k])}</div>
      <Delta k={k} cur={d.cur?.[k]} prev={d.prev?.[k]} />
    </div>
  )
}

function Panel({ id, children, wide }) {
  const m = PANELS[id]
  return (
    <div style={{ ...S.card, gridColumn: wide ? '1 / -1' : 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 10 }}><h3 style={S.h3}>{m.label}</h3><Info text={m.def} /></div>
      {children}
    </div>
  )
}

function Bars({ rows, value, label, color = TEAL, fmt = num, max, onPick }) {
  const top = max || Math.max(1, ...rows.map(value))
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {rows.map((r, i) => (
        <div key={i} role={onPick ? 'button' : undefined} tabIndex={onPick ? 0 : undefined} title={onPick ? 'See these calls' : undefined}
          onClick={onPick ? () => onPick(r) : undefined} onKeyDown={onPick ? e => { if (e.key === 'Enter') onPick(r) } : undefined}
          style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 38%) 1fr 56px', gap: 10, alignItems: 'center', fontSize: 13.5, cursor: onPick ? 'pointer' : 'default', borderRadius: 6, padding: '2px 4px' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={label(r)}>{label(r)}</span>
          <span style={{ background: SOFT, borderRadius: 6, height: 12, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${Math.max(2, 100 * value(r) / top)}%`, background: typeof color === 'function' ? color(r) : color, borderRadius: 6 }} /></span>
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{fmt(value(r))}</span>
        </div>
      ))}
      {!rows.length && <p style={S.sub}>Nothing in this period yet.</p>}
    </div>
  )
}

function VolumeChart({ daily, onPick }) {
  const days = daily.filter(x => x.offered > 0 || daily.length <= 14)
  if (!days.length) return <p style={S.sub}>No calls in this period yet.</p>
  const W = 720, H = 240, P = 34, max = Math.max(1, ...days.map(x => x.offered)), bw = (W - P * 2) / days.length
  const y = v => H - P - (v / max) * (H - P * 2), ys = v => H - P - (v / 100) * (H - P * 2)
  const many = days.length > 16
  const line = days.map((x, i) => x.sl == null ? null : `${P + i * bw + bw / 2},${ys(x.sl)}`).filter(Boolean).join(' ')
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Calls and service level by day">
        {[0, 0.5, 1].map(f => <g key={f}><line x1={P} x2={W - P} y1={H - P - f * (H - P * 2)} y2={H - P - f * (H - P * 2)} stroke="currentColor" opacity=".08" />
          <text x={P - 6} y={H - P - f * (H - P * 2) + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity=".55">{Math.round(max * f).toLocaleString()}</text>
          <text x={W - P + 6} y={H - P - f * (H - P * 2) + 4} fontSize="10" fill="light-dark(#C2410C, #fb923c)" opacity=".8">{Math.round(100 * f)}%</text></g>)}
        {days.map((x, i) => (
          <g key={x.d}>
            <rect x={P + i * bw} width={bw} y={P} height={H - P * 2} fill="transparent" style={{ cursor: 'pointer' }} onClick={() => onPick && onPick(x)} />
            <rect x={P + i * bw + bw * 0.15} width={bw * 0.7} y={y(x.offered)} height={H - P - y(x.offered)} rx="3" fill="var(--gd, #00728A)" opacity=".25" style={{ cursor: 'pointer' }} onClick={() => onPick && onPick(x)}><title>{`${x.d}: ${x.offered} offered, ${x.handled} handled, SL ${x.sl ?? '—'}%`}</title></rect>
            <rect x={P + i * bw + bw * 0.15} width={bw * 0.7} y={y(x.handled)} height={H - P - y(x.handled)} rx="3" fill="var(--gd, #00728A)" opacity=".85" pointerEvents="none" />
            {!many && x.offered > 0 && <text x={P + i * bw + bw / 2} y={y(x.handled) + 15} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#fff" pointerEvents="none">{x.handled}</text>}
            {!many && x.offered > x.handled && <text x={P + i * bw + bw / 2} y={y(x.offered) - 4} textAnchor="middle" fontSize="10" fill="currentColor" opacity=".6" pointerEvents="none">{x.offered} offered</text>}
            {!many && x.sl != null && <text x={P + i * bw + bw / 2} y={ys(x.sl) - 8} textAnchor="middle" fontSize="11" fontWeight="700" fill="light-dark(#C2410C, #fb923c)" pointerEvents="none" style={{ paintOrder: 'stroke', stroke: 'light-dark(#fff, #0A181D)', strokeWidth: 3 }}>{x.sl}%</text>}
            {(days.length <= 16 || i % Math.ceil(days.length / 12) === 0) && <text x={P + i * bw + bw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="currentColor" opacity=".6">{new Date(x.d + 'T12:00').toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}</text>}
          </g>
        ))}
        {line && <polyline points={line} fill="none" stroke="light-dark(#C2410C, #fb923c)" strokeWidth="2.5" />}
        {line && days.map((x, i) => x.sl != null && <circle key={'s' + x.d} cx={P + i * bw + bw / 2} cy={ys(x.sl)} r="3.5" fill="light-dark(#C2410C, #fb923c)" pointerEvents="none" />)}
      </svg>
      <div style={{ display: 'flex', gap: 14, fontSize: 12.5, color: MUTED, marginTop: 4, flexWrap: 'wrap' }}>
        <span><b style={{ color: TEAL }}>■</b> handled</span><span><b style={{ color: TEAL, opacity: .35 }}>■</b> offered (not answered)</span><span><b style={{ color: 'light-dark(#C2410C, #fb923c)' }}>━</b> service level</span>
      </div>
    </div>
  )
}

function QualityChart({ daily, onPick }) {
  const days = daily.filter(x => x.qa != null)
  if (!days.length) return <p style={S.sub}>No scored calls in this period yet.</p>
  const W = 720, H = 200, P = 28, bw = (W - P * 2) / Math.max(1, days.length - 1)
  const y = v => H - P - ((v - 50) / 50) * (H - P * 2), yc = v => H - P - ((v - 1) / 4) * (H - P * 2)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="QA score and CSAT by day">
      {[50, 75, 100].map(v => <g key={v}><line x1={P} x2={W - P} y1={y(v)} y2={y(v)} stroke="currentColor" opacity=".08" /><text x={4} y={y(v) + 4} fontSize="10" fill="currentColor" opacity=".5">{v}</text></g>)}
      <polyline points={days.map((x, i) => `${P + i * bw},${y(Math.max(50, x.qa))}`).join(' ')} fill="none" stroke="var(--gd, #00728A)" strokeWidth="2.5" />
      {days.map((x, i) => <circle key={'q' + x.d} cx={P + i * bw} cy={y(Math.max(50, x.qa))} r="5" fill="var(--gd, #00728A)" style={{ cursor: 'pointer' }} onClick={() => onPick && onPick(x)}><title>{`${x.d}: QA ${x.qa}`}</title></circle>)}
      {days.length <= 16 && days.map((x, i) => <text key={'ql' + x.d} x={P + i * bw} y={y(Math.max(50, x.qa)) - 9} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--gd, #00728A)" pointerEvents="none">{Math.round(x.qa)}</text>)}
      {days.length <= 16 && days.map((x, i) => x.csat != null && <text key={'cl' + x.d} x={P + i * bw} y={yc(x.csat) + 18} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="light-dark(#7C3AED, #b79cf5)" pointerEvents="none">{Number(x.csat).toFixed(1)}</text>)}
      {days.map((x, i) => x.csat != null && <circle key={x.d} cx={P + i * bw} cy={yc(x.csat)} r="6" fill="light-dark(#7C3AED, #b79cf5)" style={{ cursor: 'pointer' }} onClick={() => onPick && onPick(x)}><title>{`${x.d}: QA ${x.qa}, CSAT ${x.csat}`}</title></circle>)}
    </svg>
  )
}

function Table({ cols, rows, empty = 'Nothing in this period yet.', onRow, sort: sort0, asc: asc0 }) {
  const [sort, setSort] = useState(sort0 || null)
  const [asc, setAsc] = useState(!!asc0)
  const sorted = useMemo(() => {
    if (!sort) return rows
    const c = cols.find(x => x.k === sort), v = r => (c?.v ? c.v(r) : r[sort])
    return rows.slice().sort((a, b) => {
      const x = v(a), y = v(b)
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
      return asc ? r : -r
    })
  }, [rows, sort, asc, cols])
  if (!rows.length) return <p style={S.sub}>{empty}</p>
  const click = k => { if (sort === k) setAsc(a => !a); else { setSort(k); setAsc(!cols.find(c => c.k === k)?.n) } }
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>{cols.map(c => (
          <th key={c.k} style={{ ...(c.n ? S.thn : S.th), cursor: 'pointer', userSelect: 'none' }} onClick={() => click(c.k)} aria-sort={sort === c.k ? (asc ? 'ascending' : 'descending') : 'none'} title="Sort">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>{c.l}{c.def && <Info text={c.def} />}<span style={{ opacity: sort === c.k ? 1 : 0.3, fontSize: 10 }}>{sort === c.k ? (asc ? '▲' : '▼') : '↕'}</span></span>
          </th>))}</tr></thead>
        <tbody>{sorted.map((r, i) => (
          <tr key={i} onClick={onRow ? () => onRow(r) : undefined} style={{ cursor: onRow ? 'pointer' : 'default' }} title={onRow ? 'Open' : undefined}
            onMouseEnter={e => { if (onRow) e.currentTarget.style.background = SOFT }} onMouseLeave={e => { e.currentTarget.style.background = '' }}>
            {cols.map(c => <td key={c.k} style={c.n ? S.tdn : S.td}>{c.f ? c.f(r) : r[c.k]}</td>)}</tr>))}</tbody>
      </table>
    </div>
  )
}

const tone = (v, good, ok) => (v == null ? MUTED : v >= good ? GREEN : v >= ok ? AMBER : RED)

const dayLbl = x => new Date(x + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const hrLbl = h => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })

function PanelBody({ id, d, onDrill }) {
  const go = (f, title, sort, asc) => onDrill({ f, title, sort, asc })
  if (id === 'volume_trend') return <VolumeChart daily={d.daily || []} onPick={x => go({ date: x.d }, `Calls on ${dayLbl(x.d)}`)} />
  if (id === 'quality_trend') return <QualityChart daily={d.daily || []} onPick={x => go({ date: x.d, kind: 'scored' }, `Scored calls on ${dayLbl(x.d)}`, 'qa', true)} />
  if (id === 'hourly') {
    const rows = (d.hourly || []).map(h => ({ ...h, l: hrLbl(h.h) }))
    return <Bars rows={rows} value={r => Number(r.per_day)} label={r => `${r.l}${r.abandoned ? ` · ${r.abandoned} abandoned` : ''}`} fmt={v => dec(v)} onPick={r => go({ hour: r.h }, `Calls that came in at ${r.l}`)} />
  }
  if (id === 'reasons') return <Table rows={d.reasons || []} onRow={r => go({ topic: r.k }, `${r.k} calls`)} sort="n" cols={[
    { k: 'k', l: 'Reason' }, { k: 'n', l: 'Calls', n: 1, f: r => num(r.n) },
    { k: 'fcr', l: 'Resolved first call', n: 1, def: KPIS.fcr.def, f: r => <span style={{ color: tone(r.fcr, 80, 65), fontWeight: 700 }}>{pct(r.fcr)}</span> },
    { k: 'aht', l: 'Avg handle', n: 1, f: r => mmss(r.aht) }]} />
  if (id === 'queues') return <Table rows={d.queues || []} onRow={r => go({ queue: r.q }, `${queueName(r.q)} queue calls`)} sort="offered" cols={[
    { k: 'q', l: 'Queue', f: r => queueName(r.q) }, { k: 'offered', l: 'Offered', n: 1, f: r => num(r.offered) }, { k: 'handled', l: 'Handled', n: 1, f: r => num(r.handled) },
    { k: 'sl', l: 'Service level', n: 1, def: KPIS.service_level.def, f: r => <span style={{ color: tone(r.sl, 80, 70), fontWeight: 700 }}>{pct(r.sl)}</span> },
    { k: 'asa', l: 'ASA', n: 1, def: KPIS.asa.def, f: r => mmss(r.asa) },
    { k: 'abandon_rate', l: 'Abandon', n: 1, def: KPIS.abandon_rate.def, f: r => <span style={{ color: r.abandon_rate > 10 ? RED : r.abandon_rate > 5 ? AMBER : 'inherit', fontWeight: 700 }}>{pct(r.abandon_rate)}</span> }]} />
  if (id === 'agents') return <Table rows={d.agents || []} onRow={r => go({ agent: r.id }, `${r.name}'s calls`)} sort="handled" cols={[
    { k: 'name', l: 'Agent' }, { k: 'handled', l: 'Handled', n: 1, f: r => num(r.handled) },
    { k: 'aht', l: 'AHT', n: 1, def: KPIS.aht.def, f: r => mmss(r.aht) }, { k: 'hold', l: 'Hold', n: 1, def: KPIS.hold.def, f: r => mmss(r.hold) }, { k: 'acw', l: 'ACW', n: 1, def: KPIS.acw.def, f: r => mmss(r.acw) },
    { k: 'qa', l: 'QA', n: 1, def: KPIS.qa.def, f: r => <span style={{ color: tone(r.qa, d.pass || 85, 75), fontWeight: 700 }}>{r.qa == null ? '—' : `${r.qa}%`}</span> },
    { k: 'fcr', l: 'FCR', n: 1, def: KPIS.fcr.def, f: r => pct(r.fcr) }, { k: 'csat', l: 'CSAT', n: 1, def: KPIS.csat.def, v: r => (r.csat == null ? null : Number(r.csat)), f: r => (r.csat == null ? '—' : Number(r.csat).toFixed(2)) },
    { k: 'sentiment', l: 'Sentiment', n: 1, def: KPIS.sentiment.def, v: r => (r.sentiment == null ? null : Number(r.sentiment)), f: r => dec(r.sentiment) }]} />
  if (id === 'steps') return <Bars rows={d.steps || []} value={r => Number(r.pct || 0)} max={100} label={r => r.label.split(':')[0]} fmt={v => `${v}%`}
    color={r => (r.pct >= 90 ? 'var(--gd, #00728A)' : r.pct >= 75 ? 'light-dark(#B7791F, #e5b04a)' : 'light-dark(#B42318, #ff9b8f)')}
    onPick={r => go({ step: r.key }, `Calls that missed: ${r.label.split(':')[0]}`, 'qa', true)} />
  if (id === 'coaching') return <Table rows={d.coaching || []} onRow={r => r.iid && onDrill({ call: r.iid, title: `Coaching for ${r.agent}` })} sort="at" empty="No coaching sent in this period." cols={[
    { k: 'at', l: 'Sent', f: r => new Date(r.at).toLocaleDateString([], { month: 'short', day: 'numeric' }) }, { k: 'agent', l: 'Agent' },
    { k: 'kind', l: 'Type', f: r => (r.kind === 'praise' ? <span style={{ color: GREEN, fontWeight: 700 }}>★ Praise</span> : r.kind === 'fix' ? <span style={{ color: AMBER, fontWeight: 700 }}>Fix</span> : 'Listen') },
    { k: 'note', l: 'Note', f: r => <span style={{ display: 'block', maxWidth: 420 }}>{r.note}</span> },
    { k: 'qa', l: 'Call QA', n: 1, f: r => (r.qa == null ? '—' : `${Math.round(r.qa)}%`) },
    { k: 'acked', l: 'Agent', f: r => (r.acked ? <span style={{ color: GREEN, fontWeight: 700 }}>✓ Acknowledged{r.reply ? ` · “${r.reply}”` : ''}</span> : r.seen ? 'Seen' : <span style={{ color: MUTED }}>Not opened</span>) }]} />
  if (id === 'outcomes') return <Bars rows={d.outcomes || []} value={r => r.n} label={r => r.k} onPick={r => go({ outcome: r.k }, `${r.k} calls`)} />
  if (id === 'dispositions') return <Bars rows={d.dispositions || []} value={r => r.n} label={r => r.k} onPick={r => go({ dispo: r.k }, `Disposition: ${r.k}`)} />
  if (id === 'sentiment_mix') {
    const c = d.cur || {}, pos = c.sent_pos, neg = c.sent_neg, neu = pos == null ? null : Math.max(0, 100 - pos - (neg || 0))
    if (pos == null) return <p style={S.sub}>No scored calls in this period yet.</p>
    const seg = (w, bg, key, t) => <button type="button" title={`See the ${t} calls`} onClick={() => go({ kind: 'scored', senti: key }, `Calls that ended ${t}`)}
      style={{ width: `${w}%`, background: bg, border: 0, padding: 0, cursor: 'pointer' }} aria-label={`${t}: ${w}%`} />
    const lab = (key, t, v, col) => <button type="button" onClick={() => go({ kind: 'scored', senti: key }, `Calls that ended ${t}`)} style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', color: 'inherit', fontFamily: 'inherit', fontSize: 13.5 }}><b style={{ color: col }}>{v}%</b> {t}</button>
    return (
      <div>
        <div style={{ display: 'flex', height: 22, borderRadius: 8, overflow: 'hidden', margin: '4px 0 10px' }}>
          {seg(pos, GREEN, 'pos', 'happy')}{seg(neu, 'light-dark(#CBD5DA, #3a4b52)', 'neu', 'neutral')}{seg(neg, RED, 'neg', 'upset')}
        </div>
        <div style={{ display: 'flex', gap: 16, fontSize: 13.5, flexWrap: 'wrap', alignItems: 'center' }}>
          {lab('pos', 'happy', pos, GREEN)}{lab('neu', 'neutral', neu, 'inherit')}{lab('neg', 'upset', neg, RED)}
          <button type="button" onClick={() => go({ kind: 'survey' }, 'Surveyed calls', 'csat', true)} style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', color: MUTED, fontFamily: 'inherit', fontSize: 13.5 }}>Average {dec(c.sentiment)} / 5 · CSAT {c.csat == null ? '—' : Number(c.csat).toFixed(2)} from {num(c.csat_n)} surveys</button>
        </div>
      </div>
    )
  }
  return null
}

const SENT = v => (v == null ? '—' : v >= 4 ? <span style={{ color: GREEN, fontWeight: 700 }}>Happy</span> : v === 3 ? 'Neutral' : <span style={{ color: RED, fontWeight: 700 }}>Upset</span>)

function CallDetail({ clientId, id, onBack }) {
  const [c, setC] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { supabase.rpc('ov_call', { p_client: clientId || null, p_id: id }).then(({ data, error }) => (error ? setErr(error.message) : setC(data))) }, [clientId, id])
  if (err) return <div><button style={S.sm} onClick={onBack}>← Back</button><p style={{ color: RED }}>{err}</p></div>
  if (!c) return <p style={S.sub}>Loading the call…</p>
  // checklist in call order (greet → close), not alphabetical
  const ORDER = ['greet', 'verify', 'listen', 'diagnose', 'resolve', 'save', 'recap', 'close'], rank = k => { const i = ORDER.indexOf(k); return i < 0 ? 99 : i }
  const ans = Object.entries(c.answers || {}).filter(([, v]) => v && v.answer !== 'na').sort((a, b) => (a[1]?.order ?? rank(a[0])) - (b[1]?.order ?? rank(b[0])))
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div><button style={S.sm} onClick={onBack}>← Back to the list</button></div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <h3 style={{ ...S.h3, fontSize: 18 }}>{c.customer || 'Caller'}</h3>
        <span style={S.sub}>{new Date(c.at).toLocaleString()} · {c.agent || 'No agent'} · {queueName(c.queue)} queue</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 }}>
        {[['Wait', mmss(c.wait)], ['Talk', mmss(c.talk)], ['Hold', mmss(c.hold)], ['ACW', mmss(c.acw)], ['QA', c.qa == null ? '—' : `${Math.round(c.qa)}%`], ['Outcome', c.outcome || '—'], ['Sentiment', SENT(c.senti)], ['CSAT', c.csat ?? '—'], ['Disposition', c.dispo || '—']].map(([l, v]) => (
          <div key={l} style={{ background: SOFT, borderRadius: 10, padding: '8px 10px' }}><div style={{ fontSize: 12, color: MUTED, fontWeight: 700 }}>{l}</div><div style={{ fontWeight: 800, marginTop: 2 }}>{v}</div></div>))}
      </div>
      {c.summary && <div><div style={{ fontWeight: 800, marginBottom: 4 }}>Summary</div><p style={{ margin: 0, lineHeight: 1.5 }}>{c.summary}</p></div>}
      {c.coaching && <div style={{ background: 'light-dark(#E1F3FA, #0E2730)', borderRadius: 10, padding: '10px 12px' }}><b>Coaching:</b> {c.coaching}</div>}
      {ans.length > 0 && <div>
        <div style={{ fontWeight: 800, marginBottom: 6 }}>Call checklist</div>
        <div style={{ display: 'grid', gap: 6 }}>{ans.map(([k, v]) => (
          <div key={k} style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: '8px 10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{(v.label || k).split(':')[0]}</b><span style={{ color: v.answer === 'yes' ? GREEN : RED, fontWeight: 800 }}>{v.answer === 'yes' ? '✓ Done' : '✕ Missed'}</span></div>
            <div style={{ fontSize: 13, color: MUTED, marginTop: 3 }}>{v.rationale}</div>
            {v.evidence && <div style={{ fontSize: 13, marginTop: 4, fontStyle: 'italic' }}>“{v.evidence}”</div>}
          </div>))}</div>
      </div>}
      {Array.isArray(c.segments) && c.segments.length > 0 && <div>
        <div style={{ fontWeight: 800, marginBottom: 6 }}>Transcript</div>
        <div style={{ display: 'grid', gap: 4, maxHeight: 360, overflowY: 'auto', background: SOFT, borderRadius: 10, padding: 10 }}>
          {c.segments.map((x, i) => <div key={i} style={{ fontSize: 13.5 }}><span style={{ color: MUTED, fontVariantNumeric: 'tabular-nums' }}>{mmss(x.t)}</span> <b style={{ color: x.s === 'Agent' ? TEAL : 'inherit' }}>{x.s === 'Agent' ? (c.agent || 'Agent').split(' ')[0] : 'Caller'}:</b> {x.text}</div>)}
        </div>
      </div>}
    </div>
  )
}

function Drill({ clientId, start, end, q, onClose }) {
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [open, setOpen] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    setRows(null); setOpen(null)
    if (q.call) { setRows([]); return }
    supabase.rpc('ov_calls', { p_client: clientId || null, p_start: start, p_end: end, p_f: q.f || {} }).then(({ data, error }) => {
      if (error) setErr(error.message); else { setRows(data?.rows || []); setTotal(data?.total || 0) }
    })
  }, [clientId, start, end, JSON.stringify(q.f)])
  useEffect(() => { const k = e => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={q.title} onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: 'min(1100px, 100%)', height: '100%', overflowY: 'auto', background: CARD, color: INK, padding: '18px 20px', boxShadow: '-10px 0 30px rgba(0,0,0,.2)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start', marginBottom: 12 }}>
          <div><h3 style={{ ...S.h3, fontSize: 18 }}>{q.title}</h3><p style={S.sub}>{q.call ? 'The call this coaching came from.' : rows ? `${num(total)} call${total === 1 ? '' : 's'}${total > rows.length ? ` · showing the latest ${rows.length}` : ''} · click a call to open it · click a column to sort` : 'Loading…'}</p></div>
          <button style={S.btn} onClick={onClose}>Close</button>
        </div>
        {err && <p style={{ color: RED }}>{err}</p>}
        {(open || q.call) ? <CallDetail clientId={clientId} id={open || q.call} onBack={() => (q.call ? onClose() : setOpen(null))} />
          : rows && <Table rows={rows} onRow={r => setOpen(r.id)} sort={q.sort || 'at'} asc={q.asc} empty="No calls match." cols={[
            { k: 'at', l: 'When', f: r => new Date(r.at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) },
            { k: 'customer', l: 'Caller' }, { k: 'agent', l: 'Agent', f: r => r.agent || '—' }, { k: 'queue', l: 'Queue', f: r => queueName(r.queue) }, { k: 'status', l: 'Result' },
            { k: 'wait', l: 'Wait', n: 1, f: r => mmss(r.wait) }, { k: 'aht', l: 'Handle', n: 1, f: r => mmss(r.aht) }, { k: 'hold', l: 'Hold', n: 1, f: r => mmss(r.hold) }, { k: 'acw', l: 'ACW', n: 1, f: r => mmss(r.acw) },
            { k: 'qa', l: 'QA', n: 1, f: r => (r.qa == null ? '—' : <span style={{ color: tone(r.qa, 85, 75), fontWeight: 700 }}>{Math.round(r.qa)}%</span>) },
            { k: 'senti', l: 'Sentiment', n: 1, f: r => SENT(r.senti) }, { k: 'csat', l: 'CSAT', n: 1, f: r => r.csat ?? '—' },
            { k: 'topic', l: 'Reason', f: r => r.topic || '—' }, { k: 'outcome', l: 'Outcome', f: r => r.outcome || '—' }]} />}
      </div>
    </div>
  )
}

function Customize({ tiles, setTiles, onDone, onSave, canAccount, saving }) {
  const groups = {}
  for (const [k, m] of Object.entries({ ...KPIS, ...PANELS })) (groups[m.group] ||= []).push([k, m])
  const label = k => (KPIS[k] || PANELS[k])?.label || k
  const move = (i, dir) => setTiles(t => { const n = t.slice(), j = i + dir; if (j < 0 || j >= n.length) return t; [n[i], n[j]] = [n[j], n[i]]; return n })
  return (
    <div style={{ ...S.card, marginBottom: 16, borderColor: TEAL }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div><h3 style={S.h3}>Customize this Overview</h3><p style={S.sub}>Turn tiles on or off and put them in the order you want. Numbers go first, then charts and tables.</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={S.btn} onClick={onDone}>Cancel</button>
          {canAccount && <button style={S.btn} disabled={saving} onClick={() => onSave(true)}>Save for everyone</button>}
          <button style={S.pri} disabled={saving} onClick={() => onSave(false)}>{saving ? 'Saving…' : 'Save for me'}</button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginTop: 14 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>Showing ({tiles.length})</div>
          <div style={{ display: 'grid', gap: 6 }}>
            {tiles.map((k, i) => (
              <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 6, border: `1px solid ${LINE}`, borderRadius: 10, padding: '5px 8px', background: SOFT }}>
                <span style={{ flex: 1, fontSize: 13.5 }}>{label(k)}</span>
                <button style={S.sm} aria-label="Move up" onClick={() => move(i, -1)}>↑</button>
                <button style={S.sm} aria-label="Move down" onClick={() => move(i, 1)}>↓</button>
                <button style={S.sm} aria-label="Remove" onClick={() => setTiles(t => t.filter(x => x !== k))}>✕</button>
              </div>
            ))}
          </div>
        </div>
        <div>
          {Object.entries(groups).map(([g, items]) => (
            <div key={g} style={{ marginBottom: 12 }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>{g}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {items.map(([k, m]) => {
                  const on = tiles.includes(k)
                  return <button key={k} title={m.def} onClick={() => setTiles(t => on ? t.filter(x => x !== k) : [...t, k])}
                    style={{ ...S.sm, background: on ? TEAL : CARD, color: on ? '#fff' : 'inherit', borderColor: on ? TEAL : LINE }}>{on ? '✓ ' : '+ '}{m.label}</button>
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function PortalOverview({ clientId, start, end, title, preset = null, blurb = '', review = false }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [pref, setPref] = useState(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState([])
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')
  const [drill, setDrill] = useState(null)
  const today = new Date().toLocaleDateString('en-CA')
  // 12/17 (Becky): business reviews run on whole periods — last week (Mon–Sun), last month, last quarter
  const [period, setPeriod] = useState('week')
  const rp = review ? reviewRange(period) : null
  const s = rp ? rp[0] : start || new Date(Date.now() - 13 * 864e5).toLocaleDateString('en-CA'), e = rp ? rp[1] : end || today

  useEffect(() => {
    let off = false
    setD(null); setErr('')
    supabase.rpc('ov_metrics', { p_client: clientId || null, p_start: s, p_end: e }).then(({ data, error }) => {
      if (off) return
      if (error) setErr(error.message || 'Could not load the Overview.'); else setD(data)
    })
    return () => { off = true }
  }, [clientId, s, e])
  useEffect(() => {
    supabase.rpc('ov_layout_get', { p_client: clientId || null }).then(({ data }) => setPref(data || {}))
  }, [clientId])

  const active = pref?.mine || pref?.account || { layout: 'support', tiles: [] }
  const tiles = useMemo(() => {
    if (preset) return preset.filter(k => KPIS[k] || PANELS[k])
    const t = active.layout === 'custom' && active.tiles?.length ? active.tiles : (LAYOUTS[active.layout] || LAYOUTS.support).tiles
    return t.filter(k => KPIS[k] || PANELS[k])
  }, [active.layout, JSON.stringify(active.tiles)])

  const save = async (layout, list, account = false, reset = false) => {
    setSaving(true); setNote('')
    const { data, error } = await supabase.rpc('ov_layout_set', { p_client: clientId || null, p_layout: layout, p_tiles: list, p_account: account, p_reset: reset })
    setSaving(false)
    if (error) { setNote(error.message); return false }
    setPref(data); setNote(account ? 'Saved as the Overview for everyone on this account.' : reset ? 'Back to the account default.' : 'Saved.')
    return true
  }
  const pickLayout = async key => { await save(key, [], false) }
  const shown = editing ? draft : tiles
  const kpis = shown.filter(k => KPIS[k]), panels = shown.filter(k => PANELS[k])
  const wide = new Set(['volume_trend', 'agents', 'quality_trend', 'coaching', 'queues'])

  return (
    <div style={{ display: 'grid', gap: 16, color: INK }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          {title && <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>{title}</h1>}
          <p style={S.sub}>{rp ? `${rp[2]} · ` : ''}{new Date(s + 'T12:00').toLocaleDateString()} – {new Date(e + 'T12:00').toLocaleDateString()} · compared with {rp ? rp[3] : `the ${Math.round((new Date(e) - new Date(s)) / 864e5) + 1} days before`}</p>
        </div>
        {preset ? (review && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div role="group" aria-label="Review period" style={{ display: 'inline-flex', border: `1px solid ${LINE}`, borderRadius: 999, overflow: 'hidden', background: CARD }}>
            {[['week', 'Weekly'], ['month', 'Monthly'], ['quarter', 'Quarterly']].map(([k, l]) => (
              <button key={k} onClick={() => setPeriod(k)} style={{ border: 0, padding: '8px 16px', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit', background: period === k ? TEAL : 'transparent', color: period === k ? '#fff' : INK }}>{l}</button>
            ))}
          </div>
          <button style={S.btn} onClick={() => window.print()}>Print / save as PDF</button>
        </div>) : <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, fontWeight: 700, color: MUTED }}>Layout
            <select value={active.layout} disabled={editing || saving} onChange={ev => (ev.target.value === 'custom' ? (setDraft(tiles), setEditing(true)) : pickLayout(ev.target.value))}
              style={{ border: `1px solid ${LINE}`, background: CARD, color: INK, borderRadius: 10, padding: '7px 10px', minHeight: 36, fontFamily: 'inherit', fontSize: 14 }}>
              {Object.entries(LAYOUTS).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}
              <option value="custom">Custom</option>
            </select>
          </label>
          {!editing && <button style={S.btn} onClick={() => { setDraft(tiles); setEditing(true) }}>Customize</button>}
          {!editing && pref?.mine && pref?.account && <button style={S.btn} onClick={() => save(active.layout, [], false, true)}>Use account default</button>}
        </div>}
      </div>
      {note && <div role="status" style={{ fontSize: 13.5, color: MUTED }}>{note}</div>}
      {preset ? (blurb && <p style={{ ...S.sub, marginTop: -8 }}>{blurb}</p>) : !editing && LAYOUTS[active.layout] && <p style={{ ...S.sub, marginTop: -8 }}>{LAYOUTS[active.layout].blurb}</p>}
      {editing && <Customize tiles={draft} setTiles={setDraft} canAccount={!!pref?.can_set_account} saving={saving} onDone={() => setEditing(false)}
        onSave={async account => { if (await save('custom', draft, account)) setEditing(false) }} />}
      {err && <div style={{ ...S.card, color: RED }}>{err}</div>}
      {!d && !err && <div style={{ ...S.card, color: MUTED }}>Loading the numbers…</div>}
      {drill && <Drill clientId={clientId} start={s} end={e} q={drill} onClose={() => setDrill(null)} />}
      {d && (
        <>
          {kpis.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>{kpis.map(k => <Kpi key={k} k={k} d={d} onDrill={setDrill} />)}</div>}
          {panels.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))', gap: 16 }}>
            {panels.map(k => <Panel key={k} id={k} wide={wide.has(k)}><PanelBody id={k} d={d} onDrill={setDrill} /></Panel>)}
          </div>}
          {!shown.length && <div style={{ ...S.card, color: MUTED }}>No tiles turned on. Use Customize to add some.</div>}
        </>
      )}
    </div>
  )
}

export { Drill, Info, Bars, Table, S as OV_S, mmss as ovMmss }
