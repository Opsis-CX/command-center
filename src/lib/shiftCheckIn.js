import { supabase } from './supabase'
import { companyTimeToInstant } from './tz'

// ONE INTERVAL AT A TIME (Corinne's request, 2026-12-02)
// Nobody can be checked in to two intervals at once. Before checking in to a new interval we look for an
// interval the person is still checked in to (and never checked out of). If there is one, we tell them which
// one and ask them to check out of it first — one click does both, so they are never in two at the same time.

const GRACE_MIN = 15
const fmt = (t) => {
  if (!t) return ''
  const [h, m] = String(t).split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}
const niceDate = (d) => { try { return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) } catch { return d } }

// Resolves { ok: true } when it is fine to check in (nothing open, or they agreed and we checked them out),
// { ok: false } when they said no / we could not check them out. prevId + checkedOutAt are returned when we
// closed an earlier interval so the caller can update its screen at once.
export async function checkOutOfPreviousFirst(profileId, exceptClaimId) {
  if (!profileId) return { ok: true }
  const { data: open, error } = await supabase.from('shift_claims')
    .select('id, status, shift_block_id')
    .eq('profile_id', profileId).not('checked_in_at', 'is', null).is('checked_out_at', null).neq('status', 'no_show').neq('id', exceptClaimId)
  if (error || !open?.length) return { ok: true }   // a failed read must never lock someone out of checking in
  const { data: blks } = await supabase.from('shift_blocks').select('id, block_date, start_time, end_time').in('id', open.map(c => c.shift_block_id))
  const rows = open.map(c => ({ c, b: (blks || []).find(b => b.id === c.shift_block_id) })).filter(x => x.b)
    .sort((x, y) => (y.b.block_date + y.b.start_time).localeCompare(x.b.block_date + x.b.start_time))
  const prev = rows[0]
  if (!prev) return { ok: true }
  const { c, b } = prev
  const label = `${fmt(b.start_time)}–${fmt(b.end_time)}`, day = niceDate(b.block_date)
  const go = window.confirm(`You're still checked in to your ${label} interval (${day}).\n\nYou can only be checked in to one interval at a time. Check out of that one now and check in to this one?`)
  if (!go) return { ok: false }
  const end = companyTimeToInstant(b.block_date, String(b.end_time).slice(0, 5))
  const out = Math.abs((new Date() - end) / 60000) > GRACE_MIN
  let note = ''
  if (out) { note = window.prompt(`You're outside the scheduled time for the ${label} interval (${day}). Add a note for checking out of it (required):`) || ''; if (!note.trim()) return { ok: false } }
  const at = new Date().toISOString()
  const payload = { checked_out_at: at, status: out ? 'pending_review' : 'completed' }
  if (note.trim()) payload.checkout_note = note.trim()
  const { error: upErr } = await supabase.from('shift_claims').update(payload).eq('id', c.id)
  if (upErr) { window.alert('Could not check you out of the earlier interval: ' + upErr.message); return { ok: false } }
  await supabase.from('shift_breaks').update({ ended_at: at }).eq('claim_id', c.id).is('ended_at', null)
  return { ok: true, prevId: c.id, checkedOutAt: at }
}
