// ============================================================
//  TURRI GUIDE (12/9, Brittney) — Turri walks people through Command Center.
//  - Sidebar tour: on someone's first login, a Turri card OPENS each sidebar tab THEY can open (and rings it in the menu)
//    (from the menu's own allowed-pages list, getNavIndex) in their menu order, plus Turri's button and
//    the profile menu. Back / Next / Skip; Esc skips.
//  - Page tours: the first time someone opens a page that has steps, a short tour of that page.
//  - "Ask Turri" box on the card (uses the Turri assistant) when it's turned on.
//  - Wording, on/off and restarts: Admin settings › Configuration › Turri guide (GuideSetup.jsx).
//  - Replay: window.dispatchEvent(new CustomEvent('cc:guide-start', { detail: { tour: 'sidebar' | '/path', preview } }))
//    ("Show me around" in the profile menu). Preview runs don't record anything.
//  Data: guide_settings (cfg), guide_steps, guide_progress (one row per person per tour, done / skipped).
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import DOMPurify from 'dompurify'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { getNavIndex } from './Sidebar'
import { mdToHtml } from './Turri'

const SPECIAL = { _turri: '.tu-btn', _profile: '.hd-avatar-btn' }
const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && el.offsetParent !== null }

function findTarget(step) {
  const t = step?.target
  if (!t || t === '_welcome' || t === '_finish') return null
  try {
    if (SPECIAL[t]) return document.querySelector(SPECIAL[t])
    if (t.startsWith('/')) return [...document.querySelectorAll('.sidebar a[href]')].find((a) => a.getAttribute('href') === t && visible(a)) || null
    return document.querySelector(t)
  } catch { return null }
}

export default function TurriGuide() {
  const { session } = useAuth()
  const me = session?.user?.id
  const location = useLocation()
  const navigate = useNavigate()
  const [cfg, setCfg] = useState(null)
  const [steps, setSteps] = useState([])
  const [done, setDone] = useState(null)          // Set of tours this person finished or skipped
  const [first, setFirst] = useState('')
  const [run, setRun] = useState(null)            // { tour, list, i, preview }
  const [rect, setRect] = useState(null)
  const [, setTick] = useState(0)
  const [ask, setAsk] = useState({ q: '', busy: false, a: '' })
  const cardRef = useRef(null)

  const load = useCallback(async () => {
    if (!me) return
    const [s, st, pr, p] = await Promise.all([
      supabase.from('guide_settings').select('cfg').maybeSingle(),
      supabase.from('guide_steps').select('id, tour, sort, target, title, body').eq('enabled', true).order('sort'),
      supabase.from('guide_progress').select('tour').eq('profile_id', me),
      supabase.from('profiles').select('full_name').eq('id', me).maybeSingle(),
    ])
    if (s.error || st.error) return          // tables not there (live before switch-over) → stay quiet
    setCfg(s.data?.cfg || {})
    setSteps(st.data || [])
    setDone(new Set((pr.data || []).map((r) => r.tour)))
    setFirst(String(p.data?.full_name || '').split(' ')[0] || 'there')
  }, [me])
  useEffect(() => { load() }, [load])

  const sidebarList = useCallback(() => {
    const nav = getNavIndex() || []
    const order = new Map(nav.map((n, i) => [n.to, i]))
    const all = steps.filter((s) => s.tour === 'sidebar')
    const head = all.filter((s) => s.target === '_welcome' || (s.target?.startsWith('_') && s.sort < 10))
    const tabs = all.filter((s) => s.target?.startsWith('/') && order.has(s.target)).sort((a, b) => order.get(a.target) - order.get(b.target))
    const seen = new Set(); const tabsOnce = tabs.filter((s) => (seen.has(s.target) ? false : seen.add(s.target)))
    const tail = all.filter((s) => s.target?.startsWith('_') && s.target !== '_welcome' && s.sort >= 10 && (!SPECIAL[s.target] || document.querySelector(SPECIAL[s.target])))
    return [...head, ...tabsOnce, ...tail]
  }, [steps])

  const start = useCallback((tour, preview = false) => {
    const list = tour === 'sidebar' ? sidebarList() : steps.filter((s) => s.tour === tour)
    if (!list.length) return false
    setAsk({ q: '', busy: false, a: '' })
    setRun({ tour, list, i: 0, preview, from: window.location.pathname })
    return true
  }, [steps, sidebarList])

  // first login → sidebar tour (give the menu a moment to build its allowed-pages list)
  useEffect(() => {
    if (!cfg || !done || run || !cfg.sidebar_on || done.has('sidebar')) return
    const t = setTimeout(() => start('sidebar'), 1200)
    return () => clearTimeout(t)
  }, [cfg, done, run, start])
  // first visit to a page → its page tour (after the sidebar tour is out of the way)
  useEffect(() => {
    if (!cfg || !done || run || !cfg.pages_on) return
    if (cfg.sidebar_on && !done.has('sidebar')) return
    const path = location.pathname
    if (done.has(path) || !steps.some((s) => s.tour === path)) return
    const t = setTimeout(() => start(path), 700)
    return () => clearTimeout(t)
  }, [cfg, done, run, location.pathname, steps, start])
  // replay / preview from anywhere
  useEffect(() => {
    const h = (e) => { const d = e.detail || {}; start(d.tour || 'sidebar', !!d.preview) }
    window.addEventListener('cc:guide-start', h)
    const r = () => load()
    window.addEventListener('cc:guide-reload', r)
    return () => { window.removeEventListener('cc:guide-start', h); window.removeEventListener('cc:guide-reload', r) }
  }, [start, load])

  const step = run ? run.list[run.i] : null
  // 12/9 (Brittney): the sidebar tour OPENS each tab as it goes (then highlights it in the menu)
  useEffect(() => {
    if (run?.tour === 'sidebar' && step?.target?.startsWith('/') && window.location.pathname !== step.target) navigate(step.target)
  }, [run?.tour, step, navigate])
  // follow the highlighted element
  useEffect(() => {
    if (!step) { setRect(null); return }
    const el = findTarget(step)
    if (el) { try { el.scrollIntoView({ block: 'nearest' }) } catch { /* old browser */ } }
    const measure = () => { const e2 = findTarget(step); setRect(e2 && window.innerWidth >= 900 ? e2.getBoundingClientRect() : null); setTick((x) => x + 1) }
    measure()
    const t = setTimeout(measure, 250), t2 = setTimeout(measure, 700)
    window.addEventListener('resize', measure); window.addEventListener('scroll', measure, true)
    return () => { clearTimeout(t); clearTimeout(t2); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true) }
  }, [step])

  const finish = useCallback(async (status) => {
    const r = run
    setRun(null)
    // the sidebar tour opened tabs along the way: bring them back to where they started
    if (r?.tour === 'sidebar' && r.from && window.location.pathname !== r.from) navigate(r.from)
    if (!r || r.preview || !me) return
    setDone((d) => new Set([...(d || []), r.tour]))
    await supabase.from('guide_progress').upsert({ profile_id: me, tour: r.tour, status, at: new Date().toISOString() })
  }, [run, me, navigate])
  const next = () => (run.i + 1 >= run.list.length ? finish('done') : (setAsk({ q: '', busy: false, a: '' }), setRun({ ...run, i: run.i + 1 })))
  const back = () => run.i > 0 && setRun({ ...run, i: run.i - 1 })
  useEffect(() => {
    if (!run) return
    const k = (e) => { if (e.key === 'Escape') finish('skipped') }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [run, finish])

  async function doAsk(e) {
    e.preventDefault()
    const q = ask.q.trim(); if (!q || ask.busy) return
    setAsk({ ...ask, busy: true, a: '' })
    let a
    try {
      const { data } = await supabase.functions.invoke('turri', { body: { message: `(Asked from the Turri guide while looking at "${step.title}" on ${location.pathname}) ${q}` } })
      a = data?.reply || data?.error || "Sorry, I couldn't answer just now. Try the Turri button at the top."
    } catch { a = "Sorry, I couldn't reach Turri just now." }
    setAsk({ q: '', busy: false, a })
  }

  if (!step) return null
  const wide = typeof window !== 'undefined' && window.innerWidth >= 900
  const W = 380
  let pos
  if (rect && wide) {
    if (rect.left < 320) pos = { left: rect.right + 18, top: Math.max(12, Math.min(rect.top - 24, window.innerHeight - 340)) }
    else pos = { left: Math.max(12, Math.min(rect.right - W, window.innerWidth - W - 12)), top: rect.bottom + 14 }
  }
  const fill = (s) => String(s || '').replace(/\{first\}/g, first)
  const total = run.list.length
  const ring = rect && wide ? { position: 'fixed', left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8, borderRadius: 10, boxShadow: '0 0 0 4px rgba(250,204,21,.9), 0 0 0 9999px rgba(10,30,36,.35)', pointerEvents: 'none', zIndex: 9998, transition: 'all .2s ease' } : null
  return (
    <>
      {ring ? <div aria-hidden="true" style={ring} /> : <div aria-hidden="true" style={{ position: 'fixed', inset: 0, background: 'rgba(10,30,36,.35)', zIndex: 9998 }} />}
      <div ref={cardRef} role="dialog" aria-modal="false" aria-label={'Turri guide: ' + fill(step.title)}
        style={{ position: 'fixed', zIndex: 9999, width: wide ? W : 'calc(100vw - 32px)', maxWidth: W, boxSizing: 'border-box', background: 'var(--surface, #fff)', color: 'var(--ink)', borderRadius: 16, boxShadow: '0 18px 50px rgba(8,30,36,.3)', padding: 18, display: 'flex', flexDirection: 'column', gap: 10,
          ...(pos || (wide ? { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' } : { left: 16, right: 16, bottom: 16, margin: '0 auto' })) }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span aria-hidden="true" style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--accent-bg, #E3F1F3)', display: 'grid', placeItems: 'center', fontSize: 20 }}>🪼</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{fill(step.title)}</div>
            <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{run.preview ? 'Preview · ' : ''}Step {run.i + 1} of {total}{run.tour === 'sidebar' ? ' · your menu' : ' · this page'}</div>
          </div>
          <button type="button" onClick={() => finish('skipped')} aria-label="Close the tour" style={{ border: 0, background: 'none', color: 'var(--ink-soft)', fontSize: 20, cursor: 'pointer', width: 32, height: 32 }}>×</button>
        </div>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, whiteSpace: 'pre-line' }}>{fill(step.body)}</p>
        {!rect && step.target?.startsWith('/') && wide && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>It's inside one of the menu groups on the left. Click the group to open it.</div>}
        <div aria-hidden="true" style={{ display: 'flex', gap: 4 }}>
          {run.list.map((_, j) => <span key={j} style={{ flex: 1, height: 4, borderRadius: 2, background: j <= run.i ? 'var(--accent, #0E5E6F)' : 'var(--line, #DDE5E8)' }} />)}
        </div>
        {cfg?.ask_on !== false && (
          <form onSubmit={doAsk} style={{ display: 'grid', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            {ask.a && <div style={{ fontSize: 12.5, lineHeight: 1.5, background: 'var(--canvas)', borderRadius: 10, padding: '8px 10px', maxHeight: 160, overflowY: 'auto' }} dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(mdToHtml(ask.a)) }} />}
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={ask.q} onChange={(e) => setAsk({ ...ask, q: e.target.value })} placeholder={ask.busy ? 'Turri is thinking…' : 'Ask Turri about this…'} aria-label="Ask Turri a question"
                style={{ flex: 1, minWidth: 0, height: 36, border: '1px solid var(--line)', borderRadius: 9, padding: '0 10px', font: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }} />
              <button type="submit" disabled={ask.busy || !ask.q.trim()} className="btn btn-ghost" style={{ fontSize: 13 }}>Ask</button>
            </div>
          </form>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" onClick={() => finish('skipped')} style={{ border: 0, background: 'none', color: 'var(--ink-soft)', font: 'inherit', fontSize: 13, cursor: 'pointer', padding: '8px 2px' }}>{run.tour === 'sidebar' ? 'Skip tour' : "Don't show again"}</button>
          <span style={{ flex: 1 }} />
          {run.i > 0 && <button type="button" className="btn btn-ghost" onClick={back} style={{ fontSize: 13 }}>Back</button>}
          <button type="button" className="btn btn-primary" onClick={next} style={{ fontSize: 13 }} autoFocus>{run.i + 1 >= total ? (run.tour === 'sidebar' ? "Let's go" : 'Got it') : 'Next'}</button>
        </div>
      </div>
    </>
  )
}
