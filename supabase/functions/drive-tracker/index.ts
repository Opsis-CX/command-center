// drive-tracker (12/30) — Start / Stop / End a drive for mileage. The signed-in person's own drives only.
// Miles come from the driving route between the recorded points, never from the browser.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const URL_ = Deno.env.get('SUPABASE_URL')!
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })
const UA = { 'User-Agent': 'OpsisCX-CommandCenter/1.0 (hello@opsiscx.com)' }
const MAX_HOURS = 14, MAX_STOPS = 12
type Pt = { kind: string; lat: number; lng: number; at: string; label: string }

const place = (num?: string, street?: string, city?: string) => [[num, street].filter(Boolean).join(' '), city].filter(Boolean).join(', ')
async function label(lat: number, lng: number) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${lat}&lon=${lng}`, { headers: UA, signal: AbortSignal.timeout(5000) })
    const a = (await r.json())?.address || {}
    const out = place(a.house_number, a.road, a.city || a.town || a.village || a.hamlet || a.county)
    if (out) return out
  } catch (e) { console.log('address lookup 1', String(e).slice(0, 150)) }
  try {
    const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`, { headers: UA, signal: AbortSignal.timeout(5000) })
    const a = (await r.json())?.features?.[0]?.properties || {}
    const out = place(a.housenumber, a.street || a.name, a.city || a.county)
    if (out) return out
  } catch (e) { console.log('address lookup 2', String(e).slice(0, 150)) }
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`   // the coordinates are kept either way
}
async function routeMiles(pts: Pt[]) {
  const path = pts.map((p) => `${p.lng},${p.lat}`).join(';')
  for (const base of ['https://router.project-osrm.org/route/v1/driving/', 'https://routing.openstreetmap.de/routed-car/route/v1/driving/']) {
    try {
      const r = await fetch(`${base}${path}?overview=false`, { headers: UA, signal: AbortSignal.timeout(9000) })
      const d = await r.json()
      if (d?.code === 'Ok' && typeof d.routes?.[0]?.distance === 'number') return Math.round(d.routes[0].distance / 1609.344 * 10) / 10
    } catch { /* try the next one */ }
  }
  return null
}
async function finish(date: string, pts: Pt[]) {
  const miles = await routeMiles(pts)
  if (miles === null) return { status: 'needs_miles' }
  const { data: rt } = await admin.from('mileage_rates').select('rate').lte('effective_from', date).order('effective_from', { ascending: false }).limit(1).maybeSingle()
  if (!rt) return { status: 'needs_miles' }
  return { status: 'ended', miles, rate: rt.rate, amount: Math.round(miles * Number(rt.rate) * 100) / 100 }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  try {
    const b = await req.json().catch(() => ({}))
    // Server-only map check (saves nothing): { action: 'check', date, points }
    if (b.action === 'check') {
      const { data: s } = await admin.from('integration_secrets').select('value').eq('key', 'callqa_webhook_secret').maybeSingle()
      if (!s?.value || req.headers.get('x-callqa-secret') !== s.value) return json({ error: 'forbidden' }, 403)
      return json({ ...(await finish(b.date, b.points)), first: await label(b.points[0].lat, b.points[0].lng) })
    }
    const user = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } })
    const { data: { user: me } } = await user.auth.getUser((req.headers.get('Authorization') || '').replace(/^Bearer /i, ''))
    if (!me) return json({ error: 'Please sign in again.' }, 401)
    const { data: ok } = await user.rpc('finance_can_submit_purchase')
    const { data: internal } = await user.rpc('finance_is_internal_person')
    if (ok !== true || internal !== true) return json({ error: 'Mileage is not turned on for you.' }, 403)
    const save = async (id: string, patch: Record<string, unknown>, was: string) => {
      const { data, error } = await admin.from('mileage_drives').update(patch).eq('id', id).eq('profile_id', me.id).eq('status', was).select().maybeSingle()
      if (error) throw error
      if (!data) throw new Error('That drive was already updated. Refresh the page.')
      return data
    }

    if (b.action === 'retry') {
      const { data: d } = await admin.from('mileage_drives').select('*').eq('id', b.id).eq('profile_id', me.id).eq('status', 'needs_miles').maybeSingle()
      if (!d) return json({ error: 'That drive already has its miles.' })
      const f = await finish(d.drive_date, d.points)
      if (f.status !== 'ended') return json({ error: 'The map service still isn’t answering. Try again in a few minutes.' })
      return json({ drive: await save(d.id, f, 'needs_miles') })
    }

    const { data: act } = await admin.from('mileage_drives').select('*').eq('profile_id', me.id).eq('status', 'active').maybeSingle()
    if (b.action === 'cancel') {
      if (!act) return json({ error: 'There is no drive running.' })
      return json({ drive: await save(act.id, { status: 'cancelled', ended_at: new Date().toISOString() }, 'active') })
    }
    if (!['start', 'stop', 'end'].includes(b.action)) return json({ error: 'Unknown action.' }, 400)

    // A drive left running past the limit can't be ended for miles: nobody knows where it really stopped.
    if (act && Date.now() - Date.parse(act.started_at) > MAX_HOURS * 3600e3) {
      await save(act.id, { status: 'missed', ended_at: new Date().toISOString() }, 'active')
      if (b.action !== 'start') return json({ error: `This drive was never ended within ${MAX_HOURS} hours, so it can’t be counted.` })
    } else if (act && b.action === 'start') return json({ error: 'You already have a drive running. End it first.' })
    else if (!act && b.action !== 'start') return json({ error: 'There is no drive running.' })

    const lat = Number(b.lat), lng = Number(b.lng), acc = Number(b.accuracy)
    if (b.lat == null || b.lng == null || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return json({ error: 'Your location didn’t come through. Try again.' })
    if (!(acc <= 1000)) return json({ error: 'Your phone is only sharing an approximate location. Turn on Precise Location for this browser, then try again.' })
    const pt: Pt = { kind: b.action, lat, lng, at: new Date().toISOString(), label: await label(lat, lng) }

    if (b.action === 'start') {
      const purpose = String(b.purpose || '').trim().slice(0, 200)
      if (!purpose) return json({ error: 'Say what the drive is for.' })
      const { data, error } = await admin.from('mileage_drives').insert({ profile_id: me.id, purpose, points: [pt] }).select().single()
      if (error) return json({ error: error.code === '23505' ? 'You already have a drive running. End it first.' : 'Could not start the drive. Try again.' })
      return json({ drive: data })
    }
    const pts = [...act.points, pt]
    if (b.action === 'stop') {
      if (act.points.length > MAX_STOPS) return json({ error: 'That’s the most stops one drive can have. End it and start a new one.' })
      return json({ drive: await save(act.id, { points: pts }, 'active') })
    }
    const f = await finish(act.drive_date, pts)
    return json({ drive: await save(act.id, { ...f, points: pts, ended_at: pt.at }, 'active') })
  } catch (e) { console.error(e); return json({ error: (e as Error).message?.startsWith('That drive') ? (e as Error).message : 'Something went wrong. Try again.' }) }
})
