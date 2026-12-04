// social-import — copy images from URLs (e.g. Canva exports, which expire) into the public
// social-media bucket so scheduled posts keep working. verify_jwt=false; auth is the
// x-cron-secret header (integration_secrets.social_cron_secret) or the JWT of an admin / social user.
//   POST { items: [{ url, path }] }  ->  { results: [{ path, publicUrl?, error? }] }
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

async function authorized(req: Request) {
  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    const { data } = await admin.from("integration_secrets").select("value").eq("key", "social_cron_secret").maybeSingle();
    return !!data?.value && cron === data.value;
  }
  const auth = req.headers.get("Authorization") || "";
  const uc = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return false;
  const { data } = await uc.rpc("can_use_social"); // admins + social_users
  return !!data;
}

Deno.serve(async (req) => {
  if (!(await authorized(req))) return json({ error: "Not allowed." }, 403);
  const { items } = await req.json().catch(() => ({ items: [] }));
  const results = [];
  for (const it of (items || []).slice(0, 40)) {
    try {
      const path = String(it.path || "").replace(/^\/+/, "");
      if (!path || path.includes("..")) throw new Error("Bad path");
      const r = await fetch(it.url);
      if (!r.ok) throw new Error(`Download failed (${r.status})`);
      const type = r.headers.get("content-type") || "image/jpeg";
      if (!type.startsWith("image/")) throw new Error(`Not an image (${type})`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      const { error } = await admin.storage.from("social-media").upload(path, bytes, { contentType: type, upsert: true });
      if (error) throw error;
      results.push({ path, publicUrl: admin.storage.from("social-media").getPublicUrl(path).data.publicUrl });
    } catch (e) {
      results.push({ path: it.path, error: String((e as Error).message || e) });
    }
  }
  return json({ results });
});
