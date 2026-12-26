// contract-sign: sending contracts for signature (Becky 12/26). Page: /sign/:token (src/modules/SignContract.jsx).
//   deliver  { request_id }  staff (finance_sign_can_send) or x-callqa-secret: emails whoever's turn it is a NEW link (the old one stops working),
//                            or finishes a request everyone has signed
//   view / sign / decline / download  { token, ... }  the signer, no login. The token is the only key and only its hash is stored.
// From hello@opsiscx.com through the sales mailbox, like proposals.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { buildPdf } from "./pdf.ts";

const url = Deno.env.get("SUPABASE_URL")!, APP = "https://app.opsiscx.com", FROM = Deno.env.get("SALES_FROM_EMAIL") || "hello@opsiscx.com";
const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (v: string | Uint8Array) => hex(await crypto.subtle.digest("SHA-256", typeof v === "string" ? new TextEncoder().encode(v) : v));
const ascii = (s: unknown) => String(s ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u2013\u2014]/g, "-").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim();
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, "<br>").replace(/[^\x20-\x7e]/gu, (c) => `&#${c.codePointAt(0)};`);
const must = <T>(x: { data: T; error: any }) => { if (x.error) throw new Error(x.error.message); return x.data; };

async function mail(to: string, subject: string, lines: string[], button?: [string, string], pdf?: { name: string; b64: string }) {
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;color:#0A181D;font-size:15px;line-height:1.55"><div style="font-size:18px;font-weight:bold;color:#0089A6;padding-bottom:14px">Opsis CX</div>` +
    lines.map((l) => `<p style="margin:0 0 14px">${esc(l)}</p>`).join("") +
    (button ? `<p style="margin:20px 0"><a href="${button[1]}" style="background:#00677D;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;display:inline-block">${esc(button[0])}</a></p>` : "") +
    `<p style="margin:22px 0 0;font-size:13px;color:#45606A">Questions? Reply to this email or call 656-234-8009.</p></div>`;
  // hello@ first. If Google refuses its password, the portal mailbox sends it, and replies still go to hello@.
  const key = async (k: string) => (await db.from("integration_secrets").select("value").eq("key", k).maybeSingle()).data?.value || "";
  const pu = await key("portal_gmail_user"), boxes = [
    [Deno.env.get("SALES_GMAIL_USER") || Deno.env.get("GMAIL_USER"), Deno.env.get("SALES_GMAIL_APP_PASS") || Deno.env.get("GMAIL_APP_PASS"), FROM],
    [pu, await key("portal_gmail_app_pass"), ((await key("portal_from")) || pu).match(/[^\s<>]+@[^\s<>]+/)?.[0]],
  ].filter((x) => x[0] && x[1] && x[2]);
  for (let n = 0; n < boxes.length; n++) {
    const smtp = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: boxes[n][0]!, password: boxes[n][1]! } } });
    try {
      await smtp.send({ from: `Opsis CX <${boxes[n][2]}>`, replyTo: FROM, to, subject: ascii(subject).slice(0, 180), content: lines.map(ascii).join("\n\n") + (button ? `\n\n${button[1]}` : ""), html,
        ...(pdf ? { attachments: [{ filename: pdf.name, content: pdf.b64, encoding: "base64", contentType: "application/pdf" }] } : {}) } as any);
      return;
    } catch (e) {
      console.error("mailbox", boxes[n][2], String(e));
      if (n === boxes.length - 1 || !/\b53[45]\b|password/i.test(String(e))) throw new Error("The email didn't go out.");
    } finally { try { await smtp.close(); } catch { /* already closed */ } }
  }
  throw new Error("The sending mailbox isn't set up.");
}
const load = async (id: string) => {
  const r: any = must(await db.from("finance_sign_requests").select("*").eq("id", id).maybeSingle());
  if (!r) throw new Error("That signing request no longer exists");
  const signers: any[] = must(await db.from("finance_sign_signers").select("*").eq("request_id", id).order("sort")) as any[];
  return { r, signers };
};
async function deliver(id: string) {
  const { r, signers } = await load(id);
  if (r.status !== "open") throw new Error("This signing request is closed.");
  if (new Date(r.expires_at) < new Date()) throw new Error("This signing request has expired. Cancel it and send a new one.");
  const s = signers.find((x) => x.status !== "signed");
  if (!s) { await finish(id); return { finished: true }; }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  must(await db.from("finance_sign_signers").update({ token_hash: await sha(token), status: s.status === "waiting" ? "sent" : s.status, sent_at: new Date().toISOString() }).eq("id", s.id).select("id").single());
  const first = s.name.split(/\s+/)[0], client = signers.find((x) => x.side === "client");
  try { await mail(s.email, `Please sign: ${r.title}`, s.side === "client"
    ? [`Hi ${first},`, `"${r.title}" is ready for your signature.`, ...(r.message ? [r.message] : []), "You can read the whole agreement before you sign. There's no account to create. The link is only for you, so please don't forward it."]
    : [`Hi ${first},`, `${client.name} signed "${r.title}". It needs your signature to be complete.`], ["Review and sign", `${APP}/sign/${token}`]);
  } catch (e) { await db.from("finance_sign_signers").update({ status: s.status }).eq("id", s.id); throw e; }
  must(await db.from("finance_sign_events").insert({ request_id: id, signer_id: s.id, action: "sent", detail: s.email }).select("id").single());
  return { sent_to: s.email };
}
async function finish(id: string) {
  const { r, signers } = await load(id);
  if (r.status === "completed") return;
  const events = must(await db.from("finance_sign_events").select("*").eq("request_id", id).order("id")) as any[];
  const pdf = await buildPdf(r, signers, events.concat([{ action: "completed", at: new Date().toISOString() }]));
  const path = `${r.client_id}/signed/${r.id}.pdf`;
  const up = await db.storage.from("client-documents").upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) throw new Error(up.error.message);
  must(await db.rpc("finance_sign_complete", { p_request: id, p_path: path, p_size: pdf.length, p_sha: await sha(pdf) }));
  let bin = ""; for (let n = 0; n < pdf.length; n += 8192) bin += String.fromCharCode(...pdf.subarray(n, n + 8192));
  const file = { name: `${ascii(r.title).replace(/[^A-Za-z0-9 ._-]+/g, " ").trim().slice(0, 100)} - signed.pdf`, b64: btoa(bin) };
  for (const s of signers) {
    try { await mail(s.email, `Signed: ${r.title}`, [`Hi ${s.name.split(/\s+/)[0]},`, `Everyone has signed "${r.title}". Your copy is attached for your records.`], undefined, file); }
    catch (e) { console.error("signed copy email", id, s.side, String(e)); await db.from("finance_sign_events").insert({ request_id: id, signer_id: s.id, action: "email_failed", detail: "The signed copy didn't send" }); }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let b: any; try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60) || null;
  try {
    if (b?.action === "deliver") {
      const own = req.headers.get("x-callqa-secret");
      const real = own ? (await db.from("integration_secrets").select("value").eq("key", "callqa_webhook_secret").maybeSingle()).data?.value : null;
      if (!own || !real || own !== real) {
        const me = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
        const { data: ok, error } = await me.rpc("finance_sign_can_send");
        if (error || ok !== true) return json({ error: "Unlock Finance and try again." }, 403);
      }
      try { return json({ ok: true, ...(await deliver(String(b.request_id))) }); }
      catch (e) { console.error("deliver", b.request_id, String(e)); return json({ error: String((e as Error).message || e) }, 400); }
    }
    if (!/^[0-9a-f]{64}$/.test(String(b?.token || ""))) return json({ state: "unknown" });
    const hash = await sha(b.token);
    if (b.action === "view") return json(must(await db.rpc("finance_sign_view", { p_hash: hash, p_ip: ip })));
    if (b.action === "download") {
      const v: any = must(await db.rpc("finance_sign_view", { p_hash: hash, p_ip: ip }));
      if (v.state !== "completed") return json({ error: "The signed copy isn't ready yet." }, 400);
      const { r } = await load(v.request_id);
      const d: any = must(await db.from("finance_client_documents").select("storage_path,file_name").eq("id", r.document_id).single());
      return json({ url: must(await db.storage.from("client-documents").createSignedUrl(d.storage_path, 120, { download: d.file_name }) as any).signedUrl });
    }
    if (b.action === "sign" || b.action === "decline") {
      const yes = b.action === "sign";
      if (yes && b.consent !== true) return json({ error: "Check the box to agree to sign electronically." }, 400);
      const png = yes && b.signature ? String(b.signature) : null;
      if (png && (png.length > 300000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(png))) return json({ error: "That signature couldn't be read. Clear it and try again." }, 400);
      const { data: a, error } = await db.rpc("finance_sign_answer", { p_hash: hash, p_sign: yes, p_typed: b.name || null, p_title: b.title || null, p_png: png, p_reason: b.reason || null, p_ip: ip, p_ua: req.headers.get("user-agent") || "" });
      if (error) return json({ error: error.message }, 400);
      // The answer is saved by now. A problem below never loses it: staff can press Send again to retry.
      try {
        if (yes) await deliver(a.request_id);
        else {
          const { r, signers } = await load(a.request_id), s = signers.find((x) => x.status === "declined");
          await mail(signers.find((x) => x.side === "us").email, `Not signed: ${r.title}`, [`${s.name} chose not to sign "${r.title}".`, ...(s.decline_reason ? [`They wrote: ${s.decline_reason}`] : [])]);
        }
      } catch (e) { console.error("after answer", a.request_id, String(e)); await db.from("finance_sign_events").insert({ request_id: a.request_id, action: "email_failed", detail: "The next step didn't finish. Press Send again." }); }
      return json({ ok: true, state: yes ? (a.all_signed ? "completed" : "signed") : "declined" });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) { console.error("contract-sign", b?.action, String((e as Error)?.message ?? e)); return json({ error: "Something went wrong. Please try again." }, 500); }
});
