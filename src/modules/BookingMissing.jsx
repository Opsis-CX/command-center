import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { openRecording } from '../lib/recordingLink'

// ============================================================
// BOOKED, NOT IN ACUMATICA (Becky 12/8/2026)
// Daily follow-up list for Sarah: Broccoli calls marked BOOKED and online bookings with
// no Acumatica opportunity for the same phone (and brand), created any time on or after
// the booking date. When it was entered doesn't matter, only that it's in the system.
// Only brands whose Acumatica data covers the booking date are checked (not PDQ / Dan's).
// DB: rpc booking_missing(p_from, p_to, p_source), booking_followup_set(call_id, status, note),
//     table booking_followups. Rows drop off once a matching opportunity is loaded.
// ============================================================

const STATUS = {
  entered: 'Entered, waiting for next Acumatica load',
  not_real: 'Not a real booking',
  duplicate: 'Duplicate',
}

const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return ymd(d) }
const fdt = (s) => s ? new Date(s).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'
const fphone = (p) => p && p.length === 10 ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : (p || 'No phone')
// 12/28 (Sarah): say which form the booking came from and which inbox its email went to.
// "(GarageCo booking)" locations = GarageCo's central booking form, the one our agents use (emails say
// "GarageCo ... Booked" or "Affiliate ... Booked"). Everything else online was booked by the customer.
const isForm = (r) => r.source === 'web_lead' && /GarageCo booking/.test(r.location || '')
const srcLabel = (r) => r.source !== 'web_lead' ? 'Broccoli'
  : isForm(r) ? 'GarageCo booking form'
  : /Google/.test(r.outcome || '') ? 'Customer booked on Google' : 'Customer booked on brand website'
// Read from the booking emails themselves, 12/28/2026. The data doesn't say repair or new door, so both are listed.
const FORM_INBOX = {
  'Cedar Park': 'Repair: residentialservice@cedarparkgaragedoors.com. New door: webleads@cedarparkgaragedoors.com',
  Cunningham: 'webleads@cunninghamdoor.com',
  Genson: 'New door: sales@gensondoor.com and webleads@gensondoor.com',
  TVG: 'webleads@tvgielgaragedoors.com',
  Quality: 'dispatch@qualitydoorpro.com, Jennifer Hackette and Lisa Roth',
  Apple: "The location's web leads inbox (example: webleads-williamsburg@appledoor.com)",
  Cheney: "The location's web leads inbox (example: webleads-wichita@cheneydoor.com)",
}
const inbox = (r) => isForm(r) ? (FORM_INBOX[r.brand] || 'Not confirmed') : ''

const th = { textAlign: 'left', padding: '8px 10px', fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600, whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)' }
const td = { padding: '8px 10px', borderBottom: '1px solid var(--line)', fontSize: 13.5, verticalAlign: 'top' }

function csvCell(v) {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

export default function BookingMissing({ refreshKey }) {
  const [range, setRange] = useState(() => ({ from: yesterday(), to: yesterday() }))
  const [src, setSrc] = useState('')        // '' = both
  const [show, setShow] = useState('open')  // 'open' | 'all'
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [saving, setSaving] = useState({})
  const [notes, setNotes] = useState({})
  const [expanded, setExpanded] = useState({})

  const load = async () => {
    setErr(null)
    const { data, error } = await supabase.rpc('booking_missing', { p_from: range.from || null, p_to: range.to || null, p_source: src || null })
    if (error) setErr('Couldn\'t load the list. ' + error.message)
    else setData(data)
  }
  useEffect(() => { load() }, [range.from, range.to, src, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => (data?.rows || []).filter(r => show === 'all' || !r.status), [data, show])
  const openCount = (data?.rows || []).filter(r => !r.status).length
  const total = (data?.rows || []).length

  const setStatus = async (r, status) => {
    setSaving(s => ({ ...s, [r.call_id]: true }))
    const note = notes[r.call_id] ?? r.note ?? ''
    const { error } = await supabase.rpc('booking_followup_set', { p_call_id: r.call_id, p_status: status || null, p_note: note })
    setSaving(s => ({ ...s, [r.call_id]: false }))
    if (error) { setErr('Couldn\'t save. ' + error.message); return }
    load()
  }

  const download = () => {
    const head = ['Brand', 'Location', 'Source', 'Booking email went to', 'Booked at', 'Customer', 'Phone', 'Job', 'Follow-up', 'Note', 'Summary']
    const lines = [head.join(',')].concat(rows.map(r => [
      r.brand, r.location, srcLabel(r), inbox(r), fdt(r.started_at), r.customer_name, fphone(r.phone10),
      r.call_reason || r.reason || '', r.status ? STATUS[r.status] : '', r.note || '', r.summary || '',
    ].map(csvCell).join(',')))
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `Booked not in Acumatica ${range.from || 'all'}${range.to && range.to !== range.from ? ' to ' + range.to : ''}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="card" style={{ marginBottom: 16 }} id="booked-not-in-acumatica">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>3. Booked, not in Acumatica</h2>
          {data && <span style={{ fontSize: 13, color: openCount ? '#b42318' : 'var(--ink-soft)', fontWeight: 600 }}>{openCount} to follow up</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flexWrap: 'wrap' }}>
          {/* 12/9 (Becky): source picker hidden — Broccoli calls only until Rob asks for online booking */}
          From <input type="date" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} />
          To <input type="date" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} />
          <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={() => setRange({ from: yesterday(), to: yesterday() })}>Yesterday</button>
          <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={download} disabled={!rows.length}>Download</button>
        </div>
      </div>
      <p className="page-sub" style={{ marginTop: 0, marginBottom: 10 }}>
        Broccoli calls marked BOOKED and online bookings that have no Acumatica opportunity for the same phone number. Load yesterday's Broccoli export and a 14-day Acumatica export first.
        Anything entered in Acumatica drops off this list at the next Acumatica load, no matter what day it was entered.
        {data?.acu_loaded_at && <> Acumatica last loaded {fdt(data.acu_loaded_at)}.</>}
        {data?.not_checked?.length > 0 && <> Not checked (no Acumatica data): {data.not_checked.join(', ')}.</>}
      </p>
      <div style={{ display: 'flex', gap: 4, marginBottom: 10 }}>
        {[['open', `To follow up (${openCount})`], ['all', `All, including handled (${total})`]].map(([k, l]) => (
          <button key={k} className={show === k ? 'btn btn-primary' : 'btn btn-ghost'} style={{ padding: '4px 12px' }} onClick={() => setShow(k)}>{l}</button>
        ))}
      </div>
      {err && <div style={{ color: '#b42318', fontSize: 13, marginBottom: 8 }}>{err}</div>}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <th style={th}>Location</th><th style={th}>Source</th><th style={th}>Booked at</th><th style={th}>Customer</th>
            <th style={th}>Phone</th><th style={th}>Job</th><th style={th}>Follow-up</th><th style={th}>Note</th>
          </tr></thead>
          <tbody>
            {rows.map(r => (
              <React.Fragment key={r.call_id}>
                <tr style={{ opacity: r.status && r.status !== 'entered' ? 0.6 : 1 }}>
                  <td style={td}><div style={{ fontWeight: 600 }}>{r.brand}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{r.location}</div></td>
                  <td style={{ ...td, minWidth: 170 }}>{srcLabel(r)}{inbox(r) && <div style={{ fontSize: 12, color: 'var(--ink-soft)', overflowWrap: 'anywhere' }}>Email went to: {inbox(r)}</div>}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{fdt(r.started_at)}</td>
                  <td style={td}>{r.customer_name || '—'}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{fphone(r.phone10)}</td>
                  <td style={td}>
                    {r.call_reason || r.reason || '—'}
                    {(r.summary || r.recording_url) && (
                      <div style={{ fontSize: 12, marginTop: 2 }}>
                        {r.summary && <button className="btn btn-ghost" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => setExpanded(x => ({ ...x, [r.call_id]: !x[r.call_id] }))}>{expanded[r.call_id] ? 'Hide details' : 'Details'}</button>}
                        {r.recording_url && <a href={r.recording_url} onClick={(e) => openRecording(e, r.recording_url)} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}>Recording</a>}
                      </div>
                    )}
                  </td>
                  <td style={td}>
                    <select value={r.status || ''} disabled={saving[r.call_id]} onChange={e => setStatus(r, e.target.value)}>
                      <option value="">Needs follow-up</option>
                      {Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                    {r.set_by && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 2 }}>{r.set_by}, {fdt(r.set_at)}</div>}
                  </td>
                  <td style={td}>
                    <input type="text" placeholder={r.status ? 'Add a note' : 'Pick a follow-up first'} disabled={!r.status} style={{ minWidth: 160 }} value={notes[r.call_id] ?? r.note ?? ''}
                      onChange={e => setNotes(n => ({ ...n, [r.call_id]: e.target.value }))}
                      onBlur={() => { const v = notes[r.call_id]; if (v != null && v !== (r.note || '') && r.status) setStatus(r, r.status) }} />
                  </td>
                </tr>
                {expanded[r.call_id] && (
                  <tr><td colSpan={8} style={{ ...td, fontSize: 12.5, color: 'var(--ink-soft)', whiteSpace: 'pre-wrap', background: 'var(--canvas)' }}>{r.summary}</td></tr>
                )}
              </React.Fragment>
            ))}
            {data && !rows.length && <tr><td colSpan={8} style={{ ...td, color: 'var(--ink-soft)' }}>{show === 'open' ? 'Nothing to follow up for these dates.' : 'Every booking for these dates is in Acumatica.'}</td></tr>}
            {!data && !err && <tr><td colSpan={8} style={{ ...td, color: 'var(--ink-soft)' }}>Loading…</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
