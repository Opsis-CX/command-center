// ============================================================
//  SCORECARD SETUP (Brittney 12/2, STAGING)
//  Admin settings → Configuration → Scorecards (also "Set up" on Scorecard → Agents).
//  One scorecard per contact center project in the Opsis CX workspace (plus "Everything else"), or one per client
//  workspace. Pick the numbers, how much each counts, the goal for each, the time period, the minimum graded calls
//  to be rated, and the rating levels. Preview with real numbers before saving; every save is kept in the history.
//  Data: scorecard_scopes / scorecard_team (p_cfg = preview) / scorecard_save / scorecard_history.
//  Permission: scorecard.setup (its own checkbox, starts unchecked).
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { opsPerm } from '../lib/permissions'
import { useScorecardWorkspace, fmtMetric, metaOf, valKey, unitWord, RatingChip } from '../lib/scorecard'
import AgentMetricsSetup from './AgentMetricsSetup'

const keyOf = (p) => p ?? 'default'
const OVERALL = 'overall'   // the Agents page's overall view (all clients & projects combined), 12/2
const RANKED = 'ranked'     // Opsis CX's Agent Metrics: the ranked scorecard (sc_scorecard rules), 12/11
const inp = { padding: '7px 9px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)' }
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 18, marginBottom: 14 }
const h2 = { fontSize: 16, fontWeight: 800, margin: '0 0 4px' }
const sub = { margin: '0 0 12px', fontSize: 13 }

// Saved/default config → an editable draft with one row per number in the catalog.
function toDraft(cfg, catalog) {
  const on = Object.fromEntries((cfg.metrics || []).map(m => [m.key, m]))
  const row = (c) => ({ key: c.key, on: !!on[c.key], weight: on[c.key]?.weight ?? 0, goal: on[c.key] ? (on[c.key].goal ?? '') : (c.default_goal ?? ''),
    dir: on[c.key]?.dir || '', show: on[c.key]?.show || 'pct' })
  // a saved step that isn't on recent calls any more still shows, so it can be turned off
  const gone = (cfg.metrics || []).filter(m => !catalog.some(c => c.key === m.key)).map(m => ({ ...row({ key: m.key }), on: true }))
  return {
    name: cfg.name || '', people_label: cfg.people_label || 'Agents', period_days: cfg.period_days || 30, min_calls: cfg.min_calls ?? 10,
    metrics: [...catalog.map(row), ...gone],
    adjust: { enabled: cfg.adjust?.enabled !== false, calls: cfg.adjust?.calls ?? 15 },
    include_manual: cfg.include_manual !== false,
    ratings: { enabled: cfg.ratings?.enabled !== false, mode: cfg.ratings?.mode === 'rank' ? 'rank' : 'score',
      bands: (cfg.ratings?.bands || []).map(b => ({ label: b.label, min: b.min ?? 0, upto: b.upto ?? '' })) },
  }
}
// which parts of the scorecard changed (12/3): each part needs its own box, and only changed parts are sent
const SC_PARTS = { basics: ['name', 'people_label', 'period_days', 'min_calls'], counts: ['metrics'], ratings: ['ratings'], fairness: ['adjust', 'include_manual'] }
function changedParts(before, after) {
  return Object.keys(SC_PARTS).filter(p => SC_PARTS[p].some(k => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null)))
}
const FS = { border: 0, padding: 0, margin: 0, minWidth: 0 }
function fromDraft(d) {
  return {
    name: d.name.trim() || null, people_label: d.people_label.trim() || 'Agents', period_days: Number(d.period_days) || 30, min_calls: Math.max(0, Number(d.min_calls) || 0),
    metrics: d.metrics.filter(m => m.on).map(m => ({ key: m.key, weight: Math.max(0, Number(m.weight) || 0), goal: m.goal === '' || m.goal == null ? null : Number(m.goal),
      ...(m.dir ? { dir: m.dir } : {}), ...(m.show === 'count' ? { show: 'count' } : {}) })),
    adjust: { enabled: !!d.adjust?.enabled, calls: Math.max(0, Number(d.adjust?.calls) || 0) },
    include_manual: d.include_manual !== false,
    ratings: { enabled: d.ratings.enabled, mode: d.ratings.mode,
      bands: d.ratings.bands.filter(b => b.label.trim())
        .map(b => ({ label: b.label.trim(), min: Number(b.min) || 0, upto: b.upto === '' || b.upto == null ? null : Math.max(1, Number(b.upto) || 1) }))
        .sort(d.ratings.mode === 'rank' ? ((a, b) => (a.upto ?? 1e9) - (b.upto ?? 1e9)) : ((a, b) => b.min - a.min)) },
  }
}

export default function ScorecardSetup() {
  const { ws, wsName, isOpsis } = useScorecardWorkspace()
  const [params, setParams] = useSearchParams()
  const [scopes, setScopes] = useState(null)
  const [catalog, setCatalog] = useState([])
  const [pick, setPick] = useState(params.get('p') || null)
  const [draft, setDraft] = useState(null)
  const [saved, setSaved] = useState(null)
  const [preview, setPreview] = useState(null)
  const [history, setHistory] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  async function load(keep) {
    const [s, c, o] = await Promise.all([supabase.rpc('scorecard_scopes', { p_ws: ws }), supabase.rpc('scorecard_metrics', { p_ws: ws }), supabase.rpc('scorecard_overall_get', { p_ws: ws })])
    if (s.error) { setMsg({ kind: 'err', text: s.error.message }); setScopes([]); return }
    const cat = (c.data || []).filter(m => isOpsis || m.source !== 'team')
    // 12/11: Opsis CX's Agent Metrics (the ranked scorecard from 12/5) comes first; its rules have their own editor.
    const list = [...(isOpsis ? [{ project_id: RANKED, name: 'Agent Metrics · all agents', ranked: true, config: { saved: true, name: 'Agent Metrics · all agents' } }] : []),
      ...(o.data && (s.data || []).length > 1 ? [{ project_id: OVERALL, name: 'Overall · all combined', overall: true, config: o.data }] : []), ...(s.data || [])]
    setCatalog(cat); setScopes(list)
    const want = keep ?? pick
    const sc = list.find(x => keyOf(x.project_id) === want) || list.find(x => !x.overall) || list[0]
    if (sc) choose(sc, cat)
  }
  useEffect(() => { setScopes(null); setDraft(null); load() }, [ws]) // eslint-disable-line react-hooks/exhaustive-deps

  function choose(sc, cat = catalog) {
    const k = keyOf(sc.project_id)
    setPick(k); setParams(k === 'default' ? {} : { p: k }, { replace: true })
    const d = toDraft(sc.config, cat)
    setDraft(d); setSaved(JSON.stringify(fromDraft(d))); setPreview(null); setHistory(null); setMsg(null)
  }
  const scope = (scopes || []).find(x => keyOf(x.project_id) === pick)
  const isOverall = !!scope?.overall
  const isRanked = !!scope?.ranked
  const projectId = isOverall || isRanked ? null : (scope?.project_id ?? null)
  const dirty = draft && saved !== JSON.stringify(fromDraft(draft))
  const counted = useMemo(() => (draft?.metrics || []).filter(m => m.on && Number(m.weight) > 0 && m.goal !== '' && m.goal != null), [draft])
  const totalW = counted.reduce((a, m) => a + Number(m.weight), 0)
  const catBy = Object.fromEntries(catalog.map(c => [c.key, c]))
  const can = { basics: opsPerm('scorecard.setup_basics'), counts: opsPerm('scorecard.setup_counts'), ratings: opsPerm('scorecard.setup_ratings'),
    fairness: opsPerm('scorecard.setup_fairness'), projects: opsPerm('scorecard.setup_projects'), history: opsPerm('scorecard.setup_history') }
  const needsOwn = !!scope && !isOverall && scope.project_id != null && !scope.config?.saved

  const setM = (key, patch) => setDraft(d => ({ ...d, metrics: d.metrics.map(m => (m.key === key ? { ...m, ...patch } : m)) }))
  const setB = (i, patch) => setDraft(d => ({ ...d, ratings: { ...d.ratings, bands: d.ratings.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) } }))

  async function runPreview() {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('scorecard_team', { p_ws: ws, p_project: projectId, p_days: null, p_cfg: fromDraft(draft) })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setPreview(data)
  }
  async function save() {
    if (!isOverall && !counted.length) return setMsg({ kind: 'err', text: 'Turn on at least one number with a weight above 0 and a goal, so there is something to score.' })
    setBusy(true); setMsg(null)
    const parts = changedParts(JSON.parse(saved || '{}'), fromDraft(draft))
    const { error } = isOverall
      ? await supabase.rpc('scorecard_overall_save', { p_ws: ws, p_cfg: fromDraft(draft), p_parts: parts })
      : await supabase.rpc('scorecard_save', { p_ws: ws, p_project: projectId, p_cfg: fromDraft(draft), p_parts: parts })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: 'Saved. Everyone sees the new scorecard the next time they open it.' })
    await load(pick)
  }
  async function loadHistory() {
    const { data, error } = await supabase.rpc('scorecard_history', { p_ws: ws, p_project: projectId })
    setHistory(error ? [] : (data || []))
  }

  if (scopes === null) return <div className="page"><p className="page-sub">Loading scorecards…</p></div>
  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <h1 className="page-title">Scorecards</h1>
      <p className="page-sub">Set up how people are scored in <b>{wsName}</b>. {isOpsis ? 'Each contact center project has its own scorecard, because calls work differently on each one.' : 'This workspace has one scorecard.'} Change the workspace from your picture (top right) → Workspace.</p>

      {scopes.length > 1 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '6px 0 16px' }} role="tablist" aria-label="Scorecards">
          {scopes.map(sc => {
            const k = keyOf(sc.project_id), on = k === pick
            return (
              <button key={k} role="tab" aria-selected={on} className={'btn ' + (on ? 'btn-primary' : 'btn-ghost')} onClick={() => { if (!dirty || window.confirm('You have changes that are not saved. Leave them?')) choose(sc) }}>
                {sc.config?.name || sc.name}{!sc.config?.saved && <span style={{ fontSize: 11, fontWeight: 700, marginLeft: 6, opacity: .8 }}>· not set up</span>}
              </button>
            )
          })}
        </div>
      )}

      {msg && <div className="card" style={{ padding: '10px 14px', marginBottom: 14, color: msg.kind === 'err' ? '#8A2A1B' : '#14623F', fontWeight: 600 }}>{msg.text}</div>}

      {isRanked && <AgentMetricsSetup />}
      {draft && scope && !isRanked && <>
        {isOverall && (
          <p className="page-sub" style={{ fontSize: 12.5, marginTop: 0 }}>
            The first thing people see on Agents: everyone's numbers across every client and project combined. Each person's overall score comes from their project scores, weighted by how many graded calls they had on each, so there are no weights here. Pick the columns and goals, the minimum calls and the rating levels.
          </p>
        )}
        {isOpsis && !isOverall && (
          <p className="page-sub" style={{ fontSize: 12.5, marginTop: 0 }}>
            {scope.project_id
              ? (scope.brands?.length ? <>Calls from: {scope.brands.join(', ')}.</> : <>No brands are assigned to this project yet, so it has no calls. Assign them in <Link to="/cc-clients">Contact center clients</Link>.</>)
              : scope.note}
          </p>
        )}

        <section style={box}>
          <h2 style={h2}>Basics</h2>
          <p className="page-sub" style={sub}>{scope.config?.saved ? `Last saved ${new Date(scope.config.updated_at).toLocaleString()}${scope.config.updated_by_name ? ' by ' + scope.config.updated_by_name : ''}.` : 'Not set up yet. These are the starting settings until you save.'}</p>
          {!can.basics && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see the basics but don't have the box to change them.</div>}
          <fieldset disabled={!can.basics} style={FS}><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <label style={{ fontSize: 13, fontWeight: 700, display: 'grid', gap: 6 }}>Scorecard name
              <input style={inp} value={draft.name} placeholder={scope.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} /></label>
            <label style={{ fontSize: 13, fontWeight: 700, display: 'grid', gap: 6 }}>What to call the people
              <input style={inp} value={draft.people_label} placeholder="Agents" onChange={e => setDraft(d => ({ ...d, people_label: e.target.value }))} /></label>
            <label style={{ fontSize: 13, fontWeight: 700, display: 'grid', gap: 6 }}>Time period
              <select style={inp} value={draft.period_days} onChange={e => setDraft(d => ({ ...d, period_days: Number(e.target.value) }))}>
                {[7, 14, 30, 60, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}
              </select></label>
            <label style={{ fontSize: 13, fontWeight: 700, display: 'grid', gap: 6 }}>Graded calls needed to be rated
              <input style={inp} type="number" min={0} value={draft.min_calls} onChange={e => setDraft(d => ({ ...d, min_calls: e.target.value }))} /></label>
          </div></fieldset>
          <fieldset disabled={!can.fairness} style={FS}>
          {isOpsis && (
            <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 700 }}>
                <input type="checkbox" checked={draft.include_manual} onChange={e => setDraft(d => ({ ...d, include_manual: e.target.checked }))} style={{ width: 18, height: 18 }} />
                Count manual audits from the QA team
              </label>
              <p className="page-sub" style={{ margin: '4px 0 0 26px', fontSize: 12.5 }}>
                Calls the QA team audited by hand count toward the QA score, auto-fails and graded calls, alongside the calls the AI grades. Turn this off to score on AI-graded calls only.
              </p>
            </div>
          )}
          {!isOverall && (
            <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 700 }}>
                <input type="checkbox" checked={draft.adjust.enabled} onChange={e => setDraft(d => ({ ...d, adjust: { ...d.adjust, enabled: e.target.checked } }))} style={{ width: 18, height: 18 }} />
                Fair for small samples
              </label>
              <p className="page-sub" style={{ margin: '4px 0 0 26px', fontSize: 12.5 }}>
                People with only a few graded calls are pulled toward the team average, so a couple of lucky (or unlucky) calls can't put them at the top or bottom. It only affects the score; the numbers people see are their real ones.
              </p>
              {draft.adjust.enabled && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0 0 26px', fontSize: 13 }}>
                  Fully their own after
                  <input style={{ ...inp, width: 80 }} type="number" min={1} value={draft.adjust.calls} onChange={e => setDraft(d => ({ ...d, adjust: { ...d.adjust, calls: e.target.value } }))} aria-label="Graded calls before the score is fully their own" />
                  graded calls (roughly)
                </label>
              )}
            </div>
          )}
          </fieldset>
        </section>

        <section style={box}><fieldset disabled={!can.counts} style={FS}>{!can.counts && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>What counts</h2>
          <p className="page-sub" style={sub}>{isOverall ? 'Turn on the columns the overall list shows, and the goal for each (numbers that miss it show in orange).' : <>Turn on the numbers this scorecard shows. Give the ones that count toward the score a weight and a goal; a weight of 0 shows the number without scoring it. Weights are turned into percentages, so 40 / 30 / 30 and 4 / 3 / 3 mean the same thing.</>}</p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
              <thead><tr style={{ textAlign: 'left', fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>
                <th style={{ padding: '0 8px 8px' }}>Show</th><th style={{ padding: '0 8px 8px' }}>Number</th>{!isOverall && <><th style={{ padding: '0 8px 8px' }}>Weight</th><th style={{ padding: '0 8px 8px' }}>Share</th></>}<th style={{ padding: '0 8px 8px' }}>Better when</th><th style={{ padding: '0 8px 8px' }}>Show as</th><th style={{ padding: '0 8px 8px' }}>Goal</th>
              </tr></thead>
              <tbody>
                {draft.metrics.map((m, i) => {
                  const c = catBy[m.key] || { key: m.key, label: m.key.replace(/^(step|section):/, '').replace(/_/g, ' '), description: 'No longer on recent calls.', unit: '%', group: 'No longer used' }
                  const eff = metaOf(c, m) || c
                  const grp = c.group || 'Standard numbers'
                  const prevC = i > 0 ? (catBy[draft.metrics[i - 1].key] || { group: 'No longer used' }) : null
                  const prevGrp = prevC ? (prevC.group || 'Standard numbers') : null
                  const head = grp !== prevGrp ? <tr key={'h-' + grp}><td colSpan={isOverall ? 5 : 7} style={{ padding: '16px 8px 6px', fontSize: 12, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink)' }}>{grp}{grp !== 'Standard numbers' && grp !== 'No longer used' && <span className="page-sub" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, marginLeft: 8 }}>From the QA form the AI grades calls with (QA settings).</span>}</td></tr> : null
                  const share = m.on && Number(m.weight) > 0 && m.goal !== '' && totalW ? Math.round((100 * Number(m.weight)) / totalW) : null
                  return [head, (
                    <tr key={m.key} style={{ borderTop: '1px solid var(--line)', opacity: m.on ? 1 : .6 }}>
                      <td style={{ padding: '10px 8px' }}><input type="checkbox" checked={m.on} onChange={e => setM(m.key, { on: e.target.checked })} aria-label={'Show ' + c.label} style={{ width: 18, height: 18 }} /></td>
                      <td style={{ padding: '10px 8px', minWidth: 240 }}>
                        <b style={{ fontWeight: 700 }}>{c.label}</b>{c.source === 'team' && <span style={{ fontSize: 11, fontWeight: 700, marginLeft: 6, color: 'var(--ink-soft)' }}>· all projects</span>}
                        <div className="page-sub" style={{ fontSize: 12, margin: '2px 0 0' }}>{c.description}{c.higher_better === false ? '' : ''}</div>
                      </td>
                      {!isOverall && <td style={{ padding: '10px 8px' }}><input style={{ ...inp, width: 80 }} type="number" min={0} disabled={!m.on} value={m.weight} onChange={e => setM(m.key, { weight: e.target.value })} aria-label={c.label + ' weight'} /></td>}
                      {!isOverall && <td style={{ padding: '10px 8px', fontWeight: 700, minWidth: 54 }}>{share != null ? share + '%' : '—'}</td>}
                      <td style={{ padding: '10px 8px' }}>
                        <select style={{ ...inp, width: 'auto' }} disabled={!m.on} value={m.dir || (c.higher_better === false ? 'lower' : 'higher')} aria-label={c.label + ': better when'}
                          onChange={e => setM(m.key, { dir: e.target.value === (c.higher_better === false ? 'lower' : 'higher') ? '' : e.target.value })}>
                          <option value="higher">Higher</option><option value="lower">Lower</option>
                        </select>
                      </td>
                      <td style={{ padding: '10px 8px' }}>
                        {c.countable
                          ? <select style={{ ...inp, width: 'auto' }} disabled={!m.on} value={m.show || 'pct'} aria-label={c.label + ': show as'} onChange={e => setM(m.key, { show: e.target.value, goal: '' })}>
                              <option value="pct">Percent</option><option value="count">Count</option>
                            </select>
                          : <span className="page-sub" style={{ fontSize: 12, margin: 0 }}>{unitWord(c)}</span>}
                      </td>
                      <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                        <span className="page-sub" style={{ fontSize: 12, margin: '0 6px 0 0' }}>{eff.higher_better === false ? 'at most' : 'at least'}</span>
                        <input style={{ ...inp, width: 86 }} type="number" min={0} step="any" disabled={!m.on} value={m.goal ?? ''} placeholder="none" onChange={e => setM(m.key, { goal: e.target.value })} aria-label={c.label + ' goal'} />
                        <span className="page-sub" style={{ fontSize: 12, margin: '0 0 0 6px' }}>{unitWord(eff)}</span>
                      </td>
                    </tr>
                  )]
                })}
              </tbody>
            </table>
          </div>
          {!isOverall && <p className="page-sub" style={{ fontSize: 12.5, margin: '10px 0 0' }}>
            The score is out of 100: how close each person is to each goal, weighted. Hitting every goal is 100. {counted.length ? `${counted.length} number${counted.length === 1 ? '' : 's'} count toward the score.` : 'Nothing counts toward the score yet.'}
          </p>}
        </fieldset></section>

        <section style={box}><fieldset disabled={!can.ratings} style={FS}>{!can.ratings && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>Ratings</h2>
          <p className="page-sub" style={sub}>Name the levels people land in, by their score or by their rank. Turn this off to show only the score and rank.</p>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600, marginBottom: 10 }}>
            <input type="checkbox" checked={draft.ratings.enabled} onChange={e => setDraft(d => ({ ...d, ratings: { ...d.ratings, enabled: e.target.checked } }))} style={{ width: 18, height: 18 }} /> Use ratings
          </label>
          {draft.ratings.enabled && <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }} role="radiogroup" aria-label="Rate by">
              {[['score', 'By score'], ['rank', 'By rank position']].map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={draft.ratings.mode === k} className={'btn ' + (draft.ratings.mode === k ? 'btn-primary' : 'btn-ghost')}
                  onClick={() => setDraft(d => ({ ...d, ratings: { ...d.ratings, mode: k } }))}>{l}</button>
              ))}
            </div>
            <p className="page-sub" style={{ margin: '0 0 10px', fontSize: 12.5 }}>
              {draft.ratings.mode === 'rank' ? 'Like the old Scorecard: #1 is Top performer, the next few are High performer, and so on. Leave the last level blank for everyone else.' : 'Each level has a lowest score. Someone lands in the highest level their score reaches.'}
            </p>
            {draft.ratings.bands.map((b, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                <input style={{ ...inp, width: 220 }} value={b.label} placeholder="Level name" onChange={e => setB(i, { label: e.target.value })} aria-label="Level name" />
                {draft.ratings.mode === 'rank'
                  ? <><span className="page-sub" style={{ margin: 0, fontSize: 13 }}>for ranks up to #</span>
                      <input style={{ ...inp, width: 80 }} type="number" min={1} value={b.upto ?? ''} placeholder="everyone else" onChange={e => setB(i, { upto: e.target.value })} aria-label="Highest rank number in this level (blank = everyone else)" /></>
                  : <><span className="page-sub" style={{ margin: 0, fontSize: 13 }}>when the score is at least</span>
                      <input style={{ ...inp, width: 80 }} type="number" min={0} max={100} value={b.min} onChange={e => setB(i, { min: e.target.value })} aria-label="Lowest score for this level" /></>}
                <button className="btn btn-ghost" onClick={() => setDraft(d => ({ ...d, ratings: { ...d.ratings, bands: d.ratings.bands.filter((_, j) => j !== i) } }))}>Remove</button>
              </div>
            ))}
            <button className="btn btn-ghost" onClick={() => setDraft(d => ({ ...d, ratings: { ...d.ratings, bands: [...d.ratings.bands, { label: '', min: 0, upto: '' }] } }))}>+ Add a level</button>
          </>}
        </fieldset></section>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          {needsOwn && !can.projects
            ? <span className="page-sub" style={{ margin: 0, fontSize: 12.5, alignSelf: 'center' }}>This project uses the shared scorecard. You don't have the box to give a project its own.</span>
            : <button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Working…' : 'Save scorecard'}</button>}
          {!isOverall && <button className="btn btn-ghost" disabled={busy} onClick={runPreview}>Preview with these settings</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => choose(scope)}>Discard changes</button>}
          {!isOverall && can.history && <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={loadHistory}>Change history</button>}
        </div>

        {preview && (
          <section style={box}>
            <h2 style={h2}>Preview</h2>
            <p className="page-sub" style={sub}>Real numbers from the last {preview.data?.days} days with the settings above. Nothing is saved yet. {preview.data?.rated_count || 0} rated.</p>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                <thead><tr style={{ textAlign: 'left', fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>
                  <th style={{ padding: '0 8px 8px' }}>#</th><th style={{ padding: '0 8px 8px' }}>{draft.people_label || 'Agents'}</th><th style={{ padding: '0 8px 8px' }}>Score</th><th style={{ padding: '0 8px 8px' }}>Rating</th>
                  {fromDraft(draft).metrics.map(m => <th key={m.key} style={{ padding: '0 8px 8px' }}>{catBy[m.key]?.label}</th>)}
                </tr></thead>
                <tbody>
                  {(preview.data?.people || []).slice(0, 25).map(p => (
                    <tr key={p.name} style={{ borderTop: '1px solid var(--line)', opacity: p.rated ? 1 : .55 }}>
                      <td style={{ padding: '8px' }}>{p.rank ?? '—'}</td>
                      <td style={{ padding: '8px', fontWeight: 600 }}>{p.name}</td>
                      <td style={{ padding: '8px', fontWeight: 800 }}>{p.score ?? (p.rated ? '—' : 'Not rated')}</td>
                      <td style={{ padding: '8px' }}><RatingChip cfg={fromDraft(draft)} label={p.rating} /></td>
                      {fromDraft(draft).metrics.map(m => <td key={m.key} style={{ padding: '8px' }}>{fmtMetric(metaOf(catBy[m.key], m), p.values?.[valKey(m)])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {history && (
          <section style={box}>
            <h2 style={h2}>Change history</h2>
            {history.length === 0 ? <p className="page-sub" style={{ margin: 0 }}>No saved changes yet.</p> : history.map((h, i) => (
              <div key={i} style={{ borderTop: i ? '1px solid var(--line)' : 0, padding: '8px 0', fontSize: 13.5 }}>
                <b>{new Date(h.at).toLocaleString()}</b> · {h.by || 'Someone'} · {(h.snapshot?.metrics || []).filter(m => Number(m.weight) > 0).map(m => `${catBy[m.key]?.label || m.key} ${m.weight}`).join(', ')}
              </div>
            ))}
          </section>
        )}
      </>}
    </div>
  )
}
