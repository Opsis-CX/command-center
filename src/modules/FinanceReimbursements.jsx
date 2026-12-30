import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { money, todayET, fmtDate, downloadCsv, panel } from './financeBits'
import { routeText } from './Mileage'
import { pbox } from '../lib/pageCfg'

// Finance › Reimbursements (Becky 12/30): who is owed what, mark it paid back, and the mileage report.
const th = { textAlign: 'left', padding: '8px 10px', fontSize: 12, fontWeight: 700, color: 'var(--ink-soft)', borderBottom: '2px solid var(--line)', whiteSpace: 'nowrap' }
const td = { padding: '9px 10px', fontSize: 13.5, borderBottom: '1px solid var(--line)', verticalAlign: 'top' }

export default function FinanceReimbursements({ lookups, flash, goReview }) {
  const [rows, setRows] = useState(null)
  const [waiting, setWaiting] = useState([])
  const [drives, setDrives] = useState([])
  const [paidOn, setPaidOn] = useState(todayET())
  const [note, setNote] = useState('')
  const [from, setFrom] = useState(todayET().slice(0, 8) + '01')
  const [to, setTo] = useState(todayET())
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const who = (id) => lookups.people[id] || 'Someone'

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      supabase.from('finance_purchases').select('id,purchase_date,vendor,description,amount,paid_by,voided,finance_reimbursements(paid_on,note)').eq('reimbursable', true).eq('voided', false).order('purchase_date', { ascending: false }).limit(1000),
      supabase.from('finance_submissions').select('id,submitted_by,amount').eq('reimburse', true).eq('status', 'received'),
    ])
    if (p.error || s.error) setErr((p.error || s.error).message)
    setRows((p.data || []).map(r => ({ ...r, paid: Array.isArray(r.finance_reimbursements) ? r.finance_reimbursements[0] : r.finance_reimbursements })))
    setWaiting(s.data || [])
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!from || !to) return
    supabase.from('mileage_drives').select('*').eq('status', 'ended').gte('drive_date', from).lte('drive_date', to).order('started_at', { ascending: false }).limit(1000)
      .then(({ data, error }) => { if (error) setErr(error.message); setDrives(data || []) })
  }, [from, to])

  const owed = useMemo(() => {
    const m = {}
    for (const r of rows || []) if (!r.paid) (m[r.paid_by || ''] ||= []).push(r)
    return Object.entries(m)
  }, [rows])
  const sum = (list, k = 'amount') => list.reduce((s, r) => s + Number(r[k] || 0), 0)

  async function pay(list, key) {
    if (!paidOn) return setErr('Choose the date it was paid.')
    setBusy(key); setErr('')
    let done = 0
    for (const r of list) {
      const { error } = await supabase.rpc('finance_mark_reimbursed', { p_purchase: r.id, p_on: paidOn, p_note: note.trim() || null })
      if (error) { setErr(error.message); break }
      done++
    }
    if (done) flash(`${money(sum(list.slice(0, done)))} recorded as paid back.`)
    await load(); setBusy('')
  }
  async function exportMiles() {
    await supabase.rpc('finance_log_event', { p_action: 'export', p_table: 'mileage_drives', p_note: `Mileage CSV, ${drives.length} rows` })
    downloadCsv(`mileage-${from}-to-${to}.csv`, ['Date', 'Person', 'Purpose', 'Route', 'Started', 'Ended', 'Miles', 'Rate', 'Amount', 'Sent for reimbursement'],
      drives.map(d => [d.drive_date, who(d.profile_id), d.purpose, routeText(d), new Date(d.started_at).toLocaleString('en-US'), new Date(d.ended_at).toLocaleString('en-US'), d.miles, d.rate, Number(d.amount).toFixed(2), d.submission_id ? 'Yes' : 'No']))
  }

  if (!rows) return <p className="page-sub">Loading…</p>
  const paid = rows.filter(r => r.paid).slice(0, 50)
  return (
    <div>
      {err && <div className="login-err" role="alert">{err}</div>}
      {waiting.length > 0 && <div style={{ ...panel, marginBottom: 16, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <span><b>{waiting.length} waiting for your review</b>, {money(sum(waiting))}. Approve them first, then they show here to pay.</span>
        {goReview && <button className="btn btn-primary" onClick={goReview}>Review them</button>}
      </div>}

      <h2 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 10px' }}>To pay back</h2>
      {owed.length === 0 ? <p className="page-sub">Nobody is owed anything right now.</p> : <>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <div className="field" style={{ margin: 0 }}><label htmlFor="rb-on">Paid on</label><input id="rb-on" type="date" value={paidOn} onChange={e => setPaidOn(e.target.value)} /></div>
          <div className="field" style={{ margin: 0, flex: 1, minWidth: 180 }}><label htmlFor="rb-note">Note</label><input id="rb-note" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. added to the Jan 15 pay run" /></div>
        </div>
        {owed.map(([id, list]) => (
          <div key={id} style={{ ...panel, marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
              <b>{who(id)}: {money(sum(list))}</b>
              <button className="btn btn-primary" disabled={!!busy} onClick={() => pay(list, id)}>{busy === id ? 'Saving…' : list.length > 1 ? `Mark all ${list.length} paid back` : 'Mark paid back'}</button>
            </div>
            {list.map(r => <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
              <span>{fmtDate(r.purchase_date)} · {r.description || r.vendor}</span>
              <span style={{ whiteSpace: 'nowrap' }}>{money(r.amount)}{list.length > 1 && <button className="btn btn-ghost" style={{ fontSize: 12, padding: '3px 9px', marginLeft: 8 }} disabled={!!busy} onClick={() => pay([r], r.id)}>Paid</button>}</span>
            </div>)}
          </div>
        ))}
      </>}

      <h2 style={{ fontSize: 17, fontWeight: 700, margin: '26px 0 10px' }}>Mileage report</h2>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <div className="field" style={{ margin: 0 }}><label htmlFor="rb-f">From</label><input id="rb-f" type="date" value={from} onChange={e => setFrom(e.target.value)} /></div>
        <div className="field" style={{ margin: 0 }}><label htmlFor="rb-t">To</label><input id="rb-t" type="date" value={to} onChange={e => setTo(e.target.value)} /></div>
        {pbox('finance.export') && <button className="btn btn-ghost" disabled={!drives.length} onClick={exportMiles}>Export CSV</button>}
      </div>
      {drives.length === 0 ? <p className="page-sub">No drives in these dates.</p> : <div style={{ ...panel, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
          <thead><tr><th style={th}>Date</th><th style={th}>Person</th><th style={th}>Drive</th><th style={{ ...th, textAlign: 'right' }}>Miles</th><th style={{ ...th, textAlign: 'right' }}>Amount</th><th style={th}>Sent</th></tr></thead>
          <tbody>{drives.map(d => <tr key={d.id}><td style={td}>{fmtDate(d.drive_date)}</td><td style={td}>{who(d.profile_id)}</td>
            <td style={td}><div style={{ fontWeight: 600 }}>{d.purpose}</div><div style={{ color: 'var(--ink-soft)', fontSize: 12.5 }}>{routeText(d)}</div></td>
            <td style={{ ...td, textAlign: 'right' }}>{d.miles}</td><td style={{ ...td, textAlign: 'right' }}>{money(d.amount)}</td><td style={td}>{d.submission_id ? 'Yes' : 'Not yet'}</td></tr>)}</tbody>
          <tfoot><tr><td style={{ ...td, fontWeight: 700 }} colSpan={3}>{drives.length} drives</td><td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{sum(drives, 'miles').toFixed(1)}</td><td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{money(sum(drives))}</td><td style={td}></td></tr></tfoot>
        </table></div>}

      <h2 style={{ fontSize: 17, fontWeight: 700, margin: '26px 0 10px' }}>Paid back</h2>
      {paid.length === 0 ? <p className="page-sub">Nothing paid back yet.</p> : paid.map(r => <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--line)', fontSize: 13.5 }}>
        <span>{who(r.paid_by)} · {r.description || r.vendor}<span style={{ color: 'var(--ink-soft)' }}> · paid {fmtDate(r.paid.paid_on)}{r.paid.note ? `, ${r.paid.note}` : ''}</span></span><b>{money(r.amount)}</b></div>)}
    </div>
  )
}
