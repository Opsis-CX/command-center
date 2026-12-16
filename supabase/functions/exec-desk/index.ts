// exec-desk — Executive Desk connections + sync (Becky 12/10).
// verify_jwt = false: the cron call carries x-cron-secret instead of a JWT; every other op checks the caller's JWT
// and desk access itself (_exec_ok via the caller's own client, so RLS rules apply).
//
//   POST { op:'google_start', desk_id, return_url }        -> { url }  Gmail + Calendar consent (google-oauth-callback finishes it)
//   POST { op:'save_key', desk_id, provider, label, fields } -> saves an API key connection (Planning Center, Ticket Tailor, TripIt feed, Expensify…) and tests it
//   POST { op:'save_config', connection_id, config }       -> non-secret settings (e.g. social brand)
//   POST { op:'test', connection_id }                     -> { ok, detail }
//   POST { op:'disconnect', connection_id }
//   POST { op:'sync', desk_id }                           -> pulls everything connected for that desk
//   POST { op:'draft', email_id }                         -> AI reply draft (saved on the email; nothing is sent)
//   POST { op:'gmail_draft', email_id, body }             -> puts the reply in Gmail Drafts (never sends)
//   POST { op:'receipt_file', receipt_id }                -> { name, mime, base64 } receipt attachment from Gmail
//   POST { op:'email_body', email_id }                    -> { body, to, cc, attachments } full message (also marks it read in Gmail)
//   POST { op:'email_action', email_id, action, label_id?, body?, reply_all? } -> archive | trash | read | unread | label | done | reopen | reply
//   POST { op:'labels', connection_id }                    -> Gmail labels to file into
//   POST { op:'calendars', connection_id }                 -> Google calendars on that account (pick which show)
//   POST { op:'retriage', desk_id }                        -> re-run triage on open emails with the current rules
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
  "https://www.googleapis.com/auth/gmail.modify",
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
async function gsend(tok: string, url: string, body: unknown = {}, method = "POST") {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j?.error?.message || `Google ${r.status}`;
    if (r.status === 403 && /insufficient|scope|permission/i.test(msg)) throw new Error("RECONNECT: This inbox was connected before archive/reply was added. Reconnect it once in Settings → Connections to allow it.");
    throw new Error(msg);
  }
  return j;
}
async function glistIds(tok: string, q: string, max = 200): Promise<{ id: string; threadId: string }[]> {
  const out: any[] = []; let page = "";
  while (out.length < max) {
    const j = await gget(tok, "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=100&q=" + encodeURIComponent(q) + (page ? "&pageToken=" + page : ""));
    out.push(...(j.messages || []));
    if (!j.nextPageToken) break; page = j.nextPageToken;
  }
  return out;
}
const b64d = (s: string) => { const bin = atob(String(s || "").replace(/-/g, "+").replace(/_/g, "/")); return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))); };
const b64e = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function htmlToText(h: string) {
  return h.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}
function bodyOf(part: any): { text: string; html: string } {
  let text = "", html = "";
  const walk = (p: any) => {
    if (!p) return;
    if (p.mimeType === "text/plain" && p.body?.data && !text) text = b64d(p.body.data);
    else if (p.mimeType === "text/html" && p.body?.data && !html) html = b64d(p.body.data);
    for (const c of p.parts || []) walk(c);
  };
  walk(part);
  return { text, html };
}
function attachmentsOf(part: any, out: any[] = []) {
  if (!part) return out;
  if (part.filename && part.body?.attachmentId) out.push({ name: part.filename, id: part.body.attachmentId, mime: part.mimeType, size: part.body.size });
  for (const p of part.parts || []) attachmentsOf(p, out);
  return out;
}
const ZOOM_RE = /https:\/\/[\w.-]*(zoom\.us|zoomgov\.com)\/[^\s"<>)]+|https:\/\/meet\.google\.com\/[a-z-]+|https:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s"<>]+/i;
const NOT_TRAVEL = /basecamp|legacychurchct\.org|calendar-notification|google\.com$|planningcenter|slack|asana|zoom\.us|mailchimp|hubspot/i;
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

async function triage(desk: any, items: any[], role = "exec") {
  if (!items.length) return [];
  const rules = desk.triage_rules || {};
  const today = new Date().toISOString().slice(0, 10);
  const whose = role === "assistant" ? `the ASSISTANT's own inbox (not ${desk.exec_name}'s) — mail here is already being handled by the team, so use needs_action / fyi / low only, never urgent`
    : role === "team" ? "a shared team inbox — use needs_action / fyi / low only, never urgent" : `${desk.exec_name}'s own inbox`;
  const sys = `You sort email for ${desk.exec_name} (${desk.title || ""}, ${desk.org_name || ""}) and their executive assistant. Today is ${today}. This batch is from ${whose}.
For each email return JSON: id, triage (urgent | needs_action | fyi | low), reason (max 10 words), kind (travel | receipt | meeting_request | speaking | book | confidential | other),
expires (YYYY-MM-DD after which this email is no longer useful — e.g. the day after a meeting/event/Zoom it is about, or a deadline; null if it stays useful),
receipt (if kind=receipt: {vendor, amount (number), date YYYY-MM-DD, category}) else null,
travel (ONLY for a real booking confirmation or itinerary from an airline, hotel, car rental, rideshare, train, TripIt or travel agency: {type: flight|hotel|car|ride|other, vendor, confirmation, start ISO, end ISO or null, from, to, place, trip_name (e.g. "Brazil"), international (true/false)}) else null. Project-tool notifications (Basecamp, Asana, Slack, calendar invites, church staff email) are NEVER travel.
Be strict and sparing:
- urgent = must be seen by ${desk.exec_name} TODAY and only they can act (a time-sensitive personal ask from a VIP, a same-day change, an emergency). Expect 0–2 per day. Newsletters, notifications, FYIs, invites, staff updates, things already answered and anything over 3 days old are NEVER urgent.
- needs_action = a real person is waiting on a reply or task.
- fyi = worth knowing, no action. low = promos, newsletters, automated notices, receipts.
- confidential (kind) = personnel, legal, pastoral-care or board matters — still triage it, but mark kind confidential.
VIP senders: ${(rules.vip || []).join(", ") || "none"}. Urgent words: ${(rules.urgent_words || []).join(", ") || "none"}. Always low: ${(rules.ignore || []).join(", ") || "none"}.
Extra rules: ${rules.notes || "none"}. Receipt words: ${(desk.receipt_words || []).join(", ")}.
Reply with a JSON array only.`;
  const user = JSON.stringify(items.map((m) => ({ id: m.id, from: m.from, subject: m.subject, date: m.date, snippet: m.snippet, unread: m.unread })));
  try { return jsonFrom(await claude(sys, user, 4000)); } catch { return items.map((m) => ({ id: m.id, triage: "fyi", reason: "Not sorted (AI unavailable)", kind: "other" })); }
}

// ── Travel: file a booking under its trip, creating the trip when there isn't one yet (Chelsea 12/10: Brazil wasn't showing) ──
async function saveTravel(desk: any, m: any, tr: any, emailId: string | null) {
  if (!tr || NOT_TRAVEL.test(m.fromEmail)) return;
  if (!(tr.confirmation || /tripit|airline|air|hotel|marriott|hilton|hyatt|ihg|delta|united|american|jetblue|southwest|latam|copa|azul|hertz|avis|enterprise|national|uber|lyft|amtrak|expedia|booking|travel/i.test(m.fromEmail + " " + (tr.vendor || "")))) return;
  const kind = ["flight", "hotel", "car", "ride"].includes(tr.type) ? tr.type : "other";
  let trip_id: string | null = null;
  if (tr.start) {
    const d = String(tr.start).slice(0, 10), e = String(tr.end || tr.start).slice(0, 10);
    const lo = new Date(new Date(d).getTime() - 2 * 864e5).toISOString().slice(0, 10), hi = new Date(new Date(d).getTime() + 2 * 864e5).toISOString().slice(0, 10);
    const { data: trips } = await admin.from("exec_trips").select("id, start_date, end_date").eq("desk_id", desk.id).lte("start_date", hi).gte("end_date", lo).limit(1);
    if (trips?.[0]) {
      trip_id = trips[0].id;
      const patch: Record<string, string> = {};
      if (d < trips[0].start_date) patch.start_date = d;
      if (e > trips[0].end_date) patch.end_date = e;
      if (Object.keys(patch).length) await admin.from("exec_trips").update(patch).eq("id", trip_id);
    } else if (new Date(e).getTime() > Date.now() - 864e5) {
      const place = tr.trip_name || tr.to || tr.place || "Trip";
      const { data: nt } = await admin.from("exec_trips").insert({ desk_id: desk.id, title: "Trip to " + place, destination: place, start_date: d, end_date: e < d ? d : e,
        kind: tr.international ? "international" : "domestic", notes: "Created from a confirmation email" }).select("id").single();
      trip_id = nt?.id || null;
    }
  }
  await admin.from("exec_trip_items").upsert({ desk_id: desk.id, trip_id, kind, vendor: tr.vendor || m.fromName, confirmation: tr.confirmation || null,
    start_at: tr.start || null, end_at: tr.end || null, details: { from: tr.from, to: tr.to, place: tr.place }, source_email_id: emailId, gmail_id: m.id },
    { onConflict: "desk_id,gmail_id,kind" });
}
async function travelBackfill(desk: any, conn: any, tok: string) {
  const q = 'newer_than:120d (from:tripit.com OR from:(delta.com OR united.com OR aa.com OR jetblue.com OR southwest.com OR latam.com OR copaair.com OR voeazul.com.br OR marriott.com OR hilton.com OR hyatt.com OR ihg.com OR expedia.com OR booking.com OR hertz.com OR avis.com OR enterprise.com OR amtrak.com) OR subject:(itinerary OR "flight confirmation" OR "trip confirmation" OR "reservation confirmed" OR "booking confirmation" OR "your trip"))';
  const ids = (await glistIds(tok, q, 60)).map((m) => m.id);
  if (!ids.length) return;
  const { data: have } = await admin.from("exec_trip_items").select("gmail_id").eq("desk_id", desk.id).in("gmail_id", ids);
  const known = new Set((have || []).map((r: any) => r.gmail_id));
  const fresh: any[] = [];
  for (const id of ids.filter((i) => !known.has(i)).slice(0, 25)) {
    try {
      const m = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`);
      const f = parseFrom(hdr(m, "From")); const b = bodyOf(m.payload);
      fresh.push({ id, from: `${f.name} <${f.email}>`, fromName: f.name, fromEmail: f.email, subject: hdr(m, "Subject"),
        snippet: (b.text || htmlToText(b.html) || m.snippet || "").replace(/\s+/g, " ").slice(0, 1500), date: new Date(Number(m.internalDate)).toISOString() });
    } catch { /* skip */ }
  }
  const tri = await triage(desk, fresh, "exec");
  const byId = new Map(tri.map((t: any) => [t.id, t]));
  for (const m of fresh) { const t: any = byId.get(m.id); if (t?.travel) await saveTravel(desk, m, t.travel, null); }
}

async function syncGoogle(desk: any, conn: any) {
  const tok = await googleToken(conn.id);
  const inbox = conn.config?.inbox_name || conn.account_label;
  const role = conn.config?.inbox_role || "exec";
  const canModify = /gmail\.modify/.test(String((await secretOf(conn.id)).scope || ""));
  if (conn.config?.can_modify !== canModify) await admin.from("exec_connections").update({ config: { ...(conn.config || {}), can_modify: canModify } }).eq("id", conn.id);
  // ── Gmail: what is in the inbox now (30 days) is the truth; the desk follows it ──
  const inboxIds = await glistIds(tok, "in:inbox newer_than:30d", 300);
  const inboxSet = new Set(inboxIds.map((m) => m.id));
  const unreadSet = new Set((await glistIds(tok, "in:inbox is:unread newer_than:30d", 300)).map((m) => m.id));
  const recent = inboxIds.slice(0, 60).map((m) => m.id); // newest first
  const { data: have } = await admin.from("exec_emails").select("gmail_id").eq("desk_id", desk.id).in("gmail_id", recent.length ? recent : ["-"]);
  const known = new Set((have || []).map((r: any) => r.gmail_id));
  const fresh: any[] = [];
  for (const id of recent.filter((i) => !known.has(i)).slice(0, 25)) {
    const m = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`);
    const f = parseFrom(hdr(m, "From"));
    fresh.push({ id, thread: m.threadId, from: `${f.name} <${f.email}>`, fromName: f.name, fromEmail: f.email, to: hdr(m, "To"), subject: hdr(m, "Subject"),
      snippet: (m.snippet || "").slice(0, 300), date: new Date(Number(m.internalDate)).toISOString(), unread: unreadSet.has(id), labels: m.labelIds || [] });
  }
  const tri = await triage(desk, fresh, role);
  const byId = new Map(tri.map((t: any) => [t.id, t]));
  let added = 0;
  for (const m of fresh) {
    const t: any = byId.get(m.id) || { triage: "fyi", kind: "other" };
    let ok = ["urgent", "needs_action", "fyi", "low"].includes(t.triage) ? t.triage : (t.triage === "decision" ? "needs_action" : "fyi");
    if (role !== "exec" && ok === "urgent") ok = "needs_action";
    const { data: em } = await admin.from("exec_emails").upsert({ desk_id: desk.id, connection_id: conn.id, inbox, gmail_id: m.id, thread_id: m.thread,
      from_name: m.fromName, from_email: m.fromEmail, to_emails: m.to, subject: m.subject, snippet: m.snippet, received_at: m.date, triage: ok,
      reason: t.reason || null, kind: t.kind || "other", is_read: !m.unread, labels: m.labels, expires_at: t.expires ? t.expires + "T23:59:00Z" : null,
      status: "open", updated_at: new Date().toISOString() }, { onConflict: "desk_id,gmail_id" }).select("id").maybeSingle();
    added++;
    if (t.kind === "receipt" && t.receipt) {
      let att: any = null;
      try { const full = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`); att = findAttachment(full.payload); } catch { /* none */ }
      await admin.from("exec_receipts").upsert({ desk_id: desk.id, vendor: t.receipt.vendor || m.fromName, amount: Number(t.receipt.amount) || null,
        txn_date: t.receipt.date || m.date.slice(0, 10), category: t.receipt.category || null, gmail_id: m.id, connection_id: conn.id,
        attachment_name: att?.name || null, attachment_id: att?.id || null, status: "to_upload" }, { onConflict: "desk_id,gmail_id" });
    }
    if (t.kind === "travel") await saveTravel(desk, m, t.travel, em?.id || null);
  }
  // once a week per inbox: look back 4 months for TripIt / airline / hotel confirmations so trips like Brazil show up
  if (role === "exec" && (!conn.config?.travel_backfill_at || Date.now() - new Date(conn.config.travel_backfill_at).getTime() > 7 * 864e5)) {
    try { await travelBackfill(desk, conn, tok); } catch { /* best effort */ }
    const { data: cur } = await admin.from("exec_connections").select("config").eq("id", conn.id).single();
    await admin.from("exec_connections").update({ config: { ...(cur?.config || {}), travel_backfill_at: new Date().toISOString() } }).eq("id", conn.id);
  }
  // Follow Gmail: archived / deleted / read / answered there → the same here
  const since30 = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data: open } = await admin.from("exec_emails").select("id, gmail_id, thread_id, received_at, is_read, answered")
    .eq("desk_id", desk.id).eq("connection_id", conn.id).eq("status", "open").eq("is_demo", false);
  let cleared = 0;
  for (const e of open || []) {
    if (!inboxSet.has(e.gmail_id) || e.received_at < since30) {
      await admin.from("exec_emails").update({ status: "archived", updated_at: new Date().toISOString() }).eq("id", e.id); cleared++; continue;
    }
    const read = !unreadSet.has(e.gmail_id);
    if (read !== e.is_read) await admin.from("exec_emails").update({ is_read: read, updated_at: new Date().toISOString() }).eq("id", e.id);
  }
  // answered: a message we SENT in the same thread after it arrived
  const sentThreads = new Set((await glistIds(tok, "in:sent newer_than:30d", 200)).map((m) => m.threadId));
  for (const e of (open || []).filter((x) => !x.answered && inboxSet.has(x.gmail_id) && sentThreads.has(x.thread_id)).slice(0, 30)) {
    try {
      const th = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${e.thread_id}?format=minimal`);
      const got = new Date(e.received_at).getTime();
      if ((th.messages || []).some((x: any) => (x.labelIds || []).includes("SENT") && Number(x.internalDate) > got))
        await admin.from("exec_emails").update({ answered: true, updated_at: new Date().toISOString() }).eq("id", e.id);
    } catch { /* skip */ }
  }
  // ── Calendar: every calendar picked in Settings (default: all calendars shown in his Google Calendar) ──
  let cals: { id: string; name: string; tripit: boolean }[] = [];
  try {
    const cl = await gget(tok, "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=100");
    const all = (cl.items || []).map((c: any) => ({ id: c.id, name: c.primary ? inbox : (c.summaryOverride || c.summary), primary: !!c.primary, selected: !!c.selected,
      color: c.backgroundColor, tripit: /tripit/i.test((c.summary || "") + c.id) }));
    const chosen: string[] | null = conn.config?.calendars_chosen ? (conn.config.calendars || []) : null;
    const use = all.filter((c: any) => chosen ? (chosen.includes(c.id) || (c.primary && chosen.includes("primary")))
      : (c.primary || c.tripit || (c.selected && !/holiday|birthday|contacts|#weather|#weeknum/i.test(c.id))));
    cals = use.map((c: any) => ({ id: c.id, name: c.name, tripit: c.tripit }));
    for (const c of use) await admin.from("exec_cal_layers").upsert({ desk_id: desk.id, kind: "google", ref: `${conn.id}|${c.id}`, name: c.primary ? `${inbox}` : c.name,
      color: c.color || "#2F5DA8", sort: 10 }, { onConflict: "desk_id,kind,ref", ignoreDuplicates: true });
  } catch { cals = [{ id: "primary", name: inbox, tripit: false }]; }
  const tmin = new Date(Date.now() - 35 * 864e5).toISOString(), tmax = new Date(Date.now() + 120 * 864e5).toISOString();
  let evCount = 0;
  const keep = new Set<string>();
  for (const cal of cals) {
    let page = ""; let n = 0;
    do {
      const ev = await gget(tok, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${tmin}&timeMax=${tmax}` + (page ? "&pageToken=" + page : ""));
      const rows = (ev.items || []).filter((e: any) => e.status !== "cancelled").map((e: any) => {
        const conf = (e.conferenceData?.entryPoints || []).find((p: any) => p.entryPointType === "video")?.uri;
        const zoom = conf || ((e.location || "") + " " + (e.description || "")).match(ZOOM_RE)?.[0] || null;
        const gid = `${conn.id}:${cal.id === "primary" ? "" : cal.id + ":"}${e.id}`;
        keep.add(gid);
        return { desk_id: desk.id, connection_id: conn.id, google_id: gid, calendar_name: cal.name, calendar_id: cal.id, source: cal.tripit ? "tripit" : "google",
          title: e.summary || "(busy)", start_at: e.start?.dateTime || (e.start?.date ? e.start.date + "T12:00:00Z" : null),
          end_at: e.end?.dateTime || (e.end?.date ? e.end.date + "T12:00:00Z" : null), all_day: !!e.start?.date, location: e.location || null,
          link: e.htmlLink || null, zoom_url: zoom, notes: (e.description || "").replace(/<[^>]+>/g, " ").slice(0, 1500) || null };
      });
      if (rows.length) await admin.from("exec_cal_events").upsert(rows, { onConflict: "desk_id,google_id" });
      // TripIt: each all-day trip block becomes a Trip
      if (cal.tripit) for (const r of rows.filter((x: any) => x.all_day)) {
        const sd = r.start_at.slice(0, 10), ed = new Date(new Date(r.end_at).getTime() - 864e5).toISOString().slice(0, 10);
        const { data: ex } = await admin.from("exec_trips").select("id").eq("desk_id", desk.id).eq("title", r.title).eq("start_date", sd).limit(1);
        if (!ex?.length) await admin.from("exec_trips").insert({ desk_id: desk.id, title: r.title, destination: r.location || r.title.replace(/^.*?\bto\b\s*/i, ""),
          start_date: sd, end_date: ed < sd ? sd : ed, kind: /brazil|mexico|canada|uk|london|paris|africa|asia|europe|international/i.test(r.title + (r.location || "")) ? "international" : "domestic", notes: "From TripIt" });
      }
      evCount += rows.length; n++; page = ev.nextPageToken || "";
    } while (page && n < 4);
  }
  // events deleted in Google go away here too
  const { data: mine } = await admin.from("exec_cal_events").select("id, google_id").eq("desk_id", desk.id).eq("connection_id", conn.id).gte("start_at", tmin).lte("start_at", tmax);
  const gone = (mine || []).filter((x: any) => !keep.has(x.google_id)).map((x: any) => x.id);
  for (let i = 0; i < gone.length; i += 100) await admin.from("exec_cal_events").delete().in("id", gone.slice(i, i + 100));
  return `${added} new emails, ${cleared} cleared, ${evCount} calendar events`;
}

// ── TripIt calendar feed (Chelsea 12/16: no trips were coming from TripIt) ──
// His TripIt "Calendar Feed" link (webcal://www.tripit.com/feed/ical/private/…) — trips, flights, hotels and cars as iCal events.
function icsParse(txt: string) {
  const lines = txt.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const out: Record<string, { val: string; params: string }>[] = []; let cur: Record<string, { val: string; params: string }> | null = null;
  for (const l of lines) {
    if (l === "BEGIN:VEVENT") cur = {};
    else if (l === "END:VEVENT") { if (cur) out.push(cur); cur = null; }
    else if (cur) { const i = l.indexOf(":"); if (i < 0) continue; const [k, ...ps] = l.slice(0, i).split(";"); cur[k.toUpperCase()] = { val: l.slice(i + 1), params: ps.join(";") }; }
  }
  return out;
}
const icsText = (v?: string) => (v || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
function zonedIso(y: number, mo: number, d: number, h: number, mi: number, tz: string) {
  let t = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 3; i++) {
    const loc = new Date(new Date(t).toLocaleString("en-US", { timeZone: tz })).getTime(); const utc = new Date(new Date(t).toLocaleString("en-US", { timeZone: "UTC" })).getTime();
    t = Date.UTC(y, mo - 1, d, h, mi) - (loc - utc);
  }
  return new Date(t).toISOString();
}
function icsTime(p?: { val: string; params: string }): { iso: string; allDay: boolean } | null {
  if (!p) return null;
  const v = p.val.trim();
  if (/VALUE=DATE(?!-)/i.test(p.params) || /^\d{8}$/.test(v)) return { iso: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T12:00:00Z`, allDay: true };
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!m) return null;
  if (m[7]) return { iso: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`, allDay: false };
  const tz = (p.params.match(/TZID=([^;:]+)/i) || [])[1]?.replace(/"/g, "") || "UTC";
  try { return { iso: zonedIso(+m[1], +m[2], +m[3], +m[4], +m[5], tz), allDay: false }; } catch { return { iso: zonedIso(+m[1], +m[2], +m[3], +m[4], +m[5], "UTC"), allDay: false }; }
}
const tripWords = (s: string) => (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !["trip", "trips", "night", "nights", "days", "travel", "mission", "from", "with"].includes(w));
async function tripitFeed(s: any) {
  const url = String(s.feed_url || "").trim().replace(/^webcal:\/\//i, "https://");
  if (!/^https:\/\/([a-z0-9-]+\.)*tripit\.com\//i.test(url)) throw new Error("That isn't a TripIt calendar feed link (it starts with webcal://www.tripit.com/feed/ical/…).");
  const r = await fetch(url, { headers: { Accept: "text/calendar" } });
  if (!r.ok) throw new Error(`TripIt feed ${r.status} — check the link in TripIt → Settings → Calendar Feed.`);
  const txt = await r.text();
  if (!txt.includes("BEGIN:VCALENDAR")) throw new Error("TripIt didn't return a calendar — check the feed link.");
  return icsParse(txt);
}
async function syncTripit(desk: any, conn: any) {
  const evs = await tripitFeed(await secretOf(conn.id));
  const tmin = new Date(Date.now() - 35 * 864e5).toISOString(), tmax = new Date(Date.now() + 365 * 864e5).toISOString();
  await admin.from("exec_cal_layers").upsert({ desk_id: desk.id, kind: "ics", ref: conn.id, name: "TripIt", color: "#0ea5e9", sort: 12 }, { onConflict: "desk_id,kind,ref", ignoreDuplicates: true });
  const { data: layer } = await admin.from("exec_cal_layers").select("id").eq("desk_id", desk.id).eq("kind", "ics").eq("ref", conn.id).maybeSingle();
  const keep = new Set<string>(); const rows: any[] = [];
  for (const e of evs) {
    const st = icsTime(e.DTSTART); if (!st) continue;
    const en = icsTime(e.DTEND) || st;
    if (en.iso < tmin || st.iso > tmax) continue;
    const gid = `tripit:${conn.id}:${icsText(e.UID?.val) || st.iso + icsText(e.SUMMARY?.val)}`;
    if (keep.has(gid)) continue; keep.add(gid);
    rows.push({ desk_id: desk.id, connection_id: conn.id, google_id: gid, calendar_name: "TripIt", calendar_id: "tripit", source: "tripit", layer_id: layer?.id || null,
      title: icsText(e.SUMMARY?.val) || "(TripIt)", start_at: st.iso, end_at: en.iso, all_day: st.allDay, location: icsText(e.LOCATION?.val) || null,
      link: icsText(e.URL?.val) || null, notes: icsText(e.DESCRIPTION?.val).slice(0, 1500) || null });
  }
  for (let i = 0; i < rows.length; i += 200) await admin.from("exec_cal_events").upsert(rows.slice(i, i + 200), { onConflict: "desk_id,google_id" });
  // each multi-day all-day block is a TripIt trip → a desk trip, unless the desk already has the same trip (same dates, shared place word)
  let trips = 0;
  const { data: have } = await admin.from("exec_trips").select("id, title, destination, start_date, end_date").eq("desk_id", desk.id);
  for (const r of rows.filter((x) => x.all_day)) {
    const sd = r.start_at.slice(0, 10), ed = new Date(new Date(r.end_at).getTime() - 864e5).toISOString().slice(0, 10);
    const w = tripWords(r.title + " " + (r.location || ""));
    const dup = (have || []).some((t: any) => (t.title === r.title && t.start_date === sd) || (t.start_date && t.start_date <= (ed < sd ? sd : ed) && (t.end_date || t.start_date) >= sd && tripWords(t.title + " " + (t.destination || "")).some((x) => w.includes(x))));
    if (dup) continue;
    const { data: nt } = await admin.from("exec_trips").insert({ desk_id: desk.id, title: r.title, destination: r.location || r.title.replace(/^.*?\bto\b\s*/i, ""), start_date: sd, end_date: ed < sd ? sd : ed,
      kind: /brazil|brasil|mexico|canada|uk|london|paris|africa|asia|europe|costa rica|international/i.test(r.title + (r.location || "")) ? "international" : "domestic", notes: "From TripIt" }).select("id, title, destination, start_date, end_date").single();
    if (nt) { (have || []).push(nt); trips++; }
  }
  const { data: mine } = await admin.from("exec_cal_events").select("id, google_id").eq("desk_id", desk.id).eq("connection_id", conn.id).gte("start_at", tmin).lte("start_at", tmax);
  const gone = (mine || []).filter((x: any) => !keep.has(x.google_id)).map((x: any) => x.id);
  for (let i = 0; i < gone.length; i += 100) await admin.from("exec_cal_events").delete().in("id", gone.slice(i, i + 100));
  return `${rows.length} TripIt items${trips ? `, ${trips} new trip${trips === 1 ? "" : "s"}` : ""}`;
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
  const j = await pcoFetch(s, "/calendar/v2/event_instances?filter=future&order=starts_at&per_page=100&include=event");
  const evs = new Map((j.included || []).filter((x: any) => x.type === "Event").map((x: any) => [x.id, x]));
  let meId = conn.config?.pco_person_id || null;
  if (!meId) { try { meId = (await pcoFetch(s, "/people/v2/me")).data?.id || null; if (meId) await admin.from("exec_connections").update({ config: { ...(conn.config || {}), pco_person_id: meId } }).eq("id", conn.id); } catch { /* skip */ } }
  // Buckets Chelsea asked for: his events · Sunday services · church-wide · room bookings · group requests (registrations come from Ticket Tailor / manual)
  const bucketOf = (ev: any) => {
    const a = ev?.attributes || {}; const name = String(a.name || "");
    if (a.approval_status === "P") return "requests";
    if (meId && ev?.relationships?.owner?.data?.id === meId) return "his";
    if (/sunday|service|worship|gathering|celebration/i.test(name) && a.visible_in_church_center !== false) return "sunday";
    if (a.visible_in_church_center) return "church";
    return "rooms";
  };
  const rows = (j.data || []).map((i: any) => {
    const ev: any = evs.get(i.relationships?.event?.data?.id) || {};
    const e: any = ev.attributes || {};
    return { desk_id: desk.id, source: "planning_center", external_id: i.id, title: e.name || "Event", starts_at: i.attributes.starts_at,
      ends_at: i.attributes.ends_at, location: i.attributes.location || null, url: i.attributes.church_center_url || null, bucket: bucketOf(ev), updated_at: new Date().toISOString() };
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
      location: e.venue?.name || null, bucket: "registrations", tickets_sold: Number(e.total_issued_tickets ?? 0), capacity: cap, url: e.url || null, updated_at: new Date().toISOString() };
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
    else if (conn.provider === "tripit") detail = await syncTripit(desk, conn);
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
  if (conn.provider === "tripit") { const evs = await tripitFeed(s); return `TripIt feed found (${evs.length} items)`; }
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
    const manageOps = ["google_start", "save_key", "save_config", "disconnect", "sync", "gmail_draft", "test", "retriage", "calendars"];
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
        if (!["planning_center", "ticket_tailor", "expensify", "basecamp", "tripit"].includes(provider)) return json({ error: "Unknown provider" }, 400);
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
      case "email_body": {
        const e = body._email;
        if (!e.connection_id || e.gmail_id?.startsWith("demo-")) return json({ body: e.snippet || "", to: "", cc: "", attachments: [] });
        const tok = await googleToken(e.connection_id);
        const m = await gget(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${e.gmail_id}?format=full`);
        const b = bodyOf(m.payload);
        const text = (b.text || htmlToText(b.html)).replace(/\r/g, "").slice(0, 60000);
        let marked = false;
        if ((m.labelIds || []).includes("UNREAD") && body.mark_read !== false) {
          try { await gsend(tok, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${e.gmail_id}/modify`, { removeLabelIds: ["UNREAD"] }); marked = true; } catch { /* needs reconnect; fine */ }
        }
        if (marked || !e.is_read) await admin.from("exec_emails").update({ is_read: marked || e.is_read, updated_at: new Date().toISOString() }).eq("id", e.id);
        return json({ body: text, html: b.html ? b.html.slice(0, 200000) : null, to: hdr(m, "To"), cc: hdr(m, "Cc"), date: hdr(m, "Date"),
          attachments: attachmentsOf(m.payload).map((a: any) => ({ name: a.name, size: a.size })), labels: m.labelIds || [] });
      }
      case "email_action": {
        const e = body._email; const act = String(body.action || "");
        const now = new Date().toISOString();
        const real = e.connection_id && !e.gmail_id?.startsWith("demo-");
        const local: Record<string, any> = { archive: { status: "archived" }, trash: { status: "trashed" }, read: { is_read: true }, unread: { is_read: false },
          done: { status: "done" }, reopen: { status: "open" }, label: body.move ? { status: "filed" } : {}, reply: { answered: true, is_read: true } };
        if (!(act in local)) return json({ error: "Unknown action" }, 400);
        if (real && act !== "done" && act !== "reopen") {
          const tok = await googleToken(e.connection_id);
          const base = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${e.gmail_id}`;
          if (act === "archive") await gsend(tok, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${e.thread_id}/modify`, { removeLabelIds: ["INBOX"] });
          if (act === "trash") await gsend(tok, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${e.thread_id}/trash`);
          if (act === "read") await gsend(tok, base + "/modify", { removeLabelIds: ["UNREAD"] });
          if (act === "unread") await gsend(tok, base + "/modify", { addLabelIds: ["UNREAD"] });
          if (act === "label") {
            if (!body.label_id) return json({ error: "Pick a folder" }, 400);
            await gsend(tok, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${e.thread_id}/modify`, { addLabelIds: [body.label_id], removeLabelIds: body.move ? ["INBOX"] : [] });
          }
          if (act === "reply") {
            const text = String(body.body || "").trim();
            if (!text) return json({ error: "Write the reply first" }, 400);
            const orig = await gget(tok, base + "?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Cc&metadataHeaders=To&metadataHeaders=Reply-To");
            const mid = hdr(orig, "Message-ID"); const refs = hdr(orig, "References");
            const prof = await gget(tok, "https://gmail.googleapis.com/gmail/v1/users/me/profile");
            const meAddr = String(prof.emailAddress || "").toLowerCase();
            const to = hdr(orig, "Reply-To") || e.from_email;
            const others = body.reply_all ? [hdr(orig, "To"), hdr(orig, "Cc")].join(",").split(",").map((x) => x.trim()).filter((x) => x && !x.toLowerCase().includes(meAddr) && !x.toLowerCase().includes(String(e.from_email).toLowerCase())) : [];
            const raw = [`To: ${to}`, others.length ? `Cc: ${others.join(", ")}` : "", `Subject: ${/^re:/i.test(e.subject || "") ? e.subject : "Re: " + (e.subject || "")}`,
              mid ? `In-Reply-To: ${mid}` : "", mid ? `References: ${(refs ? refs + " " : "") + mid}` : "", "Content-Type: text/plain; charset=UTF-8", "", text].filter((l, i, arr) => l !== "" || i === arr.length - 2).join("\r\n");
            await gsend(tok, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { raw: b64e(raw), threadId: e.thread_id });
            if (body.archive_after) { await gsend(tok, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${e.thread_id}/modify`, { removeLabelIds: ["INBOX", "UNREAD"] }); local.reply.status = "archived"; }
          }
        }
        await admin.from("exec_emails").update({ ...local[act], updated_at: now, ...(act === "reply" ? { draft_reply: null } : {}) }).eq("id", e.id);
        return json({ ok: true });
      }
      case "labels": {
        const tok = await googleToken(conn.id);
        const j = await gget(tok, "https://gmail.googleapis.com/gmail/v1/users/me/labels");
        return json({ labels: (j.labels || []).filter((l: any) => l.type === "user").map((l: any) => ({ id: l.id, name: l.name })).sort((a: any, b: any) => a.name.localeCompare(b.name)) });
      }
      case "calendars": {
        const tok = await googleToken(conn.id);
        const cl = await gget(tok, "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=100");
        return json({ calendars: (cl.items || []).map((c: any) => ({ id: c.id, name: c.summaryOverride || c.summary, primary: !!c.primary, selected: !!c.selected, color: c.backgroundColor })) });
      }
      case "retriage": {
        const { data: desk } = await admin.from("exec_desks").select("*").eq("id", deskId).single();
        const { data: conns } = await admin.from("exec_connections").select("id, config").eq("desk_id", deskId).eq("provider", "google");
        let n = 0;
        for (const c of conns || []) {
          const { data: ems } = await admin.from("exec_emails").select("*").eq("desk_id", deskId).eq("connection_id", c.id).eq("status", "open").eq("is_demo", false).order("received_at", { ascending: false }).limit(60);
          for (let i = 0; i < (ems || []).length; i += 30) {
            const chunk = ems!.slice(i, i + 30);
            const tri = await triage(desk, chunk.map((m: any) => ({ id: m.id, from: `${m.from_name} <${m.from_email}>`, subject: m.subject, date: m.received_at, snippet: m.snippet, unread: !m.is_read })), c.config?.inbox_role || "exec");
            const ids = new Set(chunk.map((m: any) => m.id));
            for (const t of tri.filter((x: any) => ids.has(x.id))) {
              let ok = ["urgent", "needs_action", "fyi", "low"].includes(t.triage) ? t.triage : "fyi";
              if ((c.config?.inbox_role || "exec") !== "exec" && ok === "urgent") ok = "needs_action";
              await admin.from("exec_emails").update({ triage: ok, reason: t.reason || null, kind: t.kind || "other", expires_at: t.expires ? t.expires + "T23:59:00Z" : null }).eq("id", t.id);
              n++;
            }
          }
        }
        return json({ ok: true, sorted: n });
      }
      default: return json({ error: "Unknown op" }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
