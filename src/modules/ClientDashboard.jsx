// ============================================================
//  CLIENT DASHBOARD — combo version (Brittney 12/3, STAGING)
//  Today's Client dashboard (number cards with change + trend line, by-brand table, call flow steps, sentiment &
//  mood, first contact resolution, daily trend, calls to review, agents to coach, highlights) PLUS project buttons,
//  goals with On track / Watch / Needs attention, and a by-project table. Every number and section is set in
//  Admin settings → Configuration → Client dashboard (ClientDashboardSetup), per workspace and per project.
//  Only this workspace's own calls. GCo's portal is not changed: this page is used for the Opsis CX workspace.
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { opsPerm } from '../lib/permissions'
import {
  useClientDash, cfgFor, fullCatalog, fmtVal, fmtGoal, fmtChange, statusOf, overallOf, isNa, STATUS, SECTION_INFO, stepName,
} from '../lib/clientDash'

export function StatusChip({ s }) {
  if (!s) return <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>—</span>
  const t = STATUS[s]
  return <span style={{ padding: '3px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap', background: t.bg, color: t.ink }}>{t.label}</span>
}
const TONE = { 1: '#14623F', 0: 'var(--ink-soft)', '-1': '#8A2A1B' }
const shortName = (n) => String(n || '').replace(/^.*?:\s*/, '')
const card = { padding: 18, margin: 0 }
const th = { padding: '10px 8px', borderBottom: '1px solid var(--line)', whiteSpace: 'nowrap' }
const td = { padding: '11px 8px', borderBottom: '1px solid var(--line)' }
const linkBtn = { background: 'none', border: 0, padding: 0, font: 'inherit', fontWeight: 700, color: 'var(--accent)', cursor: 'pointer', textAlign: 'left' }

function Spark({ vals, color = 'var(--accent)', h = 30 }) {
  const pts = vals.map((v, i) => [i, v]).filter(p => p[1] !== null && p[1] !== undefined)
  if (pts.length < 2) return <div style={{ height: h }} />
  const xs = vals.length - 1 || 1, ys = pts.map(p => Number(p[1])), mn = Math.min(...ys), mx = Math.max(...ys), r = (mx - mn) || 1
  const d = pts.map((p, i) => (i ? 'L' : 'M') + (p[0] / xs * 200).toFixed(1) + ' ' + (h - 3 - (Number(p[1]) - mn) / r * (h - 6)).toFixed(1)).join(' ')
  return <svg width="100%" height={h} viewBox={`0 0 200 ${h}`} preserveAspectRatio="none" aria-hidden="true" style={{ display: 'block' }}><path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>
}

export default function ClientDashboard() {
  const navigate = useNavigate()
  const [days, setDays] = useState(null)
  const { ws, wsName, info, err } = useClientDash(days)
  const [pick, setPick] = useState('overall')
  const [detail, setDetail] = useState(null)
  const [detErr, setDetErr] = useState(null)
  const period = days || info?.days || 7

  useEffect(() => {
    if (!info) return
    let live = true
    setDetail(null); setDetErr(null)
    supabase.rpc('client_dash_detail', { p_ws: ws, p_scope: pick, p_days: period }).then(({ data, error }) => {
      if (!live) return
      if (error) setDetErr(error.message); else setDetail(data)
    })
    return () => { live = false }
  }, [ws, pick, period, info])

  const cat = useMemo(() => Object.fromEntries(fullCatalog(info).map(c => [c.key, c])), [info])
  const projects = useMemo(() => (info?.scopes || []).filter(s => s.key !== 'overall'), [info])
  const projName = useMemo(() => Object.fromEntries(projects.map(p => [p.key, shortName(p.name)])), [projects])

  if (err) return <div className="page"><div className="card" style={{ padding: 18, color: '#8A2A1B' }}>Couldn't load the Client dashboard: {err}</div></div>
  if (!info) return <div className="page"><p className="page-sub">Loading the Client dashboard…</p></div>

  const cfg = cfgFor(info, pick)
  const overallCfg = cfgFor(info, 'overall')
  const cur = info.data?.[pick]?.cur || {}, prev = info.data?.[pick]?.prev || {}
  const shown = cfg.metrics.filter(m => m.show && cat[m.key])
  const live = shown.filter(m => !isNa(cat[m.key], cur[m.key]))
  const na = shown.filter(m => isNa(cat[m.key], cur[m.key]))
  const tableKeys = live.map(m => m.key)
  const dayKeys = Object.keys(detail?.days || {}).sort()
  const series = (k) => dayKeys.map(d => detail.days[d]?.[k]?.v ?? null)
  const judge = (c2, data) => overallOf(c2.metrics.filter(m => m.show && cat[m.key] && !isNa(cat[m.key], data[m.key])).map(m => statusOf(cat[m.key], m, data[m.key]?.v)), c2.overall)
  // boxes (12/3): each section, the Project dropdown, the time period and clicking through to calls have their own
  const canCalls = opsPerm('client_dash.open_calls'), canProjects = opsPerm('client_dash.projects'), canPeriod = opsPerm('client_dash.period')
  const SEC_PERM = { projects: 'client_dash.sec_projects', brands: 'client_dash.sec_brands', steps: 'client_dash.sec_steps', mood: 'client_dash.sec_mood', trend: 'client_dash.sec_trend',
    fcr: 'client_dash.sec_fcr', reviews: 'client_dash.sec_reviews', coach: 'client_dash.sec_coach', highlights: 'client_dash.sec_highlights' }
  const toCalls = (h) => { if (canCalls) navigate('/w/calls#v=calls&' + h) }
  const cbtn = { ...linkBtn, cursor: canCalls ? 'pointer' : 'default', color: canCalls ? 'var(--accent)' : 'inherit' }

  const S = {}
  S.cards = live.length > 0 && (
    <div style={{ display: 'grid', gridTemplateColumns: evenCols(live.length, live.length <= 6 ? live.length : Math.ceil(live.length / 2), 175), gap: 14 }}>
      {live.map(m => {
        const c = cat[m.key], d = cur[m.key] || {}, ch = cfg.compare ? fmtChange(c, d.v, prev[m.key]?.v) : null
        const one = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
        return (
          <div key={m.key} className="card" style={{ padding: '14px 16px', margin: 0, display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <span style={{ ...one, fontSize: 13, fontWeight: 600, color: 'var(--ink-soft)' }} title={c.label + (c.sub ? ': ' + c.sub : '')}>{c.label}</span>
              {c.custom && <span style={{ flex: '0 0 auto', fontSize: 10.5, fontWeight: 700, color: '#3B3F9E', background: '#E8E9FB', padding: '1px 6px', borderRadius: 999 }}>Custom</span>}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 40 }}>
              <span style={{ fontSize: 28, fontWeight: 800, lineHeight: 1 }}>{fmtVal(c, d.v)}</span>
              <StatusChip s={statusOf(c, m, d.v)} />
            </div>
            <div style={{ ...one, fontSize: 12.5, fontWeight: 700, minHeight: 18, color: ch ? TONE[ch.tone] : 'transparent' }}>{ch ? ch.text : '·'}</div>
            <div style={{ height: 30 }}>{detail && m.key !== 'speed_to_lead' && <Spark vals={series(m.key)} />}</div>
            <div style={{ ...one, fontSize: 12, color: 'var(--ink-soft)' }} title={fmtGoal(c, m)}>{fmtGoal(c, m)}{c.unit !== 'count' && d.n ? ` · ${Number(d.n).toLocaleString()} ${m.key === 'speed_to_lead' ? 'leads' : 'calls'}` : ''}</div>
          </div>
        )
      })}
    </div>
  )
  S.na = na.length > 0 && (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 18px', border: '1px dashed var(--line)', borderRadius: 12, padding: '10px 16px', fontSize: 13, color: 'var(--ink-soft)' }}>
      <b style={{ color: 'var(--ink)' }}>Not available yet:</b>
      {na.map(m => {
        const c = cat[m.key]
        return <span key={m.key}><b style={{ fontWeight: 600 }}>{c.label}</b> · needs {c.needs.charAt(0).toLowerCase() + c.needs.slice(1)}</span>
      })}
    </div>
  )
  if (info.opsis && pick === 'overall' && projects.length) {
    const pk = overallCfg.metrics.filter(m => m.show && cat[m.key] && !cat[m.key].needs).map(m => m.key)
    S.projects = (
      <div className="card" style={card}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>By project</h2>
          <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Each project judged by its own goals · click one to open it</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '.05em' }}>
              <th style={th}>Project</th>{pk.map(k => <th key={k} style={th}>{cat[k].label}</th>)}<th style={th}>Overall</th>
            </tr></thead>
            <tbody>
              {projects.map(p => {
                const pd = info.data?.[p.key]?.cur || {}, has = (pd.calls?.n || 0) > 0
                return (
                  <tr key={p.key}>
                    <td style={td}>{canProjects ? <button type="button" style={linkBtn} onClick={() => setPick(p.key)}>{shortName(p.name)}</button> : <b>{shortName(p.name)}</b>}</td>
                    {pk.map(k => <td key={k} style={td}>{has ? fmtVal(cat[k], pd[k]?.v) : '—'}</td>)}
                    <td style={td}>{has ? <StatusChip s={judge(cfgFor(info, p.key), pd)} /> : <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>No calls</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    )
  }
  if (detail) {
    const brands = Object.entries(detail.brands || {}).filter(([b]) => b && b !== '—').sort((a, b) => (b[1].calls?.v || 0) - (a[1].calls?.v || 0))
    if (brands.length) S.brands = (
      <div className="card" style={card}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>By brand{pick !== 'overall' ? ' · ' + (projName[pick] || '') : ''}</h2>
          <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Judged by the same goals · click a brand for its calls</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '.05em' }}>
              <th style={th}>Brand</th>{info.opsis && pick === 'overall' && <th style={th}>Project</th>}
              {tableKeys.filter(k => k !== 'speed_to_lead').map(k => <th key={k} style={th}>{cat[k].label}</th>)}<th style={th}>Status</th>
            </tr></thead>
            <tbody>
              {brands.map(([b, bd]) => {
                const bp = detail.brands_prev?.[b] || {}, pj = detail.brand_proj?.[b]
                return (
                  <tr key={b}>
                    <td style={td}><button type="button" style={cbtn} disabled={!canCalls} onClick={() => toCalls('b=' + encodeURIComponent(b))}>{b}</button></td>
                    {info.opsis && pick === 'overall' && <td style={{ ...td, color: 'var(--ink-soft)' }}>{projName[pj] || 'Not assigned'}</td>}
                    {tableKeys.filter(k => k !== 'speed_to_lead').map(k => {
                      const ch = cfg.compare ? fmtChange(cat[k], bd[k]?.v, bp[k]?.v) : null
                      return <td key={k} style={td}>{fmtVal(cat[k], bd[k]?.v)}{ch && ch.tone !== 0 && <span style={{ fontSize: 11.5, fontWeight: 700, color: TONE[ch.tone], marginLeft: 6 }}>{ch.text.split(' ')[0]}</span>}</td>
                    })}
                    <td style={td}><StatusChip s={judge(cfg, bd)} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    )
    if (detail.steps?.length) S.steps = (
      <div className="card" style={{ ...card, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>Call flow steps</h2>
        <p className="page-sub" style={{ margin: '0 0 12px', fontSize: 13 }}>How often agents did each step, out of calls where it applied · click one to hear the misses</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {detail.steps.map(s => (
            <button key={s.key} type="button" disabled={!canCalls} onClick={() => toCalls('step=' + encodeURIComponent(s.key))} style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', cursor: canCalls ? 'pointer' : 'default', textAlign: 'left' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, marginBottom: 4 }}><span>{stepName(s.key)}</span><b>{Number(s.pct).toFixed(0)}%</b></div>
              <div style={{ height: 8, borderRadius: 99, background: 'var(--line)' }}><div style={{ height: 8, borderRadius: 99, width: s.pct + '%', background: s.pct < 80 ? '#C26A1A' : 'var(--accent)' }} /></div>
            </button>
          ))}
        </div>
      </div>
    )
    const md = detail.mood
    if (md && md.n > 0) S.mood = (
      <div className="card" style={{ ...card, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>Sentiment &amp; caller mood</h2>
        <p className="page-sub" style={{ margin: '0 0 12px', fontSize: 13 }}>How callers felt at the start vs the end (1 to 5)</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginBottom: 12 }}>
          {[['At the start', md.s0], ['At the end', md.s1]].map(([l, v]) => (
            <div key={l} style={{ background: 'var(--bg)', borderRadius: 10, padding: 12 }}><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{l}</div><div style={{ fontSize: 24, fontWeight: 800 }}>{v == null ? '—' : Number(v).toFixed(1)}</div></div>
          ))}
        </div>
        {[['Got happier', md.up, '#14623F'], ['Stayed the same', md.same, null], ['Got upset', md.down, '#8A2A1B']].map(([l, v, col]) => (
          <div key={l} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, padding: '3px 0' }}><span>{l}</span><b style={{ color: col || 'inherit' }}>{Math.round(100 * v / md.n)}%</b></div>
        ))}
      </div>
    )
    const tk = (cfg.trend || []).filter(k => cat[k] && !cat[k].needs)
    if (tk.length && dayKeys.length > 1) S.trend = (
      <div className="card" style={{ ...card, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>Daily trend</h2>
        <p className="page-sub" style={{ margin: '0 0 10px', fontSize: 13 }}>{fmtDay(dayKeys[0])} – {fmtDay(dayKeys[dayKeys.length - 1])}</p>
        {tk.map(k => {
          const vals = series(k), last = [...vals].reverse().find(v => v !== null)
          return (
            <div key={k} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 180px) 1fr 70px', alignItems: 'center', gap: 12, padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>{cat[k].label}</span>
              <Spark vals={vals} h={36} />
              <b style={{ textAlign: 'right', fontSize: 14 }}>{fmtVal(cat[k], last)}</b>
            </div>
          )
        })}
      </div>
    )
    const fc = detail.fcr
    if (fc && fc.callers > 0) S.fcr = (
      <div className="card" style={{ ...card, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>First contact resolution</h2>
        <p className="page-sub" style={{ margin: '0 0 10px', fontSize: 13 }}>Callers who didn't call back within 7 days</p>
        <div style={{ fontSize: 32, fontWeight: 800 }}>{Math.round(100 * (fc.callers - fc.back) / fc.callers)}%</div>
        <p className="page-sub" style={{ margin: '6px 0 0', fontSize: 13 }}>{fc.back.toLocaleString()} of {fc.callers.toLocaleString()} callers called back.{fc.top ? ` Top reason: ${fc.top}.` : ''}</p>
      </div>
    )
    if (detail.reviews?.length) S.reviews = (
      <div className="card" style={{ ...card, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 800 }}>Calls to review</h2>
        {detail.reviews.map(r => (
          <button key={r.call_id} type="button" onClick={() => toCalls('q=' + encodeURIComponent(r.agent || '') + '&b=' + encodeURIComponent(r.brand || '') + '&out=Not%20Booked')}
            disabled={!canCalls} style={{ display: 'block', width: '100%', background: 'none', border: 0, borderTop: '1px solid var(--line)', padding: '10px 0', font: 'inherit', color: 'inherit', cursor: canCalls ? 'pointer' : 'default', textAlign: 'left', fontSize: 13.5 }}>
            <b>{r.agent || 'Unknown agent'}</b> · {r.brand} · {fmtDay(r.call_date)}
            <div className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Winnable, didn't book{r.not_booked_reason ? ': ' + r.not_booked_reason : ''}{r.score_pct != null ? ` · QA ${Number(r.score_pct).toFixed(0)}` : ''}</div>
          </button>
        ))}
      </div>
    )
    if (detail.coach?.length) S.coach = (
      <div className="card" style={{ ...card, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 800 }}>Agents to coach</h2>
        {detail.coach.map(a => (
          <button key={a.agent} type="button" onClick={() => toCalls('q=' + encodeURIComponent(a.agent))}
            disabled={!canCalls} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%', background: 'none', border: 0, borderTop: '1px solid var(--line)', padding: '10px 0', font: 'inherit', color: 'inherit', cursor: canCalls ? 'pointer' : 'default', textAlign: 'left', fontSize: 13.5 }}>
            <b>{a.agent}</b><span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>QA {a.qa ?? '—'} · asks {a.asked == null ? '—' : Math.round(a.asked) + '%'} · {a.calls} calls</span>
          </button>
        ))}
      </div>
    )
    const hl = highlights(live, cat, cur, prev, cfg, detail, period)
    if (hl.length) S.highlights = (
      <div className="card" style={{ ...card, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 800 }}>Highlights</h2>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, display: 'flex', flexDirection: 'column', gap: 8, lineHeight: 1.45 }}>{hl.map((t, i) => <li key={i}>{t}</li>)}</ul>
      </div>
    )
  }

  // lay the sections out in Setup's order; side-by-side ones pair up when they sit next to each other
  // (up to 2 of the bigger panels per row; the three small lists can sit 3 across)
  const SMALL = new Set(['reviews', 'coach', 'highlights'])
  const PAIR = new Set(['steps', 'mood', 'trend', 'fcr', ...SMALL])
  const order = cfg.sections.filter(s => s.on && S[s.key] && (!SEC_PERM[s.key] || opsPerm(SEC_PERM[s.key]))).map(s => s.key)
  const blocks = []
  order.forEach(k => {
    const last = blocks[blocks.length - 1]
    const fits = Array.isArray(last) && (last.length < 2 || (last.length === 2 && SMALL.has(k) && last.every(x => SMALL.has(x))))
    if (PAIR.has(k) && fits) last.push(k)
    else blocks.push(PAIR.has(k) ? [k] : k)
  })

  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>{wsName}{info.opsis ? ' · Contact center' : ''}</div>
          <h1 className="page-title" style={{ margin: '4px 0 2px' }}>{overallCfg.name || 'Client dashboard'}</h1>
          <p className="page-sub" style={{ margin: 0 }}>Last {period} day{period === 1 ? '' : 's'}{cfg.compare ? ` vs the ${period} days before` : ''}. Numbers, goals and sections come from Setup.</p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          {info.opsis && projects.length > 0 && canProjects && (
            <label style={{ fontSize: 13, color: 'var(--ink-soft)', display: 'flex', alignItems: 'center', gap: 6 }}>Project
              <select value={pick} onChange={e => setPick(e.target.value)} style={{ height: 40, borderRadius: 8, padding: '0 10px', minWidth: 180 }}>
                <option value="overall">All projects</option>
                {projects.map(p => <option key={p.key} value={p.key}>{p.key === 'other' ? 'Everything else (not assigned)' : shortName(p.name)}</option>)}
              </select>
            </label>
          )}
          {canPeriod && <label style={{ fontSize: 13, color: 'var(--ink-soft)', display: 'flex', alignItems: 'center', gap: 6 }}>Show
            <select value={period} onChange={e => setDays(Number(e.target.value))} style={{ height: 40, borderRadius: 8, padding: '0 10px' }}>
              {[...new Set([1, 7, 14, 30, 60, 90, info.days])].sort((a, b) => a - b).map(d => <option key={d} value={d}>{d === 1 ? 'Today' : `Last ${d} days`}</option>)}
            </select>
          </label>}
          {info.can_setup && <Link to="/client-dashboard/setup" className="btn btn-ghost" style={{ height: 40, display: 'inline-flex', alignItems: 'center' }}>Setup</Link>}
        </div>
      </div>

      {info.opsis && pick === 'other' && detail && (
        <div className="card" style={{ padding: '10px 14px', marginBottom: 14, fontSize: 13.5 }}>
          <b>Everything else</b> = calls from brands that aren't assigned to a client project yet
          {Object.keys(detail.brands || {}).filter(b => b !== '—').length ? `: ${Object.keys(detail.brands).filter(b => b !== '—').sort().join(', ')}.` : ' (none in this period).'}
          {' '}Assign them in <Link to="/cc-clients">Contact center clients</Link>.
        </div>
      )}

      {(cur.calls?.n || 0) === 0 && (
        <div className="card" style={{ padding: '12px 16px', marginBottom: 14 }}>
          <b>No calls in this period.</b> <span className="page-sub" style={{ margin: 0 }}>{pick !== 'overall' && info.opsis ? 'If this project should have calls, check that its brands are assigned in Admin settings → Contact center clients.' : 'Try a longer time period.'}</span>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {blocks.map((b, i) => Array.isArray(b)
          ? <div key={i} style={{ display: 'grid', gridTemplateColumns: evenCols(b.length, b.length, 340), gap: 14, alignItems: 'stretch' }}>{b.map(k => <Frag key={k}>{S[k]}</Frag>)}</div>
          : <Frag key={b}>{S[b]}</Frag>)}
        {!detail && !detErr && <p className="page-sub">Loading brands, call flow and trends…</p>}
        {detErr && <div className="card" style={{ padding: 14, color: '#8A2A1B' }}>Some sections couldn't load: {detErr}</div>}
      </div>

      <p className="page-sub" style={{ fontSize: 12.5, marginTop: 16 }}>Only {wsName} calls show here.</p>
    </div>
  )
}
const Frag = ({ children }) => children || null
// at most "cols" per row, every column the same width, wrapping to fewer on small screens (never a lone straggler on wide ones)
function evenCols(n, cols, min) {
  const c = Math.max(1, Math.min(n, cols))
  return `repeat(auto-fit, minmax(max(min(100%, ${min}px), calc((100% - ${(c - 1) * 14}px) / ${c})), 1fr))`
}
function fmtDay(d) { if (!d) return ''; const x = new Date(d + 'T12:00:00'); return x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) }

// Plain-English highlights from the numbers (not AI-written): biggest gain, biggest drop, top reason calls didn't book, weakest step.
function highlights(live, cat, cur, prev, cfg, detail, period) {
  const out = []
  if (cfg.compare) {
    const moves = live.map(m => {
      const c = cat[m.key], ch = fmtChange(c, cur[m.key]?.v, prev[m.key]?.v)
      return ch && ch.tone !== 0 ? { c, ch, m, mag: Math.abs(Number(cur[m.key]?.v) - Number(prev[m.key]?.v)) / (Math.abs(Number(prev[m.key]?.v)) || 1) } : null
    }).filter(Boolean).sort((a, b) => b.mag - a.mag)
    const up = moves.find(x => x.ch.tone === 1), down = moves.find(x => x.ch.tone === -1)
    if (up) out.push(`${up.c.label} got better: ${fmtVal(up.c, cur[up.m.key]?.v)} (${up.ch.text} vs the ${period} days before).`)
    if (down) out.push(`${down.c.label} slipped: ${fmtVal(down.c, cur[down.m.key]?.v)} (${down.ch.text}).`)
  }
  const bad = live.filter(m => statusOf(cat[m.key], m, cur[m.key]?.v) === 'bad').map(m => cat[m.key].label)
  if (bad.length) out.push(`Needs attention: ${bad.join(', ')}.`)
  const r = detail?.reasons?.[0]
  if (r) out.push(`Most common reason calls didn't book: “${r.r}” (${r.n} call${r.n === 1 ? '' : 's'}).`)
  const weak = [...(detail?.steps || [])].sort((a, b) => a.pct - b.pct)[0]
  if (weak && weak.pct < 90) out.push(`Weakest call flow step: ${stepName(weak.key)}, done on ${Number(weak.pct).toFixed(0)}% of calls.`)
  return out.slice(0, 5)
}

export { SECTION_INFO }
