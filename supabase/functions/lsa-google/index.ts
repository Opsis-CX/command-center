// lsa-google — Google Local Services Ads message leads ⇄ Command Center LSA Chat tracker (12/14/2026, Rob #75).
//
// Pulls every MESSAGE lead and its messages from each brand's LSA account (Google Ads API, read-only report
// resources local_services_lead + local_services_lead_conversation) into lsa_leads / lsa_google_messages, and sends
// CSR replies back with LocalServicesLeadService.AppendLeadConversation (only once an admin turns replies on, after a
// test shows the customer receives them).
//
// What has to be in place (shown on the "Google connection" panel):
//   1. Google Ads developer token (from a manager account's API Center; Google approves Basic access)
//   2. The manager (MCC) account ID that every brand's LSA account is linked under
//   3. A Google sign-in (OAuth, adwords scope) by someone with access to that manager account
//      — redirect URI https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/lsa-google must be on the OAuth client
//   4. Each brand mapped to its LSA account (customer ID)
// Secrets: integration_secrets lsa_google_developer_token, lsa_google_login_customer_id, lsa_google_refresh_token,
// lsa_google_account_email, lsa_google_replies ('on'|'off'). OAuth client = GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET env.
//
// Auth (verify_jwt = false): GET ?code&state = Google's OAuth redirect (state checked against lsa_oauth_states).
//   POST from the app: Bearer user JWT. Admin (is_admin) for setup ops; any internal user for reply/mark_read.
//   POST from pg_cron: x-callqa-secret, op sync.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") || "";
const db = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const API = "https://googleads.googleapis.com/v26";
const SELF = `${SB_URL}/functions/v1/lsa-google`;
const CID = Deno.env.get("GOOGLE_CLIENT_ID") || "";
const CSECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") || "";
const APP = "https://app.opsiscx.com";

class HttpErr extends Error { constructor(public status: number, msg: string) { super(msg); } }
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json", ...cors } });
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

async function secrets(): Promise<Record<string, string>> {
  const { data } = await db.from("integration_secrets").select("key, value").in("key", ["lsa_google_developer_token", "lsa_google_login_customer_id", "lsa_google_refresh_token", "lsa_google_account_email", "lsa_google_replies", "callqa_webhook_secret"]);
  return Object.fromEntries((data || []).map((r: any) => [r.key, r.value || ""]));
}
async function putSecret(key: string, value: string) {
  const { error } = await db.from("integration_secrets").upsert({ key, value }, { onConflict: "key" });
  if (error) throw new HttpErr(500, error.message);
}

// ---------- Google auth + API ----------
let tokenCache: { t: string; exp: number } | null = null;
async function accessToken(S: Record<string, string>) {
  if (tokenCache && tokenCache.exp > Date.now() + 60000) return tokenCache.t;
  if (!S.lsa_google_refresh_token) throw new HttpErr(400, "Google isn't signed in yet (step 3).");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CID, client_secret: CSECRET, refresh_token: S.lsa_google_refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!r.ok) throw new HttpErr(400, "Google sign-in expired or was removed — sign in again (" + (j.error_description || j.error || r.status) + ")");
  tokenCache = { t: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000 };
  return tokenCache.t;
}
async function gads(S: Record<string, string>, path: string, body?: unknown, method = "POST") {
  if (!S.lsa_google_developer_token) throw new HttpErr(400, "Add the Google Ads developer token first (step 1).");
  const h: Record<string, string> = { Authorization: `Bearer ${await accessToken(S)}`, "developer-token": S.lsa_google_developer_token, "content-type": "application/json" };
  if (S.lsa_google_login_customer_id) h["login-customer-id"] = digits(S.lsa_google_login_customer_id);
  const r = await fetch(`${API}/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j: any = {}; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 300) }; }
  if (!r.ok) {
    const e = j?.error; const det = e?.details?.[0]?.errors?.[0];
    throw new HttpErr(r.status === 401 || r.status === 403 ? 400 : 502, (det?.message || e?.message || `Google Ads API ${r.status}`) + (det?.errorCode ? ` (${Object.values(det.errorCode).join(", ")})` : ""));
  }
  return j;
}
async function search(S: Record<string, string>, cid: string, query: string) {
  const out: any[] = []; let pageToken: string | undefined;
  for (let i = 0; i < 20; i++) {
    const j = await gads(S, `customers/${digits(cid)}/googleAds:search`, { query, ...(pageToken ? { pageToken } : {}) });
    out.push(...(j.results || [])); pageToken = j.nextPageToken; if (!pageToken) break;
  }
  return out;
}

// Google dates are "YYYY-MM-DD HH:MM:SS" in the account's time zone.
function tzOffsetMin(tz: string, at: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at.getTime()) / 60000;
}
function fromGoogle(s: string, tz: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s || ""); if (!m) return null;
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return new Date(naive - tzOffsetMin(tz, new Date(naive)) * 60000);
}
function toGoogle(d: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
const nyDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);

// ---------- sync ----------
async function syncAccount(S: Record<string, string>, a: any) {
  const tz = a.time_zone || "America/Chicago";
  // look back 3 days on the first run, otherwise from the last sync minus an hour (Google can post late)
  const since = new Date(a.last_sync_at ? new Date(a.last_sync_at).getTime() - 3600000 : Date.now() - 3 * 86400000);
  const s = toGoogle(since, tz);
  const leads = await search(S, a.customer_id, `SELECT local_services_lead.resource_name, local_services_lead.id, local_services_lead.lead_type, local_services_lead.lead_status, local_services_lead.creation_date_time, local_services_lead.contact_details FROM local_services_lead WHERE local_services_lead.lead_type = 'MESSAGE' AND local_services_lead.creation_date_time >= '${s}'`);
  let added = 0, msgs = 0;
  for (const r of leads) {
    const L = r.localServicesLead || {}; const cd = L.contactDetails || {};
    const created = fromGoogle(L.creationDateTime, tz) || new Date();
    const { data: ex } = await db.from("lsa_leads").select("id, google_lead_status").eq("google_lead_id", String(L.id)).maybeSingle();
    if (!ex) {
      const { error } = await db.from("lsa_leads").insert({ source: "google", google_lead_id: String(L.id), google_customer_id: digits(a.customer_id), google_lead_status: L.leadStatus || null,
        google_created_at: created.toISOString(), brand: a.brand, lead_name: cd.consumerName || null, phone: cd.phoneNumber || null, lead_date: nyDate(created),
        lsa_link: "https://ads.google.com/localservices/leads", notes: null, unread: true });
      if (!error) added++; else console.error("insert lead", L.id, error.message);
    } else if (ex.google_lead_status !== L.leadStatus) {
      await db.from("lsa_leads").update({ google_lead_status: L.leadStatus || null }).eq("id", ex.id);
    }
  }
  // messages on any of our Google leads for this account since the window
  const conv = await search(S, a.customer_id, `SELECT local_services_lead_conversation.id, local_services_lead_conversation.lead, local_services_lead_conversation.conversation_channel, local_services_lead_conversation.participant_type, local_services_lead_conversation.event_date_time, local_services_lead_conversation.message_details.text, local_services_lead_conversation.message_details.attachment_urls FROM local_services_lead_conversation WHERE local_services_lead_conversation.event_date_time >= '${s}' AND local_services_lead_conversation.conversation_channel IN ('MESSAGE', 'SMS', 'EMAIL')`);
  for (const r of conv) {
    const C = r.localServicesLeadConversation || {};
    const leadId = String(C.lead || "").split("/").pop();
    const { data: lead } = await db.from("lsa_leads").select("id, last_message_at").eq("google_lead_id", leadId).maybeSingle();
    if (!lead) continue;   // not a message lead we track
    const at = fromGoogle(C.eventDateTime, tz) || new Date();
    const { data: ins, error } = await db.from("lsa_google_messages").upsert({ lsa_lead_id: lead.id, google_conversation_id: String(C.id), channel: C.conversationChannel || null,
      participant: C.participantType || null, text: C.messageDetails?.text || null, attachments: C.messageDetails?.attachmentUrls || null, at: at.toISOString() },
      { onConflict: "google_conversation_id", ignoreDuplicates: true }).select("id");
    if (error) { console.error("msg", C.id, error.message); continue; }
    if (ins?.length) {
      msgs++;
      if (!lead.last_message_at || new Date(lead.last_message_at) <= at) {
        await db.from("lsa_leads").update({ last_message_at: at.toISOString(), last_message_from: C.participantType || null, unread: C.participantType === "CONSUMER" }).eq("id", lead.id);
      }
    }
  }
  return { added, msgs };
}
async function sync() {
  const S = await secrets();
  const { data: accts } = await db.from("lsa_google_accounts").select("*").eq("enabled", true);
  const out: any[] = [];
  for (const a of accts || []) {
    try {
      const startedAt = new Date().toISOString();
      const r = await syncAccount(S, a);
      await db.from("lsa_google_accounts").update({ last_sync_at: startedAt, last_error: null }).eq("brand", a.brand);
      out.push({ brand: a.brand, ...r });
    } catch (e) {
      await db.from("lsa_google_accounts").update({ last_error: String((e as Error).message).slice(0, 500) }).eq("brand", a.brand);
      out.push({ brand: a.brand, error: String((e as Error).message) });
    }
  }
  return { ok: true, accounts: out };
}

// ---------- setup ----------
async function status() {
  const S = await secrets();
  const { data: accts } = await db.from("lsa_google_accounts").select("*").order("brand");
  return {
    oauth_client: !!(CID && CSECRET), redirect_uri: SELF,
    developer_token: !!S.lsa_google_developer_token, manager_id: S.lsa_google_login_customer_id || "",
    signed_in_as: S.lsa_google_refresh_token ? (S.lsa_google_account_email || "a Google account") : "",
    replies: S.lsa_google_replies === "on", accounts: accts || [],
  };
}
async function listCustomers() {
  const S = await secrets();
  const mgr = digits(S.lsa_google_login_customer_id);
  if (!mgr) throw new HttpErr(400, "Add the manager account ID first (step 2).");
  const rows = await search(S, mgr, "SELECT customer_client.id, customer_client.descriptive_name, customer_client.time_zone, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.level <= 2");
  return { customers: rows.map((r: any) => r.customerClient).filter((c: any) => c && !c.manager).map((c: any) => ({ id: String(c.id), name: c.descriptiveName || "", time_zone: c.timeZone || "", status: c.status })) };
}
async function oauthStart(uid: string, ret: string) {
  if (!CID) throw new HttpErr(400, "The Google OAuth client isn't set on the server.");
  const nonce = crypto.randomUUID();
  await db.from("lsa_oauth_states").insert({ nonce, created_by: uid, return_to: /^https:\/\/([a-z0-9-]+\.opsiscx\.com|[a-z0-9-]+\.vercel\.app)\//.test(ret) ? ret : null });
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({ client_id: CID, redirect_uri: SELF, response_type: "code", access_type: "offline", prompt: "consent", include_granted_scopes: "true",
    scope: "https://www.googleapis.com/auth/adwords openid email", state: nonce }).toString();
  return { url: u.toString() };
}
async function oauthCallback(url: URL) {
  const code = url.searchParams.get("code"), nonce = url.searchParams.get("state") || "", gErr = url.searchParams.get("error");
  const { data: st } = await db.from("lsa_oauth_states").select("*").eq("nonce", nonce).maybeSingle();
  const back = (ok: boolean, msg = "") => { const d = new URL(st?.return_to || `${APP}/chat`); d.searchParams.set("lsa_google", ok ? "connected" : "error"); if (msg) d.searchParams.set("msg", msg.slice(0, 200)); return Response.redirect(d.toString(), 302); };
  if (!st || Date.now() - new Date(st.created_at).getTime() > 30 * 60000) return back(false, "Link expired. Click Sign in with Google again.");
  await db.from("lsa_oauth_states").delete().eq("nonce", nonce);
  if (gErr || !code) return back(false, gErr || "No code from Google");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: CID, client_secret: CSECRET, redirect_uri: SELF, grant_type: "authorization_code" }) });
  const t = await r.json();
  if (!r.ok) return back(false, t.error_description || t.error || "Token exchange failed");
  if (!t.refresh_token) return back(false, "Google didn't return a long-lived token. Remove Opsis from your Google account's third-party access and try again.");
  let email = ""; try { const ui = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", { headers: { Authorization: `Bearer ${t.access_token}` } }); email = (await ui.json()).email || ""; } catch { /* ignore */ }
  await putSecret("lsa_google_refresh_token", t.refresh_token);
  await putSecret("lsa_google_account_email", email);
  tokenCache = null;
  return back(true);
}

// ---------- reply ----------
async function reply(p: any, uid: string) {
  const S = await secrets();
  if (S.lsa_google_replies !== "on") throw new HttpErr(400, "Replies from Command Center are off. Reply in Google's LSA inbox, or ask an admin to turn them on.");
  const text = String(p?.text || "").trim().slice(0, 2000);
  if (!text) throw new HttpErr(400, "Type a reply first.");
  const { data: lead } = await db.from("lsa_leads").select("id, google_lead_id, google_customer_id").eq("id", String(p?.lead_id || "")).maybeSingle();
  if (!lead?.google_lead_id) throw new HttpErr(400, "This lead didn't come from Google, so there's nothing to reply to here.");
  const cid = digits(lead.google_customer_id);
  const j = await gads(S, `customers/${cid}/localServices:appendLeadConversation`, { conversations: [{ localServicesLead: `customers/${cid}/localServicesLeads/${lead.google_lead_id}`, text }] });
  const res = j?.responses?.[0];
  if (res?.partialFailureError) throw new HttpErr(502, res.partialFailureError.message || "Google didn't accept the reply");
  const convName = String(res?.conversationResourceName || "");
  const now = new Date().toISOString();
  await db.from("lsa_google_messages").insert({ lsa_lead_id: lead.id, google_conversation_id: convName.split("/").pop() || null, channel: "MESSAGE", participant: "ADVERTISER", text, at: now, sent_by: uid });
  await db.from("lsa_leads").update({ last_message_at: now, last_message_from: "ADVERTISER", unread: false, last_contacted_at: now }).eq("id", lead.id);
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  const url = new URL(req.url);
  try {
    if (req.method === "GET") {
      if (url.searchParams.has("state")) return await oauthCallback(url);
      return json({ error: "Method not allowed" }, 405);
    }
    const p = await req.json().catch(() => ({}));
    const action = String(p?.action || "");
    const S0 = await secrets();
    if (req.headers.get("x-callqa-secret") && req.headers.get("x-callqa-secret") === S0.callqa_webhook_secret) {
      if (action === "sync") return json(await sync());
      throw new HttpErr(400, "Unknown action");
    }
    const auth = req.headers.get("authorization") || "";
    if (!auth.startsWith("Bearer ")) throw new HttpErr(401, "Sign in");
    const userDb = createClient(SB_URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await userDb.auth.getUser();
    if (!u?.user) throw new HttpErr(401, "Sign in");
    const { data: portal } = await userDb.rpc("is_portal_client");
    if (portal) throw new HttpErr(403, "Not allowed");
    const { data: admin } = await userDb.rpc("is_admin");
    const needAdmin = () => { if (!admin) throw new HttpErr(403, "Only admins can change the Google connection."); };
    switch (action) {
      case "status": return json({ ...(await status()), is_admin: !!admin });
      case "mark_read": await db.from("lsa_leads").update({ unread: false }).eq("id", String(p?.lead_id || "")); return json({ ok: true });
      case "reply": return json(await reply(p, u.user.id));
      case "save_settings": {
        needAdmin();
        if (typeof p.developer_token === "string" && p.developer_token.trim()) await putSecret("lsa_google_developer_token", p.developer_token.trim());
        if (typeof p.manager_id === "string") await putSecret("lsa_google_login_customer_id", digits(p.manager_id));
        if (typeof p.replies === "boolean") await putSecret("lsa_google_replies", p.replies ? "on" : "off");
        return json(await status());
      }
      case "oauth_start": needAdmin(); return json(await oauthStart(u.user.id, String(p?.return_to || "")));
      case "disconnect": needAdmin(); await putSecret("lsa_google_refresh_token", ""); await putSecret("lsa_google_account_email", ""); tokenCache = null; return json(await status());
      case "customers": needAdmin(); return json(await listCustomers());
      case "save_account": {
        needAdmin();
        const brand = String(p?.brand || "").trim(); const cid = digits(p?.customer_id);
        if (!brand) throw new HttpErr(400, "Pick a brand");
        if (!cid) { await db.from("lsa_google_accounts").delete().eq("brand", brand); return json(await status()); }
        const { error } = await db.from("lsa_google_accounts").upsert({ brand, customer_id: cid, account_name: p?.account_name || null, time_zone: p?.time_zone || null, enabled: p?.enabled !== false, updated_by: u.user.id, updated_at: new Date().toISOString() });
        if (error) throw new HttpErr(500, error.message);
        return json(await status());
      }
      case "sync": needAdmin(); return json(await sync());
      default: throw new HttpErr(400, "Unknown action");
    }
  } catch (e) {
    const st = e instanceof HttpErr ? e.status : 500;
    if (st === 500) console.error(e);
    return json({ error: (e as Error).message }, st);
  }
});
