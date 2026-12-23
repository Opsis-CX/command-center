import React, { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// CEDAR PARK REQUEST FORM (Becky 12/22): same-day service and callbacks, one form. Any other day stays on the regular booking form.
// The agent types a zip and sees today's morning and afternoon status (cp_avail_lookup); agents have no access to Macy's sheet. Overbooked = no same-day, emergencies included.
// Each request saves, then edge function cp-request-send emails it: same-day to Residential Service + dispatch, callbacks to Residential Service.
// Recipients and the test/live switch: qa_program_settings.cedar_park_requests. In test mode every email goes to Becky only.
// DB: cp_request_save / cp_request_list / cp_request_live. Boxes: cpavail.setup (fill out), cpavail.setup_activity (see requests).
// ============================================================

async function sendEmail(id) {
  const { data, error } = await supabase.functions.invoke('cp-request-send', { body: { id } })
  if (!error) return { live: !!data?.live }
  let msg = ''
  try { msg = (await error.context.json()).error } catch { /* no answer came back */ }
  return { err: msg || "The email didn't go out." }
}

const card = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 22, display: 'grid', gap: 17 }
const inp = { width: '100%', boxSizing: 'border-box', minHeight: 44, padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 8, font: 'inherit', fontSize: 14.5, fontWeight: 400, background: 'var(--surface)', color: 'var(--ink)' }
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 15 }
const h2 = { margin: 0, fontSize: 18 }
const muted = { color: 'var(--ink-soft)', fontSize: 13.5 }
const btn = (on, big) => ({ minHeight: big ? 50 : 42, padding: big ? '0 22px' : '0 14px', borderRadius: 10, font: 'inherit', fontSize: big ? 15.5 : 14, fontWeight: 600, cursor: 'pointer', background: on ? '#00677D' : 'var(--surface)', color: on ? '#fff' : 'var(--ink)', border: '2px solid ' + (on ? '#00677D' : 'var(--line)') })

const TONE = { ok: ['#D9F2E6', '#0B5A3C'], warn: ['#FFEFC2', '#664600'], em: ['#FFD9D2', '#86200F'], stop: ['#33454C', '#FFFFFF'] }
const ST = {
  'Open': ['ok', 'Book it.', 'All jobs can be scheduled.'],
  'Need more calls': ['ok', 'Book it.', 'Dispatch wants more calls today.'],
  'Limited': ['warn', 'Book it, but no small jobs.', 'No tune ups or programming today.'],
  'Emergency only': ['em', 'Emergencies only.', 'Adds a $75 fee to the $55 trip charge.'],
  'End of day': ['em', 'Emergencies only.', 'Adds a $75 fee to the $55 trip charge.'],
  'Overbooked': ['stop', 'No same-day appointments, including emergencies.', 'Offer the next available day on the regular booking form.'],
  'Zip not found': ['stop', 'Transfer the call to Cedar Park.', 'The zip may be wrong or out of area. Check it with the caller first.'],
}
// What dispatch calls each status -> the status on this form.
const FROM_SHEET = { 'OPEN': 'Open', 'NEED MORE CALLS': 'Need more calls', 'LIMITED': 'Limited', 'CLOSED': 'Emergency only', 'END OF DAY': 'End of day', 'OVERBOOKED': 'Overbooked' }
const HALF = { 'This morning': 'AM', 'This afternoon': 'PM' }
const SLOTS = ['This morning', 'This afternoon']
const EMERGENCIES = ['Broken spring', 'Car trapped inside the garage', "Door stuck open, can't secure the home", "Door stuck closed, can't get it open"]
const ISSUES = ['Backed into garage', 'Bottom seal issue', 'Broken spring', 'Door or motor is noisy', 'Door is off-track', 'Door opens slowly', "Won't close with motor", "Won't open with motor", 'Opener issue', 'Remote or keypad not working', 'Weather seal issue', 'Other issue']
const REASONS = ['Billing', 'Existing appointment', 'Warranty or past service', 'New door or estimate', 'Something else']
const blank = () => ({ kind: 'same_day', zip: '', slot: '', status: '', emergency: '', reason: '', need: '', best_time: 'Any time today', first_name: '', last_name: '', phone: '', email: '', street: '', city: '', state: 'TX', gate: '', used: '', issues: [], more: '', garage: '', warranty: false, fees_told: false })

function Field({ label, bad, children }) {
  return <label style={{ display: 'grid', gap: 6, fontSize: 13.5, fontWeight: 600, minWidth: 0, alignContent: 'start' }}>{label}{children}{bad && <span style={{ color: 'var(--failed)', fontWeight: 500 }}>{bad}</span>}</label>
}
function Pick({ label, options, value, onPick, bad }) {
  return <div role="group" aria-label={label} style={{ display: 'grid', gap: 8 }}>
    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{label}</div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{options.map(o => { const on = Array.isArray(value) ? value.includes(o) : value === o; return <button key={o} type="button" aria-pressed={on} style={btn(on)} onClick={() => onPick(o)}>{o}</button> })}</div>
    {bad && <span style={{ color: 'var(--failed)', fontSize: 13.5 }}>{bad}</span>}
  </div>
}

function problems(f) {
  const same = f.kind === 'same_day', b = {}, need = (k, t) => { if (!f[k].trim()) b[k] = t }
  need('first_name', 'Enter the first name.'); need('last_name', 'Enter the last name.')
  if (!/^1?\d{10}$/.test(f.phone.replace(/\D/g, ''))) b.phone = 'Enter a 10-digit phone number.'
  if ((same || f.email.trim()) && !/^\S+@\S+\.\S+$/.test(f.email.trim())) b.email = 'Enter a full email address.'
  if (same) {
    if (!/^\d{5}$/.test(f.zip)) b.zip = 'Enter a 5-digit zip.'
    if (!f.slot) b.slot = 'Pick morning or afternoon.'
    if (!f.status) b.status = 'Pick the status.'
    if (ST[f.status]?.[0] === 'em' && !f.emergency) b.emergency = 'Choose the emergency.'
    need('street', 'Enter the street address.'); need('city', 'Enter the city.'); need('state', 'Enter the state.')
    if (!f.issues.length) b.issues = 'Pick at least one.'
    if (!f.fees_told) b.fees_told = 'Tell the caller about the fees, then check this box.'
  } else { if (!f.reason) b.reason = 'Pick a reason.'; need('need', 'Say what the caller needs.') }
  return b
}

export default function CedarParkRequest() {
  const [f0, setF] = useState(blank)
  const [answer, setAnswer] = useState(null)      // today's statuses for one zip
  const [lookErr, setLookErr] = useState(false)
  const logged = useRef('')
  // Type a zip and today's morning and afternoon statuses come back. Rechecked every 2 minutes while the form is open.
  useEffect(() => {
    let on = true
    setAnswer(null); setLookErr(false)
    if (f0.kind !== 'same_day' || f0.zip.length !== 5) return
    const zip = f0.zip
    const check = async () => {
      const { data, error } = await supabase.rpc('cp_avail_lookup', { p_zip: zip })
      if (!on) return
      setLookErr(!!error); setAnswer(error ? null : data)
      if (!error && logged.current !== zip && (!data.found || data.days.some(d => d.day === data.today))) { logged.current = zip; supabase.rpc('cp_avail_log', { p_zip: zip }).then(() => {}) }
    }
    check()
    const t = setInterval(() => { if (document.visibilityState === 'visible') check() }, 120000)
    return () => { on = false; clearInterval(t) }
  }, [f0.zip, f0.kind])
  const zipOk = f0.zip.length === 5
  const today = answer?.found ? answer.days.find(d => d.day === answer.today) : null
  const missing = !!answer && !answer.found
  const sheetStatus = today && f0.slot ? today[HALF[f0.slot]].status : ''
  const manual = zipOk && (lookErr || (!!answer && !missing && !today) || (!!sheetStatus && !FROM_SHEET[sheetStatus]))
  const status = missing ? 'Zip not found' : manual ? f0.status : FROM_SHEET[sheetStatus] || ''
  const f = { ...f0, status }
  // A different status can mean a different fee, so the agent confirms it again.
  useEffect(() => { setF(x => ({ ...x, fees_told: false, emergency: ST[status]?.[0] === 'em' ? x.emergency : '' })) }, [status])
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(null)          // { kind, id, live, err }
  const [live, setLive] = useState(null)
  useEffect(() => { supabase.rpc('cp_request_live').then(({ data }) => setLive(data === true)) }, [])
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const same = f.kind === 'same_day'
  const [tone, title, text] = ST[f.status] || []
  const stop = same && tone === 'stop', em = same && tone === 'em'
  const all = problems(f), bad = tried ? all : {}
  const input = (k, label, more = {}) => <Field label={label} bad={bad[k]}><input value={f[k]} onChange={e => set(k, e.target.value)} autoComplete="off" aria-invalid={!!bad[k]} style={{ ...inp, ...(bad[k] ? { border: '1px solid var(--failed)' } : {}) }} {...more} /></Field>
  const pickIssue = (i) => set('issues', f.issues.includes(i) ? f.issues.filter(x => x !== i) : [...f.issues, i])
  const again = () => { setF(blank()); setKey(crypto.randomUUID()); setTried(false); setErr(''); setDone(null) }
  const send = async () => {
    setTried(true); setErr('')
    if (Object.keys(all).length) return
    setBusy(true)
    const { data: id, error } = await supabase.rpc('cp_request_save', { p_key: key, p: f })
    if (error) { setBusy(false); return setErr('This request did not save: ' + error.message) }
    const r = await sendEmail(id)
    setBusy(false); setDone({ kind: f.kind, id, ...r })
  }
  const retry = async () => { setBusy(true); const r = await sendEmail(done.id); setBusy(false); setDone(d => ({ kind: d.kind, id: d.id, ...r })) }

  const sameDone = done?.kind === 'same_day'
  if (done) return <div style={{ maxWidth: 860 }}>
    <div role={done.err ? 'alert' : 'status'} style={{ background: done.err ? '#FFD9D2' : '#D9F2E6', color: done.err ? '#86200F' : '#0B5A3C', borderRadius: 12, padding: 26, display: 'grid', gap: 11, justifyItems: 'start' }}>
      <div style={{ fontSize: 22, fontWeight: 700 }}>{done.err ? 'Saved, but not emailed' : done.live ? 'Sent to Cedar Park' : 'Test sent, not to Cedar Park'}</div>
      <div style={{ fontSize: 14.5, lineHeight: 1.5 }}>{done.err ? `${done.err} Cedar Park doesn't have this request yet. Try again, and tell your supervisor if it keeps failing.`
        : done.live ? `${sameDone ? 'Residential Service and dispatch have' : 'Residential Service has'} the ${sameDone ? 'same-day' : 'callback'} request. It is saved under your name.` : 'The test email went to Becky only. The request is saved under your name.'}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {done.err && <button type="button" disabled={busy} onClick={retry} style={{ ...btn(true, true), background: '#86200F', border: '2px solid #86200F' }}>{busy ? 'Sending…' : 'Try again'}</button>}
        <button type="button" disabled={busy} onClick={again} style={done.err ? btn(false, true) : { ...btn(true, true), background: '#0B5A3C', border: '2px solid #0B5A3C' }}>Start a new request</button>
      </div>
    </div></div>

  return <div style={{ display: 'grid', gap: 18, maxWidth: 860 }}>
    {live === false && <div role="note" style={{ background: '#FFEFC2', color: '#664600', borderRadius: 12, padding: '13px 17px', fontSize: 14, lineHeight: 1.5 }}><b>Testing only.</b> Emails go to Becky, not to Cedar Park.</div>}
    <div style={{ display: 'grid', gap: 9 }}>
      <div style={{ fontSize: 15, fontWeight: 600 }}>What does the caller need?</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>{[['same_day', 'Same-day service'], ['callback', 'Callback']].map(([k, l]) => <button key={k} type="button" aria-pressed={f.kind === k} style={btn(f.kind === k, true)} onClick={() => { set('kind', k); setTried(false); setErr('') }}>{l}</button>)}</div>
      <div style={muted}>Any other day: use the regular booking form. Gate or commercial door: transfer to Andy at (512) 957-9005.</div>
    </div>
    {same ? <section style={card}>
      <h2 style={h2}>Can we book it today?</h2>
      <div style={{ maxWidth: 260 }}>{input('zip', 'Service zip code *', { inputMode: 'numeric', onChange: e => { const z = e.target.value.replace(/\D/g, '').slice(0, 5); setF(x => ({ ...x, zip: z, slot: '', status: '', emergency: '', fees_told: false })) } })}</div>
      {zipOk && !answer && !lookErr && <div style={muted}>Checking…</div>}
      {today && <div role="group" aria-label="Pick a time" style={{ display: 'grid', gap: 8 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>When do they want it? *</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>{SLOTS.map(sl => {
          const day = today[HALF[sl]], st = FROM_SHEET[day.status], c = TONE[ST[st]?.[0]] || ['#E6E9EB', '#26343A'], on = f.slot === sl
          return <button key={sl} type="button" aria-pressed={on} onClick={() => set('slot', sl)} style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer', background: c[0], color: c[1], borderRadius: 12, padding: '14px 16px', border: '3px solid ' + (on ? '#00677D' : 'transparent') }}>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{on ? '✓ ' : ''}{sl}</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{st || day.status}</div>
            {day.note && <div style={{ fontSize: 13.5, marginTop: 4 }}>Dispatch note: {day.note}</div>}
          </button> })}</div>
        {answer.state === 'stale' && <div role="alert" style={{ background: '#FFEFC2', color: '#664600', borderRadius: 10, padding: '12px 15px', fontSize: 14.5, lineHeight: 1.5 }}><b>These statuses may be out of date.</b> Check with your supervisor before you book.</div>}
        <div style={muted}>Statuses as of {new Date(answer.loaded_at).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET</div>
        {bad.slot && <span style={{ color: 'var(--failed)', fontSize: 13.5 }}>{bad.slot}</span>}
      </div>}
      {manual && <>
        <div role="alert" style={{ background: '#FFEFC2', color: '#664600', borderRadius: 10, padding: '13px 16px', fontSize: 14.5, lineHeight: 1.5 }}><b>{lookErr ? "Couldn't check this zip." : "Today's status isn't available for this zip."}</b> Check with your supervisor before you book, then pick the status they give you.</div>
        <Pick label="When do they want it? *" options={SLOTS} value={f.slot} onPick={v => setF(x => ({ ...x, slot: v, status: '' }))} bad={bad.slot} />
        <Pick label="Status *" options={Object.keys(ST)} value={f.status} onPick={v => set('status', v)} bad={bad.status} />
      </>}
      <div aria-live="polite">{tone && <div style={{ background: TONE[tone][0], color: TONE[tone][1], borderRadius: 10, padding: '13px 16px', fontSize: 14.5, lineHeight: 1.5 }}><b>{title}</b> {text}</div>}</div>
      {em && <Field label="What makes it an emergency? *" bad={bad.emergency}><select value={f.emergency} onChange={e => set('emergency', e.target.value)} style={inp}><option value="">Choose one</option>{EMERGENCIES.map(x => <option key={x}>{x}</option>)}</select></Field>}
    </section> : <section style={card}>
      <h2 style={h2}>What is the callback about?</h2>
      <Pick label="Reason *" options={REASONS} value={f.reason} onPick={r => set('reason', r)} bad={bad.reason} />
      <Field label="What does the caller need? *" bad={bad.need}><textarea rows={4} maxLength={2000} value={f.need} onChange={e => set('need', e.target.value)} placeholder="Include any invoice number, appointment date or promise already made" style={{ ...inp, resize: 'vertical' }} /></Field>
      <div style={{ maxWidth: 320 }}><Field label="Best time to call back"><select value={f.best_time} onChange={e => set('best_time', e.target.value)} style={inp}>{['Any time today', 'Morning', 'Afternoon', 'Tomorrow'].map(x => <option key={x}>{x}</option>)}</select></Field></div>
    </section>}
    {!stop && <>
      <section style={card}>
        <h2 style={h2}>Caller</h2>
        <div style={grid}>{input('first_name', 'First name *')}{input('last_name', 'Last name *')}{input('phone', 'Phone *', { inputMode: 'tel' })}{input('email', same ? 'Email *' : 'Email', { inputMode: 'email' })}</div>
        {same && <>{input('street', 'Street address *')}<div style={grid}>{input('city', 'City *')}{input('state', 'State *')}</div>{input('gate', 'Gate code or help finding the house')}</>}
        <fieldset style={{ border: 0, margin: 0, padding: 0 }}><legend style={{ fontSize: 13.5, fontWeight: 600, padding: 0, marginBottom: 8 }}>Have they used Cedar Park before?</legend>
          <div style={{ display: 'flex', gap: 22, fontSize: 14.5 }}>{['Yes', 'No'].map(v => <label key={v} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="radio" name="cpr-used" checked={f.used === v} onChange={() => set('used', v)} />{v}</label>)}</div></fieldset>
      </section>
      {same && <section style={card}>
        <h2 style={h2}>What's wrong with the door?</h2>
        <Pick label="Pick all that apply *" options={ISSUES} value={f.issues} onPick={pickIssue} bad={bad.issues} />
        <Field label="Tell us more"><textarea rows={3} maxLength={2000} value={f.more} onChange={e => set('more', e.target.value)} style={{ ...inp, resize: 'vertical' }} /></Field>
        <div style={{ maxWidth: 320 }}><Field label="Garage size"><select value={f.garage} onChange={e => set('garage', e.target.value)} style={inp}><option value="">Not sure</option><option>Single car</option><option>Double car</option></select></Field></div>
        <label style={{ display: 'flex', gap: 10, fontSize: 14.5 }}><input type="checkbox" checked={f.warranty} onChange={e => set('warranty', e.target.checked)} />Caller believes this is under warranty from prior service</label>
        <div><label style={{ display: 'flex', gap: 10, fontSize: 14.5, fontWeight: 600, background: 'var(--canvas)', borderRadius: 10, padding: '13px 15px' }}><input type="checkbox" checked={f.fees_told} onChange={e => set('fees_told', e.target.checked)} />I told the caller about the $55 trip charge{em ? ' and the $75 emergency fee' : ''} *</label>
          {bad.fees_told && <div style={{ color: 'var(--failed)', fontSize: 13.5, marginTop: 6 }}>{bad.fees_told}</div>}</div>
      </section>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
        <button type="button" disabled={busy} onClick={send} style={{ ...btn(true, true), opacity: busy ? .6 : 1 }}>{busy ? 'Sending…' : `Send ${same ? 'same-day' : 'callback'} request`}</button>
        {(err || Object.keys(bad).length > 0) && <span role="alert" style={{ color: 'var(--failed)', fontSize: 14 }}>{err || 'Fill in the parts marked in red above.'}</span>}
      </div>
    </>}
  </div>
}

const et = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const phone = (p) => `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`
const lines = (r) => { const d = r.details; return (r.kind === 'same_day' ? [
  ['Wanted', d.slot], ['Status shown', d.status], ['Emergency', d.emergency], ['Issues', d.issues?.join(', ')], ['Address', `${d.street}, ${d.city}, ${d.state} ${d.zip}`], ['Gate code', d.gate], ['Email', d.email], ['Used before', d.used], ['Garage', d.garage], ['Warranty', d.warranty ? 'Yes' : ''], ['Details', d.more],
  ['Fees told', d.emergency ? '$55 trip charge and $75 emergency fee' : '$55 trip charge'],
] : [['Reason', d.reason], ['Needs', d.need], ['Best time', d.best_time], ['Email', d.email], ['Used before', d.used]]).filter(x => x[1]) }

export function CedarParkRequests() {
  const [from, setFrom] = useState(today), [to, setTo] = useState(today)
  const [d, setD] = useState(null), [err, setErr] = useState('')
  const [sending, setSending] = useState(0), [fail, setFail] = useState({}), [n, setN] = useState(0)
  const send = async (id) => { setSending(id); setFail({}); const r = await sendEmail(id); setSending(0); if (r.err) setFail({ id, err: r.err }); else setN(x => x + 1) }
  useEffect(() => {
    let live = true
    if (!from || !to) return
    supabase.rpc('cp_request_list', { p_from: from, p_to: to }).then(({ data, error }) => { if (live) { setErr(error ? error.message : ''); setD(error ? null : data) } })
    return () => { live = false }
  }, [from, to, n])
  const date = { ...inp, width: 'auto', display: 'inline-block' }
  return <div style={{ display: 'grid', gap: 14, maxWidth: 860 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
      <label style={muted}>From <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} style={date} /></label>
      <label style={muted}>To <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} style={date} /></label>
    </div>
    {err && <div role="alert" style={{ color: 'var(--failed)' }}>Couldn't load requests: {err}</div>}
    {!d && !err && <div style={muted}>Loading…</div>}
    {d && !d.rows.length && <div style={{ ...card, ...muted }}>No requests in these dates.</div>}
    {d?.rows.map(r => <article key={r.id} style={{ ...card, padding: 0, gap: 0, overflow: 'hidden' }}>
      <div style={{ background: r.kind === 'same_day' ? '#86200F' : '#00677D', color: '#fff', padding: '12px 18px', fontWeight: 700, fontSize: 15 }}>{r.kind === 'same_day' ? `SAME DAY: ${r.details.emergency || r.details.issues[0]}, ${r.details.zip}` : `CALLBACK: ${r.details.reason}`}, {r.first_name} {r.last_name}</div>
      <dl style={{ margin: 0, padding: '14px 18px', display: 'grid', gridTemplateColumns: 'minmax(90px, 130px) 1fr', gap: '7px 14px', fontSize: 14 }}>
        {[['Phone', phone(r.phone)], ...lines(r), ['Taken by', `${r.name || 'Former team member'}, ${et(r.at)}`], ['Emailed', r.sent_at ? `${et(r.sent_at)} to ${(r.sent_to || []).join(', ')}` : 'Not sent']].map(([k, v]) => <React.Fragment key={k}><dt style={{ color: 'var(--ink-soft)' }}>{k}</dt><dd style={{ margin: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{v}</dd></React.Fragment>)}
      </dl>
      {!r.sent_at && <div style={{ padding: '0 18px 16px', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}><button type="button" disabled={sending === r.id} onClick={() => send(r.id)} style={btn(true)}>{sending === r.id ? 'Sending…' : 'Send the email'}</button>{fail.id === r.id && <span role="alert" style={{ color: 'var(--failed)', fontSize: 14 }}>{fail.err}</span>}</div>}
    </article>)}
    {d && d.total > d.rows.length && <div style={muted}>Showing the latest {d.rows.length} of {d.total} requests.</div>}
  </div>
}
