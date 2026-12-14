// ============================================================
//  BUSINESS REVIEWS SETUP (Brittney 12/3, STAGING)
//  Admin settings → Configuration → Business reviews. Per workspace (Opsis CX or a client picked in Workspace).
//  Every setting starts at how the portal's Business reviews page works today, and nothing changes for a workspace
//  until someone saves here — so GarageCo's portal looks exactly the same unless a change is saved for GarageCo.
//  "Back to today's layout" removes the saved settings. Every save is logged.
//  Permission: biz_review.setup (its own checkbox, unchecked for every role; Owners can always).
//  Data: biz_review_cfg_get / biz_review_cfg_save / biz_review_history; the portal reads the same settings.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useWorkspace, OPSIS_CX } from '../lib/workspace'
import { hasPerm, isAccessOwner, usingNewPermissions, opsPerm } from '../lib/permissions'

const TABS = [['wbr', 'WBR', 'Weekly business review'], ['mbr', 'MBR', 'Monthly business review'], ['qbr', 'QBR', 'Quarterly business review'], ['annual', 'Annual', 'Year in review'],
  ['scorecard', 'Scorecard', 'Brand & location table'], ['booking', 'Booking rate', 'Why calls didn’t book'], ['contain', 'Containment rate', 'Transfers and repeat callers']]
const SECTIONS = [['headline', 'Headline metrics', 'Big cards and the key numbers row'], ['changed', 'What changed', 'Plain-English call-outs'], ['brands', 'Brand & location breakdown', 'Table by brand, click for locations'],
  ['trend', 'Performance over time', 'Bar chart by week or month'], ['services', 'Opsis services in use', 'Which services are live'], ['aivscsr', 'AI CSR vs CSRs', 'Side by side, where the AI CSR is live'], ['notes', 'Data notes', 'When each kind of data starts (no heading)']]
const KPIS = [['conv', 'Booking rate', '%'], ['ask_bk', 'Asked for the booking', '%'], ['card_rate', 'Card ask rate', '%'], ['qa', 'QA score', ''], ['abandon_pct', 'Abandon rate', '%'], ['tta', 'Avg time to answer', 'sec']]
const CARDS = [['booked', 'Jobs booked'], ['revenue', 'Revenue from booked calls'], ['hours', 'Hours of work done for you']]
const COLS = [['answered', 'Calls handled'], ['conv', 'Booking rate'], ['card_rate', 'Card ask rate'], ['qa', 'QA score'], ['abandon_pct', 'Abandon rate'], ['revenue', 'Revenue'], ['ai_calls', 'AI CSR calls']]
const TREND = [['revenue', 'Revenue'], ['booked', 'Jobs booked'], ['conv', 'Booking rate'], ['card_rate', 'Card ask rate'], ['qa', 'QA score'], ['answered', 'Calls handled'], ['abandon_pct', 'Abandon rate']]
const SERVICES = [['qa', 'Call QA & coaching', 'Every customer call scored on the 5-step call flow, with CSR coaching.'], ['card', 'Card capture program', 'CSRs ask for a card to hold service appointments (goal from Card ask rate).'],
  ['revenue', 'Revenue matching', 'Switchboard invoices tied back to the call that booked the job.'], ['phone', 'Phone system reporting', 'Answer times and abandons from the LightSpeed phone system.'],
  ['aicsr', 'AI CSR', 'Answers overflow and after-hours calls and sends the team a ready-to-book request.'], ['stl', 'AI Speed to Lead', 'Calls new web leads within a minute, any hour.']]
const RULES = [['move', 'Booking rate move of at least', 'pts', 2], ['min_decided', 'Only brands with at least', 'decided calls', 20], ['rev', 'Revenue change of at least', '%', 3], ['abandon', 'Flag abandon rate at', '%', 8], ['max', 'Show up to', 'items', 6]]

// today's page, as settings
function todays(wsName) {
  return {
    name: 'Business reviews', report_name: '', default_tab: 'wbr', review_minutes: 4, print: true,
    roles: { admin: true, rm: false, gm: false },
    tabs: TABS.map(t => ({ key: t[0], on: true })),
    sections: SECTIONS.map(s => ({ key: s[0], on: true, label: '' })),
    cards: Object.fromEntries(CARDS.map(c => [c[0], true])),
    kpis: KPIS.map(k => ({ key: k[0], on: true, goal: k[0] === 'card_rate' ? 75 : '' })),
    custom_keys: [],
    cols: Object.fromEntries(COLS.map(c => [c[0], true])),
    trend: TREND.map(t => t[0]),
    rules: Object.fromEntries(RULES.map(r => [r[0], r[3]])),
    services: SERVICES.map(v => ({ key: v[0], on: true, name: '', desc: '' })),
    _ws: wsName,
  }
}
// saved settings on top of today's, every list complete and in the saved order
function merge(saved, wsName) {
  const d = todays(wsName)
  if (!saved) return d
  const list = (def, got) => {
    const out = (Array.isArray(got) ? got : []).filter(x => x && def.some(y => y.key === x.key)).map(x => ({ ...def.find(y => y.key === x.key), ...x }))
    def.forEach(y => { if (!out.some(x => x.key === y.key)) out.push(y) })
    return out
  }
  const customSvc = (Array.isArray(saved.services) ? saved.services : []).filter(x => x && x.custom)
  return {
    ...d, ...saved,
    roles: { ...d.roles, ...(saved.roles || {}) }, cards: { ...d.cards, ...(saved.cards || {}) }, cols: { ...d.cols, ...(saved.cols || {}) }, rules: { ...d.rules, ...(saved.rules || {}) },
    tabs: list(d.tabs, saved.tabs), sections: list(d.sections, saved.sections), kpis: list(d.kpis, saved.kpis),
    services: [...list(d.services, (saved.services || []).filter(x => x && !x.custom)), ...customSvc].sort((a, b) => {
      const ia = (saved.services || []).findIndex(x => x && x.key === a.key), ib = (saved.services || []).findIndex(x => x && x.key === b.key)
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
    }),
    trend: Array.isArray(saved.trend) ? saved.trend : d.trend, custom_keys: Array.isArray(saved.custom_keys) ? saved.custom_keys : [],
  }
}

const FS = { border: 0, padding: 0, margin: 0, minWidth: 0 }
const PART_OF = { name: 'basics', report_name: 'basics', default_tab: 'basics', review_minutes: 'basics', print: 'basics', roles: 'roles', tabs: 'tabs', sections: 'sections', kpis: 'numbers', custom_keys: 'numbers', cards: 'cards', cols: 'cards', trend: 'cards', rules: 'rules', services: 'services' }
const input = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--card)', color: 'var(--ink)' }
const lab = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }
const card = { padding: 18, margin: 0 }
const h2 = { margin: '0 0 2px', fontSize: 17, fontWeight: 800 }
const sub = { margin: '0 0 10px', fontSize: 13 }
const rowLine = { display: 'flex', alignItems: 'center', gap: 12, padding: '6px 0', borderTop: '1px solid var(--line)' }
const chk = { display: 'flex', gap: 8, alignItems: 'center', minHeight: 32, fontSize: 14 }

function Switch({ on, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      style={{ width: 46, height: 26, borderRadius: 999, border: 0, padding: 3, cursor: 'pointer', flex: '0 0 auto', background: on ? 'var(--accent)' : 'var(--line)' }}>
      <span style={{ display: 'block', width: 20, height: 20, borderRadius: 999, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transform: on ? 'translateX(20px)' : 'none', transition: 'transform .15s' }} />
    </button>
  )
}
function Mover({ i, n, onMove, name }) {
  return <>
    <button type="button" className="btn btn-ghost" style={{ width: 44, height: 44, padding: 0 }} disabled={i === 0} onClick={() => onMove(i, -1)} aria-label={'Move ' + name + ' up'}>↑</button>
    <button type="button" className="btn btn-ghost" style={{ width: 44, height: 44, padding: 0 }} disabled={i === n - 1} onClick={() => onMove(i, 1)} aria-label={'Move ' + name + ' down'}>↓</button>
  </>
}

export default function BizReviewSetup() {
  const { id, list, set, name } = useWorkspace({ local: true })
  const ws = id || OPSIS_CX
  const wsName = id ? name : 'Opsis CX'
  const canSetup = !usingNewPermissions() || isAccessOwner() || hasPerm('biz_review.setup')
  const [saved, setSaved] = useState(undefined)
  const [draft, setDraft] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [hist, setHist] = useState([])
  const [custom, setCustom] = useState([])
  const [editSvc, setEditSvc] = useState(null)
  const [tick, setTick] = useState(0)
  const [parts, setParts] = useState(() => new Set())
  const can = { basics: opsPerm('biz_review.setup_basics'), roles: opsPerm('biz_review.setup_roles'), tabs: opsPerm('biz_review.setup_tabs'), sections: opsPerm('biz_review.setup_sections'),
    numbers: opsPerm('biz_review.setup_numbers'), cards: opsPerm('biz_review.setup_cards'), rules: opsPerm('biz_review.setup_rules'), services: opsPerm('biz_review.setup_services'),
    reset: opsPerm('biz_review.setup_reset'), history: opsPerm('biz_review.setup_history') }

  useEffect(() => {
    let live = true
    setSaved(undefined); setDraft(null); setMsg(null)
    supabase.rpc('biz_review_cfg_get', { p_ws: ws }).then(({ data, error }) => {
      if (!live) return
      if (error) { setMsg({ kind: 'err', text: error.message }); setSaved(null); return }
      setSaved(data || null); setDraft(merge(data || null, wsName)); setDirty(false); setParts(new Set())
    })
    if (opsPerm('biz_review.setup_history')) supabase.rpc('biz_review_history', { p_ws: ws }).then(({ data }) => { if (live) setHist(data || []) }); else setHist([])
    supabase.rpc('client_dash_get', { p_ws: ws, p_days: 7 }).then(({ data }) => { if (live) setCustom(data?.custom || []) })
    return () => { live = false }
  }, [ws, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!canSetup) return <div className="page"><div className="card" style={{ padding: 18 }}>You don't have permission to set up Business reviews. An administrator can check "Set up Business reviews" for your role in Access &amp; permissions.</div></div>
  if (saved === undefined || !draft) return <div className="page"><p className="page-sub">Loading Business reviews setup…</p></div>

  const upd = (patch) => { setDraft(d => ({ ...d, ...patch })); setDirty(true); setParts(p => new Set([...p, ...Object.keys(patch).map(k => PART_OF[k]).filter(Boolean)])) }
  const updList = (key, k, patch) => upd({ [key]: draft[key].map(x => (x.key === k ? { ...x, ...patch } : x)) })
  const move = (key) => (i, dlt) => { const a = draft[key].slice(), j = i + dlt; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; upd({ [key]: a }) }

  async function save(reset) {
    if (reset && !window.confirm(`Go back to today's layout for ${wsName}? This removes every saved Business reviews setting for this workspace.`)) return
    setBusy(true); setMsg(null)
    const { _ws, ...cfg } = draft // eslint-disable-line no-unused-vars
    cfg.review_minutes = Number(cfg.review_minutes) || 4
    cfg.services = cfg.services.filter(x => !x.custom || (x.name || '').trim())
    const { error } = await supabase.rpc('biz_review_cfg_save', { p_ws: ws, p_cfg: reset ? null : cfg, p_parts: reset ? null : [...parts] })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: reset ? `Back to today's layout for ${wsName}.` : `Saved for ${wsName}. People see it the next time they open Business reviews.` })
    setTick(t => t + 1)
  }
  const svcName = (v) => v.name || SERVICES.find(x => x[0] === v.key)?.[1] || 'New service'
  const svcDesc = (v) => v.desc || SERVICES.find(x => x[0] === v.key)?.[2] || ''

  return (
    <div className="page" style={{ maxWidth: 1300 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, marginBottom: 14 }}>
        <div>
          <h1 className="page-title" style={{ margin: '0 0 2px' }}>Business reviews</h1>
          <p className="page-sub" style={{ margin: 0 }}>Set up the weekly, monthly, quarterly and annual reviews for the workspace you pick.</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 13, color: 'var(--ink-soft)', display: 'flex', alignItems: 'center', gap: 6 }}>Workspace
            <select style={{ ...input, height: 44 }} value={id || ''} onChange={e => { if (dirty && !window.confirm('You have changes that are not saved. Leave them?')) return; set(e.target.value) }}>
              <option value="">Opsis CX</option>
              {(list || []).map(p => <option key={p.client_id} value={p.client_id}>{p.name}</option>)}
            </select>
          </label>
          <a className="btn btn-ghost" href={id ? `/opsis-qa?client=${id}#v=reviews` : "/w/reviews"} target="_blank" rel="noreferrer" style={{ height: 44, display: 'inline-flex', alignItems: 'center' }}>Preview</a>
          <button type="button" className="btn btn-ghost" disabled={!dirty || busy} onClick={() => { setDraft(merge(saved, wsName)); setDirty(false); setParts(new Set()) }}>Discard</button>
          <button type="button" className="btn btn-primary" disabled={!dirty || busy} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      <div className="card" style={{ padding: '12px 16px', marginBottom: 14, background: '#FFF7E6', borderColor: '#F1D9A6', color: '#5C3D00', fontSize: 13.5 }}>
        <b>Nothing changes until you save.</b> Every setting starts at how the page works today{saved ? '' : `, and ${wsName} has no saved settings yet`}.
        {' '}{wsName}'s portal looks exactly the same unless someone saves a change for {wsName} here.
        {saved && can.reset && <> <button type="button" className="btn btn-ghost" style={{ marginLeft: 8, minHeight: 32 }} onClick={() => save(true)} disabled={busy}>Back to today's layout</button></>}
      </div>
      {msg && <div className="card" role="status" style={{ padding: '10px 14px', marginBottom: 14, fontWeight: 600, color: msg.kind === 'err' ? '#8A2A1B' : '#14623F' }}>{msg.text}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: 16, alignItems: 'start' }}>
        <section className="card" style={card}>
          <h2 style={h2}>Basics</h2>
          <p className="page-sub" style={sub}>Names and who can open it.</p>
          <fieldset disabled={!can.basics} style={FS}><div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <label style={lab}>Page name<input style={input} value={draft.name} onChange={e => upd({ name: e.target.value })} placeholder="Business reviews" /></label>
            <label style={lab}>Name on the report<input style={input} value={draft.report_name} onChange={e => upd({ report_name: e.target.value })} placeholder={wsName} /></label>
            <label style={lab}>Opens on<select style={input} value={draft.default_tab} onChange={e => upd({ default_tab: e.target.value })}>{TABS.map(t => <option key={t[0]} value={t[0]}>{t[1]}</option>)}</select></label>
            <label style={lab}>Minutes per manual call review<input style={input} type="number" min="1" value={draft.review_minutes} onChange={e => upd({ review_minutes: e.target.value })} /></label>
          </div></fieldset>
          <div style={{ marginTop: 14, fontSize: 13, fontWeight: 600 }}>Who can see it in the client portal</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', marginTop: 6 }}>
            {[['admin', 'Account admins'], ['rm', 'Regional managers'], ['gm', 'General managers']].map(([k, l]) => (
              <label key={k} style={chk}><input type="checkbox" disabled={!can.roles} checked={!!draft.roles[k]} onChange={e => upd({ roles: { ...draft.roles, [k]: e.target.checked } })} />{l}</label>
            ))}
            <label style={chk}><input type="checkbox" disabled={!can.basics} checked={draft.print !== false} onChange={e => upd({ print: e.target.checked })} />Print / PDF button</label>
          </div>
          <p className="page-sub" style={{ margin: '6px 0 0', fontSize: 12 }}>Opsis staff can always open it. Regional and general managers only see their own brand.</p>
        </section>

        <section className="card" style={card}><fieldset disabled={!can.tabs} style={FS}>{!can.tabs && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>Tabs</h2>
          <p className="page-sub" style={sub}>Turn tabs on or off and change their order.</p>
          {draft.tabs.map((t, i) => {
            const d = TABS.find(x => x[0] === t.key)
            return (
              <div key={t.key} style={rowLine}>
                <Switch on={t.on !== false} onChange={v => updList('tabs', t.key, { on: v })} label={(t.on !== false ? 'Hide ' : 'Show ') + d[1]} />
                <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 14 }}>{d[1]}</b> <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>{d[2]}</span></div>
                <Mover i={i} n={draft.tabs.length} onMove={move('tabs')} name={d[1]} />
              </div>
            )
          })}
        </fieldset></section>
      </div>

      <section className="card" style={{ ...card, marginTop: 16 }}><fieldset disabled={!can.sections} style={FS}>{!can.sections && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
        <h2 style={h2}>Report sections <span className="page-sub" style={{ fontSize: 13, fontWeight: 600 }}>· WBR, MBR, QBR and Annual</span></h2>
        <p className="page-sub" style={sub}>Turn sections on or off, rename them, and move them up or down. Numbers (01, 02…) follow the order.</p>
        {draft.sections.map((s, i) => {
          const d = SECTIONS.find(x => x[0] === s.key)
          return (
            <div key={s.key} style={{ ...rowLine, flexWrap: 'wrap', padding: '8px 0' }}>
              <Switch on={s.on !== false} onChange={v => updList('sections', s.key, { on: v })} label={(s.on !== false ? 'Hide ' : 'Show ') + d[1]} />
              {s.key === 'notes'
                ? <b style={{ flex: '1 1 240px', fontSize: 14 }}>{d[1]}</b>
                : <input aria-label={'Rename ' + d[1]} style={{ ...input, flex: '1 1 240px', minWidth: 0, fontWeight: 600 }} value={s.label} placeholder={d[1]} onChange={e => updList('sections', s.key, { label: e.target.value })} />}
              <span className="page-sub" style={{ flex: '2 1 240px', margin: 0, fontSize: 12.5 }}>{d[2]}</span>
              <Mover i={i} n={draft.sections.length} onMove={move('sections')} name={d[1]} />
            </div>
          )
        })}
      </fieldset></section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: 16, alignItems: 'start', marginTop: 16 }}>
        <section className="card" style={card}><fieldset disabled={!can.numbers} style={FS}>{!can.numbers && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>Key numbers</h2>
          <p className="page-sub" style={sub}>The row under the headline cards. A goal shows as "/ goal" next to the number; the card ask goal is also used in "What changed".</p>
          {draft.kpis.map((k, i) => {
            const d = KPIS.find(x => x[0] === k.key)
            return (
              <div key={k.key} style={rowLine}>
                <Switch on={k.on !== false} onChange={v => updList('kpis', k.key, { on: v })} label={(k.on !== false ? 'Hide ' : 'Show ') + d[1]} />
                <b style={{ flex: 1, fontSize: 14 }}>{d[1]}</b>
                <label style={{ fontSize: 12.5, color: 'var(--ink-soft)', display: 'flex', alignItems: 'center', gap: 6 }}>Goal
                  <input aria-label={d[1] + ' goal'} type="number" step="any" style={{ ...input, width: 80 }} value={k.goal ?? ''} onChange={e => updList('kpis', k.key, { goal: e.target.value })} />{d[2]}</label>
                <Mover i={i} n={draft.kpis.length} onMove={move('kpis')} name={d[1]} />
              </div>
            )
          })}
          <div style={{ marginTop: 12, fontSize: 13, fontWeight: 700 }}>Your own numbers</div>
          {custom.length === 0
            ? <p className="page-sub" style={{ margin: '4px 0 0', fontSize: 12.5 }}>None yet for {wsName}. Add one in Admin settings → Client dashboard → "+ Add a number" (built from what the AI tags on calls), then turn it on here.</p>
            : <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', marginTop: 6 }}>
              {custom.map(c => (
                <label key={c.key} style={chk}><input type="checkbox" checked={draft.custom_keys.includes(c.key)}
                  onChange={e => upd({ custom_keys: e.target.checked ? [...draft.custom_keys, c.key] : draft.custom_keys.filter(k => k !== c.key) })} />{c.label}</label>
              ))}
            </div>}
        </fieldset></section>

        <section className="card" style={card}><fieldset disabled={!can.cards} style={FS}>{!can.cards && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>Headline cards, brand table &amp; trend chart</h2>
          <div style={{ fontSize: 13, fontWeight: 700, margin: '10px 0 4px' }}>Headline cards</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px' }}>
            {CARDS.map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={draft.cards[k] !== false} onChange={e => upd({ cards: { ...draft.cards, [k]: e.target.checked } })} />{l}</label>)}
          </div>
          <div style={{ fontSize: 13, fontWeight: 700, margin: '14px 0 4px' }}>Brand &amp; location table columns</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px' }}>
            {COLS.map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={draft.cols[k] !== false} onChange={e => upd({ cols: { ...draft.cols, [k]: e.target.checked } })} />{l}</label>)}
          </div>
          <div style={{ fontSize: 13, fontWeight: 700, margin: '14px 0 4px' }}>Trend chart can show</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px' }}>
            {TREND.map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={draft.trend.includes(k)} onChange={e => upd({ trend: e.target.checked ? TREND.map(t => t[0]).filter(x => x === k || draft.trend.includes(x)) : draft.trend.filter(x => x !== k) })} />{l}</label>)}
          </div>
        </fieldset></section>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: 16, alignItems: 'start', marginTop: 16 }}>
        <section className="card" style={card}><fieldset disabled={!can.rules} style={FS}>{!can.rules && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>"What changed" rules</h2>
          <p className="page-sub" style={sub}>When something is worth calling out.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            {RULES.map(([k, l, u]) => (
              <label key={k} style={lab}>{l}
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500, color: 'var(--ink-soft)' }}>
                  <input type="number" step="any" style={{ ...input, width: 100 }} value={draft.rules[k]} onChange={e => upd({ rules: { ...draft.rules, [k]: e.target.value } })} />{u}
                </span>
              </label>
            ))}
          </div>
        </fieldset></section>

        <section className="card" style={card}><fieldset disabled={!can.services} style={FS}>{!can.services && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div><h2 style={h2}>Services in use</h2><p className="page-sub" style={{ ...sub, marginBottom: 6 }}>Rename them, edit the description, or add your own.</p></div>
            <button type="button" className="btn btn-ghost" style={{ minHeight: 44 }} onClick={() => { const k = 'x_' + Math.random().toString(36).slice(2, 8); upd({ services: [...draft.services, { key: k, custom: true, on: true, name: '', desc: '', live: true, status: '' }] }); setEditSvc(k) }}>+ Add a service</button>
          </div>
          {draft.services.map((v, i) => (
            <div key={v.key} style={{ borderTop: '1px solid var(--line)', padding: '8px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Switch on={v.on !== false} onChange={on => updList('services', v.key, { on })} label={(v.on !== false ? 'Hide ' : 'Show ') + svcName(v)} />
                <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 14 }}>{svcName(v)}</b>{v.custom && <span style={{ fontSize: 11, fontWeight: 700, color: '#3B3F9E', background: '#E8E9FB', padding: '2px 8px', borderRadius: 999, marginLeft: 6 }}>Custom</span>}<div className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>{svcDesc(v)}</div></div>
                <button type="button" className="btn btn-ghost" style={{ minHeight: 36 }} onClick={() => setEditSvc(editSvc === v.key ? null : v.key)}>{editSvc === v.key ? 'Done' : 'Edit'}</button>
                <Mover i={i} n={draft.services.length} onMove={move('services')} name={svcName(v)} />
              </div>
              {editSvc === v.key && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10, marginTop: 10 }}>
                  <label style={lab}>Name<input style={input} value={v.name} placeholder={SERVICES.find(x => x[0] === v.key)?.[1] || 'Service name'} onChange={e => updList('services', v.key, { name: e.target.value })} /></label>
                  <label style={{ ...lab, gridColumn: '1 / -1' }}>Description<input style={input} value={v.desc} placeholder={SERVICES.find(x => x[0] === v.key)?.[2] || 'What it does'} onChange={e => updList('services', v.key, { desc: e.target.value })} /></label>
                  {v.custom && <>
                    <label style={chk}><input type="checkbox" checked={!!v.live} onChange={e => updList('services', v.key, { live: e.target.checked })} />Live</label>
                    <label style={lab}>Status line<input style={input} value={v.status} placeholder={v.live ? 'Live' : 'Not live yet'} onChange={e => updList('services', v.key, { status: e.target.value })} /></label>
                    <button type="button" className="btn btn-ghost" onClick={() => upd({ services: draft.services.filter(x => x.key !== v.key) })}>Remove</button>
                  </>}
                </div>
              )}
            </div>
          ))}
          <p className="page-sub" style={{ margin: '8px 0 0', fontSize: 12 }}>Built-in services show Live or Not live yet from the data. Your own services use the Live box.</p>
        </fieldset></section>
      </div>

      {can.history && <section className="card" style={{ ...card, marginTop: 16 }}>
        <h2 style={{ ...h2, fontSize: 15 }}>Change history · {wsName}</h2>
        {hist.length === 0 ? <p className="page-sub" style={{ margin: 0, fontSize: 13 }}>No changes yet. Every save is logged here with who made it.</p>
          : hist.map((h, i) => <div key={i} style={{ fontSize: 13, padding: '6px 0', borderTop: i ? '1px solid var(--line)' : 0 }}><b>{h.by_name}</b> · {h.action === 'save' ? 'saved settings' : h.action} · {new Date(h.changed_at).toLocaleString()}</div>)}
      </section>}
    </div>
  )
}
