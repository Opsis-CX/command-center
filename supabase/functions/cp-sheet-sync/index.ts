// cp-sheet-sync: keeps the Cedar Park statuses matching Macy's Availability Calendar (Becky 12/22).
// Cron calls this every few minutes. /api/cp-statuses on the site reads the sheet; cp_avail_sync saves the rows.
// The "anyone with the link" address is integration_secrets.cp_sheet_link (it expires after 60 days). Auth: x-callqa-secret.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const secret = async (k: string) => (await db.from("integration_secrets").select("value").eq("key", k).maybeSingle()).data?.value || null;

Deno.serve(async (req) => {
  const s = await secret("callqa_webhook_secret");
  if (!s || req.headers.get("x-callqa-secret") !== s) return json({ error: "Unauthorized" }, 401);
  try {
    const link = await secret("cp_sheet_link");
    if (!link) throw new Error("no sheet link is saved");
    const { data: last } = await db.from("cp_avail_loads").select("etag").order("id", { ascending: false }).limit(1).maybeSingle();
    const r = await fetch("https://app.opsiscx.com/api/cp-statuses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link, etag: last?.etag || null }), signal: AbortSignal.timeout(75000) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error || `reader answered ${r.status}`);
    const { data, error } = await db.rpc("cp_avail_sync", { p_rows: b.unchanged ? null : b.rows, p_etag: b.etag, p_skipped: b.skipped || 0 });
    if (error) throw new Error(error.message);
    return json({ ok: true, changed: !b.unchanged, rules: data?.rules, skipped: b.skipped || 0 });
  } catch (e) {
    console.error("cp-sheet-sync", String((e as Error)?.message ?? e));
    return json({ error: "sync: " + String((e as Error)?.message ?? e) }, 500);
  }
});
