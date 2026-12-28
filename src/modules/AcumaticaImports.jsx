import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// ACUMATICA IMPORTS (Becky 12/8/2026)
// The team loads Acumatica opportunity exports (CSV or Excel) so Command Center doesn't wait for
// Switchboard's overnight copy. Same data as the daily Switchboard load: acu_opps + acu_contacts,
// which feed Broccoli / Online Booking matching, the CSR History tab and caller prefill.
// Each opportunity is stored once by Opportunity ID: loading the same days again updates
// status, stage and amount instead of adding rows. Export the last 14 days each time.
// Access: admins + public.broccoli_users (same people as Broccoli imports) via can_use_broccoli().
// RPCs: acu_import (wraps acu_load), acu_import_history.
// ============================================================

const XLSX_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm'
const CHUNK = 1000

// Column names we recognize (letters and digits only, lowercase), same list as the acu-history-import loader.
const ALIAS = {
  id: ['opportunityid', 'opportunitynbr', 'opportunity', 'oppid', 'opportunitynumber', 'id', 'refnbr'],
  created: ['createdon', 'createddate', 'createddatetime', 'created', 'date', 'opendate'],
  branch: ['branch', 'branchid', 'branchcd', 'branchname'],
  first: ['firstname', 'contactfirstname'],
  last: ['lastname', 'contactlastname'],
  cls: ['class', 'classid', 'opportunityclass', 'classdescription'],
  stage: ['stage', 'stageid', 'stagedescription'],
  status: ['status'],
  amount: ['amount', 'total', 'estimatedamount', 'curyamount', 'value', 'productsamount'],
  subject: ['subject', 'description', 'summary'],
  owner: ['owner', 'ownerid', 'salesperson', 'ownername'],
  // 12/28: customer/account name columns first. "Contact" and "Display Name" in Acumatica's export can be the owner (CSR).
  name: ['accountname', 'customername', 'businessaccountname', 'contactname', 'contactdisplayname', 'contact', 'displayname', 'name', 'account', 'businessaccount'],
  phone: ['phone', 'phone1', 'contactphone', 'contactphone1', 'businessphone', 'phonenumber', 'mobile', 'phone2'],
  email: ['email', 'contactemail', 'emailaddress'],
  address: ['address', 'addressline1', 'address1', 'street', 'streetaddress'],
  city: ['city'],
  zip: ['zip', 'zipcode', 'postalcode', 'postal'],
}
const LABEL = { id: 'Opportunity ID', created: 'Created on', branch: 'Branch', cls: 'Class', stage: 'Stage', status: 'Status', amount: 'Amount', phone: 'Phone', name: 'Contact name' }
const NEED = ['id', 'phone', 'created', 'branch']
const WANT = ['status', 'stage', 'amount', 'cls']

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')
function mapHeaders(headers) {
  const n = headers.map(norm), m = {}
  for (const [k, al] of Object.entries(ALIAS)) for (const a of al) { const i = n.indexOf(a); if (i >= 0) { m[k] = headers[i]; break } }
  return m
}
const BASE = Date.UTC(2025, 0, 1)
function days(v) {
  if (v == null || v === '') return ''
  let t = null
  if (v instanceof Date) t = Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())
  else {
    const s = String(v).trim()
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) t = Date.UTC(+m[1], +m[2] - 1, +m[3])
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (t == null && m) t = Date.UTC(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1] - 1, +m[2])
    if (t == null && /^\d{5}(\.\d+)?$/.test(s)) return String(Math.floor(+s) - 45658) // Excel serial date
  }
  return t == null ? '' : String(Math.round((t - BASE) / 86400000))
}
const clean = (v, n = 200) => String(v ?? '').replace(/[|~\r\n]/g, ' ').trim().slice(0, n)
function phone10(v) { let d = String(v ?? '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 ? d : '' }
function toRec(row, m) {
  const g = (k, n) => clean(m[k] ? row[m[k]] : '', n)
  const id = g('id', 40), ph = phone10(m.phone ? row[m.phone] : ''), d = days(m.created ? row[m.created] : '')
  if (!id || !ph || d === '') return null
  let nm = g('name', 120) || [g('first', 60), g('last', 60)].filter(Boolean).join(' ')
  if (nm && nm.toLowerCase() === g('owner', 80).toLowerCase()) nm = '' // that's the CSR, not the customer
  const amt = g('amount').replace(/[$,\s]/g, '')
  return [id, ph, d, g('branch', 60), g('cls', 120), g('stage', 60), g('status', 40), /^-?\d+(\.\d+)?$/.test(amt) ? amt : '', g('subject', 300), g('owner', 80), nm, g('email', 160), g('address', 200), g('city', 80), (g('zip', 10).match(/\d{5}/) || [''])[0]].join('|')
}
const dayToDate = (d) => new Date(BASE + Number(d) * 86400000)

const fmt = (n) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-US'))
const fdate = (v) => (v ? new Date(typeof v === 'string' && v.length === 10 ? v + 'T12:00:00' : v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')
const fdt = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—')
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16)
}))

// Acumatica's Excel exports carry a broken size header (e.g. "1:A111207") and
// lowercase cell addresses, which the reader rejects. Rebuild both from the cells.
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
  const wb = isCsv
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellDates: true })
  const ws = wb.Sheets[wb.SheetNames[0]]
  fixRef(XLSX, ws)
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: !isCsv })
  return { rows, headers: rows.length ? Object.keys(rows[0]) : [] }
}

function prep(rows, headers) {
  const map = mapHeaders(headers)
  const recs = [], seen = new Set(); let named = 0, skipped = 0, dupes = 0, mn = null, mx = null
  for (const r of rows) {
    const rec = toRec(r, map)
    if (!rec) { skipped++; continue }
    const id = rec.split('|')[0]
    if (seen.has(id)) { dupes++; continue }
    seen.add(id); recs.push(rec); if (rec.split('|')[10]) named++
    const d = +rec.split('|')[2]; if (mn == null || d < mn) mn = d; if (mx == null || d > mx) mx = d
  }
  return { map, recs, named, skipped, dupes, min: mn, max: mx, missing: NEED.filter(k => !map[k]), soft: WANT.filter(k => !map[k]) }
}

function Th({ children, right, tip }) {
  return <th title={tip || ''} style={{ textAlign: right ? 'right' : 'left', padding: '8px 10px', fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600, whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)', cursor: tip ? 'help' : undefined }}>{children}{tip && ' ⓘ'}</th>
}
const td = (right) => ({ padding: '8px 10px', borderBottom: '1px solid var(--line)', textAlign: right ? 'right' : 'left', fontSize: 13.5, whiteSpace: 'nowrap' })

export default function AcumaticaImports({ embedded = false, onLoaded } = {}) {
  const [files, setFiles] = useState([]) // [{ id, name, p, status, error, loaded, progress }]
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [hist, setHist] = useState(null)
  const [drag, setDrag] = useState(false)

  const loadHist = async () => {
    const { data, error } = await supabase.rpc('acu_import_history')
    if (error) setMsg({ bad: true, text: 'Couldn\'t load the import history. ' + error.message })
    else setHist(data)
  }
  useEffect(() => { loadHist() }, [])

  const update = (id, patch) => setFiles(fs => fs.map(f => (f.id === id ? { ...f, ...patch } : f)))

  const addFiles = async (list) => {
    setMsg(null)
    for (const file of Array.from(list || [])) {
      if (!/\.(csv|txt|xlsx|xls)$/i.test(file.name)) { setMsg({ bad: true, text: `${file.name} isn't a CSV or Excel file.` }); continue }
      const id = uuid()
      setFiles(fs => [...fs, { id, name: file.name, status: 'reading' }])
      try {
        const { rows, headers } = await readFile(file)
        const p = prep(rows, headers)
        update(id, { p, rowsIn: rows.length, status: p.missing.length ? 'error' : 'ready', error: p.missing.length ? 'Missing column: ' + p.missing.map(k => LABEL[k]).join(', ') : null })
      } catch (e) {
        update(id, { status: 'error', error: 'Couldn\'t read this file. ' + (e.message || e) })
      }
    }
  }

  const ready = files.filter(f => f.status === 'ready')
  const run = async () => {
    if (!ready.length) return
    setBusy(true); setMsg(null)
    for (const f of ready) {
      const batch = uuid(); let loaded = 0, err = null
      update(f.id, { status: 'loading', progress: 0 })
      for (let i = 0; i < f.p.recs.length; i += CHUNK) {
        const part = f.p.recs.slice(i, i + CHUNK)
        const { data, error } = await supabase.rpc('acu_import', {
          p_batch: batch, p_file: f.name, p_rows: part.join('~'), p_rows_in_file: f.rowsIn,
          p_skipped: i === 0 ? f.p.skipped + f.p.dupes : 0,
        })
        if (error) { err = error.message; break }
        loaded += data?.loaded || 0
        update(f.id, { progress: Math.round((100 * Math.min(i + CHUNK, f.p.recs.length)) / f.p.recs.length) })
      }
      update(f.id, err ? { status: 'error', error: err, loaded } : { status: 'done', loaded })
    }
    setBusy(false); setMsg({ text: 'Import finished. Broccoli, Online Booking and CSR History use the new data right away.' }); loadHist(); if (onLoaded) onLoaded()
  }

  return (
    <div className={embedded ? undefined : 'page'} id="acumatica-imports">
      {!embedded && (
        <div style={{ marginBottom: 16 }}>
          <h1 className="page-title">Acumatica imports</h1>
          <p className="page-sub">Load Acumatica opportunity exports so bookings and revenue are current without waiting for Switchboard's overnight copy.</p>
        </div>
      )}

      {msg && <div className="card" style={{ marginBottom: 14, padding: '10px 14px', borderColor: msg.bad ? '#F5C2C0' : '#BFE3CF', color: msg.bad ? '#9B2C22' : '#1F5A41' }}>{msg.text}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>{embedded ? 'Add Acumatica exports' : 'Add exports'}</h2>
        <p className="page-sub" style={{ marginTop: 0, marginBottom: 12 }}>
          In Acumatica, export Opportunities created in the <b>last 14 days</b>, all branches, with at least: Opportunity ID, Created On, Branch, Account Name, Phone, Email, Address, Class, Stage, Status and Amount.
          Overlapping dates are fine: each opportunity is kept once and its status, stage and amount are updated, so re-loading picks up anything that moved from Open to Won.
        </p>
        <label
          onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files) }}
          style={{ display: 'block', border: '1.5px dashed ' + (drag ? 'var(--accent)' : 'var(--line)'), borderRadius: 12, padding: 22, textAlign: 'center', cursor: 'pointer', background: drag ? 'var(--canvas)' : undefined }}>
          <input type="file" multiple accept=".csv,.txt,.xlsx,.xls" style={{ display: 'none' }} onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
          <div style={{ fontWeight: 600 }}>Drop Acumatica exports here, or click to choose</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 4 }}>CSV or Excel</div>
        </label>

        {files.length > 0 && (
          <div style={{ marginTop: 14, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>
                <Th>File</Th><Th right>Rows</Th><Th right tip="Opportunities with an ID, a phone number and a created date. These get loaded.">Opportunities</Th>
                <Th right tip="Rows with no Opportunity ID, no usable phone number or no created date, plus the same opportunity listed twice. Left out.">Left out</Th>
                <Th tip="First and last Created On date in the file.">Dates</Th><Th>Status</Th><Th />
              </tr></thead>
              <tbody>
                {files.map(f => (
                  <React.Fragment key={f.id}>
                    <tr>
                      <td style={td()}>{f.name}</td>
                      <td style={td(true)}>{f.rowsIn != null ? fmt(f.rowsIn) : '…'}</td>
                      <td style={td(true)}>{f.p ? fmt(f.p.recs.length) : '—'}</td>
                      <td style={td(true)}>{f.p ? fmt(f.p.skipped + f.p.dupes) : '—'}</td>
                      <td style={td()}>{f.p && f.p.min != null ? `${fdate(dayToDate(f.p.min))} – ${fdate(dayToDate(f.p.max))}` : '—'}</td>
                      <td style={{ ...td(), color: f.status === 'error' ? '#9B2C22' : f.status === 'done' ? '#1F5A41' : 'var(--ink-soft)', whiteSpace: 'normal' }}>
                        {f.status === 'reading' ? 'Reading…' : f.status === 'error' ? f.error : f.status === 'loading' ? `Loading… ${f.progress || 0}%` : f.status === 'done' ? `Loaded ${fmt(f.loaded)}` : 'Ready'}
                      </td>
                      <td style={td()}>{!busy && f.status !== 'loading' && f.status !== 'done' && <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={() => setFiles(fs => fs.filter(x => x.id !== f.id))}>Remove</button>}</td>
                    </tr>
                    {f.p && f.status === 'ready' && f.p.recs.length > 0 && f.p.named < f.p.recs.length / 2 && (
                      <tr><td colSpan={7} style={{ ...td(), whiteSpace: 'normal', color: '#92400E', background: '#FFFBEB', fontSize: 12.5 }}>
                        Most rows in this file have no customer name. Add the <b>Account Name</b> column to the Acumatica export so bookings can be found by name.
                      </td></tr>
                    )}
                    {f.p && f.status === 'ready' && f.p.soft.length > 0 && (
                      <tr><td colSpan={7} style={{ ...td(), whiteSpace: 'normal', color: '#92400E', background: '#FFFBEB', fontSize: 12.5 }}>
                        This file has no {f.p.soft.map(k => LABEL[k]).join(', ')} column. It will still load, but bookings and revenue need Status, Stage and Amount to count.
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
              <button className="btn btn-primary" disabled={busy || !ready.length} onClick={run}>
                {ready.length ? `Load ${fmt(ready.reduce((t, f) => t + f.p.recs.length, 0))} opportunities` : 'Load'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: embedded ? 16 : 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>{embedded ? 'Acumatica import history' : 'Import history'}</h2>
          {hist && <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{fmt(hist.total)} opportunities in Command Center · newest created {fdate(hist.latest)} · Switchboard also refreshes them each weekday morning</span>}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><Th>When</Th><Th>Who</Th><Th>File</Th><Th right>Rows</Th><Th right tip="Opportunities added or updated.">Loaded</Th><Th right>Left out</Th><Th tip="First and last Created On date loaded.">Dates</Th></tr></thead>
            <tbody>
              {(hist?.batches || []).map((b, i) => (
                <tr key={i}>
                  <td style={td()}>{fdt(b.at)}</td><td style={td()}>{b.by || '—'}</td><td style={td()}>{b.file}</td>
                  <td style={td(true)}>{fmt(b.rows)}</td><td style={td(true)}>{fmt(b.loaded)}</td><td style={td(true)}>{fmt(b.skipped)}</td>
                  <td style={td()}>{fdate(b.min_on)} – {fdate(b.max_on)}</td>
                </tr>
              ))}
              {hist && !(hist.batches || []).length && <tr><td colSpan={7} style={{ ...td(), color: 'var(--ink-soft)' }}>No imports yet.</td></tr>}
              {!hist && <tr><td colSpan={7} style={{ ...td(), color: 'var(--ink-soft)' }}>Loading…</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
