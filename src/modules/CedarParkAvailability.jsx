import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'
import CedarParkRequest, { CedarParkRequests } from './CedarParkRequest'
import CedarParkBoard from './CedarParkBoard'

// ============================================================
// CEDAR PARK AVAILABILITY (Admin settings › Configuration), Becky 12/22. Owners, plus agents who passed the Cedar Park certification (cp_form_ok); agents see only the form.
// Macy Loyd's dispatch sheet as a lookup for SAME-DAY appointments only (Becky 12/22): type a zip, see today's PM status
// (residential; PM only, Becky 12/22). Nothing else to enter; each zip looked up is saved under the person's name.
// Rules come in on the "Update rules" tab (pasted from her "Dispatch -- ZIP Control" tab) until the automatic feed exists.
// A day/time with no rule means OPEN, so statuses are hidden whenever today's rules haven't been loaded.
// Boxes: cpavail.setup / cpavail.setup_load / cpavail.setup_activity. DB: cp_avail_* functions.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 20 }
const inp = { height: 42, border: '1px solid var(--line)', borderRadius: 8, padding: '0 12px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }
const muted = { color: 'var(--ink-soft)', fontSize: 13 }

const EMERGENCY = ['Broken spring', 'Car trapped inside the garage', "Door struck open, or the location can't be secured"]
const RED = { bg: '#FFD9D2', fg: '#86200F' }
const STATUS = {
  'OPEN': { name: 'Open', bg: '#D9F2E6', fg: '#0B5A3C', answer: 'Yes, book it', detail: 'All jobs can be scheduled.' },
  'NEED MORE CALLS': { name: 'Need calls', bg: '#CDEEF5', fg: '#00505F', answer: 'Yes, book it', detail: 'Dispatch has gaps and wants more calls in this timeframe.' },
  'LIMITED': { name: 'Limited', bg: '#FFEFC2', fg: '#664600', answer: 'Yes, but no minor jobs', detail: 'Please do not schedule tune ups or programming jobs.' },
  'CLOSED': { name: 'Closed', ...RED, answer: 'Emergencies only', detail: 'Closed for regular jobs. Emergencies can be scheduled for an added fee.', emergency: true },
  'END OF DAY': { name: 'End of day', ...RED, answer: 'Emergencies only', detail: 'Some techs have left for the day. Emergencies can be scheduled for an added fee.', emergency: true },
  'OVERBOOKED': { name: 'Overbooked', bg: '#33454C', fg: '#FFFFFF', answer: 'No, overbooked', detail: 'This timeframe is overbooked for today. Offer the next available date.' },
}
const statusOf = (s) => STATUS[s] || { name: s || 'Unknown', bg: '#E6E9EB', fg: '#26343A', answer: 'Check with dispatch', detail: `Dispatch marked this “${s}”, which isn't one of the usual statuses. Check with dispatch before booking.` }
const dayDate = (d) => new Date(d + 'T12:00:00')
const dayLabel = (d) => dayDate(d).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' }).replace(',', '')
const etTime = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'
const etToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const ctToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - new Date(t)) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} hr ago` : etTime(t) }
const chip = (on) => ({ minHeight: 44, padding: '0 16px', borderRadius: 10, font: 'inherit', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', background: on ? '#00677D' : 'var(--surface)', color: on ? '#fff' : 'var(--ink)', border: '2px solid ' + (on ? '#00677D' : 'var(--line)') })

function Freshness({ info }) {
  if (!info) return null
  const ok = info.state === 'ok'
  return <div style={{ fontSize: 13.5, fontWeight: 600, padding: '7px 14px', borderRadius: 999, background: ok ? '#D9F2E6' : '#FFD9D2', color: ok ? '#0B5A3C' : '#86200F' }}>
    {info.loaded_at ? `Dispatch statuses updated ${ago(info.loaded_at)}` : 'No statuses loaded yet'}
  </div>
}

function OldData({ info, onLoad }) {
  if (!info || info.state === 'ok') return null
  const hide = info.state !== 'stale'
  return <div role="alert" style={{ background: '#86200F', color: '#fff', borderRadius: 12, padding: '16px 20px' }}>
    <div style={{ fontSize: 17, fontWeight: 700 }}>{hide ? "Today's statuses from Macy's sheet haven't been loaded" : 'Check with dispatch before you book'}</div>
    <div style={{ fontSize: 14, lineHeight: 1.5, marginTop: 4 }}>
      {hide ? `This page can't show Open or Closed for any zip until they are.${info.loaded_at ? ` Last loaded ${etTime(info.loaded_at)}.` : ''} Check with dispatch before booking.`
        : `The rules were last updated ${etTime(info.loaded_at)}. Dispatch may have changed something since then.`}
    </div>
    {onLoad && <button type="button" onClick={onLoad} style={{ font: 'inherit', fontSize: 14, fontWeight: 700, marginTop: 12, minHeight: 42, padding: '0 16px', borderRadius: 9, border: 0, cursor: 'pointer', background: '#fff', color: '#86200F' }}>{hide ? "Load today's rules" : 'Update the rules'}</button>}
  </div>
}

function Lookup({ setInfo }) {
  const [zip, setZip] = useState('')
  const [res, setRes] = useState(null)
  const [saved, setSaved] = useState('')          // '' | 'ok' | error text
  const [err, setErr] = useState('')
  const req = useRef(0), logged = useRef('')

  const load = useCallback(async () => {
    const n = ++req.current
    const full = zip.length === 5
    const { data, error } = await supabase.rpc('cp_avail_lookup', { p_zip: full ? zip : null })
    if (n !== req.current) return
    if (error) { setErr("Couldn't load availability: " + error.message); setRes(null); return }
    setErr(''); setInfo(data); setRes(full ? { ...data, zip } : null)
    const answered = full && (!data.found || data.days.some(d => d.day === data.today))
    if (answered && logged.current !== zip) {
      logged.current = zip
      const { error: e } = await supabase.rpc('cp_avail_log', { p_zip: zip })
      if (logged.current === zip) setSaved(e ? 'This lookup did not save: ' + e.message : 'ok')
    }
  }, [zip, setInfo])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 120000)
    return () => clearInterval(t)
  }, [load])

  const ready = res && res.zip === zip            // never show one zip's answer under another
  const found = ready && res.found, missing = ready && !res.found
  const today = found ? res.days.find(d => d.day === res.today) : null
  const sunday = found && res.days.length > 0 && !today    // their calendar runs Monday to Saturday
  const slots = today ? ['PM'].map(s => ({ s, st: statusOf(today[s].status), note: today[s].note })) : []
  const emergency = slots.some(x => x.st.emergency)

  return <section style={{ ...box, display: 'grid', gap: 20, maxWidth: 860 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 20 }}>
      <div style={{ display: 'grid', gap: 7 }}>
        <label htmlFor="cpz" style={{ fontSize: 14.5, fontWeight: 600 }}>Service zip code</label>
        <input id="cpz" inputMode="numeric" autoComplete="off" value={zip} autoFocus
          onChange={e => { setZip(e.target.value.replace(/\D/g, '').slice(0, 5)); logged.current = ''; setSaved('') }}
          style={{ ...inp, width: 170, height: 54, fontSize: 25, fontWeight: 600, border: '2px solid #0089A6' }} />
      </div>
      <div style={{ ...muted, paddingBottom: 8, fontSize: 14 }}>
        {found ? <>Territory: <b>{res.territory === 'MARBLE FALLS' ? 'Marble Falls' : 'Main'}</b> · Trip charge: <b>${res.trip_charge}</b></> : zip.length < 5 ? "Type the zip to see today's availability." : ready || err ? '' : 'Checking…'}
      </div>
    </div>
    <div aria-live="polite" style={{ display: 'grid', gap: 16 }}>
      {err && <div role="alert" style={{ color: 'var(--failed)' }}>{err} Check with dispatch.</div>}
      {missing && <div style={{ background: '#33454C', color: '#fff', borderRadius: 12, padding: '18px 20px' }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>Zip not found: transfer the call</div>
        <div style={{ fontSize: 14.5, marginTop: 4 }}>{zip} is not on the Cedar Park list and may be out of area. Transfer to the rep on site.</div>
      </div>}
      {found && !today && <div style={{ background: 'var(--canvas)', borderRadius: 12, padding: '18px 20px' }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>Check with dispatch</div>
        <div style={{ fontSize: 14.5, marginTop: 4 }}>{sunday ? "Cedar Park's calendar has no Sunday times." : "Today's rules haven't been loaded, so there's no answer for this zip."}</div>
      </div>}
      {today && <>
        <div style={{ fontSize: 14.5, fontWeight: 600 }}>This afternoon, {dayLabel(res.today)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
          {slots.map(({ s, st, note }) => <div key={s} style={{ background: st.bg, color: st.fg, borderRadius: 12, padding: '18px 20px' }}>
            <div style={{ fontSize: 14.5, fontWeight: 600 }}>{s} · {st.name}</div>
            <div style={{ fontSize: 23, fontWeight: 700, lineHeight: 1.2, margin: '3px 0 6px' }}>{st.answer}</div>
            <div style={{ fontSize: 14.5, lineHeight: 1.45 }}>{st.detail}</div>
            {note && <div style={{ fontSize: 14.5, marginTop: 8 }}><b>Dispatch note:</b> {note}</div>}
          </div>)}
        </div>
        {emergency && <div style={{ fontSize: 14.5, lineHeight: 1.5 }}><b>Emergencies are ${res.trip_charge} trip charge plus a $75 emergency fee.</b> What counts:
          <ul style={{ margin: '5px 0 0', paddingLeft: 20 }}>{EMERGENCY.map(e => <li key={e}>{e}</li>)}</ul></div>}
      </>}
      {saved && saved !== 'ok' && <div style={{ color: 'var(--failed)', fontSize: 13 }}>{saved}</div>}
    </div>
  </section>
}

function Tile({ label, tip, value }) {
  const [show, setShow] = useState(false)
  return <div style={{ ...box, padding: '15px 18px' }}>
    <div style={{ position: 'relative', fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>{label}
      <button type="button" aria-label={`${label}: ${tip}`} onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)} onFocus={() => setShow(true)} onBlur={() => setShow(false)}
        style={{ all: 'unset', cursor: 'help', color: 'var(--accent)', padding: '0 4px' }}>ⓘ</button>
      {show && <div role="tooltip" style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 5, zIndex: 20, background: '#021116', color: '#fff', borderRadius: 8, padding: '9px 11px', fontSize: 12.5, fontWeight: 400, lineHeight: 1.45 }}>{tip}</div>}
    </div>
    <div style={{ fontSize: 28, fontWeight: 700, color: 'var(--ink)' }}>{value}</div>
  </div>
}

function Activity() {
  const [from, setFrom] = useState(etToday)
  const [to, setTo] = useState(etToday)
  const [who, setWho] = useState('')
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    if (!from || !to) return
    supabase.rpc('cp_avail_activity', { p_from: from, p_to: to, p_profile: who || null }).then(({ data, error }) => {
      if (!live) return
      setErr(error ? error.message : ''); setD(error ? null : data)
    })
    return () => { live = false }
  }, [from, to, who])
  const th = { textAlign: 'left', padding: '11px 14px', borderBottom: '1px solid var(--line)', fontSize: 13, whiteSpace: 'nowrap' }
  const td = { ...th, fontWeight: 400, fontSize: 13.5 }
  return <div style={{ display: 'grid', gap: 16 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
      <label style={muted}>From <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} style={inp} /></label>
      <label style={muted}>To <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} style={inp} /></label>
      <select aria-label="Person" value={who} onChange={e => setWho(e.target.value)} style={inp}>
        <option value="">Everyone</option>
        {(d?.who || []).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        {who && !(d?.who || []).some(w => w.id === who) && <option value={who}>Selected person</option>}
      </select>
    </div>
    {err && <div role="alert" style={{ color: 'var(--failed)' }}>Couldn't load activity: {err}</div>}
    {!d && !err && <div style={muted}>Loading…</div>}
    {d && <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <Tile label="Lookups" value={d.lookups} tip="Zip codes entered on the Lookup tab, including zips that aren't on Cedar Park's list." />
        <Tile label="People using it" value={d.people} tip="Different people with at least one lookup in these dates." />
      </div>
      <div style={{ ...box, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 520 }}>
          <thead><tr>{['Time', 'Person', 'Zip', 'PM status shown'].map(h => <th key={h} scope="col" style={th}>{h}</th>)}</tr></thead>
          <tbody>{d.rows.map(r => <tr key={r.id}><td style={td}>{etTime(r.at)}</td><td style={{ ...td, fontWeight: 600 }}>{r.name}</td><td style={td}>{r.zip}</td>
            <td style={td}>{r.status === 'ZIP NOT FOUND' ? 'Zip not found' : statusOf(r.status.split('PM ').pop()).name}</td></tr>)}</tbody>
        </table>
        {!d.rows.length && <div style={{ ...muted, padding: 18 }}>No lookups in these dates.</div>}
      </div>
      {d.lookups > d.rows.length && <div style={muted}>Showing the latest {d.rows.length} of {d.lookups} lookups. The totals count all of them.</div>}
    </>}
  </div>
}

// Excel copies as tab-separated text; a cell holding a line break, tab or quote is wrapped in quotes.
function parseTsv(text) {
  const rows = []; let row = [], cell = '', q = false
  const t = text.replace(/\r\n?/g, '\n')
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c }
    else if (c === '"' && cell === '') q = true
    else if (c === '\t') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return { rows, unclosed: q }
}
const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase()
const TIMEFRAMES = new Set(['AM RESIDENTIAL', 'PM RESIDENTIAL', 'AM COMMERCIAL', 'PM COMMERCIAL', 'ALL RESIDENTIAL', 'ALL COMMERCIAL', 'ALL'])
function toDay(s) {
  const v = String(s || '').trim()
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/), y, mo, d
  if (m) [, y, mo, d] = m
  else if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/))) { [, mo, d, y] = m; if (y.length === 2) y = '20' + y }
  else return null
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const x = dayDate(iso)
  return !isNaN(x) && x.toLocaleDateString('en-CA') === iso ? iso : null
}
export function readRules(text, today) {
  const { rows, unclosed } = parseTsv(text)
  const out = [], bad = [], other = new Set(), odd = new Set(); let past = 0
  if (unclosed) bad.push({ line: rows.length, why: 'a quotation mark is never closed, so rows after it may be missing' })
  rows.forEach((r, i) => {
    const [date, tf, scope, terr, zip, status, note] = r
    // The sheet's empty rows still say ZIP in the third column, so that word alone doesn't make a row.
    if (![date, tf, terr, zip, status].some(x => String(x || '').trim())) return
    if (norm(date) === 'DATE') return
    const no = (why) => bad.push({ line: i + 1, why })
    const d = toDay(date)
    if (!d) return no(`“${String(date || '').trim() || 'blank'}” isn't a date with a year`)
    if (d < today) { past++; return }
    if (!TIMEFRAMES.has(norm(tf))) return no(`“${String(tf || '').trim() || 'blank'}” isn't a timeframe`)
    const s = norm(scope) === 'ZIP' ? 'zip' : norm(scope) === 'TERRITORY' ? 'territory' : null
    if (!s) return no('the third column should say ZIP or Territory')
    const z = String(zip || '').trim()
    if (s === 'zip' && !/^\d{5}$/.test(z)) return no(`“${z || 'blank'}” isn't a 5-digit zip`)
    if (s === 'territory' && !norm(terr)) return no('the territory is blank')
    if (s === 'territory' && !['MAIN', 'MARBLE FALLS'].includes(norm(terr))) other.add(norm(terr))
    if (norm(status) && !STATUS[norm(status)]) odd.add(norm(status))
    out.push({ d, tf: norm(tf), s, terr: norm(terr), zip: s === 'zip' ? z : '', st: norm(status), note: String(note || '').trim() })
  })
  return { rows: out, bad, past, other: [...other], odd: [...odd] }
}

function UpdateRules({ info, setInfo }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const p = useMemo(() => text.trim() ? readRules(text, ctToday()) : null, [text])
  const byDay = useMemo(() => { const m = {}; (p?.rows || []).forEach(r => { m[r.d] = (m[r.d] || 0) + 1 }); return Object.entries(m).sort() }, [p])
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('cp_avail_load', { p_rows: p.rows })
    setBusy(false)
    if (error) return setMsg({ err: true, text: 'Nothing was changed: ' + error.message })
    setInfo(i => ({ ...i, ...data })); setText(''); setMsg({ text: `Updated. The request form now shows today’s statuses.` })
  }
  return <div style={{ ...box, display: 'grid', gap: 14, maxWidth: 860 }}>
    <h2 style={{ margin: 0, fontSize: 17 }}>Today's statuses</h2>
    {info?.source === 'sheet' && <div role="status" style={{ background: info.state === 'ok' ? '#D9F2E6' : '#FFD9D2', color: info.state === 'ok' ? '#0B5A3C' : '#86200F', borderRadius: 10, padding: '13px 16px', fontSize: 14.5, lineHeight: 1.5 }}>
      <b>{info.state === 'ok' ? "Updating by itself from Macy's sheet." : "The automatic update has stopped."}</b> Last checked {etTime(info.loaded_at)}.{info.state !== 'ok' && ' Use the steps below until it is fixed.'}
      {info.skipped > 0 && <> {info.skipped} unfinished row{info.skipped === 1 ? ' was' : 's were'} skipped (a missing zip, status or timeframe).</>}</div>}
    <div style={{ fontSize: 14, lineHeight: 1.55 }}><b>Backup only.</b> If the automatic update stops, you can paste today's rows here.
      <ol style={{ margin: '6px 0 0', paddingLeft: 22 }}>
        <li>Open Macy's Availability Calendar and go to the <b>Dispatch -- ZIP Control</b> tab.</li>
        <li>Select columns <b>A through G</b> (Date to Dispatch Notes) for <b>today's</b> rows, and copy.</li>
        <li>Paste below, check the counts, then press Update statuses.</li>
      </ol></div>
    <div style={muted}>Paste all of today's rows each time. Rows for later days are fine to include, but the lookup only shows today. An update replaces every rule from the last one, and any time without a rule shows as Open.</div>
    <textarea aria-label="Rows from the ZIP Control tab" value={text} onChange={e => { setText(e.target.value); setMsg(null) }} rows={9} spellCheck={false} placeholder={'12/22/2026\tAM Residential\tZIP\tMAIN\t78735\tCLOSED'}
      style={{ ...inp, height: 'auto', padding: 12, fontFamily: 'ui-monospace, monospace', fontSize: 12.5, whiteSpace: 'pre', resize: 'vertical', width: '100%', boxSizing: 'border-box' }} />
    {p && <div style={{ display: 'grid', gap: 7, fontSize: 14 }}>
      <div><b>{p.rows.length}</b> rule{p.rows.length === 1 ? '' : 's'} from today on{p.past ? ` (${p.past} from past days left out)` : ''}</div>
      {byDay.length > 0 && <div style={muted}>{byDay.map(([d, n]) => `${dayLabel(d)}: ${n}`).join(' · ')}</div>}
      {p.rows.length > 0 && !p.rows.some(r => r.d === ctToday()) && <div style={{ color: '#92400E' }}><b>None of these rules are for today.</b> If you update now, every zip will show Open today.</div>}
      {p.other.length > 0 && <div style={{ color: '#92400E' }}>Rules for {p.other.join(' and ')} won't change any lookup. The zip list only uses Main and Marble Falls.</div>}
      {p.odd.length > 0 && <div style={{ color: '#92400E' }}>Unfamiliar status: {p.odd.join(', ')}. Those times will say “Check with dispatch”.</div>}
      {p.bad.length > 0 && <div role="alert" style={{ color: 'var(--failed)' }}><b>{p.bad.length} row{p.bad.length === 1 ? '' : 's'} can't be read.</b> Fix {p.bad.length === 1 ? 'it' : 'them'} above before updating, because a missing rule would show as Open.
        <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>{p.bad.slice(0, 5).map((b, i) => <li key={i}>Row {b.line}: {b.why}</li>)}</ul></div>}
    </div>}
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <button className="btn btn-primary" disabled={busy || !p || !p.rows.length || p.bad.length > 0} onClick={save}>{busy ? 'Updating…' : 'Update statuses'}</button>
      {msg && <span role="status" style={{ fontSize: 14, color: msg.err ? 'var(--failed)' : 'var(--passed)' }}>{msg.text}</span>}
    </div>
    {info?.loaded_at && <div style={muted}>Last update: {etTime(info.loaded_at)}{info.by ? ` by ${info.by}` : ''}, {info.rules} rule{info.rules === 1 ? '' : 's'}.</div>}
  </div>
}

export default function CedarParkAvailability() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const [tab, setTab] = useState('form')
  const [info, setInfo] = useState(null)
  useEffect(() => { supabase.rpc('cp_avail_lookup', { p_zip: null }).then(({ data }) => { if (data) setInfo(i => i || data) }) }, [])
  // The Lookup tab only answers when today's statuses are loaded, so it stays hidden until then (Becky hit the dead end twice, 12/22).
  const loaded = info?.state === 'ok' || info?.state === 'stale'
  const tabs = [['form', 'Request form'], ['board', 'New board (testing)'], can('cpavail.setup') && (loaded || tab === 'lookup') && ['lookup', 'Lookup'], can('cpavail.setup_activity') && ['requests', 'Requests'], can('cpavail.setup_activity') && ['activity', 'Activity'], can('cpavail.setup_load') && ['rules', "Today's statuses"]].filter(Boolean)
  return <div style={{ display: 'grid', gap: 16 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
      <div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Cedar Park availability</h1></div>
      {loaded && <Freshness info={info} />}
    </div>
    {tabs.length > 1 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{tabs.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} style={{ ...chip(tab === k), minHeight: 38, fontSize: 13.5 }} onClick={() => setTab(k)}>{l}</button>)}</div>}
    {tab === 'lookup' && <><OldData info={info} onLoad={can('cpavail.setup_load') ? () => setTab('rules') : null} /><Lookup setInfo={setInfo} /></>}
    <div hidden={tab !== 'form'}><CedarParkRequest /></div>{/* stays mounted, so checking the Lookup tab doesn't clear a half-filled form */}
    {tab === 'board' && <CedarParkBoard {...{ statusOf, dayLabel, ago, chip, box, inp }} />}
    {tab === 'requests' && <CedarParkRequests />}
    {tab === 'activity' && <Activity />}
    {tab === 'rules' && <UpdateRules info={info} setInfo={setInfo} />}
  </div>
}
