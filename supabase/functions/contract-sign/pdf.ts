// The signed PDF: the contract as it was sent, a signature page, and the signing history. No network or database here.
import { PDFDocument, StandardFonts, rgb } from "https://esm.sh/pdf-lib@1.17.1";

const W1252 = "\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178";
// The built-in fonts only hold Western letters: swap anything else for its closest plain letter, or "?".
export const safe = (s: unknown) => [...String(s ?? "").replace(/[\t\u00a0\u202f]/g, " ")].map((c) => {
  const ok = (x: string) => { const n = x.codePointAt(0)!; return (n >= 32 && n < 127) || (n > 160 && n < 256) || W1252.includes(x); };
  if (ok(c)) return c; const p = [...c.normalize("NFKD")].filter(ok).join(""); return p || (/\p{M}|\p{C}/u.test(c) ? "" : "?");
}).join("");
export const when = (t: string) => new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ") + " ET";

export async function buildPdf(r: any, signers: any[], events: any[]) {
  const doc = await PDFDocument.create();
  doc.setTitle(safe(r.title)); doc.setProducer("Opsis CX Command Center");
  const f = await doc.embedFont(StandardFonts.TimesRoman), b = await doc.embedFont(StandardFonts.TimesRomanBold), i = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const W = 612, H = 792, M = 65, ink = rgb(.07, .1, .11), mute = rgb(.35, .42, .45);
  let page = doc.addPage([W, H]), y = H - M;
  const fresh = () => { page = doc.addPage([W, H]); y = H - M; };
  const need = (h: number) => { if (y - h < M) fresh(); };
  // One paragraph with **bold** inside it, wrapped to the page.
  const para = (text: string, o: any = {}) => {
    const size = o.size || 11.5, lead = size * 1.42, x0 = M + (o.indent || 0), max = W - M - x0;
    const words: { t: string; b: boolean }[] = [];
    safe(text).split(/(\*\*.+?\*\*)/).forEach((part) => { const bold = o.bold || /^\*\*.+\*\*$/.test(part); part.replace(/^\*\*(.+)\*\*$/, "$1").split(/(\s+)/).forEach((t) => t && words.push({ t: /^\s+$/.test(t) ? " " : t, b: bold })); });
    const width = (w: any) => (w.b ? b : f).widthOfTextAtSize(w.t, size);
    let line: any[] = [], lw = 0, first = true;
    const flush = () => {
      while (line.length && line[line.length - 1].t === " ") lw -= width(line.pop());
      if (!line.length) return;
      need(lead); let x = o.center ? (W - lw) / 2 : x0;
      if (first && o.bullet) page.drawText("\u2022", { x: x0 - 12, y: y - size, size, font: f, color: ink });
      for (const w of line) { page.drawText(w.t, { x, y: y - size, size, font: w.b ? b : f, color: o.color || ink }); x += width(w); }
      y -= lead; first = false; line = []; lw = 0;
    };
    for (let w of words) {
      if (w.t === " " && !line.length) continue;
      if (w.t !== " " && lw + width(w) > max) flush();
      while (width(w) > max) { let n = w.t.length; while (n > 1 && width({ ...w, t: w.t.slice(0, n) }) > max) n--; line = [{ ...w, t: w.t.slice(0, n) }]; lw = width(line[0]); flush(); w = { ...w, t: w.t.slice(n) }; }
      line.push(w); lw += width(w);
    }
    flush(); y -= o.after ?? 0;
  };
  for (const raw of String(r.body).split("\n")) {
    const l = raw.trimEnd();
    if (/^##\s+/.test(l)) { need(48); y -= 8; para(l.replace(/^##\s+/, ""), { size: 13, bold: true, after: 3 }); }
    else if (/^#\s+/.test(l)) { need(60); para(l.replace(/^#\s+/, ""), { size: 19, bold: true, center: true, after: 12 }); }
    else if (/^-\s+/.test(l)) para(l.replace(/^-\s+/, ""), { indent: 18, bullet: true, after: 2 });
    else if (!l.trim()) y -= 7;
    else para(l);
  }
  fresh();
  para("Signature page", { size: 17, bold: true, after: 4 });
  para(`Each person below agreed to sign \u201c${r.title}\u201d electronically.`, { after: 14 });
  for (const s of signers) {
    need(150);
    para(s.side === "client" ? "Client" : "Opsis CX", { bold: true, size: 11, color: mute, after: 2 });
    if (s.signature_png) {
      const img = await doc.embedPng(Uint8Array.from(atob(s.signature_png.split(",")[1]), (c) => c.charCodeAt(0)));
      const k = Math.min(220 / img.width, 58 / img.height); page.drawImage(img, { x: M, y: y - 60, width: img.width * k, height: img.height * k });
    } else { let z = 28; while (z > 12 && i.widthOfTextAtSize(safe(s.typed_name), z) > W - 2 * M) z--; page.drawText(safe(s.typed_name), { x: M, y: y - 46, size: z, font: i, color: rgb(.05, .15, .4) }); }
    y -= 64; page.drawLine({ start: { x: M, y }, end: { x: M + 260, y }, thickness: .7, color: mute }); y -= 6;
    para(`${s.typed_name}${s.signer_title ? ", " + s.signer_title : ""}`, { bold: true });
    para(`Signed ${when(s.signed_at)}`, { size: 10.5, after: 20 });
  }
  need(150);
  para("Signing history", { size: 13, bold: true, after: 4 });
  const label: any = { created: "Prepared", sent: "Emailed to", opened: "Opened by", signed: "Signed by", completed: "Completed" };
  for (const e of events.filter((e) => label[e.action])) {
    const s = signers.find((x) => x.id === e.signer_id);
    para(`${when(e.at)}   ${label[e.action]}${s ? ` ${s.name} (${s.email})` : e.action === "created" && e.detail ? ` by ${e.detail}` : ""}${e.ip ? `, from ${e.ip}` : ""}`, { size: 9.5, after: 1 });
  }
  y -= 8;
  para(`Request ${r.id}`, { size: 8.5, color: mute }); para(`Fingerprint of the wording signed (SHA-256): ${r.body_sha256}`, { size: 8.5, color: mute });
  const pages = doc.getPages();
  pages.forEach((p, n) => { const t = `Page ${n + 1} of ${pages.length}`; p.drawText(t, { x: (W - f.widthOfTextAtSize(t, 9)) / 2, y: 32, size: 9, font: f, color: mute }); });
  return await doc.save();
}
