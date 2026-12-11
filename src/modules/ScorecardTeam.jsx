// ============================================================
//  SCORECARD → AGENTS (Brittney 12/2, STAGING — approved mockup "Agents scorecard mockup")
//  Opens on everyone's OVERALL scorecard: all clients & projects combined. Search by name; optional filter to one
//  client/project (then that project's own scorecard). Click a name → pop-up with their breakdown by client &
//  project, each with its own score, rating, rank and the numbers that project's scorecard tracks.
//  Overall score = each project's score weighted by the person's graded calls there.
//  Data: scorecard_overall (all combined + per-project rows) and scorecard_team (one project).
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { opsPerm } from '../lib/permissions'
import { useScorecardWorkspace, fmtMetric, fmtGoal, metGoal, metaOf, valKey, RatingChip } from '../lib/scorecard'
import Scorecard from './Scorecard'

const keyOf = (p) => p ?? 'default'
const th = { padding: '0 10px 8px', textAlign: 'left', fontSize: 10.5, letterSpacing: '.07em', textTransform: 'uppercase', color: 'var(--ink-soft)', verticalAlign: 'bottom', fontWeight: 700 }
const td = { padding: '12px 10px', borderTop: '1px solid var(--line)' }
const sel = { width: 'auto' }

function Breakdown({ person, data, onClose, onCallQuality, onCalls }) {
  const catBy = Object.fromEntries((data.metrics || []).map(m => [m.key, m]))
  const scopeBy = Object.fromEntries((data.scopes || []).map(s => [keyOf(s.project_id), s]))
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const projects = person.projects || []
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(8,30,36,.55)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '48px 16px', overflowY: 'auto' }}>
      <section role="dialog" aria-modal="true" aria-label={`${person.name} scorecard breakdown`} onClick={e => e.stopPropagation()}
        style={{ background: 'var(--surface)', color: 'var(--ink)', borderRadius: 20, width: '100%', maxWidth: 980, boxShadow: '0 24px 60px rgba(0,0,0,.25)', padding: '26px 28px 28px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <header style={{ display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
          <div aria-hidden="true" style={{ width: 56, height: 56, borderRadius: 999, background: 'var(--accent)', color: 'var(--accent-ink, #fff)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 20 }}>{(person.name || '?')[0]}</div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{person.name}</h2>
            <p className="page-sub" style={{ margin: '4px 0 0', fontSize: 13 }}>Last {data.days} days · {person.graded} graded calls{person.values?.manual_audits ? ` (${person.values.ai_graded || 0} by AI, ${person.values.manual_audits} manual ${person.values.manual_audits === 1 ? 'audit' : 'audits'})` : ''} · works on {projects.length} {projects.length === 1 ? 'project' : 'projects'}</p>
          </div>
          <button className="btn btn-ghost" aria-label="Close" onClick={onClose} style={{ width: 44, height: 44, padding: 0, fontSize: 18 }}>✕</button>
        </header>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="card" style={{ padding: 14, margin: 0 }}><div className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Overall score</div><div style={{ fontSize: 30, fontWeight: 800 }}>{person.score ?? '—'}</div></div>
          <div className="card" style={{ padding: 14, margin: 0 }}><div className="page-sub" style={{ margin: '0 0 6px', fontSize: 12.5 }}>Rating</div>{person.rating ? <RatingChip cfg={data.config} label={person.rating} /> : <span className="page-sub" style={{ margin: 0 }}>Not rated yet</span>}</div>
          <div className="card" style={{ padding: 14, margin: 0 }}><div className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Overall rank</div><div style={{ fontSize: 30, fontWeight: 800 }}>{person.rank ? <>#{person.rank} <span className="page-sub" style={{ fontSize: 14, fontWeight: 600 }}>of {data.rated_count}</span></> : '—'}</div></div>
          {person.release && <div className="card" style={{ padding: 14, margin: 0 }}><div className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Schedule release</div><div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>{String(person.release).replace(/^Your schedule will release at /i, '')}</div></div>}
        </div>

        <h3 style={{ margin: '4px 0 0', fontSize: 16, fontWeight: 800 }}>By client &amp; project</h3>
        {projects.map(p => {
          const cfg = scopeBy[keyOf(p.project_id)]?.config || {}
          return (
            <div key={keyOf(p.project_id)} style={{ border: '1px solid var(--line)', borderRadius: 16, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <b style={{ fontSize: 15.5 }}>{p.name}</b>
                <RatingChip cfg={cfg} label={p.rating} />
                <span style={{ flex: 1 }} />
                <span className="page-sub" style={{ margin: 0, fontSize: 13 }}>
                  {p.score != null ? <>Score <b style={{ color: 'var(--ink)', fontSize: 16 }}>{p.score}</b> · #{p.rank} of {p.of} · </> : <>Not rated here yet ({cfg.min_calls ?? 10}+ graded calls needed) · </>}{p.graded} graded calls
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                {(cfg.metrics || []).filter(m => catBy[m.key] && m.key !== 'graded_calls').map(m => {
                  const c = metaOf(catBy[m.key], m), v = p.values?.[valKey(m)], hit = metGoal(c, v, m.goal)
                  return (
                    <div key={m.key} style={{ background: 'var(--bg-soft)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 4 }} title={c.description}>
                      <span className="page-sub" style={{ margin: 0, fontSize: 12 }}>{c.label}</span>
                      <span style={{ fontSize: 22, fontWeight: 800 }}>{fmtMetric(c, v)}</span>
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: hit == null ? 'var(--ink-soft)' : hit ? '#14623F' : '#A8441A' }}>
                        {m.goal == null || m.goal === '' ? 'For your info' : `${hit ? '✓ Goal met' : hit === false ? 'Missed goal' : 'Goal'}: ${fmtGoal(c, m.goal)}`}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {opsPerm('scorecard.agents_calls') && <button className="btn btn-primary" onClick={() => onCalls(person.name)}>Hear their calls</button>}
          <button className="btn btn-ghost" onClick={() => onCallQuality(person.name)}>Open their call quality page</button>
          <button className="btn btn-ghost" onClick={() => onCallQuality(person.name)}>Coaching notes</button>
        </div>
      </section>
    </div>
  )
}

export default function ScorecardTeam({ canSetup, onCallQuality, onOpenPerson, onCalls, openName }) {
  const { ws, wsName, isOpsis } = useScorecardWorkspace()
  const navigate = useNavigate()
  const [days, setDays] = useState(null)
  const [scope, setScope] = useState('all')          // 'all' = everything combined, else a project key
  const [q, setQ] = useState('')
  const [data, setData] = useState(null)
  const [one, setOne] = useState(null)                // one project's scorecard (when filtered)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)
  // ?person=Name (from the Directory's "View scorecard"): find them and open their breakdown once the data is in.
  const [asked, setAsked] = useState(null)
  useEffect(() => { if (openName) setQ(openName) }, [openName])
  useEffect(() => {
    if (!openName || !data || asked === openName) return
    setAsked(openName)
    const hit = (data.people || []).find(p => (p.name || '').trim().toLowerCase() === openName.trim().toLowerCase())
    if (hit) setOpen(hit.name)
  }, [openName, data, asked])

  useEffect(() => {
    let live = true
    setData(null); setErr('')
    supabase.rpc('scorecard_overall', { p_ws: ws, p_days: days }).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else setData(data)
    })
    return () => { live = false }
  }, [ws, days])
  const scopes = data?.scopes || []
  const pickedScope = scopes.find(s => keyOf(s.project_id) === scope)
  useEffect(() => {
    if (scope === 'all' || !pickedScope) { setOne(null); return }
    let live = true
    setOne(null)
    supabase.rpc('scorecard_team', { p_ws: ws, p_project: pickedScope.project_id ?? null, p_days: days }).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else setOne(data)
    })
    return () => { live = false }
  }, [ws, scope, days, data]) // eslint-disable-line react-hooks/exhaustive-deps

  const catBy = Object.fromEntries((data?.metrics || []).map(m => [m.key, m]))
  const isAll = scope === 'all'
  // 12/11 (Brittney): for Opsis CX, "All agents" is Agent Metrics: the ranked scorecard from 12/5 (sc_scorecard), with its
  // rules on Scorecard setup → Agent Metrics. Picking a client / project below opens that project's own scorecard.
  const ranked = isOpsis && isAll
  const cfg = isAll ? data?.config : one?.config
  const cols = (cfg?.metrics || []).filter(m => catBy[m.key])
  const peopleAll = isAll ? (data?.people || []) : (one?.data?.people || [])
  const people = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? peopleAll.filter(p => (p.name || '').toLowerCase().includes(s)) : peopleAll
  }, [peopleAll, q])
  const ratedCount = isAll ? data?.rated_count : one?.data?.rated_count
  // The pop-up always shows the person's overall + every project, whichever view the list is on.
  const fullPerson = (name) => (data?.people || []).find(p => p.name === name)

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 10, padding: '0 12px', minHeight: 42, flex: '0 1 320px' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input type="search" aria-label="Find an agent" placeholder="Find by name…" value={q} onChange={e => setQ(e.target.value)}
            style={{ border: 0, outline: 0, font: 'inherit', fontSize: 14, flex: 1, minWidth: 0, background: 'transparent', color: 'var(--ink)' }} />
        </label>
        {!ranked && <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>Show
          <select className="input" style={sel} value={days ?? data?.days ?? 30} onChange={e => setDays(Number(e.target.value))}>
            {[...new Set([7, 14, 30, 60, 90, data?.days || 30])].sort((a, b) => a - b).map(n => <option key={n} value={n}>Last {n} days</option>)}
          </select>
        </label>}
        {scopes.length > 1 && opsPerm('scorecard.agents_filter') && (
          <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>Client / project
            <select className="input" style={sel} value={scope} onChange={e => setScope(e.target.value)}>
              <option value="all">{isOpsis ? 'All agents (ranked)' : 'All combined'}</option>
              {scopes.map(s => <option key={keyOf(s.project_id)} value={keyOf(s.project_id)}>{s.name}</option>)}
            </select>
          </label>
        )}
        <span style={{ flex: 1 }} />
        {onCallQuality && <button className="btn btn-ghost" onClick={() => onCallQuality()}>Call quality list</button>}
        {canSetup && <button className="btn btn-ghost" onClick={() => navigate('/scorecard/setup' + (ranked ? '?p=ranked' : isAll ? '?p=overall' : pickedScope?.project_id ? '?p=' + pickedScope.project_id : ''))}>Set up scorecards</button>}
      </div>

      {ranked && <Scorecard embedded />}

      {!ranked && err && <div className="card" style={{ color: '#8A2A1B' }}>{err}</div>}
      {!ranked && !err && (!data || (!isAll && !one)) && <div className="card"><p className="page-sub" style={{ margin: 0 }}>Loading scorecards…</p></div>}

      {!ranked && !err && cfg && (isAll ? data : one) && (
        <div className="card" style={{ padding: '18px 20px' }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>{isAll ? 'Overall · all clients & projects' : (cfg.name || pickedScope?.name)}</h2>
          <p className="page-sub" style={{ margin: '2px 0 10px', fontSize: 12.5 }}>
            {wsName} · last {isAll ? data.days : one.data.days} days · {ratedCount || 0} {(cfg.people_label || 'agents').toLowerCase()} rated ({isAll ? data.min_calls : one.data.min_calls}+ graded calls)
            {q && ` · ${people.length} matching "${q}"`}
          </p>
          {people.length === 0 ? <p className="page-sub" style={{ margin: 0 }}>{q ? 'No one matches that name.' : 'No graded calls in these dates.'}</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                <thead><tr>
                  <th style={th}>#</th><th style={th}>{cfg.people_label || 'Agents'}</th><th style={th}>{isAll ? 'Overall score' : 'Score'}</th>
                  {cfg.ratings?.enabled !== false && <th style={th}>Rating</th>}
                  {cols.map(m => (
                    <th key={m.key} style={th} title={catBy[m.key]?.description}>
                      {catBy[m.key]?.label}
                      {(!isAll || m.goal != null) && <div style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600, fontSize: 11 }}>{!isAll && Number(m.weight) > 0 ? `${m.weight} weight · ` : ''}{fmtGoal(metaOf(catBy[m.key], m), m.goal)}</div>}
                    </th>
                  ))}
                  {isAll && <th style={th}>Projects</th>}
                </tr></thead>
                <tbody>
                  {people.map(p => (
                    <tr key={p.name} style={{ opacity: p.score == null ? .55 : 1 }}>
                      <td style={{ ...td, fontWeight: 700 }}>{p.rank ?? '—'}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        {opsPerm('scorecard.agents_breakdown') ? <button onClick={() => setOpen(p.name)} style={{ all: 'unset', cursor: 'pointer', fontWeight: 700, textDecoration: 'underline', textDecorationColor: 'color-mix(in srgb, var(--accent) 45%, transparent)', textUnderlineOffset: 3 }}>{p.name}</button> : <b>{p.name}</b>}
                      </td>
                      <td style={{ ...td, fontWeight: 800 }}>{p.score ?? 'Not rated'}</td>
                      {cfg.ratings?.enabled !== false && <td style={td}><RatingChip cfg={cfg} label={p.rating} /></td>}
                      {cols.map(m => {
                        const c = metaOf(catBy[m.key], m), v = p.values?.[valKey(m)], hit = metGoal(c, v, m.goal)
                        return <td key={m.key} style={{ ...td, color: hit === false ? '#A8441A' : 'inherit', fontWeight: hit === false ? 700 : 400 }}>{fmtMetric(c, v)}</td>
                      })}
                      {isAll && <td style={{ ...td, fontSize: 12.5, color: 'var(--ink-soft)' }}>{(p.projects || []).map(x => x.name.replace(/^GarageCo: /, '')).join(', ')}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="page-sub" style={{ fontSize: 12, margin: '10px 0 0' }}>
            Numbers in orange missed their goal. {isAll ? "Overall score = each project's score, weighted by how many graded calls they had there." : 'The score is out of 100: how close each person is to each goal, weighted.'} Click a name for their breakdown.
          </p>
        </div>
      )}

      {!ranked && open && data && fullPerson(open) && (
        <Breakdown person={fullPerson(open)} data={data} onClose={() => setOpen(null)}
          onCallQuality={(name) => { setOpen(null); onOpenPerson && onOpenPerson(name) }}
          onCalls={(name) => { setOpen(null); onCalls && onCalls(name) }} />
      )}
    </div>
  )
}
