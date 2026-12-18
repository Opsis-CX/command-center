// csr-my-sessions — "My sessions" in the CSR Coaching Hub (Becky 12/18/2026).
// A CSR login sees its own coaching session notes (1:1s and group trainings), rewritten for the CSR by AI.
// Sources: _csr_session_sources(hub_people.id) — the same notes/summaries managers see on the CSR's page.
// Rewrites are cached in csr_session_recaps (keyed by source, rebuilt when the source text changes).
// Only CSR logins (profiles.role = 'csr') whose Coaching Hub is open; nobody else's sessions, ever.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODEL = Deno.env.get("QA_ASK_MODEL") || "claude-sonnet-4-6";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });
const MAX_NEW = 6; // rewrites built per request; the rest come on the next load
const strs = (a: unknown, n: number) => (Array.isArray(a) ? a : []).filter((x) => typeof x === "string" && x.trim()).slice(0, n).map((x) => String(x).trim().slice(0, 400));

async function recapFor(src: any, csr: { first: string; brand: string }, client: string) {
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY"); if (!apiKey) throw new Error("AI key missing");
  const system = `You rewrite a coaching session summary so the CSR it is about can read it in their own Coaching Hub.
The summary was written for the coaching team and managers. Rewrite it for ${csr.first}, a customer service rep at ${csr.brand}.
Rules:
- Speak to ${csr.first} directly ("you"). Warm, encouraging, specific, plain words. Short.
- ${src.group ? "This was a GROUP training. Say what the session covered and what " + csr.first + " should do on calls. Never name or describe any other attendee." : "This was a 1:1 session with their coach."}
- Keep the CSR's own numbers and what they did well. Frame anything to improve as a next step, never as a criticism or a low score.
- Never mention: other CSRs, managers' opinions, discipline, HR, pay, staffing complaints, logins, passwords, scorecards, or anything the coach "offered to send".
- Don't invent anything that isn't in the summary.
- The call flow is: Introduce, Listen, Collect info, Sell the appointment, Confirm & thank.
- Example lines must never state a policy, price, fee, payment timing or promise that isn't in the summary (e.g. never say when a card is charged). A greeting line ends with "How can I help you?".
Return JSON only:
{"headline":"<one sentence, what this session was about for you>",
 "went_well":["<0-3 short bullets about what you're doing well; [] if the summary gives none>"],
 "focus":["<1-3 short bullets: what to work on next>"],
 "try_saying":["<0-2 example lines you could say on a call, in a CSR's voice, using ${csr.brand.replace(/\s+(Overhead Door|Garage Doors?|Door|Doors)$/i, "")} as the brand>"]}`;
  const user = `SESSION: ${src.title || "Coaching session"} (${src.date})\nCOACH: ${src.coach}\n\nSUMMARY:\n${src.body}`;
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 900, system, messages: [{ role: "user", content: user }] }) });
  const j = await r.json(); if (!r.ok) throw new Error("AI: " + (j?.error?.message || r.status));
  const u = j?.usage || {};
  db.from("ai_usage_log").insert({ fn: "csr-my-sessions", feature: "CSR session recap", model: j?.model || null, input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0,
    cache_write_tokens: u.cache_creation_input_tokens || 0, cache_read_tokens: u.cache_read_input_tokens || 0, client_id: client }).then(() => {}, () => {});
  const t = String((j.content || []).find((x: any) => x.type === "text")?.text || "");
  const o = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  return { headline: String(o.headline || "").trim().slice(0, 300), went_well: strs(o.went_well, 3), focus: strs(o.focus, 3), try_saying: strs(o.try_saying, 2) };
}

// Session title as the CSR sees it: no "Pamela / GarageCo:" prefix, no internal jargon.
function niceTitle(src: any) {
  let t = String(src.title || "").replace(/^[^/]*\/\s*GarageCo:\s*/i, "").replace(/^CSR call standard rollout\s*-\s*/i, "").trim();
  if (!src.group && /^(touch ?base|qa|touchbase qa)?$/i.test(t.replace(/\s+/g, " "))) t = "";
  if (!src.group && /touch ?base/i.test(t)) t = "1:1 check-in";
  return t || (src.group ? "Group training" : "1:1 coaching");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    let uid: string;
    const asUser = req.headers.get("x-as-user"), secretHdr = req.headers.get("x-callqa-secret");
    if (asUser && secretHdr) { // server-side checks only (same secret as the other portal functions)
      const { data: sec } = await db.from("integration_secrets").select("value").eq("key", "callqa_webhook_secret").maybeSingle();
      if (!sec?.value || secretHdr !== sec.value || !/^[0-9a-f-]{36}$/i.test(asUser)) return json({ error: "Please sign in again." }, 401);
      uid = asUser;
    } else {
      const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (!bearer) return json({ error: "Please sign in again." }, 401);
      const { data: u } = await db.auth.getUser(bearer);
      if (!u?.user) return json({ error: "Please sign in again." }, 401);
      uid = u.user.id;
    }
    const { data: prof } = await db.from("profiles").select("full_name, role, is_active, client_id, portal_brand").eq("id", uid).maybeSingle();
    if (!prof || prof.is_active === false || String(prof.role || "").toLowerCase() !== "csr" || !prof.client_id) return json({ error: "You don't have access to that." }, 403);
    const { data: closed } = await db.rpc("csr_hub_closed_for", { p_uid: uid });
    if (closed) return json({ sessions: [] });
    const { data: hp } = await db.from("hub_people").select("id, name, brand").eq("client_id", prof.client_id).eq("profile_id", uid).limit(1).maybeSingle();
    if (!hp) return json({ sessions: [] });
    const { data: srcs, error } = await db.rpc("_csr_session_sources", { p_hub: hp.id });
    if (error) throw new Error(error.message);
    const list: any[] = srcs || [];
    const keys = list.map((s) => s.key);
    const { data: cached } = keys.length ? await db.from("csr_session_recaps").select("source_key, source_hash, recap").in("source_key", keys) : { data: [] as any[] };
    const have: Record<string, any> = {}; (cached || []).forEach((c: any) => { have[c.source_key] = c; });
    const csr = { first: String(prof.full_name || hp.name || "there").split(" ")[0], brand: hp.brand || prof.portal_brand || "your company" };
    const todo = list.filter((s) => !have[s.key] || have[s.key].source_hash !== s.hash).slice(0, MAX_NEW);
    await Promise.all(todo.map(async (s) => {
      try {
        const recap = await recapFor(s, csr, prof.client_id);
        const row = { source_key: s.key, client_id: prof.client_id, hub_person_id: hp.id, session_date: s.date, source_hash: s.hash, recap };
        await db.from("csr_session_recaps").upsert(row);
        have[s.key] = row;
      } catch (e) { console.error("recap", s.key, String((e as Error)?.message ?? e)); }
    }));
    const sessions = list.filter((s) => have[s.key] && have[s.key].source_hash === s.hash).map((s) => ({
      date: s.date, title: niceTitle(s), coach: s.group ? "Group training" : s.coach, group: !!s.group, ...have[s.key].recap,
    }));
    return json({ sessions, pending: list.length - sessions.length });
  } catch (e) {
    console.error(String((e as Error)?.message ?? e));
    return json({ error: "Couldn’t load your sessions. Try again in a minute." }, 500);
  }
});
