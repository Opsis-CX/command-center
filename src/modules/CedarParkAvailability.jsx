import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// CEDAR PARK AVAILABILITY (Admin settings › Configuration), Becky 12/22. Admin-only for now; agents come later.
// Macy Loyd's dispatch sheet as a lookup: zip + job type + day/time → can we book it, and at what fee.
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
  'OPEN': { name: 'Open', bg: '#D9F2E6', fg: '#0B5A3C', answer: 'Yes, book it', detail: 'All jobs can be scheduled.', bookable: true },
  'NEED MORE CALLS': { name: 'Need calls', bg: '#CDEEF5', fg: '#00505F', answer: 'Yes, book it', detail: 'Dispatch has gaps and wants more calls in this timeframe.', bookable: true },
  'LIMITED': { name: 'Limited', bg: '#FFEFC2', fg: '#664600', answer: 'Yes, but no minor jobs', detail: 'Please do not schedule tune ups or programming jobs.', bookable: true },
  'CLOSED': { name: 'Closed', ...RED, answer: 'Emergencies only', detail: 'Closed for regular jobs. Emergencies can be scheduled for an added fee.', emergency: true },
  'END OF DAY': { name: 'End of day', ...RED, answer: 'Emergencies only', detail: 'Some techs have left for the day. Emergencies can be scheduled for an added fee.', emergency: true },
  'OVERBOOKED': { name: 'Overbooked', bg: '#33454C', fg: '#FFFFFF', answer: 'No, offer another day', detail: 'This timeframe is overbooked. Schedule for the next available date.' },
}
const statusOf = (s) => STATUS[s] || { name: s || 'Unknown', bg: '#E6E9EB', fg: '#26343A', answer: 'Check with dispatch', detail: `Dispatch marked this “${s}”, which isn't one of the usual statuses. Check with dispatch before booking.` }
const OUTCOMES = [['booked', 'Booked'], ['not_booked', 'Not booked'], ['transferred', 'Transferred']]
const outcomeName = (o) => (OUTCOMES.find(x => x[0] === o) || [])[1]

const dayDate = (d) => new Date(d + 'T12:00:00')
const dayLabel = (d) => dayDate(d).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' }).replace(',', '')
const etTime = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'
const etToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const ctToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
const addDays = (d, n) => { const x = dayDate(d); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA') }
const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - new Date(t)) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} hr ago` : etTime(t) }
const chip = (on) => ({ minHeight: 44, padding: '0 16px', borderRadius: 10, font: 'inherit', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', background: on ? '#00677D' : 'var(--surface)', color: on ? '#fff' : 'var(--ink)', border: '2px solid ' + (on ? '#00677D' : 'var(--line)') })

function Freshness({ info }) {
  if (!info) return null
  const ok = info.state === 'ok'
  return <div style={{ fontSize: 13.5, fontWeight: 600, padding: '7px 14px', borderRadius: 999, background: ok ? '#D9F2E6' : '#FFD9D2', color: ok ? '#0B5A3C' : '#86200F' }}>
    {info.loaded_at ? `Dispatch rules updated ${ago(info.loaded_at)}` : 'No dispatch rules loaded yet'}
  </div>
}

function OldData({ info }) {
  if (!info || info.state === 'ok') return null
  const hide = info.state !== 'stale'
  return <div role="alert" style={{ background: '#86200F', color: '#fff', borderRadius: 12, padding: '16px 20px' }}>
    <div style={{ fontSize: 17, fontWeight: 700 }}>Check with dispatch before you book</div>
    <div style={{ fontSize: 14, lineHeight: 1.5, marginTop: 4 }}>
      {info.state === 'none' ? "Cedar Park's dispatch rules haven't been loaded yet, so statuses are hidden."
        : hide ? `The rules were last updated ${etTime(info.loaded_at)}, not today, so statuses are hidden.`
        : `The rules were last updated ${etTime(info.loaded_at)}. Dispatch may have changed something since then.`}
      {hide ? ' Territory and trip charge still show.' : ''}
    </div>
  </div>
}

function Lookup({ info, setInfo }) {
  const [zip, setZip] = useState('')
  const [type, setType] = useState('Residential')
  const [from, setFrom] = useState(null)          // first day shown; null = today
  const [res, setRes] = useState(null)
  const [sel, setSel] = useState(null)            // { day, slot }
  const [log, setLog] = useState({})              // { id, outcome, err }
  const [err, setErr] = useState('')
  const req = useRef(0), logReq = useRef(0), missLogged = useRef('')

  const saveLookup = useCallback(async (args) => {
    const n = ++logReq.current
    setLog({})
    const { data, error } = await supabase.rpc('cp_avail_log', args)
    if (n !== logReq.current) return
    setLog(error ? { err: 'This lookup did not save: ' + error.message } : { id: data })
  }, [])

  const load = useCallback(async () => {
    const n = ++req.current
    const full = zip.length === 5
    const { data, error } = await supabase.rpc('cp_avail_lookup', { p_zip: full ? zip : null, p_type: type, p_from: from })
    if (n !== req.current) return
    if (error) { setErr("Couldn't load availability: " + error.message); setRes(null); return }
    setErr(''); setInfo(data); setRes(full ? { ...data, zip } : null)
    if (full && !data.found && missLogged.current !== zip) { missLogged.current = zip; saveLookup({ p_zip: zip }) }
  }, [zip, type, from, saveLookup, setInfo])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 120000)
    return () => clearInterval(t)
  }, [load])

  const clearPick = () => { logReq.current++; setSel(null); setLog({}) }
  const pick = (day, slot) => { setSel({ day, slot }); saveLookup({ p_zip: zip, p_type: type, p_day: day, p_slot: slot }) }
  const setOutcome = async (o) => {
    const id = log.id
    const { error } = await supabase.rpc('cp_avail_outcome', { p_id: id, p_outcome: o })
    setLog(l => l.id !== id ? l : error ? { ...l, err: 'That did not save: ' + error.message } : { id, outcome: o })
  }

  const ready = res && res.zip === zip            // never show one zip's answer under another
  const found = ready && res.found
  const days = found ? res.days : []
  const cell = sel && days.find(d => d.day === sel.day)?.[sel.slot]
  const st = cell && statusOf(cell.status)
  const next = useMemo(() => {
    if (!sel || !st || st.bookable) return null
    const flat = days.flatMap(d => ['AM', 'PM'].map(s => ({ day: d.day, slot: s, ok: statusOf(d[s].status).bookable })))
    const i = flat.findIndex(x => x.day === sel.day && x.slot === sel.slot)
    return flat.slice(i + 1).find(x => x.ok) || null
  }, [sel, st, days])

  const missing = ready && !res.found
  const tone = st || (missing ? { bg: '#33454C', fg: '#fff' } : { bg: 'var(--canvas)', fg: 'var(--ink)' })
  const title = err ? 'Check with dispatch' : st ? st.answer : missing ? 'Transfer the call' : zip.length < 5 ? 'Enter a zip code' : !ready ? 'Checking…' : days.length ? 'Pick a day and time' : 'Check with dispatch'

  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
    <section style={{ ...box, flex: '5 1 480px', minWidth: 0, display: 'grid', gap: 22 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 26 }}>
        <div style={{ display: 'grid', gap: 7 }}>
          <label htmlFor="cpz" style={{ fontSize: 14.5, fontWeight: 600 }}>1. Service zip code</label>
          <input id="cpz" inputMode="numeric" autoComplete="off" value={zip} autoFocus
            onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 5); setZip(v); setFrom(null); missLogged.current = ''; clearPick() }}
            style={{ ...inp, width: 150, height: 50, fontSize: 23, fontWeight: 600, border: '2px solid #0089A6' }} />
          <div style={{ ...muted, minHeight: 18 }}>{found ? 'Territory: ' + (res.territory === 'MARBLE FALLS' ? 'Marble Falls' : 'Main') : missing ? 'Zip not found' : zip.length < 5 ? 'Enter 5 digits' : ''}</div>
        </div>
        <div style={{ display: 'grid', gap: 7, alignContent: 'start' }}>
          <div style={{ fontSize: 14.5, fontWeight: 600 }}>2. Type of job</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {['Residential', 'Commercial'].map(t => <button key={t} type="button" aria-pressed={type === t} style={chip(type === t)} onClick={() => { if (t !== type) { setType(t); clearPick() } }}>{t}</button>)}
          </div>
        </div>
      </div>
      {days.length > 0 && <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ fontSize: 14.5, fontWeight: 600 }}>3. Day and time the caller wants</div>
          <label style={{ ...muted, display: 'flex', alignItems: 'center', gap: 8 }}>Starting
            <input type="date" value={from || res.from} min={res.today} onChange={e => { setFrom(e.target.value || null); clearPick() }} style={{ ...inp, height: 36, fontSize: 13 }} />
          </label>
        </div>
        <div style={{ overflowX: 'auto', padding: 3 }}>
          <div style={{ minWidth: 540, display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}>
            {days.map(d => <div key={d.day} style={{ display: 'grid', gap: 8 }}>
              <div style={{ textAlign: 'center', fontSize: 13.5, fontWeight: 600 }}>{dayLabel(d.day)}</div>
              {['AM', 'PM'].map(s => {
                const c = statusOf(d[s].status), on = sel?.day === d.day && sel.slot === s
                return <button key={s} type="button" aria-pressed={on} aria-label={`${dayLabel(d.day)} ${s}, ${c.name}`} onClick={() => pick(d.day, s)}
                  style={{ font: 'inherit', cursor: 'pointer', minHeight: 64, padding: '6px 2px', borderRadius: 10, background: c.bg, color: c.fg, border: '3px solid ' + (on ? '#0089A6' : 'transparent'), boxShadow: on ? '0 0 0 2px #fff inset' : 'none' }}>
                  <span style={{ display: 'block', fontSize: 12.5 }}>{s}</span><span style={{ display: 'block', fontSize: 11.5, fontWeight: 700 }}>{c.name}</span>
                </button>
              })}
            </div>)}
          </div>
        </div>
      </div>}
    </section>

    <section aria-live="polite" style={{ ...box, padding: 0, overflow: 'hidden', flex: '2 1 300px', minWidth: 0 }}>
      <div style={{ background: tone.bg, color: tone.fg, padding: '20px 22px' }}>
        {(st || missing) && <div style={{ fontSize: 13.5, fontWeight: 600 }}>{st ? `${dayLabel(sel.day)}, ${sel.slot} ${type.toLowerCase()}, ${zip}` : `Zip ${zip}`}</div>}
        <div style={{ fontSize: 25, fontWeight: 700, lineHeight: 1.2, marginTop: 3 }}>{title}</div>
      </div>
      <div style={{ padding: '18px 22px 22px', display: 'grid', gap: 16, fontSize: 14.5, lineHeight: 1.5 }}>
        {err && <div role="alert" style={{ color: 'var(--failed)' }}>{err}</div>}
        {st && <div>{st.detail}</div>}
        {missing && <div>This zip is not on the Cedar Park list and may be out of area. Transfer to the rep on site.</div>}
        {!st && !missing && !err && <div style={muted}>{found && !days.length ? 'Statuses are hidden because the dispatch rules are not current.' : 'The answer shows here.'}</div>}
        {st?.emergency && <div><b>What counts as an emergency</b><ul style={{ margin: '5px 0 0', paddingLeft: 20 }}>{EMERGENCY.map(e => <li key={e}>{e}</li>)}</ul></div>}
        {found && <div style={{ background: 'var(--canvas)', borderRadius: 10, padding: '12px 15px', display: 'grid', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span>Trip charge ({res.trip_zone})</span><b>${res.trip_charge}</b></div>
          {st?.emergency && <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span>Emergency fee, added</span><b>$75</b></div>}
        </div>}
        {cell?.note && <div><b>Dispatch note:</b> {cell.note}</div>}
        {next && <button type="button" className="btn btn-primary" style={{ minHeight: 46, textAlign: 'left' }} onClick={() => pick(next.day, next.slot)}>Next opening: {dayLabel(next.day)}, {next.slot}</button>}
        {st && !st.bookable && !next && <div style={muted}>No openings in the days shown. Pick a later starting date.</div>}
        {(st || missing) && <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14, display: 'grid', gap: 9 }}>
          <b>How did the call end?</b>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{OUTCOMES.map(([k, l]) => <button key={k} type="button" disabled={!log.id} aria-pressed={log.outcome === k} style={{ ...chip(log.outcome === k), opacity: log.id ? 1 : .55 }} onClick={() => setOutcome(k)}>{l}</button>)}</div>
          <div style={{ ...muted, color: log.err ? 'var(--failed)' : muted.color }}>{log.err || (log.outcome ? `Saved under your name: ${outcomeName(log.outcome).toLowerCase()}.` : log.id ? 'Lookup saved under your name. This part is optional.' : 'Saving…')}</div>
        </div>}
      </div>
    </section>
  </div>
}

function Tile({ label, tip, value, bad }) {
  const [show, setShow] = useState(false)
  return <div style={{ ...box, padding: '15px 18px' }}>
    <div style={{ position: 'relative', fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>{label}
      <button type="button" aria-label={`${label}: ${tip}`} onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)} onFocus={() => setShow(true)} onBlur={() => setShow(false)}
        style={{ all: 'unset', cursor: 'help', color: 'var(--accent)', padding: '0 4px' }}>ⓘ</button>
      {show && <div role="tooltip" style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 5, zIndex: 20, background: '#021116', color: '#fff', borderRadius: 8, padding: '9px 11px', fontSize: 12.5, fontWeight: 400, lineHeight: 1.45 }}>{tip}</div>}
    </div>
    <div style={{ fontSize: 28, fontWeight: 700, color: bad && value ? 'var(--failed)' : 'var(--ink)' }}>{value}</div>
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
        <Tile label="Lookups" value={d.lookups} tip="Times someone picked a day and time for a Cedar Park zip, or entered a zip that isn't on the list." />
        <Tile label="People using it" value={d.people} tip="Different people with at least one lookup in these dates." />
        <Tile label="Marked booked" value={d.booked} tip="Lookups marked Booked. This is the person's own entry, not checked against Cedar Park's system." />
        <Tile label="Needs a look" value={d.flagged} bad tip="Marked Booked for a time that showed Overbooked." />
      </div>
      <div style={{ ...box, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
          <thead><tr>{['Time', 'Person', 'Zip', 'Caller wanted', 'Status shown', 'How it ended'].map(h => <th key={h} scope="col" style={th}>{h}</th>)}</tr></thead>
          <tbody>{d.rows.map(r => {
            const flag = r.outcome === 'booked' && r.status === 'OVERBOOKED'
            return <tr key={r.id}><td style={td}>{etTime(r.at)}</td><td style={{ ...td, fontWeight: 600 }}>{r.name}</td><td style={td}>{r.zip}</td>
              <td style={td}>{r.day ? `${dayLabel(r.day)}, ${r.slot} ${r.job_type.toLowerCase()}` : 'Not picked'}</td>
              <td style={td}>{r.status === 'ZIP NOT FOUND' ? 'Zip not found' : statusOf(r.status).name}</td>
              <td style={{ ...td, color: flag ? 'var(--failed)' : r.outcome ? 'var(--ink)' : 'var(--ink-soft)', fontWeight: flag ? 700 : 400 }}>{r.outcome ? outcomeName(r.outcome) + (flag ? ', needs a look' : '') : 'Not entered'}</td></tr>
          })}</tbody>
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
    if (![date, tf, scope, terr, zip, status].some(x => String(x || '').trim())) return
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
    setInfo(i => ({ ...i, ...data })); setText(''); setMsg({ text: `Updated. ${data.rules} rule${data.rules === 1 ? '' : 's'} now in use.` })
  }
  return <div style={{ ...box, display: 'grid', gap: 14, maxWidth: 860 }}>
    <h2 style={{ margin: 0, fontSize: 17 }}>Update the dispatch rules</h2>
    <div style={{ fontSize: 14, lineHeight: 1.55 }}>This is the manual way until the automatic update from Macy's sheet is connected.
      <ol style={{ margin: '6px 0 0', paddingLeft: 22 }}>
        <li>Open Macy's Availability Calendar and go to the <b>Dispatch -- ZIP Control</b> tab.</li>
        <li>Select columns <b>A through G</b> (Date to Dispatch Notes) for every row from today on, and copy.</li>
        <li>Paste below, check the counts, then press Update.</li>
      </ol></div>
    <div style={muted}>Paste all of the rows each time. An update replaces every rule from the last one, and any time without a rule shows as Open.</div>
    <textarea aria-label="Rows from the ZIP Control tab" value={text} onChange={e => { setText(e.target.value); setMsg(null) }} rows={9} spellCheck={false} placeholder={'12/22/2026\tAM Residential\tZIP\tMAIN\t78735\tCLOSED'}
      style={{ ...inp, height: 'auto', padding: 12, fontFamily: 'ui-monospace, monospace', fontSize: 12.5, whiteSpace: 'pre', resize: 'vertical', width: '100%', boxSizing: 'border-box' }} />
    {p && <div style={{ display: 'grid', gap: 7, fontSize: 14 }}>
      <div><b>{p.rows.length}</b> rule{p.rows.length === 1 ? '' : 's'} from today on{p.past ? ` (${p.past} from past days left out)` : ''}</div>
      {byDay.length > 0 && <div style={muted}>{byDay.map(([d, n]) => `${dayLabel(d)}: ${n}`).join(' · ')}</div>}
      {p.other.length > 0 && <div style={{ color: '#92400E' }}>Rules for {p.other.join(' and ')} won't change any lookup. The zip list only uses Main and Marble Falls.</div>}
      {p.odd.length > 0 && <div style={{ color: '#92400E' }}>Unfamiliar status: {p.odd.join(', ')}. Those times will say “Check with dispatch”.</div>}
      {p.bad.length > 0 && <div role="alert" style={{ color: 'var(--failed)' }}><b>{p.bad.length} row{p.bad.length === 1 ? '' : 's'} can't be read.</b> Fix {p.bad.length === 1 ? 'it' : 'them'} above before updating, because a missing rule would show as Open.
        <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>{p.bad.slice(0, 5).map((b, i) => <li key={i}>Row {b.line}: {b.why}</li>)}</ul></div>}
    </div>}
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <button className="btn btn-primary" disabled={busy || !p || !p.rows.length || p.bad.length > 0} onClick={save}>{busy ? 'Updating…' : 'Update rules'}</button>
      {msg && <span role="status" style={{ fontSize: 14, color: msg.err ? 'var(--failed)' : 'var(--passed)' }}>{msg.text}</span>}
    </div>
    {info?.loaded_at && <div style={muted}>Last update: {etTime(info.loaded_at)}{info.by ? ` by ${info.by}` : ''}, {info.rules} rule{info.rules === 1 ? '' : 's'}.</div>}
  </div>
}

export default function CedarParkAvailability() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const [tab, setTab] = useState('lookup')
  const [info, setInfo] = useState(null)
  const tabs = [['lookup', 'Lookup'], can('cpavail.setup_activity') && ['activity', 'Activity'], can('cpavail.setup_load') && ['rules', 'Update rules']].filter(Boolean)
  return <div style={{ display: 'grid', gap: 16 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
      <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Cedar Park availability</h1></div>
      <Freshness info={info} />
    </div>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{tabs.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} style={{ ...chip(tab === k), minHeight: 38, fontSize: 13.5 }} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'lookup' && <><OldData info={info} /><Lookup info={info} setInfo={setInfo} /></>}
    {tab === 'activity' && <Activity />}
    {tab === 'rules' && <UpdateRules info={info} setInfo={setInfo} />}
  </div>
}
