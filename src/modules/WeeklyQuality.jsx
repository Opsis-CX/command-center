import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { buildStory, buildEmail, focusFact, reasonText, hesText, STEP, GOAL, p0, p1 } from '../lib/qualityStory'

// Weekly quality: the landing page for GMs and brand leaders (Rob, AI QA Sync 12/23). Quality, not volume.
// PREVIEW 12/24: only Becky, Rob Acheatel and Marc Lupinacci can open it (quality_page_ok in the database; keep QUALITY_PREVIEW in step). Cunningham first; add brands to LEADERS.
// Used by both portal copies (src/modules and src/portal-live).
const BECKY = '2825c623-847e-4747-9234-ee5579f1afcb'
export const QUALITY_PREVIEW = [BECKY, '998fb347-4c51-483a-93ba-63ca29ce2d88', 'b31cf834-22a6-414c-b70d-ad4b7f6e6caa']
const LEADERS = {
  'Cunningham Door': { greeting: 'Chris, Shawn, Tammy and April', to: 'Chris.Cunningham@cunninghamdoor.com; Shawn.Zirnheld@cunninghamdoor.com; tammy.vreeland@garagecoholdings.com; April.Henley@garagecoholdings.com', cc: 'Robert.Acheatel@garagecoholdings.com; Marc.Lupinacci@garagecoholdings.com' },
}
const LINK = 'https://garageco.opsiscx.com/#v=quality'
const iso = d => d.toISOString().slice(0, 10)
const add = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d) }
const fd = s => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const lastMonday = () => { const t = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), dow = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7; return add(t, -dow - 7) }

const card = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: '18px 20px', minWidth: 0 }
const h2 = { margin: 0, fontSize: 16, fontWeight: 600, letterSpacing: '-0.01em' }
const soft = { color: 'var(--ink-soft)' }
const grid = min => ({ display: 'grid', gap: 12, gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))`, alignItems: 'start' })

function Change({ x }) {
  if (x.cur == null || x.prev == null) return null
  const d = x.cur - x.prev, flat = Math.abs(d) < 0.5
  return <span style={{ fontSize: 13, fontWeight: 600, color: flat ? 'var(--ink-soft)' : d > 0 ? '#1F5A41' : 'var(--failed)' }}>{flat ? 'About the same as' : `${d > 0 ? '▲ Up' : '▼ Down'} ${Math.abs(d).toFixed(1)} points from`} the week before ({p1(x.prev)})</span>
}
function Metric({ label, x, note, goal }) {
  return <div style={card}>
    <div style={{ fontWeight: 600, fontSize: 14 }}>{label}</div>
    <div style={{ fontSize: 36, fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1.15, margin: '6px 0 4px', fontVariantNumeric: 'tabular-nums' }}>{p1(x.cur)}</div>
    {goal && x.cur != null && <div aria-label={`Goal ${goal}%`} style={{ position: 'relative', height: 8, borderRadius: 8, background: 'var(--line-soft)', margin: '8px 0 10px' }}>
      <div style={{ width: Math.min(100, x.cur) + '%', height: 8, borderRadius: 8, background: x.cur >= goal ? '#2F7D5B' : '#E0662A' }} />
      <div style={{ position: 'absolute', left: goal + '%', top: -3, height: 14, borderLeft: '2px solid var(--ink)' }} /></div>}
    <Change x={x} />
    <div style={{ ...soft, fontSize: 12.5, marginTop: 6, lineHeight: 1.45 }}>{note}</div>
  </div>
}
// opens the portal's own call window (listen + scorecard) through the shell's data-call handler
const Open = ({ id, children }) => <button data-call={id} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 999, padding: '7px 14px', font: 'inherit', fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', cursor: 'pointer', whiteSpace: 'nowrap' }}>▶ {children}</button>

// QA scoring changed the week of Nov 23, so older QA scores aren't comparable and are left off.
const QA_FROM = '2026-11-30'
function Trend({ weekly }) {
  const w = weekly.filter(x => x.decided >= 10).slice(-8)
  if (w.length < 2) return null
  const W = 640, H = 190, L = 34, B = 24, x = i => L + 20 + i * (W - L - 50) / (w.length - 1), y = v => 10 + (H - B - 10) * (1 - v / 100)
  const book = w.map((k, i) => [x(i), y(100 * k.booked / k.decided), 100 * k.booked / k.decided]), qa = w.map((k, i) => k.w >= QA_FROM && k.avg != null ? [x(i), y(+k.avg), +k.avg] : null).filter(Boolean)
  const path = l => l.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' ')
  const line = (l, c, name) => <><path d={path(l)} fill="none" stroke={c} strokeWidth="2.4" />{l.map((q, i) => <g key={i}><circle cx={q[0]} cy={q[1]} r="3.5" fill={c} /><text x={q[0]} y={q[1] - 9} textAnchor="middle" fontSize="11" fontWeight="600" fill={c}>{Math.round(q[2])}%</text></g>)}<title>{name}</title></>
  return <div style={card}><h2 style={h2}>Week by week</h2>
    <div style={{ display: 'flex', gap: 16, fontSize: 12.5, fontWeight: 600, margin: '6px 0 4px', flexWrap: 'wrap' }}><span style={{ color: '#B34E1C' }}>● Booking rate</span><span style={{ color: '#14302A' }}>● QA score</span><span style={{ ...soft, fontWeight: 400 }}>Dashed line: {GOAL}% booking goal</span></div>
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Booking rate and QA score by week">
      {[0, 50, 100].map(v => <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#5F6763">{v}</text></g>)}
      <line x1={L} x2={W} y1={y(GOAL)} y2={y(GOAL)} stroke="#8A918D" strokeDasharray="4 4" />
      {line(book, '#B34E1C', 'Booking rate')}{line(qa, '#14302A', 'QA score')}
      {w.map((k, i) => <text key={k.w} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#5F6763">{fd(k.w)}</text>)}
    </svg>
    <div style={{ ...soft, fontSize: 12, marginTop: 4 }}>QA scoring changed in late November, so earlier QA scores aren’t shown.</div></div>
}

function Email({ s, start, end, who }) {
  const [open, setOpen] = useState(false), [msg, setMsg] = useState('')
  const week = `${fd(start)} – ${fd(end)}`, subject = `${s.brand} - Last Week's Call Quality + This Week's Focus`
  const html = useMemo(() => buildEmail(s, { greeting: who.greeting, week, link: LINK }), [s, week, who])
  const copy = async (what, text) => {
    try {
      if (what === 'Email') await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([new DOMParser().parseFromString(html, 'text/html').body.innerText], { type: 'text/plain' }) })])
      else await navigator.clipboard.writeText(text)
      setMsg(what + ' copied')
    } catch { setMsg('Couldn’t copy. Select the text below and copy it instead.') }
  }
  const btn = { border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 10, padding: '7px 12px', font: 'inherit', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', color: 'var(--ink)' }
  const row = (l, v) => <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 13 }}><b style={{ width: 58, flexShrink: 0 }}>{l}</b><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{v}</span><button style={btn} onClick={() => copy(l, v)}>Copy</button></div>
  return <div style={{ ...card, borderStyle: 'dashed' }}>
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><div style={{ flex: 1, minWidth: 220 }}><h2 style={h2}>Monday email to {s.brand} leaders</h2><div style={{ ...soft, fontSize: 12.5, marginTop: 3 }}>Only you see this. It’s written from the numbers on this page.</div></div>
      <button style={{ ...btn, background: 'var(--ink)', color: '#fff' }} onClick={() => setOpen(!open)}>{open ? 'Hide email' : 'Show email'}</button></div>
    {open && <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>{row('To', who.to)}{row('Cc', who.cc)}{row('Subject', subject)}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><button style={{ ...btn, background: '#2F7D5B', color: '#fff', borderColor: '#2F7D5B' }} onClick={() => copy('Email')}>Copy the email</button><span role="status" style={{ ...soft, fontSize: 12.5 }}>{msg}</span></div>
      <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '6px 18px', background: '#fff' }} dangerouslySetInnerHTML={{ __html: html }} /></div>}
  </div>
}

export default function WeeklyQuality({ clientId }) {
  const brand = Object.keys(LEADERS)[0]
  const last = lastMonday()
  const [start, setStart] = useState(last)
  const [d, setD] = useState(null), [err, setErr] = useState('')
  const [mine, setMine] = useState(false) // the email draft is Becky's only
  useEffect(() => { let on = true; supabase.auth.getSession().then(({ data }) => { if (on) setMine(data?.session?.user?.id === BECKY) }); return () => { on = false } }, [])
  const end = add(start, 6)
  useEffect(() => {
    let on = true; setD(null); setErr('')
    supabase.rpc('qa_quality_page', { p_client: clientId, p_brand: brand, p_start: start, p_end: end }).then(({ data, error }) => { if (!on) return; if (error) setErr(error.message); else setD(data) })
    return () => { on = false }
  }, [clientId, brand, start]) // eslint-disable-line
  const s = useMemo(() => d ? buildStory(d, brand) : null, [d, brand])
  const weeks = Array.from({ length: 4 }, (_, i) => add(last, -7 * i)).filter(x => x >= '2026-12-07')
  const best = s ? s.calls.filter((c, i, l) => c.kind === 'best' && c.score >= 60 && l.findIndex(z => z.kind === 'best' && z.agent === c.agent) === i).slice(0, 3) : [], missed = s ? s.calls.filter(c => c.kind === 'missed') : []
  const maxLost = s ? Math.max(1, ...s.lost.map(r => r.n)) : 1

  return <div style={{ display: 'grid', gap: 12 }}>
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 240 }}><h1 style={{ margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }}>{brand}</h1><div style={{ ...soft, fontSize: 13.5, marginTop: 2 }}>How calls sounded, {fd(start)} – {fd(end)}, compared with the week before</div></div>
      <label style={{ fontSize: 12.5, fontWeight: 600, display: 'grid', gap: 4 }}>Week<select value={start} onChange={e => setStart(e.target.value)} style={{ font: 'inherit', fontSize: 13.5, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)' }}>{weeks.map(w => <option key={w} value={w}>{fd(w)} – {fd(add(w, 6))}</option>)}</select></label>
    </div>
    {err && <div role="alert" style={{ ...card, color: 'var(--failed)' }}>{err}</div>}
    {!s && !err && <div style={{ ...card, ...soft }}>Reading the week’s calls…</div>}
    {s && !s.convs && <div style={card}>No calls have been scored for this week yet.</div>}
    {s && !!s.convs && <>
      <div style={{ ...card, background: '#14302A', borderColor: '#14302A', color: '#fff' }}>
        <div style={{ fontSize: 21, fontWeight: 600, letterSpacing: '-0.01em' }}>{s.headline}</div>
        <div style={{ color: '#D3E2DA', fontSize: 14, marginTop: 6, lineHeight: 1.55, maxWidth: '75ch' }}>{s.wins.length > 0 && <>{s.wins.length === 1 ? 'One person has' : `${['', '', 'Two', 'Three', 'Four', 'Five'][s.wins.length] || s.wins.length} people have`} a win worth recognizing. </>}{s.coach[0] && <>Start coaching with {s.coach[0].first}: {STEP[s.coach[0].focus.key].title.replace(/^./, x => x.toLowerCase())}.</>}</div>
      </div>
      <div style={{ ...grid(230), alignItems: 'stretch' }}>
        <Metric label="QA score" x={s.m.qa} note="The share of call steps done on sales and service calls" />
        <Metric label="Booking rate" x={s.m.booking} goal={GOAL} note={`${s.m.booking.a} booked of ${s.m.booking.b} booking chances. Line marks the ${GOAL}% goal.`} />
        <Metric label="Card ask rate" x={s.m.card} goal={GOAL} note={`Asked on ${s.m.card.a} of ${s.m.card.b} eligible bookings. Line marks the ${GOAL}% goal.`} />
      </div>
      {s.why.length > 0 && <div style={card}><h2 style={h2}>Why the numbers moved</h2><div style={{ ...grid(280), gap: '14px 28px', marginTop: 12 }}>{s.why.map(w => <div key={w.t}><div style={{ fontWeight: 600, fontSize: 14 }}>{w.t}</div><div style={{ fontSize: 13.5, lineHeight: 1.55, marginTop: 2 }}>{w.x}</div></div>)}</div></div>}
      <div style={grid(320)}>
        <div style={card}><h2 style={h2}>Wins to recognize</h2>{s.wins.length ? s.wins.map(w => <p key={w.name} style={{ margin: '12px 0 0', fontSize: 14, lineHeight: 1.5 }}><b>{w.name}</b> {w.x}</p>) : <p style={{ ...soft, fontSize: 13.5 }}>No standout wins on enough calls this week.</p>}</div>
        <div style={card}><h2 style={h2}>Where the opportunity is</h2>{s.opps.map(o => <p key={o.t} style={{ margin: '12px 0 0', fontSize: 14, lineHeight: 1.5 }}><b>{o.t}:</b> {o.x}</p>)}</div>
      </div>
      <div style={card}><h2 style={h2}>What to coach this week</h2><div style={{ ...soft, fontSize: 13, marginTop: 3 }}>One thing per person, picked from their own calls</div>
        {s.coach.map(c => <div key={c.name} style={{ borderTop: '1px solid var(--line)', marginTop: 14, paddingTop: 14, display: 'flex', gap: '10px 24px', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 170px' }}><div style={{ fontWeight: 600, fontSize: 14.5 }}>{c.name}</div><div style={{ ...soft, fontSize: 12.5, lineHeight: 1.6 }}>QA {p1(c.qa)} on {c.n} calls<br />{c.decided ? `Booked ${c.booked} of ${c.decided}` : 'No booking chances'}<br />{c.cardOf ? `Asked for a card on ${c.asked} of ${c.cardOf}` : 'No card-eligible bookings'}</div></div>
          <div style={{ flex: '3 1 320px', minWidth: 0 }}><div style={{ fontWeight: 600, fontSize: 14.5 }}>{STEP[c.focus.key].title}</div><div style={{ fontSize: 13.5, marginTop: 2 }}>{focusFact(c)}{c.focus.n < 20 && <span style={soft}> Small number of calls, so treat this as a first look.</span>}</div>
            <div style={{ background: 'var(--passed-bg)', borderRadius: 10, padding: '9px 13px', fontSize: 13.5, margin: '9px 0' }}><b>Try:</b> “{STEP[c.focus.key].say(s.brand)}”</div>
            {c.call && <Open id={c.call.id}>Listen to a missed chance from {fd(c.call.date)}</Open>}</div>
        </div>)}</div>
      <div style={grid(320)}>
        {[['Calls to celebrate', best, 'Good examples to play for the team'], ['Chances we could have booked', missed, 'What would have helped, call by call']].map(([t, l, sub]) => <div key={t} style={card}><h2 style={h2}>{t}</h2><div style={{ ...soft, fontSize: 13, marginTop: 3 }}>{sub}</div>
          {l.map(c => <div key={c.id} style={{ borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 12 }}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13.5 }}><b>{c.who}</b><span style={soft}>{fd(c.date)}{c.kind === 'best' ? ` · ${p0(c.score)} score` : ''}</span></div>
            <div style={{ fontSize: 13.5, lineHeight: 1.5, margin: '4px 0 8px' }}>{c.kind === 'best' ? c.summary : <><b>Next time:</b> {c.tip}</>}</div><Open id={c.id}>Listen</Open></div>)}
          {!l.length && <p style={{ ...soft, fontSize: 13.5 }}>None this week.</p>}</div>)}
      </div>
      <div style={grid(320)}>
        <div style={card}><h2 style={h2}>What customers told us</h2>
          <div style={{ ...soft, fontSize: 13, margin: '3px 0 10px' }}>Why callers with a job didn’t book</div>
          {s.lost.slice(0, 6).map(r => <div key={r.k} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 24px', gap: 10, alignItems: 'center', fontSize: 13.5, padding: '5px 0' }}><span>{reasonText(r.k).replace(/^./, x => x.toUpperCase())}</span><span style={{ height: 8, borderRadius: 8, background: 'var(--line-soft)' }}><span style={{ display: 'block', height: 8, borderRadius: 8, width: 100 * r.n / maxLost + '%', background: '#E0662A' }} /></span><b style={{ textAlign: 'right' }}>{r.n}</b></div>)}
          {s.hes.length > 0 && <div style={{ fontSize: 13.5, lineHeight: 1.55, marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}><b>Heard most when callers hesitated:</b> {s.hes.slice(0, 3).map(o => `${hesText(o.k)} (${o.n})`).join(', ')}</div>}</div>
        <Trend weekly={s.weekly} />
      </div>
      {mine && <Email s={s} start={start} end={end} who={LEADERS[brand]} />}
    </>}
  </div>
}
