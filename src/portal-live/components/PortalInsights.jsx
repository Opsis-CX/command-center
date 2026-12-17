// ============================================================
//  PortalInsights — Insights for new portals (Becky 12/17): what customers did and said, how they felt from
//  start to end of the call, why they call, and what agents miss / do well. Every row opens the calls.
//  No hours-of-operation section. Data: ov_insights(client, start, end). GarageCo keeps its own Insights.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Drill, Info, OV_S as S } from './PortalOverview'

const LINE = 'light-dark(#E2E8EC, #1B2C33)'
const MUTED = 'light-dark(#5B6B73, #9DB2BA)'
const SOFT = 'light-dark(#F3F6F8, #0E1E24)'
const GREEN = 'light-dark(#0F7B5C, #3DD6A3)'
const RED = 'light-dark(#B42318, #ff9b8f)'
const AMBER = 'light-dark(#8A5A00, #e5b04a)'
const TEAL = 'var(--gd, #00728A)'
const DID = { repeat_7d: [{ kind: 'repeat' }, 'Callers who had called in the 7 days before'], hold: [{ kind: 'hold' }, 'Calls with a hold'], escalated: [{ outcome: 'Escalated' }, 'Escalated calls'],
  not_resolved: [{ kind: 'not_resolved' }, 'Calls that ended without a resolution'], callback: [{ kind: 'callback' }, 'Callers who asked for a callback'], abandoned: [{ kind: 'abandoned' }, 'Callers who hung up in queue'] }

function Row({ label, n, pct, color = TEAL, max, sub, onClick }) {
  return (
    <button type="button" onClick={onClick} title="See these calls"
      style={{ all: 'unset', boxSizing: 'border-box', cursor: 'pointer', display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr) 70px', gap: 10, alignItems: 'center', width: '100%', padding: '7px 4px', borderBottom: `1px solid ${LINE}` }}
      onMouseEnter={e => { e.currentTarget.style.background = SOFT }} onMouseLeave={e => { e.currentTarget.style.background = '' }}>
      <span style={{ minWidth: 0 }}><span style={{ fontWeight: 700, fontSize: 14 }}>{label}</span>{sub && <span style={{ display: 'block', fontSize: 12.5, color: MUTED, marginTop: 2, fontStyle: 'italic', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</span>}</span>
      <span style={{ background: SOFT, borderRadius: 6, height: 10, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${Math.max(2, 100 * n / (max || 1))}%`, background: color }} /></span>
      <span style={{ textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{pct != null ? `${pct}%` : n.toLocaleString()}<span style={{ display: 'block', fontSize: 11.5, color: MUTED, fontWeight: 600 }}>{pct != null ? `${n.toLocaleString()} calls` : 'calls'}</span></span>
    </button>
  )
}
function Card({ title, def, sub, children, wide }) {
  return (
    <div style={{ ...S.card, gridColumn: wide ? '1 / -1' : 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}><h3 style={S.h3}>{title}</h3>{def && <Info text={def} />}</div>
      {sub && <p style={{ ...S.sub, marginBottom: 8 }}>{sub}</p>}
      {children}
    </div>
  )
}

export default function PortalInsights({ clientId, start, end }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [drill, setDrill] = useState(null)
  const s = start || new Date(Date.now() - 13 * 864e5).toLocaleDateString('en-CA'), e = end || new Date().toLocaleDateString('en-CA')
  useEffect(() => {
    setD(null); setErr('')
    supabase.rpc('ov_insights', { p_client: clientId || null, p_start: s, p_end: e }).then(({ data, error }) => (error ? setErr(error.message) : setD(data)))
  }, [clientId, s, e])
  const go = (f, title, sort, asc) => setDrill({ f, title, sort, asc })
  if (err) return <div style={{ ...S.card, color: RED }}>{err}</div>
  if (!d) return <div style={{ ...S.card, color: MUTED }}>Reading the calls…</div>
  const T = d.total || 0, pc = n => (T ? Math.round(1000 * n / T) / 10 : 0)
  const said = d.said || [], did = d.did || [], m = d.mood || {}, moodTot = (m.better || 0) + (m.same || 0) + (m.worse || 0)
  const maxSaid = Math.max(1, ...said.map(x => x.n)), maxDid = Math.max(1, ...did.map(x => x.n))
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <p style={{ ...S.sub, margin: 0 }}>From {T.toLocaleString()} scored conversations, {new Date(s + 'T12:00').toLocaleDateString()} – {new Date(e + 'T12:00').toLocaleDateString()}. Click any row to hear those calls.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 480px), 1fr))', gap: 16 }}>
        <Card title="What the customer said" def="Things callers said on the call, found in what the caller said (not the agent). One call can count in more than one row." sub="% of conversations where the caller said it · an example of how they opened the call">
          {said.map(x => <Row key={x.k} label={x.label} n={x.n} pct={x.pct} max={maxSaid} sub={x.quote ? `“${x.quote}”` : null} color={x.k === 'supervisor' || x.k === 'frustrated' ? RED : TEAL}
            onClick={() => go({ via: 'said', val: x.k }, `Calls where the customer ${x.label.charAt(0).toLowerCase() + x.label.slice(1)}`)} />)}
          {!said.length && <p style={S.sub}>Nothing in this period.</p>}
        </Card>
        <Card title="What the customer did" def="Things callers did, from the phone system and AI QA: calling back within 7 days, being put on hold, escalating, leaving unresolved, asking for a callback or hanging up in queue." sub="Calls in this period">
          {did.map(x => <Row key={x.k} label={x.label} n={x.n} pct={['repeat_7d', 'hold', 'escalated', 'not_resolved'].includes(x.k) ? pc(x.n) : null} max={maxDid}
            color={['escalated', 'not_resolved', 'abandoned'].includes(x.k) ? RED : x.k === 'repeat_7d' ? AMBER : TEAL} onClick={() => go(DID[x.k][0], DID[x.k][1])} />)}
        </Card>
        <Card title="How customers felt, start to end" def="Sentiment (1 very upset to 5 very happy) at the start of the call compared with the end, from the AI review." sub={`Average ${m.start ?? '—'} at the start → ${m.end ?? '—'} at the end`}>
          {[['better', 'Ended happier than they started', GREEN], ['same', 'Ended the same', 'light-dark(#94a3b8, #64748b)'], ['worse', 'Ended less happy', RED]].map(([k, l, c]) => (
            <Row key={k} label={l} n={m[k] || 0} pct={moodTot ? Math.round(1000 * (m[k] || 0) / moodTot) / 10 : null} max={moodTot} color={c} onClick={() => go({ via: 'mood', val: k }, `Calls where the customer ${l.toLowerCase()}`)} />))}
        </Card>
        <Card title="Why customers call" def="Contact reasons from AI QA, with first contact resolution and ending sentiment for each, and real openings from callers." sub="Click a reason to hear the calls">
          {(d.reasons || []).map(x => <Row key={x.k} label={`${x.k} · ${x.resolved ?? '—'}% resolved · mood ${x.senti ?? '—'}`} n={x.n} pct={pc(x.n)} max={Math.max(1, ...(d.reasons || []).map(r => r.n))}
            sub={(x.quotes || [])[0] ? `“${x.quotes[0]}”` : null} onClick={() => go({ topic: x.k }, `${x.k} calls`)} />)}
        </Card>
        <Card title="What agents miss most" def="The coaching tags AI QA gave most often in this period." sub="% of scored conversations">
          {(d.misses || []).map(x => <Row key={x.k} label={x.k} n={x.n} pct={pc(x.n)} max={Math.max(1, ...(d.misses || []).map(r => r.n))} color={AMBER} onClick={() => go({ via: 'miss', val: x.k }, `Calls to coach: ${x.k}`, 'qa', true)} />)}
        </Card>
        <Card title="What agents do well" def="The strengths AI QA called out most often in this period." sub="% of scored conversations">
          {(d.strengths || []).map(x => <Row key={x.k} label={x.k} n={x.n} pct={pc(x.n)} max={Math.max(1, ...(d.strengths || []).map(r => r.n))} color={GREEN} onClick={() => go({ via: 'strength', val: x.k }, `Calls that show: ${x.k}`, 'qa')} />)}
        </Card>
      </div>
      {drill && <Drill clientId={clientId} start={s} end={e} q={drill} onClose={() => setDrill(null)} />}
    </div>
  )
}
