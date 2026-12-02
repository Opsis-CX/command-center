// Configurable scorecards (Brittney 12/2, STAGING) — shared bits for My scorecard, Agents and Scorecard setup.
import { useWorkspace, OPSIS_CX } from './workspace'

// Which workspace's scorecards: the client picked in Workspace, else Opsis CX's own.
export function useScorecardWorkspace() {
  const { id, name } = useWorkspace()
  return { ws: id || OPSIS_CX, wsName: id ? name : 'Opsis CX', isOpsis: !id || id === OPSIS_CX }
}

// A number as this scorecard uses it: its own "which way is better" and "show as a percent or a count" (12/2).
//   m = the scorecard's entry {key, weight, goal, dir?, show?}; c = the catalog entry (label, unit, higher_better…)
export function metaOf(c, m) {
  if (!c) return null
  const count = m?.show === 'count' && c.countable
  const higher = m?.dir === 'lower' ? false : m?.dir === 'higher' ? true : c.higher_better !== false
  return { ...c, unit: count ? 'calls' : c.unit, higher_better: higher, countWord: count ? (c.count_label || 'calls') : null }
}
// Where the value lives in a person's numbers: "booking_rate" or, shown as a count, "booking_rate_n".
export const valKey = (m) => (m?.show === 'count' ? m.key + '_n' : m.key)

// "86.1%", "4.2 of 5", "57", "45 sec", "4.3 min", "1.2 per call"
export function fmtMetric(c, v) {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (!c || c.unit === '%') return (Math.round(n * 10) / 10) + '%'
  if (c.unit === 'of 5') return n.toFixed(1) + ' of 5'
  if (c.unit === 'calls') return String(Math.round(n)) + (c.countWord ? ' ' + c.countWord : '')
  if (c.unit === 'sec') return n >= 90 ? `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, '0')} min` : Math.round(n) + ' sec'
  if (c.unit === 'min') return (Math.round(n * 10) / 10) + ' min'
  if (c.unit === 'per call') return (Math.round(n * 10) / 10) + ' per call'
  return String(n)
}
export function fmtGoal(c, g) {
  if (g == null || g === '') return 'No goal'
  return (c?.higher_better === false ? 'at most ' : 'at least ') + fmtMetric(c, g)
}
// Did they hit the goal?
export function metGoal(c, v, g) {
  if (v == null || g == null || g === '') return null
  return c?.higher_better === false ? Number(v) <= Number(g) : Number(v) >= Number(g)
}
// The unit word next to a goal box.
export function unitWord(c) {
  if (!c) return ''
  if (c.unit === '%') return '%'
  if (c.unit === 'calls') return c.countWord || 'calls'
  if (c.unit === 'sec') return 'seconds'
  if (c.unit === 'min') return 'minutes'
  return c.unit
}

// Rating colors by position in the list of levels (best first).
const RATING_TONES = [['#E3F6EC', '#14623F'], ['#E1F3FA', '#0A5F70'], ['#FFF4E0', '#7A4B00'], ['#FDE8E4', '#8A2A1B'], ['#EEF0F2', '#3A4F56']]
export function ratingTone(cfg, label) {
  const bands = [...(cfg?.ratings?.bands || [])].sort((a, b) => Number(b.min) - Number(a.min))
  const i = Math.max(0, bands.findIndex(b => b.label === label))
  return RATING_TONES[Math.min(i, RATING_TONES.length - 1)]
}
export function RatingChip({ cfg, label }) {
  if (!label) return null
  const [bg, ink] = ratingTone(cfg, label)
  return <span style={{ background: bg, color: ink, fontWeight: 800, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, whiteSpace: 'nowrap' }}>{label}</span>
}
