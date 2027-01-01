import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { initTheme } from '../lib/theme'

// New Year's (12/31/2026, Brittney):
//  • Dec 31 (ET): a small countdown pill to midnight in the top bar. Nothing else changes.
//  • At midnight, Jan 1 (ET): the whole app turns black & gold with a "Hello, 2027!" banner. It flips live at
//    12:00:00 AM with no refresh, and goes back to each person's own light/dark choice on Jan 2.
//  • The logo is never touched. Anyone with seasonal effects switched off in Settings keeps their normal look.
const ET = 'America/New_York'
function etParts(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false }).formatToParts(now)
  const g = (t) => Number(p.find(x => x.type === t).value)
  return { mo: g('month'), da: g('day'), h: g('hour') % 24, m: g('minute'), s: g('second') }
}
function previewFlag() {   // ?ny=gold shows tomorrow's look in this browser only (?ny=off clears it)
  try {
    const q = new URLSearchParams(window.location.search).get('ny')
    if (q === 'gold') sessionStorage.setItem('cc.ny.preview', '1')
    else if (q === 'off') sessionStorage.removeItem('cc.ny.preview')
    return sessionStorage.getItem('cc.ny.preview') === '1'
  } catch { return false }
}
function phaseNow() {
  if (previewFlag()) return { phase: 'day', left: 0 }
  const { mo, da, h, m, s } = etParts()
  if (mo === 12 && da === 31) return { phase: 'eve', left: 24 * 3600 - (h * 3600 + m * 60 + s) }
  if (mo === 1 && da === 1) return { phase: 'day', left: 0 }
  return { phase: null, left: 0 }
}
const two = (n) => String(n).padStart(2, '0')

const GOLD_CSS = `
html.cc-bg[data-theme="dark"] {
  --ink: #F6EDD2; --ink-soft: #BFAE7C;
  --line: #3B2F10; --line-soft: #2A2208;
  --bg-soft: #14110A; --surface: #0C0C0C; --canvas: #050505;
  --accent: #E3B85A; --accent-bg: #2A2108; --accent-ink: #1A1300;
  --cta: #E3B85A; --cta-ink: #1A1300;
  --sidebar: #050505; --sidebar-soft: #BFAE7C;
  --cal-paper: #0C0C0C; --cal-panel: #14110A; --cal-line: #3B2F10; --cal-line-2: #2A2208; --cal-line-3: #1E1906;
  --cal-ink: #F6EDD2; --cal-ink-soft: #CDBE90; --cal-ink-mute: #9C8D62;
  --composer-toolbar-bg: #14110A; --surface-2: #14110A;
  --card-bg: rgba(12,12,12,.86); --card-edge: rgba(227,184,90,.28);
  --ring: 0 0 0 3px rgba(227,184,90,.3);
  --amb1: rgba(227,184,90,.12); --amb2: rgba(227,184,90,.07);
  --needed: #BFAE7C; --needed-bg: #1E1906;
}
html.cc-bg .sidebar { background: linear-gradient(180deg, #0B0B0B 0%, #000 100%) !important; border-right: 1px solid rgba(227,184,90,.35) !important; }
html.cc-bg .sidebar .nav-item, html.cc-bg .sidebar .nav-subitem { color: #F6EDD2; }
html.cc-bg .sidebar .nav-item:hover { background: rgba(227,184,90,.12); }
html.cc-bg .sidebar .nav-label, html.cc-bg .sidebar .nav-group-label { color: #E3B85A; letter-spacing: .16em; }
html.cc-bg .sidebar .nav-item.on { background: linear-gradient(180deg, #F3D27A 0%, #D9A845 100%) !important; color: #1A1300 !important; box-shadow: 0 8px 18px -10px rgba(227,184,90,.8); }
html.cc-bg .sidebar .nav-item.on .ic, html.cc-bg .sidebar .nav-item.on svg { color: #1A1300 !important; }
html.cc-bg .topbar { background: linear-gradient(180deg, #0E0E0E, #000) !important; border-bottom: 1px solid rgba(227,184,90,.55) !important; box-shadow: 0 6px 22px -12px rgba(227,184,90,.55); }
html.cc-bg .workbar { background: #0A0A0A !important; border-bottom: 1px solid rgba(227,184,90,.3) !important; }
html.cc-bg .btn, html.cc-bg button.hd-icon-btn { border-color: rgba(227,184,90,.45); }
html.cc-bg ::selection { background: rgba(227,184,90,.4); }
`

function Starburst({ size = 40 }) {
  const rays = Array.from({ length: 16 }, (_, i) => { const a = i * Math.PI / 8, r1 = 7, r2 = i % 2 ? 17 : 22; return <line key={i} x1={25 + Math.cos(a) * r1} y1={25 + Math.sin(a) * r1} x2={25 + Math.cos(a) * r2} y2={25 + Math.sin(a) * r2} stroke={i % 2 ? '#FFF1C2' : '#F3D27A'} strokeWidth={i % 2 ? 1.2 : 1.8} strokeLinecap="round" /> })
  return <svg width={size} height={size} viewBox="0 0 50 50" aria-hidden="true" style={{ display: 'block', overflow: 'visible', filter: 'drop-shadow(0 0 4px rgba(243,210,122,.8))' }}>{rays}<circle cx="25" cy="25" r="2.6" fill="#FFF8DC" /></svg>
}

export default function NewYearCountdown() {
  const { user } = useAuth()
  const [st, setSt] = useState(() => phaseNow())
  const [rect, setRect] = useState(null)
  const [fx, setFx] = useState(true)   // seasonal effects switch (Settings)
  const phase = st.phase
  const lightOnly = typeof window !== 'undefined' && window.location.hostname.toLowerCase().startsWith('garageco.')   // GarageCo's site stays light
  const gold = phase === 'day' && fx && !lightOnly

  useEffect(() => { const i = setInterval(() => setSt(phaseNow()), 1000); return () => clearInterval(i) }, [])

  useEffect(() => {
    if (!user?.id || !phase) return
    let alive = true
    const read = () => supabase.from('profiles').select('seasonal_effects').eq('id', user.id).maybeSingle().then(({ data }) => { if (alive) setFx(data?.seasonal_effects !== false) })
    read(); window.addEventListener('cc:seasonal-changed', read)
    return () => { alive = false; window.removeEventListener('cc:seasonal-changed', read) }
  }, [user?.id, !!phase]) // eslint-disable-line react-hooks/exhaustive-deps

  // black & gold: force the app's dark palette plus the gold overrides; put each person's own theme back afterwards
  useEffect(() => {
    if (!gold) return
    const root = document.documentElement
    const apply = () => { if (root.getAttribute('data-theme') !== 'dark') root.setAttribute('data-theme', 'dark'); if (!root.classList.contains('cc-bg')) root.classList.add('cc-bg') }   // only when missing: re-adding it re-triggers the observer below forever and freezes the tab (1/1)
    apply()
    const mo = new MutationObserver(apply); mo.observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] })
    let link = document.getElementById('cc-ny-font')
    if (!link) { link = document.createElement('link'); link.id = 'cc-ny-font'; link.rel = 'stylesheet'; link.href = 'https://fonts.googleapis.com/css2?family=Great+Vibes&display=swap'; document.head.appendChild(link) }
    return () => { mo.disconnect(); root.classList.remove('cc-bg'); initTheme(); document.getElementById('cc-ny-font')?.remove() }
  }, [gold])

  useEffect(() => {
    if (!phase) return
    const read = () => {
      const bar = document.querySelector('.topbar'), crumb = document.querySelector('.topbar .crumb'), right = document.querySelector('.topbar .tb-right')
      if (!bar) return
      const b = bar.getBoundingClientRect(), c = crumb?.getBoundingClientRect(), r = right?.getBoundingClientRect()
      setRect({ top: b.top, height: b.height, left: (c ? c.right : b.left) + 12, right: r ? r.left - 12 : b.right })
    }
    read(); const t = setInterval(read, 1000); window.addEventListener('resize', read)
    return () => { clearInterval(t); window.removeEventListener('resize', read) }
  }, [phase])

  if (!phase) return null
  const room = rect ? rect.right - rect.left : 0
  const box = rect && room >= 150 ? { position: 'fixed', top: rect.top, height: rect.height, left: rect.left, width: room, zIndex: 880, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' } : null

  if (phase === 'eve') {
    if (!box) return null
    const h = Math.floor(st.left / 3600), m = Math.floor((st.left % 3600) / 60), s = st.left % 60
    return (
      <div role="timer" aria-label={`${h} hours ${m} minutes until the New Year`} style={box}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 999, background: 'linear-gradient(180deg, #FFF6D6, #F6DE92)', border: '1px solid #D9B64A', boxShadow: '0 6px 14px -8px rgba(120,90,10,.6)', color: '#3A2A00', fontWeight: 800, fontSize: 13.5, whiteSpace: 'nowrap' }}>
          <span aria-hidden="true">🎆</span>
          {room >= 300 && <span>New Year's Eve · 2027 in</span>}
          <span style={{ fontVariantNumeric: 'tabular-nums', letterSpacing: .3 }}>{two(h)}:{two(m)}:{two(s)}</span>
          <span aria-hidden="true">🥂</span>
        </div>
      </div>
    )
  }

  // Jan 1: black & gold
  return (
    <>
      <style>{gold ? GOLD_CSS : ''}</style>
      {gold && box && room >= 330 && (
        <div aria-label="Hello, 2027! A new year. New opportunities. Endless possibilities." role="img" style={{ ...box, gap: 14, userSelect: 'none' }}>
          {room >= 520 && <Starburst size={44} />}
          <div style={{ textAlign: 'center', lineHeight: 1.05, flexShrink: 0 }}>
            <div style={{ fontFamily: "'Great Vibes', 'Kaushan Script', cursive", fontSize: Math.min(44, Math.max(26, rect.height * .72)), color: '#F3D27A', whiteSpace: 'nowrap', textShadow: '0 0 12px rgba(243,210,122,.6)' }}>Hello, 2027!</div>
            {room >= 460 && <div style={{ marginTop: 2, fontFamily: 'Montserrat, system-ui, sans-serif', fontSize: 9.5, fontWeight: 700, letterSpacing: '.22em', color: '#CDBE90', whiteSpace: 'nowrap' }}>A NEW YEAR. NEW OPPORTUNITIES. ENDLESS POSSIBILITIES.</div>}
          </div>
          {room >= 520 && <Starburst size={44} />}
        </div>
      )}
    </>
  )
}
