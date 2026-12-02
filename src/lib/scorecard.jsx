// Configurable scorecards (Brittney 12/2, STAGING) — shared bits for My scorecard, Agents and Scorecard setup.
import { useWorkspace, OPSIS_CX } from './workspace'

// Which workspace's scorecards: the client picked in Workspace, else Opsis CX's own.
export function useScorecardWorkspace() {
  const { id, name } = useWorkspace()
  return { ws: id || OPSIS_CX, wsName: id ? name : 'Opsis CX', isOpsis: !id || id === OPSIS_CX }
}

// "86.1%", "4.2 of 5", "57 calls"
export function fmtMetric(m, v) {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (!m || m.unit === '%') return (Math.round(n * 10) / 10) + '%'
  if (m.unit === 'of 5') return n.toFixed(1) + ' of 5'
  if (m.unit === 'calls') return String(Math.round(n))
  return String(n)
}
export function fmtGoal(m, g) {
  if (g == null || g === '') return 'No goal'
  return (m?.higher_better === false ? 'at most ' : 'at least ') + fmtMetric(m, g)
}
// Did they hit the goal?
export function metGoal(m, v, g) {
  if (v == null || g == null || g === '') return null
  return m?.higher_better === false ? Number(v) <= Number(g) : Number(v) >= Number(g)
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
