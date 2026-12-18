import { Fragment, useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useWorkspace } from '../lib/workspace'
import { isAccessOwner } from '../lib/permissions'

// ============================================================
// OWNER SETTINGS (Brittney 12/14) — profile menu → Owner settings. Owners only.
// The account's plan, seats, invoices and its Opsis Assistant. Plan and seat changes are REQUESTS: they notify the
// Opsis owners and the assistant, and only change the account once Opsis approves (no card is charged here).
// Opsis owners (who can see every client) also get "Opsis team: manage accounts" to set each client's plan, seats,
// assistant and booking link, and to approve or decline requests.
// Data: owner_account_get / owner_account_request / account_admin_list / account_admin_set / account_request_decide.
// ============================================================

const money = (c) => c == null ? '—' : '$' + (c / 100).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const usd = (n) => n == null ? '—' : '$' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (d) => d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'
const card = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 16, padding: '18px 20px', marginBottom: 16 }
const h2 = { margin: '0 0 4px', fontSize: 17, fontWeight: 800 }
const sub = { margin: '0 0 12px', color: 'var(--ink-soft)', fontSize: 13.5 }
const inp = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 9, font: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)' }
const th = { textAlign: 'left', padding: '6px 8px', fontSize: 12, color: 'var(--ink-soft)', fontWeight: 700, borderBottom: '1px solid var(--line)' }
const td = { padding: '7px 8px', fontSize: 13.5, borderBottom: '1px solid var(--line)' }
const pill = (status) => {
  const c = { pending: ['#FEF3C7', '#92400E'], approved: ['#DCFCE7', '#166534'], declined: ['#FEE2E2', '#991B1B'] }[status] || ['var(--canvas)', 'var(--ink)']
  return <span style={{ background: c[0], color: c[1], borderRadius: 999, padding: '2px 9px', fontSize: 12, fontWeight: 700 }}>{status[0].toUpperCase() + status.slice(1)}</span>
}

export function AssistantCard({ a, compact }) {
  if (!a) return <p style={{ ...sub, margin: 0 }}>No Opsis Assistant is assigned to your account yet.</p>
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      {a.avatar_url
        ? <img src={a.avatar_url} alt="" style={{ width: compact ? 36 : 52, height: compact ? 36 : 52, borderRadius: '50%', objectFit: 'cover' }} />
        : <div aria-hidden="true" style={{ width: compact ? 36 : 52, height: compact ? 36 : 52, borderRadius: '50%', background: 'var(--canvas)', display: 'grid', placeItems: 'center', fontWeight: 800 }}>{(a.name || '?')[0]}</div>}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: compact ? 13.5 : 15 }}>{a.name}</div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13, marginTop: 2 }}>
          {a.email && <a href={`mailto:${a.email}`} onClick={e => e.stopPropagation()}>✉️ Email</a>}
          {a.booking_url && <a href={a.booking_url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>📅 Book a meeting</a>}
        </div>
        {!compact && a.email && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 2 }}>{a.email}</div>}
      </div>
    </div>
  )
}

function OpsisAdmin({ onChanged }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [pick, setPick] = useState(''), [f, setF] = useState(null), [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('account_admin_list')
    if (error) setErr(error.message); else { setD(data); setErr('') }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const c = d?.clients?.find(x => x.id === pick)
    setF(c ? { plan: c.plan || '', seats: c.seats ?? '', assistant_id: c.assistant_id || '', booking_url: c.booking_url || '' } : null)
  }, [pick, d])
  const save = async () => {
    setMsg('')
    const { error } = await supabase.rpc('account_admin_set', { p_client: pick, p_plan: f.plan || null, p_seats: f.seats === '' ? null : Number(f.seats), p_assistant: f.assistant_id || null, p_booking_url: f.booking_url || null })
    if (error) setMsg(error.message); else { setMsg('Saved.'); load(); onChanged && onChanged() }
  }
  const decide = async (id, ok) => {
    const note = window.prompt(ok ? 'Optional note to the owner (approved):' : 'Optional note to the owner (declined):') ?? null
    if (note === null) return
    const { error } = await supabase.rpc('account_request_decide', { p_id: id, p_approve: ok, p_note: note })
    if (error) setMsg(error.message); else { load(); onChanged && onChanged() }
  }
  if (err) return <div style={card}><b>Opsis team: manage accounts</b><p style={sub}>{err}</p></div>
  if (!d) return null
  return (
    <div style={{ ...card, borderColor: 'var(--accent)' }}>
      <h2 style={h2}>Opsis team: manage accounts</h2>
      <p style={sub}>Only Opsis owners see this. Set each client's plan, seats and Opsis Assistant, and approve or decline their change requests.</p>
      <h3 style={{ fontSize: 14, margin: '6px 0' }}>Waiting for a decision ({d.pending.length})</h3>
      {d.pending.length === 0 ? <p style={{ ...sub, marginTop: 0 }}>No requests waiting.</p> : (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 14 }}>
          <thead><tr><th style={th}>Client</th><th style={th}>Change</th><th style={th}>Asked by</th><th style={th}>Note</th><th style={th}></th></tr></thead>
          <tbody>{d.pending.map(q => (
            <tr key={q.id}>
              <td style={td}>{q.client}</td>
              <td style={td}>{q.kind === 'plan' ? `Plan: ${q.from || 'none'} → ${q.to}` : `Seats: ${q.from ?? 'none'} → ${q.to}`}</td>
              <td style={td}>{q.by || '—'}<div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{day(q.created_at)}</div></td>
              <td style={td}>{q.note || ''}</td>
              <td style={{ ...td, whiteSpace: 'nowrap' }}>
                <button className="btn btn-primary" onClick={() => decide(q.id, true)}>Approve</button>{' '}
                <button className="btn btn-ghost" onClick={() => decide(q.id, false)}>Decline</button>
              </td>
            </tr>))}</tbody>
        </table>
      )}
      <h3 style={{ fontSize: 14, margin: '6px 0' }}>Set up a client's account</h3>
      <select style={inp} value={pick} onChange={e => setPick(e.target.value)} aria-label="Client">
        <option value="">Pick a client…</option>
        {d.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {f && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 12 }}>
          <label style={{ fontSize: 13, fontWeight: 700 }}>Plan<br />
            <select style={{ ...inp, width: '100%' }} value={f.plan} onChange={e => setF({ ...f, plan: e.target.value })}>
              <option value="">No plan</option>{(d.plans || []).map(p => <option key={p.plan} value={p.plan}>{p.label}</option>)}
            </select></label>
          <label style={{ fontSize: 13, fontWeight: 700 }}>Seats<br />
            <input style={{ ...inp, width: '100%' }} type="number" min="0" value={f.seats} onChange={e => setF({ ...f, seats: e.target.value })} /></label>
          <label style={{ fontSize: 13, fontWeight: 700 }}>Opsis Assistant<br />
            <select style={{ ...inp, width: '100%' }} value={f.assistant_id} onChange={e => setF({ ...f, assistant_id: e.target.value })}>
              <option value="">Not assigned</option>{d.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label style={{ fontSize: 13, fontWeight: 700 }}>Booking link<br />
            <input style={{ ...inp, width: '100%' }} placeholder="https://…" value={f.booking_url} onChange={e => setF({ ...f, booking_url: e.target.value })} /></label>
          <div><button className="btn btn-primary" onClick={save}>Save</button> {msg && <span style={{ fontSize: 13 }}>{msg}</span>}</div>
        </div>
      )}
    </div>
  )
}

// ---- Customer offboarding (Brittney 12/18, SOC 2): delete a departed customer's data after a 30-day grace period ----
const label = (t) => t.replace(/_/g, ' ')
const sumVals = (o) => Object.values(o || {}).reduce((a, b) => a + Number(b || 0), 0)
function CountList({ obj, empty }) {
  const rows = Object.entries(obj || {}).sort((a, b) => b[1] - a[1])
  if (!rows.length) return <p style={{ ...sub, margin: 0 }}>{empty}</p>
  return <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13, columns: rows.length > 8 ? 2 : 1 }}>{rows.map(([k, v]) => <li key={k}>{label(k)}: <b>{Number(v).toLocaleString()}</b></li>)}</ul>
}
function CustomerOffboarding() {
  const [clients, setClients] = useState([]), [list, setList] = useState(null), [pick, setPick] = useState(''), [prev, setPrev] = useState(null)
  const [confirm, setConfirm] = useState(''), [note, setNote] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState(null)
  const load = useCallback(async () => {
    const [{ data: a }, { data: l, error }] = await Promise.all([supabase.rpc('account_admin_list'), supabase.rpc('client_offboarding_list')])
    setClients((a?.clients || []).filter(c => !/^(internal|opsis)/i.test(c.name)))
    if (error) setMsg(error.message); else setList(l || [])
  }, [])
  useEffect(() => { load() }, [load])
  const chosen = clients.find(c => c.id === pick)
  const preview = async () => {
    setMsg(''); setPrev(null); setBusy(true)
    const { data, error } = await supabase.rpc('client_offboarding_preview', { p_client: pick })
    setBusy(false); if (error) setMsg(error.message); else setPrev(data)
  }
  const schedule = async () => {
    setMsg(''); setBusy(true)
    const { error } = await supabase.rpc('client_offboarding_schedule', { p_client: pick, p_confirm_name: confirm, p_note: note || null })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg(`Scheduled. ${chosen?.name}'s logins are switched off now, and their data will be deleted in 30 days unless you cancel.`)
    setPick(''); setPrev(null); setConfirm(''); setNote(''); load()
  }
  const cancel = async (o) => {
    if (!window.confirm(`Cancel the deletion of ${o.client_name}? Their logins will be switched back on.`)) return
    const { error } = await supabase.rpc('client_offboarding_cancel', { p_id: o.id })
    if (error) setMsg(error.message); else { setMsg(`Cancelled. ${o.client_name}'s logins are back on.`); load() }
  }
  const statusPill = (s) => {
    const c = { scheduled: ['#FEF3C7', '#92400E', 'Scheduled'], running: ['#DBEAFE', '#1E40AF', 'Deleting…'], completed: ['#DCFCE7', '#166534', 'Deleted'], cancelled: ['var(--canvas)', 'var(--ink-soft)', 'Cancelled'], failed: ['#FEE2E2', '#991B1B', 'Needs a look'] }[s] || ['var(--canvas)', 'var(--ink)', s]
    return <span style={{ background: c[0], color: c[1], borderRadius: 999, padding: '2px 9px', fontSize: 12, fontWeight: 700 }}>{c[2]}</span>
  }
  return (
    <div style={{ ...card, borderColor: '#DC2626' }}>
      <h2 style={h2}>Opsis team: delete a customer's data</h2>
      <p style={sub}>For a customer who has left. Their logins are switched off right away, and 30 days later their calls, recordings, leads, files and logins are permanently deleted. You can cancel any time during the 30 days. Billing, contracts and sales records are kept. A receipt of every deletion stays here for SOC 2.</p>
      {msg && <div role="status" style={{ padding: '8px 12px', background: 'var(--canvas)', borderRadius: 9, fontSize: 13.5, marginBottom: 10 }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select style={inp} value={pick} onChange={e => { setPick(e.target.value); setPrev(null); setConfirm('') }} aria-label="Customer to delete">
          <option value="">Pick a customer…</option>
          {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="btn btn-ghost" disabled={!pick || busy} onClick={preview}>{busy && !prev ? 'Checking…' : 'Show what would be deleted'}</button>
      </div>
      {prev && chosen && (
        <div style={{ marginTop: 12, padding: 12, border: '1px solid var(--line)', borderRadius: 12 }}>
          <div style={{ fontSize: 13.5, marginBottom: 6 }}>Includes: <b>{(prev.names || []).join(', ')}</b></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            <div><b style={{ fontSize: 13.5 }}>Will be deleted</b> <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>({sumVals(prev.delete).toLocaleString()} records, about {Number(prev.files_estimate || 0).toLocaleString()} files, {prev.logins} logins)</span>
              <CountList obj={prev.delete} empty="No customer records found." /></div>
            <div><b style={{ fontSize: 13.5 }}>Kept (business records)</b>
              <CountList obj={prev.keep} empty="Nothing kept." /></div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12, alignItems: 'center' }}>
            <input style={{ ...inp, minWidth: 260 }} placeholder={`Type "${chosen.name}" to confirm`} value={confirm} onChange={e => setConfirm(e.target.value)} aria-label="Type the customer's name to confirm" />
            <input style={{ ...inp, flex: 1, minWidth: 200 }} placeholder="Reason (optional, shown on the receipt)" value={note} onChange={e => setNote(e.target.value)} />
            <button className="btn btn-primary" style={{ background: '#DC2626', borderColor: '#DC2626' }} disabled={busy || confirm.trim() !== chosen.name.trim()} onClick={schedule}>Schedule deletion in 30 days</button>
          </div>
        </div>
      )}
      <h3 style={{ fontSize: 14, margin: '16px 0 6px' }}>Deletions and receipts</h3>
      {!list ? <p style={sub}>Loading…</p> : list.length === 0 ? <p style={{ ...sub, margin: 0 }}>None yet.</p> : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Customer</th><th style={th}>Status</th><th style={th}>Requested</th><th style={th}>Deletes on</th><th style={th}></th></tr></thead>
          <tbody>{list.map(o => (<Fragment key={o.id}>
            <tr>
              <td style={td}>{o.client_name}{o.note && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{o.note}</div>}</td>
              <td style={td}>{statusPill(o.status)}</td>
              <td style={td}>{o.requested_by_name || '—'}<div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{day(o.requested_at)}</div></td>
              <td style={td}>{o.status === 'cancelled' ? <span style={{ color: 'var(--ink-soft)' }}>Cancelled {day(o.cancelled_at)}{o.cancelled_by_name ? ` by ${o.cancelled_by_name}` : ''}</span> : o.completed_at ? <>Deleted {day(o.completed_at)}</> : day(o.delete_after)}</td>
              <td style={{ ...td, whiteSpace: 'nowrap' }}>
                {o.status === 'scheduled' && <button className="btn btn-ghost" onClick={() => cancel(o)}>Cancel</button>}{' '}
                <button className="btn btn-ghost" onClick={() => setOpen(open === o.id ? null : o.id)}>{open === o.id ? 'Hide' : 'Receipt'}</button>
              </td>
            </tr>
            {open === o.id && (
              <tr><td colSpan={5} style={{ ...td, background: 'var(--canvas)' }}>
                {o.completed_at ? (<>
                  <div style={{ fontSize: 13.5 }}>Deleted {new Date(o.completed_at).toLocaleString()}: <b>{sumVals(o.result?.deleted).toLocaleString()}</b> records, <b>{Number(o.result?.files_deleted || 0).toLocaleString()}</b> files, <b>{o.result?.logins_removed ?? 0}</b> logins{Number(o.result?.files_failed) > 0 ? `, ${o.result.files_failed} files could not be deleted` : ''}.</div>
                  <CountList obj={o.result?.deleted} empty="No records needed deleting." />
                  {o.result?.left_behind && Object.keys(o.result.left_behind).length > 0 && <div style={{ marginTop: 6, color: '#991B1B', fontSize: 13 }}>Still there (ask Sam): <CountList obj={o.result.left_behind} /></div>}
                  <div style={{ marginTop: 6, fontSize: 13 }}>Kept business records: <CountList obj={o.result?.kept_business_records} empty="none" /></div>
                </>) : (<>
                  <div style={{ fontSize: 13.5 }}>Planned at scheduling: {sumVals(o.preview?.delete).toLocaleString()} records, about {Number(o.preview?.files_estimate || 0).toLocaleString()} files, {o.preview?.logins ?? 0} logins.</div>
                  <CountList obj={o.preview?.delete} empty="No customer records found." />
                </>)}
              </td></tr>
            )}
          </Fragment>))}</tbody>
        </table>
      )}
    </div>
  )
}

export default function OwnerSettings() {
  const { id: ws } = useWorkspace()
  const [d, setD] = useState(null), [err, setErr] = useState(''), [plan, setPlan] = useState(''), [seats, setSeats] = useState(''), [note, setNote] = useState(''), [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    if (!ws) return
    const { data, error } = await supabase.rpc('owner_account_get', { p_client: ws })
    if (error) setErr(error.message); else { setD(data); setErr('') }
  }, [ws])
  useEffect(() => { load() }, [load])
  if (!isAccessOwner()) return <div><h1 className="page-title">Owner settings</h1><p className="page-sub">Only the account's owners can open Owner settings.</p></div>
  if (err) return <div><h1 className="page-title">Owner settings</h1><p className="page-sub">{err}</p></div>
  if (!d) return <div><h1 className="page-title">Owner settings</h1><p className="page-sub">Loading…</p></div>
  const pending = (k) => d.requests.find(r => r.kind === k && r.status === 'pending')
  const ask = async (kind, to) => {
    setMsg('')
    const { error } = await supabase.rpc('owner_account_request', { p_client: ws, p_kind: kind, p_to: String(to), p_note: note || null })
    if (error) setMsg(error.message); else { setMsg('Request sent. Your Opsis team has been notified.'); setNote(''); setPlan(''); setSeats(''); load() }
  }
  const pp = pending('plan'), ps = pending('seats')
  return (
    <div style={{ maxWidth: 900 }}>
      <h1 className="page-title">Owner settings</h1>
      <p className="page-sub">{d.client?.name}: your plan, seats, invoices and your Opsis Assistant. Changes you ask for go to your Opsis team to approve.</p>
      {msg && <div role="status" style={{ ...card, padding: '10px 14px', background: 'var(--canvas)' }}>{msg}</div>}

      <div style={card}>
        <h2 style={h2}>Your Opsis Assistant</h2>
        <p style={sub}>Your direct contact at Opsis for anything about your account.</p>
        <AssistantCard a={d.assistant} />
      </div>

      <div style={card}>
        <h2 style={h2}>Plan</h2>
        <p style={sub}>{d.plan ? <>You're on <b>{d.plan.label}</b>: {money(d.plan.monthly_price_cents)}/month, {Number(d.plan.included_calls).toLocaleString()} calls included.</> : 'No plan is set on your account yet.'}</p>
        {pp ? <p style={{ fontSize: 13.5 }}>{pill('pending')} You asked to change to <b>{(d.plans.find(x => x.plan === pp.to) || {}).label || pp.to}</b> on {day(pp.created_at)}.</p> : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select style={inp} value={plan} onChange={e => setPlan(e.target.value)} aria-label="New plan">
              <option value="">Upgrade or downgrade to…</option>
              {d.plans.filter(p => p.plan !== d.plan?.plan).map(p => <option key={p.plan} value={p.plan}>{p.label} · {money(p.monthly_price_cents)}/month · {Number(p.included_calls).toLocaleString()} calls</option>)}
            </select>
            <button className="btn btn-primary" disabled={!plan} onClick={() => ask('plan', plan)}>Request plan change</button>
          </div>
        )}
      </div>

      <div style={card}>
        <h2 style={h2}>Seats</h2>
        <p style={sub}>{d.seats != null ? <>Your plan has <b>{d.seats}</b> seats. </> : 'No seat count is set on your account yet. '}{d.people} people have an active login.</p>
        {ps ? <p style={{ fontSize: 13.5 }}>{pill('pending')} You asked to change to <b>{ps.to}</b> seats on {day(ps.created_at)}.</p> : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input style={{ ...inp, width: 120 }} type="number" min="1" placeholder="New total" value={seats} onChange={e => setSeats(e.target.value)} aria-label="New number of seats" />
            <button className="btn btn-primary" disabled={!seats || Number(seats) < 1} onClick={() => ask('seats', seats)}>Request seat change</button>
          </div>
        )}
        {(!pp || !ps) && <input style={{ ...inp, width: '100%', marginTop: 10, boxSizing: 'border-box' }} placeholder="Optional note to your Opsis team" value={note} onChange={e => setNote(e.target.value)} />}
      </div>

      <div style={card}>
        <h2 style={h2}>Billing</h2>
        <p style={sub}>Your latest invoices. Questions about a bill? Email your Opsis Assistant.</p>
        {d.invoices.length === 0 ? <p style={{ ...sub, margin: 0 }}>No invoices yet.</p> : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Invoice</th><th style={th}>Date</th><th style={th}>Due</th><th style={{ ...th, textAlign: 'right' }}>Total</th><th style={th}>Status</th></tr></thead>
            <tbody>{d.invoices.map((i, k) => <tr key={k}><td style={td}>{i.number || '—'}</td><td style={td}>{day(i.invoice_date)}</td><td style={td}>{day(i.due_date)}</td><td style={{ ...td, textAlign: 'right' }}>{usd(i.total)}</td><td style={td}>{i.status ? i.status[0].toUpperCase() + i.status.slice(1) : '—'}</td></tr>)}</tbody>
          </table>
        )}
      </div>

      {d.requests.length > 0 && (
        <div style={card}>
          <h2 style={h2}>Your requests</h2>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Asked</th><th style={th}>Change</th><th style={th}>By</th><th style={th}>Status</th><th style={th}>Opsis note</th></tr></thead>
            <tbody>{d.requests.map(r => (
              <tr key={r.id}><td style={td}>{day(r.created_at)}</td>
                <td style={td}>{r.kind === 'plan' ? `Plan → ${(d.plans.find(x => x.plan === r.to) || {}).label || r.to}` : `Seats → ${r.to}`}</td>
                <td style={td}>{r.by || '—'}</td><td style={td}>{pill(r.status)}</td><td style={td}>{r.decision_note || ''}</td></tr>))}</tbody>
          </table>
        </div>
      )}

      {d.is_opsis_admin && <OpsisAdmin onChanged={load} />}
      {d.is_opsis_admin && <CustomerOffboarding />}
    </div>
  )
}
