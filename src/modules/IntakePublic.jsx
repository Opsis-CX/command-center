// ============================================================
// CLIENT INTAKE HUB — public pages (Becky 12/9). No login.
//   /intake-form/:token  → the business's intake form (embed on a website or share the link)
//   /book/:token         → pick a consultation time (also shown right after the intake form)
//   /client/:token       → a client's own page: appointments, what's still needed, messages, contact info
// Everything goes through SECURITY DEFINER functions keyed by long random tokens
// (intake_public_info / _submit / _slots / _book, client_page_get / _message / _item / _update).
// Branding: the client's portal accent + logo; when they have none, Opsis CX's.
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

const OPSIS_ACCENT = '#1fb6d5'

function Shell({ info, children, wide }) {
  const accent = info?.accent || OPSIS_ACCENT
  return (
    <div style={{ minHeight: '100vh', background: 'var(--canvas)', padding: '28px 16px', '--accent': accent }}>
      <div style={{ maxWidth: wide ? 860 : 680, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 22 }}>
          {info?.logo
            ? <img src={info.logo} alt="" style={{ height: 34, maxWidth: 160, objectFit: 'contain' }} />
            : <div style={{ width: 34, height: 34, borderRadius: 9, background: accent, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>
                {(info?.business || 'O').slice(0, 1).toUpperCase()}
              </div>}
          <div style={{ fontWeight: 700, fontSize: 17 }}>{info?.business || ''}</div>
        </div>
        {children}
        <p style={{ marginTop: 28, fontSize: 11.5, color: 'var(--ink-faint)', textAlign: 'center' }}>Powered by Opsis CX</p>
      </div>
    </div>
  )
}

const Closed = ({ what = 'link' }) => (
  <div className="card"><h1 className="page-title" style={{ fontSize: 20 }}>This {what} isn’t active</h1>
    <p className="page-sub">It may have been turned off or replaced. Please contact the business directly.</p></div>
)

const fmtDay = (d, tz) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const fmtTime = (iso, tz) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })
const fmtWhen = (iso, tz) => new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz, timeZoneName: 'short' })

// show_if: { key, is } or { key, not }
export function fieldVisible(f, vals) {
  const c = f.show_if
  if (!c || !c.key) return true
  const v = vals[c.key] || ''
  if (c.is != null) return v === c.is
  if (c.not != null) return v !== '' && v !== c.not
  return true
}

// ---------------- Intake form ----------------
export function PublicIntake() {
  const { token } = useParams()
  const [info, setInfo] = useState(undefined)
  const [vals, setVals] = useState({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  useEffect(() => { supabase.rpc('intake_public_info', { p_token: token }).then(({ data }) => setInfo(data || null)) }, [token])
  const fields = info?.fields || []
  const set = (k, v) => setVals(p => ({ ...p, [k]: v }))
  async function submit(e) {
    e.preventDefault(); setErr('')
    for (const f of fields) if (f.required && fieldVisible(f, vals) && !String(vals[f.key] || '').trim()) return setErr(`Please fill in “${f.label}”.`)
    const clean = {}
    for (const f of fields) if (fieldVisible(f, vals) && vals[f.key]) clean[f.key] = vals[f.key]
    setBusy(true)
    const { data, error } = await supabase.rpc('intake_public_submit', { p_token: token, p_vals: clean, p_source: 'web_form' })
    setBusy(false)
    if (error) return setErr(error.message)
    setDone(data)
  }
  if (info === undefined) return <Shell><p className="page-sub">Loading…</p></Shell>
  if (info === null) return <Shell><Closed what="form" /></Shell>
  if (done) {
    if (done.booking_token) return <Shell info={info}><BookingPicker token={done.booking_token} info={info} ref_id={done.ref} prefill={vals}
      intro={<div className="card" style={{ borderLeft: '3px solid var(--passed)', marginBottom: 16 }}>
        <div style={{ fontWeight: 700 }}>{info.thank_you}</div>
        <div className="page-sub">Want to skip the back-and-forth? Pick a {String(info.booking?.title || 'consultation').toLowerCase()} time below.</div></div>} /></Shell>
    return <Shell info={info}><div className="card" style={{ borderLeft: '3px solid var(--passed)' }}><div style={{ fontWeight: 700, fontSize: 17 }}>{info.thank_you}</div></div></Shell>
  }
  return (
    <Shell info={info}>
      <h1 className="page-title">How can we help?</h1>
      <p className="page-sub" style={{ marginBottom: 18 }}>Tell us a little about what you need and {info.owner || 'we'} will follow up personally.</p>
      <form className="card" onSubmit={submit}>
        {fields.filter(f => fieldVisible(f, vals)).map(f => (
          <div className="field" key={f.key}>
            <label>{f.label}{f.required && <span style={{ color: 'var(--danger)' }}> *</span>}</label>
            {f.type === 'textarea' ? <textarea rows={4} value={vals[f.key] || ''} onChange={e => set(f.key, e.target.value)} />
              : f.type === 'service' ? <select value={vals[f.key] || ''} onChange={e => set(f.key, e.target.value)}>
                  <option value="">Choose one…</option>{(info.services || []).map(s => <option key={s}>{s}</option>)}<option>Something else</option></select>
              : f.type === 'select' ? <select value={vals[f.key] || ''} onChange={e => set(f.key, e.target.value)}>
                  <option value="">Choose one…</option>{(f.options || []).map(s => <option key={s}>{s}</option>)}</select>
              : <input type={f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text'} value={vals[f.key] || ''} onChange={e => set(f.key, e.target.value)} />}
          </div>
        ))}
        {err && <p style={{ color: 'var(--danger)', fontWeight: 600, fontSize: 13.5 }}>{err}</p>}
        <button className="btn btn-primary" style={{ background: 'var(--accent)', color: '#fff' }} disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
        <p style={{ fontSize: 11.5, color: 'var(--ink-faint)', marginTop: 12 }}>Please don’t include sensitive personal, financial or legal details here — we’ll collect anything like that securely later.</p>
      </form>
    </Shell>
  )
}

// ---------------- Booking ----------------
function BookingPicker({ token, info, ref_id, prefill = {}, intro }) {
  const [slots, setSlots] = useState(undefined)
  const [day, setDay] = useState(null)
  const [pick, setPick] = useState(null)
  const [vals, setVals] = useState({ name: prefill.name || '', email: prefill.email || '', phone: prefill.phone || '', details: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const load = () => supabase.rpc('intake_public_slots', { p_token: token, p_days: 21 }).then(({ data }) => { setSlots(data || null); setDay(d => d || data?.days?.[0]?.date || null) })
  useEffect(() => { load() }, [token]) // eslint-disable-line react-hooks/exhaustive-deps
  const tz = slots?.tz || 'America/New_York'
  const dayRow = (slots?.days || []).find(d => d.date === day)
  async function book() {
    setErr('')
    if (!ref_id && (!vals.name.trim() || !vals.email.trim())) return setErr('Please enter your name and email.')
    setBusy(true)
    const { data, error } = await supabase.rpc('intake_public_book', { p_token: token, p_start: pick, p_vals: vals, p_ref: ref_id || null })
    setBusy(false)
    if (error) { setErr(error.message); setPick(null); load(); return }
    setDone(data)
  }
  if (done) return (
    <div className="card" style={{ borderLeft: '3px solid var(--passed)' }}>
      <div style={{ fontWeight: 700, fontSize: 18 }}>You’re booked ✓</div>
      <p style={{ margin: '8px 0 0' }}>{done.title || 'Consultation'} with {info?.owner || info?.business}</p>
      <p style={{ margin: '4px 0 0', fontWeight: 600 }}>{fmtWhen(done.start, tz)}</p>
      <p className="page-sub">A confirmation with preparation notes is on its way.</p>
    </div>
  )
  return (
    <>
      {intro}
      {slots === undefined ? <p className="page-sub">Loading times…</p>
        : slots === null ? <Closed what="booking page" />
          : !slots.days.length ? <div className="card">No open times right now — we’ll reach out to schedule.</div>
            : <div className="card">
                <div style={{ fontWeight: 700, marginBottom: 4 }}>Choose a day</div>
                <div className="page-sub" style={{ marginBottom: 10 }}>{slots.minutes}-minute {String(info?.booking?.title || 'consultation').toLowerCase()} · times shown in {tz.replace('_', ' ')}</div>
                <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>
                  {slots.days.map(d => (
                    <button key={d.date} type="button" onClick={() => { setDay(d.date); setPick(null) }} className="btn"
                      style={{ flex: '0 0 auto', background: day === d.date ? 'var(--accent)' : 'var(--bg-soft)', color: day === d.date ? '#fff' : 'var(--ink)' }}>
                      {fmtDay(d.date, tz)}</button>
                  ))}
                </div>
                <div style={{ fontWeight: 700, margin: '14px 0 8px' }}>Choose a time</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
                  {(dayRow?.slots || []).map(s => (
                    <button key={s} type="button" className="btn" onClick={() => setPick(s)}
                      style={{ background: pick === s ? 'var(--accent)' : 'var(--surface)', color: pick === s ? '#fff' : 'var(--ink)', border: '1px solid var(--line)' }}>
                      {fmtTime(s, tz)}</button>
                  ))}
                </div>
                {pick && <div style={{ marginTop: 16, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                  <div style={{ fontWeight: 700, marginBottom: 10 }}>{fmtWhen(pick, tz)}</div>
                  {!ref_id && <>
                    <div className="field"><label>Full name *</label><input value={vals.name} onChange={e => setVals({ ...vals, name: e.target.value })} /></div>
                    <div className="field"><label>Email *</label><input type="email" value={vals.email} onChange={e => setVals({ ...vals, email: e.target.value })} /></div>
                    <div className="field"><label>Phone</label><input type="tel" value={vals.phone} onChange={e => setVals({ ...vals, phone: e.target.value })} /></div>
                  </>}
                  <div className="field"><label>Anything you’d like us to know beforehand?</label><textarea rows={3} value={vals.details} onChange={e => setVals({ ...vals, details: e.target.value })} /></div>
                  {err && <p style={{ color: 'var(--danger)', fontWeight: 600, fontSize: 13.5 }}>{err}</p>}
                  <button className="btn btn-primary" style={{ background: 'var(--accent)', color: '#fff' }} disabled={busy} onClick={book}>{busy ? 'Booking…' : 'Confirm booking'}</button>
                </div>}
                {err && !pick && <p style={{ color: 'var(--danger)', fontWeight: 600, fontSize: 13.5 }}>{err}</p>}
              </div>}
    </>
  )
}

export function PublicBooking() {
  const { token } = useParams()
  const [info, setInfo] = useState(undefined)
  useEffect(() => { supabase.rpc('intake_public_info', { p_token: token }).then(({ data }) => setInfo(data || null)) }, [token])
  if (info === undefined) return <Shell><p className="page-sub">Loading…</p></Shell>
  if (info === null) return <Shell><Closed what="booking page" /></Shell>
  return (
    <Shell info={info}>
      <h1 className="page-title">Book a {String(info.booking?.title || 'consultation').toLowerCase()}</h1>
      <p className="page-sub" style={{ marginBottom: 18 }}>Pick a time that works for you{info.owner ? ` to meet with ${info.owner}` : ''}.</p>
      <BookingPicker token={token} info={info} />
    </Shell>
  )
}

// ---------------- Client page ----------------
const KIND_IC = { task: '✔️', email: '✉️', questionnaire: '📝', agreement: '✍️', payment: '💳', document: '📄', project: '🗂️', portal: '🔑', meeting: '📅' }
const STAGE_LABEL = { new: 'Getting started', consult_scheduled: 'Consultation scheduled', awaiting_info: 'Waiting on information', proposal: 'Proposal sent', accepted: 'Accepted', onboarding: 'Onboarding', active: 'Active client', not_fit: 'Closed', lost: 'Closed' }

export function ClientPage() {
  const { token } = useParams()
  const [d, setD] = useState(undefined)
  const [msg, setMsg] = useState('')
  const [note, setNote] = useState({})
  const [edit, setEdit] = useState(null)
  const [err, setErr] = useState('')
  const load = () => supabase.rpc('client_page_get', { p_token: token }).then(({ data }) => setD(data || null))
  useEffect(() => { load() }, [token]) // eslint-disable-line react-hooks/exhaustive-deps
  if (d === undefined) return <Shell><p className="page-sub">Loading…</p></Shell>
  if (d === null) return <Shell><Closed what="page" /></Shell>
  const tz = d.tz
  const open = d.items.filter(i => i.status === 'open')
  const doneN = d.items.filter(i => i.status !== 'open').length
  const pct = d.items.length ? Math.round(doneN / d.items.length * 100) : 0
  const upcoming = d.appointments.filter(a => new Date(a.start) > new Date() && a.status === 'booked')
  async function send() {
    if (!msg.trim()) return
    const { error } = await supabase.rpc('client_page_message', { p_token: token, p_body: msg }); if (error) return setErr(error.message)
    setMsg(''); load()
  }
  async function mark(id) {
    const { error } = await supabase.rpc('client_page_item', { p_token: token, p_item: id, p_note: note[id] || '' }); if (error) return setErr(error.message)
    load()
  }
  async function saveMe() {
    const { error } = await supabase.rpc('client_page_update', { p_token: token, p_vals: edit }); if (error) return setErr(error.message)
    setEdit(null); load()
  }
  return (
    <Shell info={d} wide>
      <h1 className="page-title">Welcome, {d.me.name.split(' ')[0]}</h1>
      <p className="page-sub">Your page with {d.business}. Everything we need from you, and everything you need from us, in one place.</p>
      {err && <p style={{ color: 'var(--danger)', fontWeight: 600 }}>{err}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginTop: 18 }}>
        <div className="card"><div style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600 }}>MY PROJECT STATUS</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>{STAGE_LABEL[d.me.stage] || d.me.stage}</div>
          {d.items.length > 0 && <><div style={{ height: 8, background: 'var(--bg-soft)', borderRadius: 99, marginTop: 10 }}><div style={{ width: pct + '%', height: 8, background: 'var(--accent)', borderRadius: 99 }} /></div>
            <div className="page-sub">{doneN} of {d.items.length} steps complete</div></>}
        </div>
        <div className="card"><div style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600 }}>MY APPOINTMENTS</div>
          {upcoming.length ? upcoming.map((a, i) => <div key={i} style={{ marginTop: 8 }}><div style={{ fontWeight: 700 }}>{a.title}</div><div className="page-sub" style={{ marginTop: 0 }}>{fmtWhen(a.start, tz)}</div></div>)
            : <div className="page-sub">Nothing scheduled right now.</div>}
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 16 }}>Outstanding items <span className="page-sub">({open.length})</span></div>
        <p className="page-sub" style={{ marginTop: 2 }}>What {d.owner || d.business} still needs from you.</p>
        {d.items.length === 0 && <p className="page-sub">Nothing yet.</p>}
        {d.items.map(i => (
          <div key={i.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '12px 0', borderTop: '1px solid var(--line)' }}>
            <div style={{ fontSize: 20 }}>{KIND_IC[i.kind] || '•'}</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, textDecoration: i.status === 'done' ? 'line-through' : 'none' }}>{i.title}</div>
              <div className="page-sub" style={{ marginTop: 0 }}>
                {i.status === 'open' ? (i.due ? 'Due ' + new Date(i.due + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Open')
                  : i.status === 'submitted' ? 'Sent — waiting for review' : i.status === 'done' ? 'Complete' : 'Not needed'}
              </div>
              {i.kind === 'document' && i.status === 'open' && <div style={{ color: 'var(--danger)', fontWeight: 700, fontSize: 12.5, marginTop: 4 }}>Awaiting secure document storage to complete — for now, send documents the way {d.owner || 'we'} asked.</div>}
              {(i.kind === 'agreement' || i.kind === 'payment') && i.status === 'open' && <div style={{ color: 'var(--danger)', fontWeight: 700, fontSize: 12.5, marginTop: 4 }}>Awaiting {i.kind === 'agreement' ? 'e-signature' : 'payment'} connection to complete — {d.owner || 'we'} will send it separately.</div>}
              {i.status === 'open' && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <input placeholder="Optional note" value={note[i.id] || ''} onChange={e => setNote({ ...note, [i.id]: e.target.value })}
                  style={{ flex: 1, padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)' }} />
                <button className="btn btn-ghost" onClick={() => mark(i.id)}>Mark as done</button>
              </div>}
            </div>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 16 }}>Messages</div>
        <div style={{ maxHeight: 320, overflowY: 'auto', margin: '10px 0' }}>
          {d.messages.length === 0 && <p className="page-sub">No messages yet. Ask anything below.</p>}
          {d.messages.map((m, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: m.from === 'me' ? 'flex-end' : 'flex-start', margin: '6px 0' }}>
              <div style={{ maxWidth: '78%', padding: '8px 12px', borderRadius: 12, background: m.from === 'me' ? 'var(--accent)' : 'var(--bg-soft)', color: m.from === 'me' ? '#fff' : 'var(--ink)', whiteSpace: 'pre-wrap' }}>
                {m.body}<div style={{ fontSize: 10.5, opacity: .75, marginTop: 3 }}>{m.from === 'me' ? 'You' : m.name} · {new Date(m.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <textarea rows={2} value={msg} onChange={e => setMsg(e.target.value)} placeholder={`Message ${d.owner || d.business}…`}
            style={{ flex: 1, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit' }} />
          <button className="btn btn-primary" style={{ background: 'var(--accent)', color: '#fff' }} onClick={send}>Send</button>
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>My information</div>
          {!edit && <button className="btn btn-ghost" onClick={() => setEdit({ email: d.me.email || '', phone: d.me.phone || '', company: d.me.company || '' })}>Update</button>}
        </div>
        {edit ? <div style={{ marginTop: 10 }}>
          {['email', 'phone', 'company'].map(k => <div className="field" key={k}><label>{k === 'company' ? 'Business' : k[0].toUpperCase() + k.slice(1)}</label>
            <input value={edit[k]} onChange={e => setEdit({ ...edit, [k]: e.target.value })} /></div>)}
          <button className="btn btn-primary" style={{ background: 'var(--accent)', color: '#fff' }} onClick={saveMe}>Save</button>{' '}
          <button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
        </div> : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, marginTop: 8 }}>
          <div><div className="page-sub" style={{ marginTop: 0 }}>Name</div>{d.me.name}</div>
          <div><div className="page-sub" style={{ marginTop: 0 }}>Email</div>{d.me.email || '—'}</div>
          <div><div className="page-sub" style={{ marginTop: 0 }}>Phone</div>{d.me.phone || '—'}</div>
          <div><div className="page-sub" style={{ marginTop: 0 }}>Business</div>{d.me.company || '—'}</div>
        </div>}
      </div>
      <p style={{ fontSize: 11.5, color: 'var(--ink-faint)', marginTop: 14 }}>This page is private to you — please don’t share its link.</p>
    </Shell>
  )
}

// small helper used by the hub to render the same form preview
export function IntakeFormPreview({ fields, services }) {
  const [vals, setVals] = useState({})
  const vis = useMemo(() => fields.filter(f => fieldVisible(f, vals)), [fields, vals])
  return (
    <div>
      {vis.map(f => (
        <div className="field" key={f.key}>
          <label>{f.label}{f.required && <span style={{ color: 'var(--danger)' }}> *</span>}{f.show_if?.key && <span style={{ fontWeight: 400, color: 'var(--ink-faint)' }}> · conditional</span>}</label>
          {f.type === 'textarea' ? <textarea rows={2} value={vals[f.key] || ''} onChange={e => setVals({ ...vals, [f.key]: e.target.value })} />
            : (f.type === 'select' || f.type === 'service') ? <select value={vals[f.key] || ''} onChange={e => setVals({ ...vals, [f.key]: e.target.value })}>
                <option value="">Choose one…</option>{(f.type === 'service' ? services : f.options || []).map(s => <option key={s}>{s}</option>)}</select>
              : <input value={vals[f.key] || ''} onChange={e => setVals({ ...vals, [f.key]: e.target.value })} />}
        </div>
      ))}
    </div>
  )
}

export function useIntakeLeadParam() {
  const [sp, setSp] = useSearchParams()
  return [sp.get('lead'), (id) => { const n = new URLSearchParams(sp); if (id) n.set('lead', id); else n.delete('lead'); setSp(n, { replace: true }) }]
}
