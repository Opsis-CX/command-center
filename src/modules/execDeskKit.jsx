// Executive Desk shared helpers (Becky 12/10)
import { createContext, useContext, useState } from 'react'
import { supabase } from '../lib/supabase'

export const DAY = 864e5
export const money = n => n == null ? '—' : '$' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
export const num = n => n == null ? '—' : Number(n).toLocaleString()
export const ago = iso => { const m = (Date.now() - new Date(iso)) / 60000; return m < 60 ? Math.max(1, Math.round(m)) + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago' }
export const fmt = (iso, tz, o) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: tz, ...o }) : ''
export const dkey = (d, tz) => new Date(d).toLocaleDateString('en-CA', { timeZone: tz })   // YYYY-MM-DD in the desk's time zone
export const TRIAGE = {
  urgent: { label: 'Urgent', color: '#ef4444', info: 'Needs the executive today — deadlines, VIPs, anything matching the urgent words in Settings.' },
  decision: { label: 'Decision needed', color: '#8b5cf6', info: 'Waiting on the executive\'s yes or no. These also appear under Decisions waiting on Today.' },
  needs_action: { label: 'Needs action', color: '#f59e0b', info: 'Something the assistant should do: book, reply, schedule, file.' },
  fyi: { label: 'FYI', color: '#0ea5e9', info: 'Worth reading, nothing to do — confirmations, updates.' },
  low: { label: 'Low', color: '#94a3b8', info: 'Newsletters, promotions and receipts. Receipts are also copied to the Receipts tab.' },
}
export const TRIP_ICON = { flight: '✈️', hotel: '🏨', car: '🚗', ride: '🚕', other: '📌' }

// ⓘ definition — opens BELOW the label so it never covers it.
export function Info({ text }) {
  const [on, setOn] = useState(false)
  return (
    <span style={{ position: 'relative', display: 'inline-block', marginLeft: 5 }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)} onClick={e => { e.stopPropagation(); setOn(v => !v) }}>
      <span style={{ cursor: 'help', fontSize: 11, color: 'var(--ink-faint)', fontWeight: 600 }}>ⓘ</span>
      {on && <span style={{ position: 'absolute', top: 'calc(100% + 6px)', left: -8, zIndex: 60, width: 250, padding: '8px 10px', borderRadius: 8, background: 'var(--ink)', color: 'var(--surface, #fff)', fontSize: 12, fontWeight: 400, lineHeight: 1.4, textTransform: 'none', letterSpacing: 0, boxShadow: '0 6px 20px rgba(0,0,0,.18)' }}>{text}</span>}
    </span>
  )
}
// true while the executive (or the Preview of his view) is looking — setup notes never show to him (Chelsea 12/16)
export const ExecViewCtx = createContext(false)
export const useExecView = () => useContext(ExecViewCtx)
export const Awaiting = ({ children }) => useContext(ExecViewCtx) ? null : <div style={{ color: 'var(--danger, #dc2626)', fontWeight: 800, fontSize: 12.5, marginTop: 6 }}>Awaiting {children} to complete</div>
// wraps team-only setup cards ("Connect X in Settings…") so they disappear in his view
export const SetupOnly = ({ children }) => useContext(ExecViewCtx) ? null : children
export const H = ({ children, info, right }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
    <div style={{ fontWeight: 700, fontSize: 14.5 }}>{children}{info && <Info text={info} />}</div>{right}
  </div>
)
export function Tile({ label, value, info, color, onClick, sub }) {
  return (
    <button type="button" onClick={onClick} className="card" style={{ textAlign: 'left', cursor: onClick ? 'pointer' : 'default', padding: '14px 16px', borderTop: `3px solid ${color || 'var(--accent)'}` }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)' }}>{label}{info && <Info text={info} />}</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4, color: 'var(--ink)' }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>{sub}</div>}
    </button>
  )
}
export const Empty = ({ children }) => <div style={{ color: 'var(--ink-soft)', fontSize: 13, padding: '8px 0' }}>{children}</div>
export const Tag = ({ color, children }) => <span className="badge" style={{ background: color + '22', color, fontWeight: 700 }}>{children}</span>
export const Row = ({ children, onClick, style }) => <div onClick={onClick} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--line-soft, var(--line))', cursor: onClick ? 'pointer' : 'default', ...style }}>{children}</div>

export async function fn(body) {
  const { data, error } = await supabase.functions.invoke('exec-desk', { body })
  if (error) {
    let msg = error.message
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error } catch { /* keep */ }
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}


export const shortDate = (k) => k ? new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''
export const tripRange = t => t.start_date ? `${shortDate(t.start_date)}${t.end_date && t.end_date !== t.start_date ? ' – ' + shortDate(t.end_date) : ''}` : 'Dates TBD'
export const inTripOn = (trips, day) => trips.find(t => t.start_date && t.end_date && day >= t.start_date && day <= t.end_date)
export const dayNameOf = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
export const addDays = (k, n) => new Date(new Date(k + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10)
export const mondayOf = k => { const t = new Date(k + 'T12:00:00Z'); return addDays(k, -((t.getUTCDay() + 6) % 7)) }
// minutes after midnight in the desk's time zone
export const minsOf = (iso, tz) => { const [h, m] = new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number); return (h % 24) * 60 + m }
export const timeOf = (iso, tz) => fmt(iso, tz, { hour: 'numeric', minute: '2-digit' }).replace(':00', '')

// ---- email helpers (Chelsea 12/10: read / answered / archived / past items never show as needing him) ----
export const inboxRole = (d, e) => d.conns.find(c => c.id === e.connection_id)?.config?.inbox_role || 'exec'
export const isLive = e => e.status === 'open' && !(e.expires_at && new Date(e.expires_at) < new Date())
// needs attention = open, not expired, not already answered, sorted urgent / needs action
export const needsAttention = (d, e) => isLive(e) && !e.answered && ['urgent', 'needs_action', 'decision'].includes(e.triage)
// urgent for HIM = his own inbox, unread, not answered, last 2 days
export const isUrgentForHim = (d, e) => isLive(e) && e.triage === 'urgent' && !e.answered && !e.is_read && inboxRole(d, e) === 'exec' && Date.now() - new Date(e.received_at) < 2 * DAY

// Gmail sends snippets HTML-escaped ("Don&#39;t") — show real characters everywhere (Becky 12/10)
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' }
export const unescapeHtml = v => typeof v !== 'string' || !v.includes('&') ? v
  : v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, c) => c[0] === '#' ? String.fromCodePoint(c[1].toLowerCase() === 'x' ? parseInt(c.slice(2), 16) : Number(c.slice(1))) : (ENT[c.toLowerCase()] ?? m))
export const cleanRows = (rows, keys) => (rows || []).map(r => { const o = { ...r }; for (const k of keys) o[k] = unescapeHtml(o[k]); return o })

// ---- time zones (Chelsea 12/16: travel times like 8:00 PM BRT / 6:00 PM ET) ----
export const TZS = [
  ['America/New_York', 'Eastern (ET)'], ['America/Chicago', 'Central (CT)'], ['America/Denver', 'Mountain (MT)'], ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'Pacific (PT)'], ['Pacific/Honolulu', 'Hawaii'], ['America/Sao_Paulo', 'Brazil (BRT)'], ['America/Mexico_City', 'Mexico City'],
  ['America/Bogota', 'Colombia'], ['America/Costa_Rica', 'Costa Rica'], ['America/Puerto_Rico', 'Puerto Rico'], ['Europe/London', 'London'],
  ['Europe/Paris', 'Central Europe'], ['Africa/Lagos', 'West Africa'], ['Africa/Nairobi', 'East Africa'], ['Asia/Jerusalem', 'Israel'],
  ['Asia/Manila', 'Philippines'], ['Asia/Seoul', 'Korea'], ['Australia/Sydney', 'Sydney'],
]
const TZ_ABBR = { 'America/Sao_Paulo': 'BRT', 'America/Bogota': 'COT', 'America/Costa_Rica': 'CST', 'Africa/Lagos': 'WAT', 'Africa/Nairobi': 'EAT', 'Asia/Manila': 'PHT', 'Asia/Seoul': 'KST' }
export const tzAbbr = (iso, tz) => {
  if (TZ_ABBR[tz]) return TZ_ABBR[tz]
  try { const v = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(iso)).find(x => x.type === 'timeZoneName')?.value || ''; return v.replace(/^E[SD]T$/, 'ET').replace(/^C[SD]T$/, 'CT').replace(/^M[SD]T$/, 'MT').replace(/^P[SD]T$/, 'PT') } catch { return '' }
}
// "8:00 PM BRT · 6:00 PM ET" when the item's zone isn't the desk's
export const timeWithZone = (iso, itemTz, deskTz) => {
  if (!iso) return ''
  const t = fmt(iso, itemTz || deskTz, { hour: 'numeric', minute: '2-digit' })
  if (!itemTz || itemTz === deskTz || tzAbbr(iso, itemTz) === tzAbbr(iso, deskTz)) return t
  return `${t} ${tzAbbr(iso, itemTz)} · ${fmt(iso, deskTz, { hour: 'numeric', minute: '2-digit' })} ${tzAbbr(iso, deskTz)}`
}
// a wall-clock date + time in a zone → ISO (no browser time zone involved)
export function zoned(dateK, time, tz) {
  const [y, m, dd] = dateK.split('-').map(Number); const [hh, mm] = (time || '00:00').split(':').map(Number)
  let t = Date.UTC(y, m - 1, dd, hh, mm)
  for (let i = 0; i < 3; i++) {
    const loc = new Date(new Date(t).toLocaleString('en-US', { timeZone: tz })); const utc = new Date(new Date(t).toLocaleString('en-US', { timeZone: 'UTC' }))
    t = Date.UTC(y, m - 1, dd, hh, mm) - (loc - utc)
  }
  return new Date(t).toISOString()
}
// ISO → wall-clock {date, time} in a zone, for edit forms
export const wallOf = (iso, tz) => iso ? { date: dkey(iso, tz), time: new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).replace(/^24/, '00') } : { date: '', time: '' }
export const mapsUrl = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q)

// ---- flights already on his calendars (Flighty / TripIt: "✈ MIA→GRU • AA 929") become trip bookings (Chelsea 12/16) ----
const FLIGHT_RE = /^\s*✈️?\s*([A-Z]{3})\s*(?:→|->|–|-|to)\s*([A-Z]{3})(?:\s*[•·|–-]\s*(.+))?/
// TripIt names flights "AA929 MIA to GRU"
const TRIPIT_FLIGHT_RE = /^\s*([A-Z0-9]{2})\s?(\d{1,4})\s+([A-Z]{3})\s+to\s+([A-Z]{3})\b/
export const flightOf = title => {
  const t = (title || '').replace(/[​‌‍]/g, '')
  const m = t.match(FLIGHT_RE); if (m) return { from: m[1], to: m[2], flight: (m[3] || '').trim() || null }
  const x = t.match(TRIPIT_FLIGHT_RE); return x ? { from: x[3], to: x[4], flight: `${x[1]} ${x[2]}` } : null
}
export function calFlights(cal) {
  const seen = new Set(); const out = []
  for (const e of cal || []) {
    const f = flightOf(e.title); if (!f) continue
    const k = f.from + f.to + new Date(e.start_at).getTime(); if (seen.has(k)) continue; seen.add(k)
    const n = e.notes || ''
    const airline = n.match(/^\s*([A-Za-z][A-Za-z .'-]+?)\s+\d{1,4}\s*$/m)?.[1] || (f.flight || '').split(' ')[0] || 'Flight'
    out.push({ id: 'calflight:' + e.id, kind: 'flight', vendor: airline, confirmation: n.match(/(?:Booking Code|Confirmation)[:#\s]+([A-Z0-9]{5,8})/i)?.[1] || null,
      start_at: e.start_at, end_at: e.end_at, details: { flight: f.flight, from: f.from, to: f.to, seat: n.match(/Seat:\s*([0-9]{1,2}\s?[A-Z])/i)?.[1] || null, place: e.location || null }, fromCalendar: true })
  }
  return out
}
// every booking for a trip: filed items + flights on his calendars inside the trip's dates (not already filed)
export function tripBookings(d, t, tz) {
  const filed = (d.items || []).filter(i => i.trip_id === t.id)
  const z = tz || d.desk?.timezone || 'America/New_York'
  const cal = !t.start_date ? [] : (d.calFlights || []).filter(f => { const k = dkey(f.start_at, z); return k >= t.start_date && k <= (t.end_date || t.start_date) })
    .filter(f => !filed.some(i => i.kind === 'flight' && i.start_at && Math.abs(new Date(i.start_at) - new Date(f.start_at)) < 3 * 36e5 && (!i.details?.from || i.details.from === f.details.from)))
  return [...filed, ...cal].sort((a, b) => new Date(a.start_at || 0) - new Date(b.start_at || 0))
}
// an all-day calendar block that is the same trip as one on the desk (TripIt "Brazil" + the desk's Brazil trip) shows once
const STOP = new Set(['trip', 'trips', 'night', 'nights', 'days', 'the', 'and', 'with', 'travel', 'mission', 'from'])
const words = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !STOP.has(w))
export function isTripDuplicate(e, trips) {
  if (!e.all_day) return false
  const s = (e.start_at || '').slice(0, 10), en = (e.end_at || e.start_at || '').slice(0, 10)
  const ew = words(e.title + ' ' + (e.location || ''))
  return trips.some(t => t.start_date && s <= (t.end_date || t.start_date) && en > t.start_date && words(t.title + ' ' + (t.destination || '')).some(w => ew.includes(w)))
}
