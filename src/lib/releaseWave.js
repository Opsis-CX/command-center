// Release waves (2026-12-01): each interval opens at its release_at for New agents,
// then +30 min Top, +45 High, +60 Developing, +90 everyone else. The database
// (enforce_claim_rules → release_wave) is the real guard; this keeps the UI in step
// so agents don't see — or click — intervals that aren't open for them yet.
import { supabase } from './supabase'

let offsetMin = 0
let waveLabel = ''

export async function loadMyWave() {
  try {
    const { data, error } = await supabase.rpc('my_release_wave')
    if (error) return
    const row = Array.isArray(data) ? data[0] : data
    offsetMin = Number(row?.offset_min) || 0
    waveLabel = row?.wave_name || ''
  } catch { /* keep last known */ }
}

export function myWaveName() { return waveLabel }

// When this interval opens for the signed-in agent (ms), or 0 if no release time.
export function opensForMeAt(block) {
  if (!block?.release_at) return 0
  return new Date(block.release_at).getTime() + offsetMin * 60000
}

export function isReleasedForMe(block) {
  const t = opensForMeAt(block)
  return !t || t <= Date.now()
}

// Date (YYYY-MM-DD, Eastern) N days ago — the start of the "live" window that
// background reloads fetch. Older rows don't change, so they're kept from the
// first full load instead of being re-downloaded on every claim.
export function etDateDaysAgo(n) {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Claims for intervals on/after `fromDate`, without the joined block column.
export function claimsFromQuery(fromDate) {
  return supabase.from('shift_claims').select('*, shift_blocks!inner(block_date)').gte('shift_blocks.block_date', fromDate).order('id')
}
export function stripJoin(rows) {
  return (rows || []).map(({ shift_blocks, ...c }) => c)
}
