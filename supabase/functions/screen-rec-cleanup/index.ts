// ============================================================
//  SUPABASE EDGE FUNCTION: screen-rec-cleanup  (Becky 12/14)
//  Daily (cron "screen-rec-cleanup"): deletes screen recordings past their client's "keep for" days,
//  from Storage (bucket screen-recordings) and from cx_screen_recordings.
//  Auth: x-callqa-secret header = integration_secrets.callqa_webhook_secret (same as the other cron calls).
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

Deno.serve(async (req) => {
  const { data: sec } = await admin.from('integration_secrets').select('value').eq('key', 'callqa_webhook_secret').maybeSingle()
  if (!sec?.value || req.headers.get('x-callqa-secret') !== sec.value) return new Response('Forbidden', { status: 403 })
  let removed = 0
  for (let round = 0; round < 20; round++) {
    const { data: rows, error } = await admin.from('cx_screen_recordings').select('interaction_id, path, extra_paths')
      .lt('delete_after', new Date().toISOString()).limit(100)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    if (!rows?.length) break
    const { error: e1 } = await admin.storage.from('screen-recordings').remove(rows.flatMap(r => [r.path, ...(r.extra_paths || [])]))
    if (e1) return Response.json({ error: e1.message, removed }, { status: 500 })
    await admin.from('cx_screen_recordings').delete().in('interaction_id', rows.map(r => r.interaction_id))
    removed += rows.length
  }
  return Response.json({ removed })
})
