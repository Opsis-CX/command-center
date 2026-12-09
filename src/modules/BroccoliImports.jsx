import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import AcumaticaImports from './AcumaticaImports'
import BookingMissing from './BookingMissing'

// ============================================================
// BROCCOLI IMPORTS (Becky 12/7/2026)
// Load Broccoli call exports (CSV or Excel), remove duplicates, and match Broccoli's
// opportunities to Acumatica bookings by phone. Manual until Broccoli sends a feed.
// Access: admins + public.broccoli_users (Sarah VanEpps, Kerri Denter) via can_use_broccoli().
// DB: broccoli_calls / broccoli_batches / broccoli_column_maps,
//     RPCs broccoli_import (dry run + import), broccoli_save_map, broccoli_summary.
// Duplicates: one row per Broccoli Call ID (or date+time, phone and location when a file has no ID).
// Re-loading a file updates rows instead of adding them.
// ============================================================

const XLSX_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm'
const CHUNK = 250
const ROUND_COUNTS = [500, 1000, 1500, 2000, 2500, 3000, 5000, 10000]

// Fields we keep. 'need' = must be mapped for a file to import.
const FIELDS = [
  { k: 'broccoli_id', label: 'Call ID', hint: 'Broccoli\'s ID for the call. Used to remove duplicates.' },
  { k: 'started_at', label: 'Call date and time', need: true },
  { k: 'phone', label: 'Customer phone', need: true },
  { k: 'customer_name', label: 'Customer name' },
  { k: 'outcome', label: 'Call status', hint: 'BOOKED / UNBOOKED / EXCUSED / TRANSFERRED' },
  { k: 'reason', label: 'Reason' },
  { k: 'tags', label: 'Tags' },
  { k: 'summary', label: 'Summary' },
  { k: 'recording_url', label: 'Recording link' },
  { k: 'duration', label: 'Duration' },
  { k: 'location', label: 'Location column', hint: 'Only if the file has one. Otherwise the location typed for the file is used.' },
]

// Broccoli's standard call export (Calls > Export).
const BROCCOLI_MAP = {
  broccoli_id: 'Call ID', started_at: 'call.started_at', phone: 'Customer Phone', customer_name: 'Customer Name',
  outcome: 'Call Status', reason: 'call.callback_reason', tags: 'interaction.tags', summary: 'Summary',
  recording_url: 'Recording URL', duration: 'Duration', location: '',
}
const isBroccoliExport = (headers) => ['Call ID', 'call.started_at', 'Call Status', 'Customer Phone'].every(h => headers.includes(h))

const LOCATIONS = [
  'Apple Ashland', 'Apple Chesapeake', 'Apple Richmond', 'Apple Waynesboro', 'Apple Williamsburg',
  'Cedar Park Main', 'Cedar Park Marble Falls', 'Cheney Dodge City', 'Cheney Hutchinson', 'Cheney Manhattan', 'Cheney Salina', 'Cheney Wichita',
  'Cunningham', 'Dans Clinton', 'Dans Des Moines', 'Dans North Liberty', 'Genson', 'Omaha',
  'PDQ Hampden', 'PDQ Houlton', 'PDQ Portland', 'PDQ Presque Isle', 'PDQ Rockport', 'PDQ Waterville', 'PDQ West Bath',
  'Quality Findlay', 'Quality Toledo', 'TVG',
]

const fmt = (n) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-US'))
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 + '%' : '—')
const fdate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : '—')
const fdt = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—')
const guessLocation = (name) => {
  const base = name.replace(/\.[^.]+$/, '').replace(/^[0-9a-f]{8}-/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  const hit = LOCATIONS.find(l => l.toLowerCase() === base.toLowerCase())
  return hit || base
}
const durSec = (v) => {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return Number(s)
  const parts = s.split(':').map(x => parseInt(x, 10)).filter(x => !isNaN(x))
  return parts.length ? parts.reduce((t, x) => t * 60 + x, 0) : null
}
const toIso = (v) => {
  if (v == null || v === '') return ''
  if (v instanceof Date) return isNaN(v) ? '' : v.toISOString()
  const d = new Date(String(v).replace(/,(\s*\d{1,2}:)/, ' $1'))
  return isNaN(d) ? '' : d.toISOString()
}
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16)
}))

// Some Excel exports carry a size header with rows but no columns (e.g. "1:250"),
// which the reader rejects. Work the range out from the cells.
function fixRef(XLSX, ws) {
  if (!ws) return
  let r0 = Infinity, c0 = Infinity, r1 = -1, c1 = -1
  for (const k0 of Object.keys(ws)) {
    if (k0[0] === '!') continue
    // Acumatica writes cell addresses in lowercase ("a1"); the reader needs "A1".
    let k = k0
    if (k0 !== k0.toUpperCase()) { k = k0.toUpperCase(); ws[k] = ws[k0]; delete ws[k0] }
    const a = XLSX.utils.decode_cell(k)
    if (a.r < 0 || a.c < 0) continue
    if (a.r < r0) r0 = a.r; if (a.c < c0) c0 = a.c
    if (a.r > r1) r1 = a.r; if (a.c > c1) c1 = a.c
  }
  if (r1 >= 0) ws['!ref'] = XLSX.utils.encode_range({ s: { r: r0, c: c0 }, e: { r: r1, c: c1 } })
}

let xlsxPromise = null
const loadXlsx = () => (xlsxPromise ||= import(/* @vite-ignore */ XLSX_URL))

async function readFile(file) {
  const mod = await loadXlsx()
  const XLSX = mod.read ? mod : mod.default
  const isCsv = /\.(csv|txt)$/i.test(file.name)
  // CSV is read as plain text so dates, phone numbers and IDs stay exactly as written.
  const wb = isCsv
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellDates: true })
  const ws = wb.Sheets[wb.SheetNames[0]]
  fixRef(XLSX, ws)
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: !isCsv ? true : false })
  const headers = rows.length ? Object.keys(rows[0]) : []
  return { rows, headers }
}

function toPayload(row, map) {
  const g = (k) => (map[k] ? row[map[k]] : '')
  const isBro = map === BROCCOLI_MAP
  const started = toIso(g('started_at') || (isBro ? row['Created At'] : ''))
  const raw = isBro
    ? { agent_type: row['Agent Type'], sentiment: row['Sentiment'], address: row['Customer Address'], ended_at: row['call.ended_at'],
        status_reasoning: row['interaction.status_reasoning'], crm_job_ids: row['CRM Job IDs'], is_verified: row['Is Verified'] }
    : null
  return {
    broccoli_id: String(g('broccoli_id') || '').trim(),
    started_at: started,
    phone: String(g('phone') || (isBro ? row['interaction.customer_number'] : '') || ''),
    customer_name: String(g('customer_name') || ''),
    outcome: String(g('outcome') || ''),
    reason: String(g('reason') || ''),
    tags: String(g('tags') || (isBro ? row['Tags'] : '') || ''),
    summary: String(g('summary') || ''),
    recording_url: String(g('recording_url') || ''),
    duration_sec: durSec(g('duration')),
    location: String(g('location') || ''),
    raw,
  }
}

// Hover definition. Uses the browser's own tooltip so it never covers the label.
function Tip({ text }) {
  return <span title={text} aria-label={text} style={{ cursor: 'help', color: 'var(--ink-soft)', fontSize: 12, marginLeft: 4 }}>ⓘ</span>
}

function Th({ children, tip, right }) {
  return <th style={{ textAlign: right ? 'right' : 'left', padding: '8px 10px', fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600, whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)' }}>{children}{tip && <Tip text={tip} />}</th>
}
const td = (right) => ({ padding: '8px 10px', borderBottom: '1px solid var(--line)', textAlign: right ? 'right' : 'left', fontSize: 13.5, whiteSpace: 'nowrap' })

export default function BroccoliImports() {
  const [files, setFiles] = useState([])       // [{ id, file, name, location, rows, headers, map, isBro, preview, status, error, result }]
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [msg, setMsg] = useState(null)
  const [summary, setSummary] = useState(null)
  const [range, setRange] = useState({ from: '', to: '' })
  const [open, setOpen] = useState({})
  const [drag, setDrag] = useState(false)
  const [src, setSrc] = useState('broccoli') // results source: 'broccoli' or 'online_booking' (Becky 12/8)
  const OB = src === 'online_booking'

  const loadSummary = async () => {
    const { data, error } = await supabase.rpc('booking_summary', { p_from: range.from || null, p_to: range.to || null, p_source: src })
    if (error) setMsg({ bad: true, text: 'Couldn\'t load results. ' + error.message })
    else setSummary(data)
  }
  // Broccoli history is kept separately so the import history doesn't empty out when Online booking is picked.
  const [broBatches, setBroBatches] = useState(null)
  useEffect(() => { if (summary?.source === 'broccoli') setBroBatches(summary.batches || []) }, [summary])
  useEffect(() => { setSummary(null); loadSummary() }, [range.from, range.to, src]) // eslint-disable-line react-hooks/exhaustive-deps

  const update = (id, patch) => setFiles(fs => fs.map(f => (f.id === id ? { ...f, ...patch } : f)))

  const addFiles = async (list) => {
    setMsg(null)
    for (const file of Array.from(list || [])) {
      if (!/\.(csv|txt|xlsx|xls)$/i.test(file.name)) { setMsg({ bad: true, text: `${file.name} isn't a CSV or Excel file.` }); continue }
      const id = uuid()
      setFiles(fs => [...fs, { id, file, name: file.name, location: guessLocation(file.name), status: 'reading' }])
      try {
        const { rows, headers } = await readFile(file)
        const isBro = isBroccoliExport(headers)
        let map = isBro ? BROCCOLI_MAP : null
        if (!isBro) {
          const sig = [...headers].sort().join('|')
          const { data } = await supabase.from('broccoli_column_maps').select('mapping').eq('signature', sig).maybeSingle()
          map = data?.mapping || Object.fromEntries(FIELDS.map(f => [f.k, '']))
        }
        update(id, { rows, headers, map, isBro, status: 'ready' })
      } catch (e) {
        update(id, { status: 'error', error: 'Couldn\'t read this file. ' + (e.message || e) })
      }
    }
  }

  const mapOk = (f) => f.map && FIELDS.filter(x => x.need).every(x => f.map[x.k]) && (f.location.trim() || f.map.location)

  const run = async (dry) => {
    const todo = files.filter(f => f.status !== 'error' && f.rows && mapOk(f) && (dry || f.preview) && !f.result)
    if (!todo.length) { setMsg({ bad: true, text: dry ? 'Add a file and finish its columns and location first.' : 'Check the files first.' }); return }
    setBusy(true); setMsg(null)
    const total = todo.reduce((t, f) => t + f.rows.length, 0)
    let done = 0
    for (const f of todo) {
      if (!f.isBro) await supabase.rpc('broccoli_save_map', { p_signature: [...f.headers].sort().join('|'), p_mapping: f.map })
      const batch = uuid()
      const payload = f.rows.map(r => toPayload(r, f.map))
      const acc = { rows: 0, new: 0, already: 0, updated: 0, dupes_in_file: 0, skipped: 0, min_at: null, max_at: null }
      // Duplicates that land in different chunks of the same file are caught here.
      const seen = new Set()
      const keyOf = (p) => p.broccoli_id ? 'id:' + p.broccoli_id : 'fp:' + p.started_at.slice(0, 16) + '|' + p.phone.replace(/\D/g, '').slice(-10) + '|' + (p.location || f.location).toLowerCase()
      const unique = payload.filter(p => { const k = keyOf(p); if (seen.has(k)) { acc.dupes_in_file++; return false } seen.add(k); return true })
      let err = null
      for (let i = 0; i < unique.length && !err; i += CHUNK) {
        const part = unique.slice(i, i + CHUNK)
        const { data, error } = await supabase.rpc('broccoli_import', {
          p_batch: batch, p_file: f.name, p_location: f.location.trim(), p_kind: 'Inbound call', p_mapping: f.map,
          p_rows: part, p_rows_in_file: f.rows.length, p_dry_run: dry,
        })
        if (error) { err = error.message; break }
        acc.rows += part.length; acc.new += data.new || 0; acc.already += data.already || 0; acc.updated += data.updated || 0
        acc.dupes_in_file += data.dupes_in_file || 0; acc.skipped += data.skipped || 0
        if (data.min_at && (!acc.min_at || data.min_at < acc.min_at)) acc.min_at = data.min_at
        if (data.max_at && (!acc.max_at || data.max_at > acc.max_at)) acc.max_at = data.max_at
        done += part.length
        setProgress(Math.round((100 * done) / total))
      }
      if (err) update(f.id, { status: 'error', error: err })
      else update(f.id, dry ? { preview: acc } : { result: acc, status: 'done' })
    }
    setBusy(false); setProgress(null)
    if (!dry) { setMsg({ text: 'Import finished.' }); loadSummary() }
  }

  const ready = files.filter(f => f.preview && !f.result && f.status !== 'error')
  const totals = ready.reduce((t, f) => ({ new: t.new + f.preview.new, already: t.already + f.preview.already }), { new: 0, already: 0 })

  const groups = useMemo(() => {
    const g = {}
    for (const r of summary?.rows || []) {
      const b = (g[r.brand] ||= { brand: r.brand, rows: [], calls: 0, opps: 0, bro_booked: 0, acu_booked: 0, acu_opps: 0, transferred: 0, excused: 0, in_acu: false, acu_from: null, first_at: null, last_at: null })
      b.rows.push(r)
      for (const k of ['calls', 'opps', 'bro_booked', 'acu_booked', 'acu_opps', 'transferred', 'excused']) b[k] += r[k] || 0
      b.in_acu = b.in_acu || r.in_acu
      if (r.acu_from) b.acu_from = r.acu_from
      if (!b.first_at || r.first_at < b.first_at) b.first_at = r.first_at
      if (!b.last_at || r.last_at > b.last_at) b.last_at = r.last_at
    }
    return Object.values(g).sort((a, b) => b.calls - a.calls)
  }, [summary])
  const all = groups.reduce((t, b) => {
    for (const k of ['calls', 'opps', 'bro_booked', 'transferred', 'excused']) t[k] += b[k]
    if (b.in_acu) { t.acu_opps += b.acu_opps; t.acu_booked += b.acu_booked }
    return t
  }, { calls: 0, opps: 0, bro_booked: 0, transferred: 0, excused: 0, acu_opps: 0, acu_booked: 0 })

  const Row = ({ r, sub }) => (
    <tr style={sub ? { background: 'var(--canvas)' } : undefined}>
      <td style={{ ...td(), paddingLeft: sub ? 28 : 10, fontWeight: sub ? 400 : 600 }}>
        {!sub && r.rows?.length > 1 && <button onClick={() => setOpen(o => ({ ...o, [r.brand]: !o[r.brand] }))} style={{ border: 0, background: 'none', cursor: 'pointer', marginRight: 4, color: 'var(--ink-soft)' }} aria-label="Show locations">{open[r.brand] ? '▾' : '▸'}</button>}
        {sub ? (r.location || '(no location)') : r.brand}
      </td>
      <td style={td(true)}>{fmt(r.calls)}</td>
      {!OB && <td style={td(true)}>{fmt(r.opps)}</td>}
      {!OB && <td style={td(true)}>{pct(r.bro_booked, r.opps)}</td>}
      <td style={td(true)} title={r.in_acu && r.acu_from ? `Counts calls from ${fdate(r.acu_from)} on, when this brand's Acumatica data starts (${fmt(r.acu_opps)} of ${fmt(r.opps)} opportunities).` : ''}>{r.in_acu ? (r.acu_opps ? pct(r.acu_booked, r.acu_opps) : '—') : <span style={{ color: 'var(--ink-soft)' }}>Not in Acumatica</span>}</td>
      {!OB && <td style={td(true)}>{fmt(r.transferred)}</td>}
      {!OB && <td style={td(true)}>{fmt(r.excused)}</td>}
      <td style={td()}>{fdate(r.first_at)} – {fdate(r.last_at)}</td>
    </tr>
  )

  return (
    <div className="page">
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <h1 className="page-title">Broccoli imports</h1>
          <p className="page-sub">Load Broccoli's call exports and Acumatica's opportunity exports, and see how Broccoli calls and online bookings turned into real bookings in Acumatica.</p>
        </div>
        <span style={{ fontSize: 12, background: '#FEF3C7', color: '#92400E', padding: '5px 10px', borderRadius: 8, fontWeight: 600 }}>Manual until Broccoli sends a daily feed</span>
      </div>

      {msg && <div className="card" style={{ marginBottom: 14, padding: '10px 14px', borderColor: msg.bad ? '#F5C2C0' : '#BFE3CF', color: msg.bad ? '#9B2C22' : '#1F5A41' }}>{msg.text}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>1. Add files</h2>
        <p className="page-sub" style={{ marginTop: 0, marginBottom: 12 }}>In Broccoli, export Calls for one location at a time. Name each file after its location (for example Apple_Richmond.csv) and the location fills in by itself. Overlapping dates are fine.</p>
        <label
          onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files) }}
          style={{ display: 'block', border: '1.5px dashed ' + (drag ? 'var(--accent)' : 'var(--line)'), borderRadius: 12, padding: 22, textAlign: 'center', cursor: 'pointer', background: drag ? 'var(--canvas)' : undefined }}>
          <input type="file" multiple accept=".csv,.txt,.xlsx,.xls" style={{ display: 'none' }} onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
          <div style={{ fontWeight: 600 }}>Drop Broccoli exports here, or click to choose</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 4 }}>CSV or Excel · several files at once is fine</div>
        </label>

        {files.length > 0 && (
          <div style={{ marginTop: 14, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>
                <Th>File</Th><Th tip="Which Broccoli location these calls belong to. Filled in from the file name; change it if it's wrong.">Location</Th>
                <Th right>Rows</Th><Th right tip="Calls that aren't loaded yet.">New</Th><Th right tip="Calls already loaded from an earlier file. They're updated, not added again.">Already loaded</Th>
                <Th right tip="The same call listed more than once in this file. Kept once.">Repeats in file</Th><Th right tip="Rows with no call date, or no phone and no Call ID. These can't be matched, so they're left out.">Left out</Th>
                <Th tip="First and last call date in the file.">Dates</Th><Th>Status</Th><Th />
              </tr></thead>
              <tbody>
                {files.map(f => {
                  const p = f.result || f.preview
                  return (
                    <React.Fragment key={f.id}>
                      <tr>
                        <td style={td()}>{f.name}</td>
                        <td style={td()}>
                          <input list="broccoli-locations" value={f.location} disabled={!!f.result || busy}
                            onChange={e => update(f.id, { location: e.target.value, preview: null })}
                            style={{ width: 190, padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 6 }} />
                        </td>
                        <td style={td(true)}>{f.rows ? fmt(f.rows.length) : '…'}</td>
                        <td style={td(true)}>{f.result ? fmt(f.result.new) : p ? fmt(p.new) : '—'}</td>
                        <td style={td(true)}>{f.result ? fmt(f.result.updated) : p ? fmt(p.already) : '—'}</td>
                        <td style={td(true)}>{p ? fmt(p.dupes_in_file) : '—'}</td>
                        <td style={td(true)}>{p ? fmt(p.skipped) : '—'}</td>
                        <td style={td()}>{p ? `${fdate(p.min_at)} – ${fdate(p.max_at)}` : '—'}</td>
                        <td style={{ ...td(), color: f.status === 'error' ? '#9B2C22' : f.status === 'done' ? '#1F5A41' : 'var(--ink-soft)' }}>
                          {f.status === 'reading' ? 'Reading…' : f.status === 'error' ? f.error : f.status === 'done' ? 'Imported' : !mapOk(f) ? 'Finish columns below' : f.preview ? 'Checked' : 'Ready to check'}
                        </td>
                        <td style={td()}>{!busy && !f.result && <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={() => setFiles(fs => fs.filter(x => x.id !== f.id))}>Remove</button>}</td>
                      </tr>
                      {f.rows && ROUND_COUNTS.includes(f.rows.length) && !f.result && (
                        <tr><td colSpan={10} style={{ ...td(), whiteSpace: 'normal', color: '#92400E', background: '#FFFBEB', fontSize: 12.5 }}>
                          This file has exactly {fmt(f.rows.length)} rows, which usually means Broccoli cut the export off. Export the earlier dates for this location as a second file.
                        </td></tr>
                      )}
                      {f.rows && !f.isBro && !f.result && (
                        <tr><td colSpan={10} style={{ ...td(), whiteSpace: 'normal', background: 'var(--canvas)' }}>
                          <div style={{ fontSize: 12.5, marginBottom: 8 }}>This isn't Broccoli's standard export. Pick which column holds each item. Your choices are remembered for files with the same columns.</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8 }}>
                            {FIELDS.map(x => (
                              <label key={x.k} style={{ fontSize: 12.5 }} title={x.hint || ''}>
                                {x.label}{x.need && ' *'}
                                <select value={f.map?.[x.k] || ''} onChange={e => update(f.id, { map: { ...f.map, [x.k]: e.target.value }, preview: null })}
                                  style={{ display: 'block', width: '100%', marginTop: 2, padding: '4px 6px' }}>
                                  <option value="">— Not in this file —</option>
                                  {f.headers.map(h => <option key={h} value={h}>{h}</option>)}
                                </select>
                              </label>
                            ))}
                          </div>
                        </td></tr>
                      )}
                    </React.Fragment>
                  )
                })}
              </tbody>
            </table>
            <datalist id="broccoli-locations">{LOCATIONS.map(l => <option key={l} value={l} />)}</datalist>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'flex-end', marginTop: 14, flexWrap: 'wrap' }}>
              {progress != null && <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>Working… {progress}%</span>}
              <button className="btn btn-ghost" disabled={busy} onClick={() => run(true)}>Check files</button>
              <button className="btn btn-primary" disabled={busy || !ready.length} onClick={() => run(false)}>
                {ready.length ? `Import ${fmt(totals.new)} new${totals.already ? ` and update ${fmt(totals.already)}` : ''}` : 'Import'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Acumatica exports load here too (Becky 12/8): one place for both imports; results below use them right away */}
      <AcumaticaImports embedded onLoaded={loadSummary} />

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>2. Results, matched to Acumatica</h2>
            <div role="tablist" aria-label="Source" style={{ display: 'flex', gap: 4 }}>
              {/* 12/9 (Becky): Online booking hidden until Rob asks for it — add ['online_booking', 'Online booking'] back here */}
              {[['broccoli', 'Broccoli calls']].map(([k, l]) => (
                <button key={k} role="tab" aria-selected={src === k} className={src === k ? 'btn btn-primary' : 'btn btn-ghost'} style={{ padding: '4px 12px' }} onClick={() => setSrc(k)}>{l}</button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            From <input type="date" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} />
            To <input type="date" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} />
            {(range.from || range.to) && <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={() => setRange({ from: '', to: '' })}>All dates</button>}
          </div>
        </div>
        {OB && <p className="page-sub" style={{ marginTop: 0, marginBottom: 12 }}>Every appointment booked on GarageCo's online booking (the "GarageCo Online Booking" emails). Nothing to upload: it syncs from GoHighLevel through Switchboard each weekday morning{summary?.synced_at ? ` (last sync ${fdt(summary.synced_at)})` : ''}.</p>}
        {groups.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginBottom: 14 }}>
            {(OB ? [
              ['Online bookings', fmt(all.calls), 'Every appointment booked online for these dates.'],
              ['Booked in Acumatica', pct(all.acu_booked, all.acu_opps), 'Online bookings with a booked Acumatica opportunity (status Booked or Won, or stage Won) for the same phone, created on the booking date through 7 days after. Only counts bookings from the date each brand\'s Acumatica data starts. Not PDQ or Dan\'s Doors.'],
            ] : [
              ['Broccoli calls', fmt(all.calls), 'Every call loaded for these dates.'],
              ['Opportunities', fmt(all.opps), 'Calls Broccoli marked BOOKED or UNBOOKED: the caller wanted service. Excused and transferred calls are not opportunities.'],
              ['Broccoli says booked', pct(all.bro_booked, all.opps), 'BOOKED calls ÷ opportunities, as Broccoli reports it.'],
              ['Booked in Acumatica', pct(all.acu_booked, all.acu_opps), 'Opportunities with a booked Acumatica opportunity (status Booked or Won, or stage Won) for the same phone, created on the call date through 7 days after ÷ opportunities. Only counts calls from the date each brand\'s Acumatica data starts. Not PDQ or Dan\'s Doors. Each Acumatica booking counts once.'],
            ]).map(([l, v, t]) => (
              <div key={l} style={{ background: 'var(--canvas)', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{l}<Tip text={t} /></div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{v}</div>
              </div>
            ))}
          </div>
        )}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <Th tip="Click a brand to see its locations.">Brand</Th>
              <Th right tip={OB ? 'Every appointment booked online for these dates.' : 'Every call loaded for these dates.'}>{OB ? 'Bookings' : 'Calls'}</Th>
              {!OB && <Th right tip="Calls Broccoli marked BOOKED or UNBOOKED: the caller wanted service.">Opportunities</Th>}
              {!OB && <Th right tip="BOOKED ÷ opportunities, as Broccoli reports it.">Broccoli says booked</Th>}
              <Th right tip="Opportunities with a booked Acumatica opportunity (status Booked or Won, or stage Won) for the same phone, created on the call date through 7 days after. Only counts calls from the date the brand\'s Acumatica data starts (hover a number to see it). Each Acumatica booking counts once, for the earliest Broccoli call.">Booked in Acumatica</Th>
              {!OB && <Th right tip="Calls Broccoli transferred to a person.">Transferred</Th>}
              {!OB && <Th right tip="Calls Broccoli excused: no service need, wrong number, callback request, billing and similar.">Excused</Th>}
              <Th tip={OB ? 'First and last booking loaded.' : 'First and last call loaded.'}>Data covers</Th>
            </tr></thead>
            <tbody>
              {groups.map(b => (
                <React.Fragment key={b.brand}>
                  <Row r={b} />
                  {open[b.brand] && b.rows.map(r => <Row key={r.location} r={r} sub />)}
                </React.Fragment>
              ))}
              {summary && !groups.length && <tr><td colSpan={8} style={{ ...td(), color: 'var(--ink-soft)' }}>{OB ? 'No online bookings for these dates.' : 'Nothing loaded yet. Add Broccoli exports above to start.'}</td></tr>}
              {!summary && <tr><td colSpan={8} style={{ ...td(), color: 'var(--ink-soft)' }}>Loading…</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily follow-up list for Sarah (Becky 12/8): bookings with no Acumatica opportunity */}
      <BookingMissing refreshKey={summary} />

      <div className="card">
        <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>Broccoli import history</h2>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><Th>When</Th><Th>Who</Th><Th>File</Th><Th>Location</Th><Th right>Rows</Th><Th right>New</Th><Th right tip="Already loaded, so updated instead of added.">Updated</Th><Th tip="First and last call in the file.">Dates</Th></tr></thead>
            <tbody>
              {(broBatches || []).map(b => (
                <tr key={b.id}>
                  <td style={td()}>{fdt(b.at)}</td><td style={td()}>{b.by || '—'}</td><td style={td()}>{b.file}</td><td style={td()}>{b.location || '—'}</td>
                  <td style={td(true)}>{fmt(b.rows)}</td><td style={td(true)}>{fmt(b.new)}</td><td style={td(true)}>{fmt(b.updated)}</td>
                  <td style={td()}>{fdate(b.min_at)} – {fdate(b.max_at)}</td>
                </tr>
              ))}
              {broBatches && !broBatches.length && <tr><td colSpan={8} style={{ ...td(), color: 'var(--ink-soft)' }}>No imports yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
