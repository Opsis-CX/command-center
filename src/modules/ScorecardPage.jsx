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
import ScorecardTeam from './ScorecardTeam'

const URL_TAB = { mine: 'mine', agents: 'agents' }

// fixedTab (12/2): the sidebar has My scorecard and Agents under Scorecard, at /scorecard/mine and /scorecard/agents.
export default function ScorecardPage({ fixedTab } = {}) {
  const { isAdmin, appRole } = useAuth()
  const navigate = useNavigate()
  const NEW = usingNewPermissions()
  const canMine = NEW ? hasPerm('scorecard.tab_mine') : true
  const canAgents = NEW ? hasPerm('scorecard.tab_agents') : (canAny(appRole, 'service_performance_scorecard.view_all_scorecards') || isPortalStaff(isAdmin, appRole))
  const allowed = (t) => (t === 'mine' ? canMine : t === 'agents' ? canAgents : false)
  const first = ['mine', 'agents'].find(allowed) || null
  const [params] = useSearchParams()
  const [tab, setTabState] = useState(() => { const t = fixedTab || URL_TAB[params.get('tab')]; return t && allowed(t) ? t : first })
  // Inside Agents: the list (csrs) or one person's page (csr) stay on this page; anything else opens that portal page.
  // 'board' = the configurable scorecard (12/2); 'csrs' / 'csr' = the portal's call quality list and one person's page.
  const [agentView, setAgentView] = useState('board')
  const canSetup = NEW ? hasPerm('scorecard.setup') : !!isAdmin
  useEffect(() => {
    if (fixedTab) { if (allowed(fixedTab)) { setTabState(fixedTab); if (fixedTab === 'agents') setAgentView('board') } return }
    const t = URL_TAB[params.get('tab')]
    if (t && allowed(t) && t !== tab) { setTabState(t); if (t === 'agents') setAgentView('board') }
  }, [params, fixedTab]) // eslint-disable-line react-hooks/exhaustive-deps
  // /scorecard on its own → the first sub-tab this person has, so the sidebar shows which one you're on.
  useEffect(() => { if (!fixedTab && tab) navigate('/scorecard/' + tab, { replace: true }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h1 className="page-title">{tab === 'agents' ? 'Agent Metrics' : 'My scorecard'}</h1>
          <p className="page-sub" style={{ margin: 0 }}>{tab === 'agents' ? "Every agent's rank, tier and numbers. Pick a client or project to see its own scorecard." : 'Your own numbers and where you rank.'}</p>
        </div>
      </div>

      {!tab && <div className="card"><p className="page-sub" style={{ margin: 0 }}>None of the Scorecard tabs are part of your access yet. Ask an administrator if you need them.</p></div>}
      {tab === 'mine' && <MyScorecard embedded />}
      {tab === 'agents' && agentView === 'board' && <ScorecardTeam canSetup={canSetup} openName={params.get('person')} onCallQuality={() => setAgentView('csrs')}
        onOpenPerson={(name) => { history.replaceState(null, '', '#agent=' + encodeURIComponent(name)); setAgentView('csr') }}
        onCalls={(name) => navigate('/w/calls#v=calls&q=' + encodeURIComponent(name))} />}
      {tab === 'agents' && agentView !== 'board' && (
        <div className="ws-page">
          <button className="btn btn-ghost" style={{ marginBottom: 10 }} onClick={() => setAgentView('board')}>← Back to the scorecard</button>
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
