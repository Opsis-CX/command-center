import React, { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { sanitizeHtml } from '../lib/RichEditor'
import { NewAudit } from './QualityAudit'
import { ll, getListen, subscribeListen, startListening, stopListening } from '../lib/liveListen'

// ============================================================
// LIVE LISTEN (Quality > Live Listen) — 12/16 (Kerri's ask, Becky approved)
// Listen silently to an Opsis CX agent's live Five9 call and audit it as you go.
//   * Agents: everyone signed into Five9 (edge fn live-listen {action:'agents'}). You can start listening on
//     anyone signed in; Five9 keeps the monitor on that agent, so you hear each call as it connects.
//   * The listening line lives in lib/liveListen.js (outside this page), so it keeps playing on other
//     Command Center pages. LiveListenBar (mounted in App.jsx) shows it there with Open / Stop.
//   * Listen only — Whisper and Barge are intentionally not offered (Becky 12/16).
//   * The audit is the Quality audit form in its live mode: only what you can HEAR (no documentation /
//     disposition questions, no call ID or recording). Saved to qa_audits with source 'live_listen', so it
//     lands on the agent's scorecard and Quality Feedback, and (box on by default) is sent to the agent as a
//     direct message through Agent Support.
//   * One Five9 supervisor login => one listener at a time. The page says who is listening.
// ============================================================

const ON_CALL = /on call|talking|hold|wrap|after call/i
const stateOrder = s => (/on call|talking/i.test(s) ? 0 : /hold/i.test(s) ? 1 : /wrap|after call/i.test(s) ? 2 : /ready/i.test(s) && !/not/i.test(s) ? 3 : 4)
const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]?.toUpperCase()).join('')
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function useListen() {
  const [st, setSt] = useState(getListen())
  useEffect(() => subscribeListen(setSt), [])
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (st.phase !== 'listening') return undefined
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [st.phase])
  return { ...st, secs: st.startedAt ? Math.max(0, Math.round((now - st.startedAt) / 1000)) : 0 }
}

// Sends a saved live-listen audit to the agent's direct message (Agent Support line, like Chat's "New direct message").
async function sendAuditToAgent(audit, auditorName) {
  if (!audit?.profile_id) throw new Error('Saved. Not sent as a message: this agent isn\'t linked to a Command Center profile.')
  const { data: opts, error: oe } = await supabase.rpc('chat_support_options', { p_agent: audit.profile_id })
  if (oe) throw new Error('Saved. Not sent as a message: ' + oe.message)
  const lines = Array.isArray(opts) ? opts : []
  if (!lines.length) throw new Error(`Saved. Not sent as a message: ${audit.agent_name} isn't on an Agent Support line yet.`)
  const { data: channelId, error: ce } = await supabase.rpc('chat_support_open', { p_line: lines[0].id, p_agent: audit.profile_id })
  if (ce) throw new Error('Saved. Not sent as a message: ' + ce.message)
  const missed = (audit.readable || []).filter(q => q.value === 'no').map(q => q.label)
  const score = audit.auto_fail ? '0% (auto-fail)' : audit.clean_qa_score == null ? 'n/a' : `${audit.clean_qa_score}%`
  const html = [
    `<p><strong>Live listen audit</strong> · ${esc(audit.campaign === 'open_invoices' ? 'Open Invoices' : 'Web Leads')} · ${esc(score)}</p>`,
    `<p>Hi ${esc(String(audit.agent_name || '').split(' ')[0])}, ${esc(auditorName || 'QA')} listened to one of your calls today.</p>`,
    missed.length ? `<p><strong>To work on:</strong></p><ul>${missed.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : '<p>Nothing missed on this call. Great work!</p>',
    audit.feedback ? `<p><strong>Notes:</strong> ${esc(audit.feedback)}</p>` : '',
    '<p>It\'s also on your scorecard under Quality Feedback. Please open it there and click "I\'ve read this feedback."</p>',
  ].join('')
  const { data: { user } } = await supabase.auth.getUser()
  const { error: me } = await supabase.from('messages').insert({ channel_id: channelId, sender_id: user.id, body: sanitizeHtml(html), requires_ack: false, is_here: false })
  if (me) throw new Error('Saved. Not sent as a message: ' + me.message)
}

// Shown on every OTHER page while listening, so the auditor can keep working elsewhere.
export function LiveListenBar() {
  const L = useListen()
  const loc = useLocation()
  if (!(L.phase === 'listening' || L.phase === 'starting') || loc.pathname === '/live-listen') return null
  return (
    <div style={{ position: 'fixed', right: 18, bottom: 18, zIndex: 900, display: 'flex', alignItems: 'center', gap: 10, background: 'linear-gradient(135deg, #0f1420, #0a1a20)', color: '#eafeff', padding: '10px 12px 10px 14px', borderRadius: 14, boxShadow: '0 0 0 1px rgba(34,227,227,.25), 0 14px 40px -12px rgba(0,0,0,.5)', fontSize: 13 }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: L.phase === 'listening' ? '#e15c4d' : '#9fb4bb' }} />
      <span>{L.phase === 'listening' ? 'Listening to' : 'Connecting to'} <b>{L.target?.name}</b>{L.phase === 'listening' ? ` · ${mmss(L.secs)}` : ''}</span>
      <Link to="/live-listen" style={{ color: '#22e3e3', fontWeight: 600, textDecoration: 'none' }}>Open</Link>
      <button onClick={stopListening} style={{ background: 'var(--failed)', color: '#fff', border: 0, borderRadius: 9, padding: '6px 10px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Stop</button>
    </div>
  )
}

export default function LiveListen() {
  const L = useListen()
  const [agents, setAgents] = useState([])
  const [loadErr, setLoadErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [frozen, setFrozen] = useState(false)
  const [busy, setBusy] = useState(null)
  const [filter, setFilter] = useState('all')   // all | oncall
  const [auditKey, setAuditKey] = useState(0)
  const [sendDm, setSendDm] = useState(true)
  const [dmMsg, setDmMsg] = useState(null)       // { ok, text }
  const [meName, setMeName] = useState('')

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => data?.user && supabase.from('profiles').select('full_name').eq('id', data.user.id).maybeSingle().then(({ data: p }) => setMeName(p?.full_name || '')))
  }, [])

  const loadAgents = useCallback(async () => {
    try {
      const d = await ll('agents')
      const list = (d.agents || []).slice().sort((a, b) => stateOrder(a.state) - stateOrder(b.state) || String(a.name).localeCompare(String(b.name)))
      setAgents(list); setFrozen(!!d.frozen); setBusy(d.busy || null); setLoadErr('')
    } catch (e) { setLoadErr(e.message) } finally { setLoading(false) }
  }, [])

  useEffect(() => { loadAgents() }, [loadAgents])
  // every 5s while nobody is listening (Five9 allows 120 checks a minute); paused while listening
  useEffect(() => {
    if (L.phase === 'starting' || L.phase === 'listening') return undefined
    const t = setInterval(loadAgents, 5000)
    return () => clearInterval(t)
  }, [L.phase, loadAgents])

  const onSaved = useCallback(async (audit) => {
    setDmMsg(null)
    if (!sendDm) return
    try { await sendAuditToAgent(audit, meName); setDmMsg({ ok: true, text: `Sent to ${audit.agent_name}'s direct messages.` }) }
    catch (e) { setDmMsg({ ok: false, text: e.message }) }
  }, [sendDm, meName])

  const live = L.phase === 'listening' || L.phase === 'starting'
  const shown = filter === 'oncall' ? agents.filter(a => ON_CALL.test(a.state)) : agents
  const card = { background: 'var(--card-bg, var(--surface))', border: '1px solid var(--line)', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)' }
  const pill = on => (on ? { borderColor: 'var(--accent)', background: 'var(--accent-bg)', color: 'var(--accent)' } : null)

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">Live Listen</h1>
        <p className="page-sub">Listen to an agent's live Five9 calls and audit what you hear. Listening keeps going if you open another page.</p>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        {/* ---------- agents ---------- */}
        <section style={{ flex: '1 1 330px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="tag-picker">
            <button className="tag-opt" onClick={() => setFilter('all')} style={pill(filter === 'all')}>Everyone signed in</button>
            <button className="tag-opt" onClick={() => setFilter('oncall')} style={pill(filter === 'oncall')}>On a call</button>
          </div>
          <div style={{ ...card, overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '14px 18px 10px', gap: 8 }}>
              <div style={{ fontFamily: 'var(--font-head)', fontWeight: 600, fontSize: 15 }}>{filter === 'oncall' ? 'On a call now' : 'Signed into Five9'}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }} title="Agent states come from Five9 every 5 seconds. While someone is listening the list pauses, because checking Five9 would end the listen.">
                {frozen ? 'Paused while listening ⓘ' : 'From Five9 · every 5s ⓘ'}
              </div>
            </div>
            {loading && <div style={{ padding: '14px 18px', fontSize: 13, color: 'var(--ink-soft)' }}>Loading agents…</div>}
            {loadErr && <div style={{ padding: '14px 18px', fontSize: 13, color: 'var(--failed)' }}>{loadErr}</div>}
            {!loading && !loadErr && !shown.length && (
              <div style={{ padding: '14px 18px', fontSize: 13, color: 'var(--ink-soft)', borderTop: '1px solid var(--line-soft)' }}>
                {filter === 'oncall' ? 'Nobody is on a call right now.' : 'Nobody is signed into Five9.'}
              </div>
            )}
            {shown.map(a => {
              const me = L.target?.username === a.username && live
              const onCall = ON_CALL.test(a.state)
              const blocked = (live && !me) || !!busy
              return (
                <div key={a.username} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px', borderTop: '1px solid var(--line-soft)', background: me ? 'var(--accent-bg)' : 'transparent' }}>
                  <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--needed-bg)', color: 'var(--needed)', display: 'grid', placeItems: 'center', fontWeight: 600, fontSize: 12.5, flex: 'none' }}>{initials(a.name)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{a.name || a.username}</div>
                    <div style={{ fontSize: 12, color: onCall ? 'var(--passed)' : 'var(--ink-soft)', fontWeight: onCall ? 600 : 400 }}>{a.state}{a.reason ? ` · ${a.reason}` : ''}</div>
                  </div>
                  <button
                    className={me ? 'btn' : 'btn btn-cta'}
                    disabled={blocked}
                    title={busy ? `${busy} is listening right now. Only one person can listen at a time.` : onCall ? '' : 'Starts listening now; you\'ll hear their next call as it connects.'}
                    onClick={() => (me ? null : startListening(a))}
                    aria-label={`Listen to ${a.name || a.username}`}
                    style={me ? { background: 'var(--ink)', color: 'var(--cyan)', minHeight: 40 } : { minHeight: 40, opacity: blocked ? 0.45 : 1 }}
                  >
                    {me ? (L.phase === 'starting' ? 'Connecting…' : 'Listening') : 'Listen'}
                  </button>
                </div>
              )
            })}
          </div>
          {busy && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', padding: '0 4px' }}>{busy} is listening right now. Only one person can listen at a time.</div>}
          <div style={{ fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.5, padding: '0 4px' }}>
            Listening is silent: the agent and customer can't hear you. It stays on that agent across calls until you press Stop, even if you open another page.
          </div>
        </section>

        {/* ---------- now listening + audit ---------- */}
        <section style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: 'linear-gradient(135deg, #0f1420, #0a1a20)', color: '#eafeff', borderRadius: 'var(--radius)', padding: '16px 18px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, boxShadow: live ? '0 0 0 1px rgba(34,227,227,.20), 0 14px 40px -12px rgba(34,227,227,.38)' : 'var(--shadow)' }}>
            {L.phase === 'listening' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'rgba(225,92,77,.18)', color: '#ffb3a8', padding: '4px 11px', borderRadius: 999, fontSize: 11.5, fontWeight: 600 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#e15c4d' }} />LIVE
              </div>
            )}
            <div style={{ flex: 1, minWidth: 170 }}>
              <div style={{ fontSize: 11.5, color: '#9fb4bb' }}>{L.phase === 'listening' ? 'Now listening' : L.phase === 'starting' ? 'Connecting to Five9…' : 'Not listening'}</div>
              <div style={{ fontFamily: 'var(--font-head)', fontSize: 18, fontWeight: 600 }}>{live ? L.target?.name : 'Pick an agent to listen to'}</div>
            </div>
            {L.phase === 'listening' && <div style={{ fontFamily: 'var(--font-head)', fontSize: 22, fontWeight: 700, color: '#22e3e3' }}>{mmss(L.secs)}</div>}
            {(live || L.phase === 'error') && (
              <button className="btn" onClick={stopListening} style={{ background: 'var(--failed)', color: '#fff', minHeight: 40 }}>Stop listening</button>
            )}
          </div>
          {L.err && <div style={{ ...card, padding: '12px 16px', borderColor: 'var(--failed)', color: 'var(--failed)', fontSize: 13.5 }}>{L.err}</div>}

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
              <h2 style={{ margin: 0, fontFamily: 'var(--font-head)', fontSize: 18, fontWeight: 600 }}>Live audit{L.target?.name ? ` · ${L.target.name}` : ''}</h2>
              <span style={{ fontSize: 12, color: 'var(--ink-soft)' }} title="Documentation, disposition and calling-window questions are left off: you can't hear them on the call.">Only what you can hear on the call ⓘ</span>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ink-soft)', margin: '4px 0 12px' }}>
              <input type="checkbox" checked={sendDm} onChange={e => setSendDm(e.target.checked)} />
              Also send it to the agent as a direct message in Chat
            </label>
            {dmMsg && <div style={{ fontSize: 13, marginBottom: 10, color: dmMsg.ok ? 'var(--passed)' : 'var(--failed)' }}>{dmMsg.text}</div>}
            <NewAudit
              key={`${L.target?.username || 'none'}-${auditKey}`}
              prefill={{ agent_name: L.target?.name || '', source: 'live_listen', call_date: new Date().toISOString().slice(0, 10) }}
              onSaved={onSaved}
              onDone={() => setAuditKey(k => k + 1)}
            />
          </div>
        </section>
      </div>
    </div>
  )
}
