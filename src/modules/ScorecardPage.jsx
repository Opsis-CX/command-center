// ============================================================
//  SCORECARD (Brittney 12/2, STAGING)
//  One menu item with tabs across the top, the same way Schedule works:
//    My scorecard — your own card (everyone who has the tab)
//    Agents       — everyone's scorecards for the picked workspace (the CSR Scorecards from the portal), managers
//  ?tab=mine|agents opens a tab. Each tab has its own checkbox in Access & Permissions ("Scorecard page — which tabs
//  they see"). Before the new roles system is on, the old rules apply.
// ============================================================
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { canAny, hasPerm, usingNewPermissions } from '../lib/permissions'
import { isPortalStaff } from '../components/PortalMenu'
import MyScorecard from './MyScorecard'
import { WorkspaceView } from './WorkspacePage'

const URL_TAB = { mine: 'mine', agents: 'agents' }

export default function ScorecardPage() {
  const { isAdmin, appRole } = useAuth()
  const navigate = useNavigate()
  const NEW = usingNewPermissions()
  const canMine = NEW ? hasPerm('scorecard.tab_mine') : true
  const canAgents = NEW ? hasPerm('scorecard.tab_agents') : (canAny(appRole, 'service_performance_scorecard.view_all_scorecards') || isPortalStaff(isAdmin, appRole))
  const allowed = (t) => (t === 'mine' ? canMine : t === 'agents' ? canAgents : false)
  const first = ['mine', 'agents'].find(allowed) || null
  const [params, setParams] = useSearchParams()
  const [tab, setTabState] = useState(() => { const t = URL_TAB[params.get('tab')]; return t && allowed(t) ? t : first })
  // Inside Agents: the list (csrs) or one person's page (csr) stay on this page; anything else opens that portal page.
  const [agentView, setAgentView] = useState('csrs')
  useEffect(() => {
    const t = URL_TAB[params.get('tab')]
    if (t && allowed(t) && t !== tab) { setTabState(t); if (t === 'agents') setAgentView('csrs') }
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps
  const setTab = (t) => { setTabState(t); if (t === 'agents') setAgentView('csrs'); setParams({ tab: t }, { replace: true }) }

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h1 className="page-title">Scorecard</h1>
          <p className="page-sub" style={{ margin: 0 }}>{tab === 'agents' ? "Everyone's scorecards: QA score, booking rate and more for each person." : 'Your own numbers and where you rank.'}</p>
        </div>
        {(canMine && canAgents) && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="tablist" aria-label="Scorecard tabs">
            <button role="tab" aria-selected={tab === 'mine'} className={'btn ' + (tab === 'mine' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('mine')}>My scorecard</button>
            <button role="tab" aria-selected={tab === 'agents'} className={'btn ' + (tab === 'agents' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('agents')}>Agents</button>
          </div>
        )}
      </div>

      {!tab && <div className="card"><p className="page-sub" style={{ margin: 0 }}>None of the Scorecard tabs are part of your access yet. Ask an administrator if you need them.</p></div>}
      {tab === 'mine' && <MyScorecard embedded />}
      {tab === 'agents' && (
        <div className="ws-page">
          <WorkspaceView view={agentView} onView={(v) => {
            if (!v || v === agentView) return
            if (v === 'csrs' || v === 'csr') setAgentView(v)
            else navigate('/w/' + v + window.location.hash)
          }} />
        </div>
      )}
    </div>
  )
}
