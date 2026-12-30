import React, { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { money, fmtDate, StatusBadge, Toast, panel } from './financeBits'

// ============================================================
// MILEAGE (Becky 12/30) — press Start when you leave and End when you arrive.
// Only the points where a button is pressed are recorded; the page doesn't follow anyone while they drive.
// The drive-tracker function works out the driving miles, so there is no box to type miles into.
// ============================================================

const LOC_ERR = {
  1: 'Location is blocked for this site. Allow location for Command Center in your phone or browser settings, then try again.',
  2: 'Your phone could not find your location. Step outside or turn on Wi-Fi, then try again.',
  3: 'Finding your location took too long. Try again.',
}
const locate = () => new Promise((ok, no) => {
  if (!navigator.geolocation) return no(new Error('This browser can’t share a location. Open Command Center on your phone.'))
  navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
    e => no(new Error(LOC_ERR[e.code] || 'Could not get your location. Try again.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 })
})
const time = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
export const routeText = (d) => (d.points || []).map(p => p.label).join(' → ')

export default function Mileage() {
  const { user } = useAuth()
  const uid = user?.id
  const [drives, setDrives] = useState(null)
  const [subs, setSubs] = useState({})
  const [purpose, setPurpose] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [toast, setToast] = useState('')
  const timer = useRef(null)
  const flash = (t) => { setToast(t); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(''), 4000) }

  const load = useCallback(async () => {
    if (!uid) return
    const { data, error } = await supabase.from('mileage_drives').select('*').eq('profile_id', uid).neq('status', 'cancelled').order('started_at', { ascending: false }).limit(200)
    if (error) { setErr('Could not load your drives. Refresh the page.'); setDrives([]); return }
    setDrives(data || [])
    const ids = [...new Set((data || []).map(d => d.submission_id).filter(Boolean))]
    if (ids.length) {
      const { data: s } = await supabase.from('finance_submissions').select('id,status').in('id', ids)
      setSubs(Object.fromEntries((s || []).map(x => [x.id, x.status])))
    }
  }, [uid])
  useEffect(() => { load() }, [load])

  async function act(action, extra = {}) {
    setErr(''); setBusy(action)
    try {
      const loc = ['start', 'stop', 'end'].includes(action) ? await locate() : {}
      const { data, error } = await supabase.functions.invoke('drive-tracker', { body: { action, ...loc, ...extra } })
      if (error) throw new Error('Could not reach Command Center. Check your signal and try again.')
      if (data?.error) throw new Error(data.error)
      if (action === 'start') { setPurpose(''); flash('Drive started. Press End drive when you arrive.') }
      if (action === 'stop') flash('Stop added.')
      if (action === 'cancel') flash('Drive cancelled.')
      if (action === 'end' || action === 'retry') flash(data.drive.status === 'ended' ? `${data.drive.miles} miles, ${money(data.drive.amount)}` : 'Drive saved. The miles are still being worked out.')
    } catch (e) { setErr(e.message) }
    await load(); setBusy('')
  }
  async function send() {
    setErr(''); setBusy('send')
    const { error } = await supabase.rpc('mileage_send')
    if (error) setErr(error.message); else flash('Sent for reimbursement. The owners have been notified.')
    await load(); setBusy('')
  }

  if (!drives) return <p className="page-sub">Loading…</p>
  const active = drives.find(d => d.status === 'active')
  const past = drives.filter(d => d.status !== 'active')
  const unsent = past.filter(d => d.status === 'ended' && !d.submission_id && Number(d.amount) > 0)
  const sum = (k) => unsent.reduce((s, d) => s + Number(d[k]), 0)
  const big = { width: '100%', padding: '16px', fontSize: 17, fontWeight: 700, justifyContent: 'center' }

  return (
    <div style={{ maxWidth: 640 }}>
      <h1 className="page-title">Mileage</h1>
      <p className="page-sub">Press Start drive when you leave and End drive when you arrive. A drive that isn’t started and ended here can’t be paid.</p>
      {err && <div className="login-err" role="alert" style={{ marginBottom: 14 }}>{err}</div>}

      <div style={{ ...panel, marginBottom: 20 }}>
        {active ? <>
          <div style={{ fontWeight: 700, fontSize: 17 }}>Drive running since {time(active.started_at)}</div>
          <p className="page-sub" style={{ margin: '4px 0 12px' }}>{active.purpose}</p>
          {active.points.map((p, i) => <div key={i} style={{ fontSize: 13.5, marginBottom: 4 }}><b>{p.kind === 'start' ? 'Start' : `Stop ${i}`}</b> {time(p.at)} · {p.label}</div>)}
          <button className="btn btn-primary" style={{ ...big, marginTop: 12 }} disabled={!!busy} onClick={() => act('end')}>{busy === 'end' ? 'Finding your location…' : 'End drive'}</button>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => act('stop')}>{busy === 'stop' ? 'Finding your location…' : 'Add a stop here'}</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => act('cancel')}>Cancel this drive</button>
          </div>
          <div className="hint" style={{ marginTop: 10 }}>Round trip? Add a stop when you get there, then end the drive when you’re back. You can close this page while you drive.</div>
        </> : <>
          <div className="field"><label htmlFor="ml-purpose">What is this drive for? *</label>
            <input id="ml-purpose" value={purpose} maxLength={200} onChange={e => setPurpose(e.target.value)} placeholder="e.g. Tampa Chamber networking event" /></div>
          <button className="btn btn-primary" style={big} disabled={!!busy || !purpose.trim()} onClick={() => act('start', { purpose })}>{busy === 'start' ? 'Finding your location…' : 'Start drive'}</button>
          <div className="hint" style={{ marginTop: 10 }}>Your location is saved only when you press a button here. Miles are the driving distance between those points.</div>
        </>}
      </div>

      {unsent.length > 0 && <div style={{ ...panel, marginBottom: 20 }}>
        <div style={{ fontWeight: 700 }}>{unsent.length} {unsent.length === 1 ? 'drive' : 'drives'} not sent yet: {sum('miles').toFixed(1)} miles, {money(sum('amount'))}</div>
        <button className="btn btn-primary" style={{ marginTop: 10 }} disabled={!!busy} onClick={send}>{busy === 'send' ? 'Sending…' : 'Send for reimbursement'}</button>
      </div>}

      <h2 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 12px' }}>My drives</h2>
      {past.length === 0 && <p className="page-sub">No drives yet.</p>}
      {past.map(d => (
        <div key={d.id} style={{ ...panel, marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{d.purpose}</div>
              <div className="page-sub" style={{ margin: '2px 0 0' }}>{fmtDate(d.drive_date)} · {routeText(d)}</div>
              {d.status === 'ended' && <div style={{ fontSize: 13.5, marginTop: 4 }}>{d.miles} miles × ${Number(d.rate)} = <b>{money(d.amount)}</b></div>}
            </div>
            <div style={{ flexShrink: 0 }}>{d.status === 'missed' ? <span className="badge failed">Never ended</span> : d.status === 'needs_miles' ? <span className="badge needed">Miles pending</span>
              : d.submission_id ? <StatusBadge status={subs[d.submission_id] || 'received'} /> : <span className="badge needed">Not sent</span>}</div>
          </div>
          {d.status === 'needs_miles' && <button className="btn btn-ghost" style={{ marginTop: 8, fontSize: 12.5 }} disabled={!!busy} onClick={() => act('retry', { id: d.id })}>Work out the miles again</button>}
        </div>
      ))}
      <p className="hint">Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors</p>
      <Toast text={toast} />
    </div>
  )
}
