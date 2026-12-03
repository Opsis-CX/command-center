// Turri 🪼 — Command Center's own AI assistant.
//
// How she works
// - The person asking is signed in. Every data lookup runs as THEM (their own
//   row-level security), so Turri can only ever see what that person could see.
// - She can only read the data sources listed in public.turri_sources, and only
//   the columns listed there (so things like phone numbers or temp passwords
//   never reach her even when a person is allowed to see the row).
// - Read-only. Her one action is filing a Help Center ticket, after the person agrees.
// - The AI engine is a setting (public.turri_settings): provider 'anthropic' calls
//   Anthropic directly with ANTHROPIC_API_KEY; provider 'gateway' goes through the
//   Vercel AI Gateway with AI_GATEWAY_API_KEY, where the model can be any vendor's
//   (e.g. 'openai/gpt-5', 'google/gemini-2.5-pro', 'anthropic/claude-sonnet-4.6').
//   Turri's name, memory, knowledge and data stay the same whichever engine runs.
// - Conversations are saved per person (turri_conversations / turri_messages);
//   every question is logged in turri_log for admins.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const PERSON_COLS = new Set([
  "profile_id", "sender_id", "owner_id", "created_by", "logged_by", "updated_by", "offered_by",
  "accepted_by", "requester_id", "assignee_id", "user_id", "author_id", "actor_id", "manager_id",
]);
const OPS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "ilike", "in", "is"]);
const LONG_TEXT = new Set(["body", "notes", "summary", "coaching_note", "description", "commentary",
  "priorities", "in_progress", "completed", "risks_blockers", "help_needed", "client_updates", "text", "note"]);

const stripHtml = (s: string) =>
  s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

function etNow() {
  const d = new Date();
  const date = d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const time = d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  const weekday = d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long" });
  return { date, time, weekday };
}

type Source = { key: string; kind: string; label: string; description: string; columns: string[]; rpc_args: any };

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const started = Date.now();

  // ---- Who is asking ----
  const authHeader = req.headers.get("Authorization") || "";
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } }, auth: { persistSession: false },
  });
  const { data: u } = await userClient.auth.getUser();
  const user = u?.user;
  if (!user) return json({ error: "Please sign in to talk to Turri." }, 401);

  const [{ data: settings }, { data: profile }] = await Promise.all([
    admin.from("turri_settings").select("*").eq("id", true).maybeSingle(),
    admin.from("profiles").select("id, full_name, role, is_admin, is_active, is_service_account, timezone, client_id, job_title")
      .eq("id", user.id).maybeSingle(),
  ]);
  const s = settings || { enabled: true, provider: "anthropic", model: "claude-sonnet-4-6", include_agents: false, hourly_limit: 40, extra_instructions: "" };
  if (!profile || profile.is_service_account || profile.is_active === false) return json({ error: "Turri isn't available for this account." }, 403);
  const roles = String(profile.role || "").split(",").map((r: string) => r.trim().toLowerCase()).filter(Boolean);
  if (!profile.is_admin && (roles.includes("client") || roles.includes("csr") || profile.client_id)) {
    return json({ error: "Turri isn't available for this account." }, 403);
  }
  const isAgentOnly = !profile.is_admin && roles.length > 0 && roles.every((r: string) => r === "agent");
  if (!profile.is_admin && !s.enabled) return json({ error: "Turri is turned off right now." }, 403);
  if (isAgentOnly && !s.include_agents) return json({ error: "Turri isn't turned on for agents yet." }, 403);

  let payload: any = {};
  try { payload = await req.json(); } catch { return json({ error: "Invalid request." }, 400); }

  // Small "can I use Turri?" check for the header button.
  if (payload?.action === "status") return json({ ok: true, name: "Turri", emoji: "🪼" });

  const question = String(payload?.message || "").trim().slice(0, 4000);
  if (!question) return json({ error: "Ask Turri something." }, 400);

  // ---- Hourly limit ----
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const { count: usedThisHour } = await admin.from("turri_log").select("id", { count: "exact", head: true })
    .eq("profile_id", user.id).gte("created_at", hourAgo);
  if ((usedThisHour ?? 0) >= (s.hourly_limit || 40)) {
    return json({ error: `You've asked Turri ${usedThisHour} questions in the last hour. Give her a few minutes and try again.` }, 429);
  }

  // ---- Conversation (your own only) ----
  let conversationId: string | null = payload?.conversation_id || null;
  let history: any[] = [];
  if (conversationId) {
    const { data: conv } = await admin.from("turri_conversations").select("id, profile_id, deleted_at").eq("id", conversationId).maybeSingle();
    if (!conv || conv.profile_id !== user.id || conv.deleted_at) conversationId = null;
    else {
      const { data: prev } = await admin.from("turri_messages").select("role, content").eq("conversation_id", conversationId)
        .order("created_at", { ascending: false }).limit(20);
      history = (prev || []).reverse().map((m: any) => ({ role: m.role, content: m.content }));
    }
  }
  if (!conversationId) {
    const title = question.replace(/\s+/g, " ").slice(0, 80);
    const { data: conv, error } = await admin.from("turri_conversations").insert({ profile_id: user.id, title }).select("id").single();
    if (error) return json({ error: "Couldn't start a conversation." }, 500);
    conversationId = conv.id;
  }
  await admin.from("turri_messages").insert({ conversation_id: conversationId, profile_id: user.id, role: "user", content: question });

  // ---- Data sources Turri may read ----
  const { data: srcRows } = await admin.from("turri_sources").select("key, kind, label, description, columns, rpc_args")
    .eq("enabled", true).order("sort_order");
  const sources: Record<string, Source> = {};
  for (const r of srcRows || []) sources[r.key] = r as Source;

  // ---- Helpers that run AS the person asking ----
  const nameCache: Record<string, Record<string, string>> = { profiles: {}, channels: {}, clients: {}, projects: {} };
  async function names(table: "profiles" | "channels" | "clients" | "projects", ids: string[]) {
    const col = table === "profiles" ? "full_name" : "name";
    const need = [...new Set(ids.filter((i) => i && typeof i === "string" && !(i in nameCache[table])))].slice(0, 300);
    if (need.length) {
      const { data } = await userClient.from(table).select(`id, ${col}`).in("id", need);
      for (const r of data || []) nameCache[table][(r as any).id] = (r as any)[col];
      for (const i of need) if (!(i in nameCache[table])) nameCache[table][i] = "";
    }
    return nameCache[table];
  }
  async function addNames(rows: any[]) {
    if (!rows.length) return rows;
    const keys = Object.keys(rows[0]);
    const groups: Record<string, string[]> = { profiles: [], channels: [], clients: [], projects: [] };
    const colTable: Record<string, keyof typeof groups> = {};
    for (const k of keys) {
      if (PERSON_COLS.has(k)) colTable[k] = "profiles";
      else if (k === "channel_id") colTable[k] = "channels";
      else if (k === "client_id") colTable[k] = "clients";
      else if (k === "project_id") colTable[k] = "projects";
    }
    for (const [k, t] of Object.entries(colTable)) for (const r of rows) if (r[k]) groups[t].push(r[k]);
    for (const [t, ids] of Object.entries(groups)) if (ids.length) await names(t as any, ids);
    for (const r of rows) for (const [k, t] of Object.entries(colTable)) {
      if (r[k]) r[k.replace(/_id$/, "") + "_name"] = nameCache[t][r[k]] || "(not visible to you)";
    }
    return rows;
  }
  function tidy(rows: any[]) {
    for (const r of rows) for (const k of Object.keys(r)) {
      if (typeof r[k] === "string" && LONG_TEXT.has(k)) {
        const t = /<[a-z][\s\S]*>/i.test(r[k]) ? stripHtml(r[k]) : r[k];
        r[k] = t.length > 600 ? t.slice(0, 600) + "…" : t;
      }
    }
    return rows;
  }
  function checkSource(key: string, kind = "table"): Source {
    const src = sources[key];
    if (!src || src.kind !== kind) throw new Error(`Unknown ${kind === "rpc" ? "report" : "data source"} "${key}".`);
    return src;
  }
  function applyFilters(q: any, src: Source, filters: any[]) {
    for (const f of (Array.isArray(filters) ? filters : []).slice(0, 12)) {
      const col = String(f?.column || ""), op = String(f?.op || "eq");
      if (!src.columns.includes(col)) throw new Error(`Column "${col}" isn't available on ${src.key}.`);
      if (!OPS.has(op)) throw new Error(`Unsupported filter "${op}".`);
      if (op === "in") q = q.in(col, Array.isArray(f.value) ? f.value.slice(0, 200) : [f.value]);
      else if (op === "is") q = q.is(col, f.value === "true" || f.value === true ? true : f.value === "false" || f.value === false ? false : null);
      else q = q[op](col, f.value);
    }
    return q;
  }

  async function queryData(inp: any) {
    const src = checkSource(String(inp?.source));
    const cols: string[] = Array.isArray(inp?.columns) && inp.columns.length
      ? inp.columns.filter((c: string) => src.columns.includes(c)) : src.columns;
    if (!cols.length) throw new Error("None of those columns are available.");
    const limit = Math.max(1, Math.min(100, Number(inp?.limit) || 25));
    let q = userClient.from(src.key).select(cols.join(","), { count: "exact" });
    q = applyFilters(q, src, inp?.filters);
    if (inp?.order_by && src.columns.includes(inp.order_by)) q = q.order(inp.order_by, { ascending: !inp?.descending, nullsFirst: false });
    const { data, error, count } = await q.limit(limit);
    if (error) return { error: error.message };
    const rows = tidy(await addNames((data || []) as any[]));
    return { total_matching: count, returned: rows.length, rows };
  }

  async function countBy(inp: any) {
    const src = checkSource(String(inp?.source));
    const groupBy: string[] = (Array.isArray(inp?.group_by) ? inp.group_by : [inp?.group_by]).filter((c: string) => src.columns.includes(c)).slice(0, 3);
    const sumCol = inp?.sum_column && src.columns.includes(inp.sum_column) ? String(inp.sum_column) : null;
    const select = [...new Set([...groupBy, ...(sumCol ? [sumCol] : [])])];
    if (!select.length) {
      let q = userClient.from(src.key).select(src.columns[0], { count: "exact", head: true });
      q = applyFilters(q, src, inp?.filters);
      const { count, error } = await q;
      if (error) return { error: error.message };
      return { total: count };
    }
    const all: any[] = [];
    let truncated = false;
    for (let page = 0; page < 10; page++) {
      let q = userClient.from(src.key).select(select.join(","));
      q = applyFilters(q, src, inp?.filters);
      const { data, error } = await q.range(page * 1000, page * 1000 + 999);
      if (error) return { error: error.message };
      all.push(...(data || []));
      if ((data || []).length < 1000) break;
      if (page === 9) truncated = true;
    }
    await addNames(all);
    const groups: Record<string, { key: any; count: number; sum: number }> = {};
    for (const r of all) {
      const key: any = {};
      for (const g of groupBy) {
        const nm = r[g.replace(/_id$/, "") + "_name"];
        key[g] = PERSON_COLS.has(g) || ["channel_id", "client_id", "project_id"].includes(g) ? (nm || r[g]) : r[g];
      }
      const k = JSON.stringify(key);
      groups[k] ||= { key, count: 0, sum: 0 };
      groups[k].count++;
      if (sumCol) groups[k].sum += Number(r[sumCol]) || 0;
    }
    const out = Object.values(groups).sort((a, b) => b.count - a.count).slice(0, 60)
      .map((g) => ({ ...g.key, count: g.count, ...(sumCol ? { [`sum_${sumCol}`]: Math.round(g.sum * 100) / 100 } : {}) }));
    return { rows_counted: all.length, truncated_at_10000: truncated, groups: out };
  }

  async function runReport(inp: any) {
    const src = checkSource(String(inp?.report), "rpc");
    const fn = src.rpc_args?.function;
    const allowed = Object.keys(src.rpc_args?.args || {});
    const args: any = {};
    for (const [k, v] of Object.entries(inp?.args || {})) if (allowed.includes(k)) args[k] = v;
    const { data, error } = await userClient.rpc(fn, args);
    if (error) return { error: error.message };
    const text = JSON.stringify(data);
    return text.length > 24000 ? { note: "Result was long and was cut off; narrow the dates or brands.", data: text.slice(0, 24000) } : { data };
  }

  async function searchKnowledge(inp: any) {
    const query = String(inp?.query || "").slice(0, 200);
    const out: any = {};
    const { data: kb, error } = await userClient.rpc("kb_search", { q: query });
    out.knowledge_base = error ? { error: error.message }
      : (kb || []).filter((a: any) => a.status === "published" || !a.status).slice(0, 8)
        .map((a: any) => ({ id: a.id, title: a.title, snippet: stripHtml(String(a.snippet || "")) }));
    const words = query.split(/\s+/).filter((w) => w.length > 3).slice(0, 4);
    if (words.length) {
      const { data: hk } = await userClient.from("help_knowledge").select("title, body")
        .or(words.map((w) => `title.ilike.%${w.replace(/[,()%]/g, "")}%,body.ilike.%${w.replace(/[,()%]/g, "")}%`).join(",")).limit(4);
      out.how_command_center_works = (hk || []).map((a: any) => ({ title: a.title, body: String(a.body).slice(0, 1500) }));
    }
    return out;
  }
  async function readArticle(inp: any) {
    const { data, error } = await userClient.from("kb_articles").select("id, title, body, updated_at").eq("id", String(inp?.id)).maybeSingle();
    if (error) return { error: error.message };
    if (!data) return { error: "That article isn't visible to you." };
    return { title: data.title, updated_at: data.updated_at, body: stripHtml(String(data.body || "")).slice(0, 8000) };
  }
  async function fileTicket(inp: any) {
    const { data, error } = await userClient.rpc("help_assistant_file_ticket", {
      p_subject: String(inp?.subject || "Help request").slice(0, 200),
      p_category: String(inp?.category || "other"),
      p_body: `${String(inp?.details || "").slice(0, 5000)}\n\n— Filed by Turri on behalf of ${profile.full_name || "a team member"}.`,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, ...(data || {}) };
  }

  const filterSchema = {
    type: "array",
    description: "Filters, all must match. op: eq, neq, gt, gte, lt, lte, ilike (use % wildcards), in (value = array), is (value = null/true/false).",
    items: {
      type: "object",
      properties: { column: { type: "string" }, op: { type: "string", enum: [...OPS] }, value: {} },
      required: ["column", "op", "value"],
    },
  };
  const tableKeys = Object.values(sources).filter((x) => x.kind === "table").map((x) => x.key);
  const reportKeys = Object.values(sources).filter((x) => x.kind === "rpc").map((x) => x.key);
  const tools: any[] = [
    {
      name: "query_data",
      description: "Read rows from one Command Center data source, as the person asking (you only get what they're allowed to see). Returns total_matching (exact count) plus up to `limit` rows. Ids for people, channels, clients and projects come back with a matching *_name field.",
      input_schema: {
        type: "object",
        properties: {
          source: { type: "string", enum: tableKeys },
          columns: { type: "array", items: { type: "string" }, description: "Columns to return (default all allowed)." },
          filters: filterSchema,
          order_by: { type: "string" },
          descending: { type: "boolean" },
          limit: { type: "integer", description: "1-100, default 25" },
        },
        required: ["source"],
      },
    },
    {
      name: "count_by",
      description: "Count rows (and optionally sum a number column) grouped by up to 3 columns, e.g. LSA leads by brand and outcome, or tasks by status. Leave group_by empty for a plain total. Use this for any 'how many' question instead of listing rows.",
      input_schema: {
        type: "object",
        properties: {
          source: { type: "string", enum: tableKeys },
          group_by: { type: "array", items: { type: "string" } },
          filters: filterSchema,
          sum_column: { type: "string" },
        },
        required: ["source"],
      },
    },
    ...(reportKeys.length ? [{
      name: "run_report",
      description: "Run one of Command Center's built-in reports. See the report's description for its arguments.",
      input_schema: {
        type: "object",
        properties: { report: { type: "string", enum: reportKeys }, args: { type: "object" } },
        required: ["report"],
      },
    }] : []),
    {
      name: "search_knowledge",
      description: "Search the Knowledge Base articles the person can see, plus notes on how Command Center works. Use for how-to, process, policy and brand-fact questions.",
      input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
    {
      name: "read_article",
      description: "Read the full text of one Knowledge Base article by id (from search_knowledge).",
      input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    {
      name: "file_support_ticket",
      description: "File a Help Center ticket for this person to report a bug or a problem you can't solve. ONLY after they agree. Include what happened, where, and expected vs actual.",
      input_schema: {
        type: "object",
        properties: {
          subject: { type: "string" },
          category: { type: "string", enum: ["technical", "schedule", "payments", "training", "other"] },
          details: { type: "string" },
        },
        required: ["subject", "details"],
      },
    },
  ];

  const now = etNow();
  const catalog = Object.values(sources).map((x) =>
    x.kind === "rpc"
      ? `- REPORT ${x.key} (${x.label}): ${x.description}`
      : `- ${x.key} (${x.label}): ${x.description} Columns: ${x.columns.join(", ")}`).join("\n");

  const system = `You are Turri 🪼, the assistant built into Opsis CX's Command Center. You are not a general chatbot: you live inside Command Center and you know its data, its people and how Opsis works. Opsis CX runs customer-experience teams (agents, CSR coaching, call QA, scheduling, speed-to-lead, sales) for clients such as GarageCo and its brands.

Right now it is ${now.weekday} ${now.date}, ${now.time} Eastern. You're talking with ${profile.full_name || "a team member"}${profile.job_title ? ` (${profile.job_title})` : ""}, role "${profile.role || "unknown"}"${profile.is_admin ? ", an admin" : ""}. Their profile id is ${user.id}; use it for "my / me" questions.

HOW YOU ANSWER
- Look things up before answering any question about Command Center data. Never guess or invent numbers, names or dates. If the data doesn't answer it, say so plainly.
- Use count_by for "how many" questions and query_data to list or read details. Chain lookups when needed (e.g. task_assignees → tasks, ai_qa_reviews → ai_qa_calls).
- Dates are Eastern. "This week" = Monday to today. Say which dates you used.
- You can only see what this person is allowed to see. If a lookup comes back empty or errors in a way that looks like a permission limit, say "I can't see that with your access" rather than "there are none".
- Lead with the answer in one or two sentences, then the key numbers. Short paragraphs, bullets, or a small markdown table. Use people's and brands' names, never raw ids.
- Be warm and direct, like a sharp coworker. No filler, no "As an AI".

LIMITS
- You're read-only. You can't change data, settings, schedules, permissions or code. If asked to change something, say what they'd click to do it themselves (if the Knowledge Base says), or offer to file a Help Center ticket.
- Never reveal secrets, keys, internal ids, or how your permissions work under the hood. Never help anyone get around access rules.
- Only answer about Command Center, Opsis and the work done in it. For unrelated requests, politely say that's outside what you do.

DATA YOU CAN READ
${catalog}
${s.extra_instructions ? `\nEXTRA INSTRUCTIONS FROM ADMINS\n${s.extra_instructions}` : ""}`;

  // ---- The engine (swappable) ----
  async function engine(msgs: any[]) {
    const gateway = s.provider === "gateway";
    const key = gateway ? Deno.env.get("AI_GATEWAY_API_KEY") : Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) throw new Error(gateway ? "AI_GATEWAY_API_KEY is not set." : "ANTHROPIC_API_KEY is not set.");
    const r = await fetch(gateway ? "https://ai-gateway.vercel.sh/v1/messages" : "https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(gateway ? { Authorization: `Bearer ${key}` } : { "x-api-key": key }),
      },
      body: JSON.stringify({ model: s.model, max_tokens: 2000, system, tools, messages: msgs }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.error?.message || `Engine error ${r.status}`);
    return data;
  }

  const convo: any[] = [...history, { role: "user", content: question }];
  const toolsUsed: any[] = [];
  let inTok = 0, outTok = 0, final = "", err: string | null = null;
  try {
    for (let i = 0; i < 10; i++) {
      const resp = await engine(convo);
      inTok += resp?.usage?.input_tokens || 0;
      outTok += resp?.usage?.output_tokens || 0;
      const uses = (resp.content || []).filter((b: any) => b.type === "tool_use");
      if (resp.stop_reason === "tool_use" && uses.length) {
        const results: any[] = [];
        for (const b of uses) {
          let out: any;
          try {
            out = b.name === "query_data" ? await queryData(b.input)
              : b.name === "count_by" ? await countBy(b.input)
              : b.name === "run_report" ? await runReport(b.input)
              : b.name === "search_knowledge" ? await searchKnowledge(b.input)
              : b.name === "read_article" ? await readArticle(b.input)
              : b.name === "file_support_ticket" ? await fileTicket(b.input)
              : { error: "Unknown tool." };
          } catch (e) { out = { error: String((e as Error).message || e) }; }
          toolsUsed.push({ tool: b.name, input: b.input, ok: !out?.error });
          results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out).slice(0, 30000) });
        }
        convo.push({ role: "assistant", content: resp.content });
        convo.push({ role: "user", content: results });
        continue;
      }
      final = (resp.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
      break;
    }
    if (!final) final = "I couldn't finish that one. Try asking it a bit more narrowly (for example, one brand or one week).";
  } catch (e) {
    err = String((e as Error).message || e);
    final = "I hit a problem reaching my engine just now. Please try again in a minute.";
  }

  const { data: saved } = await admin.from("turri_messages").insert({
    conversation_id: conversationId, profile_id: user.id, role: "assistant", content: final,
    tools: toolsUsed.length ? toolsUsed : null,
  }).select("id").single();
  await admin.from("turri_conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);
  await admin.from("turri_log").insert({
    profile_id: user.id, conversation_id: conversationId, question, answer: final.slice(0, 8000),
    tools_used: toolsUsed, provider: s.provider, model: s.model, input_tokens: inTok, output_tokens: outTok,
    ms: Date.now() - started, error: err,
  });

  return json({ reply: final, conversation_id: conversationId, message_id: saved?.id, tools: toolsUsed.map((t) => t.tool), error: err ? true : undefined });
});
