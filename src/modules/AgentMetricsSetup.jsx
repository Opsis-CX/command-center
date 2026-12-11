// ============================================================
//  AGENT METRICS SETUP (Brittney 12/11)
//  Scorecard setup → "Agent Metrics · all agents" (Opsis CX). The rules of the ranked scorecard from 12/5
//  (sc_scorecard / sc_tier_config): how each part is weighted, the tier cut-offs, who gets ranked, and the coaching
//  targets. Each section has its own box in Access & Permissions (the existing Scorecard setup boxes):
//    Weights + Coaching targets → scorecard.setup_counts · Tiers → scorecard.setup_ratings
//    Who gets ranked → scorecard.setup_fairness · History → scorecard.setup_history
//  Data: sc_rules_get / sc_rules_save(p_rules, p_parts) / sc_rules_history. Every save is kept in the history.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { opsPerm } from '../lib/permissions'

const inp = { padding: '7px 9px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)', width: 110 }
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 18, marginBottom: 14 }
const h2 = { fontSize: 16, fontWeight: 800, margin: '0 0 4px' }
const sub = { margin: '0 0 12px', fontSize: 13 }
const FS = { border: 0, padding: 0, margin: 0, minWidth: 0 }
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }
const lab = { fontSize: 13, fontWeight: 700, display: 'grid', gap: 6 }
const PARTS = ['weights', 'tiers', 'ranking', 'targets']
const LABELS = { weights: 'Weights', tiers: 'Tiers', ranking: 'Who gets ranked', targets: 'Coaching targets' }
const METRICS = [['conversion', 'Conversion'], ['quality', 'Quality'], ['adherence', 'Adherence'], ['acw', 'ACW% (lower is better)']]

function Num({ value, onChange, min = 0, max = 100, step = 1, suffix }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <input type="number" style={inp} min={min} max={max} step={step} value={value ?? ''} onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
      {suffix && <span className="page-sub" style={{ margin: 0, fontSize: 13 }}>{suffix}</span>}
    </span>
  )
}

export default function AgentMetricsSetup() {
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(null)
  const can = { counts: opsPerm('scorecard.setup_counts'), ratings: opsPerm('scorecard.setup_ratings'), fairness: opsPerm('scorecard.setup_fairness'), history: opsPerm('scorecard.setup_history') }
  const canPart = { weights: can.counts, targets: can.counts, tiers: can.ratings, ranking: can.fairness }

  async function load() {
    const { data, error } = await supabase.rpc('sc_rules_get')
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setDraft(JSON.parse(JSON.stringify(data)))
  }
  useEffect(() => { load() }, [])

  if (!draft) return msg ? <div className="card" style={{ color: '#8A2A1B' }}>{msg.text}</div> : <p className="page-sub">Loading Agent Metrics settings…</p>
  const set = (part, key, v) => setDraft(d => ({ ...d, [part]: { ...d[part], [key]: v } }))
  const changed = PARTS.filter(p => JSON.stringify(draft[p]) !== JSON.stringify(saved[p]))
  const w = draft.weights, t = draft.tiers
  const totalW = METRICS.reduce((a, [k]) => a + (Number(w[k]) || 0), 0)

  async function save() {
    const parts = changed.filter(p => canPart[p])
    if (!parts.length) return
    if (parts.includes('weights') && totalW !== 100) return setMsg({ kind: 'err', text: `The weights must add up to 100. Right now they add up to ${totalW}.` })
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('sc_rules_save', { p_rules: draft, p_parts: parts })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setDraft(JSON.parse(JSON.stringify(data))); setHistory(null)
    setMsg({ kind: 'ok', text: `Saved ${parts.map(p => LABELS[p].toLowerCase()).join(', ')}. Agent Metrics uses the new settings right away.` })
  }
  async function loadHistory() {
    const { data, error } = await supabase.rpc('sc_rules_history')
    setHistory(error ? [] : (data || []))
  }
  const locked = (ok) => !ok && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 8px' }}>You can see this but don't have the box to change it.</div>

  return (
    <div>
      <p className="page-sub" style={{ fontSize: 12.5, marginTop: 0 }}>
        The scorecard on Agent Metrics when "All agents (ranked)" is picked: every Opsis CX agent, ranked against their teammates. These settings are shown at the top of Agent Metrics, so agents and managers always see how rank is worked out.
      </p>
      {msg && <div className="card" style={{ padding: '10px 14px', marginBottom: 14, color: msg.kind === 'err' ? '#8A2A1B' : '#14623F', fontWeight: 600 }}>{msg.text}</div>}

      <section style={box}>
        <h2 style={h2}>Weights</h2>
        <p className="page-sub" style={sub}>How much each part counts toward rank. Each part is scored by where the agent falls among their ranked teammates, then weighted. They must add up to 100.</p>
        {locked(can.counts)}
        <fieldset disabled={!can.counts} style={FS}><div style={grid}>
          {METRICS.map(([k, label]) => <label key={k} style={lab}>{label}<Num value={w[k]} onChange={v => set('weights', k, v)} suffix="%" /></label>)}
        </div></fieldset>
        <p style={{ margin: '10px 0 0', fontSize: 13, fontWeight: 700, color: totalW === 100 ? '#14623F' : '#A8441A' }}>Total: {totalW}%{totalW !== 100 && ' (needs to be 100)'}</p>
      </section>

      <section style={box}>
        <h2 style={h2}>Tiers</h2>
        <p className="page-sub" style={sub}>Tiers go by rank position. Everyone ranked below Developing is Improvement Opportunity.</p>
        {locked(can.ratings)}
        <fieldset disabled={!can.ratings} style={FS}><div style={grid}>
          <label style={lab}>Top Performer: ranks #1 to<Num value={t.top} min={1} max={500} onChange={v => set('tiers', 'top', v)} /></label>
          <label style={lab}>High Performer: up to rank<Num value={t.high} min={1} max={500} onChange={v => set('tiers', 'high', v)} /></label>
          <label style={lab}>Developing: up to rank<Num value={t.developing} min={1} max={500} onChange={v => set('tiers', 'developing', v)} /></label>
        </div></fieldset>
      </section>

      <section style={box}>
        <h2 style={h2}>Who gets ranked</h2>
        <p className="page-sub" style={sub}>Agents also need both conversion and quality data from the last 14 days to be ranked. Anyone who doesn't qualify shows as Unrated with their numbers still visible.</p>
        {locked(can.fairness)}
        <fieldset disabled={!can.fairness} style={FS}><div style={grid}>
          <label style={lab}>Hours serviced needed (last 30 days)<Num value={draft.ranking.min_hours_30d} max={300} step={0.5} onChange={v => set('ranking', 'min_hours_30d', v)} suffix="hours" /></label>
          <label style={lab}>Adherence floor<Num value={draft.ranking.adherence_floor} step={0.5} onChange={v => set('ranking', 'adherence_floor', v)} suffix="%" /></label>
          <label style={lab}>Small samples: conversion counts fully after<Num value={draft.ranking.k_conversion} max={1000} onChange={v => set('ranking', 'k_conversion', v)} suffix="calls" /></label>
          <label style={lab}>Small samples: quality counts fully after<Num value={draft.ranking.k_quality} max={1000} onChange={v => set('ranking', 'k_quality', v)} suffix="reviews" /></label>
        </div></fieldset>
        <p className="page-sub" style={{ margin: '8px 0 0', fontSize: 12.5 }}>Agents under the adherence floor are placed in Improvement Opportunity. Small-sample settings pull a few lucky (or unlucky) calls toward the team average; set to 0 to turn that off.</p>
      </section>

      <section style={box}>
        <h2 style={h2}>Coaching targets</h2>
        <p className="page-sub" style={sub}>Shown on each agent's card for coaching. They don't change rank.</p>
        {locked(can.counts)}
        <fieldset disabled={!can.counts} style={FS}><div style={grid}>
          {METRICS.map(([k, label]) => <label key={k} style={lab}>{label}<Num value={draft.targets[k]} step={0.1} onChange={v => set('targets', k, v)} suffix="%" /></label>)}
        </div></fieldset>
      </section>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <button className="btn btn-primary" disabled={busy || !changed.some(p => canPart[p])} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
        {changed.length > 0 && <button className="btn btn-ghost" onClick={() => { setDraft(JSON.parse(JSON.stringify(saved))); setMsg(null) }}>Undo changes</button>}
        {changed.length > 0 && <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Changed: {changed.map(p => LABELS[p]).join(', ')}</span>}
      </div>

      {can.history && (
        <section style={box}>
          <h2 style={h2}>Change history</h2>
          {history === null ? <button className="btn btn-ghost" onClick={loadHistory}>Show history</button>
            : history.length === 0 ? <p className="page-sub" style={{ margin: 0 }}>No changes saved here yet.</p>
            : (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                {history.map((h, i) => (
                  <li key={i} style={{ marginBottom: 6 }}>
                    <b>{new Date(h.at).toLocaleString()}</b> · {h.by || 'Someone'} changed {(h.parts || []).map(p => LABELS[p] || p).join(', ')}
                    {(h.parts || []).includes('weights') && <span className="page-sub" style={{ fontSize: 12 }}> (weights {METRICS.map(([k, l]) => `${l.split(' ')[0]} ${h.before?.weights?.[k]}→${h.after?.weights?.[k]}`).join(', ')})</span>}
                  </li>
                ))}
              </ul>
            )}
        </section>
      )}
    </div>
  )
}
