// ============================================================
//  MY SCORECARD (Brittney 12/2, STAGING)
//  An agent's own card in the newer scorecard (the CSR Scorecards). Replaces the old Scorecard page in the
//  one-platform menu. Numbers come from the agent's AI-graded calls (same grading as CSR Scorecards); tier, rank and
//  when their schedule releases still come from the ranking math (sc_scorecard), which keeps driving schedule release.
//  Data: RPC my_csr_scorecard(p_days) — only ever the signed-in person's own numbers.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const TIER = {
  'Top Performer': { bg: '#E3F6EC', ink: '#14623F' },
  'High Performer': { bg: '#E1F3FA', ink: '#0A5F70' },
  Developing: { bg: '#FFF4E0', ink: '#7A4B00' },
  'Needs Improvement': { bg: '#FDE8E4', ink: '#8A2A1B' },
}
const pct = (a, b) => (b ? (100 * a) / b : null)
const show = (v, dp = 0) => (v == null ? '—' : v.toFixed(dp) + '%')

function Tile({ label, value, prev, hint, dp = 0 }) {
  const d = value != null && prev != null ? value - prev : null
  return (
    <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }} title={hint}>
      <span className="page-sub" style={{ fontSize: 12.5, margin: 0 }}>{label}</span>
      <span style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.1 }}>{show(value, dp)}</span>
      <span style={{ fontSize: 12, fontWeight: 600, color: d == null ? 'var(--ink-soft)' : d >= 0 ? '#14623F' : '#8A2A1B' }}>
        {d == null ? 'Nothing to compare yet' : `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(dp)} pts vs the period before`}
      </span>
    </div>
  )
}

export default function MyScorecard({ embedded } = {}) {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setErr('')
    supabase.rpc('my_csr_scorecard', { p_days: days }).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else setData(data)
    })
    return () => { live = false }
  }, [days])

  const c = data?.cur || {}, p = data?.prev || {}, t = data?.tier
  const weeks = data?.weeks || []
  const ts = TIER[t?.tier] || null
  return (
    <div className={embedded ? '' : 'page'}>
      <div style={{ display: 'flex', justifyContent: embedded ? 'flex-end' : 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        {!embedded && <div>
          <h1 className="page-title">My scorecard</h1>
          <p className="page-sub" style={{ margin: 0 }}>How your calls are going, from the calls our AI graded, and where you rank.</p>
        </div>}
        <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>Show
          <select className="input" value={days} onChange={e => setDays(Number(e.target.value))} style={{ width: 'auto' }}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
        </label>
      </div>

      {err && <div className="card" style={{ color: '#8A2A1B' }}>Couldn't load your scorecard: {err}</div>}
      {!data && !err && <div className="card"><p className="page-sub" style={{ margin: 0 }}>Loading your scorecard…</p></div>}

      {data && <>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: 18, marginBottom: 14 }}>
          {t?.tier
            ? <span style={{ background: ts?.bg || 'var(--accent-bg)', color: ts?.ink || 'var(--accent)', fontWeight: 800, borderRadius: 999, padding: '6px 14px', fontSize: 14 }}>{t.tier}</span>
            : <span style={{ background: 'var(--bg-soft)', fontWeight: 700, borderRadius: 999, padding: '6px 14px', fontSize: 14 }}>Not ranked yet</span>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: 1, minWidth: 220 }}>
            <b style={{ fontSize: 15 }}>{t?.rank ? `You're #${t.rank}${t.of ? ` of ${t.of}` : ''}` : (t?.hold_reason || 'You need more handled calls this month to be ranked.')}</b>
            {t?.release && <span className="page-sub" style={{ margin: 0 }}>{t.release}</span>}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 14 }}>
          <Tile label="QA score" value={c.qa ?? null} prev={p.qa ?? null} dp={1} hint="Average score of your graded calls." />
          <Tile label="Booking rate" value={pct(c.booked, c.decided)} prev={pct(p.booked, p.decided)} hint="Calls you booked, out of calls that ended booked or not booked." />
          <Tile label="Asked for the booking" value={pct(c.asked, c.opps)} prev={pct(p.asked, p.opps)} hint="How often you asked to book when there was a chance to." />
          <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="page-sub" style={{ fontSize: 12.5, margin: 0 }}>Graded calls</span>
            <span style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.1 }}>{c.graded || 0}</span>
            <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{c.booked || 0} booked · {c.opps || 0} chances to book</span>
          </div>
        </div>

        <div className="card" style={{ padding: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 12px' }}>QA score by week</h2>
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
      </>}
    </div>
  )
}
