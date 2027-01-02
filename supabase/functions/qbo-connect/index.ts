// ============================================================
//  SUPABASE EDGE FUNCTION: qbo-connect   (verify_jwt OFF — Intuit sends the browser back here; POSTs check the user)
//  1/1/27 (Becky): signs Command Center in to QuickBooks Online. Read-only for now: it reads the company name to prove
//  the connection works. It creates no customers, invoices or payments.
//    GET  ?code&state&realmId      Intuit's return → saves the sign-in → back to Finance
//    POST { action: 'status' }     set up? connected? which company?
//    POST { action: 'start' }      → { url } Intuit's sign-in page
//    POST { action: 'test' }       checks the connection
//    POST { action: 'disconnect' } turns access off at Intuit and forgets the sign-in
//  POSTs need finance_is_manager() (the Finance page's own rule, PIN included) and an Opsis CX admin.
//  SECRETS: QBO_CLIENT_ID, QBO_CLIENT_SECRET (live keys). Optional QBO_ENV=sandbox for test keys.
//  Redirect address to register at Intuit: <SUPABASE_URL>/functions/v1/qbo-connect
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const REDIRECT = `${SUPABASE_URL}/functions/v1/qbo-connect`
const APP = 'https://app.opsiscx.com/finance'
const env = (k: string) => (Deno.env.get(k) || '').trim()
const API = () => env('QBO_ENV') === 'sandbox' ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com'
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const basic = () => 'Basic ' + btoa(`${env('QBO_CLIENT_ID')}:${env('QBO_CLIENT_SECRET')}`)
// Intuit's current sign-in addresses come from its discovery document (kept for 12 hours). Only intuit.com addresses are accepted.
let disco: { at: number, auth: string, token: string, revoke: string } | null = null
async function endpoints() {
  if (disco && Date.now() - disco.at < 12 * 3600_000) return disco
  const r = await send('discovery', `https://developer.api.intuit.com/.well-known/${env('QBO_ENV') === 'sandbox' ? 'openid_sandbox_configuration' : 'openid_configuration'}`, { headers: { Accept: 'application/json' } }, true)
  const j: any = await r.json().catch(() => null)
  const ok = (u: unknown) => { try { const x = new URL(String(u)); return x.protocol === 'https:' && x.hostname.endsWith('.intuit.com') } catch { return false } }
  if (!r.ok || ![j?.authorization_endpoint, j?.token_endpoint, j?.revocation_endpoint].every(ok)) throw new Error('discovery: ' + r.status)
  return disco = { at: Date.now(), auth: j.authorization_endpoint, token: j.token_endpoint, revoke: j.revocation_endpoint }
}
// Every call to Intuit: failures are logged with Intuit's own request id (intuit_tid), never with keys or sign-in details.
// Reads are tried up to 3 times when Intuit is busy or down; sign-in calls are sent once.
async function send(what: string, url: string, init: RequestInit, retry = false): Promise<Response> {
  for (let n = 1; ; n++) {
    let r: Response | null = null, err = ''
    try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) } catch (e) { err = (e as Error)?.name || 'network' }
    if (r?.ok) return r
    console.error('qbo-connect intuit', JSON.stringify({ what, status: r?.status || err, tid: r?.headers.get('intuit_tid') || null, attempt: n }))
    if (retry && n < 3 && (!r || r.status === 429 || r.status >= 500)) { await new Promise(x => setTimeout(x, n * 1000)); continue }
    if (!r) throw new Error(what + ': ' + err)
    return r
  }
}
const inSecs = (s: unknown) => new Date(Date.now() + Number(s) * 1000).toISOString()
const back = (r: string) => new Response(null, { status: 302, headers: { Location: `${APP}?tab=settings&quickbooks=${r}` } })

async function token(params: Record<string, string>) {
  const r = await send('token', (await endpoints()).token, { method: 'POST', headers: { Authorization: basic(), Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) })
  const j: any = await r.json().catch(() => null)
  if (!r.ok || !j?.access_token || !j?.refresh_token) throw new Error('token: ' + (j?.error || r.status))
  return { access_token: j.access_token, refresh_token: j.refresh_token, access_expires_at: inSecs(j.expires_in || 3600), refresh_expires_at: j.x_refresh_token_expires_in ? inSecs(j.x_refresh_token_expires_in) : null }
}
// A working access token. Intuit replaces the refresh token as it's used, so the newest one is always saved.
async function live() {
  const { data: c } = await admin.from('qbo_connection').select('*').maybeSingle()
  if (!c) throw new Error('not connected')
  if (new Date(c.access_expires_at).getTime() > Date.now() + 120_000) return c
  try {
    const t = await token({ grant_type: 'refresh_token', refresh_token: c.refresh_token })
    const { error } = await admin.from('qbo_connection').update({ ...t, updated_at: new Date().toISOString() }).eq('id', true)
    if (error) throw new Error('save: ' + error.message)
    return { ...c, ...t }
  } catch (e) {
    // another request may have refreshed it a moment ago
    const { data: n } = await admin.from('qbo_connection').select('*').maybeSingle()
    if (n && n.refresh_token !== c.refresh_token) return n
    throw e
  }
}
async function company(realm: string, access: string) {
  const r = await send('company', `${API()}/v3/company/${realm}/companyinfo/${realm}`, { headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' } }, true)
  const j: any = await r.json().catch(() => null)
  if (!r.ok || !j?.CompanyInfo) throw new Error('company: ' + r.status)
  return String(j.CompanyInfo.CompanyName || 'QuickBooks company')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams
    const nonce = q.get('state') || ''
    if (!/^[0-9a-f]{64}$/.test(nonce)) return back('error')
    // single use, 15 minutes
    const { data: st } = await admin.from('qbo_oauth_states').delete().eq('nonce', nonce).select('*').maybeSingle()
    if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) return back('expired')
    const code = q.get('code'), realm = q.get('realmId') || ''
    if (q.get('error') || !code || !/^\d{1,30}$/.test(realm)) return back('cancelled')
    try {
      const t = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT })
      const name = await company(realm, t.access_token)
      const now = new Date().toISOString()
      const { error } = await admin.from('qbo_connection').upsert({ id: true, realm_id: realm, company_name: name, ...t, connected_by: st.profile_id, connected_at: now, last_ok_at: now, last_error: null, updated_at: now })
      if (error) throw new Error('save: ' + error.message)
      return back('connected')
    } catch (e) { console.error('qbo-connect return', String(e)); return back('error') }
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const userClient = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } })
  const { data: { user } } = await userClient.auth.getUser()
  if (!user) return json({ error: 'Please sign in again.' }, 401)
  const [{ data: mgr }, { data: me }] = await Promise.all([userClient.rpc('finance_is_manager'), admin.from('profiles').select('is_admin, is_active, client_id').eq('id', user.id).maybeSingle()])
  if (mgr !== true || !me?.is_admin || me.is_active === false || me.client_id) return json({ error: 'Only Opsis CX admins can manage the QuickBooks connection.' }, 403)
  let b: any = {}; try { b = await req.json() } catch { /* */ }
  const ready = !!(env('QBO_CLIENT_ID') && env('QBO_CLIENT_SECRET'))
  try {
    if (b.action === 'status') {
      const { data: c, error } = await admin.from('qbo_connection').select('company_name, connected_at, last_ok_at, last_error').maybeSingle()
      if (error) throw new Error(error.message)
      return json({ ready, sandbox: env('QBO_ENV') === 'sandbox', connection: c || null })
    }
    if (b.action === 'start') {
      if (!ready) return json({ error: 'The Intuit keys haven’t been added yet.' }, 400)
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x => x.toString(16).padStart(2, '0')).join('')
      await admin.from('qbo_oauth_states').delete().lt('created_at', new Date(Date.now() - 3600_000).toISOString())
      const { error } = await admin.from('qbo_oauth_states').insert({ nonce, profile_id: user.id })
      if (error) throw new Error(error.message)
      return json({ url: (await endpoints()).auth + '?' + new URLSearchParams({ client_id: env('QBO_CLIENT_ID'), response_type: 'code', scope: 'com.intuit.quickbooks.accounting', redirect_uri: REDIRECT, state: nonce }) })
    }
    if (b.action === 'test') {
      try {
        const c = await live(); const name = await company(c.realm_id, c.access_token)
        await admin.from('qbo_connection').update({ company_name: name, last_ok_at: new Date().toISOString(), last_error: null }).eq('id', true)
        return json({ ok: true, company: name })
      } catch (e) {
        console.error('qbo-connect test', String(e))
        await admin.from('qbo_connection').update({ last_error: 'QuickBooks didn’t accept the connection. Connect again.' }).eq('id', true)
        return json({ error: 'QuickBooks didn’t accept the connection. Connect again.' }, 400)
      }
    }
    if (b.action === 'disconnect') {
      const { data: c } = await admin.from('qbo_connection').select('refresh_token').maybeSingle()
      if (c) await endpoints().then(e => send('revoke', e.revoke, { method: 'POST', headers: { Authorization: basic(), Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: c.refresh_token }) })).catch(() => {})
      const { error } = await admin.from('qbo_connection').delete().eq('id', true)
      if (error) throw new Error(error.message)
      return json({ ok: true })
    }
    return json({ error: 'Unknown action.' }, 400)
  } catch (e) { console.error('qbo-connect', b.action, String(e)); return json({ error: 'Something went wrong.' }, 500) }
})
