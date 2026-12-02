// ============================================================
//  SCORECARD → AGENTS (Brittney 12/2, STAGING)
//  Everyone's scorecard for one project (Opsis CX) or the workspace, built from that scorecard's setup:
//  rank, score, rating and each number it shows, with the goal under each column. People below the minimum graded
//  calls are listed underneath as "Not rated". Data: scorecard_scopes + scorecard_team.
// ============================================================
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useScorecardWorkspace, fmtMetric, fmtGoal, metGoal, RatingChip } from '../lib/scorecard'

const keyOf = (p) => p ?? 'default'
const th = { padding: '0 10px 8px', textAlign: 'left', fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)', verticalAlign: 'bottom' }
const td = { padding: '10px', borderTop: '1px solid var(--line)' }

export default function ScorecardTeam({ canSetup, onCallQuality }) {
  const { ws, wsName } = useScorecardWorkspace()
  const navigate = useNavigate()
  const [scopes, setScopes] = useState(null)
  const [pick, setPick] = useState(null)
  const [days, setDays] = useState(null)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    setScopes(null); setData(null); setErr('')
    supabase.rpc('scorecard_scopes', { p_ws: ws }).then(({ data, error }) => {
      if (error) { setErr(error.message); setScopes([]); return }
      setScopes(data || []); setPick(keyOf((data || [])[0]?.project_id))
    })
  }, [ws])
  const scope = (scopes || []).find(s => keyOf(s.project_id) === pick)
  useEffect(() => {
    if (!scope) return
    let live = true
    setData(null)
    supabase.rpc('scorecard_team', { p_ws: ws, p_project: scope.project_id ?? null, p_days: days }).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else { setErr(''); setData(data) }
    })
    return () => { live = false }
  }, [ws, pick, days]) // eslint-disable-line react-hooks/exhaustive-deps

  const cfg = data?.config
  const catBy = Object.fromEntries((data?.metrics || []).map(m => [m.key, m]))
  const cols = (cfg?.metrics || []).filter(m => catBy[m.key])
  const people = data?.data?.people || []
  const rated = people.filter(p => p.score != null), notRated = people.filter(p => p.score == null)

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        {(scopes || []).length > 1 && (
          <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>Scorecard
            <select className="input" style={{ width: 'auto' }} value={pick || ''} onChange={e => setPick(e.target.value)}>
              {scopes.map(s => <option key={keyOf(s.project_id)} value={keyOf(s.project_id)}>{s.config?.name || s.name}</option>)}
            </select>
          </label>
        )}
        <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>Show
          <select className="input" style={{ width: 'auto' }} value={days ?? ''} onChange={e => setDays(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{cfg ? `Last ${cfg.period_days} days (scorecard setting)` : 'Scorecard setting'}</option>
            {[7, 14, 30, 60, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}
          </select>
        </label>
        <span style={{ flex: 1 }} />
        {onCallQuality && <button className="btn btn-ghost" onClick={onCallQuality}>Call quality list</button>}
        {canSetup && <button className="btn btn-ghost" onClick={() => navigate('/scorecard/setup' + (scope?.project_id ? '?p=' + scope.project_id : ''))}>Set up this scorecard</button>}
      </div>

      {err && <div className="card" style={{ color: '#8A2A1B' }}>{err}</div>}
      {!err && (scopes === null || (scope && !data)) && <div className="card"><p className="page-sub" style={{ margin: 0 }}>Loading scorecards…</p></div>}

      {data && cfg && (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
            <div>
              <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>{cfg.name || scope?.name}</h2>
              <p className="page-sub" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
                {wsName} · last {data.data.days} days · {rated.length} {cfg.people_label?.toLowerCase() || 'agents'} rated ({data.data.min_calls}+ graded calls)
                {!cfg.saved && ' · using the starting settings, not set up yet'}
              </p>
            </div>
          </div>
          {people.length === 0 ? <p className="page-sub" style={{ margin: 0 }}>No graded calls for this scorecard in these dates.</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                <thead><tr>
                  <th style={th}>#</th><th style={th}>{cfg.people_label || 'Agents'}</th><th style={th}>Score</th>
                  {cfg.ratings?.enabled !== false && <th style={th}>Rating</th>}
                  {cols.map(m => (
                    <th key={m.key} style={th} title={catBy[m.key]?.description}>
                      {catBy[m.key]?.label}
                      <div style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600, fontSize: 11 }}>{Number(m.weight) > 0 ? `${m.weight} weight · ` : ''}{fmtGoal(catBy[m.key], m.goal)}</div>
                    </th>
                  ))}
                </tr></thead>
                <tbody>
                  {[...rated, ...notRated].map(p => (
                    <tr key={p.name} style={{ opacity: p.score == null ? .55 : 1 }}>
                      <td style={{ ...td, fontWeight: 700 }}>{p.rank ?? '—'}</td>
                      <td style={{ ...td, fontWeight: 600, whiteSpace: 'nowrap' }}>{p.name}</td>
                      <td style={{ ...td, fontWeight: 800 }}>{p.score ?? 'Not rated'}</td>
                      {cfg.ratings?.enabled !== false && <td style={td}><RatingChip cfg={cfg} label={p.rating} /></td>}
                      {cols.map(m => {
                        const v = p.values?.[m.key], hit = metGoal(catBy[m.key], v, m.goal)
                        return <td key={m.key} style={{ ...td, color: hit === false ? '#A8441A' : 'inherit', fontWeight: hit === false ? 700 : 400 }}>{fmtMetric(catBy[m.key], v)}</td>
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="page-sub" style={{ fontSize: 12, margin: '10px 0 0' }}>Numbers in orange missed their goal. The score is out of 100: how close each person is to each goal, weighted.</p>
        </div>
      )}
    </div>
  )
}
