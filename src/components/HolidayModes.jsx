import React, { useEffect, useRef, useState } from 'react'

// ============================================================
// HANUKKAH MODE + KWANZAA MODE (2026-12-01, Becky's request) and the holiday picker that
// replaces the single "Christmas Mode" switch.
//
//  • Each person picks one look for themselves: Standard · Christmas Mode · Hanukkah Mode · Kwanzaa Mode.
//    The choice is saved per person (seasonal_prefs) and only they see it.
//  • Hanukkah Mode is offered on Hanukkah (Dec 4–12, 2026), Kwanzaa Mode on Kwanzaa (Dec 26 – Jan 1).
//    Admins/owners can preview both any time during the season.
//  • These two modes are colors and decorations only: a color theme, falling stars/sparks and a banner
//    with a menorah (candles lit for the night) or kinara (candles lit for the day). Everything is a
//    fixed, click-through layer or a background color, so it never covers a button, field or text.
// ============================================================

const reduceMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

// today's month/day in Eastern time (the same clock the other seasons use)
export function etMonthDay(d = new Date()) {
  const [mo, da] = d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric' }).split('/').map(Number)
  return [mo, da]
}
// Hanukkah 2026: sundown Fri Dec 4 to nightfall Sat Dec 12.  Kwanzaa: Dec 26 – Jan 1.
export function inHolidayWindow(kind, d = new Date()) {
  const [mo, da] = etMonthDay(d)
  if (kind === 'hanukkah') return mo === 12 && da >= 4 && da <= 12
  if (kind === 'kwanzaa') return (mo === 12 && da >= 26) || (mo === 1 && da === 1)
  if (kind === 'newyear') return (mo === 12 && da === 31) || (mo === 1 && da === 1)
  return false
}
// which night / day it is (admins previewing outside the dates see every candle lit)
export function holidayCount(kind, d = new Date()) {
  const [mo, da] = etMonthDay(d)
  if (kind === 'hanukkah') return inHolidayWindow('hanukkah', d) ? Math.min(8, da - 3) : 8
  if (kind === 'kwanzaa') return inHolidayWindow('kwanzaa', d) ? (mo === 12 ? da - 25 : 7) : 7
  return 0
}
export const HOLIDAY_KEYS = { christmas: 'christmas_mode-2026', hanukkah: 'hanukkah_mode-2026', kwanzaa: 'kwanzaa_mode-2026', newyear: 'newyear_mode-2026' }

const KWANZAA_DAYS = [
  ['Umoja', 'Unity'], ['Kujichagulia', 'Self-Determination'], ['Ujima', 'Collective Work & Responsibility'], ['Ujamaa', 'Cooperative Economics'],
  ['Nia', 'Purpose'], ['Kuumba', 'Creativity'], ['Imani', 'Faith'],
]

const THEMES = {
  newyear: { label: 'New Year Mode', emoji: '🥂', ink: '#0B1235', accent: '#C9A227', accent2: '#8A6A12', soft: '#FBF5DD', softer: '#FFFBEC', mid: '#F4E9BE', line: '#E2CE86', navA: '#FBE79A', navB: '#E0B93A', navInk: '#1A1300', side: '#0F1642', sideLine: '#2B3578', sideInk: '#F6E7A8', sideSub: '#D9CC96', sideLabel: '#8E97D6',
    title: 'Happy New Year', sparkle: ['#F6DB7A', '#FFFFFF', '#E0B93A', '#C0C8E8', '#FFE9A0', '#FFFFFF'] },
  hanukkah: { label: 'Hanukkah Mode', emoji: '🕎', ink: '#13306B', accent: '#1F4FA3', accent2: '#0F3A82', soft: '#E7EFFB', softer: '#F2F7FE', mid: '#CFE0F6', line: '#B8CDEB', navA: '#9CC0F0', navB: '#5E93D8', navInk: '#0A2250', side: '#EAF1FB', sideLine: '#CFE0F6', sideInk: '#12295C', sideSub: '#2A4A86', sideLabel: '#5F7DB0',
    title: 'Happy Hanukkah!', sparkle: ['#FFFFFF', '#BFD6F5', '#7FA8E0', '#D9B64A'] },
  kwanzaa: { label: 'Kwanzaa Mode', emoji: '🕯️', ink: '#2B1B12', accent: '#007A3D', accent2: '#005A2D', soft: '#FBF1E1', softer: '#FEF8EE', mid: '#F1DFC2', line: '#E4CBA3', navA: '#F2A9A9', navB: '#D95757', navInk: '#3B0A0A', side: '#FBF3E6', sideLine: '#EBD7B5', sideInk: '#2B1B12', sideSub: '#4B3426', sideLabel: '#8A6A4D',
    title: 'Heri za Kwanzaa!', sparkle: ['#BB0A1E', '#007A3D', '#1A1A1A', '#E3B23C'] },
}

const HANUKKAH_CSS = `
html.cc-hol-hanukkah .topbar, html.cc-hol-hanukkah .workbar { background:
  radial-gradient(circle at 12% 30%, rgba(255,255,255,.95) 0 1.5px, transparent 2.5px),
  radial-gradient(circle at 31% 70%, rgba(255,255,255,.9) 0 1.2px, transparent 2.2px),
  radial-gradient(circle at 48% 25%, rgba(255,255,255,.95) 0 1.6px, transparent 2.6px),
  radial-gradient(circle at 66% 65%, rgba(255,255,255,.9) 0 1.2px, transparent 2.2px),
  radial-gradient(circle at 83% 35%, rgba(255,255,255,.95) 0 1.5px, transparent 2.5px),
  radial-gradient(ellipse at 50% 0%, #F7FBFF 0%, transparent 70%),
  linear-gradient(180deg, #D7E8FB 0%, #BFD8F5 100%) !important;
  background-size: 190px 100%, 230px 100%, 170px 100%, 260px 100%, 210px 100%, 100% 100%, 100% 100% !important; }
:root[data-theme="dark"].cc-hol-hanukkah .topbar, :root[data-theme="dark"].cc-hol-hanukkah .workbar { background: linear-gradient(180deg, #16284A, #0F1D38) !important; }
html.cc-hol-hanukkah [data-cc-chatpane] > div[style*="overflow-y: auto"] { background:
  url(/seasonal/hanukkah/menorah_scene.svg) right bottom / auto min(68%, 400px) no-repeat,
  radial-gradient(circle at 18% 22%, rgba(255,255,255,.95) 0 26px, transparent 27px),
  radial-gradient(circle at 70% 14%, rgba(255,255,255,.8) 0 40px, transparent 41px),
  radial-gradient(circle at 42% 58%, rgba(255,255,255,.7) 0 18px, transparent 19px),
  radial-gradient(circle at 90% 46%, rgba(255,255,255,.75) 0 24px, transparent 25px),
  radial-gradient(circle at 8% 78%, rgba(255,255,255,.7) 0 32px, transparent 33px),
  linear-gradient(115deg, transparent 30%, rgba(255,255,255,.5) 38%, transparent 46%, rgba(255,255,255,.35) 58%, transparent 66%),
  linear-gradient(180deg, #F4F9FF 0%, #DCEAFB 100%) !important; }
:root[data-theme="dark"].cc-hol-hanukkah [data-cc-chatpane] > div[style*="overflow-y: auto"] { background: url(/seasonal/hanukkah/menorah_scene.svg) right bottom / auto min(68%, 400px) no-repeat, linear-gradient(180deg, #14233F, #0E1A31) !important; }
@keyframes holShimmer { 0%, 100% { filter: brightness(1) } 50% { filter: brightness(1.25) } }
.hol-gold-frame { animation: holShimmer 3.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .hol-gold-frame { animation: none; } }
`


const NEWYEAR_CSS = `
html.cc-hol-newyear .topbar { background:
  radial-gradient(circle at 9% 38%, #FFFFFF 0 1.6px, transparent 2.8px),
  radial-gradient(circle at 24% 66%, #E0B93A 0 1.8px, transparent 3px),
  radial-gradient(circle at 41% 30%, #FFFFFF 0 1.4px, transparent 2.6px),
  radial-gradient(circle at 58% 72%, #E0B93A 0 1.8px, transparent 3px),
  radial-gradient(circle at 76% 34%, #FFFFFF 0 1.6px, transparent 2.8px),
  radial-gradient(circle at 92% 68%, #E0B93A 0 1.6px, transparent 2.8px),
  linear-gradient(115deg, #FFF3C2 0%, #F7DC7C 30%, #FFF6CF 50%, #F2D064 72%, #FFF3C2 100%) !important;
  background-size: 190px 100%, 240px 100%, 170px 100%, 270px 100%, 210px 100%, 250px 100%, 100% 100% !important; }
html.cc-hol-newyear .workbar { background: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='14' viewBox='0 0 120 14'><polygon points='0,0 20,0 10,14' fill='%230F1642'/><polygon points='20,0 40,0 30,14' fill='%23E0B93A'/><polygon points='40,0 60,0 50,14' fill='%23C0C8E8'/><polygon points='60,0 80,0 70,14' fill='%230F1642'/><polygon points='80,0 100,0 90,14' fill='%23E0B93A'/><polygon points='100,0 120,0 110,14' fill='%23C0C8E8'/></svg>") top left / 120px 14px repeat-x, linear-gradient(180deg, #FFF8DA, #FBF0C4) !important; padding-top: 14px; }
:root[data-theme="dark"].cc-hol-newyear .topbar, :root[data-theme="dark"].cc-hol-newyear .workbar { background: linear-gradient(180deg, #1A1F4D, #0F1642) !important; }
html.cc-hol-newyear .sidebar .user-chip { background: rgba(255,255,255,.95); }
html.cc-hol-newyear .sidebar .user-name { color: #0B1235; }
html.cc-hol-newyear .sidebar .user-role, html.cc-hol-newyear .sidebar .signout { color: #3A4577; }
html.cc-hol-newyear .sidebar { background: linear-gradient(180deg, #151C52 0%, #0B1035 100%) !important; }
html.cc-hol-newyear [data-cc-chatpane] > div[style*="overflow-y: auto"] { background:
  url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='900' height='220' viewBox='0 0 900 220' preserveAspectRatio='xMidYMax slice'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='%23141B4D'/><stop offset='1' stop-color='%230A0F30'/></linearGradient></defs><g fill='url(%23g)'><rect x='0' y='150' width='60' height='70'/><rect x='60' y='110' width='45' height='110'/><rect x='105' y='135' width='70' height='85'/><rect x='175' y='80' width='40' height='140'/><polygon points='175,80 195,50 215,80'/><rect x='215' y='125' width='80' height='95'/><rect x='295' y='95' width='50' height='125'/><rect x='345' y='140' width='90' height='80'/><rect x='435' y='70' width='55' height='150'/><rect x='490' y='120' width='60' height='100'/><rect x='550' y='100' width='45' height='120'/><rect x='595' y='140' width='85' height='80'/><rect x='680' y='85' width='50' height='135'/><rect x='730' y='125' width='75' height='95'/><rect x='805' y='105' width='95' height='115'/></g><g fill='%23F6DB7A' opacity='.85'><rect x='70' y='125' width='4' height='5'/><rect x='84' y='140' width='4' height='5'/><rect x='185' y='100' width='4' height='5'/><rect x='185' y='120' width='4' height='5'/><rect x='305' y='112' width='4' height='5'/><rect x='320' y='132' width='4' height='5'/><rect x='447' y='90' width='4' height='5'/><rect x='462' y='110' width='4' height='5'/><rect x='447' y='130' width='4' height='5'/><rect x='692' y='105' width='4' height='5'/><rect x='707' y='125' width='4' height='5'/><rect x='820' y='125' width='4' height='5'/><rect x='850' y='145' width='4' height='5'/><rect x='360' y='160' width='4' height='5'/><rect x='610' y='160' width='4' height='5'/></g></svg>") bottom center / 100% auto no-repeat,
  radial-gradient(circle at 14% 16%, rgba(224,185,58,.35) 0 2px, transparent 3px),
  radial-gradient(circle at 70% 9%, rgba(224,185,58,.4) 0 2px, transparent 3px),
  radial-gradient(circle at 38% 40%, rgba(224,185,58,.3) 0 2px, transparent 3px),
  radial-gradient(circle at 90% 30%, rgba(224,185,58,.35) 0 2px, transparent 3px),
  linear-gradient(180deg, #FFFCEF 0%, #F6EBC2 100%) !important; }
:root[data-theme="dark"].cc-hol-newyear [data-cc-chatpane] > div[style*="overflow-y: auto"] { background: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='900' height='220' viewBox='0 0 900 220' preserveAspectRatio='xMidYMax slice'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='%23141B4D'/><stop offset='1' stop-color='%230A0F30'/></linearGradient></defs><g fill='url(%23g)'><rect x='0' y='150' width='60' height='70'/><rect x='60' y='110' width='45' height='110'/><rect x='105' y='135' width='70' height='85'/><rect x='175' y='80' width='40' height='140'/><polygon points='175,80 195,50 215,80'/><rect x='215' y='125' width='80' height='95'/><rect x='295' y='95' width='50' height='125'/><rect x='345' y='140' width='90' height='80'/><rect x='435' y='70' width='55' height='150'/><rect x='490' y='120' width='60' height='100'/><rect x='550' y='100' width='45' height='120'/><rect x='595' y='140' width='85' height='80'/><rect x='680' y='85' width='50' height='135'/><rect x='730' y='125' width='75' height='95'/><rect x='805' y='105' width='95' height='115'/></g><g fill='%23F6DB7A' opacity='.85'><rect x='70' y='125' width='4' height='5'/><rect x='84' y='140' width='4' height='5'/><rect x='185' y='100' width='4' height='5'/><rect x='185' y='120' width='4' height='5'/><rect x='305' y='112' width='4' height='5'/><rect x='320' y='132' width='4' height='5'/><rect x='447' y='90' width='4' height='5'/><rect x='462' y='110' width='4' height='5'/><rect x='447' y='130' width='4' height='5'/><rect x='692' y='105' width='4' height='5'/><rect x='707' y='125' width='4' height='5'/><rect x='820' y='125' width='4' height='5'/><rect x='850' y='145' width='4' height='5'/><rect x='360' y='160' width='4' height='5'/><rect x='610' y='160' width='4' height='5'/></g></svg>") bottom center / 100% auto no-repeat, linear-gradient(180deg, #131A4A, #0A0F30) !important; }
`

const KENTE = `repeating-linear-gradient(90deg, #BB0A1E 0 14px, #111 14px 20px, #007A3D 20px 34px, #E3B23C 34px 38px)`
const KWANZAA_CSS = `
html.cc-hol-kwanzaa .topbar, html.cc-hol-kwanzaa .workbar { background:
  radial-gradient(ellipse at 50% 0%, #FFF8EA 0%, transparent 70%),
  linear-gradient(180deg, #F8E7C8 0%, #F1D9AE 100%) !important; }
:root[data-theme="dark"].cc-hol-kwanzaa .topbar, :root[data-theme="dark"].cc-hol-kwanzaa .workbar { background: linear-gradient(180deg, #2B1B12, #1F130C) !important; }
html.cc-hol-kwanzaa [data-cc-chatpane] > div[style*="overflow-y: auto"] { background:
  url(/seasonal/kwanzaa/kinara_scene.svg) right bottom / auto min(66%, 380px) no-repeat,
  repeating-linear-gradient(45deg, rgba(187,10,30,.045) 0 2px, transparent 2px 26px),
  repeating-linear-gradient(-45deg, rgba(0,122,61,.045) 0 2px, transparent 2px 26px),
  radial-gradient(ellipse at 50% 0%, #FFF9EE, transparent 75%),
  linear-gradient(180deg, #FCF1DD 0%, #F6E3C0 100%) !important; }
:root[data-theme="dark"].cc-hol-kwanzaa [data-cc-chatpane] > div[style*="overflow-y: auto"] { background: url(/seasonal/kwanzaa/kinara_scene.svg) right bottom / auto min(66%, 380px) no-repeat, linear-gradient(180deg, #2A1B12, #1E130C) !important; }
`

const THEME_CSS = (kind) => {
  const t = THEMES[kind]
  return `
html.cc-hol { --hol-a: 78%; --hol-b: 60%; }
:root[data-theme="dark"].cc-hol { --hol-a: 14%; --hol-b: 8%; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]).cc-hol { --hol-a: 14%; --hol-b: 8%; } }
html.cc-hol .topbar { background: linear-gradient(90deg, color-mix(in srgb, ${t.soft} var(--hol-a), var(--surface)) 0%, color-mix(in srgb, ${t.softer} var(--hol-a), var(--surface)) 50%, color-mix(in srgb, ${t.soft} var(--hol-a), var(--surface)) 100%) !important; border-bottom-color: color-mix(in srgb, ${t.line} 55%, var(--line)) !important; }
html.cc-hol .workbar { background: color-mix(in srgb, ${t.softer} calc(var(--hol-a) * .9), var(--workbar-bg)) !important; border-bottom-color: color-mix(in srgb, ${t.line} 45%, var(--workbar-line)) !important; }
html.cc-hol .main { background: color-mix(in srgb, ${t.mid} var(--hol-b), var(--canvas)); }
html.cc-hol [data-cc-chatpane] { background: linear-gradient(180deg, color-mix(in srgb, ${t.softer} var(--hol-a), var(--surface)) 0%, color-mix(in srgb, ${t.soft} var(--hol-a), var(--surface)) 100%); }
html.cc-hol .sidebar { background: linear-gradient(180deg, ${t.side} 0%, ${t.soft} 100%) !important; border-right: 1px solid ${t.sideLine}; }
html.cc-hol .sidebar .brand { background: radial-gradient(ellipse 62% 58% at 50% 62%, #FFFFFF 0 58%, rgba(255,255,255,.7) 74%, transparent 100%); box-shadow: none; }
html.cc-hol .sidebar .nav-item, html.cc-hol .sidebar .nav-subitem { color: ${t.sideInk}; }
html.cc-hol .sidebar .nav-subitem { color: ${t.sideSub}; }
html.cc-hol .sidebar .nav-label, html.cc-hol .sidebar .nav-group-label { color: ${t.sideLabel}; }
html.cc-hol .sidebar .nav-item .ic, html.cc-hol .sidebar .nav-item svg, html.cc-hol .sidebar .nav-caret { color: ${t.sideInk}; }
html.cc-hol .sidebar .nav-item:hover { background: ${t.accent}14; color: ${t.sideInk}; }
html.cc-hol .sidebar .nav-item.on { background: linear-gradient(180deg, ${t.navA} 0%, ${t.navB} 100%); color: ${t.navInk}; box-shadow: 0 8px 18px -12px ${t.accent}cc, inset 0 1px 0 rgba(255,255,255,.5); }
html.cc-hol .sidebar .nav-item.on .ic, html.cc-hol .sidebar .nav-item.on svg { color: ${t.navInk}; }
html.cc-hol .sidebar .user-chip { background: rgba(255,255,255,.88); border: 1px solid ${t.sideLine}; }
html.cc-hol .sidebar .user-name { color: ${t.sideInk}; }
html.cc-hol .sidebar .user-role { color: ${t.sideSub}; }
html.cc-hol .sidebar .signout { color: ${t.sideSub}; }
@keyframes holFlame { 0%, 100% { transform: scale(1) translateY(0); opacity: 1 } 50% { transform: scale(1.12, .92) translateY(.4px); opacity: .88 } }
.hol-flame { transform-box: fill-box; transform-origin: 50% 100%; animation: holFlame 1.6s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .hol-flame { animation: none; } }
${kind === 'hanukkah' ? HANUKKAH_CSS : kind === 'newyear' ? NEWYEAR_CSS : KWANZAA_CSS}
`
}

// ---------- the picker ----------
const PICKER_CSS = `
.hol-pick { pointer-events: auto; position: relative; }
.hol-pick-btn { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px 0 9px; border-radius: 999px; border: 1px solid rgba(15,61,69,.22); background: rgba(255,255,255,.86);
  font: inherit; font-size: 13.5px; font-weight: 700; color: #0F3D45; cursor: pointer; white-space: nowrap; box-shadow: 0 6px 14px -10px rgba(10,50,60,.6); }
:root[data-theme="dark"] .hol-pick-btn { background: rgba(20,40,46,.85); color: #D7EEF3; border-color: rgba(215,238,243,.25); }
.hol-pick-btn:focus-visible, .hol-opt:focus-visible { outline: 2px solid #38A3B0; outline-offset: 2px; }
.hol-pick-menu { position: absolute; right: 0; top: calc(100% + 6px); min-width: 190px; padding: 6px; border-radius: 14px; background: #fff; color: #12303A; border: 1px solid #D5E3E8;
  box-shadow: 0 18px 36px -14px rgba(8,40,50,.5); z-index: 2; }
:root[data-theme="dark"] .hol-pick-menu { background: #182a30; color: #E3F1F5; border-color: #2D4851; }
.hol-pick-cap { font-size: 10.5px; font-weight: 800; letter-spacing: .6px; text-transform: uppercase; color: #6A8791; padding: 4px 8px 6px; }
.hol-opt { display: flex; align-items: center; gap: 9px; width: 100%; padding: 8px 9px; border: 0; border-radius: 9px; background: transparent; font: inherit; font-size: 13.5px; font-weight: 600; color: inherit; cursor: pointer; text-align: left; }
.hol-opt:hover { background: rgba(31,140,151,.12); }
.hol-opt[aria-checked="true"] { background: rgba(31,140,151,.18); font-weight: 800; }
.hol-opt small { margin-left: auto; font-size: 10.5px; font-weight: 700; color: #7A8F97; }
`
export const LABELS = { off: ['❄️', 'Standard'], newyear: ['🎆', 'New Year Mode'], christmas: ['🎄', 'Christmas Mode'], hanukkah: ['🕎', 'Hanukkah Mode'], kwanzaa: ['🕯️', 'Kwanzaa Mode'] }
// 12/9 (Brittney): the holiday look picker lives in the profile menu. Seasonal publishes the current
// look, the choices and the setter here; ProfileMenu reads them. Nothing is published outside a season.
let _hp = null
const _hpSubs = new Set()
export function HolidayPickerPublish({ value, options, onChange }) {
  const key = value + '|' + options.map(o => o.value + (o.preview ? '*' : '')).join(',')
  useEffect(() => {
    _hp = { value, options, onChange }; _hpSubs.forEach(f => f(_hp))
    return () => { _hp = null; _hpSubs.forEach(f => f(null)) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
export function useHolidayPicker() {
  const [v, setV] = useState(_hp)
  useEffect(() => { _hpSubs.add(setV); setV(_hp); return () => { _hpSubs.delete(setV) } }, [])
  return v
}
export function HolidayPicker({ value, onChange, options, compact }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  const cur = LABELS[value] || LABELS.off
  return (
    <div className="hol-pick" ref={ref}>
      <style>{PICKER_CSS}</style>
      <button type="button" className="hol-pick-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)} title="Choose your holiday look (only you see it)">
        <span aria-hidden="true">{cur[0]}</span>{!compact && <span>{value === 'off' ? 'Holiday look' : cur[1]}</span>}<span aria-hidden="true" style={{ fontSize: 10 }}>▾</span>
      </button>
      {open && (
        <div className="hol-pick-menu" role="menu" aria-label="Holiday look">
          <div className="hol-pick-cap">Your holiday look</div>
          {options.map(o => (
            <button key={o.value} type="button" role="menuitemradio" aria-checked={value === o.value} className="hol-opt" onClick={() => { setOpen(false); onChange(o.value) }}>
              <span aria-hidden="true">{LABELS[o.value][0]}</span><span>{LABELS[o.value][1]}</span>{o.preview && <small>preview</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// where the picker + banner sit relative to the header (same spots the Christmas header uses)
function useRect(selector, every = 800) {
  const [rect, setRect] = useState(null)
  useEffect(() => {
    const read = () => {
      const el = document.querySelector(selector); const r = el && el.getBoundingClientRect()
      setRect(prev => {
        if (!r || r.width < 1) return prev ? null : prev
        if (prev && Math.abs(prev.top - r.top) < 1 && Math.abs(prev.left - r.left) < 1 && Math.abs(prev.right - r.right) < 1 && Math.abs(prev.height - r.height) < 1) return prev
        return { top: r.top, left: r.left, right: r.right, width: r.width, height: r.height }
      })
    }
    read(); const t0 = setTimeout(read, 90), t1 = setTimeout(read, 400)   // again right after the theme settles
    const t = setInterval(read, every); window.addEventListener('resize', read)
    return () => { clearTimeout(t0); clearTimeout(t1); clearInterval(t); window.removeEventListener('resize', read) }
  }, [selector, every])
  return rect
}
export function HolidayPickerDock({ value, onChange, options }) {
  const left = useRect('.topbar .crumb'), right = useRect('.topbar .tb-right'), bar = useRect('.topbar')
  if (!left || !right || !bar) return null
  const wide = window.innerWidth >= 1000
  const free = right.left - left.right - 32
  if (!wide && free < 120) return null
  const w = wide ? 186 : (free >= 460 ? 176 : 70)
  const style = wide
    ? { position: 'fixed', top: bar.top, height: bar.height, left: right.right + 12, width: w, zIndex: 880, display: 'flex', alignItems: 'center', pointerEvents: 'none' }
    : { position: 'fixed', top: bar.top, height: bar.height, left: right.left - 16 - w, width: w, zIndex: 880, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', pointerEvents: 'none' }
  return <div style={style}><HolidayPicker value={value} onChange={onChange} options={options} compact={!wide && w < 100} /></div>
}

// ---------- candle art ----------
// Menorah: 8 candles + the shamash (helper) in the middle; night N lights the N newest candles (right to left).
function Menorah({ night, height = 44 }) {
  const xs = [14, 26, 38, 50, 70, 82, 94, 106]
  const w = height * 120 / 64
  return (
    <svg width={w} height={height} viewBox="0 0 120 64" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <path d="M14 38 Q14 54 60 54 Q106 54 106 38" fill="none" stroke="#C9A227" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M26 38 Q26 51 60 51 Q94 51 94 38" fill="none" stroke="#C9A227" strokeWidth="2.6" strokeLinecap="round" opacity=".9" />
      <path d="M38 38 Q38 48 60 48 Q82 48 82 38" fill="none" stroke="#C9A227" strokeWidth="2.2" strokeLinecap="round" opacity=".85" />
      <line x1="60" y1="54" x2="60" y2="62" stroke="#C9A227" strokeWidth="3.4" strokeLinecap="round" />
      <rect x="46" y="60.5" width="28" height="3.5" rx="1.7" fill="#C9A227" />
      {xs.map((x, i) => {
        const lit = i >= 8 - night
        return (
          <g key={i}>
            <rect x={x - 2.6} y="22" width="5.2" height="16" rx="1.4" fill="#F4F7FC" stroke="#8FB0E0" strokeWidth=".8" />
            {lit && <path className="hol-flame" d={`M${x} 10.5 Q${x + 4} 16 ${x} 21 Q${x - 4} 16 ${x} 10.5Z`} fill="#F5B820" stroke="#E08A00" strokeWidth=".6" />}
          </g>
        )
      })}
      <rect x="57.2" y="12" width="5.6" height="26" rx="1.5" fill="#F4F7FC" stroke="#8FB0E0" strokeWidth=".8" />
      <path className="hol-flame" d="M60 0 Q64.5 6.5 60 11.5 Q55.5 6.5 60 0Z" fill="#F5B820" stroke="#E08A00" strokeWidth=".6" />
    </svg>
  )
}
// Kinara: 3 red | 1 black | 3 green; lit black first, then red (left) and green (right) alternating outward to inward.
const KINARA_ORDER = [3, 0, 6, 1, 5, 2, 4]    // candle index (left to right) lit on day 1..7
function Kinara({ day, height = 44 }) {
  const xs = [14, 30, 46, 60, 74, 90, 106]
  const colors = ['#BB0A1E', '#BB0A1E', '#BB0A1E', '#1A1A1A', '#007A3D', '#007A3D', '#007A3D']
  const lit = new Set(KINARA_ORDER.slice(0, day))
  const w = height * 120 / 64
  return (
    <svg width={w} height={height} viewBox="0 0 120 64" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <path d="M8 40 L8 36 L52 36 L52 44 L68 44 L68 36 L112 36 L112 40 L104 40 L104 46 L66 46 L66 54 L54 54 L54 46 L16 46 L16 40Z" fill="#7A4A1E" stroke="#4E2D10" strokeWidth="1" strokeLinejoin="round" />
      <rect x="44" y="55" width="32" height="5" rx="2" fill="#7A4A1E" stroke="#4E2D10" strokeWidth="1" />
      {xs.map((x, i) => (
        <g key={i}>
          <rect x={x - 3} y="14" width="6" height={i === 3 ? 22 : 20} rx="1.4" fill={colors[i]} stroke="#00000033" strokeWidth=".6" transform={i === 3 ? 'translate(0 -2)' : 'translate(0 0)'} />
          {lit.has(i) && <path className="hol-flame" d={`M${x} ${i === 3 ? 2 : 4} Q${x + 4.2} ${i === 3 ? 8 : 10} ${x} ${i === 3 ? 13 : 15} Q${x - 4.2} ${i === 3 ? 8 : 10} ${x} ${i === 3 ? 2 : 4}Z`} fill="#F5B820" stroke="#E08A00" strokeWidth=".6" />}
        </g>
      ))}
    </svg>
  )
}

// ---------- header banner ----------
function nyCountdown() {
  // time left until midnight New Year's (ET); after that, a welcome
  const [mo, da] = etMonthDay()
  if (!(mo === 12 && da === 31)) return 'Welcome, 2027! 🎉'
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date())
  const h = Number(parts.find(p => p.type === 'hour').value) % 24, m = Number(parts.find(p => p.type === 'minute').value)
  const left = (24 * 60) - (h * 60 + m)
  return `Countdown to 2027: ${Math.floor(left / 60)}h ${left % 60}m`
}
function HolidayBanner({ kind }) {
  const [, tick] = useState(0)
  useEffect(() => { if (kind !== 'newyear') return; const i = setInterval(() => tick(x => x + 1), 30000); return () => clearInterval(i) }, [kind])
  const left = useRect('.topbar .crumb'), right = useRect('.topbar .tb-right'), bar = useRect('.topbar')
  if (!left || !right || !bar) return null
  const t = THEMES[kind]
  const n = holidayCount(kind)
  const lo = left.right + 14, hi = right.left - 14
  const center = bar.left + bar.width / 2
  const half = Math.min(center - lo, hi - center)
  let width = half * 2, x = center - half
  if (width < 330) { width = hi - lo; x = lo }
  if (width < 300) return null
  const fit = Math.min(width, 640)
  const sub = kind === 'newyear' ? nyCountdown() : kind === 'hanukkah' ? `Night ${n} · Chag Sameach` : `Day ${n} · ${KWANZAA_DAYS[Math.max(0, n - 1)][0]} (${KWANZAA_DAYS[Math.max(0, n - 1)][1]})`
  const h = Math.min(bar.height - 6, 56)
  const art = Math.round(h * .82)
  const ny = kind === 'newyear'
  const heb = kind === 'hanukkah' || ny
  const side = ny ? <span style={{ fontSize: Math.round(art * .75), lineHeight: 1 }} aria-hidden="true">🥂</span> : heb ? <GoldStar size={Math.round(art * .9)} /> : <Diamond size={Math.round(art * .38)} />
  return (
    <div aria-label={`${t.title} ${sub}`} role="img" style={{ position: 'fixed', top: bar.top, height: bar.height, left: x + (width - fit) / 2, width: fit, zIndex: 870, pointerEvents: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: heb ? 18 : 14, userSelect: 'none' }}>
      {!heb && <Swoosh w={Math.min(150, (fit - 300) / 2)} h={h} />}
      {side}
      <div style={{ textAlign: 'center', lineHeight: 1.05, flexShrink: 0 }}>
        <div style={{ fontFamily: heb ? "'Great Vibes', 'Kaushan Script', cursive" : "'Kaushan Script', 'Dancing Script', cursive", fontSize: heb ? Math.round(Math.min(44, h * .8)) : Math.round(Math.min(40, h * .7)), color: ny ? '#0F1642' : heb ? '#14306E' : '#7A2A0E', whiteSpace: 'nowrap', textShadow: '0 1px 0 rgba(255,255,255,.9), 0 0 8px rgba(255,255,255,.7)' }}>{ny ? <>{t.title} <span style={{ fontWeight: 800, background: 'linear-gradient(180deg,#8A6A12,#E0B93A 45%,#8A6A12)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent', textShadow: 'none' }}>2027</span></> : t.title}</div>
        {fit >= 440 && <div style={{ marginTop: heb ? 0 : 3, fontFamily: 'Montserrat, system-ui, sans-serif', fontSize: heb ? 13 : 11.5, fontWeight: heb ? 800 : 700, color: ny ? '#0F1642' : heb ? '#14306E' : t.ink, opacity: heb ? 1 : .8, whiteSpace: 'nowrap' }}>{sub}</div>}
      </div>
      {side}
      {!heb && <Swoosh w={Math.min(150, (fit - 300) / 2)} h={h} flip />}
    </div>
  )
}

function Diamond({ size = 16 }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ display: 'block' }}><path d="M10 1 L19 10 L10 19 L1 10Z" fill="#E3B23C" stroke="#8A5A0A" strokeWidth="1.5" /><path d="M10 5 L15 10 L10 15 L5 10Z" fill="#BB0A1E" /></svg>
}
// feather-leaf swoosh beside the title (red / black / green)
function Swoosh({ w = 140, h = 50, flip }) {
  if (w < 40) return null
  return (
    <svg width={w} height={h} viewBox="0 0 150 50" aria-hidden="true" style={{ display: 'block', transform: flip ? 'scaleX(-1)' : undefined }}>
      <path d="M2 40 C40 44 90 36 148 8 C110 22 70 24 2 40Z" fill="#BB0A1E" />
      <path d="M10 44 C50 46 100 40 140 16 C108 30 66 32 10 44Z" fill="#111" />
      <path d="M20 47 C60 49 104 44 134 24 C106 36 66 38 20 47Z" fill="#007A3D" />
      <path d="M28 36 C52 22 90 14 148 8" fill="none" stroke="#E3B23C" strokeWidth="1.2" opacity=".8" />
    </svg>
  )
}

function GoldStar({ size = 36 }) {
  const id = 'gs' + size
  const tri = (s) => [0, 1, 2].map(i => { const a = -Math.PI / 2 * s + i * 2 * Math.PI / 3; return `${(50 + Math.cos(a) * 42).toFixed(1)},${(50 + Math.sin(a) * 42).toFixed(1)}` }).join(' ')
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ display: 'block', overflow: 'visible', filter: 'drop-shadow(0 1px 2px rgba(120,90,10,.45))' }}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8A6A12" /><stop offset=".3" stopColor="#F6DB7A" /><stop offset=".6" stopColor="#C9A227" /><stop offset="1" stopColor="#FFF0B0" /></linearGradient></defs>
      <polygon points={tri(1)} fill="none" stroke={`url(#${id})`} strokeWidth="9" strokeLinejoin="round" />
      <polygon points={tri(-1)} fill="none" stroke={`url(#${id})`} strokeWidth="9" strokeLinejoin="round" />
    </svg>
  )
}

// kente-pattern band + frame around the work area (Kwanzaa)
function KenteFrame() {
  const bar = useRect('.topbar'), work = useRect('.workbar'), main = useRect('.main')
  if (!bar || !main) return null
  const top = (work ? work.top + work.height : bar.top + bar.height) + 10
  const left = main.left + 14, right = main.right - 14
  if (right - left < 300) return null
  return (
    <div aria-hidden="true" style={{ position: 'fixed', top, left, width: right - left, height: Math.max(0, window.innerHeight - top), zIndex: 29, pointerEvents: 'none', border: '2px solid #8A5A2B', borderBottom: 0, borderRadius: '10px 10px 0 0', boxSizing: 'border-box' }}>
      <div style={{ height: 7, background: KENTE, borderRadius: '8px 8px 0 0' }} />
    </div>
  )
}

// gold glittery frame around the work area (Hanukkah)
function GoldFrame() {
  const bar = useRect('.topbar'), work = useRect('.workbar'), main = useRect('.main')
  if (!bar || !main) return null
  const top = (work ? work.top + work.height : bar.top + bar.height) + 10
  const left = main.left + 14, right = main.right - 14
  if (right - left < 300) return null
  return (
    <div className="hol-gold-frame" aria-hidden="true" style={{ position: 'fixed', top, left, width: right - left, height: Math.max(0, window.innerHeight - top), zIndex: 29, pointerEvents: 'none',
      border: '3px solid transparent', borderBottom: 0, borderRadius: '10px 10px 0 0', boxSizing: 'border-box',
      background: 'linear-gradient(115deg, #8A6A12, #F6DB7A 18%, #C9A227 34%, #FFF3BE 50%, #C9A227 66%, #F6DB7A 82%, #8A6A12) border-box',
      WebkitMask: 'linear-gradient(#000 0 0) padding-box exclude, linear-gradient(#000 0 0)', mask: 'linear-gradient(#000 0 0) padding-box exclude, linear-gradient(#000 0 0)',
      WebkitMaskComposite: 'xor', maskComposite: 'exclude', boxShadow: '0 0 10px rgba(246,219,122,.55)' }} />
  )
}

// ---------- falling stars / sparks ----------
function HolidaySparkle({ kind }) {
  const ref = useRef(null)
  useEffect(() => {
    if (reduceMotion()) return
    const cv = ref.current; if (!cv) return
    const ctx = cv.getContext('2d')
    const cols = THEMES[kind].sparkle
    let W = 0, H = 0, raf = 0, last = 0, alive = true
    const resize = () => { const dpr = Math.min(2, window.devicePixelRatio || 1); W = window.innerWidth; H = window.innerHeight; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; ctx.setTransform(dpr, 0, 0, dpr, 0, 0) }
    resize()
    let f_i = 0
    const shape = (g, r, color) => {
      g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 1.6; g.lineJoin = 'round'
      if (kind === 'hanukkah') {   // star of David: two triangles
        for (const s of [1, -1]) { g.beginPath(); for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 * s + i * 2 * Math.PI / 3; const px = Math.cos(a) * r, py = Math.sin(a) * r; if (i) g.lineTo(px, py); else g.moveTo(px, py) } g.closePath(); g.stroke() }
      } else if (kind === 'newyear') {   // confetti: strips, dots and stars
        if (f_i % 3 === 0) { g.beginPath(); g.arc(0, 0, r * .55, 0, 6.3); g.fill() } else if (r > 6) { g.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 - Math.PI / 2, rr = i % 2 ? r * .32 : r; const px = Math.cos(a) * rr, py = Math.sin(a) * rr; if (i) g.lineTo(px, py); else g.moveTo(px, py) } g.closePath(); g.fill() }
        else g.fillRect(-r * .35, -r, r * .7, r * 2)
      } else {                      // little diamond sparks
        g.beginPath(); g.moveTo(0, -r); g.lineTo(r * .6, 0); g.lineTo(0, r); g.lineTo(-r * .6, 0); g.closePath(); g.fill()
      }
    }
    const count = () => Math.round(Math.min(kind === 'newyear' ? 80 : 55, Math.max(22, W * H / (kind === 'newyear' ? 26000 : 36000))))
    const mk = (y) => ({ x: Math.random() * W, y: y ?? Math.random() * H, r: 3.5 + Math.random() * 5.5, vy: .3 + Math.random() * .6, sway: Math.random() * 6.28, sw: .4 + Math.random() * .7,
      rot: Math.random() * 6.28, vr: (Math.random() - .5) * .03, a: .55 + Math.random() * .4, c: cols[Math.floor(Math.random() * cols.length)], tw: Math.random() * 6.28 })
    let items = Array.from({ length: count() }, () => mk())
    const bursts = []; let nextBurst = 0
    const tick = (t) => {
      if (!alive) return
      raf = requestAnimationFrame(tick)
      if (t - last < 33) return
      const dt = Math.min(3, (t - last) / 16.7); last = t
      ctx.clearRect(0, 0, W, H)
      if (kind === 'newyear') {   // fireworks: a burst every few seconds in the upper part of the screen
        if (t > nextBurst) {
          nextBurst = t + 1200 + Math.random() * 1800
          const bx = W * (.12 + Math.random() * .76), by = H * (.12 + Math.random() * .38), c = cols[Math.floor(Math.random() * cols.length)], n = 44
          bursts.push({ life: 0, parts: Array.from({ length: n }, (_, i) => { const a = i / n * 6.283, v = 1.2 + Math.random() * 2.6; return { x: bx, y: by, vx: Math.cos(a) * v, vy: Math.sin(a) * v, c } }) })
        }
        for (let b = bursts.length - 1; b >= 0; b--) {
          const B = bursts[b]; B.life += dt
          if (B.life > 85) { bursts.splice(b, 1); continue }
          ctx.save(); ctx.globalAlpha = Math.max(0, 1 - B.life / 85)
          for (const p of B.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += .035 * dt; p.vx *= .985; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, 6.3); ctx.fill() }
          ctx.restore()
        }
      }
      for (const f of items) {
        f.y += f.vy * dt; f.sway += .012 * dt; f.x += Math.sin(f.sway) * f.sw * .35 * dt; f.rot += f.vr * dt; f.tw += .05 * dt
        if (f.y > H + 14) Object.assign(f, mk(-14))
        ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.rot); ctx.globalAlpha = f.a * (.75 + .25 * Math.sin(f.tw))
        ctx.shadowColor = kind === 'newyear' ? 'rgba(0,0,0,.12)' : 'rgba(40,62,82,.35)'; ctx.shadowBlur = 3
        f_i = (f.k = f.k ?? Math.floor(Math.random() * 9)); shape(ctx, f.r, f.c); ctx.restore()
      }
    }
    raf = requestAnimationFrame(tick)
    const onVis = () => { if (document.visibilityState === 'hidden') cancelAnimationFrame(raf); else { last = 0; raf = requestAnimationFrame(tick) } }
    const onResize = () => { resize(); const n = count(); if (items.length < n) items = items.concat(Array.from({ length: n - items.length }, () => mk())); else items.length = n }
    document.addEventListener('visibilitychange', onVis); window.addEventListener('resize', onResize)
    return () => { alive = false; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('resize', onResize) }
  }, [kind])
  return <canvas ref={ref} aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 28, pointerEvents: 'none' }} />
}

// The whole Hanukkah / Kwanzaa look. (The picker is docked separately so it also shows when nothing is picked.)
export function HolidayLayer({ kind }) {
  useEffect(() => {
    document.documentElement.classList.add('cc-hol', 'cc-hol-' + kind)
    let link = document.getElementById('cc-hol-font')
    if (!link) { link = document.createElement('link'); link.id = 'cc-hol-font'; link.rel = 'stylesheet'; link.href = 'https://fonts.googleapis.com/css2?family=Kaushan+Script&family=Great+Vibes&display=swap'; document.head.appendChild(link) }
    return () => { document.documentElement.classList.remove('cc-hol', 'cc-hol-' + kind); document.getElementById('cc-hol-font')?.remove() }
  }, [kind])
  return (
    <>
      <style>{THEME_CSS(kind)}</style>
      <HolidaySparkle kind={kind} />
      <HolidayBanner kind={kind} />
      {kind === 'newyear' ? null : kind === 'hanukkah' ? <GoldFrame /> : <KenteFrame />}
    </>
  )
}
