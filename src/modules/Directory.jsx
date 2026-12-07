import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { FavoritesDetails } from './TeamFavorites'

// ============================================================
// DIRECTORY (profile menu → Directory), Brittney 12/7.
// Everyone you work with. Who shows up, what's on each card and whether agents see everyone come from
// Admin settings › Configuration › Profiles; the server (directory_people) applies all of it plus each
// About field's "Who can see it". Box: "See the Directory" (people.view).
// Click a person: their profile (with "Open other people's profiles"), otherwise their Get to Know You card.
// ============================================================

const hue = (s = '') => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return `hsl(${h} 55% 42%)` }
const ctl = { height: 40, border: '1px solid var(--line)', borderRadius: 9, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }

function Avatar({ p, size = 64 }) {
  const ini = (p.full_name || '?').split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase()
  return p.avatar_url
    ? <img src={p.avatar_url} alt="" style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover' }} />
    : <span aria-hidden="true" style={{ width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: size * .34, fontWeight: 800, color: '#fff', background: p.color || hue(p.full_name || p.id) }}>{ini}</span>
}

export default function Directory() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [team, setTeam] = useState('')
  const [tag, setTag] = useState('')
  const [sort, setSort] = useState('az')
  const [card, setCard] = useState(null)   // { person, fav }

  useEffect(() => {
    supabase.rpc('directory_people').then(({ data: d, error }) => { if (error) setErr(error.message); else setData(d) })
  }, [])

  const people = data?.people || []
  const teams = useMemo(() => [...new Set(people.map(p => p.team).filter(Boolean))].sort(), [people])
  const tags = useMemo(() => [...new Set(people.flatMap(p => p.tags || []))].sort(), [people])
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase()
    let list = people.filter(p => (!team || p.team === team) && (!tag || (p.tags || []).includes(tag)) &&
      (!n || [p.full_name, p.job_title, p.team, ...(p.languages || [])].filter(Boolean).join(' ').toLowerCase().includes(n)))
    if (sort === 'new') list = [...list].sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')))
    if (sort === 'team') list = [...list].sort((a, b) => String(a.team || '~').localeCompare(String(b.team || '~')) || String(a.full_name).localeCompare(String(b.full_name)))
    return list
  }, [people, q, team, tag, sort])

  async function open(p) {
    if (data?.can_open_profiles || p.id === user?.id) return navigate(p.id === user?.id ? '/profile' : `/profile/${p.id}`)
    if (!data?.can_see_cards) return
    const { data: fav } = await supabase.rpc('gtky_card', { p_profile: p.id })
    setCard({ person: p, fav: fav || null })
  }
  const clickable = (p) => data?.can_open_profiles || p.id === user?.id || data?.can_see_cards

  if (err) return <div className="login-err" role="alert">{/turned off|box/i.test(err) ? err : 'The Directory couldn’t load. ' + err}</div>
  if (!data) return <p className="page-sub">Loading…</p>

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div>
        <h1 className="page-title" style={{ margin: 0 }}>Directory</h1>
        <p className="page-sub" style={{ margin: '4px 0 0' }}>Everyone you work with. Click a person to open their {data.can_open_profiles ? 'profile and ' : ''}Get to Know You card.</p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input type="search" style={{ ...ctl, flex: '1 1 260px' }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, title, team or language" aria-label="Search the directory" />
        {teams.length > 0 && <select style={ctl} value={team} onChange={e => setTeam(e.target.value)} aria-label="Team"><option value="">All teams</option>{teams.map(t => <option key={t}>{t}</option>)}</select>}
        {tags.length > 0 && <select style={ctl} value={tag} onChange={e => setTag(e.target.value)} aria-label="Tag"><option value="">Everyone</option>{tags.map(t => <option key={t}>{t}</option>)}</select>}
        <select style={ctl} value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort"><option value="az">A–Z</option><option value="new">Newest first</option><option value="team">Team</option></select>
      </div>
      <div className="page-sub" style={{ margin: 0 }}>{shown.length} {shown.length === 1 ? 'person' : 'people'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
        {shown.map(p => (
          <button key={p.id} type="button" className="card" onClick={() => open(p)} disabled={!clickable(p)}
            style={{ padding: 16, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, textAlign: 'center', font: 'inherit', color: 'var(--ink)', cursor: clickable(p) ? 'pointer' : 'default', border: '1px solid var(--line)' }}>
            <Avatar p={p} />
            <b style={{ fontSize: 15 }}>{p.full_name}{p.id === user?.id && <span style={{ fontSize: 11.5, color: 'var(--accent)', fontWeight: 600 }}> (you)</span>}</b>
            {p.job_title && <span className="page-sub" style={{ margin: 0, fontSize: 13 }}>{p.job_title}</span>}
            {p.pronouns && <span className="page-sub" style={{ margin: 0, fontSize: 12 }}>{p.pronouns}</span>}
            {(p.team || (p.languages || []).length > 0) && <span style={{ display: 'flex', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}>
              {p.team && <span className="badge">{p.team}</span>}
              {(p.languages || []).length > 0 && <span className="badge">{p.languages.join(' · ')}</span>}
            </span>}
            {(p.status_emoji || p.status_text) && <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>{p.status_emoji} {p.status_text}</span>}
          </button>
        ))}
      </div>
      {shown.length === 0 && <p className="page-sub">No one matches.</p>}

      {card && (
        <div onClick={() => setCard(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 24, overflowY: 'auto' }}>
          <div role="dialog" aria-label={`${card.person.full_name}'s card`} onClick={e => e.stopPropagation()} className="card" style={{ width: '100%', maxWidth: 480, padding: 22, display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <Avatar p={card.person} size={52} />
              <div><b style={{ fontSize: 16 }}>{card.person.full_name}</b><div className="page-sub" style={{ margin: 0 }}>{[card.person.job_title, card.person.team].filter(Boolean).join(' · ')}</div></div>
              <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => setCard(null)}>Close</button>
            </div>
            {card.fav ? <FavoritesDetails fav={card.fav} /> : <p className="page-sub" style={{ margin: 0 }}>{(card.person.full_name || '').split(' ')[0]} hasn’t filled out their Get to Know You card yet.</p>}
          </div>
        </div>
      )}
    </div>
  )
}
