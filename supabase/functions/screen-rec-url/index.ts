// ============================================================
//  SUPABASE EDGE FUNCTION: screen-rec-url  (Becky 12/14)
//  Playback links for screen recordings that were moved to the 1-year archive (Amazon S3 Glacier Instant Retrieval).
//  Body { call }: the QA call id. Runs screen_rec_for_call AS THE CALLER (their JWT), so it only answers for calls
//  they can already see, then returns 1-hour presigned S3 links for each screen.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { AwsClient } from 'https://esm.sh/aws4fetch@1.0.20'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const REGION = Deno.env.get('AWS_REGION') || 'us-east-1'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const out = (b: unknown, status = 200) => Response.json(b, { status, headers: cors })
  try {
    const { call } = await req.json()
    const user = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } })
    const { data, error } = await user.rpc('screen_rec_for_call', { p_call: call })
    if (error) return out({ error: error.message }, 403)
    if (!data?.archived) return out({ error: 'Not archived' }, 404)
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const iid = String(data.path).slice(0, 36)
    const { data: row } = await admin.from('cx_screen_recordings').select('client_id, archive_bucket').eq('interaction_id', iid).maybeSingle()
    const bucket = row?.archive_bucket || Deno.env.get('SCREEN_REC_S3_BUCKET')
    if (!row || !bucket || !Deno.env.get('AWS_ACCESS_KEY_ID')) return out({ error: 'Archive not set up' }, 503)
    const aws = new AwsClient({ accessKeyId: Deno.env.get('AWS_ACCESS_KEY_ID')!, secretAccessKey: Deno.env.get('AWS_SECRET_ACCESS_KEY')!, region: REGION, service: 's3' })
    const urls: string[] = []
    for (const p of (data.paths?.length ? data.paths : [data.path]) as string[]) {
      const u = new URL(`https://${bucket}.s3.${REGION}.amazonaws.com/${encodeURIComponent(row.client_id)}/${encodeURIComponent(p)}`)
      u.searchParams.set('X-Amz-Expires', '3600')
      const signed = await aws.sign(u.toString(), { method: 'GET', aws: { signQuery: true } })
      urls.push(signed.url)
    }
    return out({ ...data, url: urls[0], urls })
  } catch (e) { return out({ error: (e as Error).message }, 500) }
})
