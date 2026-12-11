// Supabase Edge Function: google-oauth-callback
// Google redirects the user here after they consent. We exchange the auth
// code for tokens and store them in calendar_accounts (multi-account: one row
// per connected Google account, keyed by owner_id+account_email), then redirect
// back to the app.
//
// Verify JWT OFF (Google calls this URL directly).
// Requires secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APP_URL.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const REDIRECT_URI = `${Deno.env.get('SUPABASE_URL')}/functions/v1/google-oauth-callback`

// Executive Desk (12/10): state "exec:<nonce>" = a Gmail + Calendar connection for an Executive Desk.
// Handled first and returned early, so the calendar flow below (state = user id) is unchanged.
async function execDeskCallback(code: string, nonce: string, appUrl: string): Promise<Response> {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const back = (deskId: string | null, ok: boolean, msg?: string, ret?: string | null) => {
    let dest: URL
    try { dest = new URL(ret || '') } catch { dest = new URL(new URL(appUrl || 'https://app.opsiscx.com').origin + '/exec-desk') }
    if (deskId) dest.searchParams.set('desk', deskId)
    dest.searchParams.set('tab', 'settings')
    dest.searchParams.set('google', ok ? 'connected' : 'error')
    if (msg) dest.searchParams.set('msg', msg.slice(0, 200))
    return Response.redirect(dest.toString(), 302)
  }
  const { data: st } = await admin.from('exec_oauth_states').select('*').eq('nonce', nonce).maybeSingle()
  if (!st || Date.now() - new Date(st.created_at).getTime() > 30 * 60 * 1000) return back(st?.desk_id ?? null, false, 'Link expired — try Connect again')
  await admin.from('exec_oauth_states').delete().eq('nonce', nonce)
  const ret = st.label && /^https:\/\/([a-z0-9-]+\.opsiscx\.com|[a-z0-9-]+\.vercel\.app)\//.test(st.label) ? st.label : null
  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: Deno.env.get('GOOGLE_CLIENT_ID')!, client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' }),
  })
  const tokens = await tokenResp.json()
  if (!tokenResp.ok) return back(st.desk_id, false, tokens.error || 'token exchange failed', ret)
  let email = ''
  try { const ui = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` } }); email = (await ui.json()).email || '' } catch { /* ignore */ }
  // keep settings chosen earlier (inbox role, calendars) when an inbox is reconnected
  const { data: prev } = await admin.from('exec_connections').select('config').eq('desk_id', st.desk_id).eq('provider', 'google').eq('account_label', email || 'Google account').maybeSingle()
  const { data: conn, error } = await admin.from('exec_connections').upsert({
    desk_id: st.desk_id, provider: 'google', account_label: email || 'Google account', status: 'connected',
    connected_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString(),
    config: { calendars: ['primary'], ...(prev?.config || {}), inbox_name: email.split('@')[1] ? email : 'Inbox' },
  }, { onConflict: 'desk_id,provider,account_label' }).select('id').single()
  if (error) return back(st.desk_id, false, error.message, ret)
  const { data: old } = await admin.from('exec_secrets').select('secret').eq('connection_id', conn.id).maybeSingle()
  await admin.from('exec_secrets').upsert({ connection_id: conn.id, updated_at: new Date().toISOString(), secret: {
    access_token: tokens.access_token, refresh_token: tokens.refresh_token || old?.secret?.refresh_token || null,
    expires_at: new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString(), scope: tokens.scope || null } })
  return back(st.desk_id, true, email, ret)
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state') // the user's id
  const appUrl = Deno.env.get('APP_URL') || ''

  const done = (ok: boolean, msg?: string) => {
    const dest = new URL(appUrl || 'https://example.com')
    dest.searchParams.set('gcal', ok ? 'connected' : 'error')
    if (msg) dest.searchParams.set('gcal_msg', msg)
    return Response.redirect(dest.toString(), 302)
  }

  // Executive Desk connection (state = "exec:<nonce>") — see execDeskCallback above.
  if (state && state.startsWith('exec:')) {
    if (!code) {
      const dest = new URL(new URL(appUrl || 'https://app.opsiscx.com').origin + '/exec-desk')
      dest.searchParams.set('tab', 'settings'); dest.searchParams.set('google', 'error'); dest.searchParams.set('msg', url.searchParams.get('error') || 'Google sign-in was cancelled')
      return Response.redirect(dest.toString(), 302)
    }
    try { return await execDeskCallback(code, state.slice(5), appUrl) } catch (err) { return done(false, String(err)) }
  }

  try {
    if (!code || !state) return done(false, 'missing code/state')

    const clientId = Deno.env.get('GOOGLE_CLIENT_ID')!
    const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')!

    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: clientId, client_secret: clientSecret,
        redirect_uri: REDIRECT_URI, grant_type: 'authorization_code',
      }),
    })
    const tokens = await tokenResp.json()
    if (!tokenResp.ok) return done(false, tokens.error || 'token exchange failed')

    // Which Google account consented?
    let googleEmail: string | null = null
    try {
      const ui = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      })
      const uj = await ui.json()
      googleEmail = uj.email || null
    } catch { /* non-fatal */ }
    const accountEmail = googleEmail || `google-${state}`

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )
    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString()

    // First google account for this owner becomes the default (push/write target).
    const { data: existingDefault } = await supabase.from('calendar_accounts')
      .select('id').eq('owner_id', state).eq('provider', 'google').eq('is_default', true).maybeSingle()
    const makeDefault = !existingDefault

    await supabase.from('calendar_accounts').upsert({
      owner_id: state,
      provider: 'google',
      account_email: accountEmail,
      access_token: tokens.access_token,
      // Google only returns a refresh_token on first consent; keep existing if absent.
      ...(tokens.refresh_token ? { refresh_token: tokens.refresh_token } : {}),
      expires_at: expiresAt,
      scope: tokens.scope || null,
      sync_enabled: true,
      ...(makeDefault ? { is_default: true } : {}),
      last_error: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'owner_id,provider,account_email' })

    // Keep the legacy single-account table in sync for the primary account only,
    // so any not-yet-migrated code path keeps working during the transition.
    if (makeDefault) {
      await supabase.from('google_calendar_tokens').upsert({
        owner_id: state,
        access_token: tokens.access_token,
        ...(tokens.refresh_token ? { refresh_token: tokens.refresh_token } : {}),
        expires_at: expiresAt,
        google_email: googleEmail,
        scope: tokens.scope || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'owner_id' })
    }

    return done(true)
  } catch (err) {
    return done(false, String(err))
  }
})
