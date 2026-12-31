import React, { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { hasPerm, usingNewPermissions } from '../lib/permissions'

// ============================================================
// CALL QA — Opsis CX's own Five9 calls (Becky + Sarah, 12/30).
// Built apart from CallQA.jsx and the GarageCo portal on purpose: nothing here is shared with them.
// Speed: the database adds things up and sends one page of calls at a time. What was open (dates, filters, page, call)
// is kept in `mem`, so leaving this page and coming back picks up where you were with nothing to reload.
// ============================================================

const mem = { tab: 'overview', range: 'week', start: '', end: '', type: '', agent: '', show: 'conversations', q: '', sort: 'date', asc: false, page: 0, open: null, cache: new Map() }
const PAGE = 50
const TYPES = [['', 'All calls'], ['web_out', 'Web leads outbound'], ['web_in', 'Web leads inbound'], ['overflow', 'Overflow'], ['lsa_in', 'LSA inbound']]
const TYPE = Object.fromEntries(TYPES)
const SHOW = [['conversations', 'Conversations'], ['review', 'Not reviewed yet'], ['low', 'Under 85%'], ['missed', 'Not booked'], ['booked', 'Booked'], ['all', 'Everything, with voicemails']]
const CLASS = { voicemail: 'Voicemail', no_agent: 'No agent', ivr_only: 'Menu only', wrong_number: 'Wrong number', spam: 'Spam', internal: 'Internal' }

const etToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
function bounds(range, start, end) {
  const t = etToday()
  if (range === 'today') return [t, t]
  if (range === 'yesterday') return [addDays(t, -1), addDays(t, -1)]
  if (range === 'two') return [addDays(t, -14), addDays(t, -1)]
  if (range === 'month') return [addDays(t, -30), addDays(t, -1)]
  if (range === 'custom' && start && end) return start <= end ? [start, end] : [end, start]
  return [addDays(t, -7), addDays(t, -1)]
}
const day = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '')
const clock = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const mmss = (s) => (s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`)
const phone = (p) => String(p || '').replace(/\D/g, '').slice(-10).replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')
const NOT_SCORED = { handoff: 'Brand staff', none: 'No customer' }
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null)
const ANS = { yes: 'Yes', no: 'No', na: 'N/A' }
const tone = (s) => (s == null ? 'none' : s >= 85 ? 'good' : s >= 70 ? 'mid' : 'low')

const CSS = `
.oq{max-width:1320px}
.oq-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:18px}
.oq-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin-bottom:18px}
.oq-tabs button{border:0;background:none;padding:10px 14px;font:inherit;font-size:14px;font-weight:600;color:var(--ink-soft);cursor:pointer;border-bottom:3px solid transparent;margin-bottom:-1px}
.oq-tabs button[aria-selected=true]{color:var(--ink);border-color:#0089A6}
.oq-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:18px}
.oq select,.oq input[type=date],.oq input[type=search]{font:inherit;font-size:13.5px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);min-height:38px}
.oq-pills{display:flex;gap:6px;flex-wrap:wrap}
.oq-pills button{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:7px 13px;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.oq-pills button[aria-pressed=true]{background:#0089A6;border-color:#0089A6;color:#fff}
.oq-pills small{opacity:.75;font-weight:500;margin-left:5px;font-size:12px}
.oq-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));background:var(--surface);border:1px solid var(--line);border-radius:12px;margin-bottom:22px}
.oq-kpi{padding:16px 20px;border:0;border-left:1px solid var(--line-soft);text-align:left;background:none;font:inherit;color:inherit}
.oq-kpi:first-child{border-left:0}
button.oq-kpi{cursor:pointer}button.oq-kpi:hover{background:var(--canvas)}
.oq-kpi b{display:block;font-size:29px;font-weight:700;letter-spacing:-.02em;line-height:1.15;font-variant-numeric:tabular-nums}
.oq-kpi .l{font-size:13px;font-weight:600;color:var(--ink-soft)}
.oq-kpi .s{font-size:12.5px;color:var(--ink-soft)}
.oq-two{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:20px;align-items:start}
.oq-card{background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.oq-card h2{font-size:15.5px;font-weight:700;margin:0;padding:15px 18px 10px}
.oq table{width:100%;border-collapse:collapse;font-size:13.5px}
.oq th{font-size:12px;font-weight:600;color:var(--ink-soft);padding:8px 12px;text-align:center;border-bottom:1px solid var(--line);white-space:nowrap}
.oq th:first-child,.oq td:first-child{text-align:left;padding-left:18px}
.oq th button{all:unset;cursor:pointer}.oq th button:focus-visible{outline:2px solid #0089A6;outline-offset:2px}
.oq td{padding:10px 12px;border-bottom:1px solid var(--line-soft);text-align:center;font-variant-numeric:tabular-nums}
.oq tr.go{cursor:pointer}.oq tr.go:hover td{background:var(--canvas)}.oq tr.on td{background:var(--accent-bg)}
.oq-score{display:inline-block;min-width:48px;padding:3px 8px;border-radius:6px;font-weight:700;font-size:13px}
.oq-score.good{background:var(--passed-bg);color:var(--passed)}.oq-score.mid{background:light-dark(#fdf1d8,#3a2e12);color:light-dark(#8a5a00,#eab84d)}.oq-score.low{background:var(--failed-bg);color:var(--failed)}.oq-score.none{color:var(--ink-soft);font-weight:500}
.oq-q{padding:11px 18px;border-top:1px solid var(--line-soft)}
.oq-q .t{display:flex;justify-content:space-between;gap:14px;font-size:13.5px}
.oq-track{height:6px;border-radius:6px;background:var(--line-soft);margin-top:7px;overflow:hidden}.oq-track i{display:block;height:100%;background:#0089A6;border-radius:6px}
.oq-miss{list-style:none;margin:9px 0 2px;padding:0;display:grid;gap:5px;font-size:13px;color:var(--ink-soft)}.oq-miss li{display:flex;justify-content:space-between;gap:12px;align-items:center}.oq-miss b{color:var(--ink);font-weight:600;white-space:nowrap;margin-left:4px}
.oq-miss .ex{display:flex;gap:4px;flex:none}.oq-miss button{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:6px;min-width:26px;height:26px;font:inherit;font-size:12px;cursor:pointer}.oq-miss button:hover{border-color:#0089A6}
.oq-tip{position:relative;display:inline-flex;margin-left:5px;cursor:help;color:var(--ink-soft);font-size:12px;font-weight:500}
.oq-tip span{display:none;position:absolute;top:calc(100% + 7px);left:50%;transform:translateX(-50%);width:230px;background:#0A181D;color:#fff;font-size:12.5px;font-weight:400;line-height:1.45;padding:9px 11px;border-radius:8px;z-index:30;text-align:left;white-space:normal}
.oq-tip:hover span,.oq-tip:focus span{display:block}
.oq-split{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-items:start}
.oq-split.open{grid-template-columns:minmax(330px,5fr) minmax(0,7fr)}
.oq-split.open .wide{display:none}
.oq-detail{position:sticky;top:12px;max-height:calc(100vh - 90px);overflow:auto}
.oq-seg{display:grid;grid-template-columns:46px 1fr;gap:4px 10px;padding:6px 18px;font-size:13.5px;line-height:1.5;width:100%;text-align:left;background:none;border:0;color:inherit;font-family:inherit}
button.oq-seg{cursor:pointer}button.oq-seg:hover{background:var(--canvas)}
.oq-ans{padding:12px 18px;border-top:1px solid var(--line-soft)}
.oq-ans summary{list-style:none;cursor:pointer;display:grid;grid-template-columns:44px 1fr auto;gap:10px;align-items:start;font-size:13.5px;font-weight:600}
.oq-ans summary::-webkit-details-marker{display:none}
.oq-yn{font-size:12px;font-weight:700;border-radius:6px;padding:2px 0;text-align:center}
.oq-yn.yes{background:var(--passed-bg);color:var(--passed)}.oq-yn.no{background:var(--failed-bg);color:var(--failed)}.oq-yn.na{background:var(--line-soft);color:var(--ink-soft)}
.oq-sheet{display:grid;grid-template-columns:minmax(0,1fr) 84px 92px 78px;gap:12px;align-items:start;padding:14px 18px;border-top:1px solid var(--line-soft)}
.oq textarea,.oq input[type=text],.oq input[type=number]{font:inherit;font-size:13.5px;width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink)}
.oq-skel{height:200px;border-radius:12px;background:var(--line-soft);opacity:.6}
@media (max-width:1000px){.oq-two,.oq-split.open{grid-template-columns:minmax(0,1fr)}.oq-split.open .oq-list{display:none}.oq-detail{position:static;max-height:none}.oq-scroll{overflow-x:auto}}
@media (max-width:640px){.oq-sheet{grid-template-columns:1fr 1fr}.oq-sheet>:first-child{grid-column:1/-1}}
`
const Tip = ({ children }) => <span className="oq-tip" tabIndex={0} aria-label={children}>ⓘ<span role="tooltip">{children}</span></span>
const Score = ({ v }) => <span className={`oq-score ${tone(v)}`}>{v == null ? '–' : `${Math.round(v * 10) / 10}%`}</span>

// One read, remembered for two minutes so going back to a page you just saw is instant.
async function read(fn, args, fresh) {
  const k = fn + JSON.stringify(args), hit = mem.cache.get(k)
  if (hit && !fresh && Date.now() - hit.at < 120000) return hit.data
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  if (mem.cache.size > 60) mem.cache.clear()
  mem.cache.set(k, { at: Date.now(), data })
  return data
}
const peek = (fn, args) => mem.cache.get(fn + JSON.stringify(args))?.data || null
const can = (k) => !usingNewPermissions() || hasPerm(k)

export default function OpsisCallQA() {
  const [s, setS] = useState(() => { const { cache, ...rest } = mem; return rest })
  const set = useCallback((patch) => setS(p => { const n = { ...p, ...patch }; Object.assign(mem, n); return n }), [])
  const [from, to] = bounds(s.range, s.start, s.end)
  const homeArgs = { p_start: from, p_end: to, p_type: s.type || null, p_agent: s.agent || null }
  const key = JSON.stringify(homeArgs)
  const [home, setHome] = useState(() => peek('opsis_qa_home', homeArgs))
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let on = true
    setErr('')
    read('opsis_qa_home', JSON.parse(key), tick > 0).then(d => { if (on) setHome(d) }).catch(e => { if (on) setErr(e.message) })
    return () => { on = false }
  }, [key, tick])

  const TABS = [['overview', 'Overview'], ['calls', 'Calls'], ['sheet', 'Score sheet']]
  const openCalls = (patch) => set({ tab: 'calls', page: 0, open: null, q: '', show: 'conversations', ...patch })
  return (
    <div className="oq">
      <style>{CSS}</style>
      <div className="oq-head">
        <div><h1 className="page-title">Call QA</h1><p className="page-sub" style={{ margin: 0 }}>Opsis CX agents’ calls from Five9.</p></div>
        <a href="/call-qa/classic" className="page-sub" style={{ fontSize: 13 }}>Open the old Call QA page</a>
      </div>
      <div className="oq-tabs" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={s.tab === k} onClick={() => set({ tab: k })}>{l}</button>)}</div>
      {err && <div className="login-err" role="alert" style={{ marginBottom: 14 }}>{err}</div>}
      {s.tab !== 'sheet' && (
        <div className="oq-bar">
          <select aria-label="Dates" value={s.range} onChange={e => set({ range: e.target.value, page: 0, open: null, ...(e.target.value === 'custom' && !s.start ? { start: from, end: to } : {}) })}>
            <option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">Last 7 days</option><option value="two">Last 14 days</option><option value="month">Last 30 days</option><option value="custom">Choose dates</option>
          </select>
          {s.range === 'custom' && <><input type="date" aria-label="From" value={s.start} onChange={e => set({ start: e.target.value, page: 0 })} /><input type="date" aria-label="To" value={s.end} onChange={e => set({ end: e.target.value, page: 0 })} /></>}
          <select aria-label="Agent" value={s.agent} onChange={e => set({ agent: e.target.value, page: 0, open: null })}>
            <option value="">All agents</option>{[...new Set([...(home?.agent_list || []), ...(s.agent ? [s.agent] : [])])].map(a => <option key={a}>{a}</option>)}
          </select>
          <div className="oq-pills">{TYPES.map(([k, l]) => {
            const n = k ? home?.types?.[k]?.conversations : Object.values(home?.types || {}).reduce((t, x) => t + x.conversations, 0)
            return <button key={k} aria-pressed={s.type === k} onClick={() => set({ type: k, page: 0, open: null })}>{l}{home && <small>{n || 0}</small>}</button>
          })}</div>
        </div>
      )}
      {s.tab === 'overview' && (home ? <Overview d={home} args={homeArgs} openCalls={openCalls} setAgent={(a) => set({ agent: a })} /> : !err && <div className="oq-skel" aria-label="Loading" />)}
      {s.tab === 'calls' && <Calls s={s} set={set} from={from} to={to} onChanged={() => setTick(t => t + 1)} />}
      {s.tab === 'sheet' && <Sheet />}
    </div>
  )
}

function Overview({ d, args, openCalls, setAgent }) {
  const t = d.totals
  const key = JSON.stringify(args)
  const [miss, setMiss] = useState(() => peek('opsis_qa_misses', args))   // top misses under each step (Sarah, 12/30)
  useEffect(() => { let on = true; setMiss(peek('opsis_qa_misses', JSON.parse(key))); read('opsis_qa_misses', JSON.parse(key)).then(x => { if (on) setMiss(x) }).catch(() => {}); return () => { on = false } }, [key])
  const isNew = t.new_scored > 0
  const qs = (isNew ? d.new_questions : d.questions).map(q => ({ ...q, rate: pct(q.yes, q.yes + q.no) })).filter(q => q.rate != null).sort((a, b) => a.rate - b.rate)
  return (
    <>
      <div className="oq-kpis">
        <button className="oq-kpi" onClick={() => openCalls({})}><span className="l">Conversations</span><b>{t.conversations.toLocaleString()}</b><span className="s">of {t.calls.toLocaleString()} recorded calls</span></button>
        {isNew ? <div className="oq-kpi"><span className="l">New score<Tip>The average on the new score sheet, one score per call, with every recording of the call read together. Calls with only brand staff or no customer aren’t scored. Agent rankings still use the old score.</Tip></span><b>{t.new_avg}%</b><span className="s">{t.new_scored} calls scored. Old sheet: {t.avg == null ? '–' : `${t.avg}%`}</span></div>
          : <div className="oq-kpi"><span className="l">Old score<Tip>The average AI score on real conversations. This still uses the old score sheet, which scores too high. These dates haven’t been scored on the new sheet.</Tip></span><b>{t.avg == null ? '–' : `${t.avg}%`}</b><span className="s">{t.perfect} of {t.scored} scored 100%</span></div>}
        <button className="oq-kpi" onClick={() => openCalls({ show: 'missed' })}><span className="l">Booked<Tip>Out of conversations where there was something to book and it ended booked or not booked. Transfers aren’t counted.</Tip></span><b>{t.decided ? `${pct(t.booked, t.decided)}%` : '–'}</b><span className="s">{t.booked} of {t.decided}. See the ones not booked</span></button>
        <button className="oq-kpi" onClick={() => openCalls({ show: 'review' })}><span className="l">Not reviewed yet<Tip>Scored conversations no one has marked as reviewed.</Tip></span><b>{t.to_review.toLocaleString()}</b><span className="s">Open the list</span></button>
      </div>
      {t.conversations === 0 ? <p className="page-sub">No conversations match. Try more days or another call type.</p> : (
        <div className="oq-two">
          <div className="oq-card oq-scroll"><h2>By agent</h2>
            <table><thead><tr><th>Agent</th><th>Conversations</th>{isNew && <th>New score</th>}<th>Old score</th><th>Booked</th><th>Not reviewed</th></tr></thead>
              <tbody>{d.agents.map(a => (
                <tr key={a.agent} className="go" tabIndex={0} onClick={() => setAgent(a.agent)} onKeyDown={e => { if (e.key === 'Enter') setAgent(a.agent) }}>
                  <td style={{ fontWeight: 600 }}>{a.agent}</td><td>{a.conversations}</td>{isNew && <td><Score v={a.new_avg} /></td>}<td>{isNew ? (a.avg == null ? '–' : `${a.avg}%`) : <Score v={a.avg} />}</td><td>{a.decided ? `${pct(a.booked, a.decided)}% (${a.booked} of ${a.decided})` : '–'}</td><td>{a.to_review}</td>
                </tr>))}</tbody></table></div>
          <div style={{ display: 'grid', gap: 20 }}>
            <div className="oq-card"><h2>How often each step was done{isNew && <Tip>Under each step are the most common reasons it was missed, from the notes on the scored calls. One call can count under more than one. The numbers open recent examples.</Tip>}</h2>
              {qs.map(q => <div className="oq-q" key={q.key}><div className="t"><span>{q.label.replace(/\s*\([^)]*\)/g, '')}</span><b>{q.rate}%</b></div><div className="oq-track"><i style={{ width: `${q.rate}%` }} /></div>
                {isNew && miss?.[q.key]?.top?.length > 0 && <ul className="oq-miss">{miss[q.key].top.map(m => <li key={m.label}><span>{m.label}<b> {m.n} {m.n === 1 ? 'call' : 'calls'}</b></span><span className="ex">{m.calls.slice(0, 3).map((c, i) => <button key={c} aria-label={`Open example ${i + 1}: ${m.label}`} title="Open an example" onClick={() => openCalls({ open: c })}>{i + 1}</button>)}</span></li>)}</ul>}</div>)}</div>
            {d.reasons.length > 0 && <div className="oq-card"><h2>Why calls didn’t book</h2>{d.reasons.map(r => <div className="oq-q" key={r.reason}><div className="t"><span>{r.reason}</span><b>{r.n}</b></div></div>)}</div>}
          </div>
        </div>)}
    </>
  )
}

function Calls({ s, set, from, to, onChanged }) {
  const [text, setText] = useState(s.q)
  useEffect(() => { if (text === s.q) return; const t = setTimeout(() => set({ q: text, page: 0 }), 350); return () => clearTimeout(t) }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const args = { p_start: from, p_end: to, p_type: s.type || null, p_agent: s.agent || null, p_show: s.show, p_q: s.q || null, p_sort: s.sort, p_asc: s.asc, p_limit: PAGE, p_offset: s.page * PAGE }
  const key = JSON.stringify(args)
  const [d, setD] = useState(() => peek('opsis_qa_calls', args))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let on = true
    setErr(''); setBusy(true)
    read('opsis_qa_calls', JSON.parse(key), tick > 0).then(x => { if (on) { setD(x); setBusy(false) } }).catch(e => { if (on) { setErr(e.message); setBusy(false) } })
    return () => { on = false }
  }, [key, tick])
  const rows = d?.rows || [], total = d?.total || 0
  const at = rows.findIndex(r => r.call_id === s.open)
  const th = (k, l, cls) => <th className={cls} aria-sort={s.sort === k ? (s.asc ? 'ascending' : 'descending') : 'none'}><button tabIndex={0} onClick={() => set({ sort: k, asc: s.sort === k ? !s.asc : k === 'agent', page: 0 })}>{l}{s.sort === k ? (s.asc ? ' ↑' : ' ↓') : ''}</button></th>
  return (
    <>
      <div className="oq-bar">
        <select aria-label="Which calls" value={s.show} onChange={e => set({ show: e.target.value, page: 0, open: null })}>{SHOW.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input type="search" aria-label="Search" placeholder="Call ID, phone, customer, agent or brand" value={text} onChange={e => setText(e.target.value)} style={{ minWidth: 320 }} />
        <span className="page-sub" style={{ margin: 0, fontSize: 13 }}>{d ? `${total.toLocaleString()} ${total === 1 ? 'call' : 'calls'}` : ''}</span>
      </div>
      {err && <div className="login-err" role="alert">{err}</div>}
      <div className={`oq-split${s.open ? ' open' : ''}`}>
        <div className="oq-list" style={{ opacity: busy && d ? 0.6 : 1 }}>
          {!d ? !err && <div className="oq-skel" aria-label="Loading" /> : rows.length === 0 ? <p className="page-sub">No calls match.</p> : (
            <div className="oq-card oq-scroll"><table>
              <thead><tr>{th('date', 'When')}{th('agent', 'Agent')}<th className="wide">Call ID</th><th className="wide">Customer</th><th className="wide">Type</th>{th('secs', 'Length', 'wide')}<th>Result</th>{th('score', 'New score')}<th className="wide">Old score</th></tr></thead>
              <tbody>{rows.map(r => (
                <tr key={r.call_id} className={`go${r.call_id === s.open ? ' on' : ''}`} tabIndex={0} onClick={() => set({ open: r.call_id })} onKeyDown={e => { if (e.key === 'Enter') set({ open: r.call_id }) }}>
                  <td style={{ whiteSpace: 'nowrap' }}>{day(r.date)} {clock(r.time)}</td><td>{r.agent}</td>
                  <td className="wide" style={{ whiteSpace: 'nowrap' }}>{r.five9_ids?.length ? r.five9_ids.map(x => <div key={x}>{x}</div>) : <span title="Five9 didn’t give a Call ID for this one">–</span>}{r.recordings > 1 && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{r.recordings} recordings</div>}</td>
                  <td className="wide">{r.customer || phone(r.phone)}</td><td className="wide">{TYPE[r.type]}<div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{r.brand.replace(/^Web Leads - | - Inbound$| - Overflow$/g, '')}</div></td><td className="wide">{mmss(r.secs)}</td>
                  <td>{r.class === 'conversation' ? r.outcome : CLASS[r.class] || r.class}</td>
                  <td>{r.excluded ? <span className="page-sub">Left out</span> : r.new_kind === 'customer' ? <Score v={r.new_score} /> : <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{NOT_SCORED[r.new_kind] || '–'}</span>}{r.reviewed && <span title="Reviewed" aria-label="Reviewed" style={{ marginLeft: 5, color: 'var(--passed)' }}>✓</span>}</td>
                  <td className="wide" style={{ color: 'var(--ink-soft)' }}>{r.scored && !r.excluded && r.score != null ? `${Math.round(r.score * 10) / 10}%` : '–'}</td>
                </tr>))}</tbody></table></div>)}
          {total > PAGE && <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'center', marginTop: 14 }}>
            <button className="btn btn-ghost" disabled={!s.page} onClick={() => set({ page: s.page - 1, open: null })}>Newer page</button>
            <span style={{ fontSize: 13 }}>{s.page * PAGE + 1} to {Math.min(total, (s.page + 1) * PAGE)} of {total.toLocaleString()}</span>
            <button className="btn btn-ghost" disabled={(s.page + 1) * PAGE >= total} onClick={() => set({ page: s.page + 1, open: null })}>Next page</button></div>}
        </div>
        {s.open && <Call key={s.open} id={s.open} onClose={() => set({ open: null })} prev={at > 0 ? () => set({ open: rows[at - 1].call_id }) : null} next={at >= 0 && at < rows.length - 1 ? () => set({ open: rows[at + 1].call_id }) : null}
          onChanged={() => { mem.cache.clear(); setTick(t => t + 1); onChanged() }} />}
      </div>
    </>
  )
}

async function audioUrl(id, path) {
  if (path) { const { data, error } = await supabase.storage.from('qa-recordings').createSignedUrl(path, 3600); if (error) throw error; return data.signedUrl }
  const { data, error } = await supabase.functions.invoke('callqa-recording', { body: { call_id: id } })
  if (error) throw error
  if (data && !(data instanceof Blob) && data.url) return data.url
  return URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'audio/mpeg' }))
}

function Call({ id, onClose, prev, next, onChanged }) {
  const { user } = useAuth()
  const [c, setC] = useState(() => peek('opsis_qa_call', { p_call: id }))
  const [err, setErr] = useState('')
  const [src, setSrc] = useState(null)
  const [loadingAudio, setLoadingAudio] = useState(false)
  const [edit, setEdit] = useState(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const audio = useRef(null), jump = useRef(null)
  useEffect(() => { let on = true; read('opsis_qa_call', { p_call: id }).then(d => { if (on) setC(d) }).catch(e => { if (on) setErr(e.message) }); return () => { on = false } }, [id])
  const keep = (d) => { mem.cache.set('opsis_qa_call' + JSON.stringify({ p_call: id }), { at: Date.now(), data: d }); setC(d) }

  const [part, setPart] = useState(1)
  async function play(t, n = part) {
    if (audio.current && n === part) { audio.current.currentTime = t || 0; audio.current.play().catch(() => {}); return }
    jump.current = t || 0; setPart(n); setSrc(null); setLoadingAudio(true); setErr('')
    try { setSrc(await audioUrl(c.call_id, c.parts?.length > 1 ? c.parts.find(p => p.n === n)?.path : null)) } catch { setErr('That recording didn’t load. Try again.') }
    setLoadingAudio(false)
  }
  async function run(fn) { setBusy(true); setErr(''); try { await fn() } catch (e) { setErr(e.message) } setBusy(false) }
  const review = () => run(async () => {
    const { error } = await supabase.rpc('qa_set_reviewed', { p_review_id: c.review_id, p_reviewed: !c.reviewed }); if (error) throw error
    onChanged(); keep({ ...c, reviewed: !c.reviewed, reviewed_by: null })
  })
  const change = () => run(async () => {
    const { data, error } = await supabase.rpc('opsis_qa_change_answer', { p_review: c.review_id, p_key: edit.key, p_answer: edit.answer, p_why: edit.why }); if (error) throw error
    setEdit(null); onChanged(); keep(data)
  })
  // 12/31 (Becky): correct the AI on the new score sheet. The change stays even if the AI scores the call again.
  const [fix, setFix] = useState(null)
  const changeNew = (key, answer, why) => run(async () => {
    const { error } = await supabase.rpc('opsis_qa_change_new', { p_call: c.call_id, p_key: key, p_answer: answer, p_why: why || null }); if (error) throw error
    const { data, error: e2 } = await supabase.rpc('opsis_qa_call', { p_call: id }); if (e2) throw e2
    setFix(null); onChanged(); keep(data)
  })
  const addNote = () => run(async () => {
    const { data: me } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle()
    const row = { call_id: id, author_id: user.id, author_name: me?.full_name || 'User', body: note.trim() }
    const { error } = await supabase.from('ai_qa_notes').insert(row); if (error) throw error
    setNote(''); keep({ ...c, notes: [...c.notes, { id: Date.now(), by: row.author_name, body: row.body, at: new Date().toISOString() }] })
  })

  const bar = (
    <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', padding: '12px 18px', borderBottom: '1px solid var(--line-soft)' }}>
      <div style={{ display: 'flex', gap: 8 }}><button className="btn btn-ghost" disabled={!prev} onClick={prev || undefined}>Previous</button><button className="btn btn-ghost" disabled={!next} onClick={next || undefined}>Next</button></div>
      <button className="btn btn-ghost" onClick={onClose}>Close</button>
    </div>)
  if (!c) return <div className="oq-card oq-detail">{bar}{err ? <div className="login-err" style={{ margin: 18 }}>{err}</div> : <div className="oq-skel" style={{ margin: 18 }} />}</div>
  const convo = c.class === 'conversation', nw = c.new, parts = c.parts || [], many = parts.length > 1
  const secs = many ? parts.reduce((t, p) => t + Number(p.secs || 0), 0) : c.secs
  return (
    <div className="oq-card oq-detail">
      {bar}
      <div style={{ padding: '16px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
          <div><div style={{ fontSize: 18, fontWeight: 700 }}>{c.agent}</div>
            <div className="page-sub" style={{ margin: '2px 0 0', fontSize: 13 }}>{c.customer ? `${c.customer}, ` : ''}{phone(c.phone)} · {day(c.date)} · {c.brand} · {mmss(secs)}</div>
            <div className="page-sub" style={{ margin: '2px 0 0', fontSize: 13 }}>Call ID {(c.five9_ids || []).join(', ') || 'not given by Five9'}{many ? ` · ${parts.length} recordings, one score` : ''}</div></div>
          <div style={{ textAlign: 'right' }}>{nw ? (nw.kind === 'customer' ? <Score v={nw.score} /> : <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>Not scored: {NOT_SCORED[nw.kind].toLowerCase()}</span>) : <Score v={convo && !c.excluded ? c.score : null} />}
            {nw && convo && c.score != null && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 3 }}>Old score {c.score}%</div>}{!nw && c.adjusted && c.original_score != null && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 3 }}>AI gave {c.original_score}%</div>}
            <div style={{ fontSize: 13, marginTop: 4, fontWeight: 600 }}>{nw ? nw.outcome : convo ? c.outcome : CLASS[c.class] || c.class}</div></div>
        </div>
        {err && <div className="login-err" role="alert" style={{ marginTop: 12 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 14 }}>
          {src ? <audio ref={audio} controls src={src} style={{ height: 38, flex: 1, minWidth: 220 }} key={src} onLoadedMetadata={e => { e.target.currentTime = jump.current || 0; e.target.play().catch(() => {}) }} />
            : <button className="btn btn-primary" onClick={() => play(0)} disabled={loadingAudio}>{loadingAudio ? 'Loading recording…' : 'Play recording'}</button>}
          {many && <select aria-label="Which recording" value={part} onChange={e => play(0, Number(e.target.value))}>{parts.map(p => <option key={p.n} value={p.n}>Recording {p.n} of {parts.length} ({mmss(p.secs)})</option>)}</select>}
          {c.review_id && convo && can('qa.reviewed') && <button className="btn btn-ghost" onClick={review} disabled={busy}>{c.reviewed ? '✓ Reviewed' : 'Mark reviewed'}</button>}
        </div>
        {(nw?.summary || c.summary) && <p style={{ margin: '14px 0 0', fontSize: 14, lineHeight: 1.55 }}>{nw?.summary || c.summary}</p>}
        {(nw ? nw.kind === 'customer' && nw.coaching : c.coaching && convo) && <p style={{ margin: '10px 0 0', fontSize: 13.5, lineHeight: 1.55 }}><b>What to work on: </b>{nw?.coaching || c.coaching}{nw && fix?.key !== '_coaching' && <button className="btn btn-ghost" style={{ marginLeft: 8, padding: '2px 9px', fontSize: 12.5 }} onClick={() => setFix({ key: '_coaching', answer: nw.coaching || '' })}>Edit</button>}</p>}
        {fix?.key === '_coaching' && <div style={{ display: 'grid', gap: 8, marginTop: 8 }}><textarea rows={3} aria-label="What to work on" value={fix.answer} onChange={e => setFix({ ...fix, answer: e.target.value })} /><div style={{ display: 'flex', gap: 8 }}><button className="btn btn-primary" disabled={busy || fix.answer.trim().length < 5 || fix.answer.trim() === nw.coaching} onClick={() => changeNew('_coaching', fix.answer)}>{busy ? 'Saving…' : 'Save'}</button><button className="btn btn-ghost" onClick={() => setFix(null)}>Cancel</button></div></div>}
        {c.booking && <p style={{ margin: '10px 0 0', fontSize: 13.5, lineHeight: 1.55 }}><b>Booking check: </b>{c.booking.result === 'match' ? 'Entered correctly.' : c.booking.summary}</p>}
      </div>

      {nw?.answers?.length > 0 && <><h2 style={{ borderTop: '1px solid var(--line)' }}>New score sheet</h2>
        {nw.answers.map(a => (
          <details key={a.key} className="oq-ans" open={a.answer === 'no' || undefined}>
            <summary><span className={`oq-yn ${a.answer}`}>{a.answer === 'yes' ? 'Yes' : a.answer === 'no' ? 'No' : 'N/A'}</span><span>{a.label}</span><span style={{ color: 'var(--ink-soft)', fontWeight: 500, whiteSpace: 'nowrap' }}>{a.answer === 'na' ? 'N/A' : `${a.answer === 'yes' ? a.max : 0} of ${a.max}`}</span></summary>
            <div style={{ margin: '8px 0 0 54px', fontSize: 13.5, lineHeight: 1.5 }}>
              {a.adjusted && <div style={{ marginBottom: 6 }}><b>{a.adjusted.by} changed this from {ANS[a.adjusted.was] || a.adjusted.was}{a.adjusted.why ? ':' : '.'}</b> {a.adjusted.why}</div>}
              {a.why && <div>{a.adjusted && 'AI said: '}{a.why}</div>}{a.quote && <div style={{ color: 'var(--ink-soft)', marginTop: 4 }}>“{a.quote}”</div>}
              {fix?.key === a.key ? <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <select aria-label="New answer" value={fix.answer} onChange={e => setFix({ ...fix, answer: e.target.value })}><option value="yes">Yes</option><option value="no">No</option><option value="na">N/A, doesn’t count</option></select>
                <input type="text" aria-label="Why" placeholder="Why? Optional, and the agent will see it" value={fix.why} onChange={e => setFix({ ...fix, why: e.target.value })} />
                <div style={{ display: 'flex', gap: 8 }}><button className="btn btn-primary" disabled={busy || fix.answer === a.answer} onClick={() => changeNew(a.key, fix.answer, fix.why)}>{busy ? 'Saving…' : 'Save change'}</button><button className="btn btn-ghost" onClick={() => setFix(null)}>Cancel</button>{fix.answer === a.answer && <span style={{ alignSelf: 'center', fontSize: 12.5, color: 'var(--ink-soft)' }}>Pick a different answer to save.</span>}</div>
              </div> : <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><button className="btn btn-ghost" style={{ padding: '5px 11px', fontSize: 12.5 }} onClick={() => setFix({ key: a.key, answer: a.answer, why: '' })}>Change this answer</button>
                {a.adjusted && <button className="btn btn-ghost" style={{ padding: '5px 11px', fontSize: 12.5 }} disabled={busy} onClick={() => changeNew(a.key, null)}>Go back to the AI’s answer</button>}</div>}
            </div>
          </details>))}</>}
      {convo && c.answers.length > 0 && <OldSheet hide={!!nw}><h2 style={{ borderTop: '1px solid var(--line)' }}>{nw ? 'Old score sheet' : 'Score sheet'}</h2>
        {c.answers.map(a => (
          <details key={a.key} className="oq-ans" open={a.answer === 'no' || undefined}>
            <summary><span className={`oq-yn ${a.answer}`}>{a.answer === 'yes' ? 'Yes' : a.answer === 'no' ? 'No' : 'N/A'}</span><span>{a.label}</span><span style={{ color: 'var(--ink-soft)', fontWeight: 500, whiteSpace: 'nowrap' }}>{a.points} of {a.max}</span></summary>
            <div style={{ margin: '8px 0 0 54px', fontSize: 13.5, lineHeight: 1.5 }}>
              {a.adjusted && <div style={{ marginBottom: 6 }}><b>{a.adjusted.by} changed this:</b> {a.adjusted.why}</div>}
              {a.rationale && <div>{a.rationale}</div>}
              {a.evidence && <div style={{ color: 'var(--ink-soft)', marginTop: 4 }}>“{a.evidence}”</div>}
              {can('qa.edit') && c.review_id && (edit?.key === a.key ? (
                <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                  <select aria-label="New answer" value={edit.answer} onChange={e => setEdit({ ...edit, answer: e.target.value })}><option value="yes">Yes</option><option value="no">No</option><option value="na">N/A</option></select>
                  <input type="text" aria-label="Why" placeholder="Why are you changing it?" value={edit.why} onChange={e => setEdit({ ...edit, why: e.target.value })} />
                  <div style={{ display: 'flex', gap: 8 }}><button className="btn btn-primary" disabled={busy || edit.answer === a.answer || edit.why.trim().length < 3} onClick={change}>{busy ? 'Saving…' : 'Save change'}</button><button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button></div>
                </div>) : <button className="btn btn-ghost" style={{ marginTop: 8, padding: '5px 11px', fontSize: 12.5 }} onClick={() => setEdit({ key: a.key, answer: a.answer, why: '' })}>Change this answer</button>)}
            </div>
          </details>))}</OldSheet>}

      <h2 style={{ borderTop: '1px solid var(--line)' }}>Notes</h2>
      <div style={{ padding: '0 18px 16px' }}>
        {c.notes.map(n => <p key={n.id} style={{ margin: '0 0 9px', fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-line' }}><b>{n.by}</b> <span style={{ color: 'var(--ink-soft)' }}>{new Date(n.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span><br />{n.body}</p>)}
        <textarea rows={2} aria-label="Add a note" placeholder="Add a note" value={note} onChange={e => setNote(e.target.value)} />
        {note.trim() && <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={busy} onClick={addNote}>Save note</button>}
      </div>

      <h2 style={{ borderTop: '1px solid var(--line)' }}>Transcript</h2>
      <div style={{ paddingBottom: 16 }}>
        {many ? parts.map(p => <React.Fragment key={p.n}>
          <div style={{ padding: '12px 18px 4px', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-soft)' }}>Recording {p.n} of {parts.length}{p.kind === 'again' ? ', the call dropped and they were right back' : p.kind === 'hold' ? ', after a hold or transfer' : ''}</div>
          {p.segments.length ? p.segments.map((g, i) => <button key={i} className="oq-seg" onClick={() => play(Number(g.t) || 0, p.n)} title="Play from here"><span style={{ color: 'var(--ink-soft)', fontVariantNumeric: 'tabular-nums' }}>{mmss(g.t)}</span><span><b>{g.s}: </b>{g.text}</span></button>) : <p style={{ margin: 0, padding: '4px 18px', fontSize: 13.5, color: 'var(--ink-soft)' }}>No one speaks on this one.</p>}
        </React.Fragment>) : c.segments.length ? c.segments.map((g, i) => <button key={i} className="oq-seg" onClick={() => play(Number(g.t) || 0)} title="Play from here"><span style={{ color: 'var(--ink-soft)', fontVariantNumeric: 'tabular-nums' }}>{mmss(g.t)}</span><span><b>{g.s}: </b>{g.text}</span></button>)
          : <p style={{ padding: '0 18px', fontSize: 13.5, whiteSpace: 'pre-line' }}>{c.transcript || 'No transcript.'}</p>}
      </div>
    </div>
  )
}

// Once a call has a new score, the old sheet stays one click away.
function OldSheet({ hide, children }) {
  const [show, setShow] = useState(false)
  if (!hide || show) return <>{children}</>
  return <div style={{ padding: '12px 18px', borderTop: '1px solid var(--line)' }}><button className="btn btn-ghost" onClick={() => setShow(true)}>Show the old score sheet</button></div>
}

function Sheet() {
  const [d, setD] = useState(null)
  const [items, setItems] = useState([])
  const [guide, setGuide] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const take = (x) => { setD(x); setItems(x.draft?.items || []); setGuide(x.draft?.guidance || ''); setDirty(false) }
  useEffect(() => { supabase.rpc('opsis_qa_sheet_get').then(({ data, error }) => { if (error) setErr(error.message); else take(data) }) }, [])
  if (!d) return err ? <div className="login-err">{err}</div> : <div className="oq-skel" aria-label="Loading" />
  const edit = d.can_edit
  const up = (i, patch) => { setItems(x => x.map((q, j) => (j === i ? { ...q, ...patch } : q))); setDirty(true); setMsg('') }
  const move = (i, n) => { setItems(x => { const y = [...x]; const [q] = y.splice(i, 1); y.splice(i + n, 0, q); return y }); setDirty(true) }
  const total = items.reduce((t, q) => t + (Number(q.points) || 0), 0)
  async function save() {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('opsis_qa_sheet_save', { p_items: items.map(q => ({ ...q, points: Number(q.points) || 0 })), p_guidance: guide, p_what: 'Changed the new score sheet' })
    setBusy(false)
    if (error) return setErr(error.message)
    take(data); setMsg('Saved.')
  }
  return (
    <div className="oq-two">
      <div className="oq-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}><h2>New score sheet</h2><b style={{ paddingRight: 18, color: total === 100 ? 'var(--passed)' : 'var(--failed)' }}>{total} points{total === 100 ? '' : ', should be 100'}</b></div>
        <p style={{ margin: 0, padding: '0 18px 14px', fontSize: 13.5, color: 'var(--ink-soft)' }}>Used for the new score only. Agent rankings still use the old sheet. One sheet for web leads, overflow and LSA calls. N/A points come out of the total, so they never help or hurt.</p>
        {items.map((q, i) => (
          <div className="oq-sheet" key={q.key}>
            <div style={{ display: 'grid', gap: 6 }}>
              {edit ? <input type="text" aria-label={`Question ${i + 1}`} value={q.label} onChange={e => up(i, { label: e.target.value })} style={{ fontWeight: 600 }} /> : <b style={{ fontSize: 14 }}>{q.label}</b>}
              {edit ? <textarea rows={2} aria-label="What counts as a yes" value={q.help || ''} onChange={e => up(i, { help: e.target.value })} /> : <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{q.help}</span>}
            </div>
            <label style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Points{edit ? <input type="number" min="0" max="100" value={q.points} onChange={e => up(i, { points: e.target.value })} /> : <b style={{ display: 'block', fontSize: 16, color: 'var(--ink)' }}>{q.points}</b>}</label>
            <label style={{ fontSize: 12, color: 'var(--ink-soft)', display: 'grid', gap: 9 }}>N/A allowed<input type="checkbox" checked={!!q.na} disabled={!edit} onChange={e => up(i, { na: e.target.checked })} style={{ width: 18, height: 18 }} /></label>
            {edit && <div style={{ display: 'flex', gap: 4, paddingTop: 17 }}><button className="btn btn-ghost" style={{ padding: '6px 9px' }} aria-label="Move up" disabled={!i} onClick={() => move(i, -1)}>↑</button><button className="btn btn-ghost" style={{ padding: '6px 9px' }} aria-label="Remove" onClick={() => { setItems(x => x.filter((_, j) => j !== i)); setDirty(true) }}>✕</button></div>}
          </div>))}
        {edit && <div style={{ padding: '14px 18px', borderTop: '1px solid var(--line-soft)', display: 'grid', gap: 12 }}>
          <button className="btn btn-ghost" style={{ justifySelf: 'start' }} onClick={() => { setItems(x => [...x, { key: `q_${Date.now()}`, label: '', points: 0, na: true, help: '' }]); setDirty(true) }}>Add a question</button>
          <label style={{ fontSize: 13, fontWeight: 600 }}>Anything else the AI should know<textarea rows={3} value={guide} onChange={e => { setGuide(e.target.value); setDirty(true) }} style={{ marginTop: 5, fontWeight: 400 }} /></label>
          {err && <div className="login-err" role="alert">{err}</div>}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button><span role="status" style={{ fontSize: 13 }}>{msg}</span></div>
        </div>}
      </div>
      <div style={{ display: 'grid', gap: 20 }}>
        <div className="oq-card"><h2>The old sheet, used for agent rankings</h2>{(d.now || []).map(q => <div className="oq-q" key={q.key}><div className="t"><span>{q.label.replace(/\s*\([^)]*\)/g, '')}</span><b>{q.points}</b></div></div>)}</div>
        <div className="oq-card"><h2>Change history</h2>{d.log.map((l, i) => <div className="oq-q" key={i}><div className="t"><span>{l.what}<br /><span style={{ color: 'var(--ink-soft)' }}>{l.who}</span></span><span style={{ whiteSpace: 'nowrap', color: 'var(--ink-soft)' }}>{new Date(l.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></div></div>)}</div>
      </div>
    </div>
  )
}
