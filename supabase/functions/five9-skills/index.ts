// five9-skills (12/30, Becky) — sets each agent's Five9 skills and priorities to match the interval they're on.
// Callers: the every-minute schedule (x-callqa-secret). { } = switch everyone due (only when five9_skill_settings.mode = 'auto').
// { dry: true } = show what would change. { profile_id } = one person, any mode. { users: [...] } = read only.
// Touches only the skills named in five9_skill_rules.wanted (level null = take the skill off). Each stretch of intervals is set
// once, so a change someone makes by hand afterwards is left alone.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } })
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const unesc = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
type Skill = { skill: string; level: number }
type Want = { skill: string; level: number | null }
class LoginError extends Error {}

Deno.serve(async (req) => {
  const { data: s } = await admin.from('integration_secrets').select('value').eq('key', 'callqa_webhook_secret').maybeSingle()
  if (!s?.value || req.headers.get('x-callqa-secret') !== s.value) return json({ error: 'forbidden' }, 403)
  const body = await req.json().catch(() => ({}))
  const { data: conn } = await admin.from('integrations').select('id').eq('provider', 'five9').eq('label', 'Five9 API (skills)').maybeSingle()
  if (!conn) return json({ error: 'No Five9 API (skills) connection.' })
  const { data: cfg } = await admin.rpc('integration_for_server', { p_id: conn.id })
  const u = cfg?.config?.username, p = cfg?.secrets?.password
  const call = async (inner: string) => {
    const r = await fetch('https://api.five9.com/wsadmin/v13/AdminWebService', { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'text/xml;charset=UTF-8', Authorization: 'Basic ' + btoa(`${u}:${p}`) }, body: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.admin.ws.five9.com/"><soapenv:Header/><soapenv:Body>${inner}</soapenv:Body></soapenv:Envelope>` })
    const t = await r.text()
    if (r.status === 401) throw new LoginError('Five9 did not accept the API login.')
    if (r.status !== 200) throw new Error(`Five9 ${r.status}: ${unesc(t.match(/<faultstring>([\s\S]*?)<\/faultstring>/)?.[1] || '').slice(0, 200)}`)
    return t
  }
  const skillsOf = async (user: string): Promise<Skill[]> => {
    const t = await call(`<ser:getUserInfo><userName>${esc(user)}</userName></ser:getUserInfo>`)
    return [...t.matchAll(/<skills>([\s\S]*?)<\/skills>/g)].map((m) => ({ skill: unesc(m[1].match(/<skillName>([\s\S]*?)<\/skillName>/)?.[1] || ''), level: Number(m[1].match(/<level>(\d+)<\/level>/)?.[1]) }))
  }
  const write = (op: 'Add' | 'Modify' | 'Remove', user: string, skill: string, level: number) =>
    call(`<ser:userSkill${op}><userSkill><level>${level}</level><skillName>${esc(skill)}</skillName><userName>${esc(user)}</userName></userSkill></ser:userSkill${op}>`)
  const plan = (have: Skill[], want: Want[]) => want.flatMap((w) => {
    const h = have.find((x) => x.skill === w.skill)
    if (w.level === null) return h ? [{ op: 'Remove' as const, skill: w.skill, level: h.level }] : []
    if (!h) return [{ op: 'Add' as const, skill: w.skill, level: w.level }]
    return h.level !== w.level ? [{ op: 'Modify' as const, skill: w.skill, level: w.level }] : []
  }).sort((a, b) => (a.op === 'Remove' ? 1 : 0) - (b.op === 'Remove' ? 1 : 0))   // give the new skills before taking any away

  try {
    if (Array.isArray(body.users)) {
      const users: Record<string, unknown> = {}
      for (const n of body.users.slice(0, 15)) { try { users[n] = await skillsOf(String(n)) } catch (e) { if (e instanceof LoginError) throw e; users[n] = (e as Error).message } }
      return json({ users })
    }
    const { data: set } = await admin.from('five9_skill_settings').select('mode').eq('id', true).maybeSingle()
    if (!body.dry && !body.profile_id && set?.mode !== 'auto') return json({ ok: true, mode: set?.mode, changed: [] })
    const { data: due, error } = await admin.rpc('five9_skill_due', { p_profile: body.profile_id || null })
    if (error) throw error
    const results: unknown[] = []
    for (const d of due || []) {
      let before: Skill[] | null = null, after: Skill[] | null = null, err: string | null = null, steps: ReturnType<typeof plan> = []
      try {
        before = await skillsOf(d.username)
        steps = plan(before, d.wanted)
        if (body.dry) { results.push({ who: d.full_name, label: d.label, before, steps }); continue }
        for (const x of steps) await write(x.op, d.username, x.skill, x.level)
        after = steps.length ? await skillsOf(d.username) : before
        if (plan(after, d.wanted).length) err = 'Five9 took the change but the skills still don’t match.'
      } catch (e) {
        err = (e as Error).message
        if (body.dry) { results.push({ who: d.full_name, label: d.label, error: err }); if (e instanceof LoginError) break; continue }
        // A refused login must not be tried over and over, or Five9 locks it: stop switching and go back to alerts.
        if (e instanceof LoginError) await admin.from('five9_skill_settings').update({ mode: 'alert' }).eq('id', true)
      }
      const attempts = d.attempts + 1
      await admin.from('five9_skill_runs').upsert({ profile_id: d.profile_id, run_start: d.run_start, schedule_id: d.schedule_id, username: d.username, ok: !err, attempts, before, after, error: err, updated_at: new Date().toISOString() }, { onConflict: 'profile_id,run_start,schedule_id' })
      const login = err === 'Five9 did not accept the API login.'
      if (err && (attempts === 2 || login)) {
        const { data: to } = await admin.from('five9_skill_alert_people').select('profile_id')
        await admin.from('notifications').insert((to || []).map((t) => ({ recipient_id: t.profile_id, type: 'five9_skill_change', title: `Set Five9 skills by hand: ${d.full_name}`, link: '/whos-on',
          body: `${d.full_name} is on ${d.label} now and Five9 didn’t take the switch. Set: ${d.skills}.${login ? ' Automatic switching is off until the Five9 API login is fixed.' : ''} (${err})` })))
      }
      results.push({ who: d.full_name, label: d.label, before, steps, after, error: err })
      if (login) break
    }
    return json({ ok: true, mode: set?.mode, results })
  } catch (e) { return json({ error: String((e as Error).message).slice(0, 300) }) }
})
