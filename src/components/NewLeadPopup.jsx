import React, { useEffect, useState, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { playSound, loadSoundPrefs } from '../lib/sounds'

// ============================================================
// NEW LEAD ALERT (2026-12-24, Becky: "we need a giant alert when we get new leads")
// Fills the screen on whatever page you're on when a website lead comes in: contact form,
// chat, savings calculator or "Build my platform". Shows only for people who get `new_lead`
// notifications (database function lead_alert_recipients: Becky, Corinne, Brittney).
// Stays up until you open the lead or press Got it, so a lead that arrives while the app is
// closed is waiting next time. Leads older than 3 days stay in the bell only.
// ============================================================

const POLL_MS = 30_000
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000

export default function NewLeadPopup() {
  const [leads, setLeads] = useState([])
  const navigate = useNavigate()
  const rang = useRef(new Set())
  const openBtn = useRef(null)

  const check = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session?.user?.id
    if (!uid) return
    const { data, error } = await supabase.from('notifications')
      .select('id, title, body, link, created_at')
      .eq('recipient_id', uid).eq('type', 'new_lead')
      .is('read_at', null).is('dismissed_at', null)
      .gte('created_at', new Date(Date.now() - MAX_AGE_MS).toISOString())
      .order('created_at', { ascending: false }).limit(20)
    if (!error) setLeads(data || [])
  }, [])

  useEffect(() => {
    let ch = null, alive = true
    check()
    supabase.auth.getSession().then(({ data: { session } }) => {
      const uid = session?.user?.id
      if (!alive || !uid) return
      ch = supabase.channel('new-lead-popup')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${uid}` },
          (p) => { if (p.new?.type === 'new_lead') check() })
        .subscribe()
    })
    const id = setInterval(check, POLL_MS)
    const onVis = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVis)
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis); if (ch) supabase.removeChannel(ch) }
  }, [check])

  const top = leads[0]

  // Three doorbell rings per lead, unless this person has sounds set to None.
  useEffect(() => {
    if (!top) return
    openBtn.current?.focus()
    if (rang.current.has(top.id)) return
    rang.current.add(top.id)
    const timers = []
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const prefs = await loadSoundPrefs(session?.user?.id).catch(() => null)
      if ((prefs?.direct_sound || prefs?.sound) === 'none') return
      ;[1200, 2800, 4400].forEach(ms => timers.push(setTimeout(() => { playSound('doorbell', 100) }, ms)))
    })()
    return () => timers.forEach(clearTimeout)
  }, [top?.id]) // eslint-disable-line

  if (!top) return null

  async function done(go) {
    setLeads(l => l.filter(x => x.id !== top.id))
    if (go) navigate(top.link || '/sales')
    try { await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', top.id) } catch { /* it comes back on the next check */ }
  }

  const when = new Date(top.created_at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })

  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="lead-t" aria-describedby="lead-d"
      style={{ position: 'fixed', inset: 0, zIndex: 2147482700, background: '#021116', color: '#fff', display: 'flex', overflowY: 'auto', padding: 20 }}>
      <style>{'@keyframes leadPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}@media (prefers-reduced-motion:reduce){.lead-pulse{animation:none!important}}'}</style>
      <div style={{ margin: 'auto', width: 'min(860px, 100%)', textAlign: 'center' }}>
        <div className="lead-pulse" style={{ display: 'inline-block', background: '#FF7E6E', color: '#021116', borderRadius: 24, padding: '14px 34px',
          fontSize: 'clamp(40px, 11vw, 96px)', lineHeight: 1.05, fontWeight: 900, letterSpacing: '-.02em', animation: 'leadPulse 1.2s ease-in-out 6' }}>
          NEW LEAD!
        </div>
        <div id="lead-t" style={{ fontSize: 'clamp(26px, 5.5vw, 46px)', fontWeight: 800, lineHeight: 1.15, margin: '30px 0 12px', overflowWrap: 'anywhere' }}>{top.title}</div>
        <div id="lead-d" style={{ fontSize: 'clamp(17px, 2.6vw, 22px)', lineHeight: 1.5, color: '#D5E5EA', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{top.body}</div>
        <div style={{ fontSize: 15, color: '#A9C6CD', marginTop: 12 }}>
          {when}{leads.length > 1 ? ` · ${leads.length - 1} more waiting` : ''}
        </div>
        <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap', marginTop: 32 }}>
          <button ref={openBtn} onClick={() => done(true)} style={{ background: '#13D9E8', color: '#021116', border: 0, borderRadius: 999, fontFamily: 'inherit', fontWeight: 800, fontSize: 20, padding: '18px 40px', cursor: 'pointer' }}>Open the lead</button>
          <button onClick={() => done(false)} style={{ background: 'transparent', color: '#fff', border: '2px solid #3D7E90', borderRadius: 999, fontFamily: 'inherit', fontWeight: 700, fontSize: 18, padding: '16px 32px', cursor: 'pointer' }}>Got it</button>
        </div>
      </div>
    </div>
  )
}
