import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// Quality form for one LSA chat (Becky, 12/29/2026) — staff only, opened from the LSA tracker.
// AI scores the conversation; follow-ups and close-out come from the tracker's own history.
// All scoring happens in the lsa-chat-review edge function; this screen shows it and lets staff change an answer.

const QUESTIONS = [
  { key: 'first_reply', t: 'Good first reply', d: 'Greeted them by name, gave the right brand and repeated what they need' },
  { key: 'booking', t: 'Moved toward booking', d: 'Offered the earliest opening and asked for the appointment' },
  { key: 'info', t: 'Got what we need to book', d: 'Full address with zip code, and home or business' },
  { key: 'area', t: 'Checked the service area', d: 'Got the zip code before booking, or told them we don’t serve it' },
  { key: 'fee', t: 'Explained the service fee', d: 'Said what it covers and got a yes before booking' },
  { key: 'tone', t: 'Friendly and clear', d: 'Helpful tone, short, no errors' },
  { key: 'answers', t: 'Answered their questions', d: 'And didn’t ask for something they had already given' },
  { key: 'speed', t: 'Fast first reply', d: 'Within 5 minutes of the chat coming in' },
  { key: 'followups', t: 'Follow-ups on time', d: '15 min, 30 min, 3 hours, 24 hours, then every 2 days to day 7, or the reminder the agent set' },
  { key: 'closed', t: 'Closed out correctly', d: 'Right brand, right outcome, and closed by day 7' },
  { key: 'match', t: 'Booking matches the chat', d: 'The address and notes in the tracker match what was agreed' },
]
const RESULT = { yes: 'Yes', partly: 'Partly', no: 'No', na: 'Didn’t apply' }
const FIELD = { brand: 'brand', lead_name: 'name', phone: 'phone', lsa_link: 'chat link', outcome: 'outcome', lead_date: 'date it came in', booked_date: 'booked date', notes: 'notes', follow_up_at: 'follow-up time' }

const soft = { fontSize: 12.5, color: 'var(--ink-soft)', lineHeight: 1.5, margin: 0 }
const box = { border: '1px solid var(--line)', borderRadius: 12, padding: 16, background: 'var(--surface)' }
const h4 = { margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--ink)' }
const sel = { padding: '5px 6px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit', fontSize: 12.5, maxWidth: '100%' }
const bad = 'var(--failed, #c0392b)'

function dt(iso) {
  try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) } catch { return '' }
}
const clean = (v) => (v === null || v === undefined || v === '' ? 'blank' : String(v).replace(/^LSA /, ''))
function describe(h) {
  const c = h.changes || {}
  if (h.action === 'logged') return `logged the chat under ${c.brand || 'a brand'}`
  if (h.action === 'voided') return 'voided the chat'
  if (h.action === 'restored') return 'restored the chat'
  const out = Object.entries(c).filter(([k]) => FIELD[k]).map(([k, v]) => {
    if (k === 'follow_up_at') return v.to ? `set the next follow-up for ${dt(v.to)}` : 'cleared the follow-up'
    if (k === 'notes') return v.to ? `changed the notes to “${v.to}”` : 'cleared the notes'
    if (k === 'lsa_link') return 'changed the chat link'
    if (k === 'booked_date' && !v.from) return `set the booked date to ${v.to}`
    return `changed the ${FIELD[k]} from ${clean(v.from)} to ${clean(v.to)}`
  })
  return out.join(', ') || 'edited the chat'
}

function Tip({ text }) {
  const [open, setOpen] = useState(false)
  return (
    <span style={{ position: 'relative', display: 'inline-block', marginLeft: 5 }}>
      <button type="button" aria-label={text} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        style={{ border: 'none', background: 'none', padding: 0, cursor: 'help', color: 'var(--ink-soft)', fontSize: 12, fontFamily: 'inherit' }}>ⓘ</button>
      {open && <span role="tooltip" style={{ position: 'absolute', top: '100%', left: 0, marginTop: 6, width: 220, zIndex: 5, background: 'var(--ink)', color: 'var(--surface)', borderRadius: 8, padding: '8px 10px', fontSize: 12, fontWeight: 400, lineHeight: 1.45, whiteSpace: 'normal', textAlign: 'left' }}>{text}</span>}
    </span>
  )
}

export default function LsaReview({ lead, onClose, onSaved }) {
  const [rv, setRv] = useState(undefined)      // undefined = loading, null = not scored yet
  const [hist, setHist] = useState([])
  const [people, setPeople] = useState([])
  const [names, setNames] = useState({})
  const [hasGoogle, setHasGoogle] = useState(false)
  const [text, setText] = useState('')
  const [pasting, setPasting] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')

  const call = useCallback(async (action, body = {}) => {
    setErr(''); setNote(''); setBusy(action + (body.key || ''))
    const { data, error } = await supabase.functions.invoke('lsa-chat-review', { body: { action, lead_id: lead.id, ...body } })
    setBusy('')
    const m = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error) || error?.message
    if (m) { setErr(m); return null }
    return data
  }, [lead.id])

  useEffect(() => {
    let alive = true
    ;(async () => {
      const [r, h, g] = await Promise.all([
        supabase.from('lsa_chat_reviews').select('*').eq('lead_id', lead.id).maybeSingle(),
        supabase.from('lsa_lead_history').select('*').eq('lead_id', lead.id).order('at').order('id'),
        supabase.from('lsa_google_messages').select('id', { count: 'exact', head: true }).eq('lsa_lead_id', lead.id),
      ])
      if (!alive) return
      if (r.error || h.error) setErr((r.error || h.error).message)
      setRv(r.data || null); setHist(h.data || []); setHasGoogle((g.count || 0) > 0)
      const d = await call('people')
      if (alive && d) setPeople(d.people || [])
      const ids = [...new Set([...(h.data || []).map(x => x.actor_id), ...((r.data?.edits) || []).map(x => x.by), r.data?.scored_by].filter(Boolean))]
      if (ids.length) {
        const p = await supabase.from('profiles').select('id, full_name').in('id', ids)
        if (alive) setNames(Object.fromEntries((p.data || []).map(x => [x.id, x.full_name])))
      }
    })()
    return () => { alive = false }
  }, [lead.id, call])

  const who = (id) => names[id] || people.find(p => p.id === id)?.name || (id ? 'Someone' : 'System')
  function take(d) { if (d?.review) { setRv(d.review); onSaved?.(d.review) } if (d?.people) setPeople(d.people) }

  async function score() {
    if (rv && rv.edits?.some(e => e.key) && !window.confirm('Scoring again replaces the answers someone changed by hand. Continue?')) return
    const d = await call('score', { chat_text: text.trim() || undefined })
    if (d) { take(d); setText(''); setPasting(false) }
  }
  async function change(item, patch) {
    const d = await call('edit', { key: item.key, result: patch.result ?? item.result, agent_id: patch.agent_id !== undefined ? patch.agent_id : item.agent_id })
    if (d) take(d)
  }
  async function coach() {
    const names = (rv.agents || []).filter(a => a.coaching).map(a => a.name).join(' and ')
    if (!window.confirm(`Add the coaching note to ${names}’s scorecard? They will be able to see it.`)) return
    const d = await call('coach')
    if (d) { take(d); setNote(`Added to ${d.sent.join(' and ')}’s scorecard.${d.skipped?.length ? ` No scorecard was found for ${d.skipped.join(', ')}.` : ''}`) }
  }

  const items = rv?.items || []
  const byKey = Object.fromEntries(items.map(i => [i.key, i]))
  const timeline = [
    ...hist.map(h => ({ at: h.at, el: <><b>{who(h.actor_id)}</b> {describe(h)}</> })),
    ...(rv?.missed || []).map(m => ({ at: m.at, el: <span style={{ color: bad, fontWeight: 600 }}>Follow-up due, not done</span> })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  const coaching = (rv?.agents || []).filter(a => a.coaching)
  const showPaste = rv === null || pasting

  const table = (keys, head) => (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', minWidth: 560, borderCollapse: 'collapse', fontSize: 13.5 }}>
        <thead><tr>{['Question', head, 'Who', 'Points'].map((x, i) => (
          <th key={x} scope="col" style={{ textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)', padding: '6px 8px', borderBottom: '1px solid var(--line)', width: ['40%', '32%', '16%', '12%'][i] }}>{x}</th>))}</tr></thead>
        <tbody>{keys.map(k => {
          const n = QUESTIONS.findIndex(x => x.key === k), q = QUESTIONS[n], i = byKey[k]
          if (!i) return null
          const td = { padding: '9px 8px', borderBottom: '1px solid var(--line)', verticalAlign: 'top', lineHeight: 1.4 }
          return (
            <tr key={k} style={{ opacity: busy === 'edit' + k ? 0.5 : 1 }}>
              <td style={td}><b>{n + 1}. {q.t}</b><div style={soft}>{q.d}</div></td>
              <td style={td}>
                <select aria-label={`Answer: ${q.t}`} value={i.result} disabled={!!busy} onChange={e => change(i, { result: e.target.value })}
                  style={{ ...sel, fontWeight: 600, color: i.result === 'no' || i.result === 'partly' ? bad : 'var(--ink)' }}>
                  {Object.entries(RESULT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                {i.by === 'person' && <span style={{ ...soft, marginLeft: 6 }}>Changed</span>}
                <div style={{ ...soft, marginTop: 4 }}>{i.found}</div>
              </td>
              <td style={td}>
                <select aria-label={`Who: ${q.t}`} value={i.agent_id || ''} disabled={!!busy || i.result === 'na'} onChange={e => change(i, { agent_id: e.target.value || null })} style={{ ...sel, width: '100%' }}>
                  <option value="">Not clear</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </td>
              <td style={{ ...td, whiteSpace: 'nowrap' }}>{i.result === 'na' ? <span style={soft}>Not counted</span> : <><b>{i.points}</b> of {i.max}</>}</td>
            </tr>
          )
        })}</tbody>
      </table>
    </div>
  )

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back') && !busy) onClose() }}>
      <div className="modal" role="dialog" aria-label="LSA chat review" style={{ width: '96vw', maxWidth: 1240, maxHeight: '92vh', overflowY: 'auto', background: 'var(--canvas, var(--surface))' }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 21, fontWeight: 700 }}>LSA chat review</h3>
            <p style={{ ...soft, fontSize: 13 }}>{lead.brand} · {lead.lead_name || 'No name'} · {clean(lead.outcome)} · logged {dt(lead.created_at)} ET</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {lead.lsa_link && <a className="btn btn-ghost" href={lead.lsa_link} target="_blank" rel="noopener noreferrer">Open the chat</a>}
            {rv && <button className="btn btn-ghost" disabled={!!busy} onClick={() => setPasting(p => !p)}>{pasting ? 'Cancel' : 'Score again'}</button>}
            {rv && coaching.length > 0 && <button className="btn btn-primary" disabled={!!busy || !!rv.coached_at} onClick={coach}>{rv.coached_at ? `Sent ${dt(rv.coached_at)}` : busy === 'coach' ? 'Sending…' : 'Send to coaching'}</button>}
            <button className="btn btn-ghost" disabled={busy.startsWith('score')} onClick={onClose}>Close</button>
          </div>
        </div>
        {err && <div className="login-err" role="alert" style={{ margin: '0 0 12px' }}>{err}</div>}
        {note && <div role="status" style={{ ...box, padding: '10px 14px', marginBottom: 12, fontSize: 13.5 }}>{note}</div>}
        {rv === undefined && <p className="page-sub">Loading…</p>}

        {showPaste && (
          <div style={{ ...box, marginBottom: 16 }}>
            <h4 style={h4}>{hasGoogle ? 'Score this chat' : 'Paste the chat'}</h4>
            <p style={{ ...soft, margin: '4px 0 10px' }}>{hasGoogle
              ? 'The messages came in from Google, so you can score it now. Paste the chat only if messages are missing.'
              : 'Open the chat, select the whole conversation including the times, copy it and paste it here. AI scores it in under a minute.'}</p>
            <textarea aria-label="Chat text" rows={8} value={text} onChange={e => setText(e.target.value)} placeholder="Paste the whole conversation" style={{ ...sel, width: '100%', fontSize: 13.5, padding: 10, resize: 'vertical', boxSizing: 'border-box' }} />
            <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={!!busy || (!hasGoogle && text.trim().length < 20)} onClick={score}>{busy === 'score' ? 'Scoring…' : 'Score this chat'}</button>
          </div>
        )}

        {rv !== undefined && (
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ flex: '1 1 300px', minWidth: 0, display: 'grid', gap: 16 }}>
              {rv && (
                <div style={box}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-soft)' }}>Chat score<Tip text="Points earned divided by points that applied to this chat. The goal is 90% or higher." /></span>
                  <div style={{ fontSize: 44, fontWeight: 700, lineHeight: 1.15 }}>{rv.score === null ? 'No score' : `${rv.score}%`}</div>
                  <p style={{ ...soft, marginBottom: 10 }}>{Number(rv.points)} of {Number(rv.max_points)} points. Anything that didn’t apply comes out of the total.</p>
                  {(rv.agents || []).length > 0 && (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                      <thead><tr>{['Agent', 'Messages', 'Score'].map(x => <th key={x} scope="col" style={{ textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)', padding: '5px 6px 5px 0', borderBottom: '1px solid var(--line)' }}>{x}</th>)}</tr></thead>
                      <tbody>{rv.agents.map(a => (
                        <tr key={a.id}><td style={{ padding: '7px 6px 7px 0' }}>{a.name}</td><td>{a.messages ?? '—'}</td><td><b>{a.score === null ? '—' : `${a.score}%`}</b></td></tr>
                      ))}</tbody>
                    </table>
                  )}
                  <p style={{ ...soft, marginTop: 8 }}>Each person is scored only on the questions with their name.</p>
                </div>
              )}
              <div style={box}>
                <h4 style={h4}>Who handled it, and when</h4>
                <p style={{ ...soft, margin: '4px 0 8px' }}>Eastern time. Saved each time someone logs or edits the chat. Edits before Dec 29, 2026 weren’t saved.</p>
                {timeline.map((x, n) => (
                  <div key={n} style={{ display: 'flex', gap: 10, padding: '7px 0', borderTop: n ? '1px solid var(--line)' : 'none', fontSize: 13, lineHeight: 1.45 }}>
                    <span style={{ flex: '0 0 104px', color: 'var(--ink-soft)' }}>{dt(x.at)}</span><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{x.el}</span>
                  </div>
                ))}
              </div>
              {!hasGoogle && (
                <div style={{ ...box, borderColor: bad }}>
                  <b style={{ color: bad, fontSize: 14 }}>Awaiting Google LSA access to complete</b>
                  <p style={{ ...soft, marginTop: 4 }}>Once GarageCo gives us access, Google chats will come in on their own. Until then, and for Angi chats, paste the chat in.</p>
                </div>
              )}
            </div>
            {rv && (
              <div style={{ ...box, flex: '999 1 560px', minWidth: 0 }}>
                <h4 style={h4}>The conversation, scored by AI</h4>
                {table(['first_reply', 'booking', 'info', 'area', 'fee', 'tone', 'answers'], 'What AI found')}
                <h4 style={{ ...h4, marginTop: 20 }}>Timing and records</h4>
                {table(['speed', 'followups', 'closed', 'match'], 'What the record shows')}
                {coaching.map(a => (
                  <div key={a.id} style={{ marginTop: 14, background: 'var(--accent-bg, #e5f1f8)', borderRadius: 10, padding: '12px 14px', fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink)' }}>
                    <b>Coaching note for {a.name}</b><div>{a.coaching}</div>
                  </div>
                ))}
                <p style={{ ...soft, marginTop: 12 }}>Scored {dt(rv.scored_at)} ET by AI for {who(rv.scored_by)}. You can change any answer or who it belongs to.</p>
                {(rv.edits || []).filter(e => e.key).map((e, n) => (
                  <p key={n} style={soft}>{dt(e.at)}: {who(e.by)} changed “{QUESTIONS.find(q => q.key === e.key)?.t}” from {RESULT[e.from?.result] || 'blank'} to {RESULT[e.to?.result]}{e.from?.agent_id !== e.to?.agent_id ? ` and credited ${e.to?.agent_id ? who(e.to.agent_id) : 'no one'}` : ''}.</p>
                ))}
                <details style={{ marginTop: 10 }}><summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Show the chat that was scored</summary>
                  <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.5, margin: '8px 0 0' }}>{rv.chat_text}</pre></details>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
