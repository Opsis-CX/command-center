import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { cents, dayText, weekText, whenText, shortWhen } from '../lib/payReview'
import { InvoiceDetail } from './MyInvoices'

// Weekly invoice review, Becky and Corinne's side (12/31). Sits at the top of Reporting Hub > Weekly Payroll.
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 16 }
const inp = { padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', font: 'inherit', fontSize: 14, boxSizing: 'border-box' }
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const lastWeek = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7); return ymd(d) }
const ORDER = { problem: 0, flag: 1, waiting: 2, processed: 3, approved: 4 }
export const payStatus = (r, week, visible) => r.status === 'problem' ? ['problem', 'Something’s off'] : r.status === 'approved' ? ['approved', 'Approved'] : !visible ? ['waiting', 'Not sent to agents'] : week?.closed ? ['processed', 'Processed as shown'] : ['waiting', 'No answer yet']
const COLOR = { problem: 'var(--failed, #b91c1c)', approved: 'var(--ok, #15803d)', waiting: 'var(--ink-soft)', processed: 'var(--ink-soft)' }
const EVENTS = { approved: 'approved it', problem: 'said something’s off', edited: 'changed hours or rate', 'added extra': 'added an extra line', 'removed extra': 'removed an extra line', 'sent back': 'sent it back to the agent' }

export default function PayReviewBoard({ onStatus, download }) {
  const loc = useLocation()
  const asked = new URLSearchParams(loc.search).get('payweek')
  const [week, setWeek] = useState(asked || lastWeek())
  const [d, setD] = useState(undefined)
  const [open, setOpen] = useState(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [dl, setDl] = useState(null)
  const [ask, setAsk] = useState(false)
  useEffect(() => { if (asked) setWeek(asked) }, [asked])
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('pay_week_board', { p_week: week })
    if (error) setErr('We couldn’t load the invoices. Refresh the page.')
    setD(data || null)
  }, [week])
  useEffect(() => { setOpen(null); setDl(null); load() }, [load])
  const run = async (fn, args, ok) => {
    setBusy(true); setErr(''); setMsg('')
    const { data, error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setErr(error.message); return false }
    setMsg(typeof ok === 'function' ? ok(data) : ok); await load(); return true
  }
  const rows = useMemo(() => (d?.rows || []).map(r => {
    const [key, label] = payStatus(r, d.week, d.visible), flags = r.lines.filter(l => l.flag && !l.edited)
    return { ...r, key, label, flags, rank: ORDER[key === 'waiting' && flags.length ? 'flag' : key] }
  }).sort((a, b) => a.rank - b.rank || a.agent_name.localeCompare(b.agent_name)), [d])
  useEffect(() => { onStatus && onStatus(d ? { week, by: Object.fromEntries(rows.map(r => [r.profile_id, r.label])) } : null) }, [rows]) // eslint-disable-line
  if (d === undefined || d === null) return err ? <p role="alert" style={{ color: 'var(--failed)' }}>{err}</p> : null // null = not Becky or Corinne

  const n = (k) => rows.filter(r => r.key === k).length
  const weeks = [...new Set([lastWeek(), week, ...d.weeks])].sort().reverse()
  const total = rows.reduce((s, r) => s + r.total_cents, 0)
  const counts = d.visible ? [`${n('approved')} approved`, `${n('problem')} to fix`, d.week?.closed ? `${n('processed')} processed as shown` : `${n('waiting')} no answer`] : [`${rows.length} invoices`, 'not sent to agents']
  function exportCsv() {
    download(`agent-invoices_${week}.csv`, [['Agent', 'Paid hours', 'Hours pay', 'Coaching', 'Extra', 'Total', 'Status', 'Answered', 'Note'],
      ...rows.map(r => [r.agent_name, Number(r.hours).toFixed(2), ((r.total_cents - r.coaching_cents - r.adjust_cents) / 100).toFixed(2), (r.coaching_cents / 100).toFixed(2), (r.adjust_cents / 100).toFixed(2), (r.total_cents / 100).toFixed(2), r.label, r.answered_at ? shortWhen(r.answered_at) : '', r.note || '']),
      ['TOTAL', rows.reduce((s, r) => s + Number(r.hours), 0).toFixed(2), '', '', '', (total / 100).toFixed(2), '', '', '']])
  }
  return (
    <section style={{ marginBottom: 28 }} aria-label="Invoice review">
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 18 }}>Invoice review</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select aria-label="Week" value={week} onChange={e => setWeek(e.target.value)} style={inp}>{weeks.map(w => <option key={w} value={w}>{weekText(w)}</option>)}</select>
          <button className="btn btn-ghost" disabled={busy} onClick={() => run('pay_week_refresh', { p_week: week }, (k) => `Hours updated from Five9 for ${k} agents.`)}>Refresh hours</button>
          <button className="btn btn-ghost" disabled={!rows.length} onClick={exportCsv}>Export</button>
        </div>
      </div>
      <div style={{ ...box, marginBottom: 12, display: 'flex', gap: 12, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', fontSize: 14 }}>
        <span>{d.live_from ? <><b>On for agents,</b> starting with {weekText(d.live_from)}.</> : <><b>Only Becky and Corinne can see this.</b> Agents don’t see anything yet.</>}</span>
        {!ask ? <button className={'btn ' + (d.live_from ? 'btn-ghost' : 'btn-primary')} onClick={() => setAsk(true)}>{d.live_from ? 'Hide from agents' : 'Show to agents'}</button>
          : <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{d.live_from ? 'Agents won’t see any invoices. Hide them?' : 'Agents get their first invoice next Monday at 8 AM ET, for this week’s hours. Turn it on?'}
            <button className="btn btn-primary" disabled={busy} onClick={async () => { await run('pay_go_live', { p_on: !d.live_from }, d.live_from ? 'Hidden from agents.' : 'On. Agents get their first invoice next Monday.'); setAsk(false) }}>Yes</button><button className="btn btn-ghost" onClick={() => setAsk(false)}>Cancel</button></span>}
      </div>
      {msg && <p role="status" style={{ color: 'var(--ok, #15803d)', fontSize: 14 }}>{msg}</p>}
      {err && <p role="alert" style={{ color: 'var(--failed)', fontSize: 14 }}>{err}</p>}
      {d.unlinked.length > 0 && <p style={{ ...box, borderLeft: '4px solid var(--warn, #b45309)', fontSize: 14, margin: '0 0 12px' }}><b>Not on any invoice:</b> {d.unlinked.map(u => `${u.name} (${Number(u.hours).toFixed(2)} hours)`).join(', ')}. Their Five9 name isn’t connected to a Command Center profile.</p>}
      {d.week?.late_data && <p style={{ ...box, borderLeft: '4px solid var(--warn, #b45309)', fontSize: 14, margin: '0 0 12px' }}>Sunday’s Five9 hours were late. Refresh the hours before you send payroll.</p>}
      {!rows.length ? <div style={box}>No invoices for this week yet. They’re created Monday at 8 AM ET, or press Refresh hours once the week is over.</div> : <>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'center', marginBottom: 8, fontSize: 14 }}>
          <span><b>{counts.join(', ')}</b> · {cents(total)} total</span>
          {d.week && <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{d.week.closed ? 'Closed' : 'Closes'} {whenText(d.week.deadline)}
            {dl === null ? d.week.opened_at && <button className="btn btn-ghost" onClick={() => setDl('')}>Change</button> : <><input aria-label="New deadline, Eastern time" type="datetime-local" value={dl} onChange={e => setDl(e.target.value)} style={inp} /> ET <button className="btn btn-primary" disabled={!dl || busy} onClick={async () => { if (await run('pay_week_deadline', { p_week: week, p_local: dl }, 'Deadline changed.')) setDl(null) }}>Save</button><button className="btn btn-ghost" onClick={() => setDl(null)}>Cancel</button></>}</span>}
        </div>
        <div style={{ ...box, padding: 0, overflow: 'hidden' }}>
          {rows.map(r => <div key={r.id} style={{ borderBottom: '1px solid var(--line)' }}>
            <button aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) minmax(0,1.6fr) auto', gap: 12, width: '100%', padding: '12px 16px', border: 0, background: open === r.id ? 'var(--canvas)' : 'transparent', color: 'var(--ink)', font: 'inherit', fontSize: 14, cursor: 'pointer', textAlign: 'left', alignItems: 'center' }}>
              <span><b>{open === r.id ? '▾' : '▸'} {r.agent_name}</b>{!r.active && <span style={{ color: 'var(--ink-soft)' }}> (no longer active, can’t log in)</span>}
                {r.flags.length > 0 && <span style={{ display: 'block', fontSize: 12.5, color: 'var(--warn, #b45309)' }}>Check {r.flags.length === 1 ? `${dayText(r.flags[0].date)}: ${r.flags[0].flag}` : `${r.flags.length} days`}</span>}</span>
              <span style={{ color: COLOR[r.key], fontWeight: 600 }}>{r.label}{r.key === 'approved' && r.answered_at && <span style={{ fontWeight: 400 }}> {shortWhen(r.answered_at)}</span>}
                {r.key === 'problem' && r.note && <span style={{ display: 'block', fontWeight: 400, color: 'var(--ink)', overflowWrap: 'anywhere' }}>“{r.note}”</span>}
                {r.needs_send && <span style={{ display: 'block', fontSize: 12.5, color: 'var(--warn, #b45309)' }}>Changed, not sent back yet</span>}</span>
              <span style={{ textAlign: 'right' }}><b>{cents(r.total_cents)}</b><span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-soft)' }}>{Number(r.hours).toFixed(2)} hours</span></span>
            </button>
            {open === r.id && <Editor key={r.updated_at} r={r} d={d} run={run} busy={busy} />}
          </div>)}
        </div></>}
    </section>
  )
}

function Editor({ r, d, run, busy }) {
  const [day, setDay] = useState(null)
  const [f, setF] = useState({})
  const [x, setX] = useState({ label: '', amt: '' })
  const [reply, setReply] = useState('')
  const [see, setSee] = useState(false)
  const pick = (l) => { setDay(l.date); setF({ hours: String(l.hours), rate: String(Number(l.rate)), why: l.why || '' }) }
  const amt = Math.round(Number(String(x.amt).replace(/[$,\s]/g, '')) * 100)
  const td = { padding: '7px 8px', borderBottom: '1px solid var(--line)', fontSize: 13.5 }, R = { ...td, textAlign: 'right' }
  return (
    <div style={{ padding: '4px 16px 18px', background: 'var(--canvas)' }}>
      <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr style={{ color: 'var(--ink-soft)', fontSize: 12 }}><th style={{ ...td, fontSize: 12 }} align="left">Day</th><th style={R}>Scheduled</th><th style={R}>Logged in</th><th style={R}>Not Ready</th><th style={R}>Paid hours</th><th style={R}>Rate</th><th style={R}>Amount</th><th style={R} aria-label="Edit" /></tr></thead>
        <tbody>{r.lines.map(l => <React.Fragment key={l.date}><tr>
          <td style={td}>{dayText(l.date)} <span style={{ color: 'var(--ink-soft)' }}>{{ lsa: 'LSA', phones: 'Phones', both: 'LSA and phones' }[l.kind] || ''}</span>{l.edited ? <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Changed: {l.why}</div> : l.flag && <div style={{ fontSize: 12, color: 'var(--warn, #b45309)' }}>{l.flag}</div>}</td>
          <td style={R}>{Number(l.scheduled).toFixed(2)}</td><td style={R}>{Number(l.login).toFixed(2)}</td><td style={R}>{Number(l.not_ready).toFixed(2)}</td><td style={{ ...R, fontWeight: 700 }}>{Number(l.hours).toFixed(2)}</td><td style={R}>${Number(l.rate).toFixed(2)}</td><td style={R}>{cents(Math.round(l.hours * l.rate * 100))}</td>
          <td style={R}><button className="btn btn-ghost" aria-label={`Edit ${dayText(l.date)}`} onClick={() => pick(l)}>Edit</button></td></tr>
          {day === l.date && <tr><td colSpan={8} style={td}><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
            <label style={{ fontSize: 12 }}>Paid hours<br /><input style={{ ...inp, width: 90 }} inputMode="decimal" value={f.hours} onChange={e => setF({ ...f, hours: e.target.value })} /></label>
            <label style={{ fontSize: 12 }}>Rate<br /><input style={{ ...inp, width: 90 }} inputMode="decimal" value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} /></label>
            <label style={{ fontSize: 12, flex: '1 1 200px' }}>Reason (the agent sees this)<br /><input style={{ ...inp, width: '100%' }} maxLength={200} value={f.why} onChange={e => setF({ ...f, why: e.target.value })} /></label>
            <button className="btn btn-primary" disabled={busy || !f.why.trim() || f.hours === '' || f.rate === '' || isNaN(+f.hours) || isNaN(+f.rate)} onClick={() => run('pay_invoice_edit', { p_id: r.id, p_date: l.date, p_hours: +f.hours, p_rate: +f.rate, p_why: f.why }, `${r.agent_name}’s invoice was updated.`)}>Save</button><button className="btn btn-ghost" onClick={() => setDay(null)}>Cancel</button></div></td></tr>}
        </React.Fragment>)}
          {r.coaching_cents > 0 && <tr><td style={td} colSpan={6}>Coaching session</td><td style={R}>{cents(r.coaching_cents)}</td><td style={R} /></tr>}
          {r.adjustments.map(a => <tr key={a.id}><td style={td} colSpan={6}>{a.label}</td><td style={R}>{cents(a.cents)}</td><td style={R}><button className="btn btn-ghost" disabled={busy} aria-label={`Remove ${a.label}`} onClick={() => run('pay_invoice_adjust', { p_id: r.id, p_label: '', p_cents: 0, p_remove: a.id }, 'Removed.')}>Remove</button></td></tr>)}
        </tbody></table></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginTop: 12 }}>
        <label style={{ fontSize: 12, flex: '1 1 220px' }}>Add something extra (bonus, token payout, correction)<br /><input style={{ ...inp, width: '100%' }} maxLength={120} value={x.label} onChange={e => setX({ ...x, label: e.target.value })} /></label>
        <label style={{ fontSize: 12 }}>Amount<br /><input style={{ ...inp, width: 100 }} inputMode="decimal" placeholder="$0.00" value={x.amt} onChange={e => setX({ ...x, amt: e.target.value })} /></label>
        <button className="btn btn-ghost" disabled={busy || !x.label.trim() || !amt} onClick={() => run('pay_invoice_adjust', { p_id: r.id, p_label: x.label, p_cents: amt }, 'Added.')}>Add</button>
      </div>
      {(r.status === 'problem' || r.needs_send) && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginTop: 12 }}>
        <label style={{ fontSize: 12, flex: '1 1 260px' }}>Reply to {r.agent_name.split(' ')[0]}<br /><input style={{ ...inp, width: '100%' }} maxLength={1000} value={reply} onChange={e => setReply(e.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy || (r.status === 'problem' && !reply.trim())} onClick={() => run('pay_invoice_send_back', { p_id: r.id, p_reply: reply }, `Sent back to ${r.agent_name}.`)}>Send back</button></div>}
      {r.events.length > 0 && <div style={{ marginTop: 12, fontSize: 12.5, color: 'var(--ink-soft)' }}>{r.events.map((e, i) => <div key={i}>{shortWhen(e.at)}: {e.by || 'Someone'} {EVENTS[e.what] || e.what}{e.detail?.why ? ` (${e.detail.why})` : e.detail?.label ? ` (${e.detail.label}, ${cents(e.detail.cents)})` : e.detail?.reply ? `: “${e.detail.reply}”` : ''}</div>)}</div>}
      <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => setSee(!see)}>{see ? 'Hide agent view' : 'See what the agent sees'}</button>
      {see && d.week && <div style={{ marginTop: 12, maxWidth: 820 }}><InvoiceDetail preview inv={{ ...r, lines: r.lines.filter(l => l.login >= 0.05 || l.hours > 0 || l.coaching > 0), deadline: d.week.deadline, closed: d.week.closed, late_until: new Date(new Date(d.week.deadline).getTime() + 30 * 864e5).toISOString() }} /></div>}
    </div>
  )
}
