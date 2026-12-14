// callrail-hook — CallRail webhook receiver (12/14/2026, Rob #129). verify_jwt = false.
// CallRail → Settings → Integrations → Webhooks: paste the URL shown in Inbound → "CallRail" (…/callrail-hook?k=<token>)
// into "Pre-Call Webhook" (and optionally "Post-Call Webhook"). Each call's tracking number + source is saved in
// callrail_calls and tied to the matching inbound call (same caller, within minutes) by callrail_link().
// No AI, no per-call cost. Token: integration_secrets.callrail_hook_token.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
const str = (v: unknown, n = 300) => (v == null || v === "" ? null : String(v).trim().slice(0, n));
function e164(v: unknown) {
  const d = String(v ?? "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  return d ? "+" + d : null;
}

Deno.serve(async (req) => {
  if (req.method === "GET") return json({ ok: true, note: "CallRail webhook endpoint" });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const k = new URL(req.url).searchParams.get("k") || "";
  const { data: sec } = await db.from("integration_secrets").select("value").eq("key", "callrail_hook_token").maybeSingle();
  if (!sec?.value || k !== sec.value) return json({ error: "Bad token" }, 401);

  // CallRail sends JSON (newer webhooks) or form fields (legacy); accept both.
  let p: any = {};
  const ct = req.headers.get("content-type") || "";
  const body = await req.text();
  try { p = ct.includes("json") ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body)); } catch { p = {}; }
  if (p?.call && typeof p.call === "object") p = { ...p.call, ...p };

  const id = str(p.resource_id || p.id || p.call_id, 80);
  const row = {
    callrail_id: id,
    company: str(p.company_name || p.company_id, 120),
    customer_e164: e164(p.customer_phone_number || p.callernum || p.caller_number),
    tracking_number: e164(p.tracking_phone_number || p.trackingnum || p.tracking_number),
    business_number: e164(p.business_phone_number || p.destinationnum),
    source: str(p.source || p.source_name || p.utm_source, 120),
    campaign: str(p.campaign || p.utm_campaign, 160),
    medium: str(p.medium || p.utm_medium, 80),
    keyword: str(p.keywords || p.keyword || p.utm_term, 160),
    landing_page: str(p.landing_page_url || p.landingpage, 500),
    started_at: (() => { const t = new Date(p.start_time || p.datetime || ""); return isNaN(t.getTime()) ? null : t.toISOString(); })(),
    raw: p,
  };
  if (!row.customer_e164) return json({ ok: true, skipped: "no caller number" });

  const up = id
    ? await db.from("callrail_calls").upsert(row, { onConflict: "callrail_id" }).select("id").single()
    : await db.from("callrail_calls").insert(row).select("id").single();
  if (up.error) { console.error(up.error.message); return json({ error: "save failed" }, 500); }
  const { data: linked } = await db.rpc("callrail_link", { p_cr: up.data.id });
  return json({ ok: true, linked: !!linked });
});
