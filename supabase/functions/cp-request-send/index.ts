// cp-request-send: emails a saved Cedar Park request (cp_requests). Becky 12/22: Macy's team wants email.
// Same-day -> Residential Service + dispatch; callback -> Residential Service only.
// Settings: qa_program_settings.cedar_park_requests = { mode: "test"|"live", test_to: [], same_day: [], callback: [] }.
//   test = every email goes to test_to only, with [TEST] in the subject.
// Auth: the signed-in person (cp_request_can_send checks their boxes), or x-callqa-secret for our own checks.
// Body: { id }. Sender: portal Gmail (integration_secrets portal_*).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const secret = async (k: string) => (await db.from("integration_secrets").select("value").eq("key", k).maybeSingle()).data?.value || null;
// Subjects are plain ASCII on one line, and everything else is entity-encoded: denomailer garbles other characters.
const ascii = (s: unknown) => String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim();
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, "<br>").replace(/[^\x20-\x7e]/gu, (c) => `&#${c.codePointAt(0)};`);
const phone = (p: string) => `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`;
const nice = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", timeZone: "UTC" });
const ct = (t: string) => new Date(t).toLocaleString("en-US", { timeZone: "America/Chicago", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ") + " Central";

function build(r: any, by: string) {
  const d = r.details, same = r.kind === "same_day", name = `${r.first_name} ${r.last_name}`;
  const title = same ? `SAME DAY: ${d.emergency || d.issues?.[0]}, ${d.zip}, ${name}` : `CALLBACK: ${d.reason}, ${name}`;
  const rows = (same ? [
    ["Wanted", `${d.slot || "Today"}, ${nice(r.day)}`], ["Status shown", d.status], ["Emergency", d.emergency], ["Issues", d.issues?.join(", ")],
    ["Phone", phone(r.phone)], ["Email", d.email], ["Address", `${d.street}, ${d.city}, ${d.state} ${d.zip}`], ["Gate code", d.gate], ["Used us before", d.used],
    ["Garage", d.garage], ["Warranty", d.warranty ? "Caller believes it's under warranty" : ""], ["Details", d.more],
    ["Fees told", d.emergency ? "$55 trip charge and $75 emergency fee" : "$55 trip charge"],
  ] : [["Phone", phone(r.phone)], ["Best time", d.best_time], ["Needs", d.need], ["Email", d.email], ["Used us before", d.used]])
    .concat([["Taken by", `${by}, ${ct(r.at)}`]]).filter((x) => x[1]);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;color:#0A181D"><div style="background:${same ? "#86200F" : "#00677D"};color:#ffffff;padding:14px 18px;font-size:17px;font-weight:bold">${esc(title)}</div><table style="width:100%;border-collapse:collapse;border:1px solid #D5E5EB">` +
    rows.map(([k, v]) => `<tr><td style="padding:7px 18px;width:120px;color:#45606A;font-size:14px;vertical-align:top">${esc(k)}</td><td style="padding:7px 18px 7px 0;font-size:14px;vertical-align:top">${esc(v)}</td></tr>`).join("") +
    `</table><div style="padding:10px 0;font-size:12px;color:#45606A">Request ${r.id}, sent by Opsis CX.</div></div>`;
  return { subject: ascii(title).slice(0, 180), html, text: ascii(title) + "\n\n" + rows.map(([k, v]) => `${k}: ${ascii(v)}`).join("\n") };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let id = 0; try { id = Number((await req.json())?.id); } catch { /* empty */ }
  if (!Number.isSafeInteger(id) || id < 1) return json({ error: "Which request?" }, 400);
  try {
    const own = req.headers.get("x-callqa-secret");
    if (!own || own !== await secret("callqa_webhook_secret")) {
      const me = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
      const { data: ok, error } = await me.rpc("cp_request_can_send", { p_id: id });
      if (error || ok !== true) return json({ error: "You can't send this request." }, 403);
    }
    const { data: cfg } = await db.from("qa_program_settings").select("value").eq("key", "cedar_park_requests").maybeSingle();
    const c: any = cfg?.value || {}, live = c.mode === "live";
    const { data: claim, error: ce } = await db.rpc("cp_request_claim", { p_id: id });
    if (ce) throw new Error(ce.message);
    if (claim?.state === "sent") return json({ ok: true, already: true, live });
    if (claim?.state !== "claimed") return json({ error: "This request is being sent right now. Check the Requests tab in a minute." }, 409);
    try {
      const to: string[] = live ? (c[claim.row.kind] || []) : (c.test_to || []);
      if (!to.length) throw new Error("no email address is set up");
      const user = await secret("portal_gmail_user"), pass = await secret("portal_gmail_app_pass");
      if (!user || !pass) throw new Error("the sending mailbox is not set up");
      const from = ((await secret("portal_from")) || user).match(/[^\s<>]+@[^\s<>]+/)![0];
      const m = build(claim.row, claim.by || "Opsis CX");
      const smtp = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: user, password: pass } } });
      try { await smtp.send({ from: `Opsis CX for Cedar Park <${from}>`, replyTo: (await secret("portal_reply_to")) || user, to, subject: (live ? "" : "[TEST] ") + m.subject, content: m.text, html: m.html }); }
      finally { try { await smtp.close(); } catch { /* already closed */ } }
      const { error } = await db.from("cp_requests").update({ sent_at: new Date().toISOString(), sent_via: "email", sent_to: to, sending_at: null }).eq("id", id);
      if (error) console.error("sent but not marked", id, error.message);
      return json({ ok: true, live });
    } catch (e) {
      await db.from("cp_requests").update({ sending_at: null }).eq("id", id);
      throw e;
    }
  } catch (e) {
    console.error("cp-request-send", id, String((e as Error)?.message ?? e));
    return json({ error: "The email didn't go out." }, 500);
  }
});
