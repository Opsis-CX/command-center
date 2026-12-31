import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// "Where am I" checklist for new hires (12/30). Reads only their own progress
// (get_my_onboarding_progress) and refreshes when they come back to the page.
const MOCK = ['mock_requested', 'mock_scheduled']
const DONE = ['mock_passed', 'hired']

export default function OnboardingProgress({ onGo }) {
  const [p, setP] = useState(null)
  useEffect(() => {
    let on = true
    const load = () => supabase.rpc('get_my_onboarding_progress').then(({ data, error }) => { if (on && !error) setP(data) }, () => {})
    const back = () => { if (document.visibilityState === 'visible') load() }
    load()
    const t = setInterval(back, 60000)
    document.addEventListener('visibilitychange', back)
    return () => { on = false; clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [])
  if (!p?.ok) return null

  // LSA can wait (Becky 12/30): it doesn't hold up Five9 or the mock call, it adds LSA chat intervals.
  const all = p.certs || [], certs = all.filter(c => !c.later), extra = all.filter(c => c.later && c.status !== 'passed')
  const passed = certs.filter(c => c.status === 'passed').length
  const certsDone = certs.length > 0 && passed === certs.length
  const hired = DONE.includes(p.status)
  const atMock = MOCK.includes(p.status)
  const five9Done = hired || atMock || !!p.five9_sent_at
  const left = certs.filter(c => c.status !== 'passed')

  const steps = [
    { key: 'paper', title: 'Paperwork signed', done: true, text: 'Your Rippling paperwork is done and your login is set up.' },
    { key: 'certs', title: `Finish your certifications${certs.length ? ` (${passed} of ${certs.length})` : ''}`, done: certsDone || hired, go: certsDone ? 'certs' : 'courses',
      text: certsDone ? 'All passed. Nice work!'
        : left.length ? <>Still to do: {left.map((c, i) => <span key={c.name}>{i ? ', ' : ''}<b>{c.name}</b>{c.status === 'failed' ? ' (not passed yet)' : ''}</span>)}. Tap the button below to keep going.</>
        : 'Tap the button below to get started.' },
    ...(extra.length && !certsDone ? [] : extra.map(c => ({ key: c.name, title: `${c.name} (can wait)`, done: false, side: true, text: 'This one doesn’t hold you up. Pass it any time to pick up LSA chat intervals too.' }))),
    { key: 'five9', title: 'Get your Five9 login', done: five9Done,
      text: five9Done ? 'Your Five9 login was emailed to you. Check your inbox (and spam) for it.'
        : "Once your certifications are done, we'll set up your Five9 account and email you the login. Nothing to do yet." },
    { key: 'mock', title: 'Make your mock call', done: hired, go: atMock ? 'mock' : null,
      text: hired ? 'Passed!' : atMock ? <>Dial the mock call line from Five9. Your number and code are on the <b>My mock call</b> tab.{p.mock_last && p.mock_last !== 'scored' ? ' Your last call didn\u2019t finish, so give it another try.' : ''}</>
        : 'A quick 3-minute practice call from Five9. It unlocks after your Five9 login.' },
    { key: 'live', title: "You're live: pick up intervals", done: hired,
      text: hired ? 'Welcome aboard! Your schedule is open.' : 'As soon as you pass your mock call, your schedule opens up.' },
  ]
  const main = steps.filter(s => !s.side), cur = main.findIndex(s => !s.done), current = steps.indexOf(main[cur])

  return (
    <div style={{ background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#bfdbfe, #2b4464)', borderRadius: 12, padding: '14px 16px', marginBottom: 16 }}>
      <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 2 }}>📍 Where you are</div>
      <div style={{ fontSize: 12.5, color: 'light-dark(#64748b, #94a3b8)', marginBottom: 10 }}>
        {cur === -1 ? "You've finished onboarding!" : <>Step {cur + 1} of {main.length}: <b>{main[cur].title}</b></>}
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        {steps.map((s, i) => {
          const now = i === current
          return (
            <div key={s.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: now ? '8px 10px' : '2px 10px', borderRadius: 9, background: now ? 'light-dark(#eff6ff, #1b2a3a)' : 'transparent', border: now ? '1px solid light-dark(#bfdbfe, #2b4464)' : '1px solid transparent', opacity: !s.done && !now ? 0.6 : 1 }}>
              <span style={{ flex: 'none', width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 800, color: '#fff', background: s.done ? '#16A34A' : now ? '#0077B6' : '#94a3b8' }}>{s.done ? '✓' : s.side ? '+' : main.indexOf(s) + 1}</span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>{s.title}</div>
                {(now || s.side || s.key === 'certs' && !s.done) && <div style={{ fontSize: 12.5, marginTop: 2, lineHeight: 1.45 }}>{s.text}</div>}
                {now && s.go && onGo && <button onClick={() => onGo(s.go)} style={{ marginTop: 6, background: '#0077B6', color: '#fff', border: 0, borderRadius: 7, padding: '5px 12px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' }}>{s.go === 'mock' ? 'Open My mock call' : s.go === 'courses' ? (passed ? 'Continue my courses →' : 'Start my courses →') : 'Open My Certifications'}</button>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
