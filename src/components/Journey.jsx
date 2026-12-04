import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// THE JOURNEY TO CHRISTMAS (2026-12-01, Brittney's request) — an optional daily reading of the Gospel of Luke.
// Dec 1–24 unlock one chapter a day (Luke 1–24, World English Bible, public domain); Dec 25 is
// "The Greatest Gift of All" (Luke 2:1–20 and John 3:16). Entirely separate from the 25 Days calendar.
// Optional audio uses the browser's built-in voice (play / pause / stop / volume) and NEVER starts by itself.
// Which readings a person marked as read is private to them (seasonal_prefs keys journey-2026-01 … 25).
// ============================================================
const ART = '/seasonal/christmas/'
const KEY = (d) => `journey-2026-${String(d).padStart(2, '0')}`
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v) } catch { return d } }
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* ignore */ } }
export function journeyToday(d = new Date()) {
  const [mo, da] = d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric' }).split('/').map(Number)
  return mo === 12 ? Math.min(25, da) : 0
}

const DAYS = [
  ['The Beginning of the Good News', 'Luke begins by reminding us that the story of Jesus isn’t a myth or a legend, but a real, historical account rooted in eyewitness testimony. It invites us to approach the Christmas story with confidence and faith.'],
  ['The Birth of Jesus', 'The Savior of the world arrives not in a palace but in a manger. God comes near in the humblest way, and the first to hear the news are ordinary shepherds.'],
  ['A Voice in the Wilderness', 'John prepares the way, and heaven opens over Jesus at His baptism. Before He does anything, the Father calls Him beloved.'],
  ['Tested, Then Teaching', 'Jesus meets temptation with the Word of God and begins His work in Nazareth. He came to bring good news to the poor and freedom to the captive.'],
  ['Follow Me', 'A night of empty nets becomes a catch beyond measure, and ordinary fishermen leave everything to follow Him. Jesus still calls ordinary people.'],
  ['Blessed Are You', 'Jesus teaches a different way: love your enemies, be merciful, build your life on His words. The Kingdom looks nothing like the world’s measures of success.'],
  ['Great Faith, Great Compassion', 'Jesus marvels at a centurion’s faith and weeps with a widow before raising her son. He is both powerful and tender.'],
  ['Even the Storm Obeys', 'Through parables, a calmed sea, and healed lives, Luke shows the authority of Jesus. The one in the boat is Lord over everything that frightens us.'],
  ['Who Do You Say I Am?', 'Five thousand are fed, Peter confesses Jesus as the Christ, and the way of the cross is made clear. Following Jesus means trusting Him with everything.'],
  ['Go and Do Likewise', 'The Good Samaritan shows that love of neighbor crosses every boundary. Mary sits at the Lord’s feet and chooses what is better.'],
  ['Teach Us to Pray', 'Jesus gives His followers a pattern for prayer and a promise: our Father gives good gifts, including the Holy Spirit, to those who ask.'],
  ['Do Not Be Afraid', 'Fear and worry lose their grip when we remember how much the Father cares. Where our treasure is, our heart will be also.'],
  ['The Narrow Door', 'Jesus calls for repentance and fruit, heals on the Sabbath, and grieves over Jerusalem like a hen gathering her chicks.'],
  ['Come to the Feast', 'The invitation goes out to the poor, the crippled and the overlooked. Humility is the way into the Kingdom’s banquet.'],
  ['Lost and Found', 'A sheep, a coin and a son are all lost and all found, and heaven rejoices every time. This is the heart of Christmas: God comes to seek and to save.'],
  ['Faithful With Little', 'Jesus warns that we cannot serve God and money, and tells of the rich man and Lazarus. What we do with what we have matters.'],
  ['Where Are the Nine?', 'Ten are healed, but only one returns to give thanks. Gratitude is the doorway to deeper faith.'],
  ['Pray and Don’t Give Up', 'A persistent widow, a humble tax collector and little children teach us how to come to God: with honesty and open hands.'],
  ['Salvation Has Come to This House', 'Zacchaeus climbs a tree, and Jesus calls him by name. Then the King rides into Jerusalem, welcomed with praise.'],
  ['By What Authority?', 'Jesus teaches in the temple under growing opposition, telling of the beloved son sent to the vineyard. The stone rejected becomes the cornerstone.'],
  ['Stay Alert and Be Ready', 'Jesus speaks of coming days and of the widow’s small offering that mattered more than great gifts. Our hope rests in His promise to return.'],
  ['This Is My Body', 'At the last supper Jesus gives bread and cup as a sign of the new covenant, then prays in the garden. Love goes to the cross willingly.'],
  ['It Is Finished', 'Jesus is crucified, and one who hung beside Him hears: “Today you will be with me in Paradise.” The gift of Christmas leads here.'],
  ['He Is Risen!', 'The tomb is empty, and the risen Jesus walks with His friends on the road to Emmaus. The Christmas story ends in joy that no grave can hold.'],
]
const GIFT = ['The Greatest Gift of All', 'Today we read the Christmas story itself, together with the verse that tells why it happened. God gave His Son out of love, and that gift is for you.']
const REF = (d) => d === 25 ? 'Luke 2:1–20 · John 3:16' : `Luke ${d}`

let _data = null
function loadData() {
  if (_data) return Promise.resolve(_data)
  return fetch('/seasonal/journey/luke_web.json').then(r => r.json()).then(j => { _data = j; return j })
}
// → [{ k:'p'|'q', l:[[verse, text], …] }, …]   (day 25 stitches Luke 2:1–20 and John 3:16 together)
function passageFor(data, d) {
  if (d === 25) {
    const out = []
    for (const [k, l] of data.luke[1]) { const keep = l.filter(([v]) => v <= 20); if (keep.length) out.push({ k, l: keep, ref: 'Luke 2' }) }
    out.push({ k: 'p', l: [[16, data.john316]], ref: 'John 3', heading: true })
    return out
  }
  return (data.luke[d - 1] || []).map(([k, l]) => ({ k, l }))
}
const wordsOf = (blocks) => blocks.reduce((n, b) => n + b.l.reduce((m, [, t]) => m + t.split(/\s+/).length, 0), 0)
const fmtTime = (words) => { const s = Math.round(words / 150 * 60); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
// speech chunks: whole verses grouped up to ~230 characters (long utterances get cut off by some browsers)
function chunksFor(blocks) {
  const out = []; let cur = ''
  for (const b of blocks) for (const [, t] of b.l) {
    if (b.heading && !cur) { out.push('John chapter 3, verse 16.'); }
    if ((cur + ' ' + t).length > 230 && cur) { out.push(cur); cur = '' }
    if (t.length > 230) { t.split(/(?<=[.;:?!])\s+/).forEach(s => { if ((cur + ' ' + s).length > 230 && cur) { out.push(cur); cur = '' } cur = (cur + ' ' + s).trim() }) } else cur = (cur + ' ' + t).trim()
  }
  if (cur) out.push(cur)
  return out
}

// ---------- audio (browser voice; starts only when someone presses Play) ----------
function useNarration(chunks) {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null
  const [state, setState] = useState('idle')     // idle | playing | paused
  const [volume, setVolume] = useState(() => lsGet('cc.journey.volume', 1))
  const [pos, setPos] = useState(0)
  const token = useRef(0), idx = useRef(0), vol = useRef(volume)
  const supported = !!synth && typeof SpeechSynthesisUtterance !== 'undefined'
  useEffect(() => { vol.current = volume; lsSet('cc.journey.volume', volume) }, [volume])
  const pickVoice = () => {
    const vs = synth.getVoices().filter(v => /^en/i.test(v.lang))
    return vs.find(v => /natural|google us english|samantha|aria|jenny|daniel/i.test(v.name)) || vs.find(v => /en-US/i.test(v.lang)) || vs[0] || null
  }
  const speakFrom = (i) => {
    if (!supported) return
    synth.cancel(); const my = ++token.current; idx.current = i; setPos(i)
    if (i >= chunks.length) { setState('idle'); setPos(0); return }
    const u = new SpeechSynthesisUtterance(chunks[i]); const v = pickVoice(); if (v) u.voice = v
    u.lang = (v && v.lang) || 'en-US'; u.rate = .95; u.volume = vol.current
    u.onend = () => { if (token.current === my) speakFrom(i + 1) }
    u.onerror = () => { if (token.current === my) setState('idle') }
    setState('playing'); synth.speak(u)
  }
  const play = () => { if (state === 'paused') { synth.resume(); setState('playing') } else speakFrom(state === 'idle' ? 0 : idx.current) }
  const pause = () => { if (state === 'playing') { synth.pause(); setState('paused') } }
  const stop = () => { token.current++; if (synth) synth.cancel(); setState('idle'); setPos(0); idx.current = 0 }
  const changeVolume = (x) => { setVolume(x); vol.current = x; if (state === 'playing') speakFrom(idx.current) }   // takes effect right away
  useEffect(() => () => { token.current++; if (synth) synth.cancel() }, [])      // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { stop() }, [chunks])                                          // eslint-disable-line react-hooks/exhaustive-deps
  return { supported, state, volume, play, pause, stop, setVolume: changeVolume, progress: chunks.length ? pos / chunks.length : 0 }
}

// ---------- art: the Star of Bethlehem over a snowy nativity ----------
function NativityArt() {
  const stars = [[40, 30, 1.6], [90, 70, 1.2], [150, 24, 1.4], [230, 58, 1.1], [360, 28, 1.5], [430, 62, 1.2], [520, 30, 1.6], [570, 76, 1.1], [60, 110, 1], [545, 118, 1]]
  const rays = Array.from({ length: 16 }, (_, i) => i * 22.5)
  return (
    <svg viewBox="0 0 600 230" preserveAspectRatio="xMidYMid slice" role="img" aria-label="The Star of Bethlehem shining over the nativity" style={{ display: 'block', width: '100%', height: '100%' }}>
      <defs>
        <linearGradient id="jrn-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0B2A5B" /><stop offset=".55" stopColor="#1B5E9E" /><stop offset="1" stopColor="#7DB9E0" /></linearGradient>
        <radialGradient id="jrn-star" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#FFFBE6" stopOpacity="1" /><stop offset=".25" stopColor="#FFE9A0" stopOpacity=".85" /><stop offset="1" stopColor="#FFD166" stopOpacity="0" /></radialGradient>
        <radialGradient id="jrn-warm" cx=".5" cy=".6" r=".6"><stop offset="0" stopColor="#FFE7A8" stopOpacity=".95" /><stop offset="1" stopColor="#FFB84D" stopOpacity="0" /></radialGradient>
        <linearGradient id="jrn-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFF3B8" /><stop offset=".5" stopColor="#E3B23C" /><stop offset="1" stopColor="#B8860B" /></linearGradient>
        <linearGradient id="jrn-snow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFFFFF" /><stop offset="1" stopColor="#CFE4F5" /></linearGradient>
      </defs>
      <rect width="600" height="230" fill="url(#jrn-sky)" />
      {stars.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity=".85" />)}
      {/* Star of Bethlehem */}
      <circle cx="300" cy="58" r="64" fill="url(#jrn-star)" />
      {rays.map(a => <path key={a} d="M300 58 L296 14 L304 14Z" fill="#FFF3C4" opacity={a % 45 === 0 ? .85 : .45} transform={`rotate(${a} 300 58)`} />)}
      <path d="M300 22 L307 50 L336 58 L307 66 L300 94 L293 66 L264 58 L293 50Z" fill="url(#jrn-gold)" stroke="#FFF8D0" strokeWidth="1.2" />
      <circle cx="300" cy="58" r="5" fill="#fff" />
      {/* hills */}
      <path d="M0 175 C80 140 150 150 230 168 C330 140 440 146 600 170 L600 230 L0 230Z" fill="url(#jrn-snow)" />
      <path d="M0 200 C120 180 240 190 340 196 C440 186 520 184 600 196 L600 230 L0 230Z" fill="#EEF6FC" />
      {/* pines */}
      {[[40, 168, 1], [88, 176, .8], [528, 170, 1], [570, 178, .75], [150, 186, .6], [452, 188, .6]].map(([x, y, s], i) => (
        <g key={i} transform={`translate(${x} ${y}) scale(${s})`}><rect x="-3" y="0" width="6" height="12" fill="#3B2A1C" /><path d="M0 -50 L22 -14 L8 -14 L26 8 L-26 8 L-8 -14 L-22 -14Z" fill="#1F5A45" /><path d="M0 -50 L12 -30 L-12 -30Z M0 -30 L16 -12 L-16 -12Z" fill="#fff" opacity=".85" /></g>
      ))}
      {/* the stable */}
      <circle cx="300" cy="170" r="58" fill="url(#jrn-warm)" />
      <path d="M232 178 L300 124 L368 178Z" fill="#7A4A26" stroke="#4A2A12" strokeWidth="2" strokeLinejoin="round" />
      <path d="M244 172 L300 130 L356 172" fill="none" stroke="#E5B672" strokeWidth="1.5" opacity=".7" />
      <path d="M236 176 L300 128 L364 176 L364 182 L236 182Z" fill="#fff" opacity=".9" />
      <rect x="238" y="178" width="8" height="38" fill="#5B3419" /><rect x="354" y="178" width="8" height="38" fill="#5B3419" />
      <rect x="246" y="182" width="108" height="34" fill="#2A1B3D" opacity=".55" />
      {/* manger + child */}
      <path d="M284 206 L316 206 L310 216 L290 216Z" fill="#8A5A2B" />
      <ellipse cx="300" cy="204" rx="14" ry="5" fill="#FFF1C2" /><circle cx="300" cy="200" r="4.2" fill="#FBD9B0" />
      <circle cx="300" cy="200" r="16" fill="url(#jrn-warm)" opacity=".9" />
      {/* Mary (kneeling) and Joseph (standing with staff) */}
      <g fill="#1A2447"><path d="M268 216 C262 200 266 190 274 188 C282 186 284 194 282 200 C286 206 286 212 286 216Z" /><circle cx="274" cy="183" r="5.5" /></g>
      <path d="M268 190 C266 180 280 178 280 188" fill="none" stroke="#7DB9E0" strokeWidth="2" />
      <g fill="#1A2447"><path d="M326 216 L326 194 C326 187 338 187 338 194 L338 216Z" /><circle cx="332" cy="182" r="5.5" /><rect x="341" y="176" width="2.4" height="40" /></g>
      {/* little lamb + snow ground */}
      <ellipse cx="404" cy="212" rx="12" ry="7" fill="#fff" /><circle cx="414" cy="208" r="4.5" fill="#2A2A3A" /><rect x="397" y="216" width="2.4" height="6" fill="#2A2A3A" /><rect x="408" y="216" width="2.4" height="6" fill="#2A2A3A" />
      <ellipse cx="190" cy="214" rx="11" ry="6.5" fill="#fff" /><circle cx="180" cy="211" r="4.2" fill="#2A2A3A" /><rect x="185" y="217" width="2.4" height="6" fill="#2A2A3A" /><rect x="196" y="217" width="2.4" height="6" fill="#2A2A3A" />
      {/* silver sparkles */}
      {[[120, 100], [480, 96], [210, 130], [392, 128], [330, 20]].map(([x, y], i) => <path key={i} d={`M${x} ${y - 6} L${x + 1.6} ${y - 1.6} L${x + 6} ${y} L${x + 1.6} ${y + 1.6} L${x} ${y + 6} L${x - 1.6} ${y + 1.6} L${x - 6} ${y} L${x - 1.6} ${y - 1.6}Z`} fill="#E8F1FA" opacity=".9" />)}
    </svg>
  )
}

const CSS = `
.jrn-wrap { position: fixed; inset: 0; z-index: 2147482000; background: rgba(6,20,42,.6); display: grid; place-items: center; padding: 14px; }
.jrn-card { position: relative; width: min(560px, 100%); max-height: calc(100vh - 28px); display: flex; flex-direction: column; border-radius: 30px; overflow: hidden; font-family: 'Lora', Georgia, serif; color: #1C2A3A;
  border: 3px solid #E9EEF4; box-shadow: 0 0 0 2px #E3B23C, 0 0 0 6px rgba(233,238,244,.7), 0 0 40px rgba(150,210,255,.5), 0 30px 80px -20px rgba(0,20,50,.75);
  background: #FBF4E4; animation: jrnIn .3s ease; }
@keyframes jrnIn { from { opacity: 0; transform: translateY(12px) scale(.98) } to { opacity: 1; transform: none } }
.jrn-hero { position: relative; flex: 0 0 auto; height: 206px; background: #0F4C7C; }
.jrn-hero::after { content: ''; position: absolute; inset: 0; background: url(${ART}xcal_glitter.png) 0 0 / 300px 300px repeat; opacity: .35; mix-blend-mode: screen; pointer-events: none; }
.jrn-hero-fade { position: absolute; left: 0; right: 0; bottom: 0; height: 16px; background: linear-gradient(180deg, transparent, #FBF4E4); pointer-events: none; }
.jrn-close { position: absolute; top: 12px; right: 12px; z-index: 5; width: 40px; height: 40px; border-radius: 50%; border: 2px solid #F4F7FB; cursor: pointer; background: radial-gradient(circle at 35% 30%, #1E8E9A, #0B5C66); color: #fff; font-size: 20px; line-height: 1; display: grid; place-items: center; box-shadow: 0 6px 14px -6px rgba(0,30,50,.7); }
.jrn-close:hover { transform: scale(1.06); }
.jrn-body { overflow-y: auto; padding: 0 22px 22px; min-height: 0; }
.jrn-title { font-family: 'Great Vibes', 'Kaushan Script', cursive; font-size: clamp(30px, 7vw, 42px); line-height: 1.05; margin-top: 6px !important; text-align: center; color: #12395E; margin: 0; text-shadow: 0 1px 0 #fff; }
.jrn-sub { text-align: center; font-weight: 600; font-size: 14.5px; color: #1C2A3A; margin: 2px 0 12px; }
.jrn-pill { display: inline-block; background: linear-gradient(180deg, #17758A, #0B5C66); color: #fff; font-weight: 700; font-size: 13px; padding: 4px 16px; border-radius: 999px; box-shadow: 0 0 0 2px #E3B23C inset; }
.jrn-day { background: #fff; border: 1.5px solid #E6D6AE; border-radius: 18px; padding: 14px 16px 16px; box-shadow: 0 10px 22px -16px rgba(70,50,10,.6); text-align: center; }
.jrn-day h3 { font-family: 'Cormorant Garamond', 'Lora', serif; font-size: 30px; margin: 8px 0 0; color: #0B5C66; }
.jrn-day h4 { margin: 0 0 8px; font-family: 'Cormorant Garamond', 'Lora', serif; font-style: italic; font-size: 19px; font-weight: 700; color: #1C2A3A; }
.jrn-quote { font-style: italic; font-size: 14.5px; line-height: 1.5; color: #2A3B4D; margin: 0 10px 12px; }
.jrn-row { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
.jrn-btn { display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 10px 22px; font: 700 14.5px Lora, Georgia, serif; cursor: pointer; border: 2px solid #E3B23C; background: linear-gradient(180deg, #17758A, #0B5560); color: #fff; box-shadow: 0 8px 16px -10px rgba(0,40,50,.8); }
.jrn-btn.ghost { background: #fff; color: #0B5C66; border-color: #CBB77A; }
.jrn-btn:disabled { opacity: .55; cursor: default; }
.jrn-btn:focus-visible, .jrn-chip:focus-visible, .jrn-close:focus-visible, .jrn-about:focus-visible { outline: 3px solid #E3B23C; outline-offset: 2px; }
.jrn-refl { margin-top: 14px; background: #FFFDF6; border: 1.5px solid #E6D6AE; border-radius: 16px; padding: 12px 16px; }
.jrn-refl b { font-family: 'Cormorant Garamond', Lora, serif; font-style: italic; font-size: 20px; color: #0B5C66; }
.jrn-refl p { margin: 6px 0 0; font-size: 14px; line-height: 1.5; }
.jrn-prog { margin-top: 14px; } .jrn-prog-lab { font-weight: 700; font-size: 14px; color: #0B3F5C; margin-bottom: 6px; }
.jrn-dots { display: flex; gap: 5px; flex-wrap: wrap; padding: 8px 12px; background: linear-gradient(180deg, #EEF2F6, #DDE5EE); border-radius: 999px; box-shadow: inset 0 0 0 1.5px #C5CEDA; justify-content: center; }
.jrn-dot { width: 15px; height: 15px; border-radius: 50%; background: #fff; border: 1.5px solid #B7C2CF; }
.jrn-dot.on { background: radial-gradient(circle at 35% 30%, #FFF3B8, #E3B23C); border-color: #B8860B; }
.jrn-chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(46px, 1fr)); gap: 6px; margin-top: 10px; }
.jrn-chip { border: 1.5px solid #CBB77A; background: #fff; color: #0B5C66; border-radius: 12px; padding: 6px 0; font: 700 13px Lora, serif; cursor: pointer; }
.jrn-chip.on { background: #EAF6F0; } .jrn-chip.sel { box-shadow: 0 0 0 2px #E3B23C; } .jrn-chip.lock { opacity: .45; cursor: default; }
.jrn-about { width: 100%; margin-top: 12px; display: flex; align-items: center; gap: 8px; background: #fff; border: 1.5px solid #E6D6AE; border-radius: 14px; padding: 10px 14px; font: italic 700 15px 'Cormorant Garamond', Lora, serif; color: #1C2A3A; cursor: pointer; }
.jrn-abouttxt { font-size: 13.5px; line-height: 1.55; padding: 8px 6px 0; color: #2A3B4D; }
.jrn-read { font-size: 17px; line-height: 1.75; color: #1C2A3A; }
.jrn-read p { margin: 0 0 12px; } .jrn-read .q { padding-left: 22px; font-style: italic; margin: 0 0 12px; } .jrn-read .q div { margin: 0; }
.jrn-v { font: 700 10.5px/1 Lora, serif; color: #B8860B; vertical-align: super; margin: 0 3px 0 5px; }
.jrn-audio { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: #fff; border: 1.5px solid #E6D6AE; border-radius: 16px; padding: 10px 12px; margin: 10px 0 14px; }
.jrn-ic { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; cursor: pointer; border: 2px solid #E3B23C; background: linear-gradient(180deg, #17758A, #0B5560); color: #fff; font-size: 16px; }
.jrn-ic.sm { width: 32px; height: 32px; font-size: 13px; background: #fff; color: #0B5C66; border-color: #CBB77A; }
.jrn-ic:focus-visible { outline: 3px solid #E3B23C; outline-offset: 2px; }
.jrn-vol { display: flex; align-items: center; gap: 6px; margin-left: auto; font-size: 14px; } .jrn-vol input { width: 96px; accent-color: #0B5C66; }
.jrn-bar { height: 5px; border-radius: 5px; background: #E5E9EE; overflow: hidden; flex: 1 1 100%; } .jrn-bar i { display: block; height: 100%; background: linear-gradient(90deg, #17758A, #E3B23C); }
.jrn-star { display: inline-block; width: 15px; height: 15px; vertical-align: -2px; }
@media (prefers-reduced-motion: reduce) { .jrn-card { animation: none; } }
`

// ---------- the popup ----------
export default function Journey({ onClose, userId }) {
  const today = journeyToday()
  const cacheKey = `cc.journey2026.${userId || 'me'}.read`
  const [done, setDone] = useState(() => lsGet(cacheKey, []))
  const [sel, setSel] = useState(() => today >= 1 ? today : 1)
  const [view, setView] = useState('home')      // home | read
  const [data, setData] = useState(_data)
  const [err, setErr] = useState(false)
  const [about, setAbout] = useState(false)
  const bodyRef = useRef(null)

  useEffect(() => {
    if (!document.getElementById('jrn-font')) { const l = document.createElement('link'); l.id = 'jrn-font'; l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Great+Vibes&family=Cormorant+Garamond:ital,wght@0,600;0,700;1,600;1,700&family=Lora:ital,wght@0,400;0,600;0,700;1,400&display=swap'; document.head.appendChild(l) }
    loadData().then(setData).catch(() => setErr(true))
  }, [])
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { if (view === 'read') setView('home'); else onClose() } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [view, onClose])
  useEffect(() => {
    if (!userId) return
    supabase.from('seasonal_prefs').select('key, enabled').eq('profile_id', userId).like('key', 'journey-2026-%').then(({ data: rows }) => {
      if (!Array.isArray(rows)) return
      const days = rows.filter(r => r.enabled).map(r => Number(r.key.slice(-2))).filter(Boolean)
      setDone(prev => { const all = [...new Set([...prev, ...days])]; lsSet(cacheKey, all); return all })
    })
  }, [userId]) // eslint-disable-line react-hooks/exhaustive-deps
  const setRead = (d, on) => {
    setDone(prev => { const all = on ? [...new Set([...prev, d])] : prev.filter(x => x !== d); lsSet(cacheKey, all); return all })
    if (userId) supabase.from('seasonal_prefs').upsert({ profile_id: userId, key: KEY(d), enabled: on, updated_at: new Date().toISOString() }, { onConflict: 'profile_id,key' }).then(() => {})
  }
  const blocks = useMemo(() => (data && sel >= 1 && sel <= 25 ? passageFor(data, sel) : []), [data, sel])
  const chunks = useMemo(() => chunksFor(blocks), [blocks])
  const audio = useNarration(chunks)
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0 }, [view, sel])
  const [title, blurb] = sel === 25 ? GIFT : DAYS[sel - 1]
  const readCount = done.filter(d => d >= 1 && d <= 24).length
  const quote = blocks.length ? blocks[0].l.slice(0, 2).map(([, t]) => t).join(' ') : ''
  const time = fmtTime(wordsOf(blocks))
  const goTo = (d) => { if (d <= today) { audio.stop(); setSel(d); setView('home') } }

  return (
    <div className="jrn-wrap" role="dialog" aria-modal="true" aria-label="The Journey to Christmas" onClick={onClose}>
      <style>{CSS}</style>
      <div className="jrn-card" onClick={e => e.stopPropagation()}>
        <button className="jrn-close" onClick={onClose} aria-label="Close">✕</button>
        <div className="jrn-hero"><NativityArt /><div className="jrn-hero-fade" /></div>
        <div className="jrn-body" ref={bodyRef}>
          <h2 className="jrn-title">The Journey to Christmas</h2>
          <div className="jrn-sub">A Daily Reading Through the Gospel of Luke</div>
          {today === 0 ? (
            <div className="jrn-day"><h3>Coming December 1</h3><p className="jrn-quote" style={{ marginTop: 8 }}>One chapter of Luke unlocks each day, ending on Christmas Day with “The Greatest Gift of All.” Come back on December 1!</p></div>
          ) : view === 'home' ? (
            <>
              <div className="jrn-day">
                <span className="jrn-pill">{sel === 25 ? 'Christmas Day' : `Day ${sel} of 24`}</span>
                <h3>{sel === 25 ? 'Luke 2 · John 3:16' : `Luke ${sel}`}</h3>
                <h4>{title}</h4>
                {quote && <p className="jrn-quote">“{quote.length > 220 ? quote.slice(0, 217).replace(/\s+\S*$/, '') + '…' : quote}”</p>}
                <div className="jrn-row">
                  <button className="jrn-btn" onClick={() => setView('read')} disabled={!data}>📖 Read {sel === 25 ? 'the Christmas story' : `Luke ${sel}`}</button>
                  {audio.supported && <button className="jrn-btn ghost" onClick={() => { audio.play(); setView('read') }} disabled={!data}>▶ Listen · {time}</button>}
                </div>
              </div>
              <div className="jrn-refl"><b>Today’s Reflection</b><p>{blurb}</p></div>
              <div className="jrn-prog">
                <div className="jrn-prog-lab">Reading Progress: {readCount} of 24{done.includes(25) ? ' · and the Christmas Day reading ✓' : ''}</div>
                <div className="jrn-dots" aria-label={`${readCount} of 24 chapters read`}>{Array.from({ length: 24 }, (_, i) => <span key={i} className={'jrn-dot' + (done.includes(i + 1) ? ' on' : '')} />)}</div>
                <div className="jrn-chips" aria-label="Revisit a reading">
                  {Array.from({ length: 25 }, (_, i) => i + 1).map(d => (
                    <button key={d} className={'jrn-chip' + (done.includes(d) ? ' on' : '') + (d === sel ? ' sel' : '') + (d > today ? ' lock' : '')} onClick={() => goTo(d)} disabled={d > today}
                      title={d > today ? `Unlocks December ${d}` : d === 25 ? 'The Greatest Gift of All' : DAYS[d - 1][0]}>{d === 25 ? '⭐' : d}{done.includes(d) ? '✓' : d > today ? '🔒' : ''}</button>
                  ))}
                </div>
              </div>
              <button className="jrn-about" onClick={() => setAbout(a => !a)} aria-expanded={about}>ⓘ About This Journey <span style={{ marginLeft: 'auto' }}>{about ? '▴' : '▾'}</span></button>
              {about && <div className="jrn-abouttxt">One chapter of the Gospel of Luke unlocks each day from December 1 to 24, and on Christmas Day we read the nativity itself along with John 3:16. Scripture is from the World English Bible (public domain). Everything here is optional, your progress is private to you, and audio only plays when you press Play.</div>}
            </>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                <button className="jrn-btn ghost" style={{ padding: '6px 16px' }} onClick={() => { audio.stop(); setView('home') }}>‹ Back</button>
                <span style={{ fontWeight: 700, color: '#0B5C66' }}>{sel === 25 ? title : `Luke ${sel} · ${title}`}</span>
              </div>
              {audio.supported && (
                <div className="jrn-audio" role="group" aria-label="Audio narration">
                  {audio.state === 'playing'
                    ? <button className="jrn-ic" onClick={audio.pause} aria-label="Pause">❚❚</button>
                    : <button className="jrn-ic" onClick={audio.play} aria-label={audio.state === 'paused' ? 'Resume' : 'Play'}>▶</button>}
                  <button className="jrn-ic sm" onClick={audio.stop} aria-label="Stop" disabled={audio.state === 'idle'}>■</button>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{audio.state === 'playing' ? 'Reading aloud…' : audio.state === 'paused' ? 'Paused' : `Listen · ${time}`}</span>
                  <label className="jrn-vol">🔊<input type="range" min="0" max="1" step="0.05" value={audio.volume} onChange={e => audio.setVolume(Number(e.target.value))} aria-label="Volume" /></label>
                  {audio.state !== 'idle' && <div className="jrn-bar"><i style={{ width: `${Math.round(audio.progress * 100)}%` }} /></div>}
                </div>
              )}
              {err && <p>Sorry, the reading could not be loaded. Please try again in a moment.</p>}
              <div className="jrn-read">
                {blocks.map((b, i) => (
                  <React.Fragment key={i}>
                    {b.heading && <div style={{ fontWeight: 700, color: '#0B5C66', margin: '16px 0 6px' }}>John 3:16</div>}
                    {i === 0 && sel === 25 && <div style={{ fontWeight: 700, color: '#0B5C66', margin: '0 0 6px' }}>Luke 2:1–20</div>}
                    {b.k === 'q'
                      ? <div className="q">{b.l.map(([v, t]) => <div key={v + t}><span className="jrn-v">{v}</span>{t}</div>)}</div>
                      : <p>{b.l.map(([v, t]) => <span key={v}><span className="jrn-v">{v}</span>{t} </span>)}</p>}
                  </React.Fragment>
                ))}
              </div>
              <div className="jrn-row" style={{ marginTop: 14 }}>
                {done.includes(sel)
                  ? <button className="jrn-btn ghost" onClick={() => setRead(sel, false)}>✓ Marked as read (tap to undo)</button>
                  : <button className="jrn-btn" onClick={() => setRead(sel, true)}>✓ Mark as read</button>}
                {sel < today && sel < 25 && <button className="jrn-btn ghost" onClick={() => goTo(sel + 1)}>Next chapter ›</button>}
              </div>
              <p style={{ textAlign: 'center', fontSize: 12, color: '#6A7A8A', margin: '12px 0 0' }}>World English Bible (public domain) · your progress is private</p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
