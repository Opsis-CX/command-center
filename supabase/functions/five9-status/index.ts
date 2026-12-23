// five9-status (12/23) — who is signed into Five9 and their state, shared by everyone on Who's On.
// Callers: Command Center staff with Who's On access (JWT), or the every-minute schedule (x-callqa-secret).
// Login: a Five9 connection in Integrations whose label contains "status" (its own login), else the main Five9 connection.
// The main login is one person's: reading status with it signs that login out of the Five9 Supervisor app and would end a
// Live Listen. So with the shared login the schedule does nothing, and nobody is polled while someone is listening.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const URL_ = Deno.env.get('SUPABASE_URL')!
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })
const unesc = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

async function agentStates(u: string, p: string) {
  const url = 'https://api.five9.com/wssupervisor/v13/SupervisorWebService'
  const envl = (i: string) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.supervisor.ws.five9.com/"><soapenv:Header/><soapenv:Body>${i}</soapenv:Body></soapenv:Envelope>`
  const h: Record<string, string> = { 'Content-Type': 'text/xml;charset=UTF-8', Authorization: 'Basic ' + btoa(`${u}:${p}`) }
  const go = async (i: string) => { const r = await fetch(url, { method: 'POST', headers: h, body: envl(i), signal: AbortSignal.timeout(20000) }); return { r, t: await r.text() } }
  const a = await go('<ser:setSessionParameters><viewSettings><idleTimeOut>1800</idleTimeOut><rollingPeriod>Minutes30</rollingPeriod><shiftStart>28800000</shiftStart><statisticsRange>CurrentDay</statisticsRange><timeZone>-18000000</timeZone></viewSettings></ser:setSessionParameters>')
  if (a.r.status === 401) throw new Error('Five9 did not accept the login.')
  const ck = (a.r.headers.get('set-cookie') || '').split(/,(?=[^;]+=)/).map((x) => x.split(';')[0].trim()).filter(Boolean).join('; ')
  if (ck) h.Cookie = ck
  const b = await go('<ser:getStatistics><statisticType>AgentState</statisticType><columnNames><values><data>Username</data><data>Full Name</data><data>State</data><data>State Since</data><data>Reason Code</data></values></columnNames></ser:getStatistics>')
  if (b.r.status !== 200) throw new Error('Five9 status did not load (' + b.r.status + ').')
  const cols = [...(b.t.match(/<columns>([\s\S]*?)<\/columns>/)?.[1] || '').matchAll(/<data>([\s\S]*?)<\/data>/g)].map((m) => m[1])
  if (!cols.includes('State')) throw new Error('Five9 status came back in an unexpected format.')
  const rows: unknown[] = []
  for (const rm of b.t.matchAll(/<rows>([\s\S]*?)<\/rows>/g)) {
    const v = [...rm[1].matchAll(/<data(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/data>)/g)].map((m) => unesc(m[1] ?? ''))
    const o: Record<string, string> = {}; cols.forEach((k, i) => { o[k] = v[i] })
    if (o.State && o.State !== 'Logged Out') rows.push({ username: o.Username, name: o['Full Name'], state: o.State, since: o['State Since'], reason: o['Reason Code'] || '' })
  }
  return rows
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const secret = req.headers.get('x-callqa-secret')
  let cron = false
  if (secret) {
    const { data } = await admin.from('integration_secrets').select('value').eq('key', 'callqa_webhook_secret').maybeSingle()
    if (!data?.value || data.value !== secret) return json({ error: 'forbidden' }, 403)
    cron = true
  } else {
    const uc = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } })
    const { data: ok } = await uc.rpc('_whos_on_ok')
    if (!ok) return json({ error: "You don't have access to Who's On." }, 403)
  }
  const { data: conns } = await admin.from('integrations').select('id,label').eq('provider', 'five9').order('created_at')
  const own = (conns || []).find((c) => /status/i.test(c.label || ''))
  const pick = own || conns?.[0]
  if (!pick) return json({ error: "Five9 isn't connected." }, 400)
  if (!own) {
    if (cron) return json({ skipped: 'shared login' })
    const { data: open } = await admin.from('live_listen_sessions').select('id').in('status', ['starting', 'ringing', 'listening'])
      .gte('started_at', new Date(Date.now() - 2 * 3600_000).toISOString()).limit(1)
    if (open?.length) return json({ skipped: 'listening' })
  }
  const { data: mine } = await admin.rpc('five9_status_claim', { p_every: own ? 20 : 30 })
  if (!mine) return json({ skipped: 'fresh' })
  try {
    const { data: cfg } = await admin.rpc('integration_for_server', { p_id: pick.id })
    const u = cfg?.config?.username, p = cfg?.secrets?.password
    if (!u || !p) throw new Error('The Five9 connection is missing its username or password.')
    const rows = await agentStates(u, p)
    const { error } = await admin.rpc('five9_status_ingest', { p: rows, p_own: !!own })
    if (error) throw new Error(error.message)
    return json({ ok: true, n: rows.length })
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 200)
    await admin.from('five9_status_meta').update({ error: msg }).eq('id', true)
    return json({ error: msg }, 200)
  }
})
