// ============================================================
// EXECUTIVE DESK · v2 views (Becky + Chelsea 12/10)
//   TodayV2     → three ways to see the day: Home (Basecamp-style, Chelsea's pick) · Agenda (hour by hour) · Dashboard (the original tiles)
//   InboxV2     → read, reply, reply all, archive, delete, mark read/unread, move to a Gmail label — all of it happens in Gmail too.
//                 Archived / answered / read in Gmail clears here on the next sync (every 15 min, or ↻ Refresh).
//   CalendarV2  → Day / Week / Month / Agenda, all-day items on top, "Join Zoom" buttons, calendar layers
//                 (each Google calendar + desk calendars like Preaching and Vacation) you can turn on and off.
//   EventsV2    → church events in buckets: his events · Sunday services · church-wide · room bookings · group requests · registrations
//   TravelV2    → simple trip cards (dates, place, what's still pending); details open on click
//   ThemeSwitch / PRESETS → light or dark, and the color sets from Chelsea's design (Legacy, Navy and blue, Navy and soft gold)
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { setTheme, getTheme } from '../lib/theme'
import { useIsDark } from '../lib/branding'
import {
  DAY, ago, fmt, dkey, TRIAGE, TRIP_ICON, Info, Awaiting, H, Tile, Empty, Tag, Row, fn, shortDate, tripRange, inTripOn, dayNameOf,
  addDays, mondayOf, minsOf, timeOf, inboxRole, isLive, needsAttention, isUrgentForHim,
} from './execDeskKit'

// ---------------- palette + theme ----------------
export const PRESETS = {
  legacy: { name: 'Legacy (logo colors)', primary: '#252D3B', secondary: '#A6A291', onDark: '#D9D5C9' },
  navy_blue: { name: 'Navy and blue', primary: '#1F2A44', secondary: '#2F5DA8', onDark: '#9CC0F5' },
  navy_gold: { name: 'Navy and soft gold', primary: '#14213D', secondary: '#8A6D2B', onDark: '#D9BE7A' },
}
const hexLum = h => { const n = parseInt((h || '#000').slice(1), 16); const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4) }); return .2126 * r + .7152 * g + .0722 * b }
// Colors for a desk: dark = bands and headings, accent = buttons and links (readable on white), soft = light tint.
export function applyDeskPalette(desk, dark) {
  const primary = desk.brand_primary || '#1F2A44'
  const second = desk.brand_secondary || primary
  // a pale secondary (like Legacy's stone) can't carry white text: use the dark color for buttons then
  const accent = hexLum(second) > 0.35 ? primary : second
  const onDark = desk.theme?.on_dark || (hexLum(second) > 0.35 ? second : '#cfd8ea')
  const accentDark = dark ? (hexLum(accent) < 0.08 ? onDark : accent) : accent
  return {
    '--accent': accentDark, '--accent-bg': accentDark + (dark ? '33' : '1a'), '--accent-ink': '#ffffff',
    '--grad-accent': `linear-gradient(135deg, ${primary}, ${second})`,
    '--desk-dark': primary, '--desk-second': second, '--desk-ondark': onDark,
  }
}
export function ThemeSwitch() {
  const dark = useIsDark()
  const [, force] = useState(0)
  return <button type="button" className="btn btn-ghost" title={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => { setTheme(dark ? 'light' : 'dark'); force(x => x + 1) }}>{dark ? '☀️ Light' : '🌙 Dark'}</button>
}
// first visit to a desk portal = light mode (Chelsea 12/10), unless they picked one
export function useDeskLightDefault(enabled) {
  useEffect(() => { if (enabled && getTheme() === 'system') setTheme('light') }, [enabled])
}
let fontsAdded = false
export function useDeskFonts() {
  useEffect(() => {
    if (fontsAdded) return; fontsAdded = true
    const l = document.createElement('link'); l.rel = 'stylesheet'
    l.href = 'https://fonts.googleapis.com/css2?family=Libre+Baskerville:wght@400;700&family=Inter:wght@400;500;600;700&display=swap'
    document.head.appendChild(l)
  }, [])
}
export const SERIF = "'Libre Baskerville', Georgia, serif"

const zoomBtn = (url, small) => url ? <a href={url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="btn btn-primary" style={{ padding: small ? '1px 7px' : '4px 10px', fontSize: small ? 11 : 12.5, lineHeight: 1.4, whiteSpace: 'nowrap' }}>{/zoom/i.test(url) ? 'Join Zoom' : /meet\.google/i.test(url) ? 'Join Meet' : 'Join call'}</a> : null
const firstName = desk => desk.exec_name.replace(/^(Pastor|Dr\.?|Rev\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/i, '').split(' ')[0]
const execShort = desk => (desk.is_church && /pastor/i.test(desk.exec_name + (desk.title || '')) ? 'Pastor ' + firstName(desk) : firstName(desk))

// ============================================================
// CALENDAR ITEMS (shared by Today and Calendar)
// ============================================================
function layerKeyFor(e, layers) {
  if (e.layer_id) return e.layer_id
  if (e.connection_id) {
    const exact = layers.find(l => l.kind === 'google' && l.ref === `${e.connection_id}|${e.calendar_id || ''}`)
    if (exact) return exact.id
    const byName = layers.find(l => l.kind === 'google' && l.ref?.startsWith(e.connection_id + '|') && l.name === e.calendar_name)
    if (byName) return byName.id
  }
  return 'cal:' + (e.calendar_name || 'Calendar')
}
// every dated thing on the desk as one list: {id, title, start, end, allDay, layer, color, zoom, loc, src, raw}
export function useCalItems(d, extraLayers = true) {
  return useMemo(() => {
    // the same shared calendar seen through two connected accounts ("EP - Personal" on his and the assistant's) is one layer
    const byName = new Map(); const alias = new Map()
    for (const l of d.layers || []) { const k = l.kind + ':' + l.name.trim().toLowerCase(); if (byName.has(k)) alias.set(l.id, byName.get(k).id); else byName.set(k, l) }
    const layers = [...byName.values()]
    const pseudo = new Map()
    const items = d.cal.map(e => {
      const k0 = layerKeyFor(e, d.layers || []); const k = alias.get(k0) || k0
      if (!layers.some(l => l.id === k) && !pseudo.has(k)) pseudo.set(k, { id: k, name: e.calendar_name || 'Calendar', color: '#64748b', kind: 'google' })
      const L = layers.find(l => l.id === k) || pseudo.get(k)
      return { id: e.id, title: e.title, start: e.start_at, end: e.end_at || e.start_at, allDay: e.all_day, layer: k, color: L?.color || '#64748b', zoom: e.zoom_url, loc: e.location, src: e.source === 'desk' ? 'desk' : 'google', raw: e, calName: L?.name || e.calendar_name }
    })
    if (extraLayers) {
      for (const ev of d.events.filter(x => x.source === 'planning_center')) items.push({ id: 'pco:' + ev.id, title: ev.title, start: ev.starts_at, end: ev.ends_at || ev.starts_at, allDay: false, layer: 'pco', color: '#2563eb', loc: [ev.location, ev.rooms?.length ? ev.rooms.join(', ') : null].filter(Boolean).join(' · '), src: 'pco', raw: ev, calName: 'Church (Planning Center)' })
      for (const ev of d.events.filter(x => x.source !== 'planning_center')) items.push({ id: 'ev:' + ev.id, title: ev.title, start: ev.starts_at, end: ev.ends_at || ev.starts_at, allDay: false, layer: 'events', color: '#10b981', loc: ev.location, src: 'event', raw: ev, calName: 'Ticketed & other events' })
      for (const t of d.trips.filter(x => x.start_date)) items.push({ id: 'trip:' + t.id, title: '✈️ ' + (t.destination || t.title), start: t.start_date + 'T12:00:00Z', end: addDays(t.end_date || t.start_date, 1) + 'T12:00:00Z', allDay: true, layer: 'trips', color: t.kind === 'international' ? '#8b5cf6' : '#0ea5e9', src: 'trip', raw: t, calName: 'Trips' })
    }
    const allLayers = [
      ...layers.filter(l => l.kind === 'google'), ...pseudo.values(), ...layers.filter(l => l.kind !== 'google'),
      ...(extraLayers ? [
        ...(d.desk.is_church ? [{ id: 'pco', name: 'Church calendar (Planning Center)', color: '#2563eb', kind: 'builtin' }] : []),
        { id: 'events', name: 'Ticketed & other events', color: '#10b981', kind: 'builtin' },
        { id: 'trips', name: 'Trips', color: '#0ea5e9', kind: 'builtin' },
      ] : []),
    ]
    return { items, layers: allLayers }
  }, [d, extraLayers])
}
// all-day items cover [start day, end day) like Google; timed items sit on their start day
function daysOfItem(it, tz) {
  if (!it.allDay) return [dkey(it.start, tz)]
  const s = it.start.slice(0, 10), e = (it.end || it.start).slice(0, 10)
  const out = []; let k = s
  for (let i = 0; i < 60 && (k < e || i === 0); i++) { out.push(k); k = addDays(k, 1) }
  return out
}
function useLayerVisibility(deskId) {
  const key = 'exec-cal-hidden:' + deskId
  const [hidden, setHidden] = useState(() => { try { return JSON.parse(localStorage.getItem(key) || '[]') } catch { return [] } })
  const toggle = id => setHidden(h => { const n = h.includes(id) ? h.filter(x => x !== id) : [...h, id]; try { localStorage.setItem(key, JSON.stringify(n)) } catch { /* private mode */ } return n })
  return [hidden, toggle]
}

// ============================================================
// TODAY
// ============================================================
export function TodayV2(props) {
  const { d } = props
  const key = 'exec-today-view:' + d.desk.id
  const [view, setView] = useState(() => { try { return localStorage.getItem(key) || 'home' } catch { return 'home' } })
  const pick = v => { setView(v); try { localStorage.setItem(key, v) } catch { /* ignore */ } }
  const VIEWS = [['home', 'Home', 'Basecamp-style: what needs him, his projects, what’s coming up, and what the team finished.'], ['agenda', 'Agenda', 'Today hour by hour, with what needs him beside it.'], ['dashboard', 'Dashboard', 'The original view: counts, this week, and every card.']]
  return (
    <div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginRight: 4 }}>View:</span>
        {VIEWS.map(([k, l, i]) => <button key={k} type="button" title={i} className={'btn ' + (view === k ? 'btn-primary' : 'btn-ghost')} onClick={() => pick(k)}>{l}</button>)}
        <Info text="Pick how Today is laid out. Each person's choice is remembered on their own device." />
      </div>
      {view === 'home' && <TodayHome {...props} />}
      {view === 'agenda' && <TodayAgenda {...props} />}
      {view === 'dashboard' && props.classic}
    </div>
  )
}

function useProjects(deskId, execView) {
  const [list, setList] = useState([])
  useEffect(() => { supabase.rpc('exec_projects', { p_desk: deskId }).then(({ data }) => setList(data || [])) }, [deskId])
  return list.filter(p => p.status !== 'done' && p.visible_to_exec && (execView || true))
}

function Greeting({ d, tz, line }) {
  const desk = d.desk
  const hour = Number(fmt(new Date(), tz, { hour: 'numeric', hour12: false }))
  const greet = (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening') + ', ' + execShort(desk)
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 18, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}>
      <div>
        <div style={{ fontSize: 12, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--ink-soft)', fontWeight: 600 }}>{fmt(new Date(), tz, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <div style={{ fontFamily: SERIF, fontSize: 30, fontWeight: 700, marginTop: 4, color: 'var(--ink)' }}>{greet}</div>
        {line && <div style={{ fontSize: 14, color: 'var(--ink-soft)', marginTop: 6 }}>{line}</div>}
      </div>
      {d.verse && <div style={{ maxWidth: 420, borderLeft: '3px solid var(--desk-second)', paddingLeft: 12 }}>
        <div style={{ fontFamily: SERIF, fontSize: 14.5, fontStyle: 'italic', lineHeight: 1.5 }}>“{d.verse.text}”</div>
        {d.verse.author && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 3 }}>— {d.verse.author}</div>}
      </div>}
    </div>
  )
}

// Dark "Needs you" band: decisions waiting (Yes / No / Reply) + the few emails only he can answer
function NeedsYou({ d, reload, setTab, canManage, compact }) {
  const waiting = d.decisions.filter(x => x.status === 'waiting').sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'))
  const mail = d.emails.filter(e => isUrgentForHim(d, e)).slice(0, 3)
  const [other, setOther] = useState(null)
  const [answer, setAnswer] = useState('')
  async function decide(x, ans, text) {
    await supabase.from('exec_decisions').update({ status: 'decided', answer: ans, decision: text || (ans === 'yes' ? 'Yes' : ans === 'no' ? 'No' : 'Answered'), decided_at: new Date().toISOString() }).eq('id', x.id)
    setOther(null); setAnswer(''); reload()
  }
  const n = waiting.length + mail.length
  return (
    <div style={{ background: 'var(--desk-dark)', color: '#fff', borderRadius: 16, padding: compact ? '14px 16px' : '18px 22px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ fontFamily: SERIF, fontSize: 18, fontWeight: 700 }}>Needs you{n ? <span style={{ color: 'var(--desk-ondark)' }}> · {n}</span> : ''}</div>
        {canManage && <button className="btn btn-ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.3)' }} onClick={() => setTab('inbox')}>Inbox →</button>}
      </div>
      {!n && <div style={{ fontSize: 14, opacity: .85, marginTop: 8 }}>Nothing needs you right now. The team has it. 🙌</div>}
      {waiting.map(x => {
        const late = x.due_date && x.due_date < new Date().toISOString().slice(0, 10)
        return <div key={x.id} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', padding: '12px 0', borderTop: '1px solid rgba(255,255,255,.14)', marginTop: 10 }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{x.title}</div>
            {x.detail && <div style={{ fontSize: 13, opacity: .85, marginTop: 2 }}>{x.detail}</div>}
            {x.suggestion && <div style={{ fontSize: 13, marginTop: 2, color: 'var(--desk-ondark)' }}>We suggest: {x.suggestion}</div>}
            {x.due_date && <div style={{ fontSize: 12, marginTop: 2, color: late ? '#fca5a5' : 'rgba(255,255,255,.7)' }}>Needed by {shortDate(x.due_date)}{late ? ' — past due' : ''}</div>}
          </div>
          {other === x.id ? <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 220 }}><input className="field" style={{ flex: 1 }} autoFocus placeholder="Your answer" value={answer} onChange={e => setAnswer(e.target.value)} onKeyDown={e => e.key === 'Enter' && decide(x, 'other', answer)} /><button className="btn btn-primary" onClick={() => decide(x, 'other', answer)}>Send</button></div> :
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn" style={{ background: '#059669', color: '#fff', border: 0 }} onClick={() => decide(x, 'yes')}>Yes</button>
              <button className="btn" style={{ background: '#dc2626', color: '#fff', border: 0 }} onClick={() => decide(x, 'no')}>No</button>
              <button className="btn" style={{ background: 'transparent', color: '#fff', border: '1px solid rgba(255,255,255,.4)' }} onClick={() => { setOther(x.id); setAnswer('') }}>Reply…</button>
            </div>}
        </div>
      })}
      {mail.map(e => <div key={e.id} onClick={() => setTab('inbox', { mail: e.id })} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', borderTop: '1px solid rgba(255,255,255,.14)', marginTop: 6, cursor: 'pointer' }}>
        <span style={{ fontSize: 16 }}>✉️</span>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.subject}</div><div style={{ fontSize: 12.5, opacity: .75 }}>{e.from_name} · {e.reason || ago(e.received_at)}</div></div>
        <span style={{ fontSize: 12, color: 'var(--desk-ondark)' }}>Open →</span>
      </div>)}
    </div>
  )
}

function ProjectTiles({ d, setTab, projects }) {
  const all = [...d.tasks, ...d.doneTasks]
  if (!projects.length) return <Empty>No shared projects yet. In Projects, share a project with {d.desk.exec_name.split(' ').slice(0, 2).join(' ')} (Brazil trip, CEO dinners…) and it shows here.</Empty>
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 }}>
      {projects.map(p => {
        const ts = all.filter(t => t.project_id === p.id)
        const done = ts.filter(t => t.status === 'done').length
        const next = d.tasks.filter(t => t.project_id === p.id).sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'))[0]
        const waiting = d.tasks.filter(t => t.project_id === p.id && t.simple_status === 'Waiting on others').length
        const pct = ts.length ? Math.round(done / ts.length * 100) : 0
        return (
          <button key={p.id} type="button" className="card" onClick={() => setTab('tasks', { proj: p.id })} style={{ textAlign: 'left', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 8, borderTop: `4px solid ${p.color || 'var(--accent)'}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
              <div style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 15.5, color: 'var(--ink)' }}>{p.icon ? p.icon + ' ' : ''}{p.name}</div>
              <Tag color={waiting ? '#d97706' : p.status === 'on_hold' ? '#64748b' : '#059669'}>{waiting ? 'Waiting on others' : p.status === 'on_hold' ? 'On hold' : 'On track'}</Tag>
            </div>
            <div style={{ height: 6, borderRadius: 6, background: 'var(--line)' }}><div style={{ width: pct + '%', height: 6, borderRadius: 6, background: p.color || 'var(--accent)' }} /></div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{done} of {ts.length} to-dos done</div>
            {next && <div style={{ fontSize: 13, color: 'var(--ink)' }}><b>Next:</b> {next.name}{next.due_date ? <span style={{ color: 'var(--ink-soft)' }}> · {shortDate(next.due_date)}</span> : ''}</div>}
          </button>
        )
      })}
    </div>
  )
}

function ComingUp({ d, tz, days = 5, setTab }) {
  const { items } = useCalItems(d)
  const today = dkey(Date.now(), tz)
  const keys = Array.from({ length: days }, (_, i) => addDays(today, i))
  return (
    <div>
      {keys.map(k => {
        const its = items.filter(it => it.layer !== 'pco' && daysOfItem(it, tz).includes(k)).sort((a, b) => (b.allDay - a.allDay) || new Date(a.start) - new Date(b.start))
        const off = d.desk.day_off && dayNameOf(k) === d.desk.day_off
        return (
          <div key={k} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: k === today ? 'var(--accent)' : 'var(--ink-soft)' }}>{k === today ? 'Today' : k === addDays(today, 1) ? 'Tomorrow' : new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}{off ? ' · day off' : ''}</div>
            {its.map(it => <div key={it.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 13.5 }}>
              <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 4, background: it.color, flex: '0 0 4px' }} />
              <span style={{ width: 62, flex: '0 0 62px', color: 'var(--ink-soft)', fontSize: 12.5 }}>{it.allDay ? 'All day' : timeOf(it.start, tz)}</span>
              <span style={{ flex: 1, minWidth: 0 }}>{it.title}{it.loc && !it.zoom ? <span style={{ color: 'var(--ink-soft)', fontSize: 12 }}> · {it.loc}</span> : ''}</span>
              {zoomBtn(it.zoom, true)}
            </div>)}
            {!its.length && <div style={{ fontSize: 12.5, color: 'var(--ink-faint)', marginTop: 4 }}>Nothing scheduled</div>}
          </div>
        )
      })}
      {setTab && <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => setTab('calendar')}>Full calendar →</button>}
    </div>
  )
}

function DoneThisWeek({ d }) {
  const tasks = d.doneTasks.filter(t => t.shared && t.done_at && Date.now() - new Date(t.done_at) < 7 * DAY)
  const decided = d.decisions.filter(x => x.status === 'decided' && x.decided_at && Date.now() - new Date(x.decided_at) < 7 * DAY)
  const answered = d.emails.filter(e => e.answered && Date.now() - new Date(e.updated_at || e.received_at) < 7 * DAY).length
  return (
    <div>
      {tasks.slice(0, 8).map(t => <Row key={t.id}><span style={{ color: '#059669' }}>✓</span><span style={{ flex: 1, fontSize: 13.5 }}>{t.name}</span><span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{t.project_name}</span></Row>)}
      {decided.slice(0, 4).map(x => <Row key={x.id}><span style={{ color: '#7c3aed' }}>✓</span><span style={{ flex: 1, fontSize: 13.5 }}>{x.title}</span><b style={{ fontSize: 12.5, color: x.answer === 'yes' ? '#059669' : x.answer === 'no' ? '#dc2626' : 'var(--ink)' }}>{x.decision}</b></Row>)}
      {answered > 0 && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 6 }}>{answered} email{answered === 1 ? '' : 's'} answered this week.</div>}
      {!tasks.length && !decided.length && !answered && <Empty>Nothing finished yet this week.</Empty>}
    </div>
  )
}

function TodayHome({ d, tz, setTab, canManage, reload, execView }) {
  const projects = useProjects(d.desk.id, execView)
  const today = dkey(Date.now(), tz)
  const todays = d.cal.filter(e => dkey(e.start_at, tz) === today).length
  const nextTrip = d.trips.filter(t => t.end_date && t.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))[0]
  const team = d.emails.filter(e => needsAttention(d, e)).length
  const line = [`${todays} on the calendar today`, nextTrip ? `next trip: ${nextTrip.destination || nextTrip.title}, ${shortDate(nextTrip.start_date)}` : null].filter(Boolean).join(' · ')
  return (
    <div>
      <Greeting d={d} tz={tz} line={line} />
      <NeedsYou d={d} reload={reload} setTab={setTab} canManage={canManage} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(280px, 1fr)', gap: 16, marginTop: 16 }} className="exec-2col">
        <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}><div style={{ fontFamily: SERIF, fontSize: 18, fontWeight: 700 }}>Your projects<Info text="Projects shared with him. The bar is to-dos done out of all to-dos; Next is the next open to-do." /></div><button className="btn btn-ghost" onClick={() => setTab('tasks')}>All projects →</button></div>
            <ProjectTiles d={d} setTab={setTab} projects={projects} />
          </div>
          <div className="card">
            <div style={{ fontFamily: SERIF, fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Done for you this week<Info text="Shared to-dos the team finished, decisions answered, and emails answered in the last 7 days." /></div>
            <DoneThisWeek d={d} />
          </div>
          {canManage && <div className="card">
            <H info="Open emails in every connected inbox that someone needs to act on — already answered, read-and-handled and past items are left out." right={<button className="btn btn-ghost" onClick={() => setTab('inbox')}>Inbox →</button>}>For the team · {team} email{team === 1 ? '' : 's'} to handle</H>
            {d.emails.filter(e => needsAttention(d, e)).slice(0, 5).map(e => <Row key={e.id} onClick={() => setTab('inbox', { mail: e.id })}>
              <Tag color={TRIAGE[e.triage]?.color || '#94a3b8'}>{TRIAGE[e.triage]?.label}</Tag>
              <div style={{ minWidth: 0, flex: 1 }}><div style={{ fontWeight: e.is_read ? 500 : 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.subject}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{e.from_name} · {e.inbox} · {ago(e.received_at)}</div></div>
            </Row>)}
            {!team && <Empty>Inbox is clear. 🎉</Empty>}
          </div>}
        </div>
        <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          <div className="card"><div style={{ fontFamily: SERIF, fontSize: 17, fontWeight: 700 }}>Coming up</div><ComingUp d={d} tz={tz} setTab={setTab} /></div>
          <TripsMini d={d} tz={tz} setTab={setTab} />
        </div>
      </div>
      <style>{'@media (max-width: 900px){ .exec-2col{ grid-template-columns: 1fr !important } }'}</style>
    </div>
  )
}

function TripsMini({ d, tz, setTab }) {
  const today = dkey(Date.now(), tz)
  const trips = d.trips.filter(t => t.end_date && t.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date)).slice(0, 3)
  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><div style={{ fontFamily: SERIF, fontSize: 17, fontWeight: 700 }}>Trips</div><button className="btn btn-ghost" onClick={() => setTab('travel')}>Travel →</button></div>
      {trips.map(t => { const p = pendingOf(t, d.items); return <Row key={t.id} onClick={() => setTab('travel', { trip: t.id })}><span style={{ fontSize: 18 }}>✈️</span><div style={{ flex: 1 }}><div style={{ fontWeight: 600, fontSize: 13.5 }}>{t.destination || t.title}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{tripRange(t)}</div></div><Tag color={p.length ? '#d97706' : '#059669'}>{p.length ? `${p.length} pending` : 'All set'}</Tag></Row> })}
      {!trips.length && <Empty>No trips coming up.</Empty>}
    </div>
  )
}

function TodayAgenda({ d, tz, setTab, canManage, reload }) {
  const { items } = useCalItems(d)
  const today = dkey(Date.now(), tz)
  const its = items.filter(it => daysOfItem(it, tz).includes(today))
  return (
    <div>
      <Greeting d={d} tz={tz} line={`${its.filter(i => !i.allDay).length} things on the calendar today`} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.3fr) minmax(300px, 1fr)', gap: 16 }} className="exec-2col">
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <DayColumns d={d} tz={tz} days={[today]} items={items} hidden={[]} onPick={() => {}} tall />
        </div>
        <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          <NeedsYou d={d} reload={reload} setTab={setTab} canManage={canManage} compact />
          <div className="card"><div style={{ fontFamily: SERIF, fontSize: 17, fontWeight: 700 }}>Next few days</div><ComingUp d={d} tz={tz} days={4} setTab={setTab} /></div>
        </div>
      </div>
      <style>{'@media (max-width: 900px){ .exec-2col{ grid-template-columns: 1fr !important } }'}</style>
    </div>
  )
}

// ============================================================
// CALENDAR
// ============================================================
const HOUR_PX = 46
function DayColumns({ d, tz, days, items, hidden, onPick, tall }) {
  const today = dkey(Date.now(), tz)
  const visible = items.filter(it => !hidden.includes(it.layer))
  const timed = visible.filter(it => !it.allDay)
  const mins = timed.filter(it => days.includes(dkey(it.start, tz))).map(it => minsOf(it.start, tz))
  const startH = Math.min(7, ...mins.map(m => Math.floor(m / 60)))
  const endH = Math.max(21, ...timed.filter(it => days.includes(dkey(it.start, tz))).map(it => Math.ceil((minsOf(it.end, tz) || 1440) / 60)))
  const hours = Array.from({ length: Math.max(1, Math.min(24, endH) - startH) }, (_, i) => startH + i)
  const nowMin = minsOf(new Date().toISOString(), tz)
  return (
    <div>
      {/* all-day row */}
      <div style={{ display: 'grid', gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))`, borderBottom: '1px solid var(--line)', background: 'var(--bg-soft)' }}>
        <div style={{ fontSize: 10.5, color: 'var(--ink-soft)', padding: '6px 4px', textAlign: 'right' }}>all day</div>
        {days.map(k => {
          const its = visible.filter(it => it.allDay && daysOfItem(it, tz).includes(k))
          const off = d.desk.day_off && dayNameOf(k) === d.desk.day_off
          return <div key={k} style={{ borderLeft: '1px solid var(--line)', padding: 4, minHeight: 30, display: 'grid', gap: 3, alignContent: 'start', background: off ? 'rgba(100,116,139,.08)' : undefined }}>
            {days.length > 1 && <div style={{ fontSize: 12, fontWeight: 700, color: k === today ? 'var(--accent)' : 'var(--ink)', textAlign: 'center' }}>{new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}{off ? <span style={{ fontWeight: 400, color: 'var(--ink-soft)' }}> · off</span> : ''}</div>}
            {its.map(it => <div key={it.id} onClick={() => onPick(it)} title={it.title} style={{ fontSize: 11.5, padding: '2px 6px', borderRadius: 5, background: it.color, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' }}>{it.title}</div>)}
          </div>
        })}
      </div>
      <div style={{ position: 'relative', maxHeight: tall ? 'none' : '68vh', overflowY: 'auto' }}>
        <div style={{ display: 'grid', gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}>
          <div>{hours.map(h => <div key={h} style={{ height: HOUR_PX, fontSize: 10.5, color: 'var(--ink-soft)', textAlign: 'right', paddingRight: 6, transform: 'translateY(-6px)' }}>{h === 0 ? '' : ((h % 12) || 12) + (h < 12 ? 'a' : 'p')}</div>)}</div>
          {days.map(k => {
            const its = timed.filter(it => dkey(it.start, tz) === k).sort((a, b) => new Date(a.start) - new Date(b.start))
            // side-by-side layout for overlaps
            const cols = []; const placed = its.map(it => {
              const s = minsOf(it.start, tz); let e = minsOf(it.end, tz); if (e <= s) e = Math.min(1440, s + 30)
              let c = cols.findIndex(end => end <= s); if (c < 0) { c = cols.length; cols.push(e) } else cols[c] = e
              return { it, s, e, c }
            })
            const width = cols.length || 1
            return <div key={k} style={{ position: 'relative', borderLeft: '1px solid var(--line)', height: hours.length * HOUR_PX, backgroundImage: `repeating-linear-gradient(to bottom, var(--line) 0, var(--line) 1px, transparent 1px, transparent ${HOUR_PX}px)` }}>
              {k === today && nowMin / 60 >= startH && <div style={{ position: 'absolute', left: 0, right: 0, top: (nowMin / 60 - startH) * HOUR_PX, borderTop: '2px solid #ef4444', zIndex: 3 }} />}
              {placed.map(({ it, s, e, c }) => {
                const top = (s / 60 - startH) * HOUR_PX, h = Math.max(22, (e - s) / 60 * HOUR_PX - 2)
                return <div key={it.id} onClick={() => onPick(it)} title={`${timeOf(it.start, tz)} ${it.title}`} style={{ position: 'absolute', top, height: h, left: `calc(${c / width * 100}% + 2px)`, width: `calc(${100 / width}% - 4px)`, background: it.color + '26', borderLeft: `3px solid ${it.color}`, borderRadius: 6, padding: '2px 6px', fontSize: 11.5, overflow: 'hidden', cursor: 'pointer', color: 'var(--ink)', zIndex: 2 }}>
                  <div style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title}</div>
                  {h > 34 && <div style={{ color: 'var(--ink-soft)' }}>{timeOf(it.start, tz)}–{timeOf(it.end, tz)}</div>}
                  {it.zoom && h > 50 && <div style={{ marginTop: 2 }}>{zoomBtn(it.zoom, true)}</div>}
                </div>
              })}
            </div>
          })}
        </div>
      </div>
    </div>
  )
}

function MonthGrid({ tz, anchor, items, hidden, onPick, onDay, d }) {
  const first = anchor.slice(0, 8) + '01'
  const start = mondayOf(first)
  const today = dkey(Date.now(), tz)
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const visible = items.filter(it => !hidden.includes(it.layer))
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', fontSize: 11.5, fontWeight: 700, color: 'var(--ink-soft)', textAlign: 'center', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => <div key={x}>{x}</div>)}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
        {cells.map(k => {
          const its = visible.filter(it => daysOfItem(it, tz).includes(k)).sort((a, b) => (b.allDay - a.allDay) || new Date(a.start) - new Date(b.start))
          const inMonth = k.slice(0, 7) === anchor.slice(0, 7)
          const off = d.desk.day_off && dayNameOf(k) === d.desk.day_off
          return <div key={k} style={{ minHeight: 104, borderRight: '1px solid var(--line)', borderBottom: '1px solid var(--line)', padding: 4, background: off ? 'rgba(100,116,139,.07)' : undefined, opacity: inMonth ? 1 : .45 }}>
            <button type="button" onClick={() => onDay(k)} style={{ background: k === today ? 'var(--accent)' : 'none', color: k === today ? '#fff' : 'var(--ink)', border: 0, borderRadius: 20, minWidth: 22, height: 22, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{Number(k.slice(8))}</button>
            {its.slice(0, 3).map(it => <div key={it.id} onClick={() => onPick(it)} title={it.title} style={{ fontSize: 11, marginTop: 2, padding: '1px 5px', borderRadius: 4, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...(it.allDay ? { background: it.color, color: '#fff' } : { borderLeft: `3px solid ${it.color}` }) }}>{!it.allDay && <b>{timeOf(it.start, tz)} </b>}{it.title}</div>)}
            {its.length > 3 && <button type="button" onClick={() => onDay(k)} style={{ background: 'none', border: 0, fontSize: 11, color: 'var(--accent)', cursor: 'pointer', padding: '2px 4px' }}>+{its.length - 3} more</button>}
          </div>
        })}
      </div>
    </div>
  )
}

function zoned(dateK, time, tz) {
  const [y, m, dd] = dateK.split('-').map(Number); const [hh, mm] = (time || '00:00').split(':').map(Number)
  let t = Date.UTC(y, m - 1, dd, hh, mm)
  for (let i = 0; i < 2; i++) {
    const loc = new Date(new Date(t).toLocaleString('en-US', { timeZone: tz })); const utc = new Date(new Date(t).toLocaleString('en-US', { timeZone: 'UTC' }))
    t = Date.UTC(y, m - 1, dd, hh, mm) - (loc - utc)
  }
  return new Date(t).toISOString()
}

export function CalendarV2({ d, tz, canManage, reload, setErr }) {
  const { items, layers } = useCalItems(d)
  const [hidden, toggle] = useLayerVisibility(d.desk.id)
  const today = dkey(Date.now(), tz)
  const [view, setView] = useState(() => { try { return localStorage.getItem('exec-cal-view') || 'week' } catch { return 'week' } })
  const [anchor, setAnchor] = useState(today)
  const [pick, setPick] = useState(null)
  const [adding, setAdding] = useState(null)
  const [newLayer, setNewLayer] = useState(null)
  const setV = v => { setView(v); try { localStorage.setItem('exec-cal-view', v) } catch { /* ignore */ } }
  const step = view === 'day' ? 1 : view === 'week' ? 7 : view === 'month' ? 30 : 14
  const move = dir => {
    if (view === 'month') { const [y, m] = anchor.split('-').map(Number); const nm = new Date(Date.UTC(y, m - 1 + dir, 1)); setAnchor(nm.toISOString().slice(0, 10)) }
    else setAnchor(addDays(anchor, dir * step))
  }
  const weekStart = mondayOf(anchor)
  const days = view === 'day' ? [anchor] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const title = view === 'month' ? new Date(anchor + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : view === 'day' ? new Date(anchor + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
      : view === 'week' ? `${shortDate(days[0])} – ${shortDate(days[6])}` : `From ${shortDate(anchor)}`
  const deskLayers = (d.layers || []).filter(l => l.kind === 'desk')
  const hasGoogle = d.conns.some(c => c.provider === 'google')
  async function delDeskEvent(it) {
    if (!window.confirm(`Delete “${it.title}” from ${it.calName}?`)) return
    const { error } = await supabase.from('exec_cal_events').delete().eq('id', it.raw.id)
    if (error) setErr(error.message); setPick(null); reload()
  }
  async function saveLayer() {
    if (!newLayer?.name?.trim()) return
    const { error } = await supabase.from('exec_cal_layers').insert({ desk_id: d.desk.id, kind: 'desk', name: newLayer.name.trim(), color: newLayer.color || '#2F5DA8', ref: newLayer.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36), sort: 5 })
    if (error) setErr(error.message); else { setNewLayer(null); reload() }
  }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(190px, 230px) minmax(0, 1fr)', gap: 14 }} className="exec-cal">
      <style>{'@media (max-width: 900px){ .exec-cal{ grid-template-columns: 1fr !important } }'}</style>
      <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
        {canManage && <button className="btn btn-primary" onClick={() => setAdding({ layer_id: deskLayers[0]?.id || '', title: '', date: anchor, end: anchor, allDay: true, start: '09:00', finish: '10:00', notes: '' })}>+ Add to a desk calendar</button>}
        <div className="card" style={{ padding: 12 }}>
          <div style={{ fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', color: 'var(--ink-soft)', marginBottom: 6 }}>Calendars<Info text="Tick to show, untick to hide — your choice is saved on this device. Google calendars come from every connected account; desk calendars (Preaching, Vacation…) live here and the team edits them." /></div>
          {layers.map(l => <label key={l.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, padding: '4px 0', cursor: 'pointer' }}>
            <input type="checkbox" checked={!hidden.includes(l.id)} onChange={() => toggle(l.id)} style={{ accentColor: l.color }} />
            <span style={{ width: 10, height: 10, borderRadius: 3, background: l.color, flex: '0 0 10px' }} />
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.name}>{l.name}</span>
            {l.kind === 'desk' && <span style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>desk</span>}
          </label>)}
          {canManage && (newLayer ? <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
            <input className="field" placeholder="e.g. Sermon series, Staff birthdays" value={newLayer.name} onChange={e => setNewLayer({ ...newLayer, name: e.target.value })} />
            <div style={{ display: 'flex', gap: 6 }}><input type="color" value={newLayer.color} onChange={e => setNewLayer({ ...newLayer, color: e.target.value })} /><button className="btn btn-primary" onClick={saveLayer}>Add</button><button className="btn btn-ghost" onClick={() => setNewLayer(null)}>✕</button></div>
          </div> : <button className="btn btn-ghost" style={{ marginTop: 6, width: '100%' }} onClick={() => setNewLayer({ name: '', color: '#8A6D2B' })}>+ New desk calendar</button>)}
        </div>
        {!hasGoogle && <div className="card" style={{ padding: 12, fontSize: 12.5 }}>Connect Google in Settings to pull his calendars.<Awaiting>the executive's Google Calendar sign-in</Awaiting></div>}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <button className="btn btn-ghost" onClick={() => setAnchor(today)}>Today</button>
          <button className="btn btn-ghost" onClick={() => move(-1)} aria-label="Previous">‹</button>
          <button className="btn btn-ghost" onClick={() => move(1)} aria-label="Next">›</button>
          <div style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 18, marginLeft: 6 }}>{title}</div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
            {[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['list', 'List']].map(([k, l]) => <button key={k} className={'btn ' + (view === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setV(k)}>{l}</button>)}
          </div>
        </div>
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {(view === 'day' || view === 'week') && <DayColumns d={d} tz={tz} days={days} items={items} hidden={hidden} onPick={setPick} />}
          {view === 'month' && <MonthGrid d={d} tz={tz} anchor={anchor} items={items} hidden={hidden} onPick={setPick} onDay={k => { setAnchor(k); setV('day') }} />}
          {view === 'list' && <div style={{ padding: '4px 14px' }}>
            {Array.from({ length: 21 }, (_, i) => addDays(anchor, i)).map(k => {
              const its = items.filter(it => !hidden.includes(it.layer) && daysOfItem(it, tz).includes(k)).sort((a, b) => (b.allDay - a.allDay) || new Date(a.start) - new Date(b.start))
              if (!its.length) return null
              return <div key={k} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: k === today ? 'var(--accent)' : 'var(--ink)' }}>{new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}</div>
                {its.map(it => <div key={it.id} onClick={() => setPick(it)} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 5, fontSize: 13.5, cursor: 'pointer' }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: it.color, flex: '0 0 10px' }} />
                  <span style={{ width: 110, flex: '0 0 110px', color: 'var(--ink-soft)', fontSize: 12.5 }}>{it.allDay ? 'All day' : `${timeOf(it.start, tz)}–${timeOf(it.end, tz)}`}</span>
                  <span style={{ flex: 1 }}>{it.title}{it.loc ? <span style={{ color: 'var(--ink-soft)', fontSize: 12 }}> · {it.loc}</span> : ''}</span>
                  {zoomBtn(it.zoom, true)}
                </div>)}
              </div>
            })}
          </div>}
        </div>
      </div>
      {pick && <Modal onClose={() => setPick(null)}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}><span style={{ width: 12, height: 12, borderRadius: 3, background: pick.color, marginTop: 6 }} /><div style={{ flex: 1 }}>
          <div style={{ fontFamily: SERIF, fontSize: 19, fontWeight: 700 }}>{pick.title}</div>
          <div style={{ fontSize: 13.5, color: 'var(--ink-soft)', marginTop: 4 }}>{pick.allDay ? `${shortDate(pick.start.slice(0, 10))}${daysOfItem(pick, tz).length > 1 ? ' – ' + shortDate(daysOfItem(pick, tz).slice(-1)[0]) : ''} · all day` : `${fmt(pick.start, tz, { weekday: 'long', month: 'short', day: 'numeric' })} · ${timeOf(pick.start, tz)}–${timeOf(pick.end, tz)}`}</div>
          <div style={{ fontSize: 13, marginTop: 4 }}>{pick.calName}</div>
          {pick.loc && <div style={{ fontSize: 13, marginTop: 6 }}>📍 {pick.loc}</div>}
          {(pick.raw?.notes) && <div style={{ fontSize: 13, marginTop: 8, whiteSpace: 'pre-wrap', maxHeight: 220, overflowY: 'auto', background: 'var(--bg-soft)', padding: 8, borderRadius: 8 }}>{pick.raw.notes}</div>}
          <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
            {zoomBtn(pick.zoom)}
            {pick.raw?.link && /^https:/.test(pick.raw.link) && <a className="btn btn-ghost" href={pick.raw.link} target="_blank" rel="noreferrer">Open in Google ↗</a>}
            {pick.raw?.url && <a className="btn btn-ghost" href={pick.raw.url} target="_blank" rel="noreferrer">Open ↗</a>}
            {canManage && pick.src === 'desk' && <button className="btn btn-ghost" onClick={() => delDeskEvent(pick)}>Delete</button>}
          </div>
        </div></div>
      </Modal>}
      {adding && <AddDeskEvent d={d} tz={tz} f={adding} setF={setAdding} layers={deskLayers} reload={reload} setErr={setErr} />}
    </div>
  )
}

function AddDeskEvent({ d, tz, f, setF, layers, reload, setErr }) {
  const L = layers.find(l => l.id === f.layer_id)
  async function save() {
    if (!f.title.trim() || !f.layer_id || !f.date) return
    const start = f.allDay ? f.date + 'T12:00:00Z' : zoned(f.date, f.start, tz)
    const end = f.allDay ? addDays(f.end && f.end >= f.date ? f.end : f.date, 1) + 'T12:00:00Z' : zoned(f.date, f.finish || f.start, tz)
    const { error } = await supabase.from('exec_cal_events').insert({ desk_id: d.desk.id, source: 'desk', layer_id: f.layer_id, google_id: 'desk:' + crypto.randomUUID(), calendar_name: L?.name,
      title: f.title.trim(), start_at: start, end_at: end, all_day: f.allDay, notes: f.notes || null, location: f.location || null })
    if (error) setErr(error.message); else { setF(null); reload() }
  }
  const preaching = /preach|sermon/i.test(L?.name || '')
  return (
    <Modal onClose={() => setF(null)}>
      <div style={{ fontFamily: SERIF, fontSize: 18, fontWeight: 700, marginBottom: 10 }}>Add to a desk calendar</div>
      <div style={{ display: 'grid', gap: 8 }}>
        <select className="field" value={f.layer_id} onChange={e => setF({ ...f, layer_id: e.target.value })}>{layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        <input className="field" autoFocus placeholder={preaching ? 'Sermon title or series (e.g. Easter Sunday — “He is Risen”)' : /vacation|off/i.test(L?.name || '') ? 'e.g. Family vacation, Out of office' : 'Title'} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
        {preaching && <input className="field" placeholder="Where (e.g. Legacy Church, guest at …)" value={f.location || ''} onChange={e => setF({ ...f, location: e.target.value })} />}
        <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={f.allDay} onChange={e => setF({ ...f, allDay: e.target.checked })} /> All day</label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="field" type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value, end: f.end < e.target.value ? e.target.value : f.end })} />
          {f.allDay ? <><span style={{ fontSize: 13 }}>to</span><input className="field" type="date" value={f.end} min={f.date} onChange={e => setF({ ...f, end: e.target.value })} /></>
            : <><input className="field" type="time" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} /><span style={{ fontSize: 13 }}>to</span><input className="field" type="time" value={f.finish} onChange={e => setF({ ...f, finish: e.target.value })} /></>}
        </div>
        <textarea className="field" rows={3} placeholder="Notes (scripture, who's covering, etc.)" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} />
        <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Desk calendars live here on the desk; they don't change his Google Calendar.</div>
        <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={save}>Save</button><button className="btn btn-ghost" onClick={() => setF(null)}>Cancel</button></div>
      </div>
    </Modal>
  )
}

function Modal({ children, onClose, wide }) {
  useEffect(() => { const k = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 200, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '8vh 16px', overflowY: 'auto' }}>
      <div className="card" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: wide ? 820 : 520, position: 'relative', boxShadow: '0 20px 60px rgba(0,0,0,.25)' }}>
        <button className="btn btn-ghost" onClick={onClose} style={{ position: 'absolute', top: 8, right: 8 }} aria-label="Close">✕</button>
        {children}
      </div>
    </div>
  )
}

// ============================================================
// INBOX
// ============================================================
const FILTERS = [
  ['attention', 'Needs attention', 'Open, not answered yet, and sorted as Urgent or Needs action.'],
  ['unread', 'Unread', 'Still unread in Gmail.'],
  ['inbox', 'Everything in the inbox', 'Everything still in the Gmail inbox.'],
  ['fyi', 'FYI', TRIAGE.fyi.info], ['low', 'Low', TRIAGE.low.info],
  ['answered', 'Answered', 'Still in the inbox, but someone already replied from that Gmail account.'],
  ['cleared', 'Cleared', 'Archived, filed, deleted or marked done — here or in Gmail — in the last 30 days.'],
]
export function InboxV2({ d, tz, canManage, reload, setErr, setNote, focus }) {
  const [f, setF] = useState('attention')
  const [inbox, setInbox] = useState('')
  const [sel, setSel] = useState(focus || null)
  const [checked, setChecked] = useState([])
  const [busy, setBusy] = useState('')
  const [local, setLocal] = useState({})            // optimistic changes by id
  useEffect(() => { if (focus) setSel(focus) }, [focus])
  const google = d.conns.filter(c => c.provider === 'google')
  const emails = d.emails.map(e => local[e.id] ? { ...e, ...local[e.id] } : e).filter(e => !inbox || e.connection_id === inbox)
  const live = emails.filter(isLive)
  const lists = {
    attention: live.filter(e => needsAttention(d, e)), unread: live.filter(e => !e.is_read), inbox: emails.filter(e => e.status === 'open'),
    fyi: live.filter(e => e.triage === 'fyi'), low: live.filter(e => e.triage === 'low'), answered: live.filter(e => e.answered),
    cleared: emails.filter(e => e.status !== 'open' || (e.expires_at && new Date(e.expires_at) < new Date())),
  }
  const order = ['urgent', 'decision', 'needs_action', 'fyi', 'low']
  const list = [...(lists[f] || [])].sort((a, b) => (f === 'attention' ? order.indexOf(a.triage) - order.indexOf(b.triage) : 0) || new Date(b.received_at) - new Date(a.received_at))
  const needReconnect = google.filter(c => c.config?.can_modify !== true)
  async function act(ids, action, extra = {}) {
    if (action === 'trash' && !window.confirm(ids.length > 1 ? `Move ${ids.length} emails to Gmail Trash?` : 'Move this email to Gmail Trash? (Gmail keeps it in Trash for 30 days.)')) return
    setBusy(action)
    const patch = { archive: { status: 'archived' }, trash: { status: 'trashed' }, read: { is_read: true }, unread: { is_read: false }, done: { status: 'done' }, reopen: { status: 'open' }, label: extra.move ? { status: 'filed' } : {} }[action] || {}
    setLocal(l => ({ ...l, ...Object.fromEntries(ids.map(id => [id, { ...(l[id] || {}), ...patch }])) }))
    const errs = []
    for (const id of ids) { try { await fn({ op: 'email_action', email_id: id, action, ...extra }) } catch (e) { errs.push(e.message.replace(/^RECONNECT: /, '')) } }
    if (errs.length) { setErr([...new Set(errs)].join(' · ')); setLocal(l => { const n = { ...l }; ids.forEach(id => delete n[id]); return n }) }
    else if (['archive', 'trash', 'done', 'label'].includes(action) && ids.includes(sel) && (action !== 'label' || extra.move)) setSel(null)
    setChecked([]); setBusy(''); reload()
  }
  async function reconnect() { try { const r = await fn({ op: 'google_start', desk_id: d.desk.id, return_url: window.location.href.split('#')[0] }); window.location.href = r.url } catch (e) { setErr(e.message) } }
  const cur = sel && emails.find(e => e.id === sel)
  const inboxShort = e => (e.inbox || '').split('@')[0]
  return (
    <div>
      {!google.length && <div className="card" style={{ marginBottom: 12 }}>Connect Gmail in <b>Settings → Connections</b> to see the inbox.<Awaiting>the executive's Gmail sign-in</Awaiting></div>}
      {needReconnect.length > 0 && <div className="card" style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260, fontSize: 13 }}>Reply, archive, delete and move need one more Google permission. Reconnect each inbox once (sign in as that account and click Allow): <b>{needReconnect.map(c => c.account_label).join(', ')}</b>. Reading keeps working until then.
          <Awaiting>a one-time reconnect of {needReconnect.length === 1 ? 'this inbox' : 'these inboxes'}</Awaiting></div>
        {canManage && <button className="btn btn-primary" onClick={reconnect}>Reconnect an inbox</button>}
      </div>}
      <div style={{ display: 'flex', gap: 6, margin: '0 0 12px', flexWrap: 'wrap', alignItems: 'center' }}>
        {FILTERS.map(([k, l, i]) => <button key={k} title={i} className={'btn ' + (f === k ? 'btn-primary' : 'btn-ghost')} onClick={() => { setF(k); setChecked([]) }}>{l}<span style={{ opacity: .7, marginLeft: 5 }}>{lists[k].length}</span></button>)}
        {google.length > 1 && <select className="field" value={inbox} onChange={e => setInbox(e.target.value)} style={{ marginLeft: 'auto' }}><option value="">All inboxes</option>{google.map(c => <option key={c.id} value={c.id}>{c.account_label}{c.config?.inbox_role === 'assistant' ? ' (assistant)' : c.config?.inbox_role === 'team' ? ' (team)' : ''}</option>)}</select>}
      </div>
      {checked.length > 0 && <div className="card" style={{ marginBottom: 10, padding: '8px 12px', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ fontSize: 13 }}>{checked.length} selected</b>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => act(checked, 'archive')}>🗄 Archive</button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => act(checked, 'read')}>Mark read</button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => act(checked, 'unread')}>Mark unread</button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => act(checked, 'done')} title="Clears it from the desk only — Gmail isn't changed">✓ Done (desk only)</button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => act(checked, 'trash')}>🗑 Delete</button>
        <button className="btn btn-ghost" onClick={() => setChecked([])}>Clear</button>
      </div>}
      <div style={{ display: 'grid', gridTemplateColumns: cur ? 'minmax(300px, 0.9fr) minmax(360px, 1.3fr)' : '1fr', gap: 14 }} className="exec-mail">
        <style>{'@media (max-width: 980px){ .exec-mail{ grid-template-columns: 1fr !important } }'}</style>
        <div className="card" style={{ padding: 0, overflow: 'hidden', alignSelf: 'start' }}>
          {list.length > 0 && <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 12px', borderBottom: '1px solid var(--line)', fontSize: 12, color: 'var(--ink-soft)' }}>
            <input type="checkbox" checked={checked.length === list.length} onChange={e => setChecked(e.target.checked ? list.map(x => x.id) : [])} /> Select all
          </div>}
          {list.map(e => (
            <div key={e.id} onClick={() => setSel(e.id)} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderBottom: '1px solid var(--line-soft, var(--line))', cursor: 'pointer', background: sel === e.id ? 'var(--accent-bg)' : undefined }}>
              <input type="checkbox" checked={checked.includes(e.id)} onClick={x => x.stopPropagation()} onChange={x => setChecked(c => x.target.checked ? [...c, e.id] : c.filter(y => y !== e.id))} style={{ marginTop: 3 }} />
              <span style={{ width: 8, height: 8, borderRadius: 8, marginTop: 6, background: e.is_read ? 'transparent' : 'var(--accent)', flex: '0 0 8px' }} title={e.is_read ? 'Read' : 'Unread'} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
                  <span style={{ fontWeight: e.is_read ? 500 : 800, fontSize: 13.5, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.from_name}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>{google.length > 1 ? inboxShort(e) + ' · ' : ''}{ago(e.received_at)}</span>
                </div>
                <div style={{ fontSize: 13, fontWeight: e.is_read ? 400 : 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.subject || '(no subject)'}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.snippet}</div>
                <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                  {['urgent', 'needs_action', 'decision'].includes(e.triage) && <Tag color={TRIAGE[e.triage].color}>{TRIAGE[e.triage].label}</Tag>}
                  {e.answered && <Tag color="#059669">Answered</Tag>}
                  {e.kind === 'confidential' && <Tag color="#7c3aed">Confidential</Tag>}
                  {inboxRole(d, e) !== 'exec' && <Tag color="#64748b">{inboxRole(d, e) === 'assistant' ? 'Assistant inbox' : 'Team inbox'}</Tag>}
                  {e.status !== 'open' && <Tag color="#94a3b8">{e.status === 'trashed' ? 'Deleted' : e.status === 'filed' ? 'Filed' : e.status === 'done' ? 'Done' : 'Archived'}</Tag>}
                </div>
              </div>
            </div>
          ))}
          {!list.length && <div style={{ padding: 14 }}><Empty>{f === 'attention' ? 'Nothing needs attention. 🎉' : 'Nothing here.'}</Empty></div>}
        </div>
        {cur && <Reader key={cur.id} e={cur} d={d} tz={tz} canManage={canManage} act={act} busy={busy} close={() => setSel(null)} reload={reload} setErr={setErr} setNote={setNote} />}
      </div>
    </div>
  )
}

const labelCache = new Map()
function Reader({ e, d, tz, canManage, act, busy, close, reload, setErr, setNote }) {
  const [body, setBody] = useState(null)
  const [mode, setMode] = useState(null)          // 'reply' | 'replyall'
  const [draft, setDraft] = useState(e.draft_reply || '')
  const [guide, setGuide] = useState('')
  const [working, setWorking] = useState('')
  const [labels, setLabels] = useState(labelCache.get(e.connection_id) || null)
  const [showHtml, setShowHtml] = useState(true)
  const conn = d.conns.find(c => c.id === e.connection_id)
  useEffect(() => {
    let off = false
    fn({ op: 'email_body', email_id: e.id }).then(r => { if (!off) setBody(r) }).catch(x => { if (!off) setBody({ body: e.snippet, error: x.message }) })
    return () => { off = true }
  }, [e.id, e.snippet])
  async function loadLabels() {
    if (labels || !e.connection_id) return
    try { const r = await fn({ op: 'labels', connection_id: e.connection_id }); labelCache.set(e.connection_id, r.labels); setLabels(r.labels) } catch (x) { setErr(x.message) }
  }
  async function aiDraft() { setWorking('draft'); try { const r = await fn({ op: 'draft', email_id: e.id, guidance: guide }); setDraft(r.draft) } catch (x) { setErr(x.message) } setWorking('') }
  async function send(archive) {
    setWorking('send')
    try { await fn({ op: 'email_action', email_id: e.id, action: 'reply', body: draft, reply_all: mode === 'replyall', archive_after: !!archive }); setNote(archive ? 'Reply sent and archived.' : 'Reply sent.'); setMode(null); setDraft(''); reload(); if (archive) close() }
    catch (x) { setErr(x.message.replace(/^RECONNECT: /, '')) }
    setWorking('')
  }
  async function toDrafts() { setWorking('gmail'); try { await fn({ op: 'gmail_draft', email_id: e.id, body: draft }); setNote('Saved to Gmail Drafts.'); reload() } catch (x) { setErr(x.message) } setWorking('') }
  async function askDecision() {
    const { error } = await supabase.from('exec_decisions').insert({ desk_id: d.desk.id, title: e.subject || 'Decision needed', detail: `${e.from_name}: ${e.snippet}`.slice(0, 400), source: 'email', ref_id: e.id })
    if (error) setErr(error.message); else { setNote(`Added to “Needs you” for ${d.desk.exec_name}. Add a suggestion on Today if you like.`); reload() }
  }
  async function setTriage(t) { await supabase.from('exec_emails').update({ triage: t }).eq('id', e.id); reload() }
  const gmailUrl = e.thread_id ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(conn?.account_label || '')}#all/${e.thread_id}` : null
  const html = body?.html && showHtml ? `<base target="_blank"><style>body{font-family:Inter,Arial,sans-serif;font-size:14px;color:#1f2937;margin:12px;word-break:break-word} img{max-width:100%;height:auto}</style>${body.html}` : null
  const B = ({ children, ...p }) => <button type="button" className="btn btn-ghost" disabled={!!busy || !!working} {...p}>{children}</button>
  return (
    <div className="card" style={{ alignSelf: 'start', position: 'sticky', top: 12, display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 'calc(100vh - 40px)', overflowY: 'auto' }}>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
        <B onClick={() => { setMode('reply'); setDraft(draft || e.draft_reply || '') }} title="Reply">↩ Reply</B>
        <B onClick={() => { setMode('replyall'); setDraft(draft || e.draft_reply || '') }} title="Reply all">↩↩ Reply all</B>
        <B onClick={() => act([e.id], 'archive')} title="Archive in Gmail">🗄 Archive</B>
        <B onClick={() => act([e.id], 'trash')} title="Move to Gmail Trash">🗑 Delete</B>
        <B onClick={() => act([e.id], e.is_read ? 'unread' : 'read')}>{e.is_read ? '✉ Mark unread' : '✉ Mark read'}</B>
        <select className="field" style={{ maxWidth: 170 }} value="" onFocus={loadLabels} onMouseDown={loadLabels} onChange={x => { const [id, move] = x.target.value.split('|'); if (id) act([e.id], 'label', { label_id: id, move: move === 'move' }) }}>
          <option value="">📁 Move to…</option>
          {(labels || []).map(l => <option key={l.id} value={l.id + '|move'}>{l.name}</option>)}
          {labels && !labels.length && <option disabled>No Gmail labels yet</option>}
          {!labels && <option disabled>Loading labels…</option>}
        </select>
        <button type="button" className="btn btn-ghost" onClick={close} style={{ marginLeft: 'auto' }} aria-label="Close">✕</button>
      </div>
      <div>
        <div style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 17 }}>{e.subject || '(no subject)'}</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 4 }}><b style={{ color: 'var(--ink)' }}>{e.from_name}</b> &lt;{e.from_email}&gt;</div>
        <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>to {body?.to || e.to_emails || e.inbox}{body?.cc ? ' · cc ' + body.cc : ''} · {fmt(e.received_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
        <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {canManage ? <select className="field" style={{ fontSize: 12 }} value={e.triage === 'decision' ? 'needs_action' : e.triage} onChange={x => setTriage(x.target.value)} title="Change how this email is sorted">{['urgent', 'needs_action', 'fyi', 'low'].map(k => <option key={k} value={k}>{TRIAGE[k].label}</option>)}</select> : <Tag color={TRIAGE[e.triage]?.color || '#94a3b8'}>{TRIAGE[e.triage]?.label}</Tag>}
          {e.reason && <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{e.reason}</span>}
          {e.answered && <Tag color="#059669">Answered</Tag>}
        </div>
      </div>
      {body?.attachments?.length > 0 && <div style={{ fontSize: 12.5 }}>📎 {body.attachments.map(a => a.name).join(', ')}{gmailUrl && <a href={gmailUrl} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}>open in Gmail to download</a>}</div>}
      {!body ? <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>Loading the full email…</div> :
        html ? <iframe title="Email" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={html} style={{ width: '100%', height: '52vh', border: '1px solid var(--line)', borderRadius: 8, background: '#fff' }} />
          : <div style={{ fontSize: 13.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', background: 'var(--bg-soft)', padding: 12, borderRadius: 8, maxHeight: '52vh', overflowY: 'auto' }}>{body.body || e.snippet}</div>}
      {body?.html && <button type="button" className="btn btn-ghost" style={{ alignSelf: 'flex-start', fontSize: 12 }} onClick={() => setShowHtml(v => !v)}>{showHtml ? 'Show as plain text' : 'Show formatted'}</button>}
      {body?.error && <div style={{ fontSize: 12.5, color: 'var(--danger, #dc2626)' }}>{body.error}</div>}
      {mode && <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{mode === 'replyall' ? 'Reply all' : 'Reply'} to {e.from_name}<Info text={`Sends from ${e.inbox} in Gmail, in the same thread. It shows in Gmail's Sent folder like any reply.`} /></div>
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><input className="field" style={{ flex: 1 }} placeholder="Optional: tell the AI what to say (e.g. yes to Tuesday, ask for the agenda)" value={guide} onChange={x => setGuide(x.target.value)} /><button className="btn btn-ghost" disabled={!!working} onClick={aiDraft}>{working === 'draft' ? 'Writing…' : '✨ Draft it'}</button></div>
        <textarea className="field" rows={7} style={{ width: '100%', marginTop: 6 }} value={draft} onChange={x => setDraft(x.target.value)} placeholder="Write the reply…" autoFocus />
        <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" disabled={!draft.trim() || !!working} onClick={() => send(false)}>{working === 'send' ? 'Sending…' : 'Send'}</button>
          <button className="btn btn-primary" disabled={!draft.trim() || !!working} onClick={() => send(true)}>Send and archive</button>
          <button className="btn btn-ghost" disabled={!draft.trim() || !!working} onClick={toDrafts}>{working === 'gmail' ? 'Saving…' : 'Save to Gmail Drafts'}</button>
          <button className="btn btn-ghost" onClick={() => setMode(null)}>Cancel</button>
        </div>
      </div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', borderTop: '1px solid var(--line)', paddingTop: 8 }}>
        {e.status === 'open' ? <B onClick={() => act([e.id], 'done')} title="Clears it from the desk only — Gmail isn't changed">✓ Done (desk only)</B> : <B onClick={() => act([e.id], 'reopen')}>Put back on the desk</B>}
        {canManage && <B onClick={askDecision}>❓ Ask {execShort(d.desk)} to decide</B>}
        {gmailUrl && <a className="btn btn-ghost" href={gmailUrl} target="_blank" rel="noreferrer">Open in Gmail ↗</a>}
      </div>
    </div>
  )
}

// ============================================================
// CHURCH EVENTS — buckets
// ============================================================
export const BUCKETS = [
  ['his', "His events", 'Events he owns in Planning Center, plus anything added here for him.'],
  ['sunday', 'Sunday services', 'Worship services and gatherings.'],
  ['church', 'Church-wide events', 'Events published to Church Center for the whole church.'],
  ['rooms', 'Room bookings', 'Internal bookings that reserve rooms but aren’t published to the church.'],
  ['requests', 'Group requests', 'Event requests still waiting for approval in Planning Center.'],
  ['registrations', 'Registrations & tickets', 'Ticket Tailor events (CEO dinners…) and sign-ups.'],
]
const bucketOf = x => x.bucket || (x.source === 'ticket_tailor' ? 'registrations' : x.source === 'manual' ? 'his' : 'church')
export function EventsV2({ d, tz, canManage, reload, setErr }) {
  const [b, setB] = useState('')
  const [adding, setAdding] = useState(false)
  const [e, setE] = useState({ title: '', starts_at: '', location: '', bucket: 'his' })
  const church = d.desk.is_church
  const up = d.events.filter(x => new Date(x.ends_at || x.starts_at) > Date.now() - 2 * 36e5)
  const pco = d.conns.find(c => c.provider === 'planning_center')
  const tt = d.conns.find(c => c.provider === 'ticket_tailor')
  const buckets = BUCKETS.filter(([k]) => church || ['his', 'registrations'].includes(k))
  async function add() {
    if (!e.title || !e.starts_at) return
    const { error } = await supabase.from('exec_events').insert({ desk_id: d.desk.id, source: 'manual', title: e.title, starts_at: new Date(e.starts_at).toISOString(), location: e.location || null, bucket: e.bucket })
    if (error) setErr(error.message); else { setAdding(false); setE({ title: '', starts_at: '', location: '', bucket: 'his' }); reload() }
  }
  const EvRow = ({ x }) => <Row>
    <span style={{ width: 92, fontSize: 12.5, flex: '0 0 92px' }}><b>{fmt(x.starts_at, tz, { weekday: 'short', month: 'short', day: 'numeric' })}</b><br /><span style={{ color: 'var(--ink-soft)' }}>{timeOf(x.starts_at, tz)}</span></span>
    <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600, fontSize: 13.5 }}>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.title}</a> : x.title}</div><div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{[x.location, x.rooms?.length ? 'Rooms: ' + x.rooms.join(', ') : null].filter(Boolean).join(' · ')}</div></div>
    {x.tickets_sold != null && <span style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{x.tickets_sold}{x.capacity ? '/' + x.capacity : ''} tickets</span>}
    {x.registrations != null && <span style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{x.registrations} registered</span>}
  </Row>
  return (
    <div>
      {church && !pco && <div className="card" style={{ marginBottom: 10 }}>Church events, rooms and requests come from Planning Center. Add the key in Settings.<Awaiting>a Planning Center Personal Access Token</Awaiting></div>}
      {!tt && <div className="card" style={{ marginBottom: 10 }}>Ticketed events come from Ticket Tailor. Add the key in Settings.<Awaiting>a Ticket Tailor API key</Awaiting></div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
        <button className={'btn ' + (!b ? 'btn-primary' : 'btn-ghost')} onClick={() => setB('')}>Overview</button>
        {buckets.map(([k, l, i]) => <button key={k} title={i} className={'btn ' + (b === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setB(k)}>{k === 'his' ? execShort(d.desk) + "'s events" : l}<span style={{ opacity: .7, marginLeft: 5 }}>{up.filter(x => bucketOf(x) === k).length}</span></button>)}
        {canManage && <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => setAdding(v => !v)}>+ Add event</button>}
      </div>
      {adding && <div className="card" style={{ marginBottom: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="field" placeholder="Event" value={e.title} onChange={x => setE({ ...e, title: x.target.value })} />
        <input className="field" type="datetime-local" value={e.starts_at} onChange={x => setE({ ...e, starts_at: x.target.value })} />
        <input className="field" placeholder="Location" value={e.location} onChange={x => setE({ ...e, location: x.target.value })} />
        <select className="field" value={e.bucket} onChange={x => setE({ ...e, bucket: x.target.value })}>{buckets.map(([k, l]) => <option key={k} value={k}>{k === 'his' ? execShort(d.desk) + "'s events" : l}</option>)}</select>
        <button className="btn btn-primary" onClick={add}>Save</button>
      </div>}
      {!b ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 14 }}>
        {buckets.map(([k, l, i]) => { const xs = up.filter(x => bucketOf(x) === k).sort((p, q) => new Date(p.starts_at) - new Date(q.starts_at)); return (
          <div key={k} className="card">
            <H info={i} right={xs.length > 5 && <button className="btn btn-ghost" onClick={() => setB(k)}>All {xs.length} →</button>}><span style={{ fontFamily: SERIF }}>{k === 'his' ? execShort(d.desk) + "'s events" : l}</span></H>
            {xs.slice(0, 5).map(x => <EvRow key={x.id} x={x} />)}
            {!xs.length && <Empty>Nothing coming up.</Empty>}
          </div>) })}
      </div> : <div className="card" style={{ padding: '4px 14px' }}>
        {up.filter(x => bucketOf(x) === b).sort((p, q) => new Date(p.starts_at) - new Date(q.starts_at)).map(x => <EvRow key={x.id} x={x} />)}
        {!up.some(x => bucketOf(x) === b) && <Empty>Nothing coming up.</Empty>}
      </div>}
    </div>
  )
}

// ============================================================
// TRAVEL — simple cards, details on click
// ============================================================
export const pendingOf = (t, items) => {
  const its = items.filter(i => i.trip_id === t.id)
  const p = []
  if (!its.some(i => i.kind === 'flight') && !/local|drive/i.test(t.purpose || '')) p.push('Flight')
  if (!its.some(i => i.kind === 'hotel') && t.end_date && t.end_date > t.start_date) p.push('Hotel')
  for (const x of (t.notes || '').split('\n').filter(l => /^\s*\[ \]/.test(l))) p.push(x.replace(/^\s*\[ \]\s*/, ''))
  return p
}
export function TravelV2({ d, tz, canManage, reload, setErr, focus }) {
  const [open, setOpen] = useState(focus || null)
  const [adding, setAdding] = useState(false)
  const [t, setT] = useState({ title: '', destination: '', start_date: '', end_date: '', kind: 'domestic', purpose: '' })
  useEffect(() => { if (focus) setOpen(focus) }, [focus])
  const today = dkey(Date.now(), tz)
  const upcoming = d.trips.filter(x => !x.end_date || x.end_date >= today).sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''))
  const past = d.trips.filter(x => x.end_date && x.end_date < today).sort((a, b) => b.start_date.localeCompare(a.start_date)).slice(0, 8)
  const loose = d.items.filter(i => !i.trip_id)
  async function add() { if (!t.title) return; const { error } = await supabase.from('exec_trips').insert({ ...t, desk_id: d.desk.id, start_date: t.start_date || null, end_date: t.end_date || t.start_date || null }); if (error) setErr(error.message); else { setAdding(false); setT({ title: '', destination: '', start_date: '', end_date: '', kind: 'domestic', purpose: '' }); reload() } }
  async function attach(item, tripId) { await supabase.from('exec_trip_items').update({ trip_id: tripId || null }).eq('id', item.id); reload() }
  const cur = open && d.trips.find(x => x.id === open)
  const Card = ({ x }) => {
    const p = pendingOf(x, d.items)
    const n = d.items.filter(i => i.trip_id === x.id).length
    return <button type="button" className="card" onClick={() => setOpen(x.id)} style={{ textAlign: 'left', cursor: 'pointer', borderTop: `4px solid ${x.kind === 'international' ? '#8b5cf6' : '#0ea5e9'}`, display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><div style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 16, color: 'var(--ink)' }}>{x.destination || x.title}</div>{x.kind === 'international' && <Tag color="#8b5cf6">International</Tag>}</div>
      <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{tripRange(x)}{x.destination && x.title !== x.destination ? ' · ' + x.title : ''}</div>
      <div><Tag color={p.length ? '#d97706' : '#059669'}>{p.length ? `${p.length} item${p.length === 1 ? '' : 's'} pending` : 'All set'}</Tag> <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{n} booking{n === 1 ? '' : 's'}</span></div>
    </button>
  }
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>Trips come from TripIt (through his Google Calendar) and confirmation emails; add one by hand any time.<Info text="If TripIt is shared to his Google Calendar, each trip appears here automatically. Flights, hotels, cars and rides from confirmation emails are filed under the trip whose dates they fall in." /></div>
        {canManage && <button className="btn btn-primary" onClick={() => setAdding(v => !v)}>+ Add trip</button>}
      </div>
      {adding && <div className="card" style={{ marginBottom: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
        <input className="field" placeholder="Trip name (e.g. Brazil mission trip)" value={t.title} onChange={e => setT({ ...t, title: e.target.value })} />
        <input className="field" placeholder="Destination" value={t.destination} onChange={e => setT({ ...t, destination: e.target.value })} />
        <input className="field" type="date" value={t.start_date} onChange={e => setT({ ...t, start_date: e.target.value })} />
        <input className="field" type="date" value={t.end_date} onChange={e => setT({ ...t, end_date: e.target.value })} />
        <select className="field" value={t.kind} onChange={e => setT({ ...t, kind: e.target.value })}><option value="domestic">Domestic</option><option value="international">International</option></select>
        <input className="field" placeholder="Purpose" value={t.purpose} onChange={e => setT({ ...t, purpose: e.target.value })} />
        <button className="btn btn-primary" onClick={add}>Save trip</button>
      </div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 12 }}>
        {upcoming.map(x => <Card key={x.id} x={x} />)}
      </div>
      {!upcoming.length && <Empty>No upcoming trips.</Empty>}
      {loose.length > 0 && canManage && <div className="card" style={{ marginTop: 14 }}>
        <H info="Bookings found in email whose dates didn't fall inside a trip. Pick a trip to file them, or remove ones that aren't real bookings.">Bookings not on a trip yet</H>
        {loose.map(i => <Row key={i.id}><span>{TRIP_ICON[i.kind]}</span><span style={{ flex: 1, fontSize: 13 }}>{i.vendor} {i.confirmation ? '· #' + i.confirmation : ''} · {fmt(i.start_at, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          <select className="field" value="" onChange={e => attach(i, e.target.value)}><option value="">File under…</option>{d.trips.map(t2 => <option key={t2.id} value={t2.id}>{t2.title}</option>)}</select>
          <button className="btn btn-ghost" title="Not a booking — remove" onClick={async () => { await supabase.from('exec_trip_items').delete().eq('id', i.id); reload() }}>✕</button></Row>)}
      </div>}
      {past.length > 0 && <div style={{ marginTop: 18 }}><div style={{ fontWeight: 700, marginBottom: 8 }}>Recent trips</div>{past.map(x => <div key={x.id} onClick={() => setOpen(x.id)} style={{ fontSize: 13, padding: '4px 0', cursor: 'pointer' }}>{x.destination || x.title} · {tripRange(x)}</div>)}</div>}
      {cur && <TripDetail t={cur} d={d} tz={tz} canManage={canManage} reload={reload} setErr={setErr} close={() => setOpen(null)} />}
    </div>
  )
}
function TripDetail({ t, d, tz, canManage, reload, setErr, close }) {
  const its = d.items.filter(i => i.trip_id === t.id).sort((a, b) => new Date(a.start_at || 0) - new Date(b.start_at || 0))
  const cal = d.cal.filter(e => t.start_date && dkey(e.start_at, tz) >= t.start_date && dkey(e.start_at, tz) <= (t.end_date || t.start_date) && e.source === 'tripit' && !e.all_day)
  const [notes, setNotes] = useState(t.notes || '')
  const [b, setB] = useState(null)
  const p = pendingOf(t, d.items)
  async function saveNotes() { const { error } = await supabase.from('exec_trips').update({ notes }).eq('id', t.id); if (error) setErr(error.message); else reload() }
  async function addBooking() {
    if (!b.vendor) return
    const { error } = await supabase.from('exec_trip_items').insert({ desk_id: d.desk.id, trip_id: t.id, kind: b.kind, vendor: b.vendor, confirmation: b.confirmation || null, start_at: b.start ? new Date(b.start).toISOString() : null, details: { from: b.from || null, to: b.to || null } })
    if (error) setErr(error.message); else { setB(null); reload() }
  }
  async function delTrip() { if (!window.confirm(`Delete the trip “${t.title}”? Its bookings stay, unfiled.`)) return; await supabase.from('exec_trip_items').update({ trip_id: null }).eq('trip_id', t.id); await supabase.from('exec_trips').delete().eq('id', t.id); close(); reload() }
  return (
    <Modal onClose={close} wide>
      <div style={{ fontFamily: SERIF, fontSize: 21, fontWeight: 700 }}>{t.destination || t.title}</div>
      <div style={{ fontSize: 13.5, color: 'var(--ink-soft)', marginTop: 2 }}>{t.title !== t.destination ? t.title + ' · ' : ''}{tripRange(t)}{t.purpose ? ' · ' + t.purpose : ''}</div>
      <div style={{ marginTop: 8 }}>{p.length ? p.map(x => <Tag key={x} color="#d97706">{x} pending</Tag>) : <Tag color="#059669">All set</Tag>}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginTop: 14 }}>
        <div>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Bookings</div>
          {its.map(i => <div key={i.id} style={{ fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>{TRIP_ICON[i.kind]} <b>{i.vendor}</b>{i.details?.from ? ` ${i.details.from} → ${i.details.to}` : ''}{i.confirmation ? <span style={{ color: 'var(--ink-soft)' }}> · #{i.confirmation}</span> : ''}
            <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{fmt(i.start_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{i.end_at ? ' → ' + fmt(i.end_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</div></div>)}
          {cal.map(e => <div key={e.id} style={{ fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>🧳 {e.title}<div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{fmt(e.start_at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · from TripIt</div></div>)}
          {!its.length && !cal.length && <Empty>No bookings yet.</Empty>}
          {canManage && (b ? <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
            <select className="field" value={b.kind} onChange={e => setB({ ...b, kind: e.target.value })}>{['flight', 'hotel', 'car', 'ride', 'other'].map(k => <option key={k} value={k}>{TRIP_ICON[k]} {k}</option>)}</select>
            <input className="field" placeholder="Airline / hotel / company" value={b.vendor} onChange={e => setB({ ...b, vendor: e.target.value })} />
            <input className="field" placeholder="Confirmation #" value={b.confirmation} onChange={e => setB({ ...b, confirmation: e.target.value })} />
            <input className="field" type="datetime-local" value={b.start} onChange={e => setB({ ...b, start: e.target.value })} />
            {b.kind === 'flight' && <div style={{ display: 'flex', gap: 6 }}><input className="field" placeholder="From (BDL)" value={b.from} onChange={e => setB({ ...b, from: e.target.value })} /><input className="field" placeholder="To (GRU)" value={b.to} onChange={e => setB({ ...b, to: e.target.value })} /></div>}
            <div style={{ display: 'flex', gap: 6 }}><button className="btn btn-primary" onClick={addBooking}>Add</button><button className="btn btn-ghost" onClick={() => setB(null)}>Cancel</button></div>
          </div> : <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => setB({ kind: 'flight', vendor: '', confirmation: '', start: '', from: '', to: '' })}>+ Add a booking</button>)}
        </div>
        <div>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Notes and to-dos<Info text="Lines that start with [ ] count as pending items on the trip card (e.g. [ ] Visa, [ ] Travel insurance). Change to [x] when done." /></div>
          <textarea className="field" rows={9} style={{ width: '100%' }} disabled={!canManage} value={notes} onChange={e => setNotes(e.target.value)} placeholder={'[ ] Visa\n[ ] Travel insurance\nHost: …'} />
          {canManage && <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><button className="btn btn-primary" onClick={saveNotes}>Save notes</button><button className="btn btn-ghost" onClick={delTrip}>Delete trip</button></div>}
          {t.brief_url && <a href={t.brief_url} target="_blank" rel="noreferrer" style={{ fontSize: 13, display: 'inline-block', marginTop: 8 }}>Speaker brief ↗</a>}
        </div>
      </div>
    </Modal>
  )
}

// small re-exports so ExecDesk keeps one import line
export { Tile, inTripOn }
