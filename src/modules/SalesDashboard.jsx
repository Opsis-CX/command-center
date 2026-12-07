// Sales section — one place for everything sales (Brittney, 2026-09-23).
//
//   /sales            Pipeline (the existing board — same address as before, so
//                     nobody's bookmark breaks)
//   /sales/dashboard  All-time Sales Dashboard
//   /sales/scorecard  30-day Sprint Scorecard (+ sprint settings)
//   /sales/prospects  Prospect tracker — the dialer's workspace
//   /sales/discovery  Discovery Notes (every session in one list)
//
// Access is unchanged: App.jsx gates /sales/* on the 'sales' page-key, and the
// database gates every table and the metrics function on can_see_sales_pipeline()
// (staff only — agents and clients get nothing, even by typing the URL).
import { NavLink, Routes, Route, Navigate } from 'react-router-dom'
import PipelineBoard, { SALES_STAGES } from './PipelineBoard'
import SalesAllTime from './SalesAllTime'
import SalesScorecard from './SalesScorecard'
import SalesProspects from './SalesProspects'
import SalesDiscovery from './SalesDiscovery'
import { usePageCfg, pbox } from '../lib/pageCfg'

// 12/7 (Brittney): Configuration › Sales (tabs on/off) + a box per tab. Old permission system = today.
export const SALES_DEF = { tabs: { dashboard: true, scorecard: true, prospects: true, discovery: true, pipeline: true } }
const TAB_KEY = { '/sales/dashboard': 'dashboard', '/sales/scorecard': 'scorecard', '/sales/prospects': 'prospects', '/sales/discovery': 'discovery', '/sales': 'pipeline' }
const tabPath = (k) => k === 'pipeline' ? '/sales' : '/sales/' + k

const TABS = [
  { to: '/sales/dashboard', label: 'Dashboard' },
  { to: '/sales/scorecard', label: 'Sprint Scorecard' },
  { to: '/sales/prospects', label: 'Prospects' },
  { to: '/sales/discovery', label: 'Discovery Notes' },
  { to: '/sales', label: 'Pipeline', end: true },
]

function SalesTabs({ tabs }) {
  return (
    <nav aria-label="Sales sections"
      style={{ display: 'flex', gap: 4, flexWrap: 'wrap', padding: '14px 20px 0', borderBottom: '1px solid var(--line)', background: 'var(--surface)' }}>
      {tabs.map(t => (
        <NavLink key={t.to} to={t.to} end={t.end}
          style={({ isActive }) => ({
            padding: '8px 14px', fontSize: 13.5, fontWeight: 700, textDecoration: 'none',
            color: isActive ? 'var(--accent)' : 'var(--ink-soft)',
            borderBottom: '2px solid ' + (isActive ? 'var(--accent)' : 'transparent'),
            marginBottom: -1,
          })}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  )
}

export default function SalesDashboard() {
  const pcfg = usePageCfg('sales_page_settings', SALES_DEF)
  const ok = (k) => pcfg.tabs[k] !== false && pbox('sales.tab_' + k)
  const tabs = TABS.filter(t => ok(TAB_KEY[t.to]))
  const home = ok('pipeline') ? 'pipeline' : (tabs[0] ? TAB_KEY[tabs[0].to] : null)
  if (!home) return <div style={{ padding: 20 }}><h1 className="page-title">Sales</h1><p className="page-sub">Nothing in Sales is turned on for you.</p></div>
  const off = <Navigate to={tabPath(home)} replace />
  return (
    <div>
      <SalesTabs tabs={tabs} />
      <Routes>
        <Route index element={ok('pipeline') ? <PipelineBoard heading="Sales pipeline" stages={SALES_STAGES} pipelineKey="sales" /> : off} />
        <Route path="dashboard" element={ok('dashboard') ? <SalesAllTime /> : off} />
        <Route path="scorecard" element={ok('scorecard') ? <SalesScorecard /> : off} />
        <Route path="prospects" element={ok('prospects') ? <SalesProspects /> : off} />
        <Route path="discovery" element={ok('discovery') ? <SalesDiscovery /> : off} />
        <Route path="*" element={off} />
      </Routes>
    </div>
  )
}

