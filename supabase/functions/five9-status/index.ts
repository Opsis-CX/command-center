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

// One Five9 statistics session: open() then any number of table(type, columns?) reads.
async function f9(u: string, p: string) {
  const url = 'https://api.five9.com/wssupervisor/v13/SupervisorWebService'
  const envl = (i: string) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.supervisor.ws.five9.com/"><soapenv:Header/><soapenv:Body>${i}</soapenv:Body></soapenv:Envelope>`
  const h: Record<string, string> = { 'Content-Type': 'text/xml;charset=UTF-8', Authorization: 'Basic ' + btoa(`${u}:${p}`) }
  const go = async (i: string) => { const r = await fetch(url, { method: 'POST', headers: h, body: envl(i), signal: AbortSignal.timeout(20000) }); return { r, t: await r.text() } }
  const a = await go('<ser:setSessionParameters><viewSettings><idleTimeOut>1800</idleTimeOut><rollingPeriod>Minutes30</rollingPeriod><shiftStart>28800000</shiftStart><statisticsRange>CurrentDay</statisticsRange><timeZone>-18000000</timeZone></viewSettings></ser:setSessionParameters>')
  if (a.r.status === 401) throw new Error('Five9 did not accept the login.')
  const ck = (a.r.headers.get('set-cookie') || '').split(/,(?=[^;]+=)/).map((x) => x.split(';')[0].trim()).filter(Boolean).join('; ')
  if (ck) h.Cookie = ck
  return async (type: string, columns?: string[]) => {
    const b = await go(`<ser:getStatistics><statisticType>${type}</statisticType>${columns ? `<columnNames><values>${columns.map((c) => `<data>${c}</data>`).join('')}</values></columnNames>` : ''}</ser:getStatistics>`)
    if (b.r.status !== 200) throw new Error(`Five9 ${type} did not load (${b.r.status}). ${(b.t.match(/<faultstring>([\s\S]*?)<\/faultstring>/)?.[1] || '').slice(0, 120)}`)
    const cols = [...(b.t.match(/<columns>([\s\S]*?)<\/columns>/)?.[1] || '').matchAll(/<data>([\s\S]*?)<\/data>/g)].map((m) => unesc(m[1]))
    const rows: Record<string, string>[] = []
    for (const rm of b.t.matchAll(/<rows>([\s\S]*?)<\/rows>/g)) {
      const v = [...rm[1].matchAll(/<data(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/data>)/g)].map((m) => unesc(m[1] ?? ''))
      const o: Record<string, string> = {}; cols.forEach((k, i) => { o[k] = v[i] }); rows.push(o)
    }
    return { cols, rows }
  }
}
async function agentStates(table: Awaited<ReturnType<typeof f9>>) {
  const { cols, rows } = await table('AgentState', ['Username', 'Full Name', 'State', 'State Since', 'Reason Code'])
  if (!cols.includes('State')) throw new Error('Five9 status came back in an unexpected format.')
  return rows.filter((o) => o.State && o.State !== 'Logged Out').map((o) => ({ username: o.Username, name: o['Full Name'], state: o.State, since: o['State Since'], reason: o['Reason Code'] || '' }))
}

// Five9's "Total Calls" counts every transfer as another call, so a call is counted once by its outcome (disposition).
// Checked against the call log 12/23. Everything that isn't an outcome is skipped here.
const NOT_OUTCOME = /^(Total |Avg |Number of|Preview Time|Skipped|Occupancy|Utilization|Call Charges|Longest|Service Level|Calls |Handled|Completed in IVR|FCC |No Party|Visual IVR|Voicemail (Dump|Processed|Returned)|Internal Calls|Drop Call|Abandon Call|First Call|Campaign Name|Username|Full Name)/
const NOT_LIVE = new Set(['no answer', 'left voicemail', 'busy', 'voicemail - no message left', 'bad number', 'call failed', 'abandon', 'sent to voicemail', 'caller disconnected', 'no disposition', 'agent error', 'force stop', 'test call', 'no one on the line', 'answering machine', 'timeout'])
const BOOKED = new Set(['booked', 'brand call back scheduled', 'hot transfer', 'transferred to 3rd party']) // same as the Hourly report
function tally(o: Record<string, string>) {
  const r = { calls: 0, live: 0, booked: 0, bookedOnly: 0, vm: 0, abandon: 0, third: 0, brand: 0, test: 0 }
  for (const [k, v] of Object.entries(o)) {
    if (NOT_OUTCOME.test(k) || !/^\d+$/.test(v || '')) continue
    const n = Number(v), d = k.toLowerCase(); if (!n) continue
    r.calls += n; if (!NOT_LIVE.has(d)) r.live += n; if (BOOKED.has(d)) r.booked += n
    if (d === 'booked') r.bookedOnly += n; if (/voicemail/.test(d)) r.vm += n; if (d === 'abandon' || d === 'caller disconnected') r.abandon += n
    if (d === 'transferred to 3rd party') r.third += n; if (d === 'transferred to brand') r.brand += n; if (d === 'test call') r.test += n
  }
  return r
}
async function callTotals(table: Awaited<ReturnType<typeof f9>>) {
  const camp = async (t: string) => (await table(t)).rows.map((o) => ({ name: o['Campaign Name'], ...tally(o) })).filter((x) => x.calls > 0)
  const out = await camp('OutboundCampaignStatistics'), inb = await camp('InboundCampaignStatistics')
  const agents = (await table('AgentStatistics')).rows.filter((o) => o.Username && o.Username !== '[None]').map((o) => ({ username: o.Username.toLowerCase(), ...tally(o) })).filter((x) => x.calls > 0)
  const queue = (await table('ACDStatus')).rows.map((o) => ({ skill: o['Skill Name'], n: Number(o['Calls In Queue']) || 0, ms: Number(o['Current Longest Queue Time']) || 0 })).filter((x) => x.n > 0)
  return { out, inb, agents, queue }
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
    const table = await f9(u, p)
    const rows = await agentStates(table)
    const { error } = await admin.rpc('five9_status_ingest', { p: rows, p_own: !!own })
    if (error) throw new Error(error.message)
    // Call totals are extra: if they fail, agent status still updates and the page shows how old the totals are.
    try {
      const totals = await callTotals(table)
      const w = await admin.from('five9_status_meta').update({ totals, totals_at: new Date().toISOString() }).eq('id', true)
      if (w.error) console.error('totals', w.error.message)
    } catch (e) { console.error('totals', String(e)) }
    return json({ ok: true, n: rows.length })
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 200)
    await admin.from('five9_status_meta').update({ error: msg }).eq('id', true)
    return json({ error: msg }, 200)
  }
})
