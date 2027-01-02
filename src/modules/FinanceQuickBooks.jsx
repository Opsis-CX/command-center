import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { panel } from './financeBits'

// ============================================================
// QUICKBOOKS (Finance → Settings; 1/1/27, Becky)
// Signs Command Center in to QuickBooks Online (edge function qbo-connect). Read-only for now: it only reads the
// company name. Keys are added by an admin in Supabase and never shown here.
// ============================================================
const RETURNED = { connected: 'QuickBooks is connected.', cancelled: 'QuickBooks sign-in was canceled. Nothing changed.', expired: 'That sign-in took too long. Click Connect QuickBooks again.', error: 'QuickBooks couldn’t connect. Try again.' }
const when = t => t ? new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' : ''

async function call(action) {
  const { data, error } = await supabase.functions.invoke('qbo-connect', { body: { action } })
  if (error) { let m = 'Something went wrong.'; try { const j = await error.context.json(); if (j?.error) m = j.error } catch { /* not json */ } throw new Error(m) }
  return data
}

export default function FinanceQuickBooks({ flash }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [ret] = useState(() => RETURNED[new URLSearchParams(window.location.search).get('quickbooks')] || '')
  const load = useCallback(() => call('status').then(x => { setD(x); setErr('') }, e => setErr(e.message)), [])
  useEffect(() => { load() }, [load])
  async function run(action, done) {
    setBusy(action); setErr('')
    try { const r = await call(action); if (r.url) { window.location.assign(r.url); return } flash(done) } catch (e) { setErr(e.message) }
    await load(); setBusy('')
  }
  const c = d?.connection
  return (
    <div style={{ ...panel, marginBottom: 20 }}>
      <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px' }}>QuickBooks {d && <span className={'badge ' + (c && !c.last_error ? 'passed' : 'needed')} style={{ marginLeft: 8 }}>{c ? (c.last_error ? 'Needs attention' : 'Connected') : 'Not connected'}</span>}</h2>
      <p className="page-sub" style={{ margin: '0 0 12px', maxWidth: 680 }}>Invoices and payments are in QuickBooks. This connects Command Center to it. For now it only checks the connection and doesn’t create or change anything in QuickBooks.</p>
      {ret && !err && <p role="status" style={{ margin: '0 0 12px', fontWeight: 600 }}>{ret}</p>}
      {err && <div className="login-err" role="alert">{err}</div>}
      {!d && !err && <p className="page-sub">Loading…</p>}
      {c && <p style={{ margin: '0 0 12px' }}><b>{c.company_name}</b>{d.sandbox ? ' (test company)' : ''}<br /><span className="page-sub">Connected {when(c.connected_at)} · Last checked {when(c.last_ok_at)}</span>{c.last_error && <><br /><span style={{ color: '#B91C1C' }}>{c.last_error}</span></>}</p>}
      {d && !d.ready && <p className="page-sub" style={{ margin: '0 0 12px' }}>Waiting for the Intuit keys. Once they’re added in Supabase, the Connect button works.</p>}
      {d && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {(!c || c.last_error) && <button className="btn btn-primary" disabled={!!busy || !d.ready} onClick={() => run('start')}>{busy === 'start' ? 'Opening QuickBooks…' : 'Connect QuickBooks'}</button>}
        {c && <button className="btn btn-ghost" disabled={!!busy} onClick={() => run('test', 'QuickBooks is working.')}>{busy === 'test' ? 'Checking…' : 'Check connection'}</button>}
        {c && <button className="btn btn-ghost" disabled={!!busy} onClick={() => { if (window.confirm('Disconnect QuickBooks? Your invoices stay in QuickBooks. You can connect again any time.')) run('disconnect', 'QuickBooks is disconnected.') }}>Disconnect</button>}
      </div>}
    </div>
  )
}
