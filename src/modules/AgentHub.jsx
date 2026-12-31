import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAgentHub, refreshAgentHub } from '../lib/agentHub'
import { fmtMetric, fmtGoal, metGoal, metaOf, valKey } from '../lib/scorecard'

// ============================================================
// AGENT COACHING HUB — Opsis CX agents (Becky, 12/30).
// /my-coaching/...     an agent's own pages (only when the hub is on for them)
// /agent-coaching      coaches: who has it, focus, kudos, second looks, and any agent's pages as the agent sees them
// All data comes from ah_* functions in the database; an agent can only ever read their own.
// Same layout as GarageCo's Coaching Hub (12/30, Becky: every client's hub should look and feel the same). GarageCo's own
// portal keeps its code and data; this page never reads or changes either. Colors come from the hub's own settings (theme).
// ============================================================

const PAGES = [['', 'Home'], ['scorecard', 'My scorecard'], ['calls', 'My calls'], ['sessions', 'My sessions'], ['practice', 'Practice calls'], ['redo', 'Redo calls'], ['ask', 'Ask my coach'], ['wins', 'My wins']]
const TYPE = { web_out: 'web lead', web_in: 'web lead call-back', overflow: 'overflow', lsa_in: 'LSA' }
// Which client's hub is on screen. An agent gets their own; a coach gets the one they picked.
const HubCtx = createContext(null)
function useHub() { const acc = useAgentHub(), pick = useContext(HubCtx), hub = pick || acc?.hub; return acc ? { ...acc, hub, practice: hub?.practice === true } : acc }
const short = (l) => (/^[^:]{2,24}: /.test(l || '') ? l.split(':')[0] : l)
const day = (d, o) => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', o || { month: 'short', day: 'numeric' }) : '')
const stamp = (t) => (t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '')
const clock = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const pc = (v) => (v == null ? '–' : `${Math.round(v)}%`)
const brandOf = (c) => `${String(c.brand || '').replace(/^Web Leads - /i, '').replace(/[\s(-]*(inbound|outbound|overflow)\)?$/i, '')}${TYPE[c.type] ? ' ' + TYPE[c.type] : ''}`
const first = (n) => String(n || '').trim().split(/\s+/)[0]
const hello = () => { const h = +new Date().toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }

const theme = (h) => ({ '--h-side': h?.side || '#0B3542', '--h-acc': h?.accent || '#0089A6', '--h-btn': h?.button || '#00677D' })
const CSS = `
.ah{max-width:1240px;display:flex;flex-direction:column;gap:16px;font-size:14px}
.ah h1{margin:4px 0 0;font-size:26px;font-weight:600;letter-spacing:-.025em}
.ah h2{margin:0;font-size:16px;font-weight:700;letter-spacing:-.015em;line-height:1.35}
.ah p{margin:0}
.ah-cap{font-size:10.5px;font-weight:600;letter-spacing:.13em;text-transform:uppercase;color:var(--ink-soft)}
.ah-soft{color:var(--ink-soft);font-size:13px;line-height:1.5}
.ah-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:20px;display:flex;flex-direction:column;gap:14px;min-width:0}
.ah-grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.ah-row{display:flex;flex-wrap:wrap;gap:16px}
.ah-line{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.ah-split{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px}
.ah-btn,.ah-ghost{min-height:42px;border-radius:10px;font:inherit;font-size:13px;font-weight:600;padding:9px 14px;cursor:pointer;display:inline-flex;align-items:center;gap:8px}
.ah-btn{border:1px solid var(--h-btn);background:var(--h-btn);color:#fff}.ah-btn:hover{filter:brightness(.92)}.ah-btn:disabled{opacity:.55;cursor:default}
.ah-ghost{border:1px solid var(--line);background:var(--surface);color:var(--ink);font-weight:500}.ah-ghost:hover{border-color:var(--h-acc)}
.ah-more{all:unset;cursor:pointer;font-size:12.5px;font-weight:600;color:light-dark(var(--h-btn),#7fd6e6);min-height:32px;display:inline-flex;align-items:center;gap:4px}.ah-more:hover{text-decoration:underline}
.ah-btn:focus-visible,.ah-ghost:focus-visible,.ah-more:focus-visible,.ah-play:focus-visible,.ah a:focus-visible,.ah-tip:focus-visible{outline:3px solid #13D9E8;outline-offset:2px}
.ah-pill{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:600;padding:4px 9px;border-radius:8px;white-space:nowrap}
.ah-crumb{font-size:12.5px;color:var(--ink-soft);display:flex;gap:6px;align-items:center}
.ah-play{width:44px;height:44px;border-radius:99px;border:0;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none;background:var(--h-side)}
.ah-focus{grid-column:span 2;background:var(--h-side);color:#fff;border-radius:14px;padding:24px;display:flex;flex-direction:column;gap:14px;min-width:0}
.ah-focus .ah-cap,.ah-focus .m{color:#B5D3DC}.ah-focus .m{font-size:12.5px}
.ah-focus .q{background:rgba(255,255,255,.09);border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5}
.ah-focus .ah-ghost{background:#fff;border-color:#fff;color:#0B1F26}.ah-focus .ah-ghost.t{background:transparent;border-color:rgba(255,255,255,.4);color:#fff}
.ah-bar{height:8px;border-radius:99px;background:var(--line-soft);overflow:hidden}.ah-bar i{display:block;height:100%;border-radius:99px;background:var(--h-acc)}
.ah-focus .ah-bar{background:rgba(255,255,255,.16)}.ah-focus .ah-bar i{background:#5FE0EC}
.ah-tile{background:var(--canvas);border:1px solid var(--line-soft);border-radius:12px;padding:10px 12px;min-width:0}.ah-tile>b{font-size:19px;display:block;margin-top:2px}.ah-grid>.ah-tile{background:var(--surface);border-color:var(--line);border-radius:14px;padding:20px}
.ah-good{background:light-dark(#F1F9F5,#12352a);border:1px solid light-dark(#CFE8DB,#1f5a45)}.ah-grow{background:light-dark(#FFF8F1,#3a2c12);border:1px solid light-dark(#F6DCC4,#6b4c17)}
.ah-gt{color:light-dark(#0B5A3C,#7fe0b5)}.ah-wt{color:light-dark(#8A3D0C,#f0c06a)}.ah-lt{color:light-dark(#A02A17,#ff9c8a)}
.ah-pick{border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px;min-width:0;flex:1 1 260px}
.ah-badges{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:4px}
.ah-badges>button{all:unset;box-sizing:border-box;cursor:pointer;text-align:center;padding:6px 2px;border-radius:12px;display:flex;flex-direction:column;align-items:center;font-size:11.5px;line-height:1.3}
.ah-badges b{font-weight:600;font-size:12px;margin-top:2px}
.ah-badges>button:hover,.ah-badges>button[aria-expanded=true]{background:var(--canvas)}.ah-badges>button:focus-visible{outline:3px solid #13D9E8}
.ah-badges.big{grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:12px}.ah-badges.big>button{padding:16px 12px;border:1px solid var(--line);border-radius:16px;gap:5px;font-size:12px;line-height:1.45}.ah-badges.big b{font-size:13.5px;font-weight:700}
.ah-roster{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px}
.ah-who{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:10px;border-radius:10px}.ah-who:hover b.nm{text-decoration:underline}.ah-who:focus-visible{outline:3px solid #13D9E8;outline-offset:4px}
.ah-av{width:36px;height:36px;border-radius:99px;background:light-dark(#E1F3FA,#123c48);color:light-dark(#00566A,#bfeaf3);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;flex:none}
.ah-table{width:100%;border-collapse:collapse;font-size:13px}
.ah-table th{text-align:left;font-size:12px;font-weight:600;color:var(--ink-soft);padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
.ah-table td{padding:9px 12px;border-bottom:1px solid var(--line-soft)}.ah-table tbody tr:last-child td{border-bottom:0}
.ah-tabs{display:flex;flex-wrap:wrap;gap:6px}.ah-tabs button{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:10px;min-height:42px;padding:9px 14px;font:inherit;font-size:13px;cursor:pointer}
.ah-tabs button[aria-current=page]{background:var(--h-side);border-color:var(--h-side);color:#fff;font-weight:600}
.ah-chip{border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:12.5px;padding:7px 12px;border-radius:99px;cursor:pointer;min-height:34px;text-align:left}.ah-chip:hover{border-color:var(--h-acc)}
.ah input[type=text],.ah input[type=date],.ah input[type=number],.ah textarea,.ah select{font:inherit;font-size:14px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);box-sizing:border-box;max-width:100%}
.ah textarea{width:100%;min-height:76px;resize:vertical}
.ah label.f{display:flex;flex-direction:column;gap:6px;font-size:13.5px;font-weight:600}
.ah-tip{position:relative;display:inline-flex;margin-left:6px;cursor:help;color:var(--ink-soft);font-size:12.5px;font-weight:500;letter-spacing:0;text-transform:none}
.ah-tip span{display:none;position:absolute;top:calc(100% + 7px);left:50%;transform:translateX(-50%);width:230px;background:#0A181D;color:#fff;font-size:12.5px;font-weight:400;line-height:1.45;padding:9px 11px;border-radius:8px;z-index:30;text-align:left}
.ah-tip:hover span,.ah-tip:focus span{display:block}
.ah-ans{display:flex;gap:14px;border-top:1px solid var(--line-soft);padding-top:12px}
.ah-seg{display:grid;grid-template-columns:46px 1fr;gap:10px;font-size:13.5px;line-height:1.5;padding:4px 0}
.ah-skel{height:220px;border-radius:14px;background:var(--line-soft);opacity:.6}
@media (max-width:760px){.ah-focus{grid-column:auto}.ah-badges:not(.big){grid-template-columns:repeat(2,minmax(0,1fr))}.ah-scroll{overflow-x:auto}.ah-scroll .ah-table{min-width:560px}}
`
const Tip = ({ children }) => <span className="ah-tip" tabIndex={0} aria-label={[].concat(children).join('')}>ⓘ<span role="tooltip">{children}</span></span>
const PlayIcon = ({ c = '#fff', w = 15 }) => <svg width={w} height={w} viewBox="0 0 24 24" fill={c} aria-hidden="true"><path d="M7 4l13 8-13 8z" /></svg>
const Flame = ({ w = 16 }) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="#E0662A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-10z" /></svg>
const Spark = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--h-acc)" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /></svg>
const Heart = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C2551F" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg>
const Tile = ({ l, v, s }) => <div className="ah-tile"><div className="ah-cap">{l}</div><b>{v}</b><div className="ah-soft" style={{ fontSize: 11.5 }}>{s || '\u00a0'}</div></div>
const Top = ({ cap, title, sub }) => <div><div className="ah-cap">{cap}</div><h1>{title}</h1>{sub && <p className="ah-soft" style={{ marginTop: 4 }}>{sub}</p>}</div>
const weekOf = (d) => `Week of ${day(d)}`
const Bad = ({ children }) => (children ? <div className="login-err" role="alert">{children}</div> : null)
const Bar = ({ v, color }) => <div className="ah-bar"><i style={{ width: `${Math.max(0, Math.min(100, v || 0))}%`, ...(color ? { background: color } : {}) }} /></div>
const tone = (s) => (s >= 80 ? 'ah-gt' : s >= 70 ? 'ah-wt' : 'ah-lt')

// ---------- one read, kept for two minutes ----------
const cache = new Map()
function useRead(fn, args, tick = 0) {
  const k = fn + JSON.stringify(args)
  const [st, setSt] = useState(() => ({ k, data: cache.get(k)?.data || null, err: '' }))
  useEffect(() => {
    if (args === null) return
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
  const [kind, m, d, icon] = LOOK[b.look || b.key] || LOOK.closer, on = !!b.at, mid = on ? m : '#C3CFD4', dark = on ? d : '#8C9EA5'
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
function Badges({ list, how, size = 50, profile, staff }) {
  const [k, setK] = useState(null)
  const b = list.find(x => x.key === k), sorted = [...list].sort((a, c) => (c.at ? 1 : 0) - (a.at ? 1 : 0))
  return (
    <>
      <div className={'ah-badges' + (how ? ' big' : '')}>{sorted.map(x => (
        <button key={x.key} aria-expanded={k === x.key} onClick={() => setK(k === x.key ? null : x.key)}><Medal b={x} size={size} /><b style={x.at ? {} : { color: 'var(--ink-soft)' }}>{x.name}</b>
          {(how || !x.at) && <span className="ah-soft" style={{ fontSize: how ? 12 : 11, lineHeight: 1.35, maxWidth: how ? undefined : 120 }}>{x.how}</span>}
          {x.at ? <><span className={how ? 'ah-gt' : 'ah-soft'} style={{ fontSize: 11.5, fontWeight: how ? 600 : 400 }}>{day(x.at)}</span><span style={{ fontWeight: 600, color: 'light-dark(var(--h-btn),#7fd6e6)' }}>Hear the call{x.need ? 's' : ''} ›</span></>
            : how && (x.need ? <span style={{ width: '100%', marginTop: 2 }}><Bar v={(100 * x.have) / x.need} color="#9DB0B7" /><span className="ah-soft" style={{ fontSize: 11.5 }}>{x.have} of {x.need}</span></span> : <span className="ah-soft" style={{ fontSize: 11.5 }}>Not yet</span>)}</button>))}</div>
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
function Player({ parts, auto, id, onHeard }) {
  const at = useRef(null)
  const [n, setN] = useState(null), [src, setSrc] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const list = (parts || []).filter(p => p.path || p.rec)
  async function open(i) {
    setBusy(true); setErr('')
    let url = null
    if (list[i].path) { const { data } = await supabase.storage.from('qa-recordings').createSignedUrl(list[i].path, 3600); url = data?.signedUrl }
    else { const { data } = await supabase.functions.invoke('callqa-recording', { body: { call_id: id } }); url = data instanceof Blob ? URL.createObjectURL(data) : data?.url }
    setBusy(false)
    if (!url) { setErr('That recording didn’t load. Try again.'); return }
    setN(i); setSrc(url)
  }
  useEffect(() => { if (auto && list.length) open(0) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return <p className="ah-soft">There’s no recording for this call.</p>
  return (
    <div className="ah-line">
      {src ? <audio controls autoPlay src={src} style={{ height: 40, flex: '1 1 240px', minWidth: 0 }} onSeeking={() => { at.current = null }} onTimeUpdate={e => { const t = e.currentTarget.currentTime, d = at.current == null ? 0 : t - at.current; at.current = t; if (d > 0 && d < 3) onHeard?.(d) }} /> : <button className="ah-btn" disabled={busy} onClick={() => open(0)}>{busy ? 'Loading…' : 'Play recording'}</button>}
      {list.length > 1 && <select aria-label="Which recording" value={n ?? 0} onChange={e => open(+e.target.value)}>{list.map((p, i) => <option key={p.n} value={i}>Recording {i + 1} of {list.length}</option>)}</select>}
      <Bad>{err}</Bad>
    </div>)
}
// Round play button: loads the recording and plays it right there.
function RoundPlay({ id, profile, color, label }) {
  const [st, setSt] = useState(null)
  async function go() {
    setSt('busy')
    try {
      const { data, error } = await supabase.rpc('ah_call', { p_call: id, p_profile: profile || null }); if (error) throw error
      setSt({ parts: data.parts })
    } catch (e) { setSt({ err: e.message }) }
  }
  if (st?.err) return <span className="ah-lt" style={{ fontSize: 12.5 }}>{st.err}</span>
  if (st?.parts) return <div style={{ flex: '1 1 100%' }}><Player parts={st.parts} id={id} auto /></div>
  return <button className="ah-play" style={color ? { background: color } : {}} aria-label={label || 'Play the call'} disabled={st === 'busy'} onClick={go}>{st === 'busy' ? <span style={{ color: '#fff', fontSize: 18, lineHeight: 1 }}>…</span> : <PlayIcon />}</button>
}
// Proof an agent reviewed a call (Becky + Sarah, 12/30): the recording played, and the call was open on screen for its length plus
// 30 seconds. The database keeps the time (ah_review_beat), so it can't be clicked through. Nothing is counted for coaches.
const clockOf = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`
function useReview(id, on, onDone) {
  const [rev, setRev] = useState(null), heard = useRef(0), cb = useRef(onDone)
  cb.current = onDone
  useEffect(() => {
    if (!on) return
    let live = true, done = false, own = false
    const send = async (start) => {
      if (!live || done || (!start && !own)) return
      const h = start ? 0 : heard.current
      if (!start) heard.current = 0
      const { data } = await supabase.rpc('ah_review_beat', { p_call: id, p_heard: h, p_start: start })
      if (!live || !data) return
      const was = own; own = true
      if (data.done) { done = true; if (was && !start) { cache.clear(); cb.current?.() } }
      setRev(data)
    }
    send(true)
    const t = setInterval(() => { if (!document.hidden) send(false) }, 10000)
    const vis = () => send(!document.hidden)
    document.addEventListener('visibilitychange', vis)
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [id, on])
  return [rev, useCallback(d => { heard.current += d }, [])]
}
function ReviewStrip({ rev, staff }) {
  if (staff) return <p className="ah-soft">{rev?.done ? `✓ Reviewed by the agent on ${day(rev.done.slice(0, 10))}` : rev ? `Not fully reviewed yet. They’ve heard ${clockOf(rev.heard)} of ${clockOf(rev.length)}.` : 'The agent hasn’t reviewed this call yet.'}</p>
  if (!rev) return null
  if (rev.done) return <p className="ah-gt" role="status" style={{ fontWeight: 600, fontSize: 14 }}>✓ You reviewed this call</p>
  return (
    <div className="ah-tile" style={{ display: 'grid', gap: 8, padding: 14 }}><p style={{ fontSize: 14, margin: 0 }}><b>To mark this call reviewed,</b> play the recording and keep this page open while you read your score.</p>
      <div className="ah-split" style={{ fontSize: 13 }}><span>Recording</span><span>{clockOf(rev.heard)} of {clockOf(rev.length)}</span></div><Bar v={rev.length ? (100 * rev.heard) / (0.9 * rev.length) : 100} />
      <div className="ah-split" style={{ fontSize: 13 }}><span>Time on this call</span><span>{clockOf(rev.open)} of {clockOf(rev.need)}</span></div><Bar v={(100 * rev.open) / rev.need} /></div>)
}
// Coaches can correct the AI right here (Becky, 12/31). The agent sees who changed it and why.
const ANS = { yes: 'Yes', no: 'No', na: 'N/A' }
function FixAnswer({ a, edit, setEdit, busy, undo }) {
  if (!edit) return <div className="ah-line" style={{ marginTop: 8 }}><button className="ah-ghost" onClick={() => setEdit({ answer: a.answer, why: '' })}>Change this answer</button>{a.adjusted && <button className="ah-ghost" disabled={busy} onClick={undo}>Go back to the AI’s answer</button>}</div>
  return <div style={{ display: 'grid', gap: 8, marginTop: 8, maxWidth: 520 }}><div className="ah-tabs" role="group" aria-label="New answer">{[['yes', 'Yes'], ['no', 'No'], ['na', 'N/A, doesn’t count']].map(([k, l]) => <button key={k} aria-pressed={edit.answer === k} aria-current={edit.answer === k ? 'page' : undefined} onClick={() => setEdit({ ...edit, answer: k })}>{l}</button>)}</div>
    <label className="f">Why? Optional, and the agent will see it<textarea rows={2} value={edit.why} onChange={e => setEdit({ ...edit, why: e.target.value })} /></label></div>
}
function CallCard({ id, profile, staff, onClose, onAsked }) {
  const hub = useHub()?.hub, canFix = staff && hub?.opsis   // only our own calls; other clients' scores are changed in their own portal
  const args = { p_call: id, p_profile: profile || null }
  const [tick, setTick] = useState(0)
  const { data: fresh, err } = useRead('ah_call', args, tick), kept = useRef(null)
  if (fresh) kept.current = fresh
  const c = fresh || kept.current   // stay on screen while a saved change reloads
  const [ask, setAsk] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [tip, setTip] = useState(null)
  const [edits, setEdits] = useState({})
  // every changed question, and the coaching tip, saved together
  const changes = c ? [...Object.entries(edits).filter(([k, e]) => { const a = c.answers.find(x => x.key === k); return a && (e.answer !== a.answer || (a.adjusted && e.why.trim() && e.why.trim() !== a.adjusted.why)) }).map(([k, e]) => [k, e.answer, e.why.trim() || null]), ...(tip !== null && tip.trim() && tip.trim() !== c.coaching ? [['_coaching', tip, null]] : [])] : []
  const editing = tip !== null || Object.keys(edits).length > 0
  async function saveAll(list) {
    setBusy(true); setMsg('')
    try { for (const [k, answer, why] of list) await call('opsis_qa_change_new', { p_call: id, p_key: k, p_answer: answer, p_why: why }); setEdits({}); setTip(null); setTick(t => t + 1); onAsked?.(); setMsg('Saved.') }
    catch (e) { setMsg(`That didn’t save. ${e.message}`) }
    setBusy(false)
  }
  const [rev, onHeard] = useReview(id, !staff && !profile, onAsked)
  const box = useRef(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, [id])
  async function run(fn, a, done) { setBusy(true); setMsg(''); try { await call(fn, a); done() } catch (e) { setMsg(e.message) } setBusy(false) }
  if (err) return <div ref={box} className="ah-card"><Bad>{err}</Bad><div><button className="ah-ghost" onClick={onClose}>Close</button></div></div>
  if (!c) return <div ref={box} className="ah-skel" />
  const missed = c.answers.filter(a => a.answer === 'no'), rest = c.answers.filter(a => a.answer === 'yes' || (a.answer === 'na' && (canFix || a.adjusted)))
  return (
    <section ref={box} className="ah-card" style={{ scrollMarginTop: 80 }}>
      <div className="ah-split"><div><h2>{brandOf(c)}, <span className={tone(c.score)}>{pc(c.score)}</span></h2><p className="ah-soft">{day(c.date)}{c.customer ? `, ${c.customer}` : ''}. {c.outcome}</p></div><button className="ah-ghost" onClick={onClose}>Close</button></div>
      <Player parts={c.parts} id={c.call_id} onHeard={onHeard} />
      {c.full && <ReviewStrip rev={staff ? c.rev : rev} staff={staff} />}
      {c.summary && <p style={{ fontSize: 14.5, lineHeight: 1.55 }}>{c.summary}</p>}
      {c.coaching && <p style={{ fontSize: 14.5, lineHeight: 1.55 }}><b>What to work on:</b> {c.coaching}{canFix && tip === null && <button className="ah-more" style={{ marginLeft: 8, minHeight: 0 }} onClick={() => setTip(c.coaching)}>Edit</button>}</p>}
      {tip !== null && <label className="f">What to work on<textarea rows={3} value={tip} onChange={e => setTip(e.target.value)} /></label>}
      {c.booking && <p style={{ fontSize: 14.5, lineHeight: 1.55 }}><b>Your booking:</b> {c.booking.result === 'match' ? 'Entered correctly.' : c.booking.summary}</p>}
      {[...missed, ...rest].map(a => (
        <div key={a.key} className="ah-ans"><b className={a.answer === 'yes' ? 'ah-gt' : a.answer === 'na' ? 'ah-soft' : 'ah-lt'} style={{ flex: '0 0 34px' }}>{ANS[a.answer]}</b>
          <div style={{ minWidth: 0, flex: 1 }}><div className="ah-split" style={{ fontSize: 14.5, fontWeight: 600, flexWrap: 'nowrap' }}><span>{a.label}</span><span className="ah-soft" style={{ whiteSpace: 'nowrap' }}>{a.answer === 'na' ? 'Doesn’t count' : `${a.answer === 'yes' ? a.max : 0} of ${a.max}`}</span></div>
            {a.adjusted && <p style={{ fontSize: 13.5 }}><b>{a.adjusted.by} changed this from {ANS[a.adjusted.was] || a.adjusted.was}{a.adjusted.why ? ':' : '.'}</b> {a.adjusted.why}</p>}
            {a.why && (!a.adjusted || canFix) && <p className="ah-soft">{a.adjusted && 'AI said: '}{a.why}</p>}{a.quote && <p className="ah-soft">{(a.quote.match(/^\[(\d+:\d\d)\]/) || [])[1] ? `At ${a.quote.match(/^\[(\d+:\d\d)\]/)[1]}: ` : ''}“{a.quote.replace(/^\[\d+:\d\d\]\s*/, '')}”</p>}{canFix && <FixAnswer a={a} busy={busy} edit={edits[a.key]} setEdit={e => { setMsg(''); setEdits(p => ({ ...p, [a.key]: e })) }} undo={() => saveAll([[a.key, null, null]])} />}</div></div>))}
      {c.full && c.parts?.some(p => p.segments?.length) && <details><summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Read the call</summary><div style={{ marginTop: 8 }}>{c.parts.flatMap(p => (p.segments || []).map((s, i) => <div key={p.n + '-' + i} className="ah-seg"><span className="ah-soft" style={{ fontSize: 12.5 }}>{Math.floor(s.t / 60)}:{String(Math.round(s.t % 60)).padStart(2, '0')}</span><span>{/^(agent|customer|caller)$/i.test(s.s || '') && <b>{s.s}: </b>}{s.text}</span></div>))}</div></details>}
      {c.full && c.look && <div className="ah-tile"><b style={{ fontSize: 14 }}>{c.look.status === 'done' ? `${c.look.by} answered` : 'Second look asked for'}</b><p className="ah-soft">{c.look.status === 'done' ? c.look.reply : c.look.note}</p></div>}
      {c.full && !staff && !c.look && (ask === null ? <div><button className="ah-ghost" onClick={() => setAsk('')}>Ask for a second look</button></div>
        : <label className="f">What looks wrong with this score?<textarea value={ask} onChange={e => setAsk(e.target.value)} /><div className="ah-line"><button className="ah-btn" disabled={busy || ask.trim().length < 5} onClick={() => run('ah_second_look_ask', { p_call: c.call_id, p_note: ask }, () => { setAsk(null); setTick(t => t + 1); onAsked?.() })}>Send to my coach</button><button className="ah-ghost" onClick={() => setAsk(null)}>Cancel</button></div></label>)}
      {editing && <div className="ah-line" style={{ position: 'sticky', bottom: 12, zIndex: 5, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: '10px 14px', boxShadow: '0 4px 18px rgba(0,0,0,.14)' }}>
        <button className="ah-btn" disabled={busy || !changes.length} onClick={() => saveAll(changes)}>{busy ? 'Saving…' : changes.length > 1 ? `Save ${changes.length} changes` : 'Save change'}</button>
        <button className="ah-ghost" disabled={busy} onClick={() => { setEdits({}); setTip(null) }}>Cancel</button>
        <span className="ah-soft">{changes.length ? 'Not saved yet.' : 'Pick a different answer to save.'}</span></div>}
      {staff && <div><button className="ah-ghost" disabled={busy} onClick={() => run('ah_pick_cotw', { p_call: c.call_id }, () => setMsg('Picked. It shows on every agent’s home page.'))}>Make this the call of the week</button></div>}
      {msg && <p className="ah-soft" role="status">{msg}</p>}
    </section>)
}

// Calls to review this week, and the reward: first pick of intervals all next week (Becky, 12/31).
function ReviewWeek({ profile, staff, name, setOpen, tick }) {
  const { data: w } = useRead('ah_review_week', { p_profile: profile || null }, tick)
  if (!w || (!w.calls.length && !w.first_pick)) return null
  const n = w.calls.filter(c => c.rev?.done).length, of = w.calls.length, done = !!w.done_at, long = { month: 'long', day: 'numeric' }
  return (
    <section className="ah-card" aria-label="Calls to review this week">
      {w.first_pick && <div className="ah-good" style={{ borderRadius: 12, padding: '10px 14px', fontSize: 14 }}><b>🎉 {staff ? `${name} has` : 'You have'} first pick this week.</b> New intervals open for {staff ? 'them' : 'you'} at {w.opens} ET each day, before everyone else.</div>}
      {of > 0 && <><div className="ah-split"><div><h2 style={{ fontSize: 17 }}>{done ? `${staff ? `${name} finished` : 'You finished'} this week’s calls` : `Calls to review by Sunday, ${day(w.until, long)}`}</h2>
        <p className="ah-soft">{!w.opens ? 'These are from last week.' : done ? `First pick of intervals starts Monday, ${day(w.next, long)}, and lasts all week. They open at ${w.opens} ET.` : `Finish ${of === 1 ? 'this call' : `all ${of}`} and ${staff ? 'they pick' : 'you pick'} intervals before everyone else all next week.`}</p></div><b className={done ? 'ah-gt' : ''} style={{ fontSize: 18, whiteSpace: 'nowrap' }}>{n} of {of}</b></div>
        <Bar v={(100 * n) / of} color={done ? '#1F7A56' : undefined} />
        <div>{w.calls.map(c => <div key={c.call_id} className="ah-split" style={{ borderTop: '1px solid var(--line-soft)', padding: '8px 0' }}><span style={{ fontSize: 14 }}><b className={tone(c.score)}>{pc(c.score)}</b>&nbsp; {brandOf(c)}, {day(c.date)}{c.time ? ` at ${clock(c.time)}` : ''}{c.secs ? <span className="ah-soft"> · {clockOf(c.secs)}</span> : null}</span>
          <span className="ah-line" style={{ flexWrap: 'nowrap' }}>{c.rev?.done && <span className="ah-gt" style={{ fontWeight: 600, fontSize: 13 }}>✓ Reviewed</span>}<button className="ah-ghost" onClick={() => setOpen(c.call_id)}>Open</button></span></div>)}</div></>}
    </section>)
}

// ---------- pages ----------
function Home({ profile, staff, go, act }) {
  const acc = useHub()
  const { data: h, err } = useRead('ah_home', { p_profile: profile || null })
  const [open, setOpen] = useState(null), [ex, setEx] = useState(null), [q, setQ] = useState(''), [tick, setTick] = useState(0)
  if (err) return <Bad>{err}</Bad>
  if (!h) return <><div className="ah-skel" /><div className="ah-skel" /></>
  const f = h.focus, w = h.this, l = h.last, diff = w && l ? Math.round(w.avg - l.avg) : null, me = first(h.name)
  const got = h.badges.filter(b => b.at).length, next = h.badges.filter(b => !b.at && b.need && b.have > 0).sort((a, b) => b.have / b.need - a.have / a.need)[0]
  const goal = f?.of ? Math.ceil(f.of * 0.8) : 0, fp = f?.of ? (100 * f.done) / f.of : 0, ring = !w ? 'var(--line)' : w.avg >= 80 ? 'var(--h-acc)' : w.avg >= 60 ? '#E8A06A' : '#E0662A'
  const great = h.picks.filter(p => p.kind === 'great'), grow = h.picks.filter(p => p.kind !== 'great').slice(0, 1)
  async function example() {
    setEx('busy'); const { data, error } = await supabase.rpc('ah_example', { p_step: f.step, p_profile: profile || null })
    if (error || !data) setEx(error ? error.message : 'There isn’t a good example of this one yet.'); else { setEx(null); setOpen(data.call_id) }
  }
  const askNow = (text) => go('ask', { ask: text })
  const pick = (p) => { const g = p.kind === 'great'; return (
    <div key={p.call_id} className={g ? 'ah-good' : 'ah-grow'} style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start', borderRadius: 14, padding: 14 }}>
      <RoundPlay id={p.call_id} profile={profile} color={g ? '#1F7A56' : '#C2551F'} />
      <div style={{ flex: 1, minWidth: 220 }}>
        <div className="ah-split"><button className="ah-more" style={{ fontSize: 14, color: 'var(--ink)', minHeight: 0 }} onClick={() => setOpen(p.call_id)}>{brandOf(p)}</button><span className="ah-soft" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{day(p.date)} · {pc(p.score)}</span></div>
        <p style={{ fontSize: 13, lineHeight: 1.5, marginTop: 4 }}>{p.summary}</p>
        {!g && p.coaching && <p style={{ fontSize: 13, lineHeight: 1.5, marginTop: 6 }}><b>Next time:</b> {p.coaching}</p>}
        <div className="ah-split" style={{ marginTop: 8 }}><span className={'ah-pill ' + (g ? 'ah-gt' : 'ah-wt')} style={{ background: g ? 'light-dark(#DDF2E7,#1b4b39)' : 'light-dark(#FCEBDD,#54401a)', whiteSpace: 'normal' }}>{short(p.step) || (g ? 'Great call' : 'Room to grow')}</span><button className="ah-more" onClick={() => setOpen(p.call_id)}>{g ? 'What made it great?' : 'Why this score?'}</button></div>
      </div>
    </div>) }
  return (
    <>
      <Top cap={weekOf(h.week)} title={staff ? h.name : `${hello()}, ${me}`} />
      {staff && act}
      {h.redo > 0 && (staff || acc?.practice) && <div className="ah-card" style={{ background: 'light-dark(#FCEBDD,#3a2c12)', borderColor: 'light-dark(#F5C98B,#6b4c17)', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#A8441A" strokeWidth="2" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" /></svg><div style={{ flex: 1, minWidth: 220 }}><b style={{ fontWeight: 600, fontSize: 15 }}>{staff ? `${me} has` : 'You have'} {h.redo === 1 ? 'a redo' : `${h.redo} redos`} waiting</b><p style={{ fontSize: 13.5, marginTop: 2 }}>A real call, ready to take again. Same customer, same questions.</p></div><button className="ah-btn" onClick={() => go('redo')}>Start redo</button></div>}
      <div className="ah-grid">
        {f ? <section className="ah-focus" aria-label="Focus this week">
          <div className="ah-split"><span className="ah-cap">{staff ? `${me}’s focus this week` : 'Your focus this week'}</span><span className="m">{f.by ? `Set by ${first(f.by)}` : 'Picked from last week’s calls'}</span></div>
          <h2 style={{ fontSize: 24, fontWeight: 600, letterSpacing: '-.02em', lineHeight: 1.25 }}>{f.title || f.label}</h2>
          {(f.note || f.tip || !f.say) && <p style={{ fontSize: 14, lineHeight: 1.6, color: '#DCEBEF', maxWidth: 680, whiteSpace: 'pre-line' }}>{f.note || f.tip || f.help}</p>}
          {f.say && <div className="q"><div className="ah-cap" style={{ marginBottom: 4 }}>Try saying</div>“{f.say}”</div>}
          {f.of > 0 ? <div><div className="ah-split" style={{ fontSize: 13, marginBottom: 6 }}><span>Done on <b>{f.done} of {f.of}</b> calls this week</span><span className="m">Goal: {goal} of {f.of}</span></div><Bar v={fp} color={fp >= 80 ? '#F6CF5C' : undefined} /></div> : <div className="m">Progress shows up after the first scored calls this week.</div>}
          <div className="ah-line"><button className="ah-ghost" disabled={ex === 'busy'} onClick={example}><PlayIcon c="#0B1F26" />{ex === 'busy' ? 'Finding one…' : 'Hear a great example'}</button><button className="ah-ghost t" onClick={() => askNow(`How do I get better at this: ${f.title || f.label}?`)}>Ask how to do this</button>{ex && ex !== 'busy' && <span className="m">{ex}</span>}</div>
        </section> : <section className="ah-focus"><h2 style={{ fontSize: 24 }}>The focus shows up after the first scored calls</h2></section>}
        <section className="ah-card" aria-label="This week">
          <div className="ah-split"><span className="ah-cap">This week<Tip>The average score of the calls since Monday. Calls are usually scored within the hour.</Tip></span>{h.streak > 0 && <span className="ah-pill ah-wt" style={{ background: 'light-dark(#FFF4E8,#54401a)' }}><Flame /> {h.streak}-day streak</span>}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <svg width="100" height="100" viewBox="0 0 120 120" style={{ flex: 'none' }} role="img" aria-label={w ? `Score ${pc(w.avg)}` : 'No score yet'}><circle cx="60" cy="60" r="50" fill="none" stroke="var(--line-soft)" strokeWidth="12" />{w && <circle cx="60" cy="60" r="50" fill="none" stroke={ring} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${3.14 * w.avg} 314`} transform="rotate(-90 60 60)" />}<text x="60" y="65" textAnchor="middle" fontSize="28" fontWeight="700" fill="var(--ink)">{w ? pc(w.avg) : '–'}</text><text x="60" y="82" textAnchor="middle" fontSize="12.5" fill="var(--ink-soft)">call score</text></svg>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{diff !== null && <span className={diff > 0 ? 'ah-gt' : diff < 0 ? 'ah-lt' : 'ah-soft'} style={{ fontWeight: 600, fontSize: 13 }}>{diff === 0 ? 'Same as last week' : `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)} vs last week`}</span>}<span className="ah-soft">{w ? `${w.n} scored call${w.n === 1 ? '' : 's'}` : 'No scored calls yet'}</span></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}><Tile l="Personal best" v={pc(h.best_week?.avg)} s="best week" /><Tile l={acc?.hub?.win || 'Booked'} v={w?.decided ? `${w.booked} of ${w.decided}` : '–'} s={acc?.hub?.win_noun || 'booking chances'} /></div>
          {h.best_week && w && <button className="ah-more" onClick={() => go('wins')}>{w.avg >= h.best_week.avg ? 'New personal best pace!' : `${Math.max(1, Math.round(h.best_week.avg - w.avg))} points from ${staff ? 'their' : 'your'} personal best`} →</button>}
        </section>
      </div>
      <ReviewWeek profile={profile} staff={staff} name={me} setOpen={setOpen} tick={tick} />
      {open && <CallCard key={open} id={open} profile={profile} staff={staff} onClose={() => setOpen(null)} onAsked={() => setTick(t => t + 1)} />}
      <section className="ah-card" aria-label="Coaching calls"><div><h2 style={{ fontSize: 17 }}>{staff ? `${me}’s coaching calls` : 'Your coaching calls'}</h2><p className="ah-soft">{staff ? `What ${me} sees.` : 'Listen, then open one to see why it scored that way.'} {h.picks_week ? 'Picked from this week.' : 'Picked from last week.'}</p></div>
        {h.picks.length ? <div className="ah-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(320px,100%),1fr))' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}><div className="ah-gt" style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}><span style={{ width: 8, height: 8, borderRadius: 99, background: '#1F7A56' }} />Great calls, keep doing this</div>{great.length ? great.map(pick) : <p className="ah-soft">No standout calls yet this week.</p>}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}><div className="ah-wt" style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}><span style={{ width: 8, height: 8, borderRadius: 99, background: '#E0662A' }} />Room to grow, try it differently</div>{grow.length ? grow.map(pick) : <p className="ah-soft">Nothing to work on from these calls. Nice!</p>}</div>
        </div> : <p className="ah-soft">Coaching calls show up once a few calls have been scored.</p>}</section>
      <section className="ah-card" aria-label="Badges"><div className="ah-split"><h2>Badges <span className="ah-soft" style={{ fontWeight: 400 }}>· {got} of {h.badges.length} earned in the last 30 days</span></h2><button className="ah-more" onClick={() => go('wins')}>See all →</button></div><Badges list={h.badges} profile={profile} staff={staff} />
        {next && <div style={{ background: 'var(--canvas)', borderRadius: 12, padding: '12px 14px', display: 'flex', gap: 12, alignItems: 'center' }}><Medal b={next} size={40} /><div style={{ flex: 1, minWidth: 0 }}><div className="ah-split" style={{ fontSize: 13, marginBottom: 6 }}><span><b>Next: {next.name}</b> · {next.how}</span><span className="ah-soft">{next.have} / {next.need}</span></div><Bar v={(100 * next.have) / next.need} /></div></div>}</section>
      <div className="ah-grid">
        <section className="ah-card" aria-label="Ask my coach" style={{ gap: 12 }}><div className="ah-line" style={{ gap: 8 }}><Spark /><h2>Ask my coach</h2></div><p className="ah-soft">Ask why a call scored the way it did, or how to handle something.</p>
          <form style={{ display: 'flex', gap: 8 }} onSubmit={e => { e.preventDefault(); if (q.trim().length > 2) askNow(q.trim()) }}><input type="text" aria-label="Ask a question" maxLength={600} value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. What do I say if they’re upset?" style={{ flex: 1, minWidth: 0 }} /><button className="ah-btn">Ask</button></form>
          <div className="ah-line" style={{ gap: 8 }}>{topicsOf(acc).slice(0, 3).map(t => <button key={t} className="ah-chip" onClick={() => askNow(t)}>{t}</button>)}</div></section>
        <section className="ah-card" aria-label="Call of the week" style={{ gap: 12 }}><div className="ah-line"><Medal b={{ key: 'cotw', at: 1 }} size={34} /><h2>{acc?.hub?.name || 'Opsis CX'} call of the week</h2></div>
          {h.cotw ? <><div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}><RoundPlay key={h.cotw.call_id} id={h.cotw.call_id} profile={profile} label="Play the call of the week" /><div><b style={{ fontWeight: 600 }}>{h.cotw.mine && !staff ? 'Yours!' : h.cotw.name}</b><p className="ah-soft" style={{ fontSize: 12 }}>{weekOf(h.cotw.week)}</p></div></div><p style={{ fontSize: 13, lineHeight: 1.55 }}>{h.cotw.summary}</p><div className="ah-line" style={{ gap: 6 }}><span className="ah-pill" style={{ background: 'light-dark(#FFF4DB,#54401a)', color: 'light-dark(#7A5410,#f0d28a)' }}>Score {pc(h.cotw.score)}</span><span className="ah-pill" style={{ background: 'var(--line-soft)' }}>{h.cotw.outcome}</span></div></>
            : <p className="ah-soft">Picked from last week’s best calls. Check back Monday.</p>}</section>
        <section className="ah-card" aria-label="Kudos" style={{ gap: 10 }}><div className="ah-line" style={{ gap: 8 }}><Heart /><h2>{staff ? 'Kudos' : 'Kudos for you'}</h2></div>{h.kudos.length ? h.kudos.slice(0, 3).map((k, i) => <div key={i} className="ah-tile" style={{ padding: '12px 14px' }}><p style={{ fontSize: 13.5, lineHeight: 1.5 }}>“{k.body}”</p><p className="ah-soft" style={{ fontSize: 12, marginTop: 6 }}>{k.by} · {stamp(k.at)}</p></div>) : <p className="ah-soft">{staff ? 'No kudos yet.' : 'When your coach spots a great call, their kudos show up here.'}</p>}</section>
      </div>
      {staff && <StaffWeek profile={profile} me={me} week={h.week} go={go} open={setOpen} />}
    </>)
}
const topicsOf = (acc) => acc?.hub?.topics || []
// Coaches only: what this person asked, and this week's calls with a redo button.
function StaffWeek({ profile, me, week, go, open }) {
  const { data: chat } = useRead('ah_chat_list', { p_profile: profile }), { data: calls } = useRead('ah_calls', { p_profile: profile, p_days: 7 })
  const rows = (calls || []).filter(c => c.date >= week), qs = [...(chat?.items || [])].reverse().slice(0, 5)
  return (
    <>
      {qs.length > 0 && <section className="ah-card" style={{ gap: 10 }}><div className="ah-split"><h2>What {me} asked the coach</h2><button className="ah-more" onClick={() => go('ask')}>See all →</button></div>{qs.map((x, i) => <div key={i} className="ah-split" style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 8, flexWrap: 'nowrap' }}><span style={{ fontSize: 13.5 }}>{x.q}</span><span className="ah-soft" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{stamp(x.at)}</span></div>)}</section>}
      {rows.length > 0 && <section className="ah-card" style={{ gap: 6 }}><div className="ah-split"><h2>Calls this week <span className="ah-soft" style={{ fontWeight: 400 }}>· {rows.length} scored</span></h2><button className="ah-more" onClick={() => go('calls')}>See all →</button></div>{rows.slice(0, 25).map(c => <div key={c.call_id} style={{ display: 'flex', gap: 12, alignItems: 'center', borderTop: '1px solid var(--line-soft)', padding: '6px 0', fontSize: 13 }}><span className="ah-soft" style={{ width: 52 }}>{day(c.date)}</span><b className={tone(c.score)} style={{ width: 44 }}>{pc(c.score)}</b><button className="ah-more" style={{ flex: 1, color: 'var(--ink)', fontWeight: 500, fontSize: 13 }} onClick={() => open(c.call_id)}>{brandOf(c)}, {c.outcome}</button>{c.score < 80 && <button className="ah-ghost" style={{ minHeight: 34, padding: '4px 10px', fontSize: 12.5 }} onClick={() => go('redo', { redo: c.call_id })}>↻ Redo this call</button>}</div>)}{rows.length > 25 && <p className="ah-soft">Showing the latest 25 of {rows.length}.</p>}</section>}
    </>)
}

const HIDE = new Set(['qa_score', 'auto_fail', 'graded_calls'])   // these come from the old score sheet
function Scorecard({ profile }) {
  const hub = useHub()?.hub
  const { data: d, err } = useRead('ah_scorecard', { p_profile: profile || null })
  if (err) return <Bad>{err}</Bad>
  if (!d) return <div className="ah-skel" />
  const by = Object.fromEntries((d.metrics || []).map(m => [m.key, m]))
  const extra = (d.cards || []).flatMap(c => (c.metrics || []).filter(m => !HIDE.has(m.key) && !/^(step|section):/.test(m.key) && by[m.key]).map(m => { const x = metaOf(by[m.key], m), v = c.values?.[valKey(m)]; return v == null ? null : { k: c.name + m.key, l: x.label, d: x.description, v: fmtMetric(x, v), g: m.goal == null || m.goal === '' ? '' : `Goal: ${fmtGoal(x, m.goal)}`, hit: metGoal(x, v, m.goal) } }).filter(Boolean))
  const top = Math.max(...d.weeks.map(w => w.avg), 1)
  return (
    <>
      <Top cap="Last 30 days" title="My scorecard" />
      {hub?.opsis && <section style={{ background: 'var(--h-side)', color: '#fff', borderRadius: 14, padding: '22px 26px', display: 'flex', flexWrap: 'wrap', gap: '18px 46px' }}>
        <div><div style={{ fontSize: 14, color: '#A9D3DE' }}>Rank</div><b style={{ fontSize: 25 }}>{d.rank ? `${d.rank} of ${d.of}` : 'Not ranked yet'}</b></div>
        {d.tier && <div><div style={{ fontSize: 14, color: '#A9D3DE' }}>Tier</div><b style={{ fontSize: 25 }}>{d.tier}</b></div>}
        {d.release && <div style={{ flex: '1 1 260px' }}><div style={{ fontSize: 14, color: '#A9D3DE' }}>Schedule</div><b style={{ fontSize: 16, lineHeight: 1.5 }}>{d.release}</b></div>}
      </section>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 14 }}>
        <div className="ah-card" style={{ gap: 4 }}><p className="ah-soft">Quality<Tip>The average score of the calls in the last 30 days.{hub?.opsis ? ' On the new score sheet. Rank and tier still use the old sheet for now.' : ''}</Tip></p><b style={{ fontSize: 28 }}>{pc(d.avg)}</b><p className="ah-soft">{d.n} calls</p></div>
        <div className="ah-card" style={{ gap: 4 }}><p className="ah-soft">{hub?.win || 'Booked'}<Tip>{hub?.opsis ? 'Calls where the customer could have booked, and did. Last 30 days.' : `Share of calls that ended as ${hub?.win}. Last 30 days.`}</Tip></p><b style={{ fontSize: 28 }}>{d.decided ? pc((100 * d.booked) / d.decided) : '–'}</b><p className="ah-soft">{d.booked} of {d.decided} {hub?.opsis ? 'chances' : 'calls'}</p></div>
        {extra.map(x => <div key={x.k} className="ah-card" style={{ gap: 4 }}><p className="ah-soft">{x.l}{x.d && <Tip>{x.d}</Tip>}</p><b style={{ fontSize: 28 }}>{x.v}</b><p className={x.hit ? 'ah-gt' : 'ah-soft'} style={{ fontSize: 14 }}>{x.hit ? 'Goal met' : x.g}</p></div>)}
      </div>
      {d.steps.length > 0 && <section className="ah-card"><div><h2>How often you did each step</h2><p className="ah-soft">Your last 30 days, lowest first.</p></div>{d.steps.map(s => { const v = (100 * s.yes) / s.of; return <div key={s.key}><div className="ah-split" style={{ fontSize: 14, marginBottom: 6, flexWrap: 'nowrap' }}><span>{s.label}{s.help && <Tip>{s.help}</Tip>}</span><b style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{pc(v)} <span className="ah-soft" style={{ fontWeight: 400 }}>({s.yes} of {s.of})</span></b></div><Bar v={v} color={v < 75 ? '#D9731A' : undefined} /></div> })}</section>}
      {d.weeks.length > 1 && <section className="ah-card"><h2>Your score by week</h2><div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', maxWidth: 520 }}>{d.weeks.map(w => <div key={w.week} style={{ flex: 1, textAlign: 'center', fontSize: 13 }}><b>{pc(w.avg)}</b><div style={{ height: (110 * w.avg) / top, background: '#0089A6', borderRadius: '6px 6px 2px 2px', margin: '6px auto', maxWidth: 48 }} /><span className="ah-soft" style={{ fontSize: 13 }}>{day(w.week)}</span></div>)}</div></section>}
    </>)
}

function Calls({ profile, staff, go }) {
  const loc = useLocation(), acc = useHub()
  const canRedo = (c) => c.score < 80 && (staff || acc?.practice)
  const [days, setDays] = useState(30), [show, setShow] = useState('all'), [open, setOpen] = useState(() => new URLSearchParams(loc.search).get('call')), [max, setMax] = useState(50), [tick, setTick] = useState(0)
  const { data, err } = useRead('ah_calls', { p_profile: profile || null, p_days: days }, tick)
  const rows = (data || []).filter(c => show === 'all' || (show === 'low' ? c.score < 80 : show === 'booked' ? c.booked : show === 'todo' ? !c.rev?.done : c.look))
  return (
    <>
      <Top cap="Scored calls" title="My calls" sub="Open one to hear it and see why it scored that way." />
      <div className="ah-line"><label className="f" style={{ flexDirection: 'row', alignItems: 'center' }}>Show<select value={show} onChange={e => { setShow(e.target.value); setMax(50) }}><option value="all">All calls</option><option value="todo">Not reviewed yet</option><option value="low">Under 80%</option><option value="booked">Booked</option><option value="look">Second look asked for</option></select></label><select aria-label="Dates" value={days} onChange={e => setDays(+e.target.value)}>{[7, 14, 30, 60, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}</select></div>
      {open && <CallCard key={open} id={open} profile={profile} staff={staff} onClose={() => setOpen(null)} onAsked={() => setTick(t => t + 1)} />}
      <Bad>{err}</Bad>
      {!data && !err ? <div className="ah-skel" /> : rows.length === 0 ? <div className="ah-card"><p className="ah-soft">No calls match.</p></div> :
        <div className="ah-card ah-scroll" style={{ padding: '6px 8px' }}><table className="ah-table"><thead><tr><th>When</th><th>Call</th><th>Result</th><th>Score</th><th>Reviewed</th><th aria-label="Open" /></tr></thead><tbody>
          {rows.slice(0, max).map(c => <tr key={c.call_id}><td style={{ whiteSpace: 'nowrap' }}>{day(c.date)}{c.time ? `, ${clock(c.time)}` : ''}</td><td>{brandOf(c)}</td><td>{c.outcome}</td><td><b className={tone(c.score)}>{pc(c.score)}</b></td><td>{c.rev?.done ? <span className="ah-gt" style={{ fontWeight: 600 }}>✓ {day(c.rev.done.slice(0, 10))}</span> : <span className="ah-soft" style={{ fontSize: 13 }}>{c.rev?.open > 0 ? 'Started' : 'Not yet'}</span>}</td><td><div className="ah-line" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>{canRedo(c) && <button className="ah-btn" style={{ whiteSpace: 'nowrap' }} onClick={() => go('redo', { redo: c.call_id })}>Redo this call</button>}<button className="ah-ghost" onClick={() => setOpen(c.call_id)}>Open</button></div></td></tr>)}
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
      <Top cap="Notes from coaching sessions" title="My sessions" />
      {d.next.length ? d.next.map((s, i) => <section key={i} className="ah-card" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}><div style={{ flex: '1 1 260px' }}><h2>{day(s.date, { weekday: 'long', month: 'long', day: 'numeric' })} at {clock(s.start)} ET{s.with ? ` with ${first(s.with)}` : ''}</h2>{s.topic && <p className="ah-soft">{s.topic}</p>}</div>{s.url && <a className="ah-btn" style={{ display: 'inline-flex', alignItems: 'center' }} href={s.url} target="_blank" rel="noopener noreferrer">Join</a>}{!staff && <button className="ah-ghost" onClick={() => nav('/coaching')}>Change it</button>}</section>)
        : <section className="ah-card"><h2>No session booked</h2><p className="ah-soft">{d.coach ? `Your coach is ${d.coach}.` : 'Your coach isn’t set yet. Ask the Opsis CX Support team.'}</p>{!staff && d.coach && <div><button className="ah-btn" onClick={() => nav('/coaching')}>Book a session</button></div>}</section>}
      {d.notes.length === 0 && <div className="ah-card"><p className="ah-soft">No session notes yet. After a session, the coach’s notes show up here.</p></div>}
      {d.notes.map(n => <section key={n.id} className="ah-card" style={{ gap: 12 }}><div className="ah-split"><div><div className="ah-cap">{day(n.date, { month: 'short', day: 'numeric', year: 'numeric' })}</div><h2 style={{ marginTop: 4, fontSize: 17 }}>With {n.with}</h2></div><span className="ah-pill ah-gt" style={{ background: 'light-dark(#DDF2E7,#1b4b39)' }}>1:1</span></div><div className="ah-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 12 }}><div className="ah-grow" style={{ borderRadius: 14, padding: 14 }}><div className="ah-cap ah-wt" style={{ marginBottom: 6 }}>What you worked on</div><p style={{ fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{n.worked_on}</p></div>{n.agreed_to && <div className="ah-good" style={{ borderRadius: 14, padding: 14 }}><div className="ah-cap ah-gt" style={{ marginBottom: 6 }}>What you agreed to</div><p style={{ fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{n.agreed_to}</p></div>}</div></section>)}
    </>)
}

function Wins({ profile, staff }) {
  const { data: h, err } = useRead('ah_home', { p_profile: profile || null }), { data: sc } = useRead('ah_scorecard', { p_profile: profile || null })
  if (err) return <Bad>{err}</Bad>
  if (!h) return <div className="ah-skel" />
  const W = sc?.weeks || [], vals = W.map(x => x.avg), lo = Math.max(0, Math.min(...vals, 70) - 5), hi = Math.min(100, Math.max(...vals, 90) + 3), X = (i) => 40 + (i * 480) / Math.max(W.length - 1, 1), Y = (v) => 170 - ((v - lo) / (hi - lo)) * 140, best = Math.max(...vals, 0)
  const got = h.badges.filter(b => b.at).length
  return (
    <>
      <Top cap={staff ? `Wins · ${h.name}` : 'My wins'} title={staff ? h.name : 'My wins'} />
      <div className="ah-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 14 }}>
        <div className="ah-card" style={{ flexDirection: 'row', alignItems: 'center' }}><span style={{ width: 52, height: 52, borderRadius: 14, background: 'light-dark(#FFF4E8,#54401a)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Flame w={26} /></span><div><div style={{ fontSize: 22, fontWeight: 700 }}>{h.streak} day{h.streak === 1 ? '' : 's'}</div><div style={{ fontSize: 13 }}>averaging 80 or better in a row</div><div className="ah-soft" style={{ fontSize: 11.5 }}>{h.best_streak > h.streak ? `Best: ${h.best_streak}` : h.streak ? 'Best ever!' : 'Start one today'}</div></div></div>
        <Tile l="Best week" v={pc(h.best_week?.avg)} s={h.best_week ? weekOf(h.best_week.week) : 'needs 3 scored calls in a week'} />
        <Tile l="Best call" v={pc(h.best_call?.score)} s={h.best_call ? `${brandOf(h.best_call)}, ${day(h.best_call.date)}` : ''} />
      </div>
      <section className="ah-card" style={{ gap: 8 }}><div className="ah-split"><h2>Score, week by week</h2><span className="ah-soft" style={{ fontSize: 12 }}>Last 8 weeks</span></div>
        {W.length > 1 ? <svg viewBox="0 0 540 200" role="img" aria-label={'Score by week: ' + W.map(x => `${day(x.week)} ${pc(x.avg)}`).join(', ')} style={{ width: '100%', maxWidth: 760 }}>{[lo, (lo + hi) / 2, hi].map(v => <g key={v}><line x1="34" x2="530" y1={Y(v)} y2={Y(v)} stroke="var(--line-soft)" /><text x="0" y={Y(v) + 4} fontSize="11" fill="var(--ink-soft)">{Math.round(v)}</text></g>)}<polyline fill="none" stroke="var(--h-acc)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={W.map((x, i) => `${X(i)},${Y(x.avg)}`).join(' ')} />{W.map((x, i) => <g key={x.week}><circle cx={X(i)} cy={Y(x.avg)} r={x.avg === best ? 6 : 4} fill={x.avg === best ? '#D9A520' : 'var(--h-acc)'}><title>{weekOf(x.week)}: {pc(x.avg)}, {x.n} calls</title></circle><text x={X(i)} y={Y(x.avg) - 12} textAnchor="middle" fontSize="11.5" fontWeight="600" fill="var(--ink)">{pc(x.avg)}</text><text x={X(i)} y="194" textAnchor="middle" fontSize="11" fill="var(--ink-soft)">{day(x.week)}</text></g>)}</svg> : <p className="ah-soft">Shows up after two weeks of scored calls.</p>}</section>
      <section className="ah-card"><div><h2>Badges <span className="ah-soft" style={{ fontWeight: 400 }}>· {got} of {h.badges.length} earned in the last 30 days</span></h2><p className="ah-soft">Badges are earned on a rolling 30 days. One turns gray after that until it’s earned again. Click any badge to hear the calls behind it.</p></div><Badges list={h.badges} how size={76} profile={profile} staff={staff} /></section>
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

// A US phone ring: two seconds on, a pause, again. Returns a function that stops it.
function ring(gapSecs, maxSecs) {
  let ctx, t
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume?.()
    const burst = () => [440, 480].forEach(f => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = 0.07; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 2) })
    burst(); t = setInterval(burst, (2 + gapSecs) * 1000)
  } catch { /* no sound here: the words on screen still say it's ringing */ }
  const stop = () => { clearInterval(t); clearTimeout(end); if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {}) }
  const end = setTimeout(stop, maxSecs * 1000)
  return stop
}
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
        L.sid = d.session_id; L.S = S; L.d = d; setInfo(d); setSt('ready'); if (!d.outbound) L.quiet = ring(3, 60)
      } catch (e) { if (L.alive) { setErr(e.message || 'The call couldn’t start.'); setSt('error') } }
    })()
    return () => { L.alive = false; clearInterval(L.timer); L.quiet?.(); if (!L.ended) { L.ended = true; L.conv?.endSession?.() } }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function connect() {
    const L = R.current; L.quiet?.()
    if (L.d.outbound) { setSt('ringing'); L.quiet = ring(1.5, 6); await new Promise(x => setTimeout(x, 5600)); L.quiet(); if (!L.alive) return }   // two rings, then they pick up
    setSt('connecting')
    try {
      L.conv = await L.S.Conversation.startSession({ signedUrl: L.d.signed_url, connectionType: 'websocket', dynamicVariables: L.d.dynamic_variables, ...(L.d.first ? { overrides: { agent: { firstMessage: L.d.first } } } : {}),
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
      {st === 'ready' && <><p style={{ fontSize: 15 }}>{info.outbound ? 'You’ll hear it ring, then they’ll say hello. Tell them who you are and why you’re calling.' : <><b>Your phone is ringing.</b> Answer it and give your greeting. The caller waits for you to speak first.</>} Use your headset, somewhere quiet.</p><div className="ah-line"><button className="ah-btn" onClick={connect}>{info.outbound ? 'Call them' : 'Answer'}</button><button className="ah-ghost" onClick={onStop}>Not now</button></div></>}
      {st === 'ringing' && <><p className="ah-soft" role="status">Ringing…</p><div><button className="ah-ghost" onClick={onStop}>Hang up</button></div></>}
      {st === 'connecting' && <p className="ah-soft">Connecting…</p>}
      {st === 'live' && <><p className="ah-soft" aria-live="polite">{talking ? 'The customer is talking.' : !lines.length && !info?.outbound ? 'You’re connected. Say your greeting now.' : 'Your turn. They’re listening.'}</p><div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{lines.slice(-8).map((l, i) => <div key={i} className="ah-tile" style={{ alignSelf: l.me ? 'flex-end' : 'flex-start', maxWidth: '82%', fontSize: 14.5, lineHeight: 1.5, ...(l.me ? { background: '#00677D', color: '#fff' } : {}) }}>{l.t}</div>)}</div><div><button className="ah-btn" style={{ background: '#A02A17' }} onClick={() => R.current.conv?.endSession?.()}>End call</button></div></>}
      {st === 'scoring' && <p className="ah-soft" role="status">Nice work. Scoring your call…</p>}
      {st === 'error' && <><Bad>{err}</Bad><div><button className="ah-ghost" onClick={onStop}>Back</button></div></>}
    </section>)
}
function Result({ id, onClose, again }) {
  const hub = useHub()?.hub
  const { data: d, err } = useRead('ah_practice_result', { p_session: id })
  if (err) return <div className="ah-card"><Bad>{err}</Bad><div><button className="ah-ghost" onClick={onClose}>Back</button></div></div>
  if (!d) return <div className="ah-skel" />
  const b = d.debrief || {}
  return (
    <section className="ah-card">
      <div className="ah-split"><div><h2>{d.title}</h2><p className="ah-soft">{d.brand}. {d.booked ? `${hub?.win || 'Booked'}.` : `Not ${(hub?.win || 'booked').toLowerCase()}.`}</p></div><div className="ah-line">{again && <button className="ah-btn" onClick={again}>Try it again</button>}<button className="ah-ghost" onClick={onClose}>Back</button></div></div>
      <div className="ah-line" style={{ gap: 34 }}>{d.was != null && <div><p className="ah-soft">Real call</p><b style={{ fontSize: 28 }}>{pc(d.was)}</b></div>}<div><p className="ah-soft">{d.was != null ? 'Your redo' : 'Your score'}</p><b className={tone(d.score)} style={{ fontSize: 28 }}>{pc(d.score)}</b></div></div>
      {b.headline && <p style={{ fontSize: 15, lineHeight: 1.55 }}>{b.headline}</p>}
      <div className="ah-row" style={{ gap: 14 }}>{[['What went well', b.went_well, 'ah-good'], ['Try next time', b.try_next, 'ah-grow']].filter(x => x[1]?.length).map(([t, l, c]) => <div key={t} className={'ah-pick ' + c}><b style={{ fontWeight: 600 }}>{t}</b>{l.map((x, i) => <p key={i} style={{ fontSize: 14, lineHeight: 1.5 }}>{x}</p>)}</div>)}</div>
      {b.say_this && <div className="ah-tile"><p className="ah-soft">Try saying</p><p style={{ fontSize: 15, lineHeight: 1.5 }}>“{b.say_this}”</p></div>}
      {(d.answers || []).filter(a => a.answer !== 'na').sort((a, x) => (a.answer === 'no' ? 0 : 1) - (x.answer === 'no' ? 0 : 1)).map(a => <div key={a.key} className="ah-ans"><b className={a.answer === 'yes' ? 'ah-gt' : 'ah-lt'} style={{ flex: '0 0 34px' }}>{a.answer === 'yes' ? 'Yes' : 'No'}</b><div><div style={{ fontSize: 14.5, fontWeight: 600 }}>{a.label}</div><p className="ah-soft">{a.why}</p></div></div>)}
      {d.transcript?.length > 0 && <details><summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Read the call</summary><div style={{ marginTop: 8 }}>{d.transcript.map((t, i) => <p key={i} style={{ fontSize: 13.5, lineHeight: 1.55, marginBottom: 4 }}><b>{t.role}:</b> {t.text}</p>)}</div></details>}
    </section>)
}
const Chip = ({ v }) => <span className={'ah-pill ' + (v == null ? '' : tone(v))} style={{ background: 'var(--line-soft)' }}>{pc(v)}</span>
const Dots = ({ n }) => <span aria-label={LEVEL[n]} title={LEVEL[n]} style={{ display: 'inline-flex', gap: 3 }}>{[1, 2, 3].map(i => <i key={i} style={{ width: 7, height: 7, borderRadius: 9, background: i <= n ? 'var(--h-acc)' : 'var(--line)' }} />)}</span>
function PracticePage({ profile, staff, redo }) {
  const [tick, setTick] = useState(0), loc = useLocation(), nav = useNavigate(), asked = redo ? loc.state?.redo : null, [live, setLive] = useState(asked ? { what: { call_id: asked }, k: 1 } : null), [res, setRes] = useState(null), [real, setReal] = useState(null)
  const { data: d, err } = useRead('ah_practice', { p_profile: profile || null }, tick)
  useEffect(() => { if (asked) nav(loc.pathname, { replace: true, state: null }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const done = useCallback((id) => { setLive(l => { setRes({ id, what: l?.what }); return null }); setTick(t => t + 1) }, [])
  const go = (what) => { setRes(null); setReal(null); setLive({ what, k: Date.now() }) }
  const top = <Top cap="Practice" title={redo ? 'Redo calls' : 'Practice calls'} sub={(redo ? 'Real calls under 80%, ready to take again. The AI plays the same customer with the same questions.' : 'Take a 1 to 3 minute call with an AI customer, then get a score and tips right after.') + ' It never changes your scorecard.'} />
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
        {redo ? d.redo.map(c => <section key={c.call_id} className="ah-card" style={{ gap: 10 }}><div className="ah-split"><h2>{brandOf(c)}</h2><span className="ah-soft" style={{ fontSize: 12 }}>{day(c.date)}</span></div><p className="ah-soft">{c.outcome}</p><p style={{ fontSize: 14, lineHeight: 1.5, flex: 1 }}>{c.coaching}</p><div className="ah-line" style={{ fontSize: 12.5 }}><span>Real call <Chip v={c.score} /></span><span>Best redo <Chip v={c.redone} /></span>{c.redone != null && <b className={c.redone >= c.score ? 'ah-gt' : 'ah-lt'}>{c.redone >= c.score ? '▲' : '▼'}{Math.abs(Math.round(c.redone - c.score))} pts</b>}</div><div className="ah-line"><button className="ah-btn" disabled={d.full} onClick={() => go({ call_id: c.call_id })}>{c.redone != null ? 'Redo again' : 'Start redo'}</button><button className="ah-ghost" onClick={() => setReal(c.call_id)}>Real call</button></div></section>)
          : d.library.map(s => <section key={s.id} className="ah-card" style={{ gap: 10 }}><div className="ah-split" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}><h2 style={{ fontSize: 15 }}>{s.title}</h2><Dots n={s.level} /></div><div className="ah-soft" style={{ fontSize: 12 }}>{s.brand}{s.outbound ? ' · you call them' : ' · they call in'}</div><p className="ah-soft" style={{ flex: 1 }}>{s.blurb}</p>{s.best != null && <div style={{ fontSize: 12.5 }}>Best score <Chip v={s.best} /></div>}<div><button className="ah-btn" disabled={d.full} onClick={() => go({ scenario_id: s.id })}>Start call</button></div></section>)}
      </div>
      {redo && !d.redo.length && <div className="ah-card"><p>Nothing to redo. None of your calls from the last two weeks scored under 80%.</p></div>}
      {past.length > 0 && <div className="ah-card ah-scroll" style={{ padding: '6px 8px' }}><table className="ah-table"><thead><tr><th>Past calls</th><th>When</th>{redo && <th>Real call</th>}<th>Score</th><th aria-label="Open" /></tr></thead><tbody>{past.map(h => <tr key={h.id}><td>{h.title}</td><td style={{ whiteSpace: 'nowrap' }}>{stamp(h.at)}</td>{redo && <td>{pc(h.was)}</td>}<td><b className={tone(h.score)}>{pc(h.score)}</b></td><td style={{ textAlign: 'right' }}><button className="ah-ghost" onClick={() => { setRes({ id: h.id }); document.querySelector('.main')?.scrollTo?.(0, 0) }}>Open</button></td></tr>)}</tbody></table></div>}
    </>)
}
const Practice = (p) => <PracticePage {...p} />
const Redo = (p) => <PracticePage {...p} redo />

function Ask({ profile, staff }) {
  const acc = useHub(), loc = useLocation(), nav = useNavigate()
  const { data: d, err } = useRead('ah_chat_list', { p_profile: profile || null })
  const [mine, setMine] = useState([]), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState('')
  const end = useRef(null), asked = useRef(false)
  const items = [...(d?.items || []), ...mine]
  useEffect(() => { if (mine.length) end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [mine])
  async function send(text) {
    const t = text.trim(); if (t.length < 3 || busy) return
    setBusy(true); setMsg(''); setQ(''); setMine(m => [...m, { q: t }])
    try { const x = await fn({ op: 'ask', q: t, profile: profile || undefined }); setMine(m => m.map((y, k) => (k === m.length - 1 ? { ...y, a: x.a } : y))); cache.delete('ah_chat_list' + JSON.stringify({ p_profile: profile || null })) } catch (e) { setMsg(e.message); setQ(t); setMine(m => m.slice(0, -1)) }
    setBusy(false)
  }
  // A question typed on Home (or "Ask how to do this") is asked as soon as this page opens.
  useEffect(() => { const t = loc.state?.ask; if (t && !asked.current) { asked.current = true; nav(loc.pathname, { replace: true, state: null }); send(t) } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Top cap={staff ? 'Try it on their behalf' : 'An AI coach that knows your calls'} title="Ask my coach" sub={staff ? 'You see what they asked. Your own test questions aren’t saved.' : 'Your coach can see what you ask here.'} />
      <Bad>{err}</Bad>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <div className="ah-card" style={{ flex: '1 1 260px', gap: 8 }}><span className="ah-cap" style={{ marginBottom: 4 }}>Common questions</span>{topicsOf(acc).map(t => <button key={t} className="ah-ghost" style={{ justifyContent: 'space-between', textAlign: 'left' }} disabled={busy} onClick={() => send(t)}>{t}<span aria-hidden="true">›</span></button>)}</div>
        <section className="ah-card" aria-label="Chat" style={{ flex: '999 1 520px', padding: 22 }}><div className="ah-line"><Spark /><h2 style={{ fontSize: 17 }}>Ask my coach</h2></div>
          <div aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {!d && !err && <p className="ah-soft">Loading…</p>}
            {d && !items.length && <p className="ah-soft">Pick a question on the left or type your own. The coach can see the scored calls from the last 30 days.</p>}
            {items.map((x, k) => <React.Fragment key={k}><div style={{ alignSelf: 'flex-end', maxWidth: '82%', background: 'var(--h-side)', color: '#fff', borderRadius: '14px 14px 4px 14px', padding: '11px 14px', fontSize: 14, lineHeight: 1.5 }}>{x.q}</div><div style={{ alignSelf: 'flex-start', maxWidth: '90%', background: 'var(--canvas)', border: '1px solid var(--line-soft)', borderRadius: '14px 14px 14px 4px', padding: '12px 16px', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{x.a || 'Reading the calls…'}</div></React.Fragment>)}
          </div>
          <Bad>{msg}</Bad>
          <form ref={end} style={{ display: 'flex', gap: 8 }} onSubmit={e => { e.preventDefault(); send(q) }}><input type="text" aria-label="Your question" placeholder="e.g. Why did my call on Tuesday score 62?" maxLength={600} value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1, minWidth: 0, minHeight: 48 }} /><button className="ah-btn" disabled={busy || q.trim().length < 3}>Ask</button></form>
        </section>
      </div>
    </>)
}
const has = (hub, k) => !k || !hub?.modules || hub.modules.includes(k)   // modules the client has
const View = { '': Home, scorecard: Scorecard, calls: Calls, sessions: Sessions, practice: Practice, redo: Redo, ask: Ask, wins: Wins }

export default function AgentHub() {
  const acc = useAgentHub(), nav = useNavigate(), loc = useLocation()
  const page = loc.pathname.replace(/^\/my-coaching\/?/, '').replace(/\/+$/, '')
  useEffect(() => { document.querySelector('.main')?.scrollTo?.(0, 0) }, [page])
  if (!acc) return <div className="ah"><style>{CSS}</style><div className="ah-skel" /></div>
  if (!acc.mine) return <div className="ah"><style>{CSS}</style><div className="ah-card"><h2>My coaching isn’t turned on for you yet</h2><p className="ah-soft">Your scorecard is still under My scorecard.</p></div></div>
  const P = (has(acc.hub, page) && View[page]) || Home
  return <div className="ah" style={theme(acc.hub)}><style>{CSS}</style><P go={(p, state) => nav('/my-coaching' + (p ? '/' + p : ''), { state })} /></div>
}

// ---------- coaches ----------
function CoachForm({ form, setForm, sheet, busy, run }) {
  return (
    <section className="ah-card" ref={el => { if (el && el.dataset.k !== form.a.id) { el.dataset.k = form.a.id; el.scrollIntoView({ block: 'center', behavior: 'smooth' }) } }}><div className="ah-split"><h2>Coach {form.a.name}</h2><button className="ah-ghost" onClick={() => setForm(null)}>Close</button></div>
        <div className="ah-tabs">{[['focus', 'Set their focus'], ['kudos', 'Give kudos'], ['note', 'Add session notes']].map(([k, l]) => <button key={k} aria-current={form.kind === k ? 'page' : undefined} onClick={() => setForm({ ...form, kind: k, text: '' })}>{l}</button>)}</div>
        {form.kind === 'focus' && <><label className="f">Step to work on<select value={form.step} onChange={e => setForm({ ...form, step: e.target.value })}><option value="">Pick automatically each week</option>{sheet.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>{form.step && <label className="f">Your tip (optional)<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label>}<div><button className="ah-btn" disabled={busy} onClick={() => run('ah_set_focus', { p_profile: form.a.id, p_step: form.step || null, p_note: form.text }, () => setForm(null))}>Save focus</button></div></>}
        {form.kind === 'kudos' && <><label className="f">Kudos<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label><div><button className="ah-btn" disabled={busy || form.text.trim().length < 3} onClick={() => run('ah_give_kudos', { p_profile: form.a.id, p_body: form.text }, () => setForm(null))}>Send kudos</button></div></>}
        {form.kind === 'note' && <><label className="f">Day you met<input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} style={{ alignSelf: 'flex-start' }} /></label><label className="f">What you worked on<textarea value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} /></label><label className="f">What they agreed to<textarea value={form.agreed} onChange={e => setForm({ ...form, agreed: e.target.value })} /></label><p className="ah-soft">{first(form.a.name)} can read these notes.</p><div><button className="ah-btn" disabled={busy || form.text.trim().length < 3} onClick={() => run('ah_add_note', { p_profile: form.a.id, p_date: form.date, p_worked: form.text, p_agreed: form.agreed }, () => setForm(null))}>Save notes</button></div></>}
    </section>)
}
function PracticeSettings({ d, busy, run }) {
  const [on, setOn] = useState(d.settings.practice_on), [limit, setLimit] = useState(String(d.settings.limit))
  const left = Math.max(0, d.settings.limit - d.spent)
  return (
    <section className="ah-card"><div><h2>Practice and redo calls</h2><p className="ah-soft">About ${Number(d.spent).toFixed(2)} of ${Number(d.settings.limit).toFixed(0)} used this month, so roughly {Math.floor(left / 0.25)} calls left. They stop on their own at the limit.</p></div>
      <div className="ah-line"><label className="ah-line" style={{ cursor: 'pointer' }}><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} />Agents can use them</label><label className="ah-line">Monthly limit $<input type="number" min="0" max="1000" value={limit} onChange={e => setLimit(e.target.value)} style={{ width: 100 }} /></label>
        <button className="ah-btn" disabled={busy || limit === '' || (on === d.settings.practice_on && +limit === +d.settings.limit)} onClick={() => run('ah_set_practice', { p_on: on, p_limit: +limit, p_client: d.hub.id })}>Save</button></div></section>)
}
export function AgentHubTeam() {
  const acc = useAgentHub()
  const nav = useNavigate(), loc = useLocation()
  // /agent-coaching/<agent>/<page>. Moving between an agent's pages replaces the address, so Back always returns to the list.
  // Another client's hub is picked with ?client=…; ours needs none.
  const cl = new URLSearchParams(loc.search).get('client'), hub = acc?.hubs?.find(h => h.id === cl) || acc?.hub, qs = hub && !hub.opsis ? `?client=${hub.id}` : ''
  const [whoId, page = ''] = loc.pathname.replace(/^\/agent-coaching\/?/, '').split('/')
  const setPage = (p, state) => nav(`/agent-coaching/${whoId}${p ? '/' + p : ''}${qs}`, { replace: true, state })
  const [tick, setTick] = useState(0), [form, setForm] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [look, setLook] = useState(null)
  const { data: d, err } = useRead('ah_team', hub ? { p_client: hub.id } : null, tick)
  const run = useCallback(async (fn, args, done) => { setBusy(true); setMsg(''); try { await call(fn, args); setTick(t => t + 1); refreshAgentHub(); done?.() } catch (e) { setMsg(e.message) } setBusy(false) }, [])
  const openForm = (a, kind) => setForm({ a, kind, step: a.focus || '', text: '', date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), agreed: '' })
  const wrap = (x) => <HubCtx.Provider value={hub || null}><div className="ah" style={theme(hub)}><style>{CSS}</style>{x}</div></HubCtx.Provider>
  if (acc && !acc.staff) return wrap(<div className="ah-card"><p className="ah-soft">This page isn’t part of your access.</p></div>)
  if (whoId) {
    const P = View[page] || Home, who = d?.agents.find(a => a.id === whoId)
    if (err) return wrap(<Bad>{err}</Bad>)
    if (!d) return wrap(<div className="ah-skel" />)
    if (!who) return wrap(<div className="ah-card"><p className="ah-soft">That agent isn’t on the list.</p><div><button className="ah-ghost" onClick={() => nav('/agent-coaching' + qs, { replace: true })}>Back to all agents</button></div></div>)
    const act = <div className="ah-line" style={{ gap: 8 }}><button className="ah-btn" onClick={() => openForm(who, 'kudos')}>♥ Send kudos</button><button className="ah-ghost" onClick={() => openForm(who, 'focus')}>Change focus</button><button className="ah-ghost" onClick={() => openForm(who, 'note')}>Add session notes</button></div>
    return wrap(<><div className="ah-split"><div className="ah-crumb"><button className="ah-more" style={{ minHeight: 0 }} onClick={() => nav('/agent-coaching' + qs, { replace: true })}>Agent coaching hub</button><span aria-hidden="true">/</span><b style={{ color: 'var(--ink)', fontWeight: 600 }}>{who.name}</b>{!who.on && <span>· not turned on for them yet</span>}</div></div>
      <div className="ah-tabs" role="navigation" aria-label="Pages">{PAGES.filter(([k]) => has(hub, k)).map(([k, l]) => <button key={k} aria-current={page === k ? 'page' : undefined} onClick={() => setPage(k)}>{l}</button>)}</div>
      <Bad>{msg}</Bad>
      {form && <CoachForm form={form} setForm={setForm} sheet={d.sheet} busy={busy} run={run} />}
      <P key={who.id + page + tick} profile={who.id} staff act={act} go={(p, state) => { setPage(p, state); document.querySelector('.main')?.scrollTo?.(0, 0) }} /></>)
  }
  if (err) return wrap(<Bad>{err}</Bad>)
  if (!d) return wrap(<div className="ah-skel" />)
  const label = Object.fromEntries((d.sheet || []).map(s => [s.key, s.label])), off = d.agents.filter(a => !a.on)
  return wrap(
    <>
      {acc?.hubs?.length > 1 && <div className="ah-line"><label className="f" style={{ flexDirection: 'row', alignItems: 'center' }}>Client<select value={hub.id} onChange={e => { setForm(null); setLook(null); const n = acc.hubs.find(h => h.id === e.target.value); nav('/agent-coaching' + (n.opsis ? '' : `?client=${n.id}`), { replace: true }) }}>{acc.hubs.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>{hub.logo && <img src={hub.logo} alt={hub.name} style={{ height: 36, maxWidth: 180, objectFit: 'contain' }} />}</div>}
      <div className="ah-split"><Top cap="Coaching & training" title="Agent coaching hub" sub={`${d.agents.length} agents. Open anyone to see exactly what they see, set their focus or send kudos.`} />{d.can_switch && off.length > 0 && <button className="ah-btn" disabled={busy} onClick={() => { if (window.confirm(`Turn the hub on for ${off.length} agent${off.length === 1 ? '' : 's'}? They’ll see their new scores right away.`)) run('ah_set_on', { p_profiles: off.map(a => a.id), p_on: true }) }}>Turn on for everyone</button>}</div>
      <Bad>{msg}</Bad>
      {d.looks.length > 0 && <section className="ah-card"><h2>Second looks to answer ({d.looks.length})</h2>{d.looks.map(l => <div key={l.id} style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}><p style={{ fontSize: 14.5 }}><b>{l.agent}:</b> {l.note}</p>{look?.id === l.id ? <><CallCard id={l.call_id} profile={l.profile} staff onClose={() => setLook(null)} /><label className="f">Your answer to {first(l.agent)}<textarea value={look.reply} onChange={e => setLook({ ...look, reply: e.target.value })} /></label><div><button className="ah-btn" disabled={busy || look.reply.trim().length < 3} onClick={() => run('ah_second_look_reply', { p_id: l.id, p_reply: look.reply }, () => setLook(null))}>Send answer</button></div></> : <div><button className="ah-ghost" onClick={() => setLook({ id: l.id, reply: '' })}>Open and answer</button></div>}</div>)}</section>}
      <div className="ah-roster">{d.agents.map(a => (
        <div key={a.id} className="ah-card" style={{ padding: 18 }}>
          <button className="ah-who" onClick={() => nav('/agent-coaching/' + a.id + qs)}>
            <span className="ah-line" style={{ flexWrap: 'nowrap' }}><span className="ah-av">{a.name.split(/\s+/).map(x => x[0]).join('').slice(0, 2)}</span><span style={{ minWidth: 0 }}><b className="nm" style={{ display: 'block', fontWeight: 600, fontSize: 15.5 }}>{a.name}</b><span className="ah-soft">{a.n} scored call{a.n === 1 ? '' : 's'} in 30 days{a.on ? `, ${a.reviewed || 0} reviewed` : ''}</span>{a.on && (a.wk?.of > 0 || a.first_pick) && <span className={a.first_pick ? 'ah-gt' : 'ah-soft'} style={{ display: 'block', fontSize: 13 }}>{a.first_pick ? '🎉 First pick this week. ' : ''}{a.wk?.of > 0 ? `${a.wk.n} of ${a.wk.of} calls reviewed this week` : ''}</span>}</span></span>
            <span className="ah-line" style={{ gap: 22 }}><span><b style={{ fontSize: 23 }}>{pc(a.week)}</b> <span className="ah-soft">this week</span></span><span><b style={{ fontSize: 23 }}>{pc(a.avg)}</b> <span className="ah-soft">30 days</span></span></span>
            <span className="ah-soft"><b style={{ color: 'var(--ink)', fontWeight: 600 }}>Focus:</b> {a.focus ? label[a.focus] || a.focus : 'picked automatically'}</span>
          </button>
          <div className="ah-split" style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12, marginTop: 'auto' }}>{d.can_switch ? <label className="ah-line" style={{ cursor: 'pointer', fontSize: 14 }}><input type="checkbox" checked={a.on} disabled={busy} onChange={e => run('ah_set_on', { p_profiles: [a.id], p_on: e.target.checked })} />{a.on ? 'Hub is on' : 'Hub is off'}</label> : <span className="ah-soft">{a.on ? 'Hub is on' : 'Hub is off'}</span>}
            <button className="ah-ghost" onClick={() => openForm(a, 'focus')}>Coach</button></div>
        </div>))}</div>
      {d.can_switch && <PracticeSettings key={d.settings.practice_on + '-' + d.settings.limit} d={d} busy={busy} run={run} />}
      {form && <CoachForm form={form} setForm={setForm} sheet={d.sheet} busy={busy} run={run} />}
    </>)
}
