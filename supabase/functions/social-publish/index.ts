// social-publish — publishes queued social posts to Facebook Pages and Instagram Business accounts.
// Deployed with verify_jwt=false. Two callers:
//   * pg_cron every 5 min (header x-cron-secret = integration_secrets.social_cron_secret) -> publishes due posts
//   * an admin from the Social page: POST { op: 'publish_now', post_id } with their JWT
// Each post records a per-account result in social_posts.results; status ends as published / partial / failed.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function getSecret(k: string): Promise<string | null> {
  const env = Deno.env.get(k) || Deno.env.get(k.toUpperCase());
  if (env) return env;
  const { data } = await admin.from("integration_secrets").select("value").eq("key", k).maybeSingle();
  return data?.value ?? null;
}
let GV = "v24.0";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function graph(path: string, params: Record<string, string>, method = "POST") {
  const url = new URL(`https://graph.facebook.com/${GV}/${path.replace(/^\//, "")}`);
  let body: URLSearchParams | undefined;
  if (method === "GET") Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  else body = new URLSearchParams(params);
  const r = await fetch(url, { method, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j?.error;
    throw new Error(e ? `${e.message}${e.error_user_msg ? ` (${e.error_user_msg})` : ""}` : `Facebook returned ${r.status}`);
  }
  return j;
}

async function postFacebook(pageId: string, token: string, caption: string, images: string[], link: string | null) {
  const message = link && images.length ? `${caption}\n\n${link}`.trim() : caption;
  if (!images.length) {
    const p: Record<string, string> = { message, access_token: token };
    if (link) p.link = link;
    const r = await graph(`${pageId}/feed`, p);
    return { id: r.id, url: `https://www.facebook.com/${r.id}` };
  }
  if (images.length === 1) {
    const r = await graph(`${pageId}/photos`, { url: images[0], message, access_token: token });
    const id = r.post_id || r.id;
    return { id, url: `https://www.facebook.com/${id}` };
  }
  const ids: string[] = [];
  for (const img of images.slice(0, 10)) {
    const r = await graph(`${pageId}/photos`, { url: img, published: "false", access_token: token });
    ids.push(r.id);
  }
  const p: Record<string, string> = { message, access_token: token };
  ids.forEach((id, i) => (p[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
  const r = await graph(`${pageId}/feed`, p);
  return { id: r.id, url: `https://www.facebook.com/${r.id}` };
}

async function waitReady(containerId: string, token: string) {
  for (let i = 0; i < 20; i++) {
    const s = await graph(containerId, { fields: "status_code,status", access_token: token }, "GET");
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`Instagram couldn't process the image (${s.status || s.status_code}).`);
    await sleep(1500);
  }
  throw new Error("Instagram took too long to process the image. Try again.");
}

async function postInstagram(igId: string, token: string, caption: string, images: string[]) {
  if (!images.length) throw new Error("Instagram posts need at least one image.");
  let creation: string;
  if (images.length === 1) {
    const c = await graph(`${igId}/media`, { image_url: images[0], caption, access_token: token });
    creation = c.id;
  } else {
    const kids: string[] = [];
    for (const img of images.slice(0, 10)) {
      const c = await graph(`${igId}/media`, { image_url: img, is_carousel_item: "true", access_token: token });
      kids.push(c.id);
    }
    for (const k of kids) await waitReady(k, token);
    const c = await graph(`${igId}/media`, { media_type: "CAROUSEL", children: kids.join(","), caption, access_token: token });
    creation = c.id;
  }
  await waitReady(creation, token);
  const r = await graph(`${igId}/media_publish`, { creation_id: creation, access_token: token });
  let url: string | null = null;
  try { url = (await graph(r.id, { fields: "permalink", access_token: token }, "GET")).permalink || null; } catch { /* optional */ }
  return { id: r.id, url };
}

// deno-lint-ignore no-explicit-any
async function publishPost(post: any) {
  const results: Record<string, unknown> = { ...(post.results || {}) };
  const { data: accounts } = await admin.from("social_accounts").select("*").in("id", post.account_ids || []);
  let ok = 0, bad = 0;
  for (const a of accounts || []) {
    // deno-lint-ignore no-explicit-any
    if ((results[a.id] as any)?.ok) { ok++; continue; } // retry only the ones that failed
    try {
      const { data: tok } = await admin.from("social_tokens").select("access_token").eq("account_id", a.id).maybeSingle();
      if (!tok || a.status === "disconnected") throw new Error("This account isn't connected. Reconnect it on the Social page.");
      const res = a.network === "facebook"
        ? await postFacebook(a.external_id, tok.access_token, post.caption || "", post.image_urls || [], post.link_url)
        : await postInstagram(a.external_id, tok.access_token, post.caption || "", post.image_urls || []);
      results[a.id] = { ok: true, ...res, at: new Date().toISOString() };
      ok++;
    } catch (e) {
      const msg = String((e as Error).message || e);
      results[a.id] = { ok: false, error: msg, at: new Date().toISOString() };
      if (/session|token|permission|OAuth/i.test(msg)) await admin.from("social_accounts").update({ status: "error", last_error: msg }).eq("id", a.id);
      bad++;
    }
  }
  const missing = (post.account_ids || []).length - (accounts || []).length;
  if (missing > 0) bad += missing;
  const status = ok && !bad ? "published" : ok ? "partial" : "failed";
  await admin.from("social_posts").update({
    status, results, error: bad ? `${bad} account(s) failed` : null,
    published_at: ok ? new Date().toISOString() : null,
  }).eq("id", post.id);
  return { id: post.id, status };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  GV = (await getSecret("meta_graph_version")) || "v24.0";
  const body = await req.json().catch(() => ({}));

  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    const want = await getSecret("social_cron_secret");
    if (!want || cron !== want) return json({ error: "Bad secret." }, 401);
    const { data: due, error } = await admin.rpc("social_claim_due", { max_rows: 10 });
    if (error) return json({ error: error.message }, 500);
    const out = [];
    for (const p of due || []) out.push(await publishPost(p));
    return json({ published: out });
  }

  // Admin "Post now" / "Retry"
  const auth = req.headers.get("Authorization") || "";
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await userClient.auth.getUser();
  const { data: allowed } = user ? await userClient.rpc("can_use_social") : { data: false }; // admins + social_users
  if (!user || !allowed) return json({ error: "You don't have access to Social." }, 403);
  if (body.op !== "publish_now" || !body.post_id) return json({ error: "Unknown op." }, 400);

  // Claim it (only if it isn't already being published) so a double-click can't double-post.
  const { data: claimed } = await admin.from("social_posts").update({ status: "publishing" })
    .eq("id", body.post_id).in("status", ["draft", "scheduled", "failed", "partial"]).select("*");
  if (!claimed?.length) return json({ error: "That post is already publishing or done." }, 409);
  return json(await publishPost(claimed[0]));
});
