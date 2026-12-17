// ============================================================
//  ExtensionsAdmin — 12/15 (Becky). Phone setup → "People & extensions" (account admins).
//  Everyone who isn't a CSR gets an extension: GMs, sales, technicians, billing, office.
//  Load them from a spreadsheet (CSV) or add one at a time; groups ring whoever is Available.
//  Columns: name, role, ext, brand, location, email, cell, direct_number, ring_on (computer | cell | both), groups ("A; B")
//  An email that matches a portal login links the extension to that login (so it can ring their computer).
//  Data: cx_ext_admin_list / cx_ext_import / cx_ext_remove.
// ============================================================
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

const COLS = ['name', 'role', 'ext', 'brand', 'location', 'email', 'cell', 'direct_number', 'ring_on', 'groups']
const fmtPhone = v => { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (v || '') }
const DOT = { available: '#2F7D5B', on_call: '#C2562A', busy: '#E0A82A', off: '#B9B5AA' }
const STL = { available: 'Available', on_call: 'On a call', busy: 'Busy', off: 'Off' }
const RINGS = { computer: 'Computer', cell: 'Cell', both: 'Computer + cell' }

// small CSV reader (quotes, commas and new lines inside quotes)
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') q = false; else cell += c; continue }
    if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(x => String(x).trim() !== ''))
}
function toRows(text) {
  const all = parseCsv(text.replace(/^﻿/, ''))
  if (!all.length) return []
  const head = all[0].map(h => String(h).trim().toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, ''))
  const alias = { extension: 'ext', ext_number: 'ext', full_name: 'name', title: 'role', job_title: 'role', mobile: 'cell', cell_phone: 'cell', cell_number: 'cell', direct: 'direct_number', direct_line: 'direct_number', rings_on: 'ring_on', ring: 'ring_on', group: 'groups' }
  const keys = head.map(h => alias[h] || h)
  return all.slice(1).map(r => {
    const o = {}
    keys.forEach((k, i) => { if (COLS.includes(k)) o[k] = String(r[i] ?? '').trim() })
    if (o.ring_on) o.ring_on = /both/i.test(o.ring_on) ? 'both' : /cell|mobile|phone/i.test(o.ring_on) ? 'cell' : /comp|web|desk|browser/i.test(o.ring_on) ? 'web' : ''
    if (!o.ring_on) delete o.ring_on
    if (o.groups === undefined) delete o.groups
    return o
  })
}

export default function ExtensionsAdmin({ args, can, plain = false }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [add, setAdd] = useState(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('cx_ext_admin_list', args({ p_client: null }))
    if (error) setErr(error.message); else { setD(data); setErr('') }
  }, [args])
  useEffect(() => { load() }, [load])

  const people = useMemo(() => (d?.people || []).filter(p => !q || [p.name, p.role, p.ext, p.brand, p.location, (p.groups || []).join(' ')].join(' ').toLowerCase().includes(q.toLowerCase())), [d, q])

  async function runImport(rows, replaceGroups = true) {
    setBusy(true); setMsg(''); setErr('')
    const { data, error } = await supabase.rpc('cx_ext_import', args({ p_client: null, p_rows: rows, p_replace_groups: replaceGroups }))
    setBusy(false)
    if (error) { setErr(error.message); return false }
    const e = data?.errors || []
    setMsg(`Added ${data?.added || 0}, updated ${data?.updated || 0}.` + (e.length ? ` ${e.length} row${e.length === 1 ? '' : 's'} need a fix: ` + e.slice(0, 5).map(x => `row ${x.row + 1}: ${x.error}`).join('; ') : ''))
    setPreview(null); setAdd(null); load()
    return true
  }
  async function onFile(f) {
    if (!f) return
    const text = await f.text()
    const rows = toRows(text)
    if (!rows.length) { setErr('That file has no rows. Use the template.'); return }
    setPreview({ name: f.name, rows })
  }
  function template() {
    const lines = [COLS.join(','), 'Joey Brown,GM,2104,Apple Door,Richmond,joey.brown@example.com,804-555-7781,,both,Richmond Managers', 'Mike R.,Technician,2131,Apple Door,Richmond,,804-555-0110,,cell,Richmond Techs']
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'extensions-template.csv'; document.body.appendChild(a); a.click(); a.remove()
  }
  async function remove(p) {
    if (!window.confirm(`Turn off ${p.name}'s extension (${p.ext})? Transfers to them stop right away.`)) return
    const { error } = await supabase.rpc('cx_ext_remove', args({ p_client: null, p_id: p.id }))
    if (error) setErr(error.message); else load()
  }

  // 12/16 (Becky): delete for good (Turn off keeps them for history)
  async function del(p) {
    if (!window.confirm(`Delete ${p.name} (ext ${p.ext}) from the directory? This can't be undone.`)) return
    const { error } = await supabase.rpc('cx_ext_delete', args({ p_client: null, p_id: p.id }))
    if (error) setErr(error.message); else { setMsg(`${p.name} deleted.`); load() }
  }

  if (err && !d) return <div style={S.card}><b>Couldn’t load people.</b><p style={S.mut}>{err}</p></div>
  if (!d) return <div style={S.card}>Loading people…</div>

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={S.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{plain ? 'Transfer directory' : 'People & extensions'}</div>
            <div style={S.mut}>{plain ? 'Managers and other staff your agents can transfer a call to. Their calls ring their computer, their cell, or both. Customer calls themselves go through your queues to the first available agent.' : 'GMs, sales, technicians, billing and office staff. CSRs transfer to them (or their groups) from the call screen. Calls ring their computer, their cell, or both.'}</div>
          </div>
          {can && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button style={S.btn} onClick={template}>Download template</button>
            <label style={{ ...S.btn, display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>Import spreadsheet (CSV)
              <input type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} /></label>
            <button style={{ ...S.btn, background: '#14302A', color: '#fff', borderColor: '#14302A' }} onClick={() => setAdd({ ring_on: 'both' })}>＋ Add a person</button>
          </div>}
        </div>
        {msg && <div style={S.ok}>{msg}</div>}
        {err && <div style={S.err}>{err}</div>}
      </div>

      {preview && (
        <div style={S.card}>
          <div style={{ fontWeight: 700 }}>Check before importing · {preview.name} · {preview.rows.length} people</div>
          <div style={S.mut}>Matched on extension: existing extensions are updated, new ones added.{plain ? '' : ' Group lists replace each person’s groups.'}</div>
          <div style={{ overflowX: 'auto', marginTop: 10, maxHeight: 320 }}>
            <table style={S.tbl}><thead><tr>{COLS.map(c => <th key={c} style={S.th}>{c.replace('_', ' ')}</th>)}</tr></thead>
              <tbody>{preview.rows.slice(0, 50).map((r, n) => <tr key={n}>{COLS.map(c => <td key={c} style={{ ...S.td, ...((c === 'name' || c === 'ext') && !r[c] ? { background: '#FBE3E1' } : {}) }}>{r[c] || ''}</td>)}</tr>)}</tbody></table>
            {preview.rows.length > 50 && <div style={S.mut}>…and {preview.rows.length - 50} more</div>}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button disabled={busy} style={{ ...S.btn, background: '#14302A', color: '#fff', borderColor: '#14302A' }} onClick={() => runImport(preview.rows)}>{busy ? 'Importing…' : `Import ${preview.rows.length}`}</button>
            <button style={S.btn} onClick={() => setPreview(null)}>Cancel</button>
          </div>
        </div>
      )}

      {add && (
        <div style={S.card}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>{add.id ? 'Edit' : 'Add'} a person</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
            {(plain ? [['name', 'Name'], ['role', 'Role (Store manager, Billing…)'], ['ext', 'Extension'], ['location', 'Location (optional)'], ['email', 'Portal login email (optional)'], ['cell', 'Cell'], ['direct_number', 'Direct number (optional)']] : [['name', 'Name'], ['role', 'Role (GM, Sales, Technician…)'], ['ext', 'Extension'], ['brand', 'Brand'], ['location', 'Location'], ['email', 'Portal login email (optional)'], ['cell', 'Cell'], ['direct_number', 'Direct number (optional)'], ['groups', 'Groups (separate with ;)']]).map(([k, l]) => (
              <label key={k} style={S.fl}>{l}<input value={add[k] || ''} onChange={e => setAdd(a => ({ ...a, [k]: e.target.value }))} style={S.input} /></label>
            ))}
            <label style={S.fl}>Rings on<select value={add.ring_on || 'both'} onChange={e => setAdd(a => ({ ...a, ring_on: e.target.value }))} style={S.input}><option value="both">Computer + cell</option><option value="web">Computer</option><option value="cell">Cell</option></select></label>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button disabled={busy || !add.name || !add.ext} style={{ ...S.btn, background: '#14302A', color: '#fff', borderColor: '#14302A' }} onClick={() => { const r = {}; COLS.forEach(c => { if ((!plain || c !== 'groups') && add[c] !== undefined && add[c] !== null) r[c] = String(add[c]) }); runImport([r], !plain) }}>Save</button>
            <button style={S.btn} onClick={() => setAdd(null)}>Cancel</button>
          </div>
          <div style={{ ...S.mut, marginTop: 6 }}>Without a portal login, calls ring their cell only.</div>
        </div>
      )}

      <div style={S.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ fontWeight: 700 }}>{(d.people || []).filter(p => p.active).length} people{plain ? '' : ` · ${(d.groups || []).filter(g => g.active).length} groups`}</div>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={plain ? 'Search name, role, location' : 'Search name, role, location, group'} aria-label="Search people" style={{ ...S.input, width: 260 }} />
        </div>
        {(d.people || []).length === 0 ? <p style={S.mut}>Nobody yet. Download the template, fill it in, and import it.</p> : (
          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table style={S.tbl}>
              <thead><tr>{['Name', 'Role', 'Ext', 'Location', 'Rings', 'Cell', ...(plain ? [] : ['Groups']), 'Status', ''].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
              <tbody>{people.map(p => (
                <tr key={p.id} style={p.active ? null : { opacity: 0.5 }}>
                  <td style={S.td}><b>{p.name}</b>{!p.has_login && <div style={S.mut}>no portal login</div>}</td>
                  <td style={S.td}>{p.role || ''}</td>
                  <td style={S.td}>{p.ext}</td>
                  <td style={S.td}>{[p.brand, p.location].filter(Boolean).join(' · ')}</td>
                  <td style={S.td}>{RINGS[p.rings] || ''}</td>
                  <td style={S.td}>{fmtPhone(p.cell)}</td>
                  {!plain && <td style={S.td}>{(p.groups || []).join(', ')}</td>}
                  <td style={S.td}>{p.active ? <span><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 8, background: DOT[p.state], marginRight: 6 }} />{STL[p.state]}</span> : 'Turned off'}</td>
                  <td style={{ ...S.td, whiteSpace: 'nowrap' }}>{can && <>
                    <button style={S.btnSm} onClick={() => setAdd({ ...p, ring_on: p.ring_on, groups: (p.groups || []).join('; ') })}>Edit</button>
                    {p.active ? <button style={{ ...S.btnSm, marginLeft: 4 }} onClick={() => remove(p)}>Turn off</button>
                      : <button style={{ ...S.btnSm, marginLeft: 4 }} onClick={() => runImport([{ name: p.name, ext: p.ext, active: 'true' }], false)}>Turn on</button>}
                    <button style={{ ...S.btnSm, marginLeft: 4, color: 'light-dark(#B42318, #ff9b8f)' }} onClick={() => del(p)}>Delete</button>
                  </>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

const S = {
  card: { background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#E4E0D6, #2a3439)', borderRadius: 14, padding: '16px 18px' },
  mut: { fontSize: 12.5, color: 'light-dark(#6B6A63, #9fb4bb)', marginTop: 4, lineHeight: 1.45 },
  ok: { marginTop: 10, fontSize: 13, color: '#1F5A41', fontWeight: 600 },
  err: { marginTop: 10, fontSize: 13, color: '#A8441A' },
  btn: { padding: '0 12px', minHeight: 38, fontSize: 13, fontWeight: 600, borderRadius: 9, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit' },
  btnSm: { padding: '0 9px', minHeight: 30, fontSize: 12, fontWeight: 600, borderRadius: 8, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit' },
  input: { padding: '7px 9px', minHeight: 36, fontSize: 13.5, borderRadius: 8, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' },
  fl: { display: 'grid', gap: 4, fontSize: 12, fontWeight: 600 },
  tbl: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'left', fontSize: 11.5, fontWeight: 700, color: 'light-dark(#6B6A63, #9fb4bb)', padding: '7px 8px', borderBottom: '1px solid light-dark(#E4E0D6, #2a3439)', whiteSpace: 'nowrap' },
  td: { padding: '8px', borderBottom: '1px solid light-dark(#F0EDE5, #2a3439)', verticalAlign: 'top' },
}
