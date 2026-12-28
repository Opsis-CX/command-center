import ProfileDetailsBulk from '../components/ProfileDetailsBulk'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, ROLES } from '../lib/permissions'
// Click-to-call (2026-10-15). useVoice() is null for people who can't place calls
// (agents/clients/CSRs), so the 📞 buttons simply don't render for them.
import { useVoice, CallButton } from '../lib/voice'

// Candidates book their mock call inside Command Center — the same place they do
// their certification. The email just points at the app; the onboarding shell
// drops them on the "Schedule my mock call" tab once they sign in.
const MOCK_CALL_SCHEDULE_PATH = '/mock-call'

async function sendHiringEmail(kind, to, data) {
  try {
    const { error } = await supabase.functions.invoke('send-hiring-email', { body: { kind, to, data } })
    if (error) console.error('email send failed:', error)
  } catch (e) { console.error('email send failed:', e) }
}

// Reasons shown when deactivating (removing) someone. Edit freely.
const DEACTIVATION_REASONS = ['Resigned', 'Terminated', 'Attendance / No-show', 'Performance', 'Contract ended', 'Ghosted / Abandoned', 'Other']

export default function PeopleTags() {
  const { appRole, user, isAdmin } = useAuth()
  const canEdit = can(appRole, 'people_and_tags.edit')
  const canDelete = can(appRole, 'people_and_tags.delete')   // admin only
  const [tags, setTags] = useState([])
  const [people, setPeople] = useState([])
  const [lastLoc, setLastLoc] = useState({})   // profile_id -> latest login_locations row (admins only)
  const [taggables, setTaggables] = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [newTagName, setNewTagName] = useState('')
  const [busyTag, setBusyTag] = useState(false)
  const [deletingTag, setDeletingTag] = useState(null)   // tag id being deleted
  // People filters (2026-11-06) — status defaults to Active; inactive is one click away.
  const [fSearch, setFSearch] = useState('')
  const [fStatus, setFStatus] = useState('active')   // 'active' | 'inactive' | 'all'
  const [fRole, setFRole] = useState('')             // role key or ''
  const [fTag, setFTag] = useState('')               // tag id, '__none' for untagged, or ''
  const [fFive9, setFFive9] = useState('')           // 'done' | 'todo' | ''
  const [fReason, setFReason] = useState('')         // inactive reason or ''
  const [deactivating, setDeactivating] = useState(null) // person id in the deactivate flow
  const [deactReason, setDeactReason] = useState('')
  const [activeBusy, setActiveBusy] = useState(null)     // person id currently saving active state
  // Five9 setup: which person's form is open, and its field values
  const [five9Open, setFive9Open] = useState(null)   // person id
  const [five9User, setFive9User] = useState('')
  const [five9Pass, setFive9Pass] = useState('')
  const [five9Busy, setFive9Busy] = useState(false)
  const [five9Msg, setFive9Msg] = useState('')
  // Set-password (admin only): overwrite a person's login password so an admin
  // can sign in as them. Backed by the admin-set-password Edge Function.
  const canSetPassword = appRole === 'admin'
  const [pwOpen, setPwOpen] = useState(null)   // person id
  const [pwValue, setPwValue] = useState('')
  const [pwShow, setPwShow] = useState(false)
  const [pwBusy, setPwBusy] = useState(false)
  const [pwMsg, setPwMsg] = useState('')       // { ok, text } or ''
  // Click-to-call: who can be called and whether they have a phone on file.
  // Comes from call_directory(), which never returns the number itself.
  // { [profileId]: hasPhone } — people missing here (clients, CSRs, inactive) get no button.
  const voice = useVoice()
  const [callable, setCallable] = useState({})
  useEffect(() => {
    if (!voice) return
    let active = true
    supabase.rpc('call_directory').then(({ data }) => {
      if (active) setCallable(Object.fromEntries((data || []).map(r => [r.profile_id, !!r.has_phone])))
    })
    return () => { active = false }
  }, [!!voice])
  useEffect(() => { load() }, [])
  async function load() {
    setLoading(true); setErr('')
    try {
      const [tagsRes, peopleRes, tgRes] = await Promise.all([
        supabase.from('tags').select('*').order('name'),
        supabase.from('profiles').select('id, full_name, email, color, is_active, inactive_reason, five9_username, five9_sent_at, role').is('client_id', null)
          .order('full_name'),
        supabase.from('taggables').select('*').eq('entity_type', 'profile'),
      ])
      if (tagsRes.error) throw tagsRes.error
      if (peopleRes.error) throw peopleRes.error
      if (tgRes.error) throw tgRes.error
      setTags(tagsRes.data || [])
      setPeople(peopleRes.data || [])
      setTaggables(tgRes.data || [])
      // Latest login location per person (RLS: admins only; others just get none).
      supabase.from('login_locations').select('profile_id, created_at, city, region, country, lat, lng')
        .order('created_at', { ascending: false }).limit(5000)
        .then(({ data }) => {
          const m = {}
          ;(data || []).forEach(r => { if (!m[r.profile_id]) m[r.profile_id] = r })
          setLastLoc(m)
        }, () => {})
    } catch (e) {
      setErr(e.message || 'Failed to load')
    } finally {
      setLoading(false)
    }
  }
  async function createTag() {
    if (!canEdit) return
    const name = newTagName.trim()
    if (!name) return
    setBusyTag(true); setErr('')
    try {
      const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
      const { error } = await supabase.from('tags').insert({ namespace: 'team', key, name })
      if (error) throw error
      setNewTagName('')
      await load()
    } catch (e) {
      setErr(e.message || 'Could not create tag')
    } finally {
      setBusyTag(false)
    }
  }
  // Admin-only. Deleting a tag also frees the people it's on. A tag that's still
  // assigned to certifications or Knowledge Base items is refused up front, so
  // those assignments are never silently removed — the admin clears them there
  // first. People-tag links (managed on this page) are cleaned up as part of it.
  async function deleteTag(tag) {
    if (!canDelete) return
    const peopleCount = taggables.filter(t => t.tag_id === tag.id).length

    // Refuse if the tag is still used by certifications or the knowledge base.
    let certCount = 0, kbCount = 0
    try {
      const [caRes, kfRes, kaRes] = await Promise.all([
        supabase.from('certification_assignments').select('id', { count: 'exact', head: true }).eq('tag_id', tag.id),
        supabase.from('kb_folder_tags').select('folder_id', { count: 'exact', head: true }).eq('tag_id', tag.id),
        supabase.from('kb_article_tags').select('article_id', { count: 'exact', head: true }).eq('tag_id', tag.id),
      ])
      certCount = caRes.count || 0
      kbCount = (kfRes.count || 0) + (kaRes.count || 0)
    } catch (_) { /* if a check can't run, fall through — the FK will still protect the delete */ }

    if (certCount > 0 || kbCount > 0) {
      const parts = []
      if (certCount) parts.push(`${certCount} certification${certCount === 1 ? '' : 's'}`)
      if (kbCount) parts.push(`${kbCount} Knowledge Base item${kbCount === 1 ? '' : 's'}`)
      setErr(`"${tag.name}" is still assigned to ${parts.join(' and ')}. Remove it there first, then delete the tag.`)
      return
    }

    if (!window.confirm(`Delete the tag "${tag.name}"?\n\nIt will be removed from ${peopleCount} ${peopleCount === 1 ? 'person' : 'people'}. This can't be undone.`)) return

    setDeletingTag(tag.id); setErr('')
    try {
      if (peopleCount > 0) {
        const { error: tgErr } = await supabase.from('taggables').delete().eq('tag_id', tag.id)
        if (tgErr) throw tgErr
      }
      const { error } = await supabase.from('tags').delete().eq('id', tag.id)
      if (error) throw error
      setTags(prev => prev.filter(t => t.id !== tag.id))
      setTaggables(prev => prev.filter(t => t.tag_id !== tag.id))
    } catch (e) {
      setErr(e.message || 'Could not delete tag')
      load()
    } finally {
      setDeletingTag(null)
    }
  }
  // Roles: a person can hold more than one (stored comma-separated in
  // profiles.role, e.g. "asc,marketing"). They get the UNION of permissions.
  const [roleBusy, setRoleBusy] = useState(null)     // person id currently saving
  const [rolePickerFor, setRolePickerFor] = useState(null) // person id whose picker is open
  const personRoles = (p) => String(p.role || 'agent').split(',').map(s => s.trim()).filter(Boolean)
  const roleLabel = (key) => (ROLES.find(r => r.key === key) || {}).label || key
  // Toggle one role on/off for a person and persist. Optimistic + rollback.
  async function toggleRole(person, key) {
    if (!canEdit) return
    const current = personRoles(person)
    let next = current.includes(key) ? current.filter(k => k !== key) : [...current, key]
    if (next.length === 0) next = ['agent']          // never leave someone with no role
    const roleStr = ROLES.map(r => r.key).filter(k => next.includes(k)).join(',')  // stable order
    const prev = people
    setPeople(ps => ps.map(p => p.id === person.id ? { ...p, role: roleStr } : p))
    setRoleBusy(person.id); setErr('')
    try {
      const { error } = await supabase.from('profiles').update({ role: roleStr }).eq('id', person.id)
      if (error) throw error
    } catch (e) {
      setPeople(prev)                                // roll back on failure
      setErr(e.message || 'Could not update roles')
    } finally {
      setRoleBusy(null)
    }
  }

  // Deactivate ("remove") a person with a reason, or bring them back. Soft — the
  // profile and all their history stay; they just drop out of active views.
  async function setActive(personId, active, reason) {
    if (!canEdit) return
    const prev = people
    const patch = active
      ? { is_active: true, inactive_reason: null, deactivated_at: null, deactivated_by: null }
      : { is_active: false, inactive_reason: reason || null, deactivated_at: new Date().toISOString(), deactivated_by: user?.id || null }
    setPeople(ps => ps.map(p => p.id === personId ? { ...p, ...patch } : p))
    setActiveBusy(personId); setErr('')
    try {
      const { error } = await supabase.from('profiles').update(patch).eq('id', personId)
      if (error) throw error
      setDeactivating(null); setDeactReason('')
    } catch (e) {
      setPeople(prev)
      setErr(e.message || 'Could not update this person')
    } finally { setActiveBusy(null) }
  }

  function personHasTag(personId, tagId) {
    return taggables.some(t => t.entity_id === personId && t.tag_id === tagId)
  }
  async function toggleTag(personId, tagId) {
    if (!canEdit) return
    const existing = taggables.find(t => t.entity_id === personId && t.tag_id === tagId)
    const tg = tags.find(t => t.id === tagId)
    // INACTIVE and BANNED always need a reason (kept in a log). The database refuses them without one.
    if (tg && (tg.key === 'inactive' || tg.key === 'banned')) {
      const word = tg.name
      const reason = window.prompt(existing ? `Why are you removing the ${word} tag? (optional)` : `Why is this person being tagged ${word}? A reason is required.`)
      if (reason === null) return
      if (!existing && !reason.trim()) { setErr(`A reason is required to add the ${word} tag.`); return }
      try {
        const { error } = existing
          ? await supabase.rpc('remove_restricted_tag', { p_profile: personId, p_key: tg.key, p_reason: reason.trim() })
          : await supabase.rpc('add_restricted_tag', { p_profile: personId, p_key: tg.key, p_reason: reason.trim() })
        if (error) throw error
      } catch (e) { setErr(e.message || 'Could not update tag') }
      load()
      return
    }
    try {
      if (existing) {
        setTaggables(prev => prev.filter(t => t.id !== existing.id))
        const { error } = await supabase.from('taggables').delete().eq('id', existing.id)
        if (error) throw error
      } else {
        const { data, error } = await supabase.from('taggables')
          .insert({ tag_id: tagId, entity_type: 'profile', entity_id: personId })
          .select().single()
        if (error) throw error
        setTaggables(prev => [...prev, data])
      }
    } catch (e) {
      setErr(e.message || 'Could not update tag')
      load()
    }
  }
  // Send Five9 credentials to a person, then clear the temp password from the
  // database (it's single-use — they reset on first login) and advance their
  // hiring record to the mock-call stage.
  function openFive9(person) {
    setFive9Open(person.id)
    setFive9User(person.five9_username || '')
    setFive9Pass('')
    setFive9Msg('')
  }
  async function sendFive9(person) {
    if (!canEdit) return
    if (!five9User.trim() || !five9Pass.trim()) { setFive9Msg('Enter both a username and a temporary password.'); return }
    setFive9Busy(true); setFive9Msg('')
    try {
      // Save the username only. The temporary password goes straight into the
      // email below and is never stored.
      await supabase.from('profiles').update({
        five9_username: five9User.trim(),
        five9_sent_at: new Date().toISOString(),
      }).eq('id', person.id)

      // find their hiring record (matched by email) so we can advance it below
      const { data: apps } = await supabase.from('hiring_applications')
        .select('id, status').eq('email', person.email).order('created_at', { ascending: false }).limit(1)
      const app = apps && apps[0]
      // They already have a Command Center login by this point, so the email
      // sends them into the app rather than to a standalone page.
      const scheduleLink = `${window.location.origin}${MOCK_CALL_SCHEDULE_PATH}`

      // email the agent their credentials + scheduling link
      await sendHiringEmail('five9_credentials', person.email, {
        name: person.full_name,
        username: five9User.trim(),
        tempPassword: five9Pass.trim(),
        scheduleLink,
      })

      // advance their hiring record to mock-call requested
      if (app) {
        await supabase.from('hiring_applications').update({ status: 'mock_requested' }).eq('id', app.id)
        await supabase.from('hiring_stage_events').insert({
          application_id: app.id, from_status: app.status, to_status: 'mock_requested',
          note: 'Five9 credentials sent; mock call requested',
        })
      }

      setFive9Msg('✓ Credentials sent. The temporary password was cleared from the database.')
      setFive9Pass('')
      await load()
    } catch (e) {
      setFive9Msg(e.message || 'Could not send credentials.')
    } finally {
      setFive9Busy(false)
    }
  }
  // ---- Set password (admin only) ----------------------------------------
  function openPw(person) {
    setPwOpen(person.id)
    setPwValue('')
    setPwShow(false)
    setPwMsg('')
  }
  function genPassword() {
    // Readable-but-strong: 16 chars from a no-ambiguous-characters alphabet.
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%'
    const buf = new Uint32Array(16)
    crypto.getRandomValues(buf)
    setPwValue(Array.from(buf, n => abc[n % abc.length]).join(''))
    setPwShow(true)
  }
  async function setPassword(person) {
    if (!canSetPassword) return
    if (!pwValue || pwValue.length < 8) { setPwMsg({ ok: false, text: 'Password must be at least 8 characters.' }); return }
    setPwBusy(true); setPwMsg('')
    try {
      const { data, error } = await supabase.functions.invoke('admin-set-password', {
        body: { userId: person.id, email: person.email, password: pwValue },
      })
      if (error) {
        // Surface the function's own error message when present.
        let detail = ''
        try { detail = (await error.context?.json())?.error } catch { /* ignore */ }
        throw new Error(detail || error.message)
      }
      if (data?.error) throw new Error(data.error)
      setPwMsg({ ok: true, text: `Password set. Log in as ${person.email} in a private/incognito window using the password above. This replaced their old password.` })
    } catch (e) {
      setPwMsg({ ok: false, text: e.message || 'Could not set the password.' })
    } finally {
      setPwBusy(false)
    }
  }
  const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()
  // ---- People filters ----
  const filterStyle = { fontSize: 12.5, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', background: 'var(--canvas)', color: 'var(--ink)' }
  const activeCount = people.filter(x => x.is_active).length
  const reasonOptions = [...new Set(people.filter(x => !x.is_active).map(x => x.inactive_reason || 'No reason given'))].sort()
  const tagIdsFor = (pid) => taggables.filter(t => t.entity_id === pid).map(t => String(t.tag_id))
  const q = fSearch.trim().toLowerCase()
  const visiblePeople = people.filter(p => {
    if (fStatus === 'active' && !p.is_active) return false
    if (fStatus === 'inactive' && p.is_active) return false
    if (fReason && (p.is_active || (p.inactive_reason || 'No reason given') !== fReason)) return false
    if (q && !`${p.full_name || ''} ${p.email || ''}`.toLowerCase().includes(q)) return false
    if (fRole && !personRoles(p).includes(fRole)) return false
    if (fTag) {
      const ids = tagIdsFor(p.id)
      if (fTag === '__none' ? ids.length > 0 : !ids.includes(fTag)) return false
    }
    if (fFive9 === 'done' && !p.five9_sent_at) return false
    if (fFive9 === 'todo' && p.five9_sent_at) return false
    return true
  })
  const filtersOn = !!(q || fStatus !== 'active' || fRole || fTag || fFive9 || fReason)

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">People &amp; tags</h1>
        <p className="page-sub">Create tags, then tag people. Certifications assigned to a tag reach everyone who has it.</p>
      </div>
      {!canEdit && (
        <div className="card" style={{ background: 'var(--accent-bg, rgba(0,119,182,.06))', border: '1px solid var(--line)', marginBottom: 16, padding: '10px 14px', fontSize: 13 }}>
          👁 You have view-only access to this page.
        </div>
      )}
      {err && (
        <div className="card" style={{ borderColor: 'var(--failed)', marginBottom: 16 }}>
          <b style={{ color: 'var(--failed)' }}>Something went wrong.</b>
          <p className="page-sub" style={{ marginTop: 6 }}>{err}</p>
        </div>
      )}
      {loading ? <p className="page-sub">Loading…</p> : (
        <>
          {isAdmin && <ProfileDetailsBulk />}
          <div className="card" style={{ marginBottom: 20 }}>
            <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 600 }}>Tags</h3>
            <p className="page-sub" style={{ marginBottom: 14 }}>
              These are the groups you assign certifications to.{canDelete ? ' Click the × on a tag to delete it (admins only).' : ''}
            </p>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <input
                value={newTagName}
                onChange={e => setNewTagName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') createTag() }}
                placeholder="New tag name, e.g. GarageCo Setter"
                style={{ flex: 1, padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', fontSize: 14, fontFamily: 'inherit', outline: 'none' }}
              />
              <button className="btn btn-primary" onClick={createTag} disabled={busyTag}>
                {busyTag ? 'Adding…' : 'Add tag'}
              </button>
            </div>
            {tags.length === 0 ? (
              <p className="page-sub">No tags yet. Add your first one above.</p>
            ) : (
              <div className="tag-picker">
                {tags.map(t => (
                  <span key={t.id} className={'tag-opt on' + (t.key === 'inactive' ? ' tag-red' : t.key === 'banned' ? ' tag-black' : '')}
                    style={{ cursor: 'default', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {t.name}
                    {canDelete && (
                      <button type="button" onClick={() => deleteTag(t)} disabled={deletingTag === t.id}
                        title={`Delete "${t.name}"`} aria-label={`Delete ${t.name}`}
                        style={{ border: 0, background: 'transparent', color: 'inherit', cursor: deletingTag === t.id ? 'default' : 'pointer', fontSize: 15, lineHeight: 1, padding: '0 0 0 2px', opacity: deletingTag === t.id ? 0.4 : 0.65 }}>
                        {deletingTag === t.id ? '…' : '×'}
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 600 }}>People</h3>
                <p className="page-sub" style={{ margin: 0 }}>Click a tag under each person to add or remove it.{voice ? ' Click 📞 to call someone.' : ''}</p>
              </div>
              <span style={{ fontSize: 12.5, color: 'var(--ink-soft)', flex: 'none' }}>
                Showing {visiblePeople.length} of {people.length}
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 }}>
              <input type="search" value={fSearch} onChange={e => setFSearch(e.target.value)} placeholder="Search name or email…"
                style={{ ...filterStyle, flex: '1 1 200px', minWidth: 180 }} />
              <div style={{ display: 'inline-flex', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', overflow: 'hidden', flex: 'none' }}>
                {[['active', `Active (${activeCount})`], ['inactive', `Inactive (${people.length - activeCount})`], ['all', 'All']].map(([k, label]) => (
                  <button key={k} type="button" onClick={() => { setFStatus(k); if (k === 'active') setFReason('') }}
                    style={{ fontSize: 12.5, padding: '6px 10px', border: 'none', fontFamily: 'inherit', cursor: 'pointer',
                      background: fStatus === k ? 'var(--accent)' : 'var(--canvas)', color: fStatus === k ? '#fff' : 'var(--ink)', fontWeight: fStatus === k ? 600 : 400 }}>
                    {label}
                  </button>
                ))}
              </div>
              {fStatus !== 'active' && reasonOptions.length > 0 && (
                <select value={fReason} onChange={e => setFReason(e.target.value)} style={filterStyle}>
                  <option value="">Any reason</option>
                  {reasonOptions.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              )}
              <select value={fRole} onChange={e => setFRole(e.target.value)} style={filterStyle}>
                <option value="">All roles</option>
                {ROLES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
              <select value={fTag} onChange={e => setFTag(e.target.value)} style={filterStyle}>
                <option value="">All tags</option>
                <option value="__none">No tags</option>
                {tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <select value={fFive9} onChange={e => setFFive9(e.target.value)} style={filterStyle}>
                <option value="">Five9: any</option>
                <option value="done">Five9 set up</option>
                <option value="todo">Five9 not set up</option>
              </select>
              {filtersOn && (
                <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }}
                  onClick={() => { setFSearch(''); setFStatus('active'); setFRole(''); setFTag(''); setFFive9(''); setFReason('') }}>
                  Clear filters
                </button>
              )}
            </div>
            {visiblePeople.length === 0 ? (
              <p className="page-sub">No people match these filters.</p>
            ) : visiblePeople.map(p => (
              <div key={p.id} style={{ padding: '14px 0', borderBottom: '1px solid var(--line-soft)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                  <span style={{ width: 30, height: 30, borderRadius: '50%', background: p.color || 'var(--blue)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700, flex: 'none' }}>
                    {initials(p.full_name)}
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>
                      {p.full_name}
                      {!p.is_active && <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 700, color: 'var(--ink-soft)', background: 'var(--line-soft)', padding: '1px 7px', borderRadius: 999 }}>Inactive{p.inactive_reason ? ' · ' + p.inactive_reason : ''}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{p.email}</div>
                    {lastLoc[p.id] && (() => { const L = lastLoc[p.id]; return (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 2 }}>
                        📍 Last login:{' '}
                        <a href={`https://www.google.com/maps?q=${L.lat},${L.lng}`} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
                          {[L.city, L.region, L.country !== 'US' ? L.country : null].filter(Boolean).join(', ') || `${Number(L.lat).toFixed(3)}, ${Number(L.lng).toFixed(3)}`}
                        </a>
                        {' · '}{new Date(L.created_at).toLocaleDateString()}
                        {L.country && L.country !== 'US' && <span style={{ marginLeft: 6, color: 'light-dark(#B91C1C, #e86464)', fontWeight: 700 }}>⚠ Outside U.S.</span>}
                      </div>
                    ) })()}
                  </div>
                  {p.id in callable && p.id !== user?.id && (
                    <CallButton profileId={p.id} name={p.full_name} hasPhone={callable[p.id]} style={{ flex: 'none' }} />
                  )}
                  <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }}
                    onClick={() => five9Open === p.id ? setFive9Open(null) : openFive9(p)}>
                    {p.five9_sent_at ? 'Five9 ✓' : 'Five9 setup'}
                  </button>
                  {canSetPassword && (
                    <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5, flex: 'none' }}
                      title="Set this person's login password so you can sign in as them"
                      onClick={() => pwOpen === p.id ? setPwOpen(null) : openPw(p)}>
                      🔑 Set password
                    </button>
                  )}
                  {canEdit ? (
                    <div style={{ position: 'relative', flex: 'none' }}>
                      <button type="button" onClick={() => setRolePickerFor(rolePickerFor === p.id ? null : p.id)}
                        disabled={roleBusy === p.id} title="Permission roles — a person can have more than one"
                        style={{ fontSize: 12.5, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', background: 'var(--canvas)', color: 'var(--ink)', cursor: 'pointer', maxWidth: 230, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{personRoles(p).map(roleLabel).join(', ')}</span>
                        <span style={{ color: 'var(--ink-soft)', flex: 'none' }}>▾</span>
                      </button>
                      {rolePickerFor === p.id && (
                        <>
                          <div onClick={() => setRolePickerFor(null)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                          <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 4px)', zIndex: 41, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.15)', padding: 6, minWidth: 210 }}>
                            <div style={{ fontSize: 11, color: 'var(--ink-soft)', padding: '4px 8px 6px' }}>Select one or more roles</div>
                            {ROLES.map(r => {
                              const on = personRoles(p).includes(r.key)
                              return (
                                <label key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, cursor: 'pointer', fontSize: 13, background: on ? 'var(--accent-bg, rgba(0,119,182,.06))' : 'transparent' }}>
                                  <input type="checkbox" checked={on} disabled={roleBusy === p.id} onChange={() => toggleRole(p, r.key)} style={{ flex: 'none' }} />
                                  {r.label}
                                </label>
                              )
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--ink-soft)', flex: 'none' }}>
                      {personRoles(p).map(roleLabel).join(', ')}
                    </span>
                  )}
                  {canEdit && (p.is_active ? (
                    <button type="button" className="btn btn-ghost"
                      style={{ fontSize: 12.5, color: 'var(--failed)', flex: 'none' }}
                      disabled={activeBusy === p.id}
                      onClick={() => { setDeactivating(deactivating === p.id ? null : p.id); setDeactReason('') }}>
                      Deactivate
                    </button>
                  ) : (
                    <button type="button" className="btn btn-ghost"
                      style={{ fontSize: 12.5, flex: 'none' }}
                      disabled={activeBusy === p.id}
                      onClick={() => setActive(p.id, true)}>
                      {activeBusy === p.id ? 'Reactivating…' : 'Reactivate'}
                    </button>
                  ))}
                </div>

                {deactivating === p.id && canEdit && (
                  <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 8, padding: 14, margin: '4px 0 12px' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Deactivate {p.full_name}?</div>
                    <p style={{ fontSize: 12, color: 'var(--ink-soft)', margin: '0 0 12px', lineHeight: 1.5 }}>
                      They’ll be removed from active lists (schedule, scorecards, etc.) but their history is kept. You can reactivate them anytime.
                    </p>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <select value={deactReason} onChange={e => setDeactReason(e.target.value)}
                        style={{ fontSize: 13, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)' }}>
                        <option value="">Reason for removal…</option>
                        {DEACTIVATION_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                      <button className="btn btn-primary" style={{ background: 'var(--failed)' }}
                        disabled={!deactReason || activeBusy === p.id}
                        onClick={() => setActive(p.id, false, deactReason)}>
                        {activeBusy === p.id ? 'Removing…' : 'Deactivate'}
                      </button>
                      <button className="btn btn-ghost" onClick={() => { setDeactivating(null); setDeactReason('') }}>Cancel</button>
                    </div>
                  </div>
                )}

                {pwOpen === p.id && canSetPassword && (
                  <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 8, padding: 14, margin: '4px 0 12px' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Set login password for {p.full_name}</div>
                    <p style={{ fontSize: 12, color: 'var(--ink-soft)', margin: '0 0 12px', lineHeight: 1.5 }}>
                      This sets a new password on <b>{p.email}</b> so you can sign in as them (use a private/incognito window so it doesn't sign you out here).
                      <b> It replaces their current password</b> — if they log in themselves, they'll need to reset it. Their history and role are unchanged.
                    </p>
                    <div style={{ display: 'grid', gap: 10, maxWidth: 420 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <input value={pwValue} onChange={e => setPwValue(e.target.value)} type={pwShow ? 'text' : 'password'}
                          placeholder="New password (min 8 characters)" autoComplete="new-password"
                          style={{ flex: 1, padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }} />
                        <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5, flex: 'none' }} onClick={() => setPwShow(s => !s)}>
                          {pwShow ? 'Hide' : 'Show'}
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={genPassword}>Generate strong password</button>
                        {pwValue && <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }}
                          onClick={() => { navigator.clipboard?.writeText(pwValue); setPwMsg({ ok: true, text: 'Password copied to clipboard.' }) }}>Copy</button>}
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <button className="btn btn-primary" onClick={() => setPassword(p)} disabled={pwBusy || pwValue.length < 8}>
                          {pwBusy ? 'Setting…' : 'Set password'}
                        </button>
                        <button className="btn btn-ghost" onClick={() => setPwOpen(null)}>Cancel</button>
                      </div>
                      {pwMsg && <div style={{ fontSize: 12.5, color: pwMsg.ok ? '#16A34A' : 'var(--failed)', lineHeight: 1.5 }}>{pwMsg.ok ? '✓ ' : ''}{pwMsg.text}</div>}
                    </div>
                  </div>
                )}

                {five9Open === p.id && (
                  <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 8, padding: 14, margin: '4px 0 12px' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Send Five9 login to {p.full_name}</div>
                    <p style={{ fontSize: 12, color: 'var(--ink-soft)', margin: '0 0 12px', lineHeight: 1.5 }}>
                      Enter the temporary Five9 username and password. We'll email them to {p.email}, ask them to reset the password on first login, and include the link to their mock call steps. The temporary password is cleared from the database right after sending.
                    </p>
                    <div style={{ display: 'grid', gap: 10, maxWidth: 360 }}>
                      <input value={five9User} onChange={e => setFive9User(e.target.value)} placeholder="Five9 username"
                        style={{ padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }} />
                      <input value={five9Pass} onChange={e => setFive9Pass(e.target.value)} placeholder="Temporary password"
                        style={{ padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }} />
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <button className="btn btn-primary" onClick={() => sendFive9(p)} disabled={five9Busy}>
                          {five9Busy ? 'Sending…' : 'Send credentials'}
                        </button>
                        <button className="btn btn-ghost" onClick={() => setFive9Open(null)}>Cancel</button>
                      </div>
                      {five9Msg && <div style={{ fontSize: 12.5, color: five9Msg.startsWith('✓') ? '#16A34A' : 'var(--failed)' }}>{five9Msg}</div>}
                    </div>
                  </div>
                )}

                {tags.length === 0 ? (
                  <div className="page-sub" style={{ fontSize: 12.5 }}>Create tags above first.</div>
                ) : (
                  <div className="tag-picker">
                    {tags.map(t => (
                      <button type="button" key={t.id}
                        className={'tag-opt' + (personHasTag(p.id, t.id) ? ' on' : '') + (t.key === 'inactive' ? ' tag-red' : t.key === 'banned' ? ' tag-black' : '')}
                        onClick={() => toggleTag(p.id, t.id)}>
                        {t.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
