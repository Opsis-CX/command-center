import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Scene, dress } from './MyYearScenes'

// ============================================================
// MY 2027 (Becky, 12/28/2026) — vision board + private daily habits.
//   • The board opens by itself once a day, the first time a person opens the app (MyYearDaily).
//   • Boards are private to their owner, admins included, unless the owner shares theirs. Habits are always private.
//   • Who has it is set in my_year_settings.audience: preview (Becky) → team → everyone. Database: my_year_2027.
// ============================================================

const pad = (n) => String(n).padStart(2, '0')
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const lastDays = (n) => Array.from({ length: n }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (n - 1 - i)); return d })

export const COLORS = {
  gold: ['#ffc247', '#2c2005'],  teal: ['#245866', '#ffffff'], blue: ['#0077B6', '#ffffff'], cyan: ['#00E6E6', '#00312f'], night: ['#0d1518', '#ffffff'], sand: ['#f3e6cf', '#3d2f14'], rose: ['#f6d9dc', '#5a1f2a'],
}
export const PRESETS = [
  { name: 'Water', icon: '💧', target: 8, unit: 'glasses' },
  { name: 'Steps', icon: '👟', target: 5000, unit: 'steps' },
  { name: 'Stretch or move', icon: '🤸', target: null, unit: null },
  { name: 'Healthy meal', icon: '🥗', target: null, unit: null },
  { name: 'Get outside', icon: '🌤️', target: null, unit: null },
  { name: 'Read', icon: '📖', target: null, unit: null },
  { name: 'Quiet time', icon: '🙏', target: null, unit: null },
  { name: 'Screens off on time', icon: '🌙', target: null, unit: null },
]

export async function withUrls(tiles) {
  const paths = tiles.filter(t => t.image_path).map(t => t.image_path)
  if (!paths.length) return tiles
  const { data } = await supabase.storage.from('vision-boards').createSignedUrls(paths, 21600)
  const by = Object.fromEntries((data || []).map(x => [x.path, x.signedUrl]))
  return tiles.map(t => ({ ...t, url: by[t.image_path] }))
}

export function useMyYear(userId, ready = true) {
  const [s, setS] = useState({ loading: true, info: null, board: null, tiles: [], habits: [], days: [], err: '' })
  const reload = useCallback(async () => {
    if (!userId) return
    const { data: info, error } = await supabase.rpc('my_year_info')
    if (error || !info?.on) { setS(x => ({ ...x, loading: false, info: info || { on: false }, err: error?.message || '' })); return }
    const [b, t, h, d] = await Promise.all([
      supabase.from('vision_boards').select('*').eq('profile_id', userId).maybeSingle(),
      supabase.from('vision_tiles').select('*').eq('profile_id', userId).order('sort'),
      supabase.from('my_habits').select('*').eq('profile_id', userId).eq('active', true).order('sort'),
      supabase.from('my_habit_days').select('*').eq('profile_id', userId).gte('day', dayKey(lastDays(7)[0])),
    ])
    const bad = [b, t, h, d].find(r => r.error)
    const tiles = await withUrls(t.data || [])
    setS({ loading: false, info, board: b.data, tiles, habits: h.data || [], days: d.data || [], err: bad ? bad.error.message : '' })
  }, [userId])
  useEffect(() => { if (ready) reload() }, [reload, ready])
  return { ...s, setS, reload }
}

const CSS = `
@font-face{font-family:'MY Script';src:url(/fonts/kaushan-script-latin-400-normal.woff2) format('woff2');font-display:swap}
@font-face{font-family:'MY Hand';src:url(/fonts/caveat-latin-700-normal.woff2) format('woff2');font-weight:700;font-display:swap}
@font-face{font-family:'MY Verse';src:url(/fonts/cormorant-garamond-latin-600-italic.woff2) format('woff2');font-style:italic;font-weight:600;font-display:swap}
.vb{border-radius:18px;overflow:hidden;background:#123b47;color:#fff}
.vb-hero{position:relative;min-height:250px;display:flex;flex-direction:column;padding:165px 30px 22px;isolation:isolate}
.vb-hero::after{content:'';position:absolute;inset:0 0 auto;height:331px;z-index:-1;background:linear-gradient(180deg,transparent 52%,rgba(18,59,71,.6) 78%,#123b47 100%)}
.vb-hero>svg{z-index:-2;height:330px!important}
.vb-year{font-weight:600;font-size:15px;color:#ffe3a3}
.vb-word{font-family:'MY Script',cursive;font-weight:400;font-size:clamp(58px,13vw,124px);line-height:1;margin:0 0 0 -3px;overflow-wrap:anywhere;text-shadow:0 3px 22px rgba(0,0,0,.35)}
.vb-lead{font-size:clamp(17px,2.2vw,21px);line-height:1.45;font-weight:500;margin:14px 0 0;max-width:46em;text-wrap:pretty}
.vb-more{font-size:15px;line-height:1.65;color:#d5e6ea;margin:12px 0 0;max-width:46em;white-space:pre-wrap}
.vb-body{padding:4px 22px 28px}
.vb-area{font-family:'MY Hand',cursive;font-weight:700;font-size:34px;line-height:1;color:#ffe3a3;margin:26px 4px 14px}
.vb-grid{display:flex;flex-wrap:wrap;gap:12px;justify-content:center}
.vb-t{position:relative;border-radius:12px;overflow:hidden;min-height:168px;display:flex;flex-direction:column;justify-content:flex-end;flex:1 1 190px;padding:16px;box-sizing:border-box;border:0;font-family:var(--font-body);text-align:left;isolation:isolate;overflow-wrap:anywhere;box-shadow:0 8px 20px rgba(0,0,0,.22);font-size:18px;font-weight:600;line-height:1.25;color:#fff}
button.vb-t{cursor:pointer}
button.vb-t:hover{outline:3px solid #ffe3a3;outline-offset:2px}
button.vb-t:focus-visible{outline:3px solid #fff;outline-offset:2px}
.vb-t.scene,.vb-t.photo{flex:1.5 1 250px;min-height:200px;font-size:20px}
.vb-t.scene::after,.vb-t.photo.cap::after{content:'';position:absolute;inset:42% 0 0;z-index:-1;background:linear-gradient(transparent,rgba(5,20,28,.82))}
.vb-t.scene>svg,.vb-t.photo>img{position:absolute;inset:0;z-index:-2;width:100%;height:100%;object-fit:cover}
.vb-t.number{justify-content:center;flex:1.2 1 200px;font-size:16px}
.vb-t.number b{display:block;font-size:46px;line-height:1.02;letter-spacing:-.03em;font-weight:700;margin-bottom:6px}
.vb-t.quote{flex:2.4 1 320px;background:#fffaf0;color:#1d3f4a;justify-content:center;padding:24px 28px;font-family:'MY Verse',Georgia,serif;font-style:italic;font-weight:600;font-size:27px;line-height:1.2}
.vb-t.quote small{font:600 14px var(--font-body);color:#9a5b16;margin-top:12px}
.vb-t.note{background:#fff2b8;color:#25404a;justify-content:center;text-align:center;border-radius:3px;font-family:'MY Hand',cursive;font-weight:700;font-size:29px;line-height:1.05;overflow:visible;margin:4px;max-width:360px}
.vb-t.note::before{content:'';position:absolute;top:-9px;left:50%;width:78px;height:20px;margin-left:-39px;background:rgba(255,255,255,.55);transform:rotate(-2deg)}
.vb-t.note:nth-child(3n){transform:rotate(-1.4deg);background:#ffd9cf}
.vb-t.note:nth-child(3n+1){transform:rotate(1.2deg)}
.vb-t.note:nth-child(3n+2){transform:rotate(-.8deg);background:#cdf3ee}
.vb-t.color{justify-content:center;font-size:23px;font-weight:700}
.vb-yes{position:absolute;top:10px;left:10px;background:#1f8a53;color:#fff;border-radius:999px;font:700 12px var(--font-body);padding:4px 11px;z-index:2}
.my-hab{display:flex;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid var(--line-soft);flex-wrap:wrap}
.my-hab:last-child{border-bottom:0}
.my-rnd{width:36px;height:36px;border-radius:50%;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:18px;cursor:pointer;line-height:1}
.my-rnd:disabled{opacity:.4;cursor:default}
.my-chk{border:1px solid var(--line);border-radius:999px;padding:8px 16px;background:var(--surface);color:var(--ink);font:600 13px var(--font-body);cursor:pointer}
.my-chk.on{background:var(--passed-bg);border-color:var(--passed);color:var(--passed)}
.my-dot{width:12px;height:12px;border-radius:50%;border:1.5px solid var(--line);box-sizing:border-box}
.my-dot.on{background:var(--passed);border-color:var(--passed)}
@media (max-width:560px){.vb-hero{padding:128px 18px 16px;min-height:210px}.vb-hero>svg{height:230px!important}.vb-hero::after{height:231px}.vb-body{padding:0 12px 20px}.vb-t{flex-basis:130px;min-height:140px;font-size:16px;padding:13px}.vb-t.scene,.vb-t.photo{flex-basis:130px;min-height:170px;font-size:17px}.vb-t.number{flex-basis:130px;font-size:14px}.vb-t.number b{font-size:27px}.vb-t.quote{flex-basis:100%;font-size:24px;padding:20px}.vb-t.note{font-size:25px}}
`
const TONES = [['#ffc247', '#2c2005'], ['#00d5d8', '#00312f'], ['#ff8a66', '#3b1206']]

export function Tile({ t, onClick }) {
  const T = onClick ? 'button' : 'div'
  const [cb, ci] = COLORS[t.color] || COLORS.teal, tone = TONES[(t.tone || 0) % TONES.length]
  const style = t.kind === 'color' ? { background: cb, color: ci } : t.kind === 'number' ? { background: tone[0], color: tone[1] } : t.kind === 'photo' ? { background: '#2b5a68' } : undefined
  return (
    <T className={`vb-t ${t.kind}${t.kind === 'photo' && t.body ? ' cap' : ''}`} style={style} {...(onClick ? { type: 'button', onClick: () => onClick(t), 'aria-label': `Edit: ${t.body || 'picture'}` } : {})}>
      {t.kind === 'scene' && <Scene name={t.scene} />}
      {t.kind === 'photo' && t.url && <img src={t.url} alt={t.body || 'Vision board picture'} />}
      {t.kind === 'number' ? <span><b>{t.a}</b>{t.b}</span> : t.kind === 'quote' ? <><span>“{t.a}”</span>{t.b && <small>{t.b}</small>}</> : t.body && <span>{t.body}</span>}
      {t.done && <span className="vb-yes">It happened!</span>}
    </T>
  )
}

export function Hero({ word, statement, year = '2027', short }) {
  const text = (statement || '').trim()
  const cut = text.match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0] || text
  return (
    <div className="vb-hero"><Scene name="sunrise" />
      <div className="vb-year">{year}</div>
      {word && <div className="vb-word">{word}</div>}
      {cut && <p className="vb-lead">{cut}</p>}
      {!short && text.slice(cut.length).trim() && <p className="vb-more">{text.slice(cut.length).trim()}</p>}
    </div>
  )
}

export function Board({ word, statement, tiles, onTile, hero = true }) {
  const dressed = dress(tiles)
  const areas = [...new Set(dressed.map(t => t.area || ''))]
  return (
    <div className="vb"><style>{CSS}</style>
      {hero && <Hero word={word} statement={statement} />}
      {dressed.length > 0 && <div className="vb-body">{areas.map(a => <section key={a}>
        {a && <h3 className="vb-area">{a}</h3>}
        <div className="vb-grid" style={a ? undefined : { marginTop: 18 }}>{dressed.filter(t => (t.area || '') === a).map(t => <Tile key={t.id} t={t} onClick={onTile} />)}</div>
      </section>)}</div>}
    </div>
  )
}

export function Habits({ my, userId, week = false, onRemove }) {
  const { habits, days, setS } = my
  const [err, setErr] = useState('')
  const today = dayKey()
  const timers = useRef({})
  const amountOf = (h, d = today) => Number(days.find(x => x.habit_id === h.id && x.day === d)?.amount || 0)
  const isDone = (h, d = today) => !!days.find(x => x.habit_id === h.id && x.day === d)?.done
  const put = (h, amount) => {
    const row = { habit_id: h.id, profile_id: userId, day: today, amount, done: amount >= Number(h.target || 1) }
    setS(x => ({ ...x, days: [...x.days.filter(y => !(y.habit_id === h.id && y.day === today)), row] }))
    clearTimeout(timers.current[h.id])
    timers.current[h.id] = setTimeout(async () => {
      const { error } = await supabase.from('my_habit_days').upsert(row, { onConflict: 'habit_id,day' })
      setErr(error ? 'That check-in didn’t save. Please try again.' : '')
    }, 350)
  }
  return (
    <div>
      <style>{CSS}</style>
      {err && <div className="login-err" role="alert">{err}</div>}
      {habits.map(h => {
        const n = amountOf(h), t = Number(h.target || 0), done = isDone(h)
        return (
          <div key={h.id} className="my-hab">
            <span aria-hidden="true" style={{ fontSize: 22, width: 28, textAlign: 'center' }}>{h.icon}</span>
            <span style={{ flex: '1 1 130px', minWidth: 0 }}>
              <b style={{ fontSize: 14.5 }}>{h.name}</b>
              {t > 0 && <span style={{ display: 'block', fontSize: 12.5, color: done ? 'var(--passed)' : 'var(--ink-soft)' }}>{n.toLocaleString('en-US')} of {t.toLocaleString('en-US')} {h.unit}{done ? ' ✓' : ''}</span>}
            </span>
            {week && <span style={{ display: 'flex', gap: 5 }} role="img" aria-label={`${lastDays(7).filter(d => isDone(h, dayKey(d))).length} of the last 7 days`}>
              {lastDays(7).map(d => <span key={dayKey(d)} title={d.toLocaleDateString('en-US', { weekday: 'long' })} className={'my-dot' + (isDone(h, dayKey(d)) ? ' on' : '')} />)}
            </span>}
            {t === 0 ? <button type="button" className={'my-chk' + (done ? ' on' : '')} aria-pressed={done} onClick={() => put(h, done ? 0 : 1)}>{done ? '✓ Done today' : 'Mark done'}</button>
              : t <= 30 ? <span style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="my-rnd" aria-label={`One less: ${h.name}`} disabled={n <= 0} onClick={() => put(h, Math.max(0, n - 1))}>−</button>
                <button type="button" className="my-rnd" aria-label={`One more: ${h.name}`} onClick={() => put(h, n + 1)}>+</button>
              </span>
              : <input type="number" inputMode="numeric" min="0" max="200000" value={n || ''} placeholder="Today" aria-label={`${h.name} today`}
                  onChange={e => put(h, Math.min(200000, Math.max(0, Number(e.target.value) || 0)))}
                  style={{ width: 104, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit', fontSize: 14 }} />}
            {onRemove && <button type="button" className="btn btn-ghost" style={{ fontSize: 12, padding: '5px 9px' }} aria-label={`Remove ${h.name}`} onClick={() => onRemove(h)}>Remove</button>}
          </div>
        )
      })}
    </div>
  )
}

// Opens once a day on a home page only, so it never lands on top of a call, a form or a chat.
export function MyYearDaily() {
  const { user } = useAuth()
  const loc = useLocation(), navigate = useNavigate()
  const home = ['/', '/profile', '/home'].includes(loc.pathname)
  const [armed, setArmed] = useState(false)
  const [open, setOpen] = useState(false)
  const [first, setFirst] = useState('')
  const decided = useRef(false)
  useEffect(() => { if (!home || armed) return; const t = setTimeout(() => setArmed(true), 1500); return () => clearTimeout(t) }, [home, armed])
  const my = useMyYear(user?.id, armed)
  const { loading, info, board, tiles, habits, err } = my
  useEffect(() => {
    if (loading || decided.current || !home) return
    decided.current = true
    if (!info?.on || err || board?.show_daily === false || board?.last_shown === dayKey()) return
    // Someone who hasn't started is invited once, not every day.
    const started = tiles.length || habits.length || board?.word || board?.statement
    if (!started && board?.last_shown) return
    supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle().then(({ data }) => setFirst((data?.full_name || '').split(' ')[0]))
    setOpen(true)
    supabase.from('vision_boards').upsert({ profile_id: user.id, last_shown: dayKey() }, { onConflict: 'profile_id' }).then(() => {})
  }, [loading, home]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return
    const f = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f)
  }, [open])
  if (!open) return null
  const h = new Date().getHours()
  const started = tiles.length || habits.length || board?.word || board?.statement
  const go = () => { setOpen(false); navigate('/my-2027') }
  // One goal or verse to hold onto each day; it moves through the whole board before repeating.
  const live = dress(tiles).filter(t => !t.done)
  const n = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000)
  const pick = live.length ? live[n % live.length] : null
  return (
    <div className="modal-back open" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="My 2027" style={{ width: 900, padding: 0 }}>
        <style>{CSS}</style>
        <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'var(--surface)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '12px 20px', borderBottom: '1px solid var(--line)' }}>
          <b style={{ fontSize: 16 }}>Good {h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}{first ? `, ${first}` : ''}</b>
          {started
            ? <span style={{ display: 'flex', gap: 8 }}><button type="button" className="btn btn-ghost" onClick={go}>Edit</button><button type="button" className="btn btn-primary" autoFocus onClick={() => setOpen(false)}>Start my day</button></span>
            : <button type="button" className="btn btn-ghost" autoFocus onClick={() => setOpen(false)}>Not now</button>}
        </div>
        {started ? <>
          <div className="vb" style={{ borderRadius: 0 }}><Hero word={board?.word} statement={board?.statement} short />
            {pick && <div className="vb-body"><h3 className="vb-area" style={{ marginTop: 6 }}>Hold onto this today</h3><div className="vb-grid"><Tile t={pick} /></div></div>}
          </div>
          {habits.length > 0 && <div style={{ padding: '10px 24px 14px' }}><Habits my={my} userId={user.id} /></div>}
          {tiles.length > 1 && <Board tiles={tiles} hero={false} />}
        </> : <div style={{ padding: 24 }}><p style={{ margin: '0 0 18px', fontSize: 16, lineHeight: 1.6 }}>What are you speaking into existence in 2027? Make a vision board and it will greet you once a day when you log in. Only you can see it unless you choose to share it.</p>
          <button type="button" className="btn btn-primary" onClick={go}>Make my board</button></div>}
      </div>
    </div>
  )
}
