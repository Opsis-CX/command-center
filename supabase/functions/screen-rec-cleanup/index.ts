// ============================================================
//  SUPABASE EDGE FUNCTION: screen-rec-cleanup  (Becky 12/14)
//  Hourly (cron "screen-rec-cleanup"):
//   1. Archive: recordings older than the client's "fast playback" days (default 60) move from Supabase Storage
//      (bucket screen-recordings) to Amazon S3 Glacier Instant Retrieval, when the client has the 1-year archive on
//      and the AWS secrets are set (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, SCREEN_REC_S3_BUCKET).
//   2. Delete: recordings past their total keep time, from Supabase or S3, and their cx_screen_recordings rows.
//  Each run is logged in cx_screen_rec_archive_runs (shown to Opsis staff on the Screen recording card).
//  Auth: x-callqa-secret header = integration_secrets.callqa_webhook_secret (same as the other cron calls).
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { AwsClient } from 'https://esm.sh/aws4fetch@1.0.20'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const BUCKET = Deno.env.get('SCREEN_REC_S3_BUCKET') || ''
const REGION = Deno.env.get('AWS_REGION') || 'us-east-1'
const aws = Deno.env.get('AWS_ACCESS_KEY_ID') && Deno.env.get('AWS_SECRET_ACCESS_KEY') && BUCKET
  ? new AwsClient({ accessKeyId: Deno.env.get('AWS_ACCESS_KEY_ID')!, secretAccessKey: Deno.env.get('AWS_SECRET_ACCESS_KEY')!, region: REGION, service: 's3' })
  : null
const s3url = (bucket: string, key: string) => `https://${bucket}.s3.${REGION}.amazonaws.com/${key.split('/').map(encodeURIComponent).join('/')}`
const keyFor = (client: string, path: string) => `${client}/${path}`
const STOP_AT = Date.now() + 110_000

type Row = { interaction_id: string; client_id: string; path: string; extra_paths: string[] | null; archived_at: string | null; archive_bucket: string | null }

async function archiveOne(r: Row) {
  const files = [r.path, ...(r.extra_paths || [])]
  for (const f of files) {
    const { data, error } = await admin.storage.from('screen-recordings').download(f)
    if (error || !data) { if (/not.?found/i.test(error?.message || '')) continue; throw new Error(`download ${f}: ${error?.message}`) }
    const res = await aws!.fetch(s3url(BUCKET, keyFor(r.client_id, f)), {
      method: 'PUT', body: new Uint8Array(await data.arrayBuffer()),
      headers: { 'content-type': 'video/webm', 'x-amz-storage-class': 'GLACIER_IR', 'x-amz-server-side-encryption': 'AES256' },
    })
    if (!res.ok) throw new Error(`S3 put ${f}: ${res.status} ${(await res.text()).slice(0, 200)}`)
  }
  await admin.from('cx_screen_recordings').update({ archived_at: new Date().toISOString(), archive_bucket: BUCKET }).eq('interaction_id', r.interaction_id)
  await admin.storage.from('screen-recordings').remove(files)
}

async function deleteOne(r: Row) {
  const files = [r.path, ...(r.extra_paths || [])]
  if (r.archived_at) {
    if (!aws) throw new Error('AWS secrets missing; can’t delete archived recordings')
    for (const f of files) {
      const res = await aws.fetch(s3url(r.archive_bucket || BUCKET, keyFor(r.client_id, f)), { method: 'DELETE' })
      if (!res.ok && res.status !== 404) throw new Error(`S3 delete ${f}: ${res.status}`)
    }
  } else {
    const { error } = await admin.storage.from('screen-recordings').remove(files)
    if (error) throw new Error(error.message)
  }
  await admin.from('cx_screen_recordings').delete().eq('interaction_id', r.interaction_id)
}

async function pool(rows: Row[], fn: (r: Row) => Promise<void>, n = 4) {
  let done = 0, i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < rows.length && Date.now() < STOP_AT) { const r = rows[i++]; await fn(r); done++ }
  }))
  return done
}

Deno.serve(async (req) => {
  const { data: sec } = await admin.from('integration_secrets').select('value').eq('key', 'callqa_webhook_secret').maybeSingle()
  if (!sec?.value || req.headers.get('x-callqa-secret') !== sec.value) return new Response('Forbidden', { status: 403 })
  let moved = 0, deleted = 0, err: string | null = null
  try {
    while (Date.now() < STOP_AT) {
      const { data, error } = await admin.rpc('screen_rec_due', { p_kind: 'delete', p_limit: 100 })
      if (error) throw new Error(error.message)
      const rows = (data || []) as Row[]
      if (!rows.length) break
      const n = await pool(rows, deleteOne); deleted += n
      if (n < rows.length) break
    }
    if (aws) {
      while (Date.now() < STOP_AT) {
        const { data, error } = await admin.rpc('screen_rec_due', { p_kind: 'archive', p_limit: 40 })
        if (error) throw new Error(error.message)
        const rows = (data || []) as Row[]
        if (!rows.length) break
        const n = await pool(rows, archiveOne); moved += n
        if (n < rows.length) break
      }
    }
  } catch (e) { err = (e as Error).message }
  await admin.from('cx_screen_rec_archive_runs').insert({ ready: !!aws, moved, deleted, error: err })
  await admin.from('cx_screen_rec_archive_runs').delete().lt('ran_at', new Date(Date.now() - 30 * 864e5).toISOString())
  return Response.json({ ready: !!aws, moved, deleted, error: err }, { status: err ? 500 : 200 })
})
