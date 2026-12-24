// ============================================================
//  MY SCORECARD (Brittney 12/2, STAGING)
//  An agent's own card on each scorecard they work on (one per contact center project, set up in Admin settings →
//  Scorecards): score, rating, rank, and each number with its goal. Below: when their schedule releases (that tier
//  still comes from sc_scorecard and keeps driving schedule release) and their QA score by week.
//  Data: my_scorecards(p_days) and my_csr_scorecard (weekly chart) — only ever the signed-in person's own numbers.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fmtMetric, fmtGoal, metGoal, metaOf, valKey, RatingChip } from '../lib/scorecard'

export default function MyScorecard({ embedded } = {}) {
  const [days, setDays] = useState(null)
  const [data, setData] = useState(null)
  const [weeks, setWeeks] = useState([])
  const [pick, setPick] = useState(0)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setErr('')
    supabase.rpc('my_scorecards', { p_days: days }).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else setData(data)
    })
    return () => { live = false }
  }, [days])
  useEffect(() => { supabase.rpc('my_csr_scorecard', { p_days: 30 }).then(({ data }) => setWeeks(data?.weeks || [])) }, [])
  // Issue #135: the tier/rank next to "Schedule release" must be ranked against the whole team, as admins see it.
  const [teamTier, setTeamTier] = useState(null)
  useEffect(() => { supabase.rpc('my_scorecard_tier').then(({ data, error }) => { if (!error && Array.isArray(data) && data[0]) setTeamTier(data[0]) }) }, [])

  const cards = data?.scorecards || []
  const card = cards[Math.min(pick, Math.max(0, cards.length - 1))]
  const catBy = Object.fromEntries((data?.metrics || []).map(m => [m.key, m]))
  const cfg = card?.config, me = card?.me
  const rel = data?.release && teamTier ? { ...data.release, tier: teamTier.performance_tier, rank: teamTier.agent_rank } : data?.release

  return (
    <div className={embedded ? '' : 'page'}>
      {!embedded && <h1 className="page-title">My scorecard</h1>}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        {cards.length > 1 && cards.map((c, i) => (
          <button key={c.name} className={'btn ' + (i === pick ? 'btn-primary' : 'btn-ghost')} onClick={() => setPick(i)}>{c.name}</button>
        ))}
        <span style={{ flex: 1 }} />
        <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>Show
          <select className="input" value={days ?? card?.days ?? 30} onChange={e => setDays(Number(e.target.value))} style={{ width: 'auto' }}>
            {[...new Set([7, 14, 30, 60, 90, card?.days || 30])].sort((a, b) => a - b).map(n => <option key={n} value={n}>Last {n} days</option>)}
          </select>
        </label>
      </div>

      {err && <div className="card" style={{ color: '#8A2A1B' }}>Couldn't load your scorecard: {err}</div>}
      {!data && !err && <div className="card"><p className="page-sub" style={{ margin: 0 }}>Loading your scorecard…</p></div>}
      {data && !card && <div className="card" style={{ marginBottom: 14 }}><p className="page-sub" style={{ margin: 0 }}>You don't have any graded calls in these dates yet, so there's no scorecard to show.</p></div>}

      {card && me && <>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', padding: 18, marginBottom: 14 }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 90 }}>
            <span style={{ fontSize: 34, fontWeight: 800, lineHeight: 1 }}>{me.score ?? '—'}</span>
            <span className="page-sub" style={{ margin: 0, fontSize: 12 }}>score</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 220 }}>
            <b style={{ fontSize: 16 }}>{card.name}</b>
            {me.score != null
              ? <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><RatingChip cfg={cfg} label={me.rating} /><span style={{ fontWeight: 600 }}>#{me.rank} of {card.rated_count}</span></span>
              : <span className="page-sub" style={{ margin: 0 }}>Not rated yet: you need {card.min_calls}+ graded calls in these dates (you have {me.graded}).</span>}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 14 }}>
          {(cfg?.metrics || []).filter(m => catBy[m.key]).map(m => {
            const c = metaOf(catBy[m.key], m), v = me.values?.[valKey(m)], hit = metGoal(c, v, m.goal)
            return (
              <div key={m.key} className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }} title={c.description}>
                <span className="page-sub" style={{ fontSize: 12.5, margin: 0 }}>{c.label}</span>
                <span style={{ fontSize: 26, fontWeight: 800, lineHeight: 1.1 }}>{fmtMetric(c, v)}</span>
                <span style={{ fontSize: 12, fontWeight: 600, color: hit == null ? 'var(--ink-soft)' : hit ? '#14623F' : '#A8441A' }}>
                  {m.goal == null || m.goal === '' ? 'For your info' : `${hit ? '✓ Goal met' : 'Goal'}: ${fmtGoal(c, m.goal)}`}
                </span>
              </div>
            )
          })}
        </div>
      </>}

      {data && rel?.release && (
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: 16, marginBottom: 14 }}>
          <b>Schedule release</b>
          <span>{rel.tier ? `${rel.tier}${rel.rank ? ` (#${rel.rank})` : ''} · ` : ''}{rel.release}</span>
        </div>
      )}

      {data && (
        <div className="card" style={{ padding: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 12px' }}>My QA score by week <span className="page-sub" style={{ fontSize: 12, fontWeight: 600 }}>· all projects</span></h2>
          {weeks.length === 0
            ? <p className="page-sub" style={{ margin: 0 }}>No graded calls in the last 8 weeks.</p>
            : <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, height: 150 }} role="img" aria-label="QA score by week">
              {weeks.map(w => (
                <div key={w.week} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, minWidth: 0 }} title={`${w.qa}% · ${w.n} calls`}>
                  <span style={{ fontSize: 11.5, fontWeight: 700 }}>{Math.round(w.qa)}</span>
                  <div style={{ width: '100%', maxWidth: 36, height: `${Math.max(4, w.qa) * 0.9}px`, background: 'var(--accent)', borderRadius: '6px 6px 2px 2px' }} />
                  <span className="page-sub" style={{ fontSize: 11, margin: 0, whiteSpace: 'nowrap' }}>{new Date(w.week + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                </div>
              ))}
            </div>}
        </div>
      )}
    </div>
  )
}
