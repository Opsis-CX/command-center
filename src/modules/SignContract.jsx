// ============================================================
// SIGN A CONTRACT: public page /sign/:token (Becky 12/26). No login: the emailed link is the key.
// Everything goes through the contract-sign edge function. Read it, draw or type a signature, agree, sign.
// ============================================================
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { renderContractBody } from './FinanceContracts'

const OVER = {
  unknown: ['This link isn’t active', 'It may have been replaced by a newer email. Check your inbox for the latest one, or contact us below.'],
  canceled: ['This request was canceled', 'There’s nothing you need to do.'],
  declined: ['This agreement wasn’t signed', 'Someone chose not to sign it. We’ll be in touch.'],
  expired: ['This link has expired', 'Contact us below and we’ll send a new one.'],
}
async function call(body) {
  const { data, error } = await supabase.functions.invoke('contract-sign', { body })
  if (!error) return data
  let msg = 'Something went wrong. Please try again.'
  try { msg = (await error.context.json()).error || msg } catch { /* keep the plain message */ }
  throw new Error(msg)
}

function Pad({ onChange }) {
  const ref = useRef(null), drawing = useRef(false), used = useRef(false)
  useEffect(() => { const c = ref.current, r = c.getBoundingClientRect(), k = window.devicePixelRatio > 1 ? 2 : 1; c.width = r.width * k; c.height = r.height * k; const x = c.getContext('2d'); x.scale(k, k); x.lineWidth = 2.4; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#0a2a5e' }, [])
  const at = (e) => { const r = ref.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const down = (e) => { e.preventDefault(); ref.current.setPointerCapture(e.pointerId); drawing.current = true; const x = ref.current.getContext('2d'); x.beginPath(); x.moveTo(...at(e)) }
  const move = (e) => { if (!drawing.current) return; const x = ref.current.getContext('2d'); x.lineTo(...at(e)); x.stroke(); used.current = true }
  const up = () => { if (!drawing.current) return; drawing.current = false; if (used.current) onChange(ref.current.toDataURL('image/png')) }
  const clear = () => { const c = ref.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); used.current = false; onChange(null) }
  return (<div>
    <canvas ref={ref} aria-label="Draw your signature here" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ width: '100%', height: 150, background: '#fff', border: '1px solid var(--line)', borderRadius: 8, touchAction: 'none', display: 'block', cursor: 'crosshair' }} />
    <button type="button" className="btn btn-ghost" style={{ marginTop: 6, fontSize: 13 }} onClick={clear}>Clear</button>
  </div>)
}

export default function SignContract() {
  const { token } = useParams()
  const [info, setInfo] = useState(null)
  const [mode, setMode] = useState('type')
  const [f, setF] = useState({ name: '', title: '' })
  const [png, setPng] = useState(null)
  const [consent, setConsent] = useState(false)
  const [no, setNo] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    document.title = 'Sign an agreement | Opsis CX'
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex'; document.head.appendChild(m)
    call({ action: 'view', token }).then(d => { setInfo(d); setF({ name: d.name || '', title: '' }) }).catch(() => setInfo({ state: 'error' }))
    return () => m.remove()
  }, [token])
  async function send(body, next) {
    setErr(''); setBusy(true)
    try { const d = await call({ token, ...body }); if (next) next(d) } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  function sign() {
    if (f.name.trim().length < 2) return setErr('Type your full name.')
    if (mode === 'draw' && !png) return setErr('Draw your signature, or choose Type.')
    if (!consent) return setErr('Check the box to agree to sign electronically.')
    send({ action: 'sign', name: f.name.trim(), title: f.title.trim(), signature: mode === 'draw' ? png : null, consent: true }, d => { setInfo({ ...info, state: d.state }); window.scrollTo(0, 0) })
  }
  const decline = () => send({ action: 'decline', reason: no.trim() }, () => { setInfo({ state: 'declined_me' }); window.scrollTo(0, 0) })
  const download = () => send({ action: 'download' }, d => { window.location.href = d.url })

  const st = info?.state, over = OVER[st]
  return (
    <div style={{ minHeight: '100vh', background: 'var(--canvas)', padding: '28px 16px' }}>
      <div style={{ maxWidth: 800, margin: '0 auto' }}>
        <img src="/opsis-logo.png" alt="Opsis CX" style={{ height: 40, marginBottom: 18 }} />
        {!info && <p className="page-sub">Loading…</p>}
        {st === 'error' && <div className="card"><h1 className="page-title" style={{ fontSize: 21 }}>We couldn’t open this page</h1><p className="page-sub">Check your connection, then refresh.</p></div>}
        {over && <div className="card"><h1 className="page-title" style={{ fontSize: 21 }}>{over[0]}</h1><p className="page-sub">{over[1]}</p></div>}
        {st === 'declined_me' && <div className="card"><h1 className="page-title" style={{ fontSize: 21 }}>You chose not to sign</h1><p className="page-sub">We’ve let the team know. Nothing was signed.</p></div>}
        {(st === 'signed' || st === 'completed') && <div className="card" style={{ marginBottom: 16 }}>
          <h1 className="page-title" style={{ fontSize: 21 }}>{st === 'completed' ? 'All signed' : 'Thank you. You’ve signed.'}</h1>
          <p className="page-sub">{st === 'completed' ? 'We’ve emailed everyone a signed copy.' : 'We’ll email you the finished copy once the other person has signed.'}</p>
          {st === 'completed' && <button className="btn btn-primary" onClick={download} disabled={busy}>Download the signed copy</button>}
          {err && <div className="login-err" role="alert">{err}</div>}
        </div>}
        {st === 'ready' && <><h1 className="page-title" style={{ fontSize: 23 }}>{info.title}</h1>
          <p className="page-sub">Read the agreement, then sign at the bottom. This link is for {info.name}.</p>
          {info.message && <div className="card" style={{ marginBottom: 14, whiteSpace: 'pre-wrap' }}>{info.message}</div>}</>}
        {info?.body && <div className="card" style={{ background: '#fff', color: '#111', fontFamily: "Georgia, 'Times New Roman', serif", fontSize: 16, lineHeight: 1.6, padding: 'clamp(18px, 5vw, 44px)', overflowWrap: 'anywhere' }} dangerouslySetInnerHTML={{ __html: renderContractBody(info.body) }} />}
        {st === 'ready' && <div className="card" style={{ marginTop: 16 }}>
          <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>Your signature</h2>
          <div className="field"><label htmlFor="sg-name">Full name</label><input id="sg-name" autoComplete="name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} maxLength={120} /></div>
          <div className="field"><label htmlFor="sg-title">Job title (optional)</label><input id="sg-title" autoComplete="organization-title" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={120} /></div>
          <div role="group" aria-label="How to sign" style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            {[['type', 'Type'], ['draw', 'Draw']].map(([k, l]) => <button key={k} type="button" className={mode === k ? 'btn btn-primary' : 'btn btn-ghost'} aria-pressed={mode === k} onClick={() => { setMode(k); setPng(null) }}>{l}</button>)}
          </div>
          {mode === 'type' ? <div style={{ background: '#fff', color: '#0a2a5e', border: '1px solid var(--line)', borderRadius: 8, padding: '22px 18px', fontFamily: "Georgia, 'Times New Roman', serif", fontStyle: 'italic', fontSize: 30, minHeight: 84, overflowWrap: 'anywhere' }}>{f.name}</div> : <Pad onChange={setPng} />}
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', margin: '16px 0', fontSize: 14.5, lineHeight: 1.5 }}>
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} style={{ marginTop: 4 }} />
            <span>I’ve read this agreement and I’m allowed to sign it. I agree to use electronic records and signatures, and I understand my electronic signature counts the same as one on paper. I can ask for a paper copy instead.</span></label>
          {err && <div className="login-err" role="alert">{err}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={sign} disabled={busy}>{busy && no === null ? 'Signing…' : 'Sign the agreement'}</button>
            {no === null && <button className="btn btn-ghost" onClick={() => setNo('')} disabled={busy}>I don’t want to sign</button>}
          </div>
          {no !== null && <div style={{ borderTop: '1px solid var(--line)', marginTop: 14, paddingTop: 12 }}>
            <div className="field"><label htmlFor="sg-no">What would need to change? (optional)</label><textarea id="sg-no" rows={3} value={no} onChange={e => setNo(e.target.value)} maxLength={1000} style={{ width: '100%' }} /></div>
            <button className="btn btn-primary" onClick={decline} disabled={busy}>Don’t sign</button> <button className="btn btn-ghost" onClick={() => setNo(null)} disabled={busy}>Go back</button></div>}
        </div>}
        <p style={{ marginTop: 24, fontSize: 13, color: 'var(--ink-faint)', textAlign: 'center' }}>Questions? hello@opsiscx.com or 656-234-8009</p>
      </div>
    </div>)
}
