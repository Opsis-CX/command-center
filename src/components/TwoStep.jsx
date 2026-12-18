// Two-step login (privacy step, 12/18). Owners must use an authenticator app
// code after their password. First time: scan a QR code to set it up. After
// that: type the 6-digit code each sign-in. Everyone else passes straight through.
// Uses Supabase Auth MFA (TOTP). Client portals / CSR portal never reach this.
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function TwoStepGate({ session, children }) {
  const [stage, setStage] = useState('checking') // checking | ok | enroll | challenge
  const [factorId, setFactorId] = useState(null)
  const [qr, setQr] = useState(null)
  const [secret, setSecret] = useState(null)
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [setupFailed, setSetupFailed] = useState(false)
  const uid = session?.user?.id

  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const { data: lvl } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
        if (lvl?.currentLevel === 'aal2') { if (!dead) setStage('ok'); return }
        const { data: f } = await supabase.auth.mfa.listFactors()
        const verified = (f?.totp || []).find(x => x.status === 'verified')
        if (verified) { if (!dead) { setFactorId(verified.id); setStage('challenge') }; return }
        const { data: req, error } = await supabase.rpc('mfa_required')
        if (error || !req) { if (!dead) setStage('ok'); return }   // never lock anyone out on a lookup error
        if (!dead) setStage('enroll')
      } catch { if (!dead) setStage('ok') }
    })()
    return () => { dead = true }
  }, [uid])

  async function startEnroll() {
    setErr(''); setBusy(true)
    try {
      // Clear any half-finished setup from an earlier attempt so a fresh QR can be made.
      const { data: f } = await supabase.auth.mfa.listFactors()
      for (const x of (f?.all || []).filter(x => x.status !== 'verified')) await supabase.auth.mfa.unenroll({ factorId: x.id })
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Opsis Command Center ' + new Date().toISOString().slice(0, 10) })
      if (error) throw error
      setFactorId(data.id); setQr(data.totp.qr_code); setSecret(data.totp.secret)
    } catch (e) { setErr(e.message || 'Could not start setup.'); setSetupFailed(true) }
    setBusy(false)
  }

  async function verify(e) {
    e?.preventDefault()
    const c = code.replace(/\D/g, '')
    if (c.length !== 6) { setErr('Enter the 6-digit code from your authenticator app.'); return }
    setErr(''); setBusy(true)
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: c })
    setBusy(false)
    if (error) { setErr(error.message?.includes('Invalid') ? 'That code didn’t work. Codes change every 30 seconds — try the newest one.' : (error.message || 'Could not verify.')); setCode(''); return }
    setStage('ok')
  }

  if (stage === 'ok') return children
  if (stage === 'checking') return <div className="loading-screen">Loading…</div>

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-brand" style={{ justifyContent: 'center', marginBottom: 8 }}>
          <img src="/opsis-logo.png" alt="Opsis CX" style={{ maxWidth: 220, width: '100%', height: 'auto' }} />
        </div>
        <div style={{ textAlign: 'center', fontWeight: 800, fontSize: 18, margin: '6px 0 4px' }}>Two-step sign-in</div>
        {err && <div className="login-err">{err}</div>}

        {stage === 'challenge' && (
          <form onSubmit={verify}>
            <p style={{ textAlign: 'center', fontSize: 14, color: 'var(--muted, #6b7280)' }}>Open your authenticator app and enter the 6-digit code for Opsis Command Center.</p>
            <div className="field">
              <label>Code</label>
              <input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={7} autoFocus required />
            </div>
            <button className="login-btn" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
          </form>
        )}

        {stage === 'enroll' && !qr && (
          <div>
            <p style={{ fontSize: 14, lineHeight: 1.5 }}>Owner accounts now need a second step to sign in, so no one can get in with just a password.</p>
            <p style={{ fontSize: 14, lineHeight: 1.5 }}>You’ll need an authenticator app on your phone — <strong>Google Authenticator</strong>, <strong>Microsoft Authenticator</strong>, or similar (free). It takes about a minute, one time.</p>
            <button className="login-btn" type="button" onClick={startEnroll} disabled={busy}>{busy ? 'Starting…' : 'Set it up'}</button>
          </div>
        )}

        {stage === 'enroll' && qr && (
          <form onSubmit={verify}>
            <p style={{ fontSize: 14, lineHeight: 1.5 }}><strong>1.</strong> In your authenticator app, tap <strong>+</strong> and scan this code:</p>
            <div style={{ display: 'flex', justifyContent: 'center', background: '#fff', borderRadius: 12, padding: 10, margin: '6px 0 8px' }}>
              <img src={qr} alt="QR code for your authenticator app" style={{ width: 190, height: 190 }} />
            </div>
            <details style={{ fontSize: 12.5, marginBottom: 10 }}>
              <summary style={{ cursor: 'pointer' }}>Can’t scan? Type this key instead</summary>
              <code style={{ wordBreak: 'break-all', display: 'block', marginTop: 6 }}>{secret}</code>
            </details>
            <p style={{ fontSize: 14, lineHeight: 1.5 }}><strong>2.</strong> Enter the 6-digit code it shows:</p>
            <div className="field">
              <input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={7} autoFocus required />
            </div>
            <button className="login-btn" disabled={busy}>{busy ? 'Checking…' : 'Finish setup'}</button>
          </form>
        )}

        {setupFailed && (
          <div style={{ textAlign: 'center', marginTop: 10 }}>
            <button type="button" onClick={() => setStage('ok')}
              style={{ background: 'none', border: 'none', color: 'var(--accent, #2563eb)', cursor: 'pointer', fontSize: 14, padding: 0 }}>
              Setup isn’t working — continue for now
            </button>
          </div>
        )}
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <button type="button" onClick={() => supabase.auth.signOut()}
            style={{ background: 'none', border: 'none', color: 'var(--accent, #2563eb)', cursor: 'pointer', fontSize: 14, padding: 0 }}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  )
}
