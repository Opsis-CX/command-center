// ============================================================
// EXECUTIVE DESK PORTAL (Becky 12/10) — a desk's own web address, e.g. legacy.opsiscx.com.
// Same app and data as Command Center; this host shows ONLY that desk: their logo and colors on the sign-in page,
// a left menu, and nothing from Opsis CX's Command Center. Opsis CX staff who sign in here see the same desk.
// Which desk: exec_desks.subdomain (Settings → Branding and web address). Access is still the desk's (exec_my_desks / RLS).
// Also at app.opsiscx.com/desk/<subdomain> (Workspace menu). Previews (*.vercel.app, localhost): ?desk_portal=<subdomain>.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import Login from './Login'
import ExecDesk from '../modules/ExecDesk'
import { loadFont, fontStack } from '../lib/branding'

const RESERVED = ['app', 'www', 'garageco', 'api', 'mail', 'staging']
export function deskSubdomain() {
  try {
    // app.opsiscx.com/desk/<sub>: the same full-screen desk, for Opsis CX staff (Workspace menu) and before DNS is set up
    const pm = window.location.pathname.match(/^\/desk\/([a-z0-9-]+)/i)
    if (pm) return pm[1].toLowerCase()
    const host = window.location.hostname.toLowerCase()
    const m = host.match(/^([a-z0-9-]+)\.opsiscx\.com$/)
    if (m && !RESERVED.includes(m[1])) return m[1]
    if (/\.vercel\.app$|^localhost$|^127\./.test(host)) {
      const q = new URLSearchParams(window.location.search).get('desk_portal')
      if (q) { sessionStorage.setItem('desk_portal', q); return q }
      return sessionStorage.getItem('desk_portal') || null
    }
  } catch { /* ignore */ }
  return null
}

export default function DeskPortal({ sub, session }) {
  const { signOut } = useAuth()
  const [brand, setBrand] = useState(undefined)   // undefined = loading, null = no desk at this address
  const [access, setAccess] = useState(null)
  const [name, setName] = useState('')
  useEffect(() => {
    supabase.rpc('exec_desk_brand', { p_sub: sub }).then(({ data }) => setBrand((data || [])[0] || null))
  }, [sub])
  useEffect(() => {
    if (brand) document.title = brand.title || 'Executive Desk'
    // the desk's font (Settings → Branding) on its own web address, sign-in page included
    if (brand?.font) { loadFont(brand.font); document.body.style.fontFamily = fontStack(brand.font) }
    // Their tab icon (square mark) — falls back to the logo. Also the home-screen icon on phones.
    const icon = brand?.icon_url || brand?.logo_url
    if (icon) {
      document.querySelectorAll("link[rel='icon'], link[rel='shortcut icon']").forEach(l => l.remove())
      const l = document.createElement('link'); l.rel = 'icon'; l.type = 'image/png'; l.href = icon; document.head.appendChild(l)
      const a = document.querySelector("link[rel='apple-touch-icon']"); if (a) a.href = icon
    }
  }, [brand])
  useEffect(() => {
    if (!session || !brand) return
    supabase.rpc('exec_my_desks').then(({ data }) => setAccess((data || []).some(x => x.id === brand.id)))
    supabase.from('profiles').select('full_name').eq('id', session.user.id).maybeSingle().then(({ data }) => setName(data?.full_name || session.user.email))
  }, [session, brand])
  if (brand === undefined) return <div className="loading-screen">Loading…</div>
  if (brand === null) return <div className="login-wrap"><div className="login-card" style={{ textAlign: 'center' }}>There's no Executive Desk at this address.<div style={{ marginTop: 12 }}><a href="https://app.opsiscx.com">Go to Opsis CX</a></div></div></div>
  if (!session) return <Login brandOverride={{ src: brand.logo_url || null, alt: brand.title, color: brand.brand_primary, subtitle: brand.logo_url ? brand.title : null, poweredBy: true, accent: brand.brand_secondary || brand.brand_primary, dark: brand.brand_primary }} />
  if (access === null) return <div className="loading-screen">Loading…</div>
  if (!access) return (
    <div className="login-wrap"><div className="login-card" style={{ textAlign: 'center' }}>
      {brand.logo_url && <img src={brand.logo_url} alt={brand.title} style={{ maxWidth: 220, maxHeight: 90, objectFit: 'contain', marginBottom: 12 }} />}
      <div>Your login doesn't have access to {brand.title} yet. Ask your Opsis CX contact to add you.</div>
      <button className="login-btn" style={{ marginTop: 16 }} onClick={() => signOut()}>Sign out</button>
    </div></div>
  )
  return <ExecDesk portal={{ deskId: brand.id, userName: name, onSignOut: () => signOut() }} />
}
