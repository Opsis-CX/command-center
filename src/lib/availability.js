// Availability helpers (12/7). A person's usual weekly hours: { mon: [{from:'09:00', to:'17:00'}], ... } in their time zone.
export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
export const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
const SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export const viewerTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York' } catch { return 'America/New_York' } }

// wall-clock parts of an instant in a time zone
function partsIn(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' })
    .formatToParts(date).map(x => [x.type, x.value]))
  return { y: +p.year, m: +p.month, d: +p.day, hh: p.hour === '24' ? 0 : +p.hour, mm: +p.minute, dow: SHORT.indexOf(String(p.weekday).slice(0, 3).toLowerCase()) }
}
// the instant when it is y-m-d hh:mm in tz
function instant(y, m, d, hhmm, tz) {
  const [hh, mm] = hhmm.split(':').map(Number)
  let t = Date.UTC(y, m - 1, d, hh, mm)
  for (let i = 0; i < 2; i++) { const p = partsIn(new Date(t), tz); t += Date.UTC(y, m - 1, d, hh, mm) - Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm) }
  return new Date(t)
}
export const fmtTime = (date, tz) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })
export function fmtHHMM(hhmm) { const [h, m] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) }

// { now: bool, label: 'Available now · until 5:00 PM', short: 'Available now' } — times shown in the viewer's time zone
export function availabilityStatus(days, tz, now = new Date()) {
  if (!days || !Object.keys(days).length) return null
  const vt = viewerTz()
  const t = partsIn(now, tz)
  const cur = `${String(t.hh).padStart(2, '0')}:${String(t.mm).padStart(2, '0')}`
  for (let add = 0; add < 8; add++) {
    const base = new Date(Date.UTC(t.y, t.m - 1, t.d + add, 12))
    const key = SHORT[(t.dow + add) % 7]
    const blocks = (days[key] || []).slice().sort((a, b) => a.from.localeCompare(b.from))
    for (const b of blocks) {
      if (add === 0 && cur >= b.from && cur < b.to) {
        const end = instant(t.y, t.m, t.d, b.to, tz)
        return { now: true, short: 'Available now', label: `Available now · until ${fmtTime(end, vt)}` }
      }
      if (add > 0 || b.from > cur) {
        const start = instant(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), b.from, tz)
        const when = add === 0 ? `at ${fmtTime(start, vt)}` : add === 1 ? `tomorrow ${fmtTime(start, vt)}` : `${start.toLocaleDateString('en-US', { weekday: 'long', timeZone: vt })} ${fmtTime(start, vt)}`
        return { now: false, short: add === 0 ? `Back ${when}` : add === 1 ? 'Back tomorrow' : `Back ${start.toLocaleDateString('en-US', { weekday: 'short', timeZone: vt })}`, label: `Back ${when}` }
      }
    }
  }
  return null
}
