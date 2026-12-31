import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAgentHub, refreshAgentHub } from '../lib/agentHub'
import { fmtMetric, fmtGoal, metGoal, metaOf, valKey } from '../lib/scorecard'

// ============================================================
// AGENT COACHING HUB — Opsis CX agents (Becky, 12/30).
// /my-coaching/...     an agent's own pages (only when the hub is on for them)
// /agent-coaching      coaches: who has it, focus, kudos, second looks, and any agent's pages as the agent sees them
// All data comes from ah_* functions in the database; an agent can only ever read their own.
// Separate from GarageCo's portal and its Coaching Hub on purpose. Don't share code or data with it.
// ============================================================

const PAGES = [['', 'Home'], ['scorecard', 'My scorecard'], ['calls', 'My calls'], ['sessions', 'Coaching sessions'], ['wins', 'My wins']]
const TYPE = { web_out: 'web lead', web_in: 'web lead call-back', overflow: 'overflow', lsa_in: 'LSA' }
// What to say for each step of the score sheet. A step without a line here shows the sheet's own explanation.
const SAY = {
  greeting: ['Greet with the brand, your name and an offer to help', 'Thank you for calling Cheney Door. This is Dana. How can I help you?'],
  listen: ['Say back what they need before you move on', 'So the door is stuck halfway and your car is inside. Let’s get someone out to you.'],
  questions: ['Ask the right questions before you offer a time', 'Is this for a home or a business? And what’s the zip code there?'],
  offer: ['Offer a day, a date and a time frame', 'I have Monday, January 4, between 12 and 6. Does that work for you?'],
  collect: ['Read the details back before you end the call', 'Let me read that back to make sure I have it right.'],
  fees: ['Give the right fee for the brand', 'Check the brand’s page in the Knowledge Base before you quote a fee.'],
  transfer: ['Pass along what the customer already told you', 'I have Mr. Lee on the line. His spring broke and he’s hoping for tomorrow.'],
  documentation: ['Check the booking before you submit it', 'Compare the name, phone, address, day and time with what the customer said.'],
  professional: ['Keep it positive, even when you have to say no', 'Here’s what I can do for you.'],
  closing: ['Recap what happens next, then thank them', 'You’re set for Monday between 12 and 6. Thank you for calling, and have a great day.'],
}
const day = (d, o) => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', o || { month: 'short', day: 'numeric' }) : '')
const stamp = (t) => (t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '')
const clock = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const pc = (v) => (v == null ? '–' : `${Math.round(v)}%`)
const brandOf = (c) => `${String(c.brand || '').replace(/^Web Leads - /i, '').replace(/[\s(-]*(inbound|outbound|overflow)\)?$/i, '')}${TYPE[c.type] ? ' ' + TYPE[c.type] : ''}`
const first = (n) => String(n || '').trim().split(/\s+/)[0]
const hello = () => { const h = +new Date().toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }

const CSS = `
.ah{max-width:1180px;display:flex;flex-direction:column;gap:18px}
.ah h1{margin:0;font-size:28px;font-weight:600;letter-spacing:-.02em}
.ah h2{margin:0;font-size:17px;font-weight:600;line-height:1.35}
.ah p{margin:0}
.ah-soft{color:var(--ink-soft);font-size:14px;line-height:1.5}
.ah-card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:22px;display:flex;flex-direction:column;gap:14px;min-width:0}
.ah-row{display:flex;flex-wrap:wrap;gap:18px}
.ah-line{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.ah-split{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px}
.ah-btn{min-height:42px;border-radius:10px;border:0;background:#00677D;color:#fff;font:inherit;font-size:14px;font-weight:600;padding:0 17px;cursor:pointer}
.ah-btn:hover{background:#005467}.ah-btn:disabled{opacity:.55;cursor:default}
.ah-ghost{min-height:42px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:14px;font-weight:600;padding:0 15px;cursor:pointer}
.ah-btn:focus-visible,.ah-ghost:focus-visible,.ah a:focus-visible,.ah-tip:focus-visible{outline:3px solid #13D9E8;outline-offset:2px}
.ah-focus{flex:2 1 420px;background:#0B3542;color:#fff;border-radius:16px;padding:26px;display:flex;flex-direction:column;gap:14px;min-width:0}
.ah-focus .q{background:#144858;border-radius:12px;padding:14px 16px;font-size:15px;line-height:1.5}
.ah-focus .m{color:#A9D3DE;font-size:14px}
.ah-bar{height:10px;border-radius:99px;background:var(--line-soft);overflow:hidden}.ah-bar i{display:block;height:100%;border-radius:99px;background:#0089A6}
.ah-focus .ah-bar{background:#1F5A6C}.ah-focus .ah-bar i{background:#13D9E8}
.ah-tile{background:var(--canvas);border-radius:12px;padding:12px 14px}.ah-tile b{font-size:20px}
.ah-good{background:light-dark(#E5F6EE,#12352a)}.ah-grow{background:light-dark(#FFF1DC,#3a2c12)}
.ah-gt{color:light-dark(#0B5A3C,#7fe0b5)}.ah-wt{color:light-dark(#7A4B00,#f0c06a)}.ah-lt{color:light-dark(#A02A17,#ff9c8a)}
.ah-pick{flex:1 1 270px;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:8px;min-width:0}
.ah-badges{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:18px 8px}
.ah-badges>div{text-align:center;font-size:13.5px;line-height:1.35}.ah-badges b{font-weight:600;display:block}
.ah-table{width:100%;border-collapse:collapse;font-size:14px}
.ah-table th{text-align:left;font-size:13px;font-weight:600;color:var(--ink-soft);padding:11px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
.ah-table td{padding:12px;border-bottom:1px solid var(--line-soft)}.ah-table tbody tr:last-child td{border-bottom:0}
.ah-tabs{display:flex;flex-wrap:wrap;gap:6px}.ah-tabs button{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:99px;min-height:38px;padding:0 15px;font:inherit;font-size:13.5px;font-weight:600;cursor:pointer}
.ah-tabs button[aria-current=page]{background:#00677D;border-color:#00677D;color:#fff}
.ah input[type=text],.ah input[type=date],.ah input[type=number],.ah textarea,.ah select{font:inherit;font-size:14px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);box-sizing:border-box;max-width:100%}
.ah textarea{width:100%;min-height:76px;resize:vertical}
.ah label.f{display:flex;flex-direction:column;gap:6px;font-size:13.5px;font-weight:600}
.ah-tip{position:relative;display:inline-flex;margin-left:6px;cursor:help;color:var(--ink-soft);font-size:12.5px;font-weight:500}
.ah-tip span{display:none;position:absolute;top:calc(100% + 7px);left:50%;transform:translateX(-50%);width:230px;background:#0A181D;color:#fff;font-size:12.5px;font-weight:400;line-height:1.45;padding:9px 11px;border-radius:8px;z-index:30;text-align:left}
.ah-tip:hover span,.ah-tip:focus span{display:block}
.ah-ans{display:flex;gap:14px;border-top:1px solid var(--line-soft);padding-top:12px}
.ah-seg{display:grid;grid-template-columns:46px 1fr;gap:10px;font-size:13.5px;line-height:1.5;padding:4px 0}
.ah-skel{height:220px;border-radius:16px;background:var(--line-soft);opacity:.6}
@media (max-width:760px){.ah-badges{grid-template-columns:repeat(2,minmax(0,1fr))}.ah-scroll{overflow-x:auto}.ah-scroll .ah-table{min-width:560px}}
`
const Tip = ({ children }) => <span className="ah-tip" tabIndex={0} aria-label={children}>ⓘ<span role="tooltip">{children}</span></span>
const Bad = ({ children }) => (children ? <div className="login-err" role="alert">{children}</div> : null)
const Bar = ({ v, color }) => <div className="ah-bar"><i style={{ width: `${Math.max(0, Math.min(100, v || 0))}%`, ...(color ? { background: color } : {}) }} /></div>
const tone = (s) => (s >= 80 ? 'ah-gt' : s >= 70 ? 'ah-wt' : 'ah-lt')

// ---------- one read, kept for two minutes ----------
const cache = new Map()
function useRead(fn, args, tick = 0) {
  const k = fn + JSON.stringify(args)
  const [st, setSt] = useState(() => ({ k, data: cache.get(k)?.data || null, err: '' }))
  useEffect(() => {
    let on = true
    const hit = cache.get(k)
    setSt({ k, data: hit?.data || null, err: '' })
    if (hit && Date.now() - hit.at < 120000) return
    supabase.rpc(fn, args).then(({ data, error }) => {
      if (error) { if (on) setSt({ k, data: null, err: error.message }); return }
      cache.set(k, { at: Date.now(), data }); if (on) setSt({ k, data, err: '' })
    })
    return () => { on = false }
  }, [k, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  return st.k === k ? st : { data: null, err: '' }
}
async function call(fn, args) { const { data, error } = await supabase.rpc(fn, args); if (error) throw error; cache.clear(); return data }

// ---------- badges ----------
const LOOK = {
  closer: ['star', '#1E9C84', '#0F5F51', 'M5 12.5l4.5 4.5L19 7.5'], hot: ['star', '#E07A1F', '#8F4708', 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 1-3-1-5 1-9z'],
  detective: ['hex', '#2F6FC4', '#173F78', 'M10.5 4a6.5 6.5 0 1 1 0 13a6.5 6.5 0 0 1 0-13zM15.5 15.5L20 20'], readback: ['hex', '#8A5CD6', '#52308F', 'M5 5h14v10H11l-4 4v-4H5z'],
  clean: ['seal', '#2F9E5B', '#17603A', 'M5 6h14v13H5zM5 10h14M9 4v4M15 4v4M9.5 14.5l2 2 3.5-3.5'], save: ['seal', '#D0487C', '#862449', 'M12 19s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 4.6-7 9-7 9z'],
  calm: ['seal', '#0089A6', '#00505F', 'M4 10c2-2 4-2 6 0s4 2 6 0 3-1.5 4-1M4 15c2-2 4-2 6 0s4 2 6 0 3-1.5 4-1'], perfect: ['seal', '#C99512', '#7D5A05', 'M12 4l2.4 5 5.4.7-4 3.8 1 5.5-4.8-2.7L7.2 19l1-5.5-4-3.8 5.4-.7z'],
  machine: ['hex', '#4B56C8', '#2A3182', 'M13 3L5 13h6l-1 8 8-10h-6z'], cotw: ['star', '#D9A520', '#8A640A', 'M8 20h8M12 16v4M7 4h10v5a5 5 0 0 1-10 0z'],
}
function shape(kind, r) {
  const n = kind === 'hex' ? 6 : kind === 'star' ? 20 : 48, p = []
  for (let i = 0; i < n; i++) { const rr = kind === 'hex' || i % 2 === 0 ? r : r * (kind === 'star' ? 0.8 : 0.92), a = (2 * Math.PI * i) / n - Math.PI / 2; p.push(`${(50 + rr * Math.cos(a)).toFixed(1)} ${(47 + rr * Math.sin(a)).toFixed(1)}`) }
  return 'M' + p.join('L') + 'Z'
}
function Medal({ b, size = 64 }) {
  const [kind, m, d, icon] = LOOK[b.key] || LOOK.closer, mid = b.at ? m : '#B9C7CC', dark = b.at ? d : '#7F9299'
  return (
    <svg width={size} height={size * 1.12} viewBox="0 0 100 112" aria-hidden="true">
      <path d="M32 66L22 108L36 100L44 110L50 70Z" fill={dark} /><path d="M68 66L78 108L64 100L56 110L50 70Z" fill={mid} />
      <path d={shape(kind, 44)} fill={dark} /><path d={shape(kind, 38)} fill={mid} /><circle cx="50" cy="47" r="23" fill={dark} opacity=".35" />
      <g transform="translate(35 32) scale(1.25)" fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></g>
    </svg>)
}
const Badges = ({ list, how, size }) => (
  <div className="ah-badges">{list.map(b => (
    <div key={b.key} title={how ? undefined : b.how}><Medal b={b} size={size} /><b style={b.at ? {} : { color: 'var(--ink-soft)' }}>{b.name}</b>{how && <div className="ah-soft" style={{ fontSize: 13.5 }}>{b.how}</div>}
      <div className={b.at ? 'ah-gt' : 'ah-soft'} style={{ fontSize: 13 }}>{b.at ? `Earned ${day(b.at)}` : b.need ? `${b.have} of ${b.need}` : 'Not yet'}</div></div>))}</div>)

// ---------- a call: recording, score, why ----------
function Player({ parts }) {
  const [n, setN] = useState(null), [src, setSrc] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const list = (parts || []).filter(p => p.path)
  async function open(i) {
    setBusy(true); setErr('')
    const { data, error } = await supabase.storage.from('qa-recordings').createSignedUrl(list[i].path, 3600)
    setBusy(false)
    if (error) { setErr('That recording didn’t load. Try again.'); return }
    setN(i); setSrc(data.signedUrl)
  }
  if (!list.length) return <p className="ah-soft">There’s no recording for this call.</p>
  return (
    <div className="ah-line">
      {src ? <audio controls autoPlay src={src} style={{ height: 40, flex: '1 1 240px', minWidth: 0 }} /> : <button className="ah-btn" disabled={busy} onClick={() => open(0)}>{busy ? 'Loading…' : 'Play recording'}</button>}
      {list.length > 1 && <select aria-label="Which recording" value={n ?? 0} onChange={e => open(+e.target.value)}>{list.map((p, i) => <option key={p.n} value={i}>Recording {i + 1} of {list.length}</option>)}</select>}
      <Bad>{err}</Bad>
    </div>)
}
function CallCard({ id, profile, staff, onClose, onAsked }) {
  const args = { p_call: id, p_profile: profile || null }
  const [tick, setTick] = useState(0)
  const { data: c, err } = useRead('ah_call', args, tick)
  const [ask, setAsk] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const box = useRef(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, [id])
  async function run(fn, a, done) { setBusy(true); setMsg(''); try { await call(fn, a); done() } catch (e) { setMsg(e.message) } setBusy(false) }
  if (err) return <div ref={box} className="ah-card"><Bad>{err}</Bad><div><button className="ah-ghost" onClick={onClose}>Close</button></div></div>
  if (!c) return <div ref={box} className="ah-skel" />
  const missed = c.answers.filter(a => a.answer === 'no'), rest = c.answers.filter(a => a.answer === 'yes')
  return (
    <section ref={box} className="ah-card" style={{ scrollMarginTop: 80 }}>
      <div className="ah-split"><div><h2>{brandOf(c)}, <span className={tone(c.score)}>{pc(c.score)}</span></h2><p className="ah-soft">{day(c.date)}{c.customer ? `, ${c.customer}` : ''}. {c.outcome}</p></div><button className="ah-ghost" onClick={onClose}>Close</button></div>
      <Player parts={c.parts} />
      {c.summary && <p style={{ fontSize: 14.5, lineHeight: 1.55 }}>{c.summary}</p>}
      {c.coaching && <p style={{ fontSize: 14.5, lineHeight: 1.55 }}><b>What to work on:</b> {c.coaching}</p>}
      {c.booking && <p style={{ fontSize: 14.5, lineHeight: 1.55 }}><b>Your booking:</b> {c.booking.result === 'match' ? 'Entered correctly.' : c.booking.summary}</p>}
      {[...missed, ...rest].map(a => (
        <div key={a.key} className="ah-ans"><b className={a.answer === 'yes' ? 'ah-gt' : 'ah-lt'} style={{ flex: '0 0 34px' }}>{a.answer === 'yes' ? 'Yes' : 'No'}</b>
          <div style={{ minWidth: 0, flex: 1 }}><div className="ah-split" style={{ fontSize: 14.5, fontWeight: 600, flexWrap: 'nowrap' }}><span>{a.label}</span><span className="ah-soft" style={{ whiteSpace: 'nowrap' }}>{a.answer === 'yes' ? a.max : 0} of {a.max}</span></div>
            {a.why && <p className="ah-soft">{a.why}</p>}{a.quote && <p className="ah-soft">“{a.quote}”</p>}</div></div>))}
      {c.full && c.parts?.some(p => p.segments?.length) && <details><summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Read the call</summary><div style={{ marginTop: 8 }}>{c.parts.flatMap(p => (p.segments || []).map((s, i) => <div key={p.n + '-' + i} className="ah-seg"><span className="ah-soft" style={{ fontSize: 12.5 }}>{Math.floor(s.t / 60)}:{String(Math.round(s.t % 60)).padStart(2, '0')}</span><span>{s.text}</span></div>))}</div></details>}
      {c.full && c.look && <div className="ah-tile"><b style={{ fontSize: 14 }}>{c.look.status === 'done' ? `${c.look.by} answered` : 'Second look asked for'}</b><p className="ah-soft">{c.look.status === 'done' ? c.look.reply : c.look.note}</p></div>}
      {c.full && !staff && !c.look && (ask === null ? <div><button className="ah-ghost" onClick={() => setAsk('')}>Ask for a second look</button></div>
        : <label className="f">What looks wrong with this score?<textarea value={ask} onChange={e => setAsk(e.target.value)} /><div className="ah-line"><button className="ah-btn" disabled={busy || ask.trim().length < 5} onClick={() => run('ah_second_look_ask', { p_call: c.call_id, p_note: ask }, () => { setAsk(null); setTick(t => t + 1); onAsked?.() })}>Send to my coach</button><button className="ah-ghost" onClick={() => setAsk(null)}>Cancel</button></div></label>)}
      {staff && <div><button className="ah-ghost" disabled={busy} onClick={() => run('ah_pick_cotw', { p_call: c.call_id }, () => setMsg('Picked. It shows on every agent’s home page.'))}>Make this the call of the week</button></div>}
      {msg && <p className="ah-soft" role="status">{msg}</p>}
    </section>)
}

// ---------- pages ----------
function Home({ profile, staff, go }) {
  const { data: h, err } = useRead('ah_home', { p_profile: profile || null })
  const [open, setOpen] = useState(null), [ex, setEx] = useState(null)
  if (err) return <Bad>{err}</Bad>
  if (!h) return <><div className="ah-skel" /><div className="ah-skel" /></>
  const f = h.focus, say = f && SAY[f.step], w = h.this, l = h.last, diff = w && l ? Math.round(w.avg - l.avg) : null
  const got = h.badges.filter(b => b.at).length, next = h.badges.filter(b => !b.at && b.need).sort((a, b) => b.have / b.need - a.have / a.need)[0]
  async function example() {
    setEx('busy'); const { data, error } = await supabase.rpc('ah_example', { p_step: f.step, p_profile: profile || null })
    if (error || !data) setEx(error ? error.message : 'There isn’t a good example of this one yet.'); else { setEx(null); setOpen(data.call_id) }
  }
  return (
    <>
      <h1>{staff ? h.name : `${hello()}, ${first(h.name)}`}</h1>
      <div className="ah-row">
        {f ? <section className="ah-focus">
          <div className="m">{f.by ? `Your focus, set by ${first(f.by)}` : 'Your focus this week'}</div>
          <h2 style={{ fontSize: 24 }}>{say ? say[0] : f.label}</h2>
          <div className="q">{f.note || (say ? (['fees', 'documentation'].includes(f.step) ? say[1] : `Try saying: “${say[1]}”`) : f.help)}</div>
          {f.of > 0 ? <div><div className="ah-split" style={{ fontSize: 14, marginBottom: 8 }}><span>Done on {f.done} of {f.of} calls this week</span><span className="m">Goal: 8 out of 10</span></div><Bar v={(100 * f.done) / f.of} /></div> : <div className="m">No scored calls yet this week.</div>}
          <div className="ah-line"><button className="ah-ghost" disabled={ex === 'busy'} onClick={example}>{ex === 'busy' ? 'Finding one…' : 'Hear a great example'}</button>{ex && ex !== 'busy' && <span className="m">{ex}</span>}</div>
        </section> : <section className="ah-focus"><h2 style={{ fontSize: 24 }}>Your focus shows up after your first scored calls</h2></section>}
        <section className="ah-card" style={{ flex: '1 1 280px' }}>
          <div className="ah-split"><h2>This week<Tip>The average score of your calls since Monday. Calls are usually scored within the hour.</Tip></h2>{h.streak > 1 && <span className="ah-grow ah-wt" style={{ borderRadius: 99, padding: '4px 12px', fontSize: 13, fontWeight: 600 }}>{h.streak}-day streak</span>}</div>
          <div className="ah-line" style={{ gap: 18 }}>
            <svg width="112" height="112" viewBox="0 0 120 120" role="img" aria-label={w ? `Score ${pc(w.avg)}` : 'No score yet'}><circle cx="60" cy="60" r="50" fill="none" stroke="var(--line-soft)" strokeWidth="12" />{w && <circle cx="60" cy="60" r="50" fill="none" stroke="#0089A6" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${3.14 * w.avg} 314`} transform="rotate(-90 60 60)" />}<text x="60" y="69" textAnchor="middle" fontSize="26" fontWeight="700" fill="var(--ink)">{w ? pc(w.avg) : '–'}</text></svg>
            <div>{diff !== null && <div className={diff >= 0 ? 'ah-gt' : 'ah-wt'} style={{ fontWeight: 600, fontSize: 15 }}>{diff === 0 ? 'Same as last week' : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff)} from last week`}</div>}<p className="ah-soft">{w ? `${w.n} scored call${w.n === 1 ? '' : 's'}` : 'No scored calls yet'}</p></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}><div className="ah-tile"><p className="ah-soft">Best week</p><b>{pc(h.best_week?.avg)}</b></div><div className="ah-tile"><p className="ah-soft">Booked</p><b>{w?.decided ? `${w.booked} of ${w.decided}` : '–'}</b></div></div>
        </section>
      </div>
      {h.picks.length > 0 && <section className="ah-card"><div><h2>{staff ? 'Coaching calls' : 'Your coaching calls'}</h2><p className="ah-soft">{h.picks_week ? 'Picked from this week.' : 'Picked from last week.'}</p></div>
        <div className="ah-row" style={{ gap: 14 }}>{h.picks.map(p => { const g = p.kind === 'great'; return (
          <div key={p.call_id} className={'ah-pick ' + (g ? 'ah-good' : 'ah-grow')}><div className={g ? 'ah-gt' : 'ah-wt'} style={{ fontSize: 13, fontWeight: 600 }}>{g ? 'Great call' : 'Try it differently'}</div><b style={{ fontWeight: 600, fontSize: 15 }}>{p.step || brandOf(p)}</b><p style={{ fontSize: 14, lineHeight: 1.5, flex: 1 }}>{g ? p.summary : p.coaching || p.summary}</p><p className="ah-soft">{brandOf(p)}, {day(p.date)}, {pc(p.score)}</p><div><button className="ah-btn" onClick={() => setOpen(p.call_id)}>Open the call</button></div></div>) })}</div></section>}
      {open && <CallCard id={open} profile={profile} staff={staff} onClose={() => setOpen(null)} />}
      <section className="ah-card"><div className="ah-split"><h2>Badges: {got} earned in the last 30 days</h2><button className="ah-ghost" onClick={() => go('wins')}>How to earn them</button></div><Badges list={h.badges} />
        {next && next.have > 0 && <div className="ah-tile"><div className="ah-split" style={{ fontSize: 14, marginBottom: 8 }}><span><b style={{ fontSize: 14 }}>Next: {next.name}.</b> {next.how}</span><span>{next.have} of {next.need}</span></div><div style={{ background: 'var(--line)', borderRadius: 99 }}><Bar v={(100 * next.have) / next.need} /></div></div>}</section>
      <div className="ah-row">
        {h.cotw && <section className="ah-card" style={{ flex: '1 1 300px' }}><h2>Opsis CX call of the week</h2><div><b style={{ fontWeight: 600 }}>{h.cotw.mine ? 'Yours!' : h.cotw.name}</b><p className="ah-soft">{h.cotw.outcome}, {pc(h.cotw.score)}</p></div><p style={{ fontSize: 14, lineHeight: 1.5 }}>{h.cotw.summary}</p><div><button className="ah-btn" onClick={() => setOpen(h.cotw.call_id)}>Listen</button></div></section>}
        <section className="ah-card" style={{ flex: '1 1 300px' }}><h2>{staff ? 'Kudos' : 'Kudos for you'}</h2>{h.kudos.length ? h.kudos.map((k, i) => <div key={i} className="ah-tile"><p style={{ fontSize: 14.5, lineHeight: 1.5 }}>“{k.body}”</p><p className="ah-soft">{k.by}, {stamp(k.at)}</p></div>) : <p className="ah-soft">Kudos from your coach show up here.</p>}</section>
      </div>
    </>)
}

const HIDE = new Set(['qa_score', 'auto_fail', 'graded_calls'])   // these come from the old score sheet
function Scorecard({ profile }) {
  const { data: d, err } = useRead('ah_scorecard', { p_profile: profile || null })
  if (err) return <Bad>{err}</Bad>
  if (!d) return <div className="ah-skel" />
  const by = Object.fromEntries((d.metrics || []).map(m => [m.key, m]))
  const extra = (d.cards || []).flatMap(c => (c.metrics || []).filter(m => !HIDE.has(m.key) && !/^(step|section):/.test(m.key) && by[m.key]).map(m => { const x = metaOf(by[m.key], m), v = c.values?.[valKey(m)]; return v == null ? null : { k: c.name + m.key, l: x.label, d: x.description, v: fmtMetric(x, v), g: m.goal == null || m.goal === '' ? '' : `Goal: ${fmtGoal(x, m.goal)}`, hit: metGoal(x, v, m.goal) } }).filter(Boolean))
  const top = Math.max(...d.weeks.map(w => w.avg), 1)
  return (
    <>
      <h1>My scorecard</h1>
      <section style={{ background: '#0B3542', color: '#fff', borderRadius: 16, padding: '22px 26px', display: 'flex', flexWrap: 'wrap', gap: '18px 46px' }}>
        <div><div style={{ fontSize: 14, color: '#A9D3DE' }}>Rank</div><b style={{ fontSize: 25 }}>{d.rank ? `${d.rank} of ${d.of}` : 'Not ranked yet'}</b></div>
        {d.tier && <div><div style={{ fontSize: 14, color: '#A9D3DE' }}>Tier</div><b style={{ fontSize: 25 }}>{d.tier}</b></div>}
        {d.release && <div style={{ flex: '1 1 260px' }}><div style={{ fontSize: 14, color: '#A9D3DE' }}>Schedule</div><b style={{ fontSize: 16, lineHeight: 1.5 }}>{d.release}</b></div>}
      </section>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 14 }}>
        <div className="ah-card" style={{ gap: 4 }}><p className="ah-soft">Quality<Tip>The average score of your calls in the last 30 days, on the new score sheet. Rank and tier still use the old sheet for now.</Tip></p><b style={{ fontSize: 28 }}>{pc(d.avg)}</b><p className="ah-soft">{d.n} calls</p></div>
        <div className="ah-card" style={{ gap: 4 }}><p className="ah-soft">Booked<Tip>Calls where the customer could have booked, and did. Last 30 days.</Tip></p><b style={{ fontSize: 28 }}>{d.decided ? pc((100 * d.booked) / d.decided) : '–'}</b><p className="ah-soft">{d.booked} of {d.decided} chances</p></div>
        {extra.map(x => <div key={x.k} className="ah-card" style={{ gap: 4 }}><p className="ah-soft">{x.l}{x.d && <Tip>{x.d}</Tip>}</p><b style={{ fontSize: 28 }}>{x.v}</b><p className={x.hit ? 'ah-gt' : 'ah-soft'} style={{ fontSize: 14 }}>{x.hit ? 'Goal met' : x.g}</p></div>)}
      </div>
      {d.steps.length > 0 && <section className="ah-card"><div><h2>How often you did each step</h2><p className="ah-soft">Your last 30 days, lowest first.</p></div>{d.steps.map(s => { const v = (100 * s.yes) / s.of; return <div key={s.key}><div className="ah-split" style={{ fontSize: 14, marginBottom: 6, flexWrap: 'nowrap' }}><span>{s.label}{s.help && <Tip>{s.help}</Tip>}</span><b style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{pc(v)} <span className="ah-soft" style={{ fontWeight: 400 }}>({s.yes} of {s.of})</span></b></div><Bar v={v} color={v < 75 ? '#D9731A' : undefined} /></div> })}</section>}
      {d.weeks.length > 1 && <section className="ah-card"><h2>Your score by week</h2><div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', maxWidth: 520 }}>{d.weeks.map(w => <div key={w.week} style={{ flex: 1, textAlign: 'center', fontSize: 13 }}><b>{pc(w.avg)}</b><div style={{ height: (110 * w.avg) / top, background: '#0089A6', borderRadius: '6px 6px 2px 2px', margin: '6px auto', maxWidth: 48 }} /><span className="ah-soft" style={{ fontSize: 13 }}>{day(w.week)}</span></div>)}</div></section>}
    </>)
}

function Calls({ profile, staff }) {
  const loc = useLocation()
  const [days, setDays] = useState(30), [show, setShow] = useState('all'), [open, setOpen] = useState(() => new URLSearchParams(loc.search).get('call')), [max, setMax] = useState(50), [tick, setTick] = useState(0)
  const { data, err } = useRead('ah_calls', { p_profile: profile || null, p_days: days }, tick)
  const rows = (data || []).filter(c => show === 'all' || (show === 'low' ? c.score < 80 : show === 'booked' ? c.booked : c.look))
  return (
    <>
      <div><h1>My calls</h1><p className="ah-soft" style={{ marginTop: 4 }}>Every scored call. Open one to hear it and see why it scored that way.</p></div>
      <div className="ah-line"><label className="f" style={{ flexDirection: 'row', alignItems: 'center' }}>Show<select value={show} onChange={e => { setShow(e.target.value); setMax(50) }}><option value="all">All calls</option><option value="low">Under 80%</option><option value="booked">Booked</option><option value="look">Second look asked for</option></select></label><select aria-label="Dates" value={days} onChange={e => setDays(+e.target.value)}>{[7, 14, 30, 60, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}</select></div>
      {open && <CallCard key={open} id={open} profile={profile} staff={staff} onClose={() => setOpen(null)} onAsked={() => setTick(t => t + 1)} />}
      <Bad>{err}</Bad>
      {!data && !err ? <div className="ah-skel" /> : rows.length === 0 ? <div className="ah-card"><p className="ah-soft">No calls match.</p></div> :
        <div className="ah-card ah-scroll" style={{ padding: '6px 8px' }}><table className="ah-table"><thead><tr><th>When</th><th>Call</th><th>Result</th><th>Score</th><th aria-label="Open" /></tr></thead><tbody>
          {rows.slice(0, max).map(c => <tr key={c.call_id}><td style={{ whiteSpace: 'nowrap' }}>{day(c.date)}{c.time ? `, ${clock(c.time)}` : ''}</td><td>{brandOf(c)}</td><td>{c.outcome}</td><td><b className={tone(c.score)}>{pc(c.score)}</b></td><td style={{ textAlign: 'right' }}><button className="ah-ghost" onClick={() => setOpen(c.call_id)}>Open</button></td></tr>)}
        </tbody></table></div>}
      {rows.length > max && <div><button className="ah-ghost" onClick={() => setMax(m => m + 50)}>Show 50 more</button></div>}
    </>)
}

function Sessions({ profile, staff }) {
  const nav = useNavigate()
  const { data: d, err } = useRead('ah_sessions_list', { p_profile: profile || null })
  if (err) return <Bad>{err}</Bad>
  if (!d) return <div className="ah-skel" />
  return (
    <>
      <h1>Coaching sessions</h1>
      {d.next.length ? d.next.map((s, i) => <section key={i} className="ah-card" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}><div style={{ flex: '1 1 260px' }}><h2>{day(s.date, { weekday: 'long', month: 'long', day: 'numeric' })} at {clock(s.start)} ET{s.with ? ` with ${first(s.with)}` : ''}</h2>{s.topic && <p className="ah-soft">{s.topic}</p>}</div>{s.url && <a className="ah-btn" style={{ display: 'inline-flex', alignItems: 'center' }} href={s.url} target="_blank" rel="noopener noreferrer">Join</a>}{!staff && <button className="ah-ghost" onClick={() => nav('/coaching')}>Change it</button>}</section>)
        : <section className="ah-card"><h2>No session booked</h2><p className="ah-soft">{d.coach ? `Your coach is ${d.coach}.` : 'Your coach isn’t set yet. Ask the Opsis CX Support team.'}</p>{!staff && d.coach && <div><button className="ah-btn" onClick={() => nav('/coaching')}>Book a session</button></div>}</section>}
      <section className="ah-card"><h2>Past sessions</h2>{d.notes.length ? d.notes.map(n => <div key={n.id} style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 14 }}><b style={{ fontWeight: 600, fontSize: 15 }}>{day(n.date, { month: 'long', day: 'numeric' })} with {n.with}</b><p className="ah-soft" style={{ whiteSpace: 'pre-wrap' }}>{n.worked_on}</p>{n.agreed_to && <p style={{ fontSize: 14, marginTop: 6 }}><b>You agreed to:</b> {n.agreed_to}</p>}</div>) : <p className="ah-soft">Notes from your coach show up here after you meet.</p>}</section>
    </>)
}

function Wins({ profile }) {
  const { data: h, err } = useRead('ah_home', { p_profile: profile || null })
  if (err) return <Bad>{err}</Bad>
  if (!h) return <div className="ah-skel" />
  return (
    <>
      <h1>My wins</h1>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14 }}>
        <div className="ah-card" style={{ gap: 4 }}><p className="ah-soft">Averaging 80 or better</p><b style={{ fontSize: 24 }}>{h.streak} day{h.streak === 1 ? '' : 's'} in a row</b><p className="ah-soft">Your best is {h.best_streak}</p></div>
        <div className="ah-card" style={{ gap: 4 }}><p className="ah-soft">Best week</p><b style={{ fontSize: 24 }}>{pc(h.best_week?.avg)}</b><p className="ah-soft">{h.best_week ? `Week of ${day(h.best_week.week)}` : 'Needs 3 scored calls in a week'}</p></div>
        <div className="ah-card" style={{ gap: 4 }}><p className="ah-soft">Best call</p><b style={{ fontSize: 24 }}>{pc(h.best_call?.score)}</b><p className="ah-soft">{h.best_call ? `${brandOf(h.best_call)}, ${day(h.best_call.date)}` : ''}</p></div>
      </div>
      <section className="ah-card"><div><h2>All badges</h2><p className="ah-soft">Badges count your last 30 days, so keep earning them.</p></div><Badges list={h.badges} how size={84} /></section>
    </>)
}
const View = { '': Home, scorecard: Scorecard, calls: Calls, sessions: Sessions, wins: Wins }

export default function AgentHub() {
  const acc = useAgentHub(), nav = useNavigate(), loc = useLocation()
  const page = loc.pathname.replace(/^\/my-coaching\/?/, '').replace(/\/+$/, '')
  useEffect(() => { document.querySelector('.main')?.scrollTo?.(0, 0) }, [page])
  if (!acc) return <div className="ah"><style>{CSS}</style><div className="ah-skel" /></div>
  if (!acc.mine) return <div className="ah"><style>{CSS}</style><div className="ah-card"><h2>My coaching isn’t turned on for you yet</h2><p className="ah-soft">Your scorecard is still under My scorecard.</p></div></div>
  const P = View[page] || Home
  return <div className="ah"><style>{CSS}</style><P go={(p) => nav('/my-coaching' + (p ? '/' + p : ''))} /></div>
}

// ---------- coaches ----------
export function AgentHubTeam() {
  const acc = useAgentHub()
  const [tick, setTick] = useState(0), [who, setWho] = useState(null), [page, setPage] = useState(''), [form, setForm] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [look, setLook] = useState(null)
  const { data: d, err } = useRead('ah_team', {}, tick)
  const run = useCallback(async (fn, args, done) => { setBusy(true); setMsg(''); try { await call(fn, args); setTick(t => t + 1); refreshAgentHub(); done?.() } catch (e) { setMsg(e.message) } setBusy(false) }, [])
  const wrap = (x) => <div className="ah"><style>{CSS}</style>{x}</div>
  if (acc && !acc.staff) return wrap(<div className="ah-card"><p className="ah-soft">This page isn’t part of your access.</p></div>)
  if (who) {
    const P = View[page]
    return wrap(<><div className="ah-line"><button className="ah-ghost" onClick={() => { setWho(null); setPage('') }}>Back to the team</button><span className="ah-soft">What {first(who.name)} sees{who.on ? '' : ' once it’s turned on'}</span></div>
      <div className="ah-tabs" role="navigation" aria-label="Pages">{PAGES.map(([k, l]) => <button key={k} aria-current={page === k ? 'page' : undefined} onClick={() => setPage(k)}>{l}</button>)}</div>
      <P key={who.id + page} profile={who.id} staff go={setPage} /></>)
  }
  if (err) return wrap(<Bad>{err}</Bad>)
  if (!d) return wrap(<div className="ah-skel" />)
  const label = Object.fromEntries((d.sheet || []).map(s => [s.key, s.label])), off = d.agents.filter(a => !a.on)
  return wrap(
    <>
      <div className="ah-split"><div><h1>Agent coaching hub</h1><p className="ah-soft" style={{ marginTop: 4 }}>Agents see their own scores, calls, badges and coaching. Open a name to see it the way they do.</p></div>{d.can_switch && off.length > 0 && <button className="ah-btn" disabled={busy} onClick={() => { if (window.confirm(`Turn the hub on for ${off.length} agent${off.length === 1 ? '' : 's'}? They’ll see their new scores right away.`)) run('ah_set_on', { p_profiles: off.map(a => a.id), p_on: true }) }}>Turn on for everyone</button>}</div>
      <Bad>{msg}</Bad>
      {d.looks.length > 0 && <section className="ah-card"><h2>Second looks to answer ({d.looks.length})</h2>{d.looks.map(l => <div key={l.id} style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}><p style={{ fontSize: 14.5 }}><b>{l.agent}:</b> {l.note}</p>{look?.id === l.id ? <><CallCard id={l.call_id} profile={l.profile} staff onClose={() => setLook(null)} /><label className="f">Your answer to {first(l.agent)}<textarea value={look.reply} onChange={e => setLook({ ...look, reply: e.target.value })} /></label><div><button className="ah-btn" disabled={busy || look.reply.trim().length < 3} onClick={() => run('ah_second_look_reply', { p_id: l.id, p_reply: look.reply }, () => setLook(null))}>Send answer</button></div></> : <div><button className="ah-ghost" onClick={() => setLook({ id: l.id, reply: '' })}>Open and answer</button></div>}</div>)}</section>}
      <div className="ah-card ah-scroll" style={{ padding: '6px 8px' }}><table className="ah-table"><thead><tr><th>Agent</th><th>Last 30 days</th><th>This week</th><th>Focus</th><th>Hub</th><th aria-label="Actions" /></tr></thead><tbody>
        {d.agents.map(a => <tr key={a.id}><td><button className="ah-ghost" onClick={() => setWho(a)}>{a.name}</button></td><td><b>{pc(a.avg)}</b> <span className="ah-soft">{a.n} calls</span></td><td>{pc(a.week)}</td><td>{a.focus ? label[a.focus] || a.focus : <span className="ah-soft">Picked automatically</span>}</td>
          <td>{d.can_switch ? <label className="ah-line" style={{ cursor: 'pointer', flexWrap: 'nowrap' }}><input type="checkbox" checked={a.on} disabled={busy} onChange={e => run('ah_set_on', { p_profiles: [a.id], p_on: e.target.checked })} />{a.on ? 'On' : 'Off'}</label> : a.on ? 'On' : 'Off'}</td>
          <td style={{ textAlign: 'right' }}><button className="ah-ghost" onClick={() => setForm({ a, kind: 'focus', step: a.focus || '', text: '', date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), agreed: '' })}>Coach</button></td></tr>)}
      </tbody></table></div>
      {form && <section className="ah-card"><div className="ah-split"><h2>Coach {form.a.name}</h2><button className="ah-ghost" onClick={() => setForm(null)}>Close</button></div>
        <div className="ah-tabs">{[['focus', 'Set their focus'], ['kudos', 'Give kudos'], ['note', 'Add session notes']].map(([k, l]) => <button key={k} aria-current={form.kind === k ? 'page' : undefined} onClick={() => setForm({ ...form, kind: k, text: '' })}>{l}</button>)}</div>
        {form.kind === 'focus' && <><label className="f">Step to work on<select value={form.step} onChange={e => setForm({ ...form, step: e.target.value })}><option value="">Pick automatically each week</option>{d.sheet.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>{form.step && <label className="f">Your tip (optional)<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label>}<div><button className="ah-btn" disabled={busy} onClick={() => run('ah_set_focus', { p_profile: form.a.id, p_step: form.step || null, p_note: form.text }, () => setForm(null))}>Save focus</button></div></>}
        {form.kind === 'kudos' && <><label className="f">Kudos<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label><div><button className="ah-btn" disabled={busy || form.text.trim().length < 3} onClick={() => run('ah_give_kudos', { p_profile: form.a.id, p_body: form.text }, () => setForm(null))}>Send kudos</button></div></>}
        {form.kind === 'note' && <><label className="f">Day you met<input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} style={{ alignSelf: 'flex-start' }} /></label><label className="f">What you worked on<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label><label className="f">What they agreed to<textarea value={form.agreed} onChange={e => setForm({ ...form, agreed: e.target.value })} /></label><p className="ah-soft">{first(form.a.name)} can read these notes.</p><div><button className="ah-btn" disabled={busy || form.text.trim().length < 3} onClick={() => run('ah_add_note', { p_profile: form.a.id, p_date: form.date, p_worked: form.text, p_agreed: form.agreed }, () => setForm(null))}>Save notes</button></div></>}
      </section>}
    </>)
}
