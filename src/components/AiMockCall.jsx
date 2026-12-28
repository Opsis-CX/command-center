import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// AI mock call (Becky + Bre, 2026-12-28). Two pieces:
//  - AiMockCall: what the candidate sees on their mock call tab
//  - AiMockResults: the score + transcript on the hiring board
// Backend: get_my_mock_application().ai, mock_ai_calls, edge function mock-call-voice.

const card = { background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#e5e7eb, #2a3439)', borderRadius: 14, padding: 20, marginBottom: 16 }
const soft = { color: 'light-dark(#6b7280, #9fb4bb)' }
const big = { fontSize: 26, fontWeight: 800, letterSpacing: '.04em' }
const phoneText = p => String(p || '').replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')

export function AiMockCall({ ai, name }) {
  const [last, setLast] = useState(ai.last_status)
  const [finished, setFinished] = useState(false)
  // Watch for the result while the tab is open.
  useEffect(() => {
    if (finished) return
    const t = setInterval(async () => {
      const { data, error } = await supabase.rpc('get_my_mock_application')
      if (error || !data) return
      if (!data.ok) setFinished(true)
      else setLast(data.ai?.last_status || null)
    }, 10000)
    return () => clearInterval(t)
  }, [finished])

  if (finished) {
    return (
      <div style={card}>
        <h2 style={{ marginTop: 0 }}>Your mock call is scored</h2>
        <p>We emailed you the result. If you passed, reload this page to open the rest of Command Center.</p>
        <button onClick={() => window.location.assign('/')} style={{ background: '#0077B6', color: '#fff', border: 0, padding: '10px 18px', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>Reload</button>
      </div>
    )
  }
  return (
    <div>
      <div style={card}>
        <h2 style={{ marginTop: 0, marginBottom: 4 }}>Make your mock call</h2>
        <p style={{ ...soft, marginTop: 0 }}>Hi {name || 'there'}. You can do this any time, no appointment needed. It takes about 3 minutes.</p>
        <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap', margin: '16px 0 4px' }}>
          <div><div style={{ ...soft, fontSize: 13 }}>Number to dial</div><div style={big}>{phoneText(ai.phone)}</div></div>
          <div><div style={{ ...soft, fontSize: 13 }}>Your code</div><div style={big}>{ai.code}</div></div>
        </div>
      </div>
      {last === 'incomplete' && <div style={{ ...card, borderColor: '#d97706' }}><b>Your last call didn’t finish.</b> It doesn’t count against you. Please call again.</div>}
      {last === 'scoring' && <div style={card}><b>Scoring your call…</b> This takes about a minute.</div>}
      {last === 'error' && <div style={card}><b>We have your call.</b> Our team is reviewing it and will email you.</div>}
      <div style={card}>
        <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.8 }}>
          <li>Put on your headset and log in to Five9.</li>
          <li>Start a manual call and choose the <b>Opsis CX Mock Call</b> campaign.</li>
          <li>Dial the number above. A script opens in Five9 to help you.</li>
          <li>Type your code on the Five9 keypad, then press <b>#</b>.</li>
          <li>Dana, a practice customer who asked for help with a garage door, picks up. Introduce yourself, find out what’s wrong, confirm the customer’s details and offer an appointment.</li>
          <li>Say goodbye, end the call and choose the <b>Test Call</b> disposition.</li>
        </ol>
        <p style={{ ...soft, marginBottom: 0 }}>The call is transcribed and scored. Trouble with Five9? Email <a href="mailto:onboarding@opsiscx.com">onboarding@opsiscx.com</a>.</p>
      </div>
    </div>
  )
}

const LABEL = { code: 'On the line', talking: 'On the call now', scoring: 'Scoring', scored: 'Scored', incomplete: 'Did not finish', error: 'Needs a person to review' }

export function AiMockResults({ applicationId }) {
  const [calls, setCalls] = useState([])
  useEffect(() => {
    let active = true
    setCalls([])
    supabase.from('mock_ai_calls').select('id, status, score, breakdown, summary, result, transcript, started_at')
      .eq('application_id', applicationId).order('started_at', { ascending: false })
      .then(({ data }) => { if (active) setCalls(data || []) })
    return () => { active = false }
  }, [applicationId])
  if (!calls.length) return null
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>AI mock call</div>
      {calls.map(c => (
        <details key={c.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', marginBottom: 8, fontSize: 12.5, lineHeight: 1.5 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            {c.score != null ? `${c.score}/100 · ` : ''}{c.result === 'pass' ? 'Passed' : c.result === 'fail' ? 'Did not pass' : LABEL[c.status]} · {new Date(c.started_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          </summary>
          {c.summary && <p style={{ margin: '8px 0' }}>{c.summary}</p>}
          {(c.breakdown || []).map(b => (
            <div key={b.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, color: 'var(--ink-soft)' }}>
              <span>{b.label}</span><b style={{ whiteSpace: 'nowrap' }}>{b.points}/{b.max}</b>
            </div>
          ))}
          <div style={{ marginTop: 10 }}>
            {(c.transcript || []).map((t, i) => <div key={i}><b>{t.r === 'agent' ? 'Candidate' : 'AI customer'}:</b> {t.t}</div>)}
          </div>
        </details>
      ))}
    </div>
  )
}
