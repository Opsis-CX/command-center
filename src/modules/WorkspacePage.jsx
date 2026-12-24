// Client portal pages inside Command Center (one-platform shell, Becky's merged mockup 11/24).
// /w/<view> shows that portal page for the workspace picked at the top of the sidebar. Access is the
// same as the Portals ▾ menu: my_portals() → can_view_portal(), and every portal edge function / RPC
// checks the signed-in person again.
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import OpsisQAPortal from './OpsisQAPortal'
import ClientDashboard from './ClientDashboard'
import { useWorkspace, OPSIS_CX } from '../lib/workspace'
import { opsPerm, usingNewPermissions } from '../lib/permissions'
import { isPortalStaff } from '../components/PortalMenu'
import { canAny } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// Portal pages that were merged into one Command Center page (duplicate merges, 11/25+).
const MERGED = { wfm: '/workforce', intraday: '/workforce?tab=intraday', csrs: '/scorecard/agents' }

export default function WorkspacePage() {
  const { view } = useParams()
  const navigate = useNavigate()
  if (MERGED[view]) return <Navigate to={MERGED[view]} replace />
  return <WorkspaceRoute view={view} navigate={navigate} />
}
// Client dashboard (12/3, STAGING): the Opsis CX workspace gets the configurable, by-project Client dashboard.
// Client workspaces (GCo…) keep their portal's Overview exactly as it is.
function WorkspaceRoute({ view, navigate }) {
  const { id, clientId } = useWorkspace()
  const { isAdmin, appRole } = useAuth()
  // pages with their own box (12/3): Client dashboard, Business reviews, Wallboard
  const VIEW_PERM = { overview: 'client_dash.view', reviews: 'biz_review.view', wallboard: 'wallboard.view', supervisor: 'supervisor.view', trends: 'qa.trends_view', phone: 'phone_stats.view', leadtime: 'lead_time.view', brands: 'brands.view', callbacks: 'callbacks.view', cardcap: 'cardcap.view', pricetalk: 'pricetalk.view', money: 'revenue.view', calls: 'callrev.view', calib: 'calib.view', practice: 'practice.view', receptionist: 'aicsr.view', hub: 'hub.view', coach: 'coachview.view', tasks: 'cftasks.view', reporting: 'clientrpt.view', insights: 'insights.view' }[view || 'overview']
  // 12/8: on the new system a page with no box of its own stays with portal staff (the route lets box-holders through).
  if (!VIEW_PERM && usingNewPermissions() && !isPortalStaff(isAdmin, appRole)) return <div className="page"><div className="card" style={{ padding: 18 }}>You don't have access to this page.</div></div>
  if (VIEW_PERM && !opsPerm(VIEW_PERM)) return <div className="page"><div className="card" style={{ padding: 18 }}>You don't have access to this page. An administrator can turn it on for your role in Access &amp; Permissions.</div></div>
  if ((view || 'overview') === 'overview' && !id && clientId === OPSIS_CX) return <ClientDashboard />
  return <WorkspaceView view={view || 'overview'} onView={(v) => { if (v && v !== view) navigate('/w/' + v + window.location.hash, { replace: true }) }} />
}

// One portal page for the picked workspace. Also used inside merged pages (Scorecard → Agents, 12/2).
export function WorkspaceView({ view, onView }) {
  const { appRole } = useAuth()
  const { list, current, set, clientId: picked } = useWorkspace()
  const clientId = view === 'quality' ? 'c7c50cda-92a6-4665-baa3-3e207f853326' : picked // Weekly quality (12/24 preview) is GarageCo only, whichever workspace is open
  if (list === null) return <p className="page-sub">Loading…</p>
  if (!clientId) {
    return (
      <div className="card" style={{ maxWidth: 560 }}>
        <h3 style={{ margin: '0 0 6px' }}>Pick a client workspace</h3>
        <p className="page-sub" style={{ margin: '0 0 14px' }}>
          This page shows one client's data. Choose whose, or click your picture (top right) → Workspace.
        </p>
        {list.length === 0 && <p className="page-sub">No client workspaces you can open yet.</p>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {list.map(p => (
            <button key={p.client_id} className="btn btn-ghost" onClick={() => set(p.client_id)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {p.logo_url
                ? <img src={p.logo_url} alt="" style={{ width: 22, height: 22, objectFit: 'contain', borderRadius: 5, background: '#fff' }} />
                : <span style={{ width: 22, height: 22, borderRadius: 5, background: p.accent || '#0089A6', color: '#fff', display: 'inline-grid', placeItems: 'center', fontWeight: 700, fontSize: 12 }}>{(p.name || '?')[0]}</span>}
              {p.name}
            </button>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className="ws-page">
      <OpsisQAPortal key={clientId} staff embedded clientId={clientId} logo={current?.logo_url || undefined}
        view={view}
        onView={onView}
        hasCsrs={canAny(appRole, 'quality_audit.call_reviews')} csrMode="staff" />
    </div>
  )
}
