// ============================================================
//  SupervisorDashboard — the RM / GM supervisor page in the GarageCo portal (Becky 11/20).
//  The wallboard is informational only; the actions live here:
//    • Storm / emergency closure for their lines (RMs: their brand; GMs: their location — enforced in cx_emergency_*).
//    • The CSR table (status, today's numbers) with Not ready / Log out (sup_agent_set) — moved off the wallboard.
//    • Blocked numbers (spam) with Unblock (go-live CX-13).
//    • Live calls with Listen / Whisper / Barge, alerts with the chime, and TV wallboard links (CxLiveBoard, controls on).
// ============================================================
import CxLiveBoard from '../components/CxLiveBoard'
import SupervisorWallboard from './SupervisorWallboard'
import { StormSwitch, SpamBlocks } from '../components/CxEngineSetup'
import ScreenRecordings from '../components/ScreenRecordings'
import SupervisorLive from '../components/SupervisorLive'

// modern (12/17, Becky): new portals get the right-now Supervisor (SupervisorLive). Storm closure lives in Phone setup,
// TV links on the Wallboard, blocked numbers in Phone setup → Routing, screen recordings in their own module.
export default function SupervisorDashboard({ clientId = null, brands = null, locations = null, start = null, end = null, modern = false }) {
  if (modern) return <SupervisorLive clientId={clientId} brands={brands} locations={locations} />
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <StormSwitch clientId={clientId} collapsible />
      <CxLiveBoard clientId={clientId} controls />
      <SupervisorWallboard clientId={clientId} brands={brands} locations={locations} section="supervisor" />
      <SpamBlocks clientId={clientId} />
      {/* 12/15 (Becky): screen recordings for every recorded call, scored or not */}
      <ScreenRecordings clientId={clientId} brands={brands} start={start} end={end} />
    </div>
  )
}
