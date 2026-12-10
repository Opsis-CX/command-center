// exec-desk — Executive Desk connections + sync (Becky 12/10).
// verify_jwt = false: the cron call carries x-cron-secret instead of a JWT; every other op checks the caller's JWT
// and desk access itself (_exec_ok via the caller's own client, so RLS rules apply).
//
//   POST { op:'google_start', desk_id, return_url }        -> { url }  Gmail + Calendar consent (google-oauth-callback finishes it)
//   POST { op:'save_key', desk_id, provider, label, fields } -> saves an API key connection (Planning Center, Ticket Tailor, Expensify…) and tests it
//   POST { op:'save_config', connection_id, config }       -> non-secret settings (e.g. social brand)
//   POST { op:'test', connection_id }                     -> { ok, detail }
//   POST { op:'disconnect', connection_id }
//   POST { op:'sync', desk_id }                           -> pulls everything connected for that desk
//   POST { op:'draft', email_id }                         -> AI reply draft (saved on the email; nothing is sent)
//   POST { op:'gmail_draft', email_id, body }             -> puts the reply in Gmail Drafts (never sends)
//   POST { op:'receipt_file', receipt_id }                -> { name, mime, base64 } receipt attachment from Gmail
//   POST { op:'cron' }  (x-cron-secret)                   -> sync every desk that has a connection
// Secrets: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (env, shared with google-oauth-callback), anthropic_api_key + exec_cron_secret (integration_secrets).

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const GOOGLE_REDIRECT = `${SUPABASE_URL}/functions/v1/google-oauth-callback`;
const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
].join(" ");

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function getSecret(k: string): Promise<string | null> {
  const env = Deno.env.get(k) || Deno.env.get(k.toUpperCase());
  if (env) return env;
  const { data } = await admin.from("integration_secrets").select("value").eq("key", k).maybeSingle();
  return data?.value ?? null;
}

async function caller(req: Request): Promise<{ uid: string; db: SupabaseClient } | null> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const db = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await db.auth.getUser();
  return user ? { uid: user.id, db } : null;
}
async function deskOk(db: SupabaseClient, desk: string, manage: boolean) {
  const { data } = await db.rpc("_exec_ok", { p_desk: desk, p_manage: manage });
  return data === true;
}
async function connRow(id: string) {
  const { data } = await admin.from("exec_connections").select("*").eq("id", id).maybeSingle();
  return data;
}
async function secretOf(id: string): Promise<Record<string, any>> {
  const { data } = await admin.from("exec_secrets").select("secret").eq("connection_id", id).maybeSingle();
  return (data?.secret as Record<string, any>) || {};
}
const mark = (id: string, patch: Record<string, unknown>) =>
  admin.from("exec_connections").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);

// ── Google ──────────────────────────────────────────────────
async function googleToken(connId: string): Promise<string> {
  const s = await secretOf(connId);
  if (s.access_token && s.expires_at && new Date(s.expires_at).getTime() > Date.now() + 60_000) return s.access_token;
  if (!s.refresh_token) throw new Error("Google needs to be reconnected (no refresh token).");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
      refresh_token: s.refresh_token, grant_type: "refresh_token" }),
  });
  const t = await r.json();
  if (!r.ok) throw new Error("Google sign-in expired — reconnect (" + (t.error || r.status) + ")");
  const next = { ...s, access_token: t.access_token, expires_at: new Date(Date.now() + (t.expires_in || 3600) * 1000).toISOString() };
  await admin.from("exec_secrets").upsert({ connection_id: connId, secret: next, updated_at: new Date().toISOString() });
  return t.access_token;
}
async function gget(tok: string, url: string) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${tok}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Google ${r.status}`);
  return j;
}
const hdr = (m: any, n: string) => (m.payload?.headers || []).find((h: any) => h.name.toLowerCase() === n.toLowerCase())?.value || "";
function parseFrom(v: string) {
  const m = v.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>/);
  return m ? { name: m[1].trim() || m[2], email: m[2].trim().toLowerCase() } : { name: v, email: v.trim().toLowerCase() };
}
function findAttachment(part: any): { name: string; id: string; mime: string } | null {
  if (!part) return null;
  if (part.filename && part.body?.attachmentId) return { name: part.filename, id: part.body.attachmentId, mime: part.mimeType };
  for (const p of part.parts || []) { const f = findAttachment(p); if (f) return f; }
  return null;
}

// ── AI triage (Claude) ──────────────────────────────────────
async function claude(system: string, user: string, max = 2500): Promise<string> {
  const key = await getSecret("anthropic_api_key");
  if (!key) throw new Error("anthropic_api_key missing");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-haiku-4-5", max_tokens: max, system, messages: [{ role: "user", content: user }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "AI error");
  return (j.content || []).map((c: any) => c.text || "").join("");
}
function jsonFrom(t: string): any {
  const s = t.indexOf("["), o = t.indexOf("{");
  const start = s >= 0 && (o < 0 || s < o) ? s : o;
  const end = Math.max(t.lastIndexOf("]"), t.lastIndexOf("}"));
  return JSON.parse(t.slice(start, end + 1));
}

async function triage(desk: any, items: any[]) {
  if (!items.length) return [];
  const rules = desk.triage_rules || {};
  const sys = `You triage the inbox of ${desk.exec_name} (${desk.title || ""}, ${desk.org_name || ""}) for their executive assistant.
For each email return: id, triage (urgent | decision | needs_action | fyi | low), reason (max 12 words), kind (travel | receipt | meeting_request | speaking | book | other),
receipt (if kind=receipt: {vendor, amount (number), date YYYY-MM-DD, category}) else null,
travel (if kind=travel: {type: flight|hotel|car|ride|other, vendor, confirmation, start ISO, end ISO or null, from, to, place}) else null.
urgent = needs ${desk.exec_name} today; decision = waiting on their yes/no; needs_action = the assistant should do something; fyi = read only; low = promos/newsletters/receipts.
VIP senders (never low): ${(rules.vip || []).join(", ") || "none"}. Urgent words: ${(rules.urgent_words || []).join(", ") || "none"}. Ignore/low: ${(rules.ignore || []).join(", ") || "none"}.
Extra rules: ${rules.notes || "none"}. Travel senders: ${(desk.travel_senders || []).join(", ")}. Receipt words: ${(desk.receipt_words || []).join(", ")}.
Reply with a JSON array only.`;
  const user = JSON.stringify(items.map((m) => ({ id: m.id, from: m.from, subject: m.subject, date: m.date, snippet: m.snippet })));
  try { return jsonFrom(await claude(sys, user, 4000)); } catch { return items.map((m) => ({ id: m.id, triage: "fyi", reason: "Not triaged (AI unavailable)", kind: "other" })); }
}

async function syncGoogle(desk: any, conn: any) {
  const tok = await googleToken(conn.id);
  const inbox = conn.config?.inbox_name || conn.account_label;
  // Gmail — inbox, last 3 days
  const list = await gget(tok, "https://gmail.googleapis.com/gmail/v1/users/me/messages?q=" + encodeURIComponent("in:inbox newer_than:3d") + "&maxResults=40");
  const ids: string[] = (list.messages || []).map((m: any) => m.id);
  const { data: have } = await admin.from("exec_emails").select("gmail_id").eq("desk_id", desk.id).in("gmail_id", ids.length ? ids : ["-"]);
  const known = new Set((have || []).map((r: any) => r.gmail_id));
  const fresh: any[] = [];
  for (const id of ids.filter((i) => !known.has(i)).slice(0, 25)) {
    const m = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
    const f = parseFrom(hdr(m, "From"));
    fresh.push({ id, thread: m.threadId, from: `${f.name} <${f.email}>`, fromName: f.name, fromEmail: f.email, subject: hdr(m, "Subject"),
      snippet: (m.snippet || "").slice(0, 300), date: new Date(Number(m.internalDate)).toISOString() });
  }
  const tri = await triage(desk, fresh);
  const byId = new Map(tri.map((t: any) => [t.id, t]));
  let added = 0;
  for (const m of fresh) {
    const t: any = byId.get(m.id) || { triage: "fyi", kind: "other" };
    const ok = ["urgent", "decision", "needs_action", "fyi", "low"].includes(t.triage) ? t.triage : "fyi";
    const { data: em } = await admin.from("exec_emails").upsert({ desk_id: desk.id, connection_id: conn.id, inbox, gmail_id: m.id, thread_id: m.thread,
      from_name: m.fromName, from_email: m.fromEmail, subject: m.subject, snippet: m.snippet, received_at: m.date, triage: ok,
      reason: t.reason || null, kind: t.kind || "other" }, { onConflict: "desk_id,gmail_id" }).select("id").maybeSingle();
    added++;
    if (t.kind === "decision" || ok === "decision") {
      await admin.from("exec_decisions").insert({ desk_id: desk.id, title: m.subject || "Decision needed", detail: `${m.fromName}: ${m.snippet}`.slice(0, 400), source: "email", ref_id: em?.id, created_by: null });
    }
    if (t.kind === "receipt" && t.receipt) {
      let att: any = null;
      try { const full = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`); att = findAttachment(full.payload); } catch { /* none */ }
      await admin.from("exec_receipts").upsert({ desk_id: desk.id, vendor: t.receipt.vendor || m.fromName, amount: Number(t.receipt.amount) || null,
        txn_date: t.receipt.date || m.date.slice(0, 10), category: t.receipt.category || null, gmail_id: m.id, connection_id: conn.id,
        attachment_name: att?.name || null, attachment_id: att?.id || null, status: "to_upload" }, { onConflict: "desk_id,gmail_id" });
    }
    if (t.kind === "travel" && t.travel) {
      const tr = t.travel; const kind = ["flight", "hotel", "car", "ride"].includes(tr.type) ? tr.type : "other";
      let trip_id: string | null = null;
      if (tr.start) {
        const d = tr.start.slice(0, 10);
        const { data: trips } = await admin.from("exec_trips").select("id").eq("desk_id", desk.id).lte("start_date", d).gte("end_date", d).limit(1);
        trip_id = trips?.[0]?.id || null;
      }
      await admin.from("exec_trip_items").upsert({ desk_id: desk.id, trip_id, kind, vendor: tr.vendor || m.fromName, confirmation: tr.confirmation || null,
        start_at: tr.start || null, end_at: tr.end || null, details: { from: tr.from, to: tr.to, place: tr.place }, source_email_id: em?.id, gmail_id: m.id },
        { onConflict: "desk_id,gmail_id,kind" });
    }
  }
  // Calendar — yesterday → 3 weeks out, every calendar he picked (default: primary)
  const cals: string[] = conn.config?.calendars?.length ? conn.config.calendars : ["primary"];
  const tmin = new Date(Date.now() - 864e5).toISOString(), tmax = new Date(Date.now() + 21 * 864e5).toISOString();
  let evCount = 0;
  for (const cal of cals) {
    const ev = await gget(tok, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${tmin}&timeMax=${tmax}`);
    const rows = (ev.items || []).filter((e: any) => e.status !== "cancelled").map((e: any) => ({
      desk_id: desk.id, connection_id: conn.id, google_id: `${conn.id}:${e.id}`, calendar_name: cal === "primary" ? inbox : (ev.summary || cal),
      title: e.summary || "(busy)", start_at: e.start?.dateTime || (e.start?.date ? e.start.date + "T12:00:00Z" : null),
      end_at: e.end?.dateTime || (e.end?.date ? e.end.date + "T12:00:00Z" : null), all_day: !!e.start?.date, location: e.location || null,
      link: e.hangoutLink || e.htmlLink || null }));
    if (rows.length) await admin.from("exec_cal_events").upsert(rows, { onConflict: "desk_id,google_id" });
    evCount += rows.length;
  }
  return `${added} new emails, ${evCount} calendar events`;
}

// ── Planning Center (Personal Access Token: app id + secret) ──
async function pcoFetch(s: any, path: string) {
  const r = await fetch("https://api.planningcenteronline.com" + path, { headers: { Authorization: "Basic " + btoa(`${s.app_id}:${s.secret}`) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.errors?.[0]?.detail || j?.errors?.[0]?.title || `Planning Center ${r.status}`);
  return j;
}
async function syncPco(desk: any, conn: any) {
  const s = await secretOf(conn.id);
  const j = await pcoFetch(s, "/calendar/v2/event_instances?filter=future&order=starts_at&per_page=50&include=event");
  const evs = new Map((j.included || []).filter((x: any) => x.type === "Event").map((x: any) => [x.id, x.attributes]));
  const rows = (j.data || []).map((i: any) => {
    const e: any = evs.get(i.relationships?.event?.data?.id) || {};
    return { desk_id: desk.id, source: "planning_center", external_id: i.id, title: e.name || "Event", starts_at: i.attributes.starts_at,
      ends_at: i.attributes.ends_at, location: i.attributes.location || null, url: i.attributes.church_center_url || null, updated_at: new Date().toISOString() };
  });
  if (rows.length) await admin.from("exec_events").upsert(rows, { onConflict: "desk_id,source,external_id" });
  // Rooms booked for the next few events (best effort; kept small to stay under PCO rate limits)
  for (const i of (j.data || []).slice(0, 10)) {
    try {
      const rb = await pcoFetch(s, `/calendar/v2/event_instances/${i.id}/resource_bookings?include=resource&per_page=25`);
      const names = (rb.included || []).filter((x: any) => x.type === "Resource" && x.attributes.kind === "Room").map((x: any) => x.attributes.name);
      if (names.length) await admin.from("exec_events").update({ rooms: names }).eq("desk_id", desk.id).eq("source", "planning_center").eq("external_id", i.id);
    } catch { /* skip */ }
  }
  return `${rows.length} upcoming events`;
}

// ── Ticket Tailor (API key) ─────────────────────────────────
async function ttFetch(s: any, path: string) {
  const r = await fetch("https://api.tickettailor.com/v1" + path, { headers: { Authorization: "Basic " + btoa(`${s.api_key}:`), Accept: "application/json" } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.message || `Ticket Tailor ${r.status}`);
  return j;
}
async function syncTt(desk: any, conn: any) {
  const s = await secretOf(conn.id);
  const j = await ttFetch(s, "/events?limit=100");
  const now = Date.now() - 864e5;
  const rows = (j.data || []).filter((e: any) => !e.end?.iso || new Date(e.end.iso).getTime() > now).map((e: any) => {
    const cap = (e.ticket_types || []).reduce((a: number, t: any) => a + (Number(t.quantity_total ?? t.quantity) || 0), 0) || null;
    return { desk_id: desk.id, source: "ticket_tailor", external_id: e.id, title: e.name, starts_at: e.start?.iso || null, ends_at: e.end?.iso || null,
      location: e.venue?.name || null, tickets_sold: Number(e.total_issued_tickets ?? 0), capacity: cap, url: e.url || null, updated_at: new Date().toISOString() };
  });
  if (rows.length) await admin.from("exec_events").upsert(rows, { onConflict: "desk_id,source,external_id" });
  return `${rows.length} upcoming ticketed events`;
}

// ── Social (reuses the Social page's connected Facebook / Instagram accounts) ──
async function syncSocial(desk: any, conn: any) {
  const brand = conn.config?.brand_id;
  if (!brand) throw new Error("Pick a Social brand first.");
  const { data: accts } = await admin.from("social_accounts").select("id, network, external_id, name").eq("brand_id", brand).eq("status", "active");
  const v = (await getSecret("meta_graph_version")) || "v24.0";
  const d = new Date(); const wk = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
  let n = 0;
  for (const a of accts || []) {
    const { data: t } = await admin.from("social_tokens").select("access_token").eq("account_id", a.id).maybeSingle();
    if (!t?.access_token) continue;
    try {
      const isIg = /insta/i.test(a.network);
      const f = await (await fetch(`https://graph.facebook.com/${v}/${a.external_id}?fields=${isIg ? "followers_count" : "followers_count,fan_count"}&access_token=${t.access_token}`)).json();
      const posts = await (await fetch(`https://graph.facebook.com/${v}/${a.external_id}/${isIg ? "media?fields=caption,like_count,comments_count,permalink,timestamp" : "posts?fields=message,permalink_url,created_time,reactions.summary(true),comments.summary(true)"}&limit=10&access_token=${t.access_token}`)).json();
      const week = (posts.data || []).filter((p: any) => new Date(p.timestamp || p.created_time) >= new Date(wk));
      const eng = (p: any) => isIg ? (p.like_count || 0) + (p.comments_count || 0) : (p.reactions?.summary?.total_count || 0) + (p.comments?.summary?.total_count || 0);
      const top = [...week].sort((x, y) => eng(y) - eng(x))[0];
      await admin.from("exec_metrics").upsert({ desk_id: desk.id, week_start: wk, channel: isIg ? "Instagram" : "Facebook",
        followers: f.followers_count ?? f.fan_count ?? null, engagement: week.reduce((s: number, p: any) => s + eng(p), 0), posts: week.length,
        top_post: top ? (top.caption || top.message || "").slice(0, 120) : null, top_post_url: top ? (top.permalink || top.permalink_url) : null },
        { onConflict: "desk_id,week_start,channel" });
      n++;
    } catch { /* one account failing shouldn't stop the rest */ }
  }
  return `${n} social accounts updated`;
}

async function syncConn(desk: any, conn: any) {
  try {
    let detail = "";
    if (conn.provider === "google") detail = await syncGoogle(desk, conn);
    else if (conn.provider === "planning_center") detail = await syncPco(desk, conn);
    else if (conn.provider === "ticket_tailor") detail = await syncTt(desk, conn);
    else if (conn.provider === "social") detail = await syncSocial(desk, conn);
    else return null;
    await mark(conn.id, { status: "connected", last_sync_at: new Date().toISOString(), last_error: null });
    return { provider: conn.provider, ok: true, detail };
  } catch (e) {
    await mark(conn.id, { status: "error", last_error: String((e as Error).message || e).slice(0, 300) });
    return { provider: conn.provider, ok: false, detail: String((e as Error).message || e) };
  }
}
async function syncDesk(deskId: string) {
  const { data: desk } = await admin.from("exec_desks").select("*").eq("id", deskId).single();
  const { data: conns } = await admin.from("exec_connections").select("*").eq("desk_id", deskId).in("status", ["connected", "error"]);
  const out = [];
  for (const c of conns || []) { const r = await syncConn(desk, c); if (r) out.push(r); }
  return out;
}

async function testConn(conn: any) {
  const s = await secretOf(conn.id);
  if (conn.provider === "planning_center") { const j = await pcoFetch(s, "/people/v2/me"); return `Signed in as ${j.data?.attributes?.name || "Planning Center user"}`; }
  if (conn.provider === "ticket_tailor") { const j = await ttFetch(s, "/overview"); return `Connected to ${j.box_office_name || "Ticket Tailor"}`; }
  if (conn.provider === "google") { const tok = await googleToken(conn.id); const p = await gget(tok, "https://gmail.googleapis.com/gmail/v1/users/me/profile"); return `Gmail ${p.emailAddress} (${p.messagesTotal} messages)`; }
  return "Saved";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  try {
    if (body.op === "cron") {
      const sec = await getSecret("exec_cron_secret");
      if (!sec || req.headers.get("x-cron-secret") !== sec) return json({ error: "forbidden" }, 403);
      const { data: desks } = await admin.from("exec_connections").select("desk_id").eq("status", "connected");
      const ids = [...new Set((desks || []).map((d: any) => d.desk_id))];
      const res: Record<string, unknown> = {};
      for (const id of ids) res[id as string] = await syncDesk(id as string);
      return json({ ok: true, desks: ids.length, res });
    }

    const me = await caller(req);
    if (!me) return json({ error: "Sign in first." }, 401);

    // ops addressed by connection resolve the desk from it
    let deskId: string = body.desk_id;
    let conn: any = null;
    if (body.connection_id) { conn = await connRow(body.connection_id); if (!conn) return json({ error: "Connection not found" }, 404); deskId = conn.desk_id; }
    if (body.email_id) { const { data } = await admin.from("exec_emails").select("*").eq("id", body.email_id).maybeSingle(); if (!data) return json({ error: "Email not found" }, 404); deskId = data.desk_id; body._email = data; }
    if (body.receipt_id) { const { data } = await admin.from("exec_receipts").select("*").eq("id", body.receipt_id).maybeSingle(); if (!data) return json({ error: "Receipt not found" }, 404); deskId = data.desk_id; body._receipt = data; }
    if (!deskId) return json({ error: "desk_id required" }, 400);
    const manageOps = ["google_start", "save_key", "save_config", "disconnect", "sync", "gmail_draft", "test"];
    if (!(await deskOk(me.db, deskId, manageOps.includes(body.op)))) return json({ error: "You don't have access to change this Executive Desk." }, 403);

    switch (body.op) {
      case "google_start": {
        const cid = Deno.env.get("GOOGLE_CLIENT_ID");
        if (!cid) return json({ error: "Google isn't set up (GOOGLE_CLIENT_ID)." }, 500);
        const nonce = crypto.randomUUID().replace(/-/g, "");
        await admin.from("exec_oauth_states").insert({ nonce, desk_id: deskId, user_id: me.uid, label: (body.return_url || "").slice(0, 500) });
        const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        u.searchParams.set("client_id", cid); u.searchParams.set("redirect_uri", GOOGLE_REDIRECT); u.searchParams.set("response_type", "code");
        u.searchParams.set("scope", GOOGLE_SCOPES); u.searchParams.set("access_type", "offline"); u.searchParams.set("prompt", "consent select_account");
        u.searchParams.set("state", "exec:" + nonce);
        return json({ url: u.toString() });
      }
      case "save_key": {
        const provider = String(body.provider || ""); const label = String(body.label || "");
        if (!["planning_center", "ticket_tailor", "expensify", "basecamp"].includes(provider)) return json({ error: "Unknown provider" }, 400);
        const { data: c, error } = await admin.from("exec_connections").upsert({ desk_id: deskId, provider, account_label: label, status: "connected",
          connected_at: new Date().toISOString(), last_error: null, config: body.config || {} }, { onConflict: "desk_id,provider,account_label" }).select("*").single();
        if (error) return json({ error: error.message }, 400);
        await admin.from("exec_secrets").upsert({ connection_id: c.id, secret: body.fields || {}, updated_at: new Date().toISOString() });
        if (provider === "expensify" || provider === "basecamp") {
          await mark(c.id, { status: "awaiting", last_error: null });
          return json({ ok: true, connection_id: c.id, detail: "Saved. Sending to this app from Executive Desk is the next build step." });
        }
        try { const d = await testConn(c); await mark(c.id, { status: "connected" }); const r = await syncConn((await admin.from("exec_desks").select("*").eq("id", deskId).single()).data, c); return json({ ok: true, connection_id: c.id, detail: d + (r ? " · " + r.detail : "") }); }
        catch (e) { await mark(c.id, { status: "error", last_error: String((e as Error).message) }); return json({ ok: false, connection_id: c.id, detail: String((e as Error).message) }); }
      }
      case "save_config": {
        await admin.from("exec_connections").update({ config: body.config || {}, updated_at: new Date().toISOString() }).eq("id", conn.id);
        return json({ ok: true });
      }
      case "test": {
        try { return json({ ok: true, detail: await testConn(conn) }); }
        catch (e) { await mark(conn.id, { status: "error", last_error: String((e as Error).message) }); return json({ ok: false, detail: String((e as Error).message) }); }
      }
      case "disconnect": {
        if (conn.provider === "google") {
          const s = await secretOf(conn.id);
          if (s.refresh_token) await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(s.refresh_token), { method: "POST" }).catch(() => {});
        }
        await admin.from("exec_connections").delete().eq("id", conn.id);
        return json({ ok: true });
      }
      case "sync": return json({ ok: true, results: await syncDesk(deskId) });
      case "draft": {
        const e = body._email;
        const { data: desk } = await admin.from("exec_desks").select("exec_name, title, org_name").eq("id", deskId).single();
        const txt = await claude(`Write a short, warm, professional email reply on behalf of ${desk.exec_name} (${desk.title || ""}, ${desk.org_name || ""}). Plain text, no subject line, no placeholders in brackets unless a fact is truly unknown. Under 110 words. Sign off with "${desk.exec_name.split(" ").slice(-2).join(" ")}" only if natural.`,
          `From: ${e.from_name} <${e.from_email}>\nSubject: ${e.subject}\n\n${e.snippet}\n\n${body.guidance ? "Guidance from the assistant: " + body.guidance : ""}`, 600);
        await admin.from("exec_emails").update({ draft_reply: txt.trim() }).eq("id", e.id);
        return json({ ok: true, draft: txt.trim() });
      }
      case "gmail_draft": {
        const e = body._email;
        if (!e.connection_id || e.gmail_id?.startsWith("demo-")) return json({ error: "This is a sample email — connect Gmail to save real drafts." }, 400);
        const tok = await googleToken(e.connection_id);
        const raw = [`To: ${e.from_email}`, `Subject: ${/^re:/i.test(e.subject || "") ? e.subject : "Re: " + (e.subject || "")}`, "Content-Type: text/plain; charset=UTF-8", "", String(body.body || e.draft_reply || "")].join("\r\n");
        const b64 = btoa(unescape(encodeURIComponent(raw))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", { method: "POST", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
          body: JSON.stringify({ message: { raw: b64, threadId: e.thread_id } }) });
        const j = await r.json();
        if (!r.ok) return json({ error: j?.error?.message || "Gmail draft failed" }, 400);
        await admin.from("exec_emails").update({ draft_reply: String(body.body || e.draft_reply || "") }).eq("id", e.id);
        return json({ ok: true, draft_id: j.id });
      }
      case "receipt_file": {
        const r = body._receipt;
        if (!r.attachment_id || !r.connection_id) return json({ error: "No attachment on this receipt — open the email instead." }, 400);
        const tok = await googleToken(r.connection_id);
        const a = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${r.gmail_id}/attachments/${r.attachment_id}`);
        return json({ name: r.attachment_name || "receipt", base64: String(a.data || "").replace(/-/g, "+").replace(/_/g, "/") });
      }
      default: return json({ error: "Unknown op" }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
