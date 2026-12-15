// ============================================================
//  SupervisorDashboard — the supervisor page (Telephony). Built for GarageCo's RMs / GMs (Becky 11/20).
//  The wallboard is informational only; the actions live here:
//    • Storm / emergency closure for their lines (RMs: their brand; GMs: their location — enforced in cx_emergency_*).
//    • The CSR table (status, today's numbers) with Not ready / Log out (sup_agent_set) — moved off the wallboard.
//    • Blocked numbers (spam) with Unblock (go-live CX-13).
//    • Live calls with Listen / Whisper / Barge, alerts with the chime, and TV wallboard links (CxLiveBoard, controls on).
//  12/4 (Brittney): for Opsis staff every part and action is its own box (supervisor.*), checked on the server too.
//  Client portal logins (GarageCo) are unchanged — opsPerm passes for them.
//  12/4: manually configurable per workspace (Admin settings → Configuration → Supervisor). No saved settings = today's page.
// ============================================================
import { useEffect, useState } from 'react'
import CxLiveBoard from '../components/CxLiveBoard'
import SupervisorWallboard from './SupervisorWallboard'
import { StormSwitch, SpamBlocks } from '../components/CxEngineSetup'
import { opsPerm } from '../lib/permissions'
import { supabase } from '../lib/supabase'
import { OPSIS_CX } from '../lib/workspace'
import { supMerge } from './SupervisorSetup'
import ScreenRecordings from '../components/ScreenRecordings'

export default function SupervisorDashboard({ clientId = null, brands = null, locations = null, start = null, end = null }) {
  const [saved, setSaved] = useState(undefined)
  const [me, setMe] = useState(null)
  useEffect(() => {
    let live = true
    supabase.rpc('supervisor_cfg_get', { p_client: clientId || OPSIS_CX }).then(({ data }) => { if (live) setSaved(data || null) })
    supabase.auth.getUser().then(({ data }) => {
      const uid = data?.user?.id
      if (uid) supabase.from('profiles').select('client_id, portal_role').eq('id', uid).maybeSingle().then(({ data: p }) => { if (live) setMe(p || {}) })
    })
    return () => { live = false }
  }, [clientId])
  if (saved === undefined) return <p style={{ color: 'var(--ink-soft)' }}>Loading…</p>
  const cfg = supMerge(saved)
  const sup = saved ? cfg : null      // only pass settings on when something is saved
  // client portal roles (only when a workspace saved settings)
  if (saved && me && me.client_id) {
    const r = String(me.portal_role || 'manager').toLowerCase()
    if (cfg.roles && cfg.roles[r] === false) return <div className="card" style={{ padding: 18 }}>This page is turned off for your role.</div>
  }
  const P = (k) => opsPerm('supervisor.' + k)
  const modes = ['listen', 'whisper', 'barge'].filter(m => P(m) && (!saved || cfg.modes[m] !== false))
  const parts = {
    storm: P('storm') && <StormSwitch clientId={clientId} collapsible defaultMsg={saved ? cfg.storm_message : ''} maxDays={saved ? cfg.storm_max_days : null} />,
    live: P('live') && <CxLiveBoard clientId={clientId} controls monitor={modes.length > 0} modes={modes} links={P('tv_links') && (!saved || cfg.links !== false)} chime={saved ? cfg.chime !== false : undefined} />,
    agents: P('agents') && <SupervisorWallboard clientId={clientId} brands={brands} locations={locations} section="supervisor" sup={sup ? { ...sup, _only: 'agents' } : null} />,
    lines_recent: (P('lines') || P('recent')) && <SupervisorWallboard clientId={clientId} brands={brands} locations={locations} section="supervisor" sup={sup ? { ...sup, _only: 'activity' } : null} />,
    blocked: P('blocked') && <SpamBlocks clientId={clientId} canBlock={P('block') && (!saved || cfg.allow_block !== false)} canUnblock={P('unblock')} blockDays={saved ? cfg.block_days : ''} />,
  }
  if (!saved) {
    // today's page, unchanged
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        {parts.storm}{parts.live}
        {(P('agents') || P('lines') || P('recent')) && <SupervisorWallboard clientId={clientId} brands={brands} locations={locations} section="supervisor" />}
        {parts.blocked}
        {P('recent') && <ScreenRecordings clientId={clientId} brands={brands} start={start} end={end} />}
      </div>
    )
  }
  const shown = new Set()
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {cfg.name && <h2 style={{ margin: 0, fontSize: 20 }}>{cfg.name}</h2>}
      {cfg.sections.filter(s => s.on).map(s => {
        const key = s.key === 'lines' || s.key === 'recent' ? 'lines_recent' : s.key
        if (shown.has(key) || !parts[key]) return null
        shown.add(key)
        const hide = key === 'lines_recent' ? { lines: !cfg.sections.find(x => x.key === 'lines')?.on, recent: !cfg.sections.find(x => x.key === 'recent')?.on } : {}
        const el = key === 'lines_recent' ? <SupervisorWallboard clientId={clientId} brands={brands} locations={locations} section="supervisor" sup={{ ...sup, _only: 'activity', _hide: hide }} /> : parts[key]
        return <div key={key}>{s.label && <div style={{ fontWeight: 800, fontSize: 15, margin: '0 0 6px' }}>{s.label}</div>}{el}</div>
      })}
      {/* 12/15 (Becky): screen recordings for every recorded call, scored or not */}
      {P('recent') && <ScreenRecordings clientId={clientId} brands={brands} start={start} end={end} />}
    </div>
  )
}
