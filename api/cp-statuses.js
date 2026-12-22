// Reads today's dispatch rows out of Macy's Availability Calendar (Becky 12/22: the Cedar Park form must be live, and agents have no GarageCo logins).
// Called every few minutes by the Supabase function cp-sheet-sync, which holds the "anyone with the link" address and saves the result.
// POST { link, etag } -> { etag, unchanged: true } or { etag, rows, skipped }. Saves nothing and only ever opens GarageCo's SharePoint.
// It runs here and not in Supabase because the ZIP Control tab has ~272,000 rows, too much work for a Supabase function.
import zlib from 'node:zlib'
import { StringDecoder } from 'node:string_decoder'

export const config = { maxDuration: 60 }
const HOST = 'garagecoholdings-my.sharepoint.com', TAB = 'Dispatch -- ZIP Control'
const TIMEFRAMES = new Set(['AM RESIDENTIAL', 'PM RESIDENTIAL', 'AM COMMERCIAL', 'PM COMMERCIAL', 'ALL RESIDENTIAL', 'ALL COMMERCIAL', 'ALL'])
const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
const xml = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

async function download(link, etag) {
  let url = link; const jar = new Map()
  for (let i = 0; i < 5; i++) {
    if (new URL(url).protocol !== 'https:' || new URL(url).hostname !== HOST) throw new Error('the link asks for a sign-in')
    const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
    for (const c of r.headers.getSetCookie()) { const m = c.match(/^([^=]+)=([^;]*)/); if (m) jar.set(m[1], m[2]) }
    const next = r.headers.get('location')
    if (next) { await r.body?.cancel(); url = new URL(next, url).href; continue }
    if (!r.ok || !/spreadsheetml|octet-stream/.test(r.headers.get('content-type') || '')) { await r.body?.cancel(); throw new Error(`the link did not open the file (${r.status})`) }
    const tag = r.headers.get('etag')
    if (tag && tag === etag) { await r.body?.cancel(); return { tag } }
    return { tag, buf: Buffer.from(await r.arrayBuffer()) }
  }
  throw new Error('the link redirected too many times')
}

function entries(buf) {
  let e = buf.length - 22
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--
  if (e < 0) throw new Error('the file is not a workbook')
  const out = new Map(); let p = buf.readUInt32LE(e + 16)
  for (let i = buf.readUInt16LE(e + 10); i > 0; i--) {
    const n = buf.readUInt16LE(p + 28), at = buf.readUInt32LE(p + 42)
    const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28)
    out.set(buf.toString('utf8', p + 46, p + 46 + n), { method: buf.readUInt16LE(p + 10), data: buf.subarray(start, start + buf.readUInt32LE(p + 20)) })
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  return out
}
const text = (z, name) => { const f = z.get(name); return f ? (f.method ? zlib.inflateRawSync(f.data) : f.data).toString('utf8') : null }

export function dayOf(v) {                         // Excel day number or typed date -> 2026-12-22
  if (typeof v === 'number') return v > 40000 && v < 60000 ? new Date(Math.round((Math.floor(v) - 25569) * 864e5)).toISOString().slice(0, 10) : null
  const m = String(v ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/)
  if (!m) return null
  const iso = `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`, d = new Date(iso + 'T12:00:00Z')
  return !isNaN(d) && d.toISOString().slice(0, 10) === iso ? iso : null
}

export async function readRows(buf, today) {
  const z = entries(buf), wb = text(z, 'xl/workbook.xml') || '', rels = text(z, 'xl/_rels/workbook.xml.rels') || ''
  const tag = (wb.match(/<sheet\b[^>]*>/g) || []).find(t => xml((t.match(/\bname="([^"]*)"/) || [])[1] || '').trim() === TAB)
  const id = tag && (tag.match(/r:id="([^"]*)"/) || [])[1]
  const rel = id && (rels.match(/<Relationship\b[^>]*>/g) || []).find(t => t.includes(`Id="${id}"`))
  const target = rel && (rel.match(/Target="([^"]*)"/) || [])[1]
  const sheet = target && z.get(target.startsWith('/') ? target.slice(1) : 'xl/' + target)
  if (!sheet) throw new Error(`there is no "${TAB}" tab`)
  const strings = ((text(z, 'xl/sharedStrings.xml') || '').match(/<si>[\s\S]*?<\/si>|<si\/>/g) || [])
  const str = (i) => xml((strings[i] || '').replace(/<rPh[\s\S]*?<\/rPh>/g, '').match(/<t\b[^>]*>[\s\S]*?<\/t>/g)?.map(t => t.replace(/<[^>]*>/g, '')).join('') || '')
  const cells = (row) => {
    const c = {}
    for (const m of row.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      if (m[1] > 'G' || m[1].length > 1) break
      const v = (m[3] || '').match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1], t = m[2].match(/\bt="(\w+)"/)?.[1]
      c[m[1]] = t === 'inlineStr' ? xml((m[3].match(/<t\b[^>]*>([\s\S]*?)<\/t>/) || [])[1] || '') : v === undefined ? '' : t === 's' ? str(+v) : t === 'str' ? xml(v) : t === 'e' ? '' : Number(v)
    }
    return c
  }
  const rows = []; let skipped = 0, header = false
  const take = (row) => {
    if (!/<c r="A\d+"[^>]*[^/]>/.test(row)) return         // no date in column A
    const c = cells(row)
    if (norm(c.A) === 'DATE') { header = norm(c.F) === 'STATUS'; return }
    const d = dayOf(c.A)
    if (d ? d < today : !String(c.A ?? '').trim()) return
    const tf = norm(c.B), terr = norm(c.D), zip = typeof c.E === 'number' ? String(c.E).padStart(5, '0') : String(c.E ?? '').trim(), st = norm(c.F)
    const s = norm(c.C) === 'ZIP' ? 'zip' : norm(c.C) === 'TERRITORY' ? 'territory' : null
    if (!d || !TIMEFRAMES.has(tf) || !s || !st || (s === 'zip' ? !/^\d{5}$/.test(zip) : !terr)) { skipped++; return }
    rows.push({ d, tf, s, terr, zip: s === 'zip' ? zip : '', st, note: String(c.G ?? '').trim() })
  }
  await new Promise((done, fail) => {
    const dec = new StringDecoder('utf8'); let rest = ''
    const eat = (chunk) => {
      rest += chunk; let from = 0, end
      while ((end = rest.indexOf('</row>', from)) !== -1) { take(rest.slice(from, end)); from = end + 6 }
      rest = rest.slice(from)
    }
    if (!sheet.method) { eat(sheet.data.toString('utf8')); return done() }
    const inf = zlib.createInflateRaw({ chunkSize: 1 << 18 })
    inf.on('data', b => { try { eat(dec.write(b)) } catch (e) { inf.destroy(e) } }); inf.on('end', done); inf.on('error', fail); inf.end(sheet.data)
  })
  if (!header) throw new Error('the columns on the tab have changed')
  return { rows, skipped }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { link, etag } = req.body || {}
  try {
    if (typeof link !== 'string' || new URL(link).hostname !== HOST) return res.status(400).json({ error: 'That is not a GarageCo link.' })
    const f = await download(link, etag)
    if (!f.buf) return res.status(200).json({ etag: f.tag, unchanged: true })
    return res.status(200).json({ etag: f.tag, ...await readRows(f.buf, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })) })
  } catch (e) { return res.status(502).json({ error: String(e?.message || e).slice(0, 200) }) }
}
