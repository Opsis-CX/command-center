import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { usePayReview, cents, dayText, weekText, whenText, shortWhen } from '../lib/payReview'

// ============================================================
// MY INVOICES (Becky 12/31) — each agent reviews last week's invoice: "Looks right" or "Something's off".
// Closes Tuesday 12 PM ET (Corinne can move it). No answer = processed as shown; mistakes can be reported for 30 days after.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18 }
const th = { textAlign: 'left', fontSize: 12, fontWeight: 700, color: 'var(--ink-soft)', padding: '8px 8px', borderBottom: '1px solid var(--line)' }
const td = { fontSize: 14, padding: '8px 8px', borderBottom: '1px solid var(--line)' }
const R = { textAlign: 'right' }

function statusOf(i) {
  if (i.status === 'approved') return ['Approved', 'var(--ok, #15803d)']
  if (i.status === 'problem') return ['We’re looking into it', 'var(--warn, #b45309)']
  return i.closed ? ['Processed as shown', 'var(--ink-soft)'] : ['Waiting for you', 'var(--accent)']
}

export function InvoiceDetail({ inv, onAnswer, preview }) {
  const [off, setOff] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [st, color] = statusOf(inv)
  const canReport = new Date() < new Date(inv.late_until)
  const work = inv.lines.reduce((s, l) => s + Math.round(l.hours * l.rate * 100), 0)
  async function send(answer) {
    if (preview) return
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('pay_my_answer', { p_id: inv.id, p_answer: answer, p_note: note, p_total: inv.total_cents })
    setBusy(false)
    if (error) setErr(error.message); else { setOff(false); setNote('') }
    onAnswer && onAnswer()
  }
  return (
    <div style={box}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <div><div style={{ fontSize: 17, fontWeight: 700 }}>{weekText(inv.week_start)}</div><div style={{ fontSize: 13, fontWeight: 600, color, marginTop: 2 }}>{st}{inv.status === 'approved' && inv.answered_at ? ` ${shortWhen(inv.answered_at)}` : ''}</div></div>
        <div style={{ fontSize: 26, fontWeight: 800 }}>{cents(inv.total_cents)}</div>
      </div>
      {inv.reply && <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--canvas)', fontSize: 14 }}><b>Reply from Opsis CX:</b> {inv.reply}</div>}
      {inv.note && <div style={{ marginTop: 12, fontSize: 14 }}><b>You said:</b> {inv.note}</div>}
      <div style={{ overflowX: 'auto', marginTop: 12 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Day</th><th style={{ ...th, ...R }}>Logged in</th><th style={{ ...th, ...R }}>Not Ready</th><th style={{ ...th, ...R }}>Paid hours</th><th style={{ ...th, ...R }}>Rate</th><th style={{ ...th, ...R }}>Amount</th></tr></thead>
          <tbody>
            {inv.lines.map(l => <tr key={l.date}>
              <td style={td}>{dayText(l.date)}{l.kind === 'none' && !l.why && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>No interval that day</div>}{l.why && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{l.why}</div>}</td>
              <td style={{ ...td, ...R }}>{Number(l.login).toFixed(2)}</td><td style={{ ...td, ...R }}>{Number(l.not_ready).toFixed(2)}</td><td style={{ ...td, ...R, fontWeight: 600 }}>{Number(l.hours).toFixed(2)}</td>
              <td style={{ ...td, ...R }}>${Number(l.rate).toFixed(2)}</td><td style={{ ...td, ...R }}>{cents(Math.round(l.hours * l.rate * 100))}</td></tr>)}
            <tr style={{ fontWeight: 700 }}><td style={td}>Hours</td><td style={td} /><td style={td} /><td style={{ ...td, ...R }}>{Number(inv.hours).toFixed(2)}</td><td style={td} /><td style={{ ...td, ...R }}>{cents(work)}</td></tr>
            {inv.coaching_cents > 0 && <tr><td style={td} colSpan={5}>Coaching session</td><td style={{ ...td, ...R }}>{cents(inv.coaching_cents)}</td></tr>}
            {(inv.adjustments || []).map(a => <tr key={a.id}><td style={td} colSpan={5}>{a.label}</td><td style={{ ...td, ...R }}>{cents(a.cents)}</td></tr>)}
          </tbody>
        </table>
      </div>
      {inv.week_start >= '2027-01-04' && <p style={{ fontSize: 13, color: 'var(--ink-soft)', margin: '10px 0 0' }}>Paid hours are your Five9 login time minus Not Ready time.</p>}
      {err && <p role="alert" style={{ color: 'var(--failed)', fontSize: 14, margin: '12px 0 0' }}>{err}</p>}
      {!inv.closed && inv.status !== 'problem' && !off && <>
        <p style={{ fontSize: 14, margin: '14px 0 10px' }}>Please review your invoice by <b>{whenText(inv.deadline)}</b>. If we don’t hear from you, we’ll process it as shown. If you spot a mistake later, tell us within 30 days and we’ll include any correction in an upcoming payout.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {inv.status !== 'approved' && <button className="btn btn-primary" disabled={busy} onClick={() => send('approved')}>Looks right</button>}
          <button className="btn btn-ghost" disabled={busy} onClick={() => setOff(true)}>Something’s off</button>
        </div></>}
      {inv.closed && inv.status !== 'problem' && !off && canReport && <button className="btn btn-ghost" style={{ marginTop: 14 }} onClick={() => setOff(true)}>Report a mistake</button>}
      {inv.status === 'problem' && !off && <p style={{ fontSize: 14, margin: '14px 0 0' }}>Corinne has your note and will reply here.</p>}
      {off && <div style={{ marginTop: 14 }}>
        <label style={{ fontSize: 14, fontWeight: 600 }}>What looks wrong?<textarea autoFocus value={note} maxLength={1000} onChange={e => setNote(e.target.value)} rows={3} placeholder="Include the day and what you expected." style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 6, padding: 10, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', font: 'inherit', fontWeight: 400 }} /></label>
        <div style={{ display: 'flex', gap: 10, marginTop: 10 }}><button className="btn btn-primary" disabled={busy || !note.trim()} onClick={() => send('problem')}>Send to Corinne</button><button className="btn btn-ghost" onClick={() => setOff(false)}>Cancel</button></div>
      </div>}
    </div>
  )
}

export default function MyInvoices() {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('pay_my_invoices')
    if (error) { setErr('We couldn’t load your invoices. Refresh the page.'); setRows([]) } else { setErr(''); setRows(data || []) }
  }, [])
  useEffect(() => { load() }, [load])
  if (rows === null) return <p className="page-sub">Loading…</p>
  if (err) return <p role="alert" style={{ color: 'var(--failed)' }}>{err}</p>
  if (!rows.length) return <div style={box}>You don’t have any invoices to review yet. They open on Mondays for the week before.</div>
  const cur = rows.find(r => r.id === open) || rows[0]
  return (
    <div style={{ maxWidth: 820, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      <InvoiceDetail key={cur.id} inv={cur} onAnswer={load} />
      {rows.length > 1 && <div style={{ ...box, padding: 0, overflow: 'hidden' }}>
        {rows.map(r => { const [s, c] = statusOf(r); return (
          <button key={r.id} onClick={() => { setOpen(r.id); window.scrollTo(0, 0) }} aria-pressed={r.id === cur.id} style={{ display: 'flex', width: '100%', gap: 12, justifyContent: 'space-between', flexWrap: 'wrap', padding: '12px 16px', border: 0, borderBottom: '1px solid var(--line)', background: r.id === cur.id ? 'var(--canvas)' : 'transparent', color: 'var(--ink)', font: 'inherit', fontSize: 14, cursor: 'pointer', textAlign: 'left' }}>
            <span style={{ fontWeight: 600 }}>{weekText(r.week_start)}</span><span style={{ color: c }}>{s}</span><span style={{ fontWeight: 700 }}>{cents(r.total_cents)}</span>
          </button>) })}
      </div>}
    </div>
  )
}

// Card at the top of the home page until they answer or the review closes.
export function InvoiceReadyCard() {
  const acc = usePayReview(), nav = useNavigate()
  const [inv, setInv] = useState(null)
  useEffect(() => {
    if (!acc?.mine) return
    let on = true
    supabase.rpc('pay_my_invoices').then(({ data }) => { if (on) setInv((data || []).find(r => r.status === 'waiting' && !r.closed) || null) })
    return () => { on = false }
  }, [acc?.mine])
  if (!inv) return null
  return (
    <div style={{ ...box, borderLeft: '4px solid var(--accent)', marginBottom: 16, display: 'flex', gap: 14, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
      <div><div style={{ fontWeight: 700, fontSize: 16 }}>Your invoice is ready to review: {cents(inv.total_cents)}</div><div style={{ fontSize: 14, color: 'var(--ink-soft)', marginTop: 2 }}>{weekText(inv.week_start)}. Please review it by {whenText(inv.deadline)}.</div></div>
      <button className="btn btn-primary" onClick={() => nav('/my-invoices')}>Review invoice</button>
    </div>
  )
}
