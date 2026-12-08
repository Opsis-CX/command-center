import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { canAny, hasPerm, usingNewPermissions } from '../lib/permissions'
import { isPortalStaff } from '../components/PortalMenu'
import { FavoritesDetails } from './TeamFavorites'
import { availabilityStatus, DAY_KEYS, DAY_NAMES, fmtHHMM, viewerTz } from '../lib/availability'

// ============================================================
// DIRECTORY (profile menu → Directory), Brittney 12/7 (v2).
// Everyone you work with. Filters by team, tags, pools and "Available now". Clicking a person opens their card
// (not their full profile): name + photo, then About / Get to Know Me / Certifications / Availability tabs —
// each tab is its own box in Access & Permissions → Directory. The server (directory_people, directory_card)
// applies the boxes and Configuration › Profiles. Agents don't get the Directory.
// ============================================================

const hue = (s = '') => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return `hsl(${h} 55% 42%)` }
const ctl = { height: 40, border: '1px solid var(--line)', borderRadius: 9, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }
const chip = (on) => ({ display: 'inline-flex', alignItems: 'center', height: 32, padding: '0 12px', borderRadius: 999, border: '1px solid ' + (on ? 'var(--accent)' : 'var(--line)'),
  background: on ? 'var(--accent)' : 'var(--surface)', color: on ? '#fff' : 'var(--ink)', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' })
const lab = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }
const kv = { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '7px 0', borderTop: '1px solid var(--line)', fontSize: 13.5 }

function Avatar({ p, size = 64 }) {
  const ini = (p.full_name || '?').split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase()
  return p.avatar_url
    ? <img src={p.avatar_url} alt="" style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flex: 'none' }} />
    : <span aria-hidden="true" style={{ width: size, height: size, flex: 'none', borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: size * .34, fontWeight: 800, color: '#fff', background: p.color || hue(p.full_name || p.id) }}>{ini}</span>
}
const toggle = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]

// A dropdown with checkboxes (Tags, Pools), Brittney 12/8. Pick any number; empty = everyone.
function MultiDrop({ label, all, options, sel, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const k = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  const text = !sel.length ? all : sel.length === 1 ? sel[0] : `${label}: ${sel.length} picked`
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" aria-haspopup="true" aria-expanded={open} aria-label={label} onClick={() => setOpen(v => !v)}
        style={{ ...ctl, display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', minWidth: 150, justifyContent: 'space-between', borderColor: sel.length ? 'var(--accent)' : 'var(--line)', fontWeight: sel.length ? 700 : 400 }}>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 240 }}>{text}</span><span aria-hidden="true" style={{ fontSize: 11, opacity: .7 }}>▾</span>
      </button>
      {open && (
        <div role="group" aria-label={label} style={{ position: 'absolute', zIndex: 50, top: 44, left: 0, minWidth: 240, maxHeight: 320, overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.14)', padding: 6 }}>
          {options.map(o => (
            <label key={o} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 10px', borderRadius: 7, cursor: 'pointer', fontSize: 14 }}>
              <input type="checkbox" checked={sel.includes(o)} onChange={() => onChange(toggle(sel, o))} style={{ width: 17, height: 17 }} />{o}
            </label>
          ))}
          {sel.length > 0 && <button type="button" className="btn btn-ghost" style={{ width: '100%', marginTop: 4, fontSize: 13 }} onClick={() => onChange([])}>Clear</button>}
        </div>
      )}
    </div>
  )
}

export default function Directory() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [team, setTeam] = useState('')
  const [tagSel, setTagSel] = useState([])
  const [poolSel, setPoolSel] = useState([])
  const [nowOnly, setNowOnly] = useState(false)
  const [acct, setAcct] = useState('active')   // 12/8: active / inactive / banned / all (needs the "See inactive and banned accounts" box)
  const [sort, setSort] = useState('az')
  const [openId, setOpenId] = useState(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    supabase.rpc('directory_people').then(({ data: d, error }) => { if (error) setErr(error.message); else setData(d) })
    const t = setInterval(() => setTick(x => x + 1), 60000)   // keep "Available now" fresh
    return () => clearInterval(t)
  }, [])

  const people = useMemo(() => (data?.people || []).map(p => ({ ...p, st: p.avail ? availabilityStatus(p.avail.days, p.avail.tz) : null })), [data, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const teams = useMemo(() => [...new Set(people.map(p => p.team).filter(Boolean))].sort(), [people])
  const tags = useMemo(() => [...new Set(people.flatMap(p => p.tags || []))].sort(), [people])
  const pools = useMemo(() => [...new Set(people.flatMap(p => p.pools || []))].sort(), [people])
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase()
    let list = people.filter(p => (acct === 'all' || (p.acct || 'active') === acct) && (!team || p.team === team)
      && (!tagSel.length || (p.tags || []).some(t => tagSel.includes(t)))
      && (!poolSel.length || (p.pools || []).some(t => poolSel.includes(t)))
      && (!nowOnly || p.st?.now)
      && (!n || [p.full_name, p.job_title, p.team, ...(p.languages || [])].filter(Boolean).join(' ').toLowerCase().includes(n)))
    if (sort === 'new') list = [...list].sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')))
    if (sort === 'team') list = [...list].sort((a, b) => String(a.team || '~').localeCompare(String(b.team || '~')) || String(a.full_name).localeCompare(String(b.full_name)))
    if (sort === 'now') list = [...list].sort((a, b) => (b.st?.now ? 1 : 0) - (a.st?.now ? 1 : 0) || String(a.full_name).localeCompare(String(b.full_name)))
    return list
  }, [people, q, team, tagSel, poolSel, nowOnly, sort, acct])

  if (err) return <div className="login-err" role="alert">{/turned off|box/i.test(err) ? err : 'The Directory couldn’t load. ' + err}</div>
  if (!data) return <p className="page-sub">Loading…</p>
  const anyTab = Object.values(data.tabs || {}).some(Boolean)

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <h1 className="page-title" style={{ margin: 0 }}>Directory</h1>
        <p className="page-sub" style={{ margin: '4px 0 0' }}>Everyone you work with.{anyTab ? ' Click a person to see their card.' : ''}</p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input type="search" style={{ ...ctl, flex: '1 1 260px' }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, title, team or language" aria-label="Search the directory" />
        {teams.length > 0 && <select style={ctl} value={team} onChange={e => setTeam(e.target.value)} aria-label="Team"><option value="">All teams</option>{teams.map(t => <option key={t}>{t}</option>)}</select>}
        <select style={ctl} value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort">
          <option value="az">A–Z</option><option value="new">Newest first</option><option value="team">Team</option>
          {data.show_now && <option value="now">Available now first</option>}
        </select>
      </div>
      {(data.can_filter && (tags.length > 0 || pools.length > 0)) || data.show_now || data.can_status ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {data.can_status && <select style={{ ...ctl, borderColor: acct !== 'active' ? 'var(--accent)' : 'var(--line)', fontWeight: acct !== 'active' ? 700 : 400 }} value={acct} onChange={e => setAcct(e.target.value)} aria-label="Accounts">
            <option value="active">Active accounts ({people.filter(p => (p.acct || 'active') === 'active').length})</option>
            <option value="inactive">Inactive accounts ({people.filter(p => p.acct === 'inactive').length})</option>
            <option value="banned">Banned accounts ({people.filter(p => p.acct === 'banned').length})</option>
            <option value="all">All accounts ({people.length})</option>
          </select>}
          {data.can_filter && tags.length > 0 && <MultiDrop label="Tags" all="All tags" options={tags} sel={tagSel} onChange={setTagSel} />}
          {data.can_filter && pools.length > 0 && <MultiDrop label="Pools" all="All pools" options={pools} sel={poolSel} onChange={setPoolSel} />}
          {data.show_now && <><span style={{ ...lab, marginLeft: 8 }}>Availability</span><button type="button" aria-pressed={nowOnly} style={chip(nowOnly)} onClick={() => setNowOnly(v => !v)}>Available now</button></>}
          {(tagSel.length + poolSel.length > 0 || nowOnly || acct !== 'active') && <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => { setTagSel([]); setPoolSel([]); setNowOnly(false); setAcct('active') }}>Clear</button>}
        </div>
      ) : null}
      <div className="page-sub" style={{ margin: 0 }}>{shown.length} {shown.length === 1 ? 'person' : 'people'}{tagSel.length + poolSel.length > 1 ? ' · in any of the picked tags or pools' : ''}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
        {shown.map(p => (
          <button key={p.id} type="button" className="card" onClick={() => anyTab && setOpenId(p.id)} disabled={!anyTab}
            style={{ padding: 16, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, textAlign: 'center', font: 'inherit', color: 'var(--ink)', cursor: anyTab ? 'pointer' : 'default', border: '1px solid var(--line)' }}>
            <Avatar p={p} />
            {p.acct && p.acct !== 'active' && <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.05em', textTransform: 'uppercase', padding: '2px 8px', borderRadius: 999, color: '#fff', background: p.acct === 'banned' ? '#111' : '#B42318' }}>{p.acct === 'banned' ? 'Banned' : 'Inactive'}</span>}
            <b style={{ fontSize: 15 }}>{p.full_name}{p.id === user?.id && <span style={{ fontSize: 11.5, color: 'var(--accent)', fontWeight: 600 }}> (you)</span>}</b>
            {p.job_title && <span className="page-sub" style={{ margin: 0, fontSize: 13 }}>{p.job_title}</span>}
            {p.pronouns && <span className="page-sub" style={{ margin: 0, fontSize: 12 }}>{p.pronouns}</span>}
            {(p.team || (p.languages || []).length > 0) && <span style={{ display: 'flex', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}>
              {p.team && <span className="badge">{p.team}</span>}
              {(p.languages || []).length > 0 && <span className="badge">{p.languages.join(' · ')}</span>}
            </span>}
            {p.st && <span style={{ fontSize: 12, fontWeight: 700, color: p.st.now ? 'var(--passed, #2F6B3A)' : 'var(--ink-soft)' }}>{p.st.short}</span>}
            {(p.status_emoji || p.status_text) && <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>{p.status_emoji} {p.status_text}</span>}
          </button>
        ))}
      </div>
      {shown.length === 0 && <p className="page-sub">No one matches.</p>}
      {openId && <PersonCard id={openId} tabs={data.tabs || {}} onClose={() => setOpenId(null)} />}
    </div>
  )
}

// Scorecard link (Becky 12/8): opens the person's scorecard. Yours → My scorecard; anyone else → Agents with their
// breakdown open. Shows only if you can see that Scorecard tab, and Admin settings › Configuration › Profile ›
// Directory › "Scorecard link" is on (on unless turned off).
function useScorecardLink(personId, name) {
  const { user, isAdmin, appRole } = useAuth()
  const [on, setOn] = useState(true)
  useEffect(() => { supabase.from('profile_settings').select('directory').maybeSingle().then(({ data }) => setOn(data?.directory?.card?.scorecard !== false)) }, [])
  if (!on || !name) return null
  const NEW = usingNewPermissions()
  if (user?.id === personId) return (NEW ? hasPerm('scorecard.tab_mine') : true) ? '/scorecard/mine' : null
  const canAgents = NEW ? hasPerm('scorecard.tab_agents') : (canAny(appRole, 'service_performance_scorecard.view_all_scorecards') || isPortalStaff(isAdmin, appRole))
  return canAgents ? '/scorecard/agents?person=' + encodeURIComponent(name) : null
}

function PersonCard({ id, tabs, onClose }) {
  const [c, setC] = useState(null)
  const [err, setErr] = useState('')
  const order = [['about', 'About'], ['gtky', 'Get to Know Me'], ['certs', 'Certifications'], ['availability', 'Availability']].filter(([k]) => tabs[k])
  const [tab, setTab] = useState(order[0]?.[0])
  useEffect(() => { supabase.rpc('directory_card', { p_profile: id }).then(({ data, error }) => error ? setErr(error.message) : setC(data)) }, [id])
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  const p = c?.person || {}
  const av = c?.availability
  const st = av ? availabilityStatus(av.days, av.timezone) : null
  const a = c?.about || {}
  const scLink = useScorecardLink(id, p.full_name)
  const row = (label, v) => v ? <div style={kv}><span className="page-sub" style={{ margin: 0 }}>{label}</span><span style={{ textAlign: 'right' }}>{v}</span></div> : null
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 24, overflowY: 'auto' }}>
      <div role="dialog" aria-modal="true" aria-label={p.full_name ? `${p.full_name}'s card` : 'Person card'} onClick={e => e.stopPropagation()} className="card" style={{ width: '100%', maxWidth: 540, padding: 20, display: 'grid', gap: 14 }}>
        {err ? <div className="login-err">{err}</div> : !c ? <p className="page-sub">Loading…</p> : <>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <Avatar p={p} size={72} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ fontSize: 18 }}>{p.full_name}</b>
              <div className="page-sub" style={{ margin: 0 }}>{[p.job_title, p.team].filter(Boolean).join(' · ')}</div>
              {st && <div style={{ fontSize: 12.5, fontWeight: 700, color: st.now ? 'var(--passed, #2F6B3A)' : 'var(--ink-soft)', marginTop: 3 }}>{st.label}</div>}
              {scLink && <Link to={scLink} onClick={onClose} style={{ display: 'inline-block', marginTop: 4, fontSize: 13.5, fontWeight: 700, color: 'var(--accent)' }}>View scorecard →</Link>}
            </div>
            <button className="btn btn-ghost" onClick={onClose}>Close</button>
          </div>
          {order.length > 1 && <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, borderBottom: '1px solid var(--line)' }}>
            {order.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              style={{ minHeight: 40, padding: '0 12px', border: 0, borderBottom: '3px solid ' + (tab === k ? 'var(--accent)' : 'transparent'), background: 'none', font: 'inherit', fontSize: 13.5, fontWeight: 700, cursor: 'pointer', color: tab === k ? 'var(--accent)' : 'var(--ink-soft)' }}>{l}</button>)}
          </div>}
          {tab === 'about' && <div>
            {row('Email', a.email)}{row('Phone', a.phone)}{row('Pronouns', a.pronouns)}
            {row('Languages', (a.languages || []).join(' · '))}{row('Manager', a.manager_name)}
            {row('Start date', a.start_date && new Date(a.start_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}
            {row('Time zone', a.timezone)}
            {!['email', 'phone', 'pronouns', 'manager_name', 'start_date', 'timezone'].some(k => a[k]) && !(a.languages || []).length && <p className="page-sub">Nothing to show.</p>}
          </div>}
          {tab === 'gtky' && (c.gtky ? <div style={{ display: 'grid', gap: 10 }}><FavoritesDetails fav={c.gtky} /></div>
            : <p className="page-sub" style={{ margin: 0 }}>{(p.full_name || '').split(' ')[0]} hasn’t filled out their Get to Know You card yet.</p>)}
          {tab === 'certs' && ((c.certs || []).length ? <div>{c.certs.map((x, i) => (
            <div key={i} style={kv}><span>{x.name}</span><span style={{ fontWeight: 700, color: x.status === 'passed' ? 'var(--passed, #2F6B3A)' : 'var(--ink-soft)' }}>{x.status === 'passed' ? 'Passed' : x.status === 'failed' ? 'Not passed' : 'To do'}</span></div>))}</div>
            : <p className="page-sub" style={{ margin: 0 }}>No certifications yet.</p>)}
          {tab === 'availability' && (!av ? <p className="page-sub" style={{ margin: 0 }}>Not shared.</p> : !Object.keys(av.days || {}).length ? <p className="page-sub" style={{ margin: 0 }}>{(p.full_name || '').split(' ')[0]} hasn’t added their availability yet.</p> : <div>
            {DAY_KEYS.map(d => <div key={d} style={kv}><b style={{ fontWeight: 600 }}>{DAY_NAMES[d]}</b>
              <span style={{ color: (av.days[d] || []).length ? 'var(--ink)' : 'var(--ink-soft)' }}>{(av.days[d] || []).length ? av.days[d].map(b => `${fmtHHMM(b.from)} – ${fmtHHMM(b.to)}`).join(' · ') : 'Not available'}</span></div>)}
            <div className="page-sub" style={{ marginTop: 8 }}>Hours are in {av.timezone}{av.timezone !== viewerTz() ? ` (you’re in ${viewerTz()}; “Available now” is worked out for you)` : ''}.{av.note ? ` Note: “${av.note}”` : ''}</div>
          </div>)}
        </>}
      </div>
    </div>
  )
}
