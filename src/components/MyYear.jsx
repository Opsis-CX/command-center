import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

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
  teal: ['#245866', '#ffffff'], blue: ['#0077B6', '#ffffff'], cyan: ['#00E6E6', '#00312f'], night: ['#0d1518', '#ffffff'], sand: ['#f3e6cf', '#3d2f14'], rose: ['#f6d9dc', '#5a1f2a'],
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
.my-board{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));grid-auto-rows:112px;grid-auto-flow:dense;gap:10px}
.my-tile{position:relative;border-radius:14px;overflow:hidden;display:flex;align-items:center;justify-content:center;padding:14px;text-align:center;font-weight:600;font-size:15px;line-height:1.35;overflow-wrap:anywhere}
.my-board.edit{grid-auto-rows:140px}
.my-board.edit .my-tile:not(.pic){padding-top:42px}
.my-board.edit .done{display:none}
.my-tile .tools button[aria-pressed=true]{background:var(--passed);color:#fff}
.my-tile.pic{grid-row:span 2;padding:0;background:var(--line-soft)}
.my-tile.pic img{width:100%;height:100%;object-fit:cover;display:block}
.my-tile .cap{position:absolute;left:0;right:0;bottom:0;padding:26px 12px 10px;font-size:13.5px;color:#fff;text-align:left;background:linear-gradient(transparent,rgba(0,0,0,.78))}
.my-tile .done{position:absolute;top:8px;left:8px;background:#fff;color:#1f6b42;border-radius:999px;font-size:11px;font-weight:700;padding:2px 9px}
.my-tile .tools{position:absolute;top:6px;right:6px;display:flex;gap:4px}
.my-tile .tools button{border:0;border-radius:7px;min-width:28px;height:28px;background:rgba(255,255,255,.92);color:#0d1518;font:600 12px var(--font-body);cursor:pointer}
.my-hab{display:flex;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid var(--line-soft);flex-wrap:wrap}
.my-hab:last-child{border-bottom:0}
.my-rnd{width:36px;height:36px;border-radius:50%;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:18px;cursor:pointer;line-height:1}
.my-rnd:disabled{opacity:.4;cursor:default}
.my-chk{border:1px solid var(--line);border-radius:999px;padding:8px 16px;background:var(--surface);color:var(--ink);font:600 13px var(--font-body);cursor:pointer}
.my-chk.on{background:var(--passed-bg);border-color:var(--passed);color:var(--passed)}
.my-dot{width:12px;height:12px;border-radius:50%;border:1.5px solid var(--line);box-sizing:border-box}
.my-dot.on{background:var(--passed);border-color:var(--passed)}
@media (max-width:560px){.my-board{grid-template-columns:1fr 1fr;grid-auto-rows:100px}.my-board.edit{grid-auto-rows:150px}.my-tile{font-size:13.5px;padding:10px}}
`

export function Board({ word, statement, tiles, tools }) {
  return (
    <div>
      <style>{CSS}</style>
      {word && <div style={{ fontSize: 'clamp(30px, 6vw, 46px)', fontWeight: 700, lineHeight: 1.1, letterSpacing: '-.02em', color: 'var(--accent)', overflowWrap: 'anywhere' }}>{word}</div>}
      {statement && <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: 1.55, maxWidth: 680, whiteSpace: 'pre-wrap' }}>{statement}</p>}
      {tiles.length > 0 && <div className={"my-board" + (tools ? " edit" : "")} style={{ marginTop: word || statement ? 18 : 0 }}>
        {tiles.map(t => {
          const [bg, ink] = COLORS[t.color] || COLORS.teal
          return (
            <div key={t.id} className={'my-tile' + (t.image_path ? ' pic' : '')} style={t.image_path ? undefined : { background: bg, color: ink }}>
              {t.image_path ? <>{t.url && <img src={t.url} alt={t.body || 'Vision board picture'} />}{t.body && <span className="cap">{t.body}</span>}</> : t.body}
              {t.done && <span className="done">It happened!</span>}
              {tools && <span className="tools">{tools(t)}</span>}
            </div>
          )
        })}
      </div>}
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
  return (
    <div className="modal-back open" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="My 2027" style={{ width: 820 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <b style={{ fontSize: 17 }}>Good {h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}{first ? `, ${first}` : ''}</b>
          <button type="button" className="btn btn-ghost" autoFocus onClick={() => setOpen(false)}>Close</button>
        </div>
        {started ? <>
          <Board word={board?.word} statement={board?.statement} tiles={tiles} />
          {habits.length > 0 && <div style={{ marginTop: 20 }}><Habits my={my} userId={user.id} /></div>}
        </> : <p style={{ margin: 0, fontSize: 16, lineHeight: 1.6 }}>What are you speaking into existence in 2027? Make a vision board and it will greet you once a day when you log in. Only you can see it unless you choose to share it.</p>}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 22 }}>
          <button type="button" className="btn btn-primary" onClick={() => { setOpen(false); if (!started) navigate('/my-2027') }}>{started ? 'Start my day' : 'Make my board'}</button>
          <button type="button" className="btn btn-ghost" onClick={() => { setOpen(false); if (started) navigate('/my-2027') }}>{started ? 'Edit my board' : 'Not now'}</button>
        </div>
      </div>
    </div>
  )
}
