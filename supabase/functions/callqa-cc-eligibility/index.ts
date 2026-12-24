// callqa-cc-eligibility — should this booked call count toward card capture? (issue #136, 2026-12-08)
// Asked by Kerri Denter, approved by Becky Jackson.
//
// CSRs are measured on asked_for_cc / collected_cc. On warranty calls, follow-ups about a technician's
// visit, and commercial accounts there is no reason to ask for a card, so the AI reads each booked call
// and flags those. Flagged calls are left out of the card ask rate and capture rate
// (see supabase/migrations/20261208_callqa_cc_skip*.sql).
//
// Writes ai_qa_reviews.cc_skip_reason ('warranty' | 'tech_followup' | 'commercial' | null),
// cc_skip_note (one plain sentence) and cc_checked_at.
//
// Body (all optional):
//   review_id  = uuid      -> check just this review (re-checks even if already checked)
//   limit      = N         -> how many unchecked booked calls to do this run (default 40, max 100)
//   since      = 'YYYY-MM-DD' -> only calls created on/after this date (default 2026-11-01)
//   dry_run    = true      -> return the decisions, write nothing
// Runs every 5 minutes from cron (newest first), so it also works back through older booked calls.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MANAGER_ROLES = ["owner", "admin", "asc", "certification", "quality", "marketing"];
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-callqa-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function getSecret(k: string) { const { data } = await admin.from("integration_secrets").select("value").eq("key", k).maybeSingle(); return data?.value ?? null; }
async function authed(req: Request): Promise<boolean> {
  const configured = await getSecret("callqa_webhook_secret"); const provided = req.headers.get("x-callqa-secret");
  if (configured && provided === configured) return true;
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (bearer && bearer === SERVICE_KEY) return true;
  if (bearer) { const { data: u } = await admin.auth.getUser(bearer); if (u?.user) { const { data: prof } = await admin.from("profiles").select("role, is_admin").eq("id", u.user.id).maybeSingle(); if (prof && (prof.is_admin || MANAGER_ROLES.includes((prof.role || "").toLowerCase()))) return true; } }
  return false;
}

const SYSTEM = `You review phone calls to a home-services company (mostly garage doors). On booked service calls, CSRs are expected to ask the customer for a credit or debit card to hold the appointment. Decide whether that expectation applies to THIS call.

Answer with ONE of these:
- warranty: the visit is warranty work, or the customer is calling about a repair/install that is under warranty (no charge expected).
- tech_followup: a follow-up about a technician's visit or work already done (callback, return trip to finish or fix a job, status check on a job in progress, question about what the tech did, reschedule of an existing job).
- commercial: the customer is a business / commercial account (property manager, business location, commercial door, billed on account).
- none: a normal new service booking where asking for a card is appropriate.

If unsure, answer none. Reply with ONLY a JSON object: {"type":"warranty|tech_followup|commercial|none","why":"one short plain-English sentence"}`;

const TYPES = ["warranty", "tech_followup", "commercial"];

async function classify(key: string, r: any): Promise<{ type: string | null; why: string | null }> {
  const call = r.call || {};
  const tx = String(call.transcript || "").slice(0, 12000);
  const user = `Company: ${call.brand || "unknown"}
Call summary: ${r.summary || "(none)"}
What the customer wanted: ${r.opportunity_context || "(not noted)"}
Topics: ${(r.topics || []).join(", ") || "(none)"}
Transcript:
${tx || "(no transcript)"}`;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-5", max_tokens: 200, system: SYSTEM, messages: [{ role: "user", content: user }] }),
  });
  const j = await res.json(); if (!res.ok) throw new Error(`anthropic ${res.status}`);
  const t = (j.content || []).map((c: any) => c.text || "").join("");
  const m = t.match(/\{[\s\S]*\}/); if (!m) throw new Error("no JSON in reply");
  const o = JSON.parse(m[0]);
  const type = TYPES.includes(String(o.type)) ? String(o.type) : null;
  return { type, why: type ? String(o.why || "").slice(0, 300) || null : null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (!(await authed(req))) return json({ error: "Not allowed." }, 401);
    const body = await req.json().catch(() => ({}));
    const key = await getSecret("anthropic_api_key"); if (!key) return json({ error: "No AI key set up." }, 500);
    const dry = body.dry_run === true;
    const sel = "id, summary, opportunity_context, topics, outcome, call:ai_qa_calls!inner(brand, transcript)";
    let q = admin.from("ai_qa_reviews").select(sel);
    if (typeof body.review_id === "string") q = q.eq("id", body.review_id);
    else {
      const since = /^\d{4}-\d{2}-\d{2}$/.test(String(body.since || "")) ? body.since : "2026-11-01";
      q = q.eq("outcome", "Booked").is("cc_checked_at", null).gte("created_at", since).order("created_at", { ascending: false }).limit(Math.min(Number(body.limit) || 40, 100));
    }
    const { data: rows, error } = await q; if (error) throw error;
    const out: any[] = [];
    const todo = [...(rows || [])];
    const worker = async () => {
      for (let r = todo.shift(); r; r = todo.shift()) {
        try {
          const d = await classify(key, r);
          if (!dry) await admin.from("ai_qa_reviews").update({ cc_skip_reason: d.type, cc_skip_note: d.why, cc_checked_at: new Date().toISOString() }).eq("id", r.id);
          out.push({ id: r.id, ...d });
        } catch (e) { out.push({ id: r.id, error: String((e as Error)?.message ?? e) }); }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    console.log(JSON.stringify({ checked: out.length, skipped: out.filter((x) => x.type).length, errors: out.filter((x) => x.error).length }));
    return json({ checked: out.length, results: out });
  } catch (e) { return json({ error: String((e as Error)?.message ?? e) }, 500); }
});
