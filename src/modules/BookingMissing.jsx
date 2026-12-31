import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { openRecording } from '../lib/recordingLink'

// ============================================================
// BOOKED, NOT IN ACUMATICA (Becky 12/8/2026)
// Daily follow-up list for Sarah: Broccoli calls marked BOOKED and online bookings with
// no Acumatica opportunity for the same phone, address, email or other phone given on the call
// (same brand), created any time on or after the booking date. 12/28 (Becky): was phone only.
// Weaker matches (name, other area code, earlier opportunity) stay listed as "Possible match". When it was entered doesn't matter, only that it's in the system.
// Only brands whose Acumatica data covers the booking date are checked (not PDQ / Dan's).
// DB: rpc booking_missing(p_from, p_to, p_source), booking_followup_set(call_id, status, note),
//     booking_lookup(q) = search by name, phone, email, address or opportunity ID, table booking_followups. Rows drop off once a matching opportunity is loaded.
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

// 12/31 (Becky/Sarah): GarageCo's form doesn't say the location. The database reads it from the booking email's subject,
// or from which location has handled that ZIP code in Acumatica (booking_place).
const placeOf = (r) => r.place?.location || r.location || ''
const placeHow = (r) => !/GarageCo booking/.test(r.location || '') ? '' : r.place?.how === 'email' ? 'From the booking email'
  : r.place?.how === 'zip' ? `By ZIP code ${r.place.zip}${r.place.maybe ? `. Could also be ${r.place.maybe}` : ''}` : r.place?.zip ? `ZIP code ${r.place.zip}` : 'Location not known'

const fday = (s) => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' }) : ''
const oppText = (m) => [`${m.opp}`, m.name, fphone(m.phone), m.address, `created ${fday(m.created_on)}`, [...new Set([m.status, m.stage].filter(Boolean))].join(' / ')].filter(Boolean).join(' · ')

const th = { textAlign: 'left', padding: '8px 10px', fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600, whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)' }
const td = { padding: '8px 10px', borderBottom: '1px solid var(--line)', fontSize: 13.5, verticalAlign: 'top' }

function csvCell(v) {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

// 12/28 (Becky): look a customer up in Acumatica by name, phone, email, address or opportunity ID
function AcumaticaSearch({ refreshKey }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setRes(null) }, [refreshKey])
  const run = async (e) => {
    e.preventDefault()
    if (!q.trim() || busy) return
    setBusy(true)
    const { data, error } = await supabase.rpc('booking_lookup', { p_q: q.trim() })
    setBusy(false)
    setRes(error ? { error: 'Couldn\'t search. ' + error.message } : data)
  }
  const rows = res?.rows || []
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginBottom: 12 }}>
      <form onSubmit={run} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label htmlFor="acu-search" style={{ fontSize: 13, fontWeight: 600 }}>Search Acumatica</label>
        <input id="acu-search" type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Name, phone, email, address or opportunity ID" style={{ flex: '1 1 260px', minWidth: 0 }} />
        <button type="submit" className="btn btn-primary" style={{ padding: '5px 14px' }} disabled={busy || !q.trim()}>{busy ? 'Searching…' : 'Search'}</button>
        {res && <button type="button" className="btn btn-ghost" style={{ padding: '5px 10px' }} onClick={() => { setRes(null); setQ('') }}>Clear</button>}
      </form>
      {res?.error && <div style={{ color: '#b42318', fontSize: 13, marginTop: 8 }}>{res.error}</div>}
      {res && !res.error && !rows.length && <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 8 }}>Nothing found for this {res.kind} as of the last Acumatica load ({fdt(res.acu_loaded_at)}). Try the street address or email too.</div>}
      {rows.length > 0 && (
        <div style={{ overflowX: 'auto', marginTop: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['Opportunity', 'Created', 'Brand', 'Customer', 'Phone', 'Email', 'Address', 'Status', 'Owner'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.opp}>
                <td style={{ ...td, fontWeight: 600 }}>{r.opp}</td><td style={td}>{fday(r.created_on)}</td><td style={td}>{r.brand}</td>
                <td style={td}>{r.name || '—'}</td><td style={{ ...td, whiteSpace: 'nowrap' }}>{fphone(r.phone)}</td>
                <td style={{ ...td, overflowWrap: 'anywhere' }}>{r.email || '—'}</td><td style={td}>{r.address || '—'}</td>
                <td style={td}>{[...new Set([r.status, r.stage].filter(Boolean))].join(' / ') || '—'}</td><td style={td}>{r.owner || '—'}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function BookingMissing({ refreshKey }) {
  const [range, setRange] = useState(() => ({ from: yesterday(), to: yesterday() }))
  const [src, setSrc] = useState('')        // '' = both
  const [loc, setLoc] = useState('')        // '' = every location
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

  const shown = useMemo(() => (show === 'found' ? (data?.found || []) : (data?.rows || []).filter(r => show === 'all' || !r.status))
    .slice().sort((a, b) => (a.brand || '').localeCompare(b.brand || '') || placeOf(a).localeCompare(placeOf(b)) || String(a.started_at).localeCompare(String(b.started_at))), [data, show])
  const locs = useMemo(() => { const m = new Map(); shown.forEach(r => m.set(placeOf(r), (m.get(placeOf(r)) || 0) + 1)); return [...m] }, [shown])
  const rows = useMemo(() => loc && locs.some(([l]) => l === loc) ? shown.filter(r => placeOf(r) === loc) : shown, [shown, locs, loc])
  const foundCount = (data?.found || []).length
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
    const head = ['Brand', 'Location', 'How we know the location', 'Source', 'Booking email went to', 'Booked at', 'Customer', 'Phone', 'Address', 'Match in Acumatica', 'Canceled', 'Job', 'Follow-up', 'Note', 'Summary']
    const lines = [head.join(',')].concat(rows.map(r => [
      r.brand, placeOf(r), placeHow(r), srcLabel(r), inbox(r), fdt(r.started_at), r.customer_name, fphone(r.phone10), r.address || '',
      (r.matches || []).map(m => `${oppText(m)} (${m.how})`).join('; '), r.canceled_at ? fdt(r.canceled_at) : '',
      r.call_reason || r.reason || '', r.status ? STATUS[r.status] : '', r.note || '', r.summary || '',
    ].map(csvCell).join(',')))
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${show === 'found' ? 'Found in Acumatica another way' : 'Booked not in Acumatica'} ${range.from || 'all'}${range.to && range.to !== range.from ? ' to ' + range.to : ''}.csv`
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
        Broccoli calls marked BOOKED and online bookings that have no Acumatica opportunity with the same phone, address or email. Load yesterday's Broccoli export and a 14-day Acumatica export first.
        Anything entered in Acumatica drops off this list at the next Acumatica load, no matter what day it was entered.
        {data?.acu_loaded_at && <> Acumatica last loaded {fdt(data.acu_loaded_at)}.</>}
        {data?.not_checked?.length > 0 && <> Not checked (no Acumatica data): {data.not_checked.join(', ')}.</>}
      </p>
      <AcumaticaSearch refreshKey={refreshKey} />
      <div style={{ display: 'flex', gap: 4, marginBottom: 10, flexWrap: 'wrap' }}>
        {[['open', `To follow up (${openCount})`], ['all', `All, including handled (${total})`], ['found', `Found another way (${foundCount})`]].map(([k, l]) => (
          <button key={k} className={show === k ? 'btn btn-primary' : 'btn btn-ghost'} style={{ padding: '4px 12px' }} onClick={() => setShow(k)}>{l}</button>
        ))}
        {locs.length > 1 && <select aria-label="Location" value={locs.some(([l]) => l === loc) ? loc : ''} onChange={e => setLoc(e.target.value)} style={{ marginLeft: 6 }}>
          <option value="">Every location</option>{locs.map(([l, n]) => <option key={l} value={l}>{l || 'No location'} ({n})</option>)}</select>}
      </div>
      {show === 'found' && <p className="page-sub" style={{ marginTop: 0, marginBottom: 10 }}>These are in Acumatica under a different phone number than the one on the booking, so nobody needs to follow up.</p>}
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
                  <td style={td}><div style={{ fontWeight: 600 }}>{placeOf(r) || r.brand}</div>{placeHow(r) && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{placeHow(r)}</div>}</td>
                  <td style={{ ...td, minWidth: 170 }}>{srcLabel(r)}{inbox(r) && <div style={{ fontSize: 12, color: 'var(--ink-soft)', overflowWrap: 'anywhere' }}>Email went to: {inbox(r)}</div>}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{fdt(r.started_at)}</td>
                  <td style={{ ...td, minWidth: 180 }}>{r.customer_name || '—'}
                    {r.canceled_at && <div style={{ fontSize: 12, color: '#92400E' }}>Canceled {fdt(r.canceled_at)}</div>}
                    {(r.matches || []).slice(0, 3).map(m => (
                      <div key={m.opp} style={{ fontSize: 12, marginTop: 3, color: show === 'found' ? '#1F5A41' : '#92400E' }}>
                        <b>{show === 'found' ? 'Matched' : 'Possible match'} by {m.how}:</b> {oppText(m)}
                      </div>
                    ))}
                  </td>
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
                    {show === 'found' ? 'In Acumatica' : <select value={r.status || ''} disabled={saving[r.call_id]} onChange={e => setStatus(r, e.target.value)}>
                      <option value="">Needs follow-up</option>
                      {Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>}
                    {r.set_by && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 2 }}>{r.set_by}, {fdt(r.set_at)}</div>}
                  </td>
                  <td style={td}>
                    {show !== 'found' && <input type="text" placeholder={r.status ? 'Add a note' : 'Pick a follow-up first'} disabled={!r.status} style={{ minWidth: 160 }} value={notes[r.call_id] ?? r.note ?? ''}
                      onChange={e => setNotes(n => ({ ...n, [r.call_id]: e.target.value }))}
                      onBlur={() => { const v = notes[r.call_id]; if (v != null && v !== (r.note || '') && r.status) setStatus(r, r.status) }} />}
                  </td>
                </tr>
                {expanded[r.call_id] && (
                  <tr><td colSpan={8} style={{ ...td, fontSize: 12.5, color: 'var(--ink-soft)', whiteSpace: 'pre-wrap', background: 'var(--canvas)' }}>{r.summary}</td></tr>
                )}
              </React.Fragment>
            ))}
            {data && !rows.length && <tr><td colSpan={8} style={{ ...td, color: 'var(--ink-soft)' }}>{show === 'found' ? 'None for these dates.' : show === 'open' ? 'Nothing to follow up for these dates.' : 'Every booking for these dates is in Acumatica.'}</td></tr>}
            {!data && !err && <tr><td colSpan={8} style={{ ...td, color: 'var(--ink-soft)' }}>Loading…</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
