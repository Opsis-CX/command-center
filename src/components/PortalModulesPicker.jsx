// ============================================================
// Pick portal modules (Becky 12/16). The first thing that opens after Clients → Add client, and again from the
// client's "🧩 Portal modules" button. A new client's portal is a bare skeleton (clients.tools_default_off):
// only the modules switched on here show in its sidebar. Saved per page in workspace_tabs as '/w/<page>'
// (workspace_tabs_set), the same table Tools & plans uses.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import CsmPicker from './CsmPicker'

export const PORTAL_MODULES = [
  ['Performance', [
    ['overview', 'Overview', 'Their home dashboard: the headline numbers at a glance.'],
    ['insights', 'Insights', 'What callers are asking about and why calls go the way they do.'],
    ['reviews', 'Business reviews', 'Weekly / monthly business review pages.'],
    ['trends', 'Call trends', 'Call volume and outcomes over time.'],
    ['phone', 'Phone stats', 'Answer rate, speed to answer and missed calls.'],
    ['brands', 'Brands / locations', 'Numbers split by brand or location.'],
    ['csrs', 'Agents', 'Each agent\u2019s numbers and scorecard.'],
    ['reporting', 'Reporting', 'Reports to run, schedule and export.'],
  ]],
  ['Call quality & coaching', [
    ['calls', 'Call reviews', 'AI-scored calls with transcripts and recordings.'],
    ['calib', 'Calibration', 'Score calls together to agree on the standard.'],
    ['hub', 'Coaching Hub', 'Weekly coaching for each agent.'],
    ['coach', 'Coach view', 'Coaching history for supervisors.'],
    ['practice', 'Practice', 'Practice calls with an AI caller.'],
  ]],
  ['Contact center (phone)', [
    ['myphone', 'Phone', 'Agents take inbound calls and make outbound calls when needed.'],
    ['supervisor', 'Supervisor', 'Live calls, listen / whisper / barge, agent states.'],
    ['wallboard', 'Wallboard', 'Live queue numbers for the floor or a TV.'],
    ['callbacks', 'Callbacks', 'Missed calls and callback requests to work.'],
    ['screenrec', 'Screen recordings', 'Agent screen recordings with each call.'],
    ['wfm', 'Workforce', 'Schedules and staffing.'],
    ['intraday', 'Intraday', 'Today\u2019s staffing against the forecast.'],
  ]],
  ['AI', [
    ['receptionist', 'AI CSR', 'An AI agent that answers calls.'],
    ['aistl', 'AI Speed to Lead', 'AI calls new web leads within seconds.'],
  ]],
  ['Field service', [
    ['field', 'Dispatch Hub', 'Tech and sales-rep scheduling.'],
    ['cardcap', 'Card capture', 'Did the agent ask for a card or deposit when booking.'],
    ['pricetalk', 'Price talk', 'How agents handle price questions.'],
    ['money', 'Revenue', 'Booked and invoiced revenue.'],
    ['leadtime', 'Booking lead time', 'Time from call to first appointment.'],
  ]],
  ['Their setup', [
    ['callflow', 'Call flow', 'Menus, hours and routing for their phone lines.'],
    ['phonesetup', 'Phone setup', 'Lines, queues, dispositions and agents.'],
    ['qasettings', 'QA settings', 'Call scoring checklist and rules.'],
    ['kb', 'Knowledge base', 'Their policies and answers for agents and AI.'],
    ['connect', 'Connect your calls', 'Bring in calls from their own phone system.'],
    ['privacy', 'Privacy requests', 'Find, export or erase a caller’s data (GDPR / CCPA requests).'],
  ]],
]

export default function PortalModulesPicker({ client, isNew, onClose }) {
  const [on, setOn] = useState(null)       // Set of page keys on now (as saved)
  const [pick, setPick] = useState(null)   // Set being edited
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let live = true
    supabase.rpc('workspace_tabs_get', { p_ws: client.id }).then(({ data, error }) => {
      if (!live) return
      if (error) return setErr(error.message)
      const offList = data?.off || []
      const s = new Set(data?.default_off
        ? (data?.on || []).filter(p => p.startsWith('/w/')).map(p => p.slice(3))
        : PORTAL_MODULES.flatMap(g => g[1].map(m => m[0])).filter(k => !offList.includes('/w/' + k)))
      setOn(s); setPick(new Set(s))
    })
    return () => { live = false }
  }, [client.id])

  const flip = (k) => setPick(p => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n })
  const changed = on && pick ? [...new Set([...on, ...pick])].filter(k => on.has(k) !== pick.has(k)) : []

  async function save() {
    setBusy(true); setErr(null)
    for (const k of changed) {
      const { error } = await supabase.rpc('workspace_tabs_set', { p_ws: client.id, p_path: '/w/' + k, p_enabled: pick.has(k) })
      if (error) { setBusy(false); return setErr(error.message) }
    }
    setBusy(false); setOn(new Set(pick)); setSaved(true)
  }

  const name = client.portal_name || client.name
  const portalUrl = `/opsis-qa?client=${client.id}`
  return (
    <div role="dialog" aria-modal="true" aria-label={`Pick portal modules for ${name}`}
      style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(2,17,22,.55)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div className="card" style={{ width: 'min(760px, 100%)', maxHeight: '90vh', overflow: 'auto', padding: 0 }}>
        <div style={{ padding: '20px 22px 12px', borderBottom: '1px solid var(--line)', position: 'sticky', top: 0, background: 'var(--card, #fff)', zIndex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 20 }}>{isNew ? `${name} is added. Pick their portal modules` : `Portal modules for ${name}`}</h2>
          <p className="page-sub" style={{ margin: '4px 0 0' }}>Only what you turn on shows in their portal's sidebar. You can change this any time from the client's 🧩 Portal modules button.</p>
          {isNew && <div style={{ marginTop: 10 }}><CsmPicker client={client} compact /></div>}
        </div>
        <div style={{ padding: '8px 22px 16px' }}>
          {!pick && !err && <p className="page-sub">Loading…</p>}
          {pick && PORTAL_MODULES.map(([group, mods]) => (
            <div key={group} style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: 14, margin: '0 0 6px' }}>{group}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))', gap: 8 }}>
                {mods.map(([k, label, hint]) => (
                  <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', border: '1px solid ' + (pick.has(k) ? 'var(--accent)' : 'var(--line)'), borderRadius: 10, cursor: 'pointer', background: pick.has(k) ? 'light-dark(#E1F3FA, #0A181D)' : 'transparent' }}>
                    <input type="checkbox" checked={pick.has(k)} onChange={() => flip(k)} style={{ marginTop: 3, width: 18, height: 18 }} />
                    <span style={{ minWidth: 0 }}><b style={{ fontSize: 14 }}>{label}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{hint}</span></span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          {err && <p style={{ color: '#B91C1C', marginTop: 12 }}>{err}</p>}
        </div>
        <div style={{ padding: '12px 22px 18px', borderTop: '1px solid var(--line)', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', position: 'sticky', bottom: 0, background: 'var(--card, #fff)' }}>
          <span className="page-sub" style={{ fontSize: 13, marginRight: 'auto' }}>
            {saved && !changed.length ? '✓ Saved. Their sidebar now shows only these modules.' : pick ? `${pick.size} module${pick.size === 1 ? '' : 's'} on` : ''}
          </span>
          {saved && !changed.length && <a className="btn btn-ghost" href={portalUrl} target="_blank" rel="noopener noreferrer">Open their portal ↗</a>}
          <button type="button" className="btn btn-ghost" onClick={onClose}>{saved || !changed.length ? 'Close' : 'Cancel'}</button>
          <button type="button" className="btn btn-primary" disabled={busy || !changed.length} onClick={save}>{busy ? 'Saving…' : 'Save modules'}</button>
        </div>
      </div>
    </div>
  )
}
