import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// Shared Configuration page for simple page settings (12/7): checkbox groups + number pickers, a single-row
// <name>_settings table, <name>_settings_history and <name>_settings_save(p_cfg). Used by Price talk and Revenue.
// spec = { title, crumb, note, table, save, editBox, historyBox, defaults, groups: [{ key, title, sub, items: [[k, label, desc]] }],
//          picks: [{ key, label, opts, fmt, str? }] }  (top: true = the items are top-level on/off settings)  (str: the options are words, not numbers)
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const sel = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, fontWeight: 400, background: 'var(--surface)', color: 'var(--ink)', width: '100%', boxSizing: 'border-box' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const clone = (x) => JSON.parse(JSON.stringify(x))
const getP = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o)
const setP = (o, p, v) => { const n = clone(o); const ks = p.split('.'); let t = n; ks.slice(0, -1).forEach(k => { t[k] = t[k] ?? {}; t = t[k] }); t[ks[ks.length - 1]] = v; return n }

export default function PageSetup({ spec }) {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const canEdit = can(spec.editBox), canHist = can(spec.historyBox)
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  // 12/8: "which client or project is each report for" pickers (groups with scope: true)
  const [places, setPlaces] = useState(null)
  useEffect(() => {
    if (!spec.groups.some(g => g.scope)) return
    Promise.all([
      supabase.from('clients').select('id, name, archived_at').order('name'),
      supabase.from('projects').select('id, name, client_id').order('name'),
    ]).then(([c, p]) => setPlaces({ clients: (c.data || []).filter(x => !x.archived_at), projects: p.data || [] }))
  }, [spec])
  const norm = useCallback((c) => {
    const out = { ...spec.defaults, ...(c || {}) }
    for (const k of Object.keys(spec.defaults)) if (spec.defaults[k] && typeof spec.defaults[k] === 'object' && !Array.isArray(spec.defaults[k])) out[k] = { ...spec.defaults[k], ...((c || {})[k] || {}) }
    return out
  }, [spec])

  const load = useCallback(async () => {
    const { data, error } = await supabase.from(spec.table).select('cfg').eq('id', true).maybeSingle()
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data?.cfg); setSaved(c); setCfg(clone(c))
  }, [spec, norm])
  useEffect(() => { load() }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved)
  const setIn = (g, k, v) => setCfg(c => ({ ...c, [g]: { ...c[g], [k]: v } }))
  const loadHist = async () => {
    const { data } = await supabase.from(spec.table + '_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc(spec.save, { p_cfg: cfg })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    const c = norm(data); setSaved(c); setCfg(clone(c))
    setMsg({ kind: 'ok', text: `Saved. People see the change the next time they open ${spec.title}.` })
    if (hist) loadHist()
  }
  const changed = (h) => Object.keys({ ...(h.before || {}), ...(h.after || {}) }).filter(k => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k])).join(', ') || 'no change'
  const dis = !canEdit

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>{spec.crumb}</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>{spec.title}</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canHist && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirty && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          {canEdit && <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>{spec.note}</div>
      {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change {spec.title} settings” box.</div>}
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.kind === 'err' ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}

      {hist && (
        <div style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>History</h2>
          {hist.length === 0 && <div className="page-sub">No changes yet.</div>}
          {hist.map(h => <div key={h.id} style={{ fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 6 }}>{new Date(h.changed_at).toLocaleString()} — changed {changed(h)}</div>)}
        </div>
      )}

      {spec.groups.map(g => (
        <div key={g.key} style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{g.title}</h2>
          {g.sub && <div className="page-sub" style={{ fontSize: 12.5 }}>{g.sub}</div>}
          {g.scope ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {g.items.map(([k, t, d]) => {
                const v = (cfg[g.key] || {})[k] || ''
                const cname = (id) => (places?.clients.find(c => c.id === id) || {}).name
                return (
                  <label key={k} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                    <span style={{ fontSize: 13.5 }}><b>{t}</b>{d && <span className="page-sub" style={{ fontSize: 12.5 }}> · {d}</span>}</span>
                    <select style={{ ...sel, minWidth: 260 }} disabled={dis || !places} value={v} onChange={e => setIn(g.key, k, e.target.value)}>
                      <option value="">Any client (everyone who can open the page)</option>
                      {places && <optgroup label="Clients">{places.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
                      {places && <optgroup label="Projects">{places.projects.map(p => <option key={p.id} value={p.id}>{p.name}{p.client_id ? ` (${cname(p.client_id) || 'client'})` : ' (internal)'}</option>)}</optgroup>}
                    </select>
                  </label>
                )
              })}
            </div>
          ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>
            {g.items.map(([k, t, d]) => (
              <label key={k} style={opt}><input type="checkbox" disabled={dis} checked={(g.top ? cfg[k] : cfg[g.key][k]) !== false} onChange={e => g.top ? setCfg(c => ({ ...c, [k]: e.target.checked })) : setIn(g.key, k, e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span><b style={{ fontSize: 13.5 }}>{t}</b>{d && <><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{d}</span></>}</span></label>
            ))}
          </div>
          )}
          {(g.picks || (g.key === spec.picksAfter ? spec.picks : null))?.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              {(g.picks || spec.picks).map(p => p.text ? (
                <label key={p.key} style={{ ...fld, gridColumn: p.wide ? '1 / -1' : undefined }}>{p.label}
                  <input style={sel} disabled={dis} value={getP(cfg, p.key) ?? ''} placeholder={p.placeholder || ''} onChange={e => setCfg(c => setP(c, p.key, e.target.value))} />
                </label>
              ) : (
                <label key={p.key} style={fld}>{p.label}
                  <select style={sel} disabled={dis} value={getP(cfg, p.key)} onChange={e => setCfg(c => setP(c, p.key, p.str ? e.target.value : Number(e.target.value)))}>
                    {(p.str ? p.opts : [...new Set([...p.opts, getP(cfg, p.key)])].sort((a, b) => a - b)).map(n => <option key={n} value={n}>{p.fmt(n)}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

const offNote = (name) => `${name} stays exactly as it looks today, and everything here starts at today's settings. Whether a workspace has the tab at all is set in Tools & plans. These settings apply inside Command Center only. GarageCo's portal keeps today's page untouched.`

export const PRICE_TALK_SPEC = {
  title: 'Price talk', crumb: 'Admin settings › Configuration › Call QA (AI)', note: offNote('Price talk'),
  table: 'pricetalk_settings', save: 'pricetalk_settings_save', editBox: 'pricetalk.setup_edit', historyBox: 'pricetalk.setup_history',
  defaults: { tiles: { none: true, asked: true, volunteered: true }, sections: { compare: true, infofirst: true, csrs: true, brands: true, list: true }, min_opps: 3, weeks: 8, page: 50 },
  groups: [
    { key: 'tiles', title: 'Numbers across the top', items: [['none', 'Price never came up'], ['asked', 'Customer asked about price'], ['volunteered', 'CSR brought up price first']] },
    { key: 'sections', title: 'Sections on the page', items: [['compare', 'Booking rate by how price came up', 'The four ways, side by side'], ['infofirst', 'Info before price, week by week', 'Info collected before giving a price'], ['csrs', 'By CSR', 'Each CSR’s numbers'], ['brands', 'By brand', 'Each brand’s numbers'], ['list', 'Calls list', 'Click a call to hear it']] },
  ],
  picksAfter: 'sections',
  picks: [
    { key: 'min_opps', label: 'By CSR shows CSRs with at least', opts: [3, 5, 10], fmt: n => `${n} opportunities` },
    { key: 'weeks', label: 'Info before price shows the last', opts: [4, 8, 12], fmt: n => `${n} weeks` },
    { key: 'page', label: 'Calls list shows', opts: [25, 50, 100], fmt: n => `${n} calls at a time` },
  ],
}

export const REVENUE_SPEC = {
  title: 'Revenue', crumb: 'Admin settings › Configuration › Call QA (AI)', note: offNote('Revenue'),
  table: 'revenue_settings', save: 'revenue_settings_save', editBox: 'revenue.setup_edit', historyBox: 'revenue.setup_history',
  defaults: { tiles: { booked: true, aov: true, ctrl: true, nc: true }, sections: { why: true, top: true, brands: true, jobs: true, segment: true, sales: true, excused: true }, top_n: 15 },
  groups: [
    { key: 'tiles', title: 'Numbers across the top', items: [['booked', 'Booked'], ['aov', 'Avg order value (AOV)'], ['ctrl', 'Controllable misses'], ['nc', 'Not controllable']] },
    { key: 'sections', title: 'Sections on the page', items: [['why', 'Why opportunities didn’t book', 'Controllable vs not, by reason'], ['top', 'Biggest controllable misses', 'The most costly calls to coach'], ['brands', 'By brand', 'Booked and missed dollars per brand'], ['jobs', 'By job type', 'Per kind of job'], ['segment', 'Residential vs commercial', 'Side by side'], ['sales', 'Sales vs service', 'Installs vs repairs'], ['excused', 'Calls that weren’t revenue opportunities', 'What was left out and why']] },
  ],
  picksAfter: 'sections',
  picks: [{ key: 'top_n', label: 'Biggest controllable misses shows', opts: [10, 15, 25], fmt: n => `${n} calls` }],
}

const pct = n => `${n}%`
export const QUALITY_SPEC = {
  title: 'Quality audits', crumb: 'Admin settings › Configuration › Quality Assurance',
  note: 'Quality audits stays exactly as it looks today, and everything here starts at today’s settings. Who can do each thing is set by their Quality audits boxes.',
  table: 'quality_settings', save: 'quality_settings_save', editBox: 'quality.setup_edit', historyBox: 'quality.setup_history',
  defaults: { tabs: { new: true, queue: true, results: true, external: true, recaps: true, by_question: true }, tiers: { great: 90, meets: 80, needs: 70 }, labels: { great: 'Great · Token Eligible', meets: 'Meets Expectations', needs: 'Needs Improvement', low: 'Coaching Offered' }, types: { conversation: true, voicemail: true, no_answer: true, disposition: true, chat: true }, queue_rows: 500, results_rows: 500 },
  groups: [
    { key: 'tabs', title: 'Parts of the page', items: [['new', 'New audit', 'Score a call'], ['queue', 'Queue', 'Calls waiting to be audited'], ['results', 'Results', 'Recent audits and averages'], ['external', 'External QA'], ['recaps', 'Client recaps'], ['by_question', 'QA by Question link', 'Opens the report in Reporting']],
      picks: [{ key: 'queue_rows', label: 'Queue shows up to', opts: [100, 250, 500, 1000], fmt: n => `${n} calls` }, { key: 'results_rows', label: 'Results shows up to', opts: [100, 250, 500, 1000], fmt: n => `${n} audits` }] },
    { key: 'types', title: 'Kinds of audit', sub: 'What an auditor can pick on New audit.', items: [['conversation', 'Conversation'], ['voicemail', 'Voicemail'], ['no_answer', 'No Answer / Missed'], ['disposition', 'Disposition Correction'], ['chat', 'Chat']],
      picks: [
        { key: 'tiers.great', label: 'Top tier at', opts: [85, 90, 95], fmt: pct }, { key: 'labels.great', label: 'Top tier name', text: true },
        { key: 'tiers.meets', label: 'Second tier at', opts: [75, 80, 85], fmt: pct }, { key: 'labels.meets', label: 'Second tier name', text: true },
        { key: 'tiers.needs', label: 'Third tier at', opts: [60, 65, 70, 75], fmt: pct }, { key: 'labels.needs', label: 'Third tier name', text: true },
        { key: 'labels.low', label: 'Below the third tier', text: true },
      ] },
  ],
}

export const CALLREV_SPEC = {
  title: 'Call reviews', crumb: 'Admin settings › Configuration › Quality Assurance', note: 'Call reviews stays exactly as it looks today, and everything here starts at today’s settings. These settings apply inside Command Center only. GarageCo’s portal keeps today’s page untouched.',
  table: 'callrev_settings', save: 'callrev_settings_save', editBox: 'callrev.setup_edit', historyBox: 'callrev.setup_history',
  defaults: { filters: { search: true, outcome: true, step: true, transfer: true, score: true }, page: 25, low_line: 40, show: { requests: true, chips: true } },
  groups: [
    { key: 'filters', title: 'Filters across the top', items: [['search', 'Search'], ['outcome', 'Outcome'], ['step', 'Missed step'], ['transfer', 'Transfers'], ['score', 'Score']] },
    { key: 'show', title: 'On the page', items: [['requests', 'Score and review requests card', 'Requests waiting on your team'], ['chips', 'Filter chips', 'The removable chips under the filters']],
      picks: [{ key: 'page', label: 'Calls per page', opts: [10, 25, 50], fmt: n => `${n} calls` }, { key: 'low_line', label: 'A low score is', opts: [30, 40, 50, 60], fmt: n => `${n}% or under` }] },
  ],
}

export const CALIB_SPEC = {
  title: 'Calibration', crumb: 'Admin settings › Configuration › Quality Assurance', note: 'Calibration stays exactly as it looks today, and everything here starts at today’s settings. Calls per weekday is still picked on the page; here you choose which choices it offers. These settings apply inside Command Center only. GarageCo’s portal keeps today’s page untouched.',
  table: 'calib_settings', save: 'calib_settings_save', editBox: 'calib.setup_edit', historyBox: 'calib.setup_history',
  defaults: { tabs: { today: true, results: true }, per_day: { 5: true, 8: true, 10: true, 12: true, 15: true, 20: true } },
  groups: [
    { key: 'tabs', title: 'Parts of the page', items: [['today', 'Daily audits', 'The blind audits to do'], ['results', 'AI vs. your team', 'How often the team and the AI agree']] },
    { key: 'per_day', title: 'Calls per weekday choices', items: [['5', '5 calls'], ['8', '8 calls'], ['10', '10 calls'], ['12', '12 calls'], ['15', '15 calls'], ['20', '20 calls']] },
  ],
}

const CALLQA_TABS = [['briefing', 'Briefing'], ['dashboard', 'Dashboard'], ['overview', 'Overview'], ['scorecards', 'Scorecards'], ['humanai', 'Human vs AI'], ['opportunities', 'Opportunities'], ['missed', 'Large Missed Opps'], ['conversion', 'Conversion'], ['bookings', 'Bookings & Card'], ['calls', 'Calls'], ['fails', 'Lowest Scores']]
export const CALLQA_SPEC = {
  title: 'Call QA (AI)', crumb: 'Admin settings › Configuration › QA AI Tools',
  note: 'Call QA (AI) stays exactly as it looks today, and everything here starts at today’s settings. Scoring rules, campaigns and sources stay on the Rubric and Settings tabs of Call QA (AI). Client portal logins aren’t affected.',
  table: 'callqa_settings', save: 'callqa_settings_save', editBox: 'callqa.setup_edit', historyBox: 'callqa.setup_history',
  defaults: { tabs: Object.fromEntries(CALLQA_TABS.map(([k]) => [k, true])), default_tab: 'briefing', default_days: 7 },
  groups: [
    { key: 'tabs', title: 'Tabs on the page', items: CALLQA_TABS,
      picks: [{ key: 'default_days', label: 'Opens on', opts: [1, 7, 30, 90], fmt: n => (n === 1 ? 'Today' : `Last ${n} days`) }] },
  ],
}

export const PRACTICE_SPEC = {
  title: 'Practice calls', crumb: 'Admin settings › Configuration › QA AI Tools',
  note: 'Practice calls stays exactly as it looks today, and everything here starts at today’s settings. These settings apply inside Command Center only. GarageCo’s portal keeps today’s page untouched.',
  table: 'practice_settings', save: 'practice_settings_save', editBox: 'practice.setup_edit', historyBox: 'practice.setup_history',
  defaults: { show: { scenarios: true, history: true, voices: true, brand: true } },
  groups: [
    { key: 'show', title: 'On the page', items: [['scenarios', 'Practice scenarios', 'The calls people can take'], ['history', 'Practice history', 'Past calls and their debriefs'], ['voices', 'Caller voices', 'Pick the AI caller’s voices'], ['brand', 'Brand picker', 'Which brand the AI caller asks for']] },
  ],
}

export const AICSR_SPEC = {
  title: 'AI CSR', crumb: 'Admin settings › Configuration › Quality Assurance',
  note: 'AI CSR stays exactly as it looks today. What the AI says (greeting, transfers, prices, voice) is still set on the AI CSR page’s own Settings tab; here you choose which parts of the page show. These settings apply inside Command Center only. GarageCo’s portal keeps today’s page untouched.',
  table: 'aicsr_settings', save: 'aicsr_settings_save', editBox: 'aicsr.setup_edit', historyBox: 'aicsr.setup_history',
  defaults: { tabs: { dash: true, calls: true, settings: true, reports: true } },
  groups: [{ key: 'tabs', title: 'Tabs on the page', items: [['dash', 'Dashboard'], ['calls', 'Test calls'], ['settings', 'Settings', 'What the AI says and does'], ['reports', 'Reports']] }],
}

export const S2L_SPEC = {
  title: 'AI Speed to Lead', crumb: 'Admin settings › Configuration › Quality Assurance',
  note: 'AI Speed to Lead stays exactly as it looks today. The AI’s own rules (calling window, retries, callbacks) are still set on its Settings tab; here you choose what the page shows. Client portal logins aren’t affected.',
  table: 's2lpage_settings', save: 's2lpage_settings_save', editBox: 's2l.setup_edit', historyBox: 's2l.setup_history',
  defaults: { tabs: { live: true, perf: true, test: true, settings: true }, show: { kpis: true, funnel: true }, default_days: 30 },
  groups: [
    { key: 'tabs', title: 'Tabs on the page', items: [['live', 'Live feed'], ['perf', 'Performance'], ['test', 'Test the AI'], ['settings', 'Settings', 'The AI’s calling rules']] },
    { key: 'show', title: 'Across the top', items: [['kpis', 'Number tiles', 'Time to first call, leads, reached, booked, transfers, after hours'], ['funnel', 'Funnel']],
      picks: [{ key: 'default_days', label: 'Opens on', opts: [7, 30, 90], fmt: n => `Last ${n} days` }] },
  ],
}

export const COACHING_SPEC = {
  title: 'Coaching', crumb: 'Admin settings › Configuration › Coaching & Training',
  note: 'Coaching stays exactly as it looks today, and everything here starts at today’s settings. Coaches’ open times still come from the coaching intervals they accept on the Schedule.',
  table: 'coaching_settings', save: 'coaching_settings_save', editBox: 'coaching.setup_edit', historyBox: 'coaching.setup_history',
  defaults: { tabs: { book: true, calendar: true, mine: true, mock: true, teams: true }, slot_min: 30, days_ahead: 21, intro: 'Schedule coaching sessions with your Agent Support Coordinator.' },
  groups: [
    { key: 'tabs', title: 'Tabs on the page', items: [['book', 'Book a session'], ['calendar', 'My coaching calendar', 'For coaches'], ['mine', 'My sessions'], ['mock', 'Mock calls'], ['teams', 'Teams', 'Which coach each agent is with']],
      picks: [
        { key: 'slot_min', label: 'Session length', opts: [15, 30, 45, 60], fmt: n => `${n} minutes` },
        { key: 'days_ahead', label: 'Agents can book up to', opts: [7, 14, 21, 30], fmt: n => `${n} days ahead` },
        { key: 'intro', label: 'Message at the top of the page', text: true, wide: true },
      ] },
  ],
}

export const HUB_SPEC = {
  title: 'Coaching Hub', crumb: 'Admin settings › Configuration › Coaching & Training',
  note: 'Coaching Hub stays exactly as it looks today, and everything here starts at today’s settings. These settings apply inside Command Center only. GarageCo’s portal keeps today’s page untouched.',
  table: 'hub_settings', save: 'hub_settings_save', editBox: 'hub.setup_edit', historyBox: 'hub.setup_history',
  defaults: { show: { usage: true, kudos: true, focus: true, cotw: true, questions: true } },
  groups: [{ key: 'show', title: 'Turned on', items: [['usage', 'Practice use on each CSR’s card', 'Practice calls and redos in the last 7 days'], ['kudos', 'Kudos'], ['focus', 'Weekly focus'], ['cotw', 'Call of the week'], ['questions', 'CSR questions', 'What CSRs ask their coach']] }],
}

export const COACHVIEW_SPEC = {
  title: 'Coach view', crumb: 'Admin settings › Configuration › Coaching & Training',
  note: 'Coach view stays exactly as it looks today, and everything here starts at today’s settings. These settings apply inside Command Center only. GarageCo’s portal keeps today’s page untouched.',
  table: 'coachview_settings', save: 'coachview_settings_save', editBox: 'coachview.setup_edit', historyBox: 'coachview.setup_history',
  defaults: { show: { needs: true, escalate: true, kudos: true }, min_calls: 10, esc_sessions: 5, esc_noshows: 3 },
  groups: [{ key: 'show', title: 'Sections', items: [['needs', 'Who needs coaching'], ['escalate', 'Bring in their GM or RM', 'Coached many times and still under goal'], ['kudos', 'Kudos', 'Worth a thank-you']],
    picks: [
      { key: 'min_calls', label: 'Only list CSRs with at least', opts: [5, 10, 20], fmt: n => `${n} scored calls` },
      { key: 'esc_sessions', label: 'Bring in the GM after', opts: [3, 5, 8], fmt: n => `${n} coaching tries` },
      { key: 'esc_noshows', label: '…or after', opts: [2, 3, 5], fmt: n => `${n} missed sessions` },
    ] }],
}

export const LEARNING_SPEC = {
  title: 'Courses & Certifications', crumb: 'Admin settings › Configuration › Coaching & Training',
  note: 'Certifications, My certifications, the Course builder and My courses stay exactly as they look today, and everything here starts at today’s settings. Pass marks and timers are still set on each course.',
  table: 'learning_settings', save: 'learning_settings_save', editBox: 'learning.setup_edit', historyBox: 'learning.setup_history',
  defaults: { attempts: 2, views: { grid: true, roster: true }, show: { mycert_scores: true, mycert_expiry: true } },
  groups: [
    { key: 'views', title: 'Certification matrix views', items: [['grid', 'Grid'], ['roster', 'Roster']],
      picks: [{ key: 'attempts', label: 'Tries per course quiz or typing test', opts: [1, 2, 3, 5], fmt: n => `${n}` }] },
    { key: 'show', title: 'My certifications shows', items: [['mycert_scores', 'Best score and tries'], ['mycert_expiry', 'Expiry dates']] },
  ],
}

// ---------------- Telephony (Brittney 12/7) ----------------
export const MYPHONE_SPEC = {
  title: 'My phone', crumb: 'Admin settings › Configuration › Telephony',
  note: 'My phone stays exactly as it looks today, and everything here starts on. The phone itself, calls and wrap-up always show.',
  table: 'myphone_settings', save: 'myphone_settings_save', editBox: 'myphone.setup_edit', historyBox: 'myphone.setup_history',
  defaults: { show: { upnext: true, links: true, assist: true, checklist: true } },
  groups: [{ key: 'show', title: 'What the page shows', items: [['upnext', 'Up next', 'Outbound work waiting in the agent’s lists'], ['links', 'Get better between calls', 'Links to My scorecard and Coaching'], ['assist', 'Assist', 'AI suggestions during the call'], ['checklist', 'Checklist', 'QA call-flow steps that tick as the AI hears them']] }],
}

export const DIALER_SPEC = {
  title: 'Dialer', crumb: 'Admin settings › Configuration › Telephony',
  note: 'The Dialer stays exactly as it works today. A campaign’s own countdown (progressive mode, on the Campaigns page) still wins over the one here.',
  table: 'dialer_settings', save: 'dialer_settings_save', editBox: 'dialer.setup_edit', historyBox: 'dialer.setup_history',
  defaults: { pop_secs: 15, show: { ai_notes: true, history: true, pause_after: true } },
  groups: [{ key: 'show', title: 'What agents see', items: [['ai_notes', 'AI assistant notes', 'On inbound calls the AI took first'], ['history', 'Earlier calls from this caller', 'On inbound calls'], ['pause_after', '“Not ready after this call” button']],
    picks: [{ key: 'pop_secs', label: 'Next outbound call dials after', opts: [5, 10, 15, 20, 30], fmt: n => `${n} seconds` }] }],
}

export const CAMPAIGNS_SPEC = {
  title: 'Campaigns', crumb: 'Admin settings › Configuration › Telephony',
  note: 'Campaigns stays exactly as it looks today. A campaign’s Settings always open when you create one.',
  table: 'campaigns_settings', save: 'campaigns_settings_save', editBox: 'campaigns.setup_edit', historyBox: 'campaigns.setup_history',
  defaults: { tabs: { settings: true, agents: true, queue: true, results: true, hubspot: true } },
  groups: [{ key: 'tabs', title: 'Tabs inside a campaign', items: [['settings', 'Settings'], ['agents', 'Agents'], ['queue', 'Queue'], ['results', 'Results'], ['hubspot', 'HubSpot']] }],
}

export const INBOUND_SPEC = {
  title: 'Inbound', crumb: 'Admin settings › Configuration › Telephony',
  note: 'Inbound stays exactly as it looks today. Turning a tab off here hides it for everyone; the boxes in Access & Permissions decide who sees the tabs that are on.',
  table: 'inbound_page_settings', save: 'inbound_page_settings_save', editBox: 'inbound.setup_edit', historyBox: 'inbound.setup_history',
  defaults: { tabs: { calls: true, settings: true, holidays: true, people: true, setup: true } },
  groups: [{ key: 'tabs', title: 'Tabs on the page', items: [['calls', 'Calls'], ['settings', 'Settings', 'Menus, scripts, hours'], ['holidays', 'Holidays & closures'], ['people', 'Who answers'], ['setup', 'Setup', 'New lines']] }],
}

export const PHONEDIR_SPEC = {
  title: 'Team directory', crumb: 'Admin settings › Configuration › Telephony',
  note: 'The Team directory stays exactly as it looks today. Phone numbers are never shown here, only names.',
  table: 'phonedir_settings', save: 'phonedir_settings_save', editBox: 'phonedir.setup_edit', historyBox: 'phonedir.setup_history',
  defaults: { filters: { all: true, agent: true, staff: true }, default_filter: 'agent', show: { recent: true, role: true, missing: true } },
  groups: [
    { key: 'filters', title: 'Filter buttons', items: [['all', 'Everyone'], ['agent', 'Agents'], ['staff', 'Staff']],
      picks: [{ key: 'default_filter', label: 'Opens on', str: true, opts: ['all', 'agent', 'staff'], fmt: v => ({ all: 'Everyone', agent: 'Agents', staff: 'Staff' })[v] }] },
    { key: 'show', title: 'What the page shows', items: [['recent', 'Recent calls'], ['role', 'Each person’s role'], ['missing', '“No phone on file yet” note']] },
  ],
}

export const WEBCHAT_SPEC = {
  title: 'Web Chat', crumb: 'Admin settings › Configuration › Telephony',
  note: 'Web Chat stays exactly as it looks today. What Turri says to visitors is still set on the page’s “What Turri knows” tab.',
  table: 'webchat_page_settings', save: 'webchat_page_settings_save', editBox: 'webchat.setup_edit', historyBox: 'webchat.setup_history',
  defaults: { tabs: { inbox: true, gaps: true, knowledge: true }, show: { availability: true } },
  groups: [
    { key: 'tabs', title: 'Tabs on the page', items: [['inbox', 'Inbox'], ['gaps', 'Unanswered'], ['knowledge', 'What Turri knows']] },
    { key: 'show', title: 'Across the top', items: [['availability', 'On chat bar', 'Go on chat, and the site-wide live chat switch']] },
  ],
}

export const TASKS_SPEC = {
  title: 'Client follow-up tasks', crumb: 'Admin settings › Configuration',
  note: 'Client follow-up tasks stays exactly as it looks today. Who gets each kind of task and how fast it’s due are still set on the page’s Settings. Turned off for Opsis CX in Tools & plans. GarageCo’s portal is untouched.',
  table: 'tasks_settings', save: 'tasks_settings_save', editBox: 'cftasks.setup_edit', historyBox: 'cftasks.setup_history',
  defaults: { views: { open: true, overdue: true, mine: true, done: true }, tiles: { open: true, overdue: true, unassigned: true, done_today: true } },
  groups: [
    { key: 'views', title: 'Lists on the page', items: [['open', 'Open'], ['overdue', 'Overdue'], ['mine', 'Mine'], ['done', 'Done (14 days)']] },
    { key: 'tiles', title: 'Numbers across the top', items: [['open', 'Open'], ['overdue', 'Overdue'], ['unassigned', 'Unassigned'], ['done_today', 'Closed today']] },
  ],
}

// ---------------- Business (Brittney 12/7) ----------------
export const FINANCE_SPEC = {
  title: 'Finance', crumb: 'Admin settings › Configuration › Business',
  note: 'Finance stays exactly as it looks today. Companies, categories, payment methods and who can submit purchases are still set on Finance’s own Settings tab.',
  table: 'finance_page_settings', save: 'finance_page_settings_save', editBox: 'finance.setup_edit', historyBox: 'finance.setup_history',
  defaults: { tabs: { submitted: true, purchases: true, billing: true, invoices: true, pay: true, payruns: true, reminders: true, hours: true, settings: true }, default_tab: 'submitted', pin_lock: true },
  groups: [{ key: 'top', top: true, title: 'Security', sub: 'Changing this needs the “Turn the Finance PIN lock on or off” box.', items: [['pin_lock', 'Finance PIN lock', 'On: each person needs an invite and their own PIN to see anything in Finance. Off: the Finance boxes alone decide, as before.']] },
    { key: 'tabs', title: 'Tabs on the page', items: [['submitted', 'Submitted'], ['purchases', 'Purchases'], ['billing', 'Clients and billing'], ['invoices', 'Invoices'], ['pay', 'People and pay'], ['payruns', 'Pay runs'], ['reminders', 'Reminders'], ['hours', 'Hours'], ['settings', 'Settings']],
    picks: [{ key: 'default_tab', label: 'Opens on', str: true, opts: ['submitted', 'purchases', 'billing', 'invoices', 'pay', 'payruns', 'reminders', 'hours'], fmt: v => ({ submitted: 'Submitted', purchases: 'Purchases', billing: 'Clients and billing', invoices: 'Invoices', pay: 'People and pay', payruns: 'Pay runs', reminders: 'Reminders', hours: 'Hours' })[v] }] }],
}

export const PURCHASE_SPEC = {
  title: 'Submit a purchase', crumb: 'Admin settings › Configuration › Business',
  note: 'The form stays exactly as it is today. What did you buy, vendor, amount, date, how it was paid, why, and the receipt are always asked. Turning off “My submissions” also hides the Edit and resubmit button on returned purchases.',
  table: 'purchase_page_settings', save: 'purchase_page_settings_save', editBox: 'purchase.setup_edit', historyBox: 'purchase.setup_history',
  defaults: { fields: { company: true, client: true, category: true, notes: true }, allow_no_receipt: true, allow_reimburse: true, show_mine: true },
  groups: [
    { key: 'fields', title: 'Optional questions on the form', items: [['company', 'Which company is it for?'], ['client', 'Is it for a particular client?'], ['category', 'Category'], ['notes', 'Anything else?']] },
    { key: 'top', top: true, title: 'Also on the page', items: [['allow_no_receipt', '“I don’t have a receipt” option', 'Off = a receipt is always required'], ['allow_reimburse', '“Please reimburse me” option'], ['show_mine', 'My submissions', 'Their past purchases and status']] },
  ],
}

export const HIRING_SPEC = {
  title: 'Hiring', crumb: 'Admin settings › Configuration › Business',
  note: 'The Hiring pipeline stays exactly as it works today. Hiding a stage only hides its column; candidates still move through it.',
  table: 'hiring_page_settings', save: 'hiring_page_settings_save', editBox: 'hiring.setup_edit', historyBox: 'hiring.setup_history',
  defaults: { columns: { pending_review: true, approved: true, assessment_review: true, assessment_passed: true, rippling_awaiting_signature: true, cert_assigned: true, certifying: true, cert_complete: true, mock_requested: true, hired: true }, show: { hold_filter: true, screened: true, login_location: true } },
  groups: [
    { key: 'columns', title: 'Pipeline columns', items: [['pending_review', 'Pending review'], ['approved', 'Approved'], ['assessment_review', 'Assessment'], ['assessment_passed', 'Onboarding'], ['rippling_awaiting_signature', 'Rippling — Awaiting Signature'], ['cert_assigned', 'Certification Assigned'], ['certifying', 'Certifying'], ['cert_complete', 'Five9 setup'], ['mock_requested', 'Mock call'], ['hired', 'Hired']] },
    { key: 'show', title: 'Also on the page', items: [['hold_filter', 'On hold filter'], ['screened', 'Show screened-out switch'], ['login_location', 'Last login location', 'On a candidate’s details']] },
  ],
}

export const CLIENTRPT_SPEC = {
  title: 'Client reports', crumb: 'Admin settings › Configuration',
  note: 'Client reports stays exactly as it looks today. Turned off for Opsis CX in Tools & plans. GarageCo’s portal is untouched.',
  table: 'clientrpt_settings', save: 'clientrpt_settings_save', editBox: 'clientrpt.setup_edit', historyBox: 'clientrpt.setup_history',
  defaults: { reports: { exec: true, team: true, csr: true, hai: true, weekly: true }, formats: { pdf: true, xlsx: true, csv: true }, show: { export: true, transcripts: true } },
  groups: [
    { key: 'reports', title: 'Scorecard reports', items: [['exec', 'Executive summary'], ['team', 'Brand one-pager'], ['csr', 'CSR scorecard'], ['hai', 'Human vs AI CSRs'], ['weekly', 'Weekly call-flow scorecard']] },
    { key: 'formats', title: 'Download as', items: [['pdf', 'PDF'], ['xlsx', 'Excel'], ['csv', 'CSV']] },
    { key: 'show', title: 'Export calls', items: [['export', 'Export calls card', 'A spreadsheet of every matching call'], ['transcripts', '“Include full transcripts” option']] },
  ],
}

// ---------------- Reporting (Brittney 12/7) ----------------
const RPT_ITEMS = [
  ['person', 'Hours by Person (Payroll)', 'Time & Schedule'], ['client', 'Hours by Client (Invoicing)', 'Time & Schedule'], ['compare', 'Scheduled vs Worked', 'Time & Schedule'],
  ['schedule', 'Schedule Hours', 'Time & Schedule'], ['sched_agent', 'Agent Schedule Summary', 'Time & Schedule'], ['attendance', 'Attendance', 'Time & Schedule'],
  ['payroll_week', 'Weekly Payroll (Five9 + Coaching)', 'Time & Schedule'], ['chat', 'Messages by Person', 'Chat'], ['projects', 'Tasks', 'Project Management'],
  ['tasks_person', 'Tasks by Person', 'Project Management'], ['offclock', 'Off-Clock Task Time', 'Project Management'], ['quality', 'QA Audits', 'Quality'],
  ['qa_by_question', 'QA by Question', 'Quality'], ['ai_qa_by_question', 'AI QA by Question', 'Quality'], ['dispositions', 'Call Dispositions', 'Quality'],
  ['dispo_corrections', 'Disposition Corrections', 'Quality'], ['certifications', 'Certification Scores', 'Certifications'], ['cert_quiz', 'Cert Quiz Questions', 'Certifications'],
  ['scorecard', 'Agent Productivity', 'Scorecard'], ['ai_qa_spend', 'AI QA Spend vs Billing', 'AI QA'], ['ai_qa_billing', 'AI QA Client Billing', 'AI QA'],
  ['support', 'Support Tickets', 'Help Center'], ['kb', 'Article Reads', 'Knowledge Base'], ['tokens', 'Token Activity', 'Tokens'], ['sales', 'Sales Pipeline', 'Sales'],
  ['sales_directory', 'Prospect Directory', 'Sales'], ['rsn', 'RSN Pipeline', 'RSN Pipeline'], ['hiring', 'Hiring Pipeline', 'Hiring'], ['people', 'People & Tags', 'People & Tags'],
  ['clients', 'Clients', 'Clients'], ['positions', 'Positions', 'Positions'], ['rawdata', 'Raw Data Export', 'Raw Data'],
]
export const REPORTING_SPEC = {
  title: 'Reporting hub', crumb: 'Admin settings › Configuration › Reporting',
  note: 'The Reporting hub stays exactly as it looks today, and everything starts on. Turning a report off here hides it for everyone. Who sees a report that is on: anyone who can open the Reporting hub and whose Client & project access covers the client or project the report is for (below). No boxes to change when a report is added.',
  table: 'reporting_settings', save: 'reporting_settings_save', editBox: 'reporting.setup_edit', historyBox: 'reporting.setup_history',
  defaults: { reports: Object.fromEntries(RPT_ITEMS.map(([k]) => [k, true])), show: { custom: true, saved: true, search: true, filters: true }, default_preset: 'week', report_for: {} },
  groups: [
    { key: 'reports', title: 'Reports', sub: 'Grouped the way the page groups them.', items: RPT_ITEMS.map(([k, n, c]) => [k, n, c]) },
    { key: 'report_for', scope: true, title: 'Who each report is for', sub: 'Pick the client or project. People who can open the Reporting hub see the report only if their Client & project access (Access & Permissions) covers it. “Any client” = everyone who can open the page. Internal reports (payroll, hours…) can go on an internal project.', items: RPT_ITEMS.map(([k, n, c]) => [k, n, c]) },
    { key: 'show', title: 'Also on the page', items: [['custom', 'Custom report builder'], ['saved', 'Saved reports', 'And the “Save as report” button'], ['search', 'Report search'], ['filters', 'Person, tag, role and client filters']],
      picks: [{ key: 'default_preset', label: 'Opens on', str: true, opts: ['week', 'last7', 'last30', 'month', 'lastmonth'], fmt: v => ({ week: 'This week', last7: 'Last 7 days', last30: 'Last 30 days', month: 'This month', lastmonth: 'Last month' })[v] }] },
  ],
}

export const HOURLY_SPEC = {
  title: 'Hourly', crumb: 'Admin settings › Configuration › Reporting',
  note: 'Hourly Reports stays exactly as it works today. Posts still go to #GarageCo Reporting. Who sees each report: anyone who can open Hourly Reports and whose Client & project access covers the client or project the report is for (below).',
  table: 'hourly_settings', save: 'hourly_settings_save', editBox: 'hourly.setup_edit', historyBox: 'hourly.setup_history',
  defaults: { reports: { affiliate: true, openinv: true, webleads: true }, modes: { hourly: true, eod: true, alltime: true }, default_report: 'affiliate', default_mode: 'hourly', show: { refresh: true, copy: true, post: true, commentary: true }, report_for: {} },
  groups: [
    { key: 'report_for', scope: true, title: 'Who each report is for', sub: 'People who can open Hourly Reports see a report only if their Client & project access covers its client or project.', items: [['affiliate', 'Affiliate Hourly Report'], ['openinv', 'Open Invoices Report'], ['webleads', 'Web Leads Report']] },
    { key: 'reports', title: 'Reports', items: [['affiliate', 'Affiliate Hourly Report'], ['openinv', 'Open Invoices Report'], ['webleads', 'Web Leads Report']],
      picks: [{ key: 'default_report', label: 'Opens on', str: true, opts: ['affiliate', 'openinv', 'webleads'], fmt: v => ({ affiliate: 'Affiliate Hourly Report', openinv: 'Open Invoices Report', webleads: 'Web Leads Report' })[v] }] },
    { key: 'modes', title: 'Views', items: [['hourly', 'Hourly Reporting'], ['eod', 'EOD Summary'], ['alltime', 'All Time']],
      picks: [{ key: 'default_mode', label: 'Opens on', str: true, opts: ['hourly', 'eod', 'alltime'], fmt: v => ({ hourly: 'Hourly Reporting', eod: 'EOD Summary', alltime: 'All Time' })[v] }] },
    { key: 'show', title: 'Buttons and boxes', items: [['refresh', '↻ Refresh from Five9'], ['copy', '📋 Copy text'], ['post', '📣 Post to Reporting'], ['commentary', 'Commentary and update preview']] },
  ],
}

// ---------------- Sales + Social (Brittney 12/7) ----------------
export const SALES_SPEC = {
  title: 'Sales', crumb: 'Admin settings › Configuration › Business',
  note: 'Sales stays exactly as it looks today. Pipeline stages, stage emails and sprint goals are still set inside Sales. The RSN Pipeline keeps its own rules.',
  table: 'sales_page_settings', save: 'sales_page_settings_save', editBox: 'sales.setup_edit', historyBox: 'sales.setup_history',
  defaults: { tabs: { dashboard: true, scorecard: true, prospects: true, discovery: true, pipeline: true } },
  groups: [{ key: 'tabs', title: 'Tabs on the page', items: [['pipeline', 'Pipeline'], ['dashboard', 'Dashboard', 'All-time numbers'], ['scorecard', 'Sprint Scorecard'], ['prospects', 'Prospects', 'The dialer’s workspace'], ['discovery', 'Discovery Notes']] }],
}

export const SOCIAL_SPEC = {
  title: 'Social', crumb: 'Admin settings › Configuration › Business',
  note: 'Social stays exactly as it works today. Facebook and Instagram accounts are still connected on the page itself.',
  table: 'social_settings', save: 'social_settings_save', editBox: 'social.setup_edit', historyBox: 'social.setup_history',
  defaults: { tabs: { upcoming: true, drafts: true, posted: true, failed: true }, show: { link: true, campaign: true, post_now: true, duplicate: true }, hours_ahead: 1 },
  groups: [
    { key: 'tabs', title: 'Lists on the page', items: [['upcoming', 'Upcoming'], ['drafts', 'Drafts'], ['posted', 'Posted'], ['failed', 'Needs attention']] },
    { key: 'show', title: 'On a post', items: [['link', 'Link field', 'Added on Facebook'], ['campaign', 'Campaign tag'], ['post_now', '“Post now” and “Retry”'], ['duplicate', 'Duplicate button']],
      picks: [{ key: 'hours_ahead', label: 'A new post is scheduled for', opts: [1, 2, 4, 24], fmt: n => (n === 24 ? 'Tomorrow, same hour' : `${n} hour${n === 1 ? '' : 's'} from now`) }] },
  ],
}
