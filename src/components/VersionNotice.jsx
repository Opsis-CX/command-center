import React, { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

// ============================================================
// "A NEW VERSION IS READY" NOTICE (2026-12-02, Brittney)
// Every time we publish a change, the app's file name changes (index-<hash>.js). This remembers the one this
// tab loaded, then re-reads the live index.html every few minutes (and whenever you come back to the tab).
// If the live one is different, a small bar asks the person to refresh. It never reloads by itself, so
// nobody loses a half-typed message. "Later" hides it for 15 minutes, then it asks again.
// 12/14 (Brittney): no pop-up for everyday updates. A new version now loads quietly the next time the person
// moves to another page (they're leaving the page anyway, so nothing typed is lost). The bar only shows for an
// update we mark as important: bump the number in public/update-notice.txt in that same change.
// ============================================================

const CHECK_MS = 3 * 60 * 1000
const SNOOZE_MS = 15 * 60 * 1000
const ENTRY_RE = /\/assets\/index-[A-Za-z0-9_-]+\.js/

export function entryFromHtml(html) { const m = ENTRY_RE.exec(html || ''); return m ? m[0] : null }

function loadedEntry() {
  try {
    for (const s of document.querySelectorAll('script[src]')) { const m = ENTRY_RE.exec(s.getAttribute('src') || ''); if (m) return m[0] }
  } catch { /* ignore */ }
  return null
}

export default function VersionNotice() {
  const mine = useRef(loadedEntry())          // null in dev (no hashed bundle) → the notice stays off
  const [show, setShow] = useState(false)
  const snoozeUntil = useRef(0)
  const busy = useRef(false)
  const pending = useRef(false)              // a new version is live; load it on the next page change
  const notice0 = useRef(null)               // public/update-notice.txt when this tab loaded
  const loc = useLocation()
  const firstPath = useRef(loc.pathname)
  useEffect(() => {                          // quiet update: the person moved to another page → load it fresh
    if (pending.current && loc.pathname !== firstPath.current) window.location.reload()
    firstPath.current = loc.pathname
  }, [loc.pathname])

  useEffect(() => {
    const readNotice = async () => { try { const r = await fetch('/update-notice.txt?v=' + Date.now(), { cache: 'no-store' }); return r.ok ? (await r.text()).trim().slice(0, 40) : null } catch { return null } }
    readNotice().then(v => { if (notice0.current === null) notice0.current = v })
    if (!mine.current) return
    const check = async () => {
      if (busy.current || document.hidden) return
      busy.current = true
      try {
        const res = await fetch('/index.html?v=' + Date.now(), { cache: 'no-store' })
        if (!res.ok) return
        const live = entryFromHtml(await res.text())
        if (live && live !== mine.current) {
          pending.current = true
          const n = await readNotice()          // important update → ask now; otherwise wait for the next page change
          if (n && notice0.current !== null && n !== notice0.current && Date.now() >= snoozeUntil.current) setShow(true)
        }
      } catch { /* offline / blip: try again next time */ } finally { busy.current = false }
    }
    const iv = setInterval(check, CHECK_MS)
    const onVis = () => { if (!document.hidden) check() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', check)
    const first = setTimeout(check, 20000)
    return () => { clearInterval(iv); clearTimeout(first); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', check) }
  }, [])

  if (!show) return null
  return (
    <div role="alert" style={{ position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 2600, width: 'min(560px, calc(100vw - 24px))',
      display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 14px', borderRadius: 14, color: '#fff',
      background: 'linear-gradient(180deg, #1A8592 0%, #0D6370 100%)', boxShadow: '0 14px 34px rgba(0,30,50,.35)', fontFamily: 'inherit', fontWeight: 600, fontSize: 14, lineHeight: 1.35 }}>
      <span aria-hidden="true" style={{ fontSize: 20 }}>✨</span>
      <span style={{ flex: '1 1 220px', minWidth: 0 }}>
        Command Center has been updated! Please refresh to get the latest changes.
        <span style={{ display: 'block', fontWeight: 500, fontSize: 12.5, opacity: .85 }}>Click Refresh now, or press Ctrl + Shift + R (Cmd + Shift + R on a Mac).</span>
      </span>
      <button type="button" onClick={() => window.location.reload()}
        style={{ border: 0, borderRadius: 999, fontFamily: 'inherit', padding: '8px 16px', background: '#fff', color: '#0D6370', fontWeight: 800, fontSize: 13.5, cursor: 'pointer' }}>Refresh now</button>
      <button type="button" aria-label="Remind me later" onClick={() => { snoozeUntil.current = Date.now() + SNOOZE_MS; setShow(false) }}
        style={{ border: 0, background: 'transparent', color: '#fff', opacity: .85, fontWeight: 600, fontSize: 13, cursor: 'pointer', padding: '6px 4px', fontFamily: 'inherit' }}>Later</button>
    </div>
  )
}
