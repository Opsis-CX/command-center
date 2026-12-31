import { useEffect, useState } from 'react'

// New Year's Eve countdown (12/31/2026, Brittney): a small pill at the top that counts down to midnight Eastern.
// Shows only on Dec 31 (ET); it disappears by itself at midnight. Nothing else about the look changes.
const ET = 'America/New_York'
function secondsLeft(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false }).formatToParts(now)
  const g = (t) => Number(p.find(x => x.type === t).value)
  if (!(g('month') === 12 && g('day') === 31)) return null
  return 24 * 3600 - ((g('hour') % 24) * 3600 + g('minute') * 60 + g('second'))
}
const two = (n) => String(n).padStart(2, '0')

export default function NewYearCountdown() {
  const [left, setLeft] = useState(() => secondsLeft())
  const [rect, setRect] = useState(null)
  useEffect(() => {
    const i = setInterval(() => setLeft(secondsLeft()), 1000)
    return () => clearInterval(i)
  }, [])
  useEffect(() => {
    if (left == null) return
    const read = () => {
      const bar = document.querySelector('.topbar'), crumb = document.querySelector('.topbar .crumb'), right = document.querySelector('.topbar .tb-right')
      if (!bar) return
      const b = bar.getBoundingClientRect(), c = crumb?.getBoundingClientRect(), r = right?.getBoundingClientRect()
      setRect({ top: b.top, height: b.height, left: (c ? c.right : b.left) + 12, right: r ? r.left - 12 : b.right })
    }
    read(); const t = setInterval(read, 1000); window.addEventListener('resize', read)
    return () => { clearInterval(t); window.removeEventListener('resize', read) }
  }, [left == null])
  if (left == null || !rect) return null
  const room = rect.right - rect.left
  if (room < 150) return null
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60
  const compact = room < 300
  return (
    <div role="timer" aria-label={`${h} hours ${m} minutes until the New Year`} style={{ position: 'fixed', top: rect.top, height: rect.height, left: rect.left, width: room, zIndex: 880, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 999, background: 'linear-gradient(180deg, #FFF6D6, #F6DE92)', border: '1px solid #D9B64A', boxShadow: '0 6px 14px -8px rgba(120,90,10,.6)', color: '#3A2A00', fontWeight: 800, fontSize: 13.5, whiteSpace: 'nowrap' }}>
        <span aria-hidden="true">🎆</span>
        {!compact && <span>New Year's Eve · 2027 in</span>}
        <span style={{ fontVariantNumeric: 'tabular-nums', letterSpacing: .3 }}>{two(h)}:{two(m)}:{two(s)}</span>
        <span aria-hidden="true">🥂</span>
      </div>
    </div>
  )
}
