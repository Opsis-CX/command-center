// Two-step login (privacy, 12/18) — OPTIONAL (Brittney 12/18: "Can we make the two step option please?").
// Anyone can turn it on from Profile menu → Settings → Two-step sign-in. Once it's on, sign-in asks
// for the 6-digit code from their authenticator app after the password. No one is forced to set it up.
// Uses Supabase Auth MFA (TOTP). Client portals / CSR portal never reach the gate.
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const linkBtn = { background: 'none', border: 'none', color: 'var(--accent, #2563eb)', cursor: 'pointer', fontSize: 14, padding: 0 }

function CodeForm({ factorId, onVerified, label = 'Continue' }) {
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function verify(e) {
    e?.preventDefault()
    const c = code.replace(/\D/g, '')
    if (c.length !== 6) { setErr('Enter the 6-digit code from your authenticator app.'); return }
    setErr(''); setBusy(true)
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: c })
    setBusy(false)
    if (error) { setErr(/invalid/i.test(error.message || '') ? 'That code didn’t work. Codes change every 30 seconds — try the newest one.' : (error.message || 'Could not verify.')); setCode(''); return }
    onVerified()
  }
  return (
    <form onSubmit={verify}>
      {err && <div className="login-err" style={{ marginBottom: 10 }}>{err}</div>}
      <div className="field">
        <input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={7} autoFocus required />
      </div>
      <button className="login-btn" disabled={busy}>{busy ? 'Checking…' : label}</button>
    </form>
  )
}

// Sign-in gate: only people who turned two-step ON are asked for a code.
export default function TwoStepGate({ session, children }) {
  const [stage, setStage] = useState('checking') // checking | ok | challenge
  const [factorId, setFactorId] = useState(null)
  const uid = session?.user?.id
  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const { data: lvl } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
        if (lvl?.currentLevel === 'aal2' || lvl?.nextLevel !== 'aal2') { if (!dead) setStage('ok'); return }
        const { data: f } = await supabase.auth.mfa.listFactors()
        const verified = (f?.totp || []).find(x => x.status === 'verified')
        if (!dead) { if (verified) { setFactorId(verified.id); setStage('challenge') } else setStage('ok') }
      } catch { if (!dead) setStage('ok') }   // never lock anyone out on a lookup error
    })()
    return () => { dead = true }
  }, [uid])

  if (stage === 'ok') return children
  if (stage === 'checking') return <div className="loading-screen">Loading…</div>
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-brand" style={{ justifyContent: 'center', marginBottom: 8 }}>
          <img src="/opsis-logo.png" alt="Opsis CX" style={{ maxWidth: 220, width: '100%', height: 'auto' }} />
        </div>
        <div style={{ textAlign: 'center', fontWeight: 800, fontSize: 18, margin: '6px 0 4px' }}>Two-step sign-in</div>
        <p style={{ textAlign: 'center', fontSize: 14, color: 'var(--muted, #6b7280)' }}>Open your authenticator app and enter the 6-digit code for Opsis Command Center.</p>
        <CodeForm factorId={factorId} onVerified={() => setStage('ok')} />
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <button type="button" onClick={() => supabase.auth.signOut()} style={linkBtn}>Sign out</button>
        </div>
      </div>
    </div>
  )
}

// Settings pop-up: turn two-step on (scan QR + confirm a code) or off.
export function TwoStepSettings({ onClose }) {
  const [state, setState] = useState('loading') // loading | off | setup | on | done
  const [factor, setFactor] = useState(null)
  const [qr, setQr] = useState(null)
  const [secret, setSecret] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    const { data: f } = await supabase.auth.mfa.listFactors()
    const v = (f?.totp || []).find(x => x.status === 'verified')
    setFactor(v || null); setState(v ? 'on' : 'off')
  }
  useEffect(() => { load().catch(() => setState('off')) }, [])

  async function start() {
    setErr(''); setBusy(true)
    try {
      const { data: f } = await supabase.auth.mfa.listFactors()
      for (const x of (f?.all || []).filter(x => x.status !== 'verified')) await supabase.auth.mfa.unenroll({ factorId: x.id })
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Opsis Command Center ' + new Date().toISOString().slice(0, 10) })
      if (error) throw error
      setFactor({ id: data.id }); setQr(data.totp.qr_code); setSecret(data.totp.secret); setState('setup')
    } catch (e) { setErr(e.message || 'Could not start setup.') }
    setBusy(false)
  }
  async function turnOff() {
    if (!window.confirm('Turn off two-step sign-in? You’ll sign in with just your password again.')) return
    setErr(''); setBusy(true)
    const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
    setBusy(false)
    if (error) { setErr(error.message || 'Could not turn it off.'); return }
    await load()
  }

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal" style={{ width: 420 }}>
        <h3 style={{ marginTop: 0 }}>Two-step sign-in <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--muted, #6b7280)' }}>(optional)</span></h3>
        {err && <div className="login-err" style={{ marginBottom: 12 }}>{err}</div>}
        {state === 'loading' && <p>Loading…</p>}
        {state === 'off' && (<>
          <p className="page-sub" style={{ lineHeight: 1.55 }}>Adds a second step after your password: a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, or similar — free). Even if someone learned your password, they couldn’t get in without your phone.</p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose}>Not now</button>
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={start} disabled={busy}>{busy ? 'Starting…' : 'Turn it on'}</button>
          </div>
        </>)}
        {state === 'setup' && (<>
          <p style={{ fontSize: 14, lineHeight: 1.5 }}><strong>1.</strong> In your authenticator app, tap <strong>+</strong> and scan this code:</p>
          <div style={{ display: 'flex', justifyContent: 'center', background: '#fff', borderRadius: 12, padding: 10, margin: '6px 0 8px' }}>
            <img src={qr} alt="QR code for your authenticator app" style={{ width: 190, height: 190 }} />
          </div>
          <details style={{ fontSize: 12.5, marginBottom: 10 }}>
            <summary style={{ cursor: 'pointer' }}>Can’t scan? Type this key instead</summary>
            <code style={{ wordBreak: 'break-all', display: 'block', marginTop: 6 }}>{secret}</code>
          </details>
          <p style={{ fontSize: 14, lineHeight: 1.5 }}><strong>2.</strong> Enter the 6-digit code it shows:</p>
          <CodeForm factorId={factor.id} label="Finish setup" onVerified={() => setState('done')} />
          <div style={{ textAlign: 'center', marginTop: 10 }}><button type="button" style={linkBtn} onClick={onClose}>Cancel</button></div>
        </>)}
        {state === 'done' && (<>
          <p style={{ lineHeight: 1.55 }}>✅ Two-step sign-in is on. Next time you sign in, you’ll enter your password and then the code from your app.</p>
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={onClose}>Done</button>
        </>)}
        {state === 'on' && (<>
          <p className="page-sub" style={{ lineHeight: 1.55 }}>✅ Two-step sign-in is <strong>on</strong> for your account.</p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn-ghost" style={{ flex: 1 }} onClick={turnOff} disabled={busy}>Turn it off</button>
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={onClose}>Close</button>
          </div>
        </>)}
      </div>
    </div>
  )
}
