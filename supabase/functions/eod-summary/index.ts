// EOD-SUMMARY (12/28/2026): one email a day to Corinne at 6:30 PM ET, weekdays.
// What's late or stuck, who needs something, who didn't submit. Called by public.eod_tick() (pg_cron)
// with x-cron-secret. {dry:true} returns the email without sending it.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts'

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } })
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const ml = (s: unknown) => esc(s).replace(/\r?\n/g, '<br>')
const pretty = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
// "N/A", "none" and "nothing" count as blank
const real = (s: unknown) => { const t = String(s ?? '').trim(); return t && !/^(n\/?a|none|no|nope|nothing|nothing (late|stuck|needed)|-+)[.!]?$/i.test(t) ? t : '' }
// No written note? Show the tracked tasks instead.
const tracked = (r: Record<string, any>) => {
  const rows = Array.isArray(r.tasks_snapshot) ? r.tasks_snapshot : []
  if (!rows.length) return 'Submitted with no note and no tracked time.'
  const top = rows.slice(0, 5).map((t: any) => `${t.task} (${(Number(t.minutes || 0) / 60).toFixed(1)} h)`).join(', ')
  return `No written note. Tracked ${(Number(r.total_minutes || 0) / 60).toFixed(1)} h: ${top}${rows.length > 5 ? `, and ${rows.length - 5} more` : ''}`
}
const LINK = 'https://app.opsiscx.com/eod?tab=team'

Deno.serve(async (req) => {
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: sec, error: se } = await db.from('integration_secrets').select('key,value').in('key', ['eod_cron_secret', 'portal_gmail_user', 'portal_gmail_app_pass', 'portal_reply_to'])
    if (se) return json({ error: se.message }, 500)
    const S = Object.fromEntries((sec || []).map((r) => [r.key, r.value]))
    if (!S.eod_cron_secret || req.headers.get('x-cron-secret') !== S.eod_cron_secret) return json({ error: 'Not allowed' }, 401)

    const body = await req.json().catch(() => ({}))
    const date = String(body.date || '')
    const dry = body.dry === true
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: 'Missing date' }, 400)

    const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }
    const settings = must(await db.from('eod_settings').select('*').single()) as { summary_to: string[] }
    const team = (must(await db.rpc('eod_team')) || []) as { id: string; full_name: string }[]
    const reports = (must(await db.from('daily_reports').select('*').eq('report_date', date).not('submitted_at', 'is', null)) || []) as Record<string, any>[]

    const since = new Date(date + 'T12:00:00Z'); since.setUTCDate(since.getUTCDate() - 4)
    const older = (must(await db.from('daily_reports').select('*').lt('report_date', date).gte('report_date', since.toISOString().slice(0, 10)).not('submitted_at', 'is', null)) || []) as Record<string, any>[]
    const cut = (must(await db.from('eod_send_log').select('sent_at').eq('kind', 'summary').lt('report_date', date).order('sent_at', { ascending: false }).limit(1)) || []) as { sent_at: string }[]
    const late = cut.length ? older.filter((r) => new Date(r.submitted_at) > new Date(cut[0].sent_at)) : []

    const ids = [...new Set([...reports, ...late].map((r) => r.profile_id))]
    const people = ids.length ? (must(await db.from('profiles').select('id, full_name').in('id', ids)) || []) as { id: string; full_name: string }[] : []
    const name = (id: string) => people.find((p) => p.id === id)?.full_name || 'Someone'
    const filed = new Set(reports.map((r) => r.profile_id))
    const missing = team.filter((t) => !filed.has(t.id)).map((t) => t.full_name).sort()

    const who = (r: Record<string, any>) => name(r.profile_id) + (r.report_date !== date ? ` (for ${pretty(r.report_date)})` : '')
    const pick = (rows: Record<string, any>[], k: string) => rows.map((r) => ({ who: who(r), text: real(r[k]) })).filter((x) => x.text)
    const all = [...reports, ...late]
    const stuck = pick(all, 'stuck'), needs = pick(all, 'needs'), other = [...pick(all, 'concerns'), ...pick(all, 'notes')]
    const done = all.map((r) => ({ who: who(r), text: real(r.additional_work) || tracked(r) }))

    const list = (title: string, rows: { who: string; text: string }[], empty: string) => `
      <h2 style="font-size:16px;color:#0b3945;margin:22px 0 6px">${title}</h2>` + (rows.length
      ? rows.map((x) => `<p style="margin:0 0 10px;font-size:14px"><b>${esc(x.who)}:</b> ${ml(x.text)}</p>`).join('')
      : (empty ? `<p style="margin:0;font-size:14px;color:#5f838c">${empty}</p>` : ''))
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:640px;margin:0 auto;padding:20px 24px;color:#33474e;line-height:1.55;background:#fff">
      <div style="font-size:18px;font-weight:800;color:#0089A6">Opsis CX</div>
      <h1 style="font-size:22px;color:#0b3945;margin:10px 0 4px">Team day: ${esc(pretty(date))}</h1>
      <p style="margin:0;font-size:14px;color:#5f838c">${team.length - missing.length} of ${team.length} reports in</p>
      ${list('Late or stuck', stuck, 'Nothing reported.')}
      ${list('Needs from someone else', needs, 'Nothing reported.')}
      <h2 style="font-size:16px;color:#0b3945;margin:22px 0 6px">Not submitted</h2>
      <p style="margin:0;font-size:14px">${missing.length ? esc(missing.join(', ')) : 'Everyone submitted.'}</p>
      ${list('What got done', done, 'Nothing reported.')}
      ${other.length ? list('Anything else', other, '') : ''}
      <p style="margin:24px 0 0;font-size:14px"><a href="${LINK}" style="color:#0089A6">Open the full reports</a></p></div>`
    const subject = `Team day, ${pretty(date)}: ${stuck.length} stuck, ${needs.length} need${needs.length === 1 ? 's' : ''} help, ${missing.length} not submitted`
    if (dry) return json({ dry: true, subject, html })

    const to = (must(await db.from('profiles').select('id, email').in('id', settings.summary_to).eq('is_active', true)) || []) as { id: string; email: string }[]
    if (!to.length) return json({ error: 'No one is set to receive the summary' }, 500)
    const out: unknown[] = []
    for (const p of to) {
      // Claim the send first, so a second run can't email twice. A failed email releases the claim.
      const { error: le } = await db.from('eod_send_log').insert({ report_date: date, kind: 'summary', recipient_id: p.id })
      if (le) { out.push({ skipped: true, reason: le.code === '23505' ? 'already sent' : le.message }); continue }
      try {
        const c = new SMTPClient({ connection: { hostname: 'smtp.gmail.com', port: 465, tls: true, auth: { username: S.portal_gmail_user, password: S.portal_gmail_app_pass } } })
        await c.send({ from: `Opsis CX Command Center <${S.portal_gmail_user}>`, to: p.email, replyTo: S.portal_reply_to || S.portal_gmail_user, subject, html })
        await c.close()
        out.push({ sent: true })
      } catch (e) {
        await db.from('eod_send_log').delete().eq('report_date', date).eq('kind', 'summary').eq('recipient_id', p.id)
        console.error('eod-summary email failed', String((e as Error)?.message || e)); out.push({ sent: false })
      }
      await db.from('notifications').insert({ recipient_id: p.id, type: 'eod_summary', title: 'The team’s day is ready', body: `${stuck.length} stuck, ${needs.length} need help, ${missing.length} not submitted`, link: '/eod?tab=team' })
    }
    return json({ ok: true, out })
  } catch (e) {
    console.error('eod-summary', String(e))
    return json({ error: String((e as Error)?.message || e) }, 500)
  }
})
