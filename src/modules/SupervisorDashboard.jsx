// ============================================================
//  SupervisorDashboard — the supervisor page (Telephony). Built for GarageCo's RMs / GMs (Becky 11/20).
//  The wallboard is informational only; the actions live here:
//    • Storm / emergency closure for their lines (RMs: their brand; GMs: their location — enforced in cx_emergency_*).
//    • The CSR table (status, today's numbers) with Not ready / Log out (sup_agent_set) — moved off the wallboard.
//    • Blocked numbers (spam) with Unblock (go-live CX-13).
//    • Live calls with Listen / Whisper / Barge, alerts with the chime, and TV wallboard links (CxLiveBoard, controls on).
//  12/4 (Brittney): for Opsis staff on Access & Permissions every part and action is its own box (supervisor.*), checked
//  on the server too. Client portal logins (GarageCo) see exactly what they saw before — opsPerm passes for them.
// ============================================================
import CxLiveBoard from '../components/CxLiveBoard'
import SupervisorWallboard from './SupervisorWallboard'
import { StormSwitch, SpamBlocks } from '../components/CxEngineSetup'
import { opsPerm } from '../lib/permissions'

export default function SupervisorDashboard({ clientId = null, brands = null, locations = null }) {
  const P = (k) => opsPerm('supervisor.' + k)
  const modes = ['listen', 'whisper', 'barge'].filter(P)
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {P('storm') && <StormSwitch clientId={clientId} collapsible />}
      {P('live') && <CxLiveBoard clientId={clientId} controls monitor={modes.length > 0} modes={modes} links={P('tv_links')} />}
      {(P('agents') || P('lines') || P('recent')) && <SupervisorWallboard clientId={clientId} brands={brands} locations={locations} section="supervisor" />}
      {P('blocked') && <SpamBlocks clientId={clientId} canBlock={P('block')} canUnblock={P('unblock')} />}
    </div>
  )
}
