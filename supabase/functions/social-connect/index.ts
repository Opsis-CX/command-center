// social-connect — connect Facebook Pages (+ their linked Instagram Business accounts) to a Social brand.
// Deployed with verify_jwt=false: Facebook's OAuth redirect (GET ?code&state) carries no JWT, so the
// POST ops check the caller's JWT themselves (anyone with Social access, matching the social_* RLS).
// Secrets (env or integration_secrets): meta_app_id, meta_app_secret, optional meta_graph_version.
//
//   POST { op: 'start', brand_id, return_url }   -> { url }  (open it; Facebook asks which Pages to share)
//   GET  ?code=...&state=...                      -> saves Pages + Instagram accounts, redirects to return_url
//   POST { op: 'disconnect', account_id }         -> { ok }
//   POST { op: 'status' }                          -> { configured, redirect_uri }

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/social-connect`;
const SCOPES = [
  "pages_show_list", "pages_read_engagement", "pages_manage_posts", "business_management",
  "instagram_basic", "instagram_content_publish",
].join(",");

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function getSecret(k: string): Promise<string | null> {
  const env = Deno.env.get(k) || Deno.env.get(k.toUpperCase());
  if (env) return env;
  const { data } = await admin.from("integration_secrets").select("value").eq("key", k).maybeSingle();
  return data?.value ?? null;
}
const graphVersion = async () => (await getSecret("meta_graph_version")) || "v24.0";

// Anyone who can use the Social page (admins + people in social_users, via can_use_social()) can connect
// and disconnect accounts (2026-12-04, Becky: so Bre can link Opsis CX's pages).
async function requireSocial(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return null;
  const { data: ok } = await userClient.rpc("can_use_social");
  if (ok === true) return user.id;
  const { data: prof } = await admin.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  return prof?.is_admin ? user.id : null;
}

function safeReturn(u: string | null | undefined): string | null {
  try {
    const url = new URL(u || "");
    if (url.protocol === "https:" || url.hostname === "localhost") return url.toString();
  } catch { /* ignore */ }
  return null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
function page(title: string, rawMsg: string, back: string | null) {
  const msg = esc(rawMsg);
  const go = back ? `<p><a href="${esc(back)}">Back to Command Center</a></p><script>setTimeout(()=>location.href=${JSON.stringify(back)},2500)</script>` : "";
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
      `<body style="font-family:system-ui;max-width:520px;margin:60px auto;padding:0 20px;line-height:1.5"><h2>${title}</h2><p>${msg}</p>${go}</body>`,
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}

async function graph(path: string, params: Record<string, string>, method = "GET") {
  const v = await graphVersion();
  const url = new URL(`https://graph.facebook.com/${v}/${path.replace(/^\//, "")}`);
  let body: URLSearchParams | undefined;
  if (method === "GET") Object.entries(params).forEach(([k, val]) => url.searchParams.set(k, val));
  else body = new URLSearchParams(params);
  const r = await fetch(url, { method, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j?.error?.message || `Facebook returned ${r.status}`);
  return j;
}

async function handleCallback(url: URL) {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const fbErr = url.searchParams.get("error_description") || url.searchParams.get("error_message");
  const { data: st } = state
    ? await admin.from("social_oauth_states").select("*").eq("state", state).maybeSingle()
    : { data: null };
  const back = st?.return_url || null;
  if (state) await admin.from("social_oauth_states").delete().eq("state", state);
  if (fbErr) return page("Not connected", `Facebook said: ${fbErr}`, back);
  if (!code || !st) return page("Link expired", "That connect link is no longer valid. Go back and click Connect again.", back);
  if (Date.now() - new Date(st.created_at).getTime() > 20 * 60 * 1000) {
    return page("Link expired", "That took longer than 20 minutes. Go back and click Connect again.", back);
  }

  const appId = await getSecret("meta_app_id");
  const appSecret = await getSecret("meta_app_secret");
  if (!appId || !appSecret) return page("Not set up yet", "The Meta app ID and secret haven't been saved yet.", back);

  try {
    const short = await graph("oauth/access_token", { client_id: appId, client_secret: appSecret, redirect_uri: REDIRECT_URI, code });
    const long = await graph("oauth/access_token", {
      grant_type: "fb_exchange_token", client_id: appId, client_secret: appSecret, fb_exchange_token: short.access_token,
    });
    // Page tokens fetched with a long-lived user token don't expire.
    const pages = await graph("me/accounts", {
      access_token: long.access_token, limit: "100",
      fields: "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}",
    });
    let fb = 0, ig = 0;
    for (const p of pages.data || []) {
      const { data: acct, error } = await admin.from("social_accounts").upsert({
        brand_id: st.brand_id, network: "facebook", external_id: p.id, name: p.name,
        picture_url: p.picture?.data?.url || null, status: "active", last_error: null, connected_at: new Date().toISOString(),
      }, { onConflict: "brand_id,network,external_id" }).select("id").single();
      if (error) throw new Error(error.message);
      await admin.from("social_tokens").upsert({ account_id: acct.id, access_token: p.access_token, updated_at: new Date().toISOString() });
      fb++;
      const iga = p.instagram_business_account;
      if (iga?.id) {
        const { data: ia, error: e2 } = await admin.from("social_accounts").upsert({
          brand_id: st.brand_id, network: "instagram", external_id: iga.id, name: iga.name || iga.username,
          handle: iga.username ? `@${iga.username}` : null, picture_url: iga.profile_picture_url || null,
          status: "active", last_error: null, connected_at: new Date().toISOString(),
        }, { onConflict: "brand_id,network,external_id" }).select("id").single();
        if (e2) throw new Error(e2.message);
        await admin.from("social_tokens").upsert({ account_id: ia.id, access_token: p.access_token, updated_at: new Date().toISOString() });
        ig++;
      }
    }
    if (!fb) return page("No Pages found", "Facebook didn't share any Pages. Click Connect again and tick your Page when Facebook asks.", back);
    const sep = back && back.includes("?") ? "&" : "?";
    const dest = back ? `${back}${sep}connected=${fb + ig}` : null;
    if (dest) return Response.redirect(dest, 302);
    return page("Connected", `Connected ${fb} Facebook Page(s) and ${ig} Instagram account(s).`, null);
  } catch (e) {
    return page("Couldn't connect", String((e as Error).message || e), back);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  if (req.method === "GET") return handleCallback(url);

  const uid = await requireSocial(req);
  if (!uid) return json({ error: "You don't have access to Social." }, 403);
  const body = await req.json().catch(() => ({}));

  if (body.op === "status") {
    const configured = !!(await getSecret("meta_app_id")) && !!(await getSecret("meta_app_secret"));
    return json({ configured, redirect_uri: REDIRECT_URI });
  }

  if (body.op === "start") {
    const appId = await getSecret("meta_app_id");
    if (!appId || !(await getSecret("meta_app_secret"))) return json({ error: "Add the Meta app ID and secret first." }, 400);
    const { data: brand } = await admin.from("social_brands").select("id").eq("id", body.brand_id).maybeSingle();
    if (!brand) return json({ error: "Pick a brand first." }, 400);
    const state = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
    await admin.from("social_oauth_states").delete().lt("created_at", new Date(Date.now() - 86400000).toISOString());
    await admin.from("social_oauth_states").insert({ state, brand_id: brand.id, profile_id: uid, return_url: safeReturn(body.return_url) });
    const v = await graphVersion();
    const u = new URL(`https://www.facebook.com/${v}/dialog/oauth`);
    u.searchParams.set("client_id", appId);
    u.searchParams.set("redirect_uri", REDIRECT_URI);
    u.searchParams.set("state", state);
    u.searchParams.set("scope", SCOPES);
    u.searchParams.set("response_type", "code");
    return json({ url: u.toString() });
  }

  if (body.op === "disconnect") {
    await admin.from("social_tokens").delete().eq("account_id", body.account_id);
    const { error } = await admin.from("social_accounts").update({ status: "disconnected" }).eq("id", body.account_id);
    return error ? json({ error: error.message }, 400) : json({ ok: true });
  }

  return json({ error: "Unknown op." }, 400);
});
