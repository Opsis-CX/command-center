import { useState, useEffect, useMemo, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useProfileSetup, BUILTIN_QUESTIONS, QUESTION_ICON } from '../lib/profileSetup'

// ============================================================
// GET TO KNOW YOU — a team "favorites" directory.
//
// Everyone (agents and non-agents alike) fills out their own card once; from
// then on everyone can browse everyone else's. Reads are open to all signed-in
// users; the DB only lets a person write their OWN row (RLS on team_favorites).
// Birthday is month + day only — no year, by design.
// ============================================================

export const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']

const SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL']

// Text fields shown on the card, in order. (Sizes + birthday render specially.)
export const CARD_FIELDS = [
  ['favorite_colors', 'Favorite color(s)', '🎨'],
  ['favorite_drinks', 'Favorite drink(s)', '🥤'],
  ['favorite_food', 'Favorite food', '🍽️'],
  ['favorite_restaurant', 'Favorite restaurant', '📍'],
  ['favorite_ice_cream', 'Favorite ice cream', '🍦'],
  ['favorite_candy', 'Favorite candy', '🍬'],
  ['favorite_snack', 'Favorite snack', '🍿'],
  ['favorite_scent', 'Favorite scent', '🕯️'],
  ['coffee_order', 'Coffee / drink order', '☕'],
  ['hobbies', 'Hobbies & interests', '🎯'],
  ['allergies_dietary', 'Allergies / dietary', '⚠️'],
  ['fun_fact', 'Fun fact', '✨'],
]

// A stable pleasant color from a string, used when a profile has no color set.
function hueFor(str = '') {
  let h = 0
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360
  return `hsl(${h} 55% 45%)`
}

const clean = (v) => {
  const t = (v ?? '').toString().trim()
  return t === '' ? null : t
}

export default function TeamFavorites() {
  const { user } = useAuth()
  const [people, setPeople] = useState([])        // active non-client profiles
  const [favs, setFavs] = useState({})            // profile_id -> favorites row
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const [{ data: profs }, { data: rows }] = await Promise.all([
      supabase.from('profiles')
        .select('id, full_name, role, color, avatar_url, is_active').is('client_id', null)
        .eq('is_active', true).neq('role', 'client')
        .order('full_name'),
      supabase.from('team_favorites').select('*'),
    ])
    setPeople(profs || [])
    const map = {}
    ;(rows || []).forEach(r => { map[r.profile_id] = r })
    setFavs(map)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const myRow = user?.id ? favs[user.id] : null
  const meProfile = useMemo(
    () => people.find(p => p.id === user?.id) || null,
    [people, user?.id]
  )

  function startEdit() { setEditing(true) }

  // Split people into "filled out" and "not yet", with an optional name filter.
  const nameMatch = (p) => {
    const n = q.trim().toLowerCase()
    if (!n) return true
    return (p.full_name || '').toLowerCase().includes(n)
  }
  const filled = people.filter(p => favs[p.id] && nameMatch(p))
  const empty = people.filter(p => !favs[p.id] && nameMatch(p))

  if (loading) return <div className="loading-screen">Loading…</div>

  const iFilled = !!myRow

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <h1 className="page-title">Get to Know You</h1>
        <p className="page-sub">
          Everyone on the team — agents and staff — shares a few favorites so we
          can celebrate birthdays, order the right swag, and surprise each other
          the right way. Fill out your card, then browse everyone else's.
        </p>
      </div>

      {/* ---- My card / prompt ---- */}
      <div className="card" style={{
        marginBottom: 22, borderLeft: '4px solid var(--accent)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 12, flexWrap: 'wrap',
      }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>
            {iFilled ? 'Your card is live 🎉' : 'You haven’t filled out your card yet'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 2 }}>
            {iFilled
              ? 'Thanks! You can update it anytime.'
              : 'Take a minute so the team can get to know you.'}
          </div>
        </div>
        <button className="btn btn-primary" onClick={startEdit}>
          {iFilled ? 'Edit my card' : 'Fill out my card'}
        </button>
      </div>

      {/* ---- Search ---- */}
      <div className="field" style={{ maxWidth: 320 }}>
        <input placeholder="Search people…" value={q} onChange={e => setQ(e.target.value)} />
      </div>

      {/* ---- Directory ---- */}
      {filled.length === 0 && (
        <div style={{ color: 'var(--ink-soft)', fontSize: 14, margin: '8px 0 20px' }}>
          No cards yet{q ? ' match your search' : ''}. Be the first to fill yours out!
        </div>
      )}

      <div className="cards" style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16,
      }}>
        {filled.map(p => (
          <PersonCard key={p.id} person={p} fav={favs[p.id]} isMe={p.id === user?.id} />
        ))}
      </div>

      {/* ---- Still to fill ---- */}
      {empty.length > 0 && (
        <div style={{ marginTop: 26 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--ink-soft)', marginBottom: 8 }}>
            Haven’t filled out their card yet · {empty.length}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {empty.map(p => (
              <span key={p.id} className="badge" style={{
                background: 'var(--canvas)', color: 'var(--ink-soft)',
                border: '1px solid var(--line)', padding: '4px 10px', borderRadius: 999, fontSize: 13,
              }}>
                {p.full_name || 'Unnamed'}{p.id === user?.id ? ' (you)' : ''}
              </span>
            ))}
          </div>
        </div>
      )}

      {editing && user?.id && (
        <FavoritesEditor
          userId={user.id} row={myRow}
          onClose={() => setEditing(false)}
          onSaved={(row) => { setFavs(prev => ({ ...prev, [user.id]: row })); setEditing(false) }}
        />
      )}
    </div>
  )
}

// The "My favorites" form + save, shared with the profile page.
// 12/7: the questions (labels, order, hidden ones, your own added ones) come from Configuration › Profiles.
// Built-in answers live in their own columns; added questions (keys "c_…") live in team_favorites.extra.
export function FavoritesEditor({ userId, row, onClose, onSaved }) {
  const ps = useProfileSetup()
  const qs = ps.questions.filter(q => q.show !== false)
  const [form, setForm] = useState(() => {
    const f = {}
    BUILTIN_QUESTIONS.forEach(([k]) => { if (k !== 'birthday') f[k] = row?.[k] || '' })
    f.birthday_month = row?.birthday_month || ''; f.birthday_day = row?.birthday_day || ''
    Object.entries(row?.extra || {}).forEach(([k, v]) => { f[k] = v || '' })
    return f
  })
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))
  async function save() {
    if (!userId) return
    setSaving(true); setErr('')
    const payload = { profile_id: userId }
    const extra = { ...(row?.extra || {}) }
    qs.forEach(q => {
      if (q.key === 'birthday') {
        payload.birthday_month = form.birthday_month ? Number(form.birthday_month) : null
        payload.birthday_day = form.birthday_day ? Number(form.birthday_day) : null
      } else if (q.key.startsWith('c_')) extra[q.key] = clean(form[q.key])
      else payload[q.key] = clean(form[q.key])
    })
    payload.extra = extra
    const { data, error } = await supabase.from('team_favorites')
      .upsert(payload, { onConflict: 'profile_id' }).select('profile_id').single()
    if (error) { setSaving(false); setErr(error.message || 'Could not save. Please try again.'); return }
    const { data: card } = await supabase.rpc('gtky_card', { p_profile: data.profile_id })
    setSaving(false)
    onSaved && onSaved(card || { ...payload })
  }
  return <EditModal qs={qs} form={form} set={set} saving={saving} err={err} onClose={onClose} onSave={save} />
}

// Birthday / sizes pills + the favorites list, shared with the profile page.
export function FavoritesDetails({ fav }) {
  const ps = useProfileSetup()
  const qs = ps.questions.filter(q => q.show !== false)
  const val = (k) => k.startsWith('c_') ? fav.extra?.[k] : fav[k]
  const pills = []
  qs.forEach(q => {
    if (q.key === 'birthday' && fav.birthday_month) pills.push(['birthday', `🎂 ${MONTHS[fav.birthday_month]} ${fav.birthday_day || ''}`.trim()])
    if (q.key === 'tshirt_size' && fav.tshirt_size) pills.push(['tee', `👕 ${q.label} ${fav.tshirt_size}`])
    if (q.key === 'hoodie_size' && fav.hoodie_size) pills.push(['hoodie', `🧥 ${q.label} ${fav.hoodie_size}`])
  })
  const rows = qs.filter(q => !['birthday', 'tshirt_size', 'hoodie_size'].includes(q.key) && val(q.key))
  return (
    <>
      {pills.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {pills.map(([k, t]) => <Pill key={k}>{t}</Pill>)}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {rows.map(q => (
          <div key={q.key} style={{ display: 'flex', gap: 8, fontSize: 13.5, lineHeight: 1.35 }}>
            <span style={{ flexShrink: 0 }}>{QUESTION_ICON[q.key] || '💬'}</span>
            <span>
              <span style={{ color: 'var(--ink-soft)' }}>{q.label}: </span>
              <span style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{val(q.key)}</span>
            </span>
          </div>
        ))}
      </div>
    </>
  )
}

function PersonCard({ person, fav, isMe }) {
  const color = person.color || hueFor(person.full_name || person.id)
  const initial = ((person.full_name || 'U').trim()[0] || 'U').toUpperCase()
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {person.avatar_url
          ? <img src={person.avatar_url} alt="" style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
          : <div style={{
              width: 44, height: 44, borderRadius: '50%', background: color, color: '#fff',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontWeight: 700, fontSize: 18, flexShrink: 0,
            }}>{initial}</div>}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
            {person.full_name || 'Unnamed'}
            {isMe && <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent)' }}>(you)</span>}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', textTransform: 'capitalize' }}>
            {(person.role || '').replace(/,/g, ', ') || '—'}
          </div>
        </div>
      </div>
      <FavoritesDetails fav={fav} />
    </div>
  )
}

function Pill({ children }) {
  return (
    <span style={{
      background: 'var(--accent-bg)', color: 'var(--accent)', fontWeight: 600,
      fontSize: 12, padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap',
    }}>{children}</span>
  )
}

function EditModal({ qs, form, set, saving, err, onClose, onSave }) {
  const days = Array.from({ length: 31 }, (_, i) => i + 1)
  const LONG = new Set(['hobbies', 'allergies_dietary', 'fun_fact'])
  return (
    <div className="modal-back" onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000,
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 24, overflowY: 'auto',
    }}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{
        background: 'var(--surface)', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)',
        width: '100%', maxWidth: 560, padding: 22,
      }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>My favorites</h2>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--ink-soft)' }}>
          Fill in whatever you like — every field is optional. Only you can edit your card.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px' }}>
          {qs.some(q => q.key === 'birthday') && <>
            <div className="field">
              <label>Birthday month</label>
              <select value={form.birthday_month} onChange={set('birthday_month')}>
                <option value="">—</option>
                {MONTHS.slice(1).map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Birthday day</label>
              <select value={form.birthday_day} onChange={set('birthday_day')}>
                <option value="">—</option>
                {days.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </>}
          {qs.filter(q => ['tshirt_size', 'hoodie_size'].includes(q.key)).map(q => (
            <div className="field" key={q.key}>
              <label>{q.label}</label>
              <select value={form[q.key] || ''} onChange={set(q.key)}>
                <option value="">—</option>
                {SIZES.map(sz => <option key={sz} value={sz}>{sz}</option>)}
              </select>
            </div>
          ))}
        </div>
        {qs.filter(q => !['birthday', 'tshirt_size', 'hoodie_size'].includes(q.key)).map(q => LONG.has(q.key) || q.key.startsWith('c_')
          ? <div className="field" key={q.key}><label>{q.label}</label><textarea value={form[q.key] || ''} onChange={set(q.key)} /></div>
          : <Text key={q.key} label={q.label} v={form[q.key] || ''} on={set(q.key)} />)}

        {err && <div style={{ color: 'var(--failed)', fontSize: 13, marginBottom: 10 }}>{err}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
          <button className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" onClick={onSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save my card'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Text({ label, v, on, ph }) {
  return (
    <div className="field">
      <label>{label}</label>
      <input value={v} onChange={on} placeholder={ph || ''} />
    </div>
  )
}
