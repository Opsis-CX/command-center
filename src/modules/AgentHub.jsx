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

const PAGES = [['', 'Home'], ['scorecard', 'My scorecard'], ['calls', 'My calls'], ['sessions', 'Coaching sessions'], ['practice', 'Practice calls'], ['redo', 'Redo calls'], ['ask', 'Ask my coach'], ['wins', 'My wins']]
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
.ah-tile{background:var(--canvas);border-radius:12px;padding:12px 14px}.ah-tile>b{font-size:20px}
.ah-good{background:light-dark(#E5F6EE,#12352a)}.ah-grow{background:light-dark(#FFF1DC,#3a2c12)}
.ah-gt{color:light-dark(#0B5A3C,#7fe0b5)}.ah-wt{color:light-dark(#7A4B00,#f0c06a)}.ah-lt{color:light-dark(#A02A17,#ff9c8a)}
.ah-pick{flex:1 1 270px;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:8px;min-width:0}
.ah-badges{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:18px 8px}
.ah-badges>button{border:1px solid transparent;background:none;color:inherit;font:inherit;border-radius:12px;padding:8px 4px;cursor:pointer;text-align:center;font-size:13.5px;line-height:1.35}.ah-badges>button:hover,.ah-badges>button[aria-expanded=true]{border-color:var(--line);background:var(--canvas)}.ah-badges>button:focus-visible{outline:3px solid #13D9E8}
.ah-roster{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:14px}
.ah-who{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:12px;border-radius:10px}.ah-who:hover b.nm{text-decoration:underline}.ah-who:focus-visible{outline:3px solid #13D9E8;outline-offset:4px}
.ah-av{width:40px;height:40px;border-radius:99px;background:#00677D;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:600;font-size:14px;flex:none}
.ah-badges b{font-weight:600;display:block}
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
let medalId = 0
function Medal({ b, size = 64 }) {
  const [id] = useState(() => 'ahm' + (++medalId))
  const [kind, m, d, icon] = LOOK[b.key] || LOOK.closer, on = !!b.at, mid = on ? m : '#C3CFD4', dark = on ? d : '#8C9EA5'
  return (
    <svg width={size} height={size * 1.12} viewBox="0 0 100 112" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".42" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>
      <path d="M32 66L22 108L36 100L44 110L50 70Z" fill={dark} /><path d="M68 66L78 108L64 100L56 110L50 70Z" fill={mid} />
      <path d={shape(kind, 44)} fill={dark} /><path d={shape(kind, 39)} fill={mid} /><path d={shape(kind, 39)} fill={`url(#${id})`} /><circle cx="50" cy="47" r="23" fill={dark} opacity=".32" /><circle cx="50" cy="47" r="23" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="2" />
      <g transform="translate(35 32) scale(1.25)" fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></g>
      {!on && <g transform="translate(66 64)"><circle r="12" fill="#fff" stroke="#C3CFD4" strokeWidth="2" /><path d="M-4.5 -1h9v7h-9zM-2.8 -1v-2.6a2.8 2.8 0 0 1 5.6 0V-1" fill="none" stroke="#5F7178" strokeWidth="1.8" strokeLinejoin="round" /></g>}
    </svg>)
}
// Click a badge to hear the calls that earned it, or the ones counting toward it.
function Badges({ list, how, size, profile, staff }) {
  const [k, setK] = useState(null)
  const b = list.find(x => x.key === k)
  return (
    <>
      <div className="ah-badges">{list.map(x => (
        <button key={x.key} aria-expanded={k === x.key} onClick={() => setK(k === x.key ? null : x.key)}><Medal b={x} size={size} /><b style={x.at ? {} : { color: 'var(--ink-soft)' }}>{x.name}</b>{how && <span className="ah-soft" style={{ fontSize: 13.5, display: 'block' }}>{x.how}</span>}
          <span className={x.at ? 'ah-gt' : 'ah-soft'} style={{ fontSize: 13, display: 'block' }}>{x.at ? `Earned ${day(x.at)}` : x.need ? `${x.have} of ${x.need}` : 'Not yet'}</span></button>))}</div>
      {b && <BadgeCalls key={b.key} b={b} profile={profile} staff={staff} onClose={() => setK(null)} />}
    </>)
}
function BadgeCalls({ b, profile, staff, onClose }) {
  const { data, err } = useRead('ah_badge_calls', { p_key: b.key, p_profile: profile || null })
  const [open, setOpen] = useState(null), [max, setMax] = useState(15)
  return (
    <div className="ah-tile" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}>
      <div className="ah-split"><div><b style={{ fontSize: 16 }}>{b.name}</b><p className="ah-soft">{b.how}. {b.at ? 'These calls earned it.' : 'These calls count so far.'}</p></div><button className="ah-ghost" onClick={onClose}>Close</button></div>
      <Bad>{err}</Bad>
      {!data && !err && <p className="ah-soft">Finding the calls…</p>}
      {data?.length === 0 && <p className="ah-soft">{b.at ? 'Those calls aren’t available anymore.' : 'No calls count toward this one yet.'}</p>}
      {(data || []).slice(0, max).map(c => <React.Fragment key={c.call_id}><div className="ah-split" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}><span style={{ fontSize: 14 }}><b className={tone(c.score)}>{pc(c.score)}</b>&nbsp; {brandOf(c)}, {day(c.date)}{c.time ? ` at ${clock(c.time)}` : ''}. {c.outcome}</span><button className="ah-ghost" aria-expanded={open === c.call_id} onClick={() => setOpen(open === c.call_id ? null : c.call_id)}>{open === c.call_id ? 'Close' : 'Listen'}</button></div>{open === c.call_id && <CallCard id={c.call_id} profile={profile} staff={staff} onClose={() => setOpen(null)} />}</React.Fragment>)}
      {data?.length > max && <div><button className="ah-ghost" onClick={() => setMax(m => m + 15)}>Show more</button></div>}
    </div>)
}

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
  const acc = useAgentHub()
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
      {h.redo > 0 && acc?.practice && <div style={{ background: 'light-dark(#DDF7FA,#0f3d47)', border: '1px solid light-dark(#9ADFE8,#1f6472)', borderRadius: 16, padding: '16px 22px' }} className="ah-split"><div style={{ flex: '1 1 260px' }}><b style={{ fontWeight: 600, fontSize: 16 }}>You have {h.redo} redo{h.redo === 1 ? '' : 's'} waiting</b><p style={{ fontSize: 14, marginTop: 2 }}>Take the call again and see how much your score changes.</p></div><button className="ah-btn" onClick={() => go('redo')}>Start a redo</button></div>}
      <div className="ah-row">
        {f ? <section className="ah-focus">
          <div className="m">{f.by ? `Your focus, set by ${first(f.by)}` : 'Your focus this week'}</div>
          <h2 style={{ fontSize: 24 }}>{say ? say[0] : f.label}</h2>
          <div className="q">{f.note || (say ? (['fees', 'documentation'].includes(f.step) ? say[1] : `Try saying: “${say[1]}”`) : f.help)}</div>
          {f.of > 0 ? <div><div className="ah-split" style={{ fontSize: 14, marginBottom: 8 }}><span>Done on {f.done} of {f.of} calls this week</span><span className="m">Goal: 8 out of 10</span></div><Bar v={(100 * f.done) / f.of} /></div> : <div className="m">No scored calls yet this week.</div>}
          <div className="ah-line"><button className="ah-ghost" disabled={ex === 'busy'} onClick={example}>{ex === 'busy' ? 'Finding one…' : 'Hear a great example'}</button><button className="ah-ghost" onClick={() => go('ask')}>Ask how to do this</button>{ex && ex !== 'busy' && <span className="m">{ex}</span>}</div>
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
      <section className="ah-card"><div className="ah-split"><div><h2>Badges: {got} of {h.badges.length} earned in the last 30 days</h2><p className="ah-soft">Click a badge to hear the calls behind it.</p></div><button className="ah-ghost" onClick={() => go('wins')}>How to earn them</button></div><Badges list={h.badges} profile={profile} staff={staff} />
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

function Calls({ profile, staff, go }) {
  const loc = useLocation(), acc = useAgentHub()
  const canRedo = (c) => c.score < 80 && (staff || acc?.practice)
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
          {rows.slice(0, max).map(c => <tr key={c.call_id}><td style={{ whiteSpace: 'nowrap' }}>{day(c.date)}{c.time ? `, ${clock(c.time)}` : ''}</td><td>{brandOf(c)}</td><td>{c.outcome}</td><td><b className={tone(c.score)}>{pc(c.score)}</b></td><td><div className="ah-line" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>{canRedo(c) && <button className="ah-btn" style={{ whiteSpace: 'nowrap' }} onClick={() => go('redo', { redo: c.call_id })}>Redo this call</button>}<button className="ah-ghost" onClick={() => setOpen(c.call_id)}>Open</button></div></td></tr>)}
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

function Wins({ profile, staff }) {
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
      <section className="ah-card"><div><h2>All badges</h2><p className="ah-soft">Badges count your last 30 days, so keep earning them. Click one to hear the calls behind it.</p></div><Badges list={h.badges} how size={84} profile={profile} staff={staff} /></section>
    </>)
}

// ---------- practice + redo: a live call with an AI customer ----------
async function fn(body) {
  const { data, error } = await supabase.functions.invoke('agent-hub', { body })
  if (error) { let m = ''; try { m = (await error.context.json()).error } catch { /* no message */ } throw new Error(m || 'That didn’t work. Try again in a minute.') }
  return data
}
let sdk = null
const loadSdk = () => (sdk = sdk || import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@elevenlabs/client@1.35.0/+esm').catch(e => { sdk = null; throw e }))
const LEVEL = { 1: 'Easy', 2: 'Medium', 3: 'Hard' }

function LiveCall({ what, onDone, onStop }) {
  const [st, setSt] = useState('getting'), [err, setErr] = useState(''), [lines, setLines] = useState([]), [secs, setSecs] = useState(0), [info, setInfo] = useState(null), [talking, setTalking] = useState(false)
  const R = useRef({ alive: true })
  const finish = useCallback(async () => {
    const L = R.current; if (L.ended) return; L.ended = true; clearInterval(L.timer); setSt('scoring')
    let cid = null; try { cid = L.conv?.getId?.() } catch { /* never connected */ }
    if (!cid) { setErr('The call ended before it connected. Check your microphone and try again.'); setSt('error'); return }
    try {
      for (let i = 0; i < 12; i++) {
        const d = await fn({ op: 'finish', session_id: L.sid, conversation_id: cid }); if (!L.alive) return
        if (d.status === 'scored') { cache.clear(); onDone(d.session_id); return }
        if (d.status === 'failed') throw new Error(d.error)
        await new Promise(x => setTimeout(x, 3000))
      }
      throw new Error('Scoring is taking a while. Your call will show under Past calls when it’s ready.')
    } catch (e) { if (L.alive) { setErr(e.message); setSt('error') } }
  }, [onDone])
  useEffect(() => {
    const L = R.current = { alive: true }
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use the microphone here. Try Chrome or Edge.')
        let mic; try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { throw new Error('Turn on your microphone for this site, then try again.') }
        mic.getTracks().forEach(t => t.stop()); if (!L.alive) return
        const S = await loadSdk(), d = await fn({ op: 'start', ...what }); if (!L.alive) return
        L.sid = d.session_id; L.S = S; L.d = d; setInfo(d); setSt('ready')
      } catch (e) { if (L.alive) { setErr(e.message || 'The call couldn’t start.'); setSt('error') } }
    })()
    return () => { L.alive = false; clearInterval(L.timer); if (!L.ended) { L.ended = true; L.conv?.endSession?.() } }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function connect() {
    const L = R.current; setSt('connecting')
    try {
      L.conv = await L.S.Conversation.startSession({ signedUrl: L.d.signed_url, connectionType: 'websocket', dynamicVariables: L.d.dynamic_variables,
        onConnect: () => { L.t0 = Date.now(); setSt('live'); L.timer = setInterval(() => { const n = Math.round((Date.now() - L.t0) / 1000); setSecs(n); if (n >= 295) L.conv?.endSession?.() }, 1000) },
        onMessage: (m) => { const t = m?.message || m?.text; if (t) setLines(x => [...x, { me: (m.source || m.role) === 'user', t }]) },
        onModeChange: (m) => setTalking((m?.mode || m) === 'speaking'), onError: (e) => console.warn('practice', e), onDisconnect: () => { if (L.alive) finish() } })
      if (!L.alive) L.conv.endSession?.()
    } catch { if (L.alive) { setErr('The call couldn’t connect. Try again.'); setSt('error') } }
  }
  return (
    <section className="ah-card">
      <div className="ah-split"><div><h2>{info?.title || 'Getting your call ready…'}</h2>{info && <p className="ah-soft">{info.brand}. {info.outbound ? 'You’re calling them.' : 'They’re calling in.'}</p>}</div>{st === 'live' && <b style={{ fontSize: 20 }}>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</b>}</div>
      {st === 'getting' && <p className="ah-soft">This takes a few seconds. Say yes if your browser asks to use the microphone.</p>}
      {st === 'ready' && <><p style={{ fontSize: 15 }}>{info.outbound ? 'When they pick up, greet them and say why you’re calling.' : 'Answer the way you would on a real call. You speak first.'} Use your headset.</p><div className="ah-line"><button className="ah-btn" onClick={connect}>{info.outbound ? 'Call them' : 'Answer'}</button><button className="ah-ghost" onClick={onStop}>Not now</button></div></>}
      {st === 'connecting' && <p className="ah-soft">Connecting…</p>}
      {st === 'live' && <><p className="ah-soft" aria-live="polite">{talking ? 'The customer is talking.' : 'Your turn. They’re listening.'}</p><div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{lines.slice(-8).map((l, i) => <div key={i} className="ah-tile" style={{ alignSelf: l.me ? 'flex-end' : 'flex-start', maxWidth: '82%', fontSize: 14.5, lineHeight: 1.5, ...(l.me ? { background: '#00677D', color: '#fff' } : {}) }}>{l.t}</div>)}</div><div><button className="ah-btn" style={{ background: '#A02A17' }} onClick={() => R.current.conv?.endSession?.()}>End call</button></div></>}
      {st === 'scoring' && <p className="ah-soft" role="status">Nice work. Scoring your call…</p>}
      {st === 'error' && <><Bad>{err}</Bad><div><button className="ah-ghost" onClick={onStop}>Back</button></div></>}
    </section>)
}
function Result({ id, onClose, again }) {
  const { data: d, err } = useRead('ah_practice_result', { p_session: id })
  if (err) return <div className="ah-card"><Bad>{err}</Bad><div><button className="ah-ghost" onClick={onClose}>Back</button></div></div>
  if (!d) return <div className="ah-skel" />
  const b = d.debrief || {}
  return (
    <section className="ah-card">
      <div className="ah-split"><div><h2>{d.title}</h2><p className="ah-soft">{d.brand}. {d.booked ? 'Booked.' : 'Not booked.'}</p></div><div className="ah-line">{again && <button className="ah-btn" onClick={again}>Try it again</button>}<button className="ah-ghost" onClick={onClose}>Back</button></div></div>
      <div className="ah-line" style={{ gap: 34 }}>{d.was != null && <div><p className="ah-soft">Real call</p><b style={{ fontSize: 28 }}>{pc(d.was)}</b></div>}<div><p className="ah-soft">{d.was != null ? 'Your redo' : 'Your score'}</p><b className={tone(d.score)} style={{ fontSize: 28 }}>{pc(d.score)}</b></div></div>
      {b.headline && <p style={{ fontSize: 15, lineHeight: 1.55 }}>{b.headline}</p>}
      <div className="ah-row" style={{ gap: 14 }}>{[['What went well', b.went_well, 'ah-good'], ['Try next time', b.try_next, 'ah-grow']].filter(x => x[1]?.length).map(([t, l, c]) => <div key={t} className={'ah-pick ' + c}><b style={{ fontWeight: 600 }}>{t}</b>{l.map((x, i) => <p key={i} style={{ fontSize: 14, lineHeight: 1.5 }}>{x}</p>)}</div>)}</div>
      {b.say_this && <div className="ah-tile"><p className="ah-soft">Try saying</p><p style={{ fontSize: 15, lineHeight: 1.5 }}>“{b.say_this}”</p></div>}
      {(d.answers || []).filter(a => a.answer !== 'na').sort((a, x) => (a.answer === 'no' ? 0 : 1) - (x.answer === 'no' ? 0 : 1)).map(a => <div key={a.key} className="ah-ans"><b className={a.answer === 'yes' ? 'ah-gt' : 'ah-lt'} style={{ flex: '0 0 34px' }}>{a.answer === 'yes' ? 'Yes' : 'No'}</b><div><div style={{ fontSize: 14.5, fontWeight: 600 }}>{a.label}</div><p className="ah-soft">{a.why}</p></div></div>)}
      {d.transcript?.length > 0 && <details><summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Read the call</summary><div style={{ marginTop: 8 }}>{d.transcript.map((t, i) => <p key={i} style={{ fontSize: 13.5, lineHeight: 1.55, marginBottom: 4 }}><b>{t.role}:</b> {t.text}</p>)}</div></details>}
    </section>)
}
function PracticePage({ profile, staff, redo }) {
  const [tick, setTick] = useState(0), loc = useLocation(), nav = useNavigate(), asked = redo ? loc.state?.redo : null, [live, setLive] = useState(asked ? { what: { call_id: asked }, k: 1 } : null), [res, setRes] = useState(null), [real, setReal] = useState(null)
  const { data: d, err } = useRead('ah_practice', { p_profile: profile || null }, tick)
  useEffect(() => { if (asked) nav(loc.pathname, { replace: true, state: null }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const done = useCallback((id) => { setLive(l => { setRes({ id, what: l?.what }); return null }); setTick(t => t + 1) }, [])
  const go = (what) => { setRes(null); setReal(null); setLive({ what, k: Date.now() }) }
  const top = <div><h1>{redo ? 'Redo calls' : 'Practice calls'}</h1><p className="ah-soft" style={{ marginTop: 4 }}>{redo ? 'Take a call under 80% again. The AI plays the same customer, with a different name.' : 'Take a 1 to 3 minute call with an AI customer. You get a score and tips right after.'} It never changes your scorecard.</p></div>
  if (err) return <>{top}<Bad>{err}</Bad></>
  if (!d) return <>{top}<div className="ah-skel" /></>
  if (!d.on && !staff) return <>{top}<div className="ah-card"><p className="ah-soft">Practice calls aren’t turned on yet.</p></div></>
  if (live) return <>{top}<LiveCall key={live.k} what={live.what} onDone={done} onStop={() => setLive(null)} /></>
  const past = d.history.filter(h => (h.kind === 'redo') === !!redo)
  return (
    <>
      {top}
      {staff && <p className="ah-soft">You can try these yourself. Your own tries don’t show on the agent’s page, but they do count toward the monthly limit.</p>}
      {d.full && <div className="ah-card"><p>The team has used all of this month’s practice calls. They start again on the 1st.</p></div>}
      {res && <Result id={res.id} onClose={() => setRes(null)} again={res.what && !d.full ? () => go(res.what) : null} />}
      {real && <CallCard id={real} profile={profile} staff={staff} onClose={() => setReal(null)} />}
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill,minmax(${redo ? 300 : 260}px,1fr))`, gap: 16 }}>
        {redo ? d.redo.map(c => <section key={c.call_id} className="ah-card" style={{ gap: 10 }}><div className="ah-split"><h2>{brandOf(c)}</h2><b className={tone(c.score)}>{pc(c.score)}</b></div><p className="ah-soft">{day(c.date)}. {c.outcome}</p><p style={{ fontSize: 14, lineHeight: 1.5, flex: 1 }}>{c.coaching}</p>{c.redone != null && <p className="ah-gt" style={{ fontSize: 14, fontWeight: 600 }}>Your best redo: {pc(c.redone)}</p>}<div className="ah-line"><button className="ah-btn" disabled={d.full} onClick={() => go({ call_id: c.call_id })}>{c.redone != null ? 'Redo again' : 'Start redo'}</button><button className="ah-ghost" onClick={() => setReal(c.call_id)}>Real call</button></div></section>)
          : d.library.map(s => <section key={s.id} className="ah-card" style={{ gap: 10 }}><div className="ah-soft" style={{ fontWeight: 600 }}>{LEVEL[s.level]}, {s.brand}</div><h2>{s.title}</h2><p className="ah-soft" style={{ flex: 1 }}>{s.blurb}</p>{s.best != null && <p className="ah-gt" style={{ fontSize: 14, fontWeight: 600 }}>Your best: {pc(s.best)}</p>}<div><button className="ah-btn" disabled={d.full} onClick={() => go({ scenario_id: s.id })}>Start call</button></div></section>)}
      </div>
      {redo && !d.redo.length && <div className="ah-card"><p>Nothing to redo. None of your calls from the last two weeks scored under 80%.</p></div>}
      {past.length > 0 && <div className="ah-card ah-scroll" style={{ padding: '6px 8px' }}><table className="ah-table"><thead><tr><th>Past calls</th><th>When</th>{redo && <th>Real call</th>}<th>Score</th><th aria-label="Open" /></tr></thead><tbody>{past.map(h => <tr key={h.id}><td>{h.title}</td><td style={{ whiteSpace: 'nowrap' }}>{stamp(h.at)}</td>{redo && <td>{pc(h.was)}</td>}<td><b className={tone(h.score)}>{pc(h.score)}</b></td><td style={{ textAlign: 'right' }}><button className="ah-ghost" onClick={() => { setRes({ id: h.id }); document.querySelector('.main')?.scrollTo?.(0, 0) }}>Open</button></td></tr>)}</tbody></table></div>}
    </>)
}
const Practice = (p) => <PracticePage {...p} />
const Redo = (p) => <PracticePage {...p} redo />

function Ask({ profile, staff }) {
  const { data: d, err } = useRead('ah_chat_list', { p_profile: profile || null })
  const [mine, setMine] = useState([]), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState('')
  const end = useRef(null)
  const items = [...(d?.items || []), ...mine]
  useEffect(() => { if (mine.length) end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [mine])
  async function send(text) {
    const t = text.trim(); if (t.length < 3 || busy) return
    setBusy(true); setMsg(''); setQ(''); setMine(m => [...m, { q: t }])
    try { const r = await fn({ op: 'ask', q: t, profile: profile || undefined }); setMine(m => m.map((x, i) => (i === m.length - 1 ? { ...x, a: r.a } : x))); cache.delete('ah_chat_list' + JSON.stringify({ p_profile: profile || null })) } catch (e) { setMsg(e.message); setQ(t); setMine(m => m.slice(0, -1)) }
    setBusy(false)
  }
  return (
    <>
      <div><h1>Ask my coach</h1><p className="ah-soft" style={{ marginTop: 4 }}>An AI coach that knows your calls and scores. {staff ? 'You see what they asked. Your own test questions aren’t saved.' : 'Your coach can see what you ask here.'}</p></div>
      <Bad>{err}</Bad>
      <section className="ah-card">
        {!d && !err && <p className="ah-soft">Loading…</p>}
        {items.map((x, i) => <React.Fragment key={i}><div style={{ alignSelf: 'flex-end', maxWidth: '82%', background: '#00677D', color: '#fff', borderRadius: 14, padding: '11px 15px', fontSize: 14.5, lineHeight: 1.5 }}>{x.q}</div><div className="ah-tile" style={{ alignSelf: 'flex-start', maxWidth: '88%', fontSize: 14.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{x.a || 'Thinking…'}</div></React.Fragment>)}
        <div className="ah-line">{['What should I work on most?', 'The customer wants a price first. What do I say?', 'How do I earn my next badge?'].map(t => <button key={t} className="ah-ghost" disabled={busy} onClick={() => send(t)}>{t}</button>)}</div>
        <form className="ah-line" onSubmit={e => { e.preventDefault(); send(q) }}><input ref={end} type="text" aria-label="Your question" placeholder="Ask about a call or how to handle something" maxLength={600} value={q} onChange={e => setQ(e.target.value)} style={{ flex: '1 1 260px', minWidth: 0 }} /><button className="ah-btn" disabled={busy || q.trim().length < 3}>Ask</button></form>
        <Bad>{msg}</Bad>
      </section>
    </>)
}
const View = { '': Home, scorecard: Scorecard, calls: Calls, sessions: Sessions, practice: Practice, redo: Redo, ask: Ask, wins: Wins }

export default function AgentHub() {
  const acc = useAgentHub(), nav = useNavigate(), loc = useLocation()
  const page = loc.pathname.replace(/^\/my-coaching\/?/, '').replace(/\/+$/, '')
  useEffect(() => { document.querySelector('.main')?.scrollTo?.(0, 0) }, [page])
  if (!acc) return <div className="ah"><style>{CSS}</style><div className="ah-skel" /></div>
  if (!acc.mine) return <div className="ah"><style>{CSS}</style><div className="ah-card"><h2>My coaching isn’t turned on for you yet</h2><p className="ah-soft">Your scorecard is still under My scorecard.</p></div></div>
  const P = View[page] || Home
  return <div className="ah"><style>{CSS}</style><P go={(p, state) => nav('/my-coaching' + (p ? '/' + p : ''), { state })} /></div>
}

// ---------- coaches ----------
function PracticeSettings({ d, busy, run }) {
  const [on, setOn] = useState(d.settings.practice_on), [limit, setLimit] = useState(String(d.settings.limit))
  const left = Math.max(0, d.settings.limit - d.spent)
  return (
    <section className="ah-card"><div><h2>Practice and redo calls</h2><p className="ah-soft">About ${Number(d.spent).toFixed(2)} of ${Number(d.settings.limit).toFixed(0)} used this month, so roughly {Math.floor(left / 0.25)} calls left. They stop on their own at the limit.</p></div>
      <div className="ah-line"><label className="ah-line" style={{ cursor: 'pointer' }}><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} />Agents can use them</label><label className="ah-line">Monthly limit $<input type="number" min="0" max="1000" value={limit} onChange={e => setLimit(e.target.value)} style={{ width: 100 }} /></label>
        <button className="ah-btn" disabled={busy || limit === '' || (on === d.settings.practice_on && +limit === +d.settings.limit)} onClick={() => run('ah_set_practice', { p_on: on, p_limit: +limit })}>Save</button></div></section>)
}
export function AgentHubTeam() {
  const acc = useAgentHub()
  const nav = useNavigate(), loc = useLocation()
  // /agent-coaching/<agent>/<page>. Moving between an agent's pages replaces the address, so Back always returns to the list.
  const [whoId, page = ''] = loc.pathname.replace(/^\/agent-coaching\/?/, '').split('/')
  const setPage = (p, state) => nav(`/agent-coaching/${whoId}${p ? '/' + p : ''}`, { replace: true, state })
  const [tick, setTick] = useState(0), [form, setForm] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [look, setLook] = useState(null)
  const { data: d, err } = useRead('ah_team', {}, tick)
  const run = useCallback(async (fn, args, done) => { setBusy(true); setMsg(''); try { await call(fn, args); setTick(t => t + 1); refreshAgentHub(); done?.() } catch (e) { setMsg(e.message) } setBusy(false) }, [])
  const wrap = (x) => <div className="ah"><style>{CSS}</style>{x}</div>
  if (acc && !acc.staff) return wrap(<div className="ah-card"><p className="ah-soft">This page isn’t part of your access.</p></div>)
  if (whoId) {
    const P = View[page] || Home, who = d?.agents.find(a => a.id === whoId)
    if (err) return wrap(<Bad>{err}</Bad>)
    if (!d) return wrap(<div className="ah-skel" />)
    if (!who) return wrap(<div className="ah-card"><p className="ah-soft">That agent isn’t on the list.</p><div><button className="ah-ghost" onClick={() => nav('/agent-coaching', { replace: true })}>Back to all agents</button></div></div>)
    return wrap(<><div className="ah-line"><button className="ah-ghost" onClick={() => nav('/agent-coaching', { replace: true })}>Back to all agents</button><span className="ah-soft">What {first(who.name)} sees{who.on ? '' : ' once it’s turned on'}</span></div>
      <div className="ah-tabs" role="navigation" aria-label="Pages">{PAGES.map(([k, l]) => <button key={k} aria-current={page === k ? 'page' : undefined} onClick={() => setPage(k)}>{l}</button>)}</div>
      <P key={who.id + page} profile={who.id} staff go={(p, state) => { setPage(p, state); document.querySelector('.main')?.scrollTo?.(0, 0) }} /></>)
  }
  if (err) return wrap(<Bad>{err}</Bad>)
  if (!d) return wrap(<div className="ah-skel" />)
  const label = Object.fromEntries((d.sheet || []).map(s => [s.key, s.label])), off = d.agents.filter(a => !a.on)
  return wrap(
    <>
      <div className="ah-split"><div><h1>Agent coaching hub</h1><p className="ah-soft" style={{ marginTop: 4 }}>Agents see their own scores, calls, badges and coaching. Open a name to see it the way they do.</p></div>{d.can_switch && off.length > 0 && <button className="ah-btn" disabled={busy} onClick={() => { if (window.confirm(`Turn the hub on for ${off.length} agent${off.length === 1 ? '' : 's'}? They’ll see their new scores right away.`)) run('ah_set_on', { p_profiles: off.map(a => a.id), p_on: true }) }}>Turn on for everyone</button>}</div>
      <Bad>{msg}</Bad>
      {d.looks.length > 0 && <section className="ah-card"><h2>Second looks to answer ({d.looks.length})</h2>{d.looks.map(l => <div key={l.id} style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}><p style={{ fontSize: 14.5 }}><b>{l.agent}:</b> {l.note}</p>{look?.id === l.id ? <><CallCard id={l.call_id} profile={l.profile} staff onClose={() => setLook(null)} /><label className="f">Your answer to {first(l.agent)}<textarea value={look.reply} onChange={e => setLook({ ...look, reply: e.target.value })} /></label><div><button className="ah-btn" disabled={busy || look.reply.trim().length < 3} onClick={() => run('ah_second_look_reply', { p_id: l.id, p_reply: look.reply }, () => setLook(null))}>Send answer</button></div></> : <div><button className="ah-ghost" onClick={() => setLook({ id: l.id, reply: '' })}>Open and answer</button></div>}</div>)}</section>}
      <div className="ah-roster">{d.agents.map(a => (
        <div key={a.id} className="ah-card" style={{ padding: 18 }}>
          <button className="ah-who" onClick={() => nav('/agent-coaching/' + a.id)}>
            <span className="ah-line" style={{ flexWrap: 'nowrap' }}><span className="ah-av">{a.name.split(/\s+/).map(x => x[0]).join('').slice(0, 2)}</span><span style={{ minWidth: 0 }}><b className="nm" style={{ display: 'block', fontWeight: 600, fontSize: 15.5 }}>{a.name}</b><span className="ah-soft">{a.n} scored call{a.n === 1 ? '' : 's'} in 30 days</span></span></span>
            <span className="ah-line" style={{ gap: 22 }}><span><b style={{ fontSize: 23 }}>{pc(a.week)}</b> <span className="ah-soft">this week</span></span><span><b style={{ fontSize: 23 }}>{pc(a.avg)}</b> <span className="ah-soft">30 days</span></span></span>
            <span className="ah-soft"><b style={{ color: 'var(--ink)', fontWeight: 600 }}>Focus:</b> {a.focus ? label[a.focus] || a.focus : 'picked automatically'}</span>
          </button>
          <div className="ah-split" style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12, marginTop: 'auto' }}>{d.can_switch ? <label className="ah-line" style={{ cursor: 'pointer', fontSize: 14 }}><input type="checkbox" checked={a.on} disabled={busy} onChange={e => run('ah_set_on', { p_profiles: [a.id], p_on: e.target.checked })} />{a.on ? 'Hub is on' : 'Hub is off'}</label> : <span className="ah-soft">{a.on ? 'Hub is on' : 'Hub is off'}</span>}
            <button className="ah-ghost" onClick={() => setForm({ a, kind: 'focus', step: a.focus || '', text: '', date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), agreed: '' })}>Coach</button></div>
        </div>))}</div>
      {d.can_switch && <PracticeSettings key={d.settings.practice_on + '-' + d.settings.limit} d={d} busy={busy} run={run} />}
      {form && <section className="ah-card" ref={el => { if (el && el.dataset.k !== form.a.id) { el.dataset.k = form.a.id; el.scrollIntoView({ block: 'center', behavior: 'smooth' }) } }}><div className="ah-split"><h2>Coach {form.a.name}</h2><button className="ah-ghost" onClick={() => setForm(null)}>Close</button></div>
        <div className="ah-tabs">{[['focus', 'Set their focus'], ['kudos', 'Give kudos'], ['note', 'Add session notes']].map(([k, l]) => <button key={k} aria-current={form.kind === k ? 'page' : undefined} onClick={() => setForm({ ...form, kind: k, text: '' })}>{l}</button>)}</div>
        {form.kind === 'focus' && <><label className="f">Step to work on<select value={form.step} onChange={e => setForm({ ...form, step: e.target.value })}><option value="">Pick automatically each week</option>{d.sheet.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>{form.step && <label className="f">Your tip (optional)<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label>}<div><button className="ah-btn" disabled={busy} onClick={() => run('ah_set_focus', { p_profile: form.a.id, p_step: form.step || null, p_note: form.text }, () => setForm(null))}>Save focus</button></div></>}
        {form.kind === 'kudos' && <><label className="f">Kudos<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label><div><button className="ah-btn" disabled={busy || form.text.trim().length < 3} onClick={() => run('ah_give_kudos', { p_profile: form.a.id, p_body: form.text }, () => setForm(null))}>Send kudos</button></div></>}
        {form.kind === 'note' && <><label className="f">Day you met<input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} style={{ alignSelf: 'flex-start' }} /></label><label className="f">What you worked on<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label><label className="f">What they agreed to<textarea value={form.agreed} onChange={e => setForm({ ...form, agreed: e.target.value })} /></label><p className="ah-soft">{first(form.a.name)} can read these notes.</p><div><button className="ah-btn" disabled={busy || form.text.trim().length < 3} onClick={() => run('ah_add_note', { p_profile: form.a.id, p_date: form.date, p_worked: form.text, p_agreed: form.agreed }, () => setForm(null))}>Save notes</button></div></>}
      </section>}
    </>)
}
