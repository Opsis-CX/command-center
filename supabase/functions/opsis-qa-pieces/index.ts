// opsis-qa-pieces (12/30, Becky): transcribes the other recordings of a call Five9 split up (hold or transfer).
// Server secret only. { limit }. Reads and writes opsis_qa_pieces only, so old scores and agent rankings don't move.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } })
Deno.serve(async (req) => {
  const { data: rows } = await admin.from('integration_secrets').select('key,value').in('key', ['callqa_webhook_secret', 'deepgram_api_key'])
  const sec = Object.fromEntries((rows || []).map((r) => [r.key, r.value]))
  if (!sec.callqa_webhook_secret || req.headers.get('x-callqa-secret') !== sec.callqa_webhook_secret) return json({ error: 'forbidden' }, 403)
  const b = await req.json().catch(() => ({}))
  const { data: q, error } = await admin.from('opsis_qa_pieces').select('path,secs,tries').neq('status', 'done').lt('tries', 3).order('call_id').limit(Math.min(Number(b.limit) || 12, 20))
  if (error) return json({ error: error.message })
  const errs: string[] = []
  await Promise.all((q || []).map(async (p) => {
    const patch: Record<string, unknown> = { status: 'done', error: null, tries: p.tries + 1, updated_at: new Date().toISOString() }
    try {
      if (Number(p.secs) < 2) patch.segments = []
      else {
        const { data: f, error: e } = await admin.storage.from('qa-recordings').download(p.path)
        if (e || !f) throw new Error('recording: ' + (e?.message || 'missing'))
        const r = await fetch('https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&diarize=true&utterances=true&redact=pci&redact=ssn', { method: 'POST', signal: AbortSignal.timeout(100000), headers: { Authorization: `Token ${sec.deepgram_api_key}`, 'Content-Type': 'audio/wav' }, body: await f.arrayBuffer() })
        const j = await r.json()
        if (!r.ok) throw new Error('deepgram ' + r.status + ' ' + JSON.stringify(j).slice(0, 150))
        patch.segments = (j?.results?.utterances || []).filter((u: any) => String(u.transcript || '').trim()).map((u: any) => ({ t: Math.round(Number(u.start) || 0), s: `Voice ${(u.speaker ?? 0) + 1}`, text: String(u.transcript).trim() }))
        if (j?.metadata?.duration) patch.secs = Math.round(j.metadata.duration)
      }
    } catch (e) { patch.status = 'error'; patch.error = String((e as Error).message).slice(0, 250); errs.push(String(patch.error)) }
    await admin.from('opsis_qa_pieces').update(patch).eq('path', p.path)
  }))
  return json({ done: (q || []).length, errors: errs })
})
