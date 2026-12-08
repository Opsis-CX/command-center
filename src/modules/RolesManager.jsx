import React, { useEffect, useMemo, useState, useCallback } from 'react'
import PersonAccess from './PersonAccess'
import AccessFence from './AccessFence'
import Pools from './Pools'
import AccountTags from './AccountTags'
import { supabase } from '../lib/supabase'
import { hasPerm, loadPermissions, permScope, isAccessOwner } from '../lib/permissions'
import { useAuth } from '../lib/auth'
import { useTerms } from '../lib/terms'
import { useHiddenTabs, splitCatalog } from '../lib/hiddenTabs'
import { NEW_PAGE_PERMS } from '../components/Sidebar'

// 12/8 (Brittney): the box that makes a tab show up = the first key the sidebar checks for that tab.
const OPENS = Object.fromEntries(Object.entries(NEW_PAGE_PERMS).map(([path, k]) => [[].concat(k)[0], path]))

// ============================================================
// ROLES & PERMISSIONS — self-service (2026-10-29)
// Unlimited, renameable roles. Five9-style grid: one row per module, one checkbox per
// action. Owner is the only protected role. Everything is enforced by the database
// (access_roles / access_role_permissions RLS + safety triggers) — this screen just edits.
// ============================================================

const ACTIONS = [
  ['view', 'View'], ['create', 'Create'], ['edit', 'Edit'], ['delete', 'Delete'],
  ['approve', 'Approve'], ['export', 'Export'], ['manage', 'Manage'],
]
const ICONS = ['👤', '🛡️', '🧭', '🎧', '📊', '🧑‍🏫', '🧲', '💼', '🛠️', '⭐', '🧪', '📞']
const COLORS = ['#0F766E', '#2563EB', '#7C3AED', '#DB2777', '#EA580C', '#16A34A', '#B45309', '#475569']

const CSS = `
.rm { display: grid; grid-template-columns: 300px 1fr; gap: 16px; align-items: start; }
@media (max-width: 900px) { .rm { grid-template-columns: 1fr; } }
.rm-list { padding: 0; overflow: hidden; }
.rm-list-head { padding: 12px; border-bottom: 1px solid var(--line); display: grid; gap: 8px; }
.rm-search { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px; font: inherit; font-size: 13.5px; background: var(--surface); color: var(--ink); }
.rm-role { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 0; border-bottom: 1px solid var(--line); background: transparent; padding: 11px 12px; cursor: pointer; font-family: inherit; color: var(--ink); }
.rm-role:hover { background: var(--canvas); }
.rm-role.on { background: var(--accent-bg, rgba(0,119,182,.08)); box-shadow: inset 3px 0 0 var(--accent); }
.rm-dot { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; font-size: 16px; flex: none; }
.rm-badge { font-size: 10.5px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: var(--canvas); color: var(--ink-soft); }
.rm-grid { width: 100%; border-collapse: collapse; font-size: 13px; }
.rm-grid th { text-align: center; font-size: 11.5px; font-weight: 700; color: var(--ink-soft); padding: 8px 4px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--surface); z-index: 1; }
.rm-grid th:first-child { text-align: left; padding-left: 14px; }
.rm-grid td { text-align: center; padding: 7px 4px; border-bottom: 1px solid var(--line); }
.rm-grid td:first-child { text-align: left; padding-left: 14px; font-weight: 600; }
.rm-grid tr.grp td { background: var(--canvas); font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--ink-soft); padding: 8px 14px; }
.rm-grid tr:hover td:not(.na) { background: rgba(0,119,182,.03); }
.rm-grid tr.sub-head td { border-bottom: 0; padding-top: 12px; padding-bottom: 4px; }
.rm-grid tr.sub-head td { font-weight: 700; }
.rm-grid tr.sub-head td:last-child { text-align: right; width: 70px; padding-right: 14px; }
.rm-grid tr.sub-item td { text-align: left; padding: 5px 14px 5px 30px; border-bottom: 0; font-weight: 400; }
.rm-grid tr.sub-item.last td { border-bottom: 1px solid var(--line); padding-bottom: 12px; }
.rm-grid tr.sub-item label { display: grid; grid-template-columns: 17px 1fr auto; align-items: start; gap: 10px; font-size: 13px; line-height: 1.35; }
.rm-grid tr.sub-item .rm-cb { margin: 1px 0 0; }
.rm-cb { width: 17px; height: 17px; accent-color: var(--accent); cursor: pointer; }
.rm-cb:disabled { cursor: not-allowed; }
.rm-na { color: var(--line); }
.rm-row-all { border: 0; background: transparent; color: var(--accent); font-size: 11.5px; font-weight: 700; cursor: pointer; font-family: inherit; padding: 2px 4px; }
.rm-admin { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 6px 16px; padding: 10px 14px; }
.rm-admin label { display: flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer; }
.rm-swatch { width: 22px; height: 22px; border-radius: 6px; border: 2px solid transparent; cursor: pointer; padding: 0; }
.rm-swatch.on { border-color: var(--ink); }
.rm-icon { width: 32px; height: 32px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); cursor: pointer; font-size: 16px; padding: 0; }
.rm-icon.on { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(0,119,182,.2); }
.rm-msg { padding: 9px 12px; border-radius: 9px; font-size: 13px; margin-bottom: 12px; }
.rm-msg.ok { background: #ECFDF5; color: #047857; }
.rm-msg.err { background: #FEF2F2; color: #B91C1C; }
.rm-lvdot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-left: 4px; vertical-align: middle; }
.rm-chip { display: inline-block; font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--canvas); color: var(--ink); margin: 2px 4px 2px 0; }
`

// ---------- Access levels (2026-10-30): the ceiling on everyone's authority ----------
const LEVEL_RANK = { user: 1, manager: 2, administrator: 3, owner: 4 }
const LEVEL_LABEL = { user: 'User', manager: 'Manager', administrator: 'Administrator', owner: 'Owner' }
const LEVEL_STYLE = { user: ['#EFF6FF', '#1D4ED8'], manager: ['#ECFDF5', '#047857'], administrator: ['#F5F3FF', '#6D28D9'], owner: ['#FFFBEB', '#B45309'] }
const rankOf = (l) => LEVEL_RANK[l] || 1
function LevelBadge({ level, suffix = '', title }) {
  const [bg, fg] = LEVEL_STYLE[level] || LEVEL_STYLE.user
  return <span className="rm-badge" title={title} style={{ background: bg, color: fg }}>{LEVEL_LABEL[level] || 'User'}{suffix}</span>
}
// Highest level any checkbox in a role needs.
function roleLevelOf(role, keys, catByKey) {
  if (role?.is_owner) return 'owner'
  let lv = 'user'
  for (const k of keys) { const m = catByKey[k]?.min_level || 'user'; if (rankOf(m) > rankOf(lv)) lv = m }
  return lv
}

function RolesTab({ initialRoleId = null }) {
  const [catalogAll, setCatalog] = useState([])
  const hiddenTabsInfo = useHiddenTabs()   // 12/7: boxes for tabs that are off / hidden aren't shown
  const { visible: catalog, hiddenTabs } = useMemo(() => splitCatalog(catalogAll, hiddenTabsInfo), [catalogAll, hiddenTabsInfo])
  const [roles, setRoles] = useState([])
  const [grants, setGrants] = useState([])          // { role_id, perm_key }
  const [assigns, setAssigns] = useState([])        // access_assignments
  const [people, setPeople] = useState({})          // id → name
  const [projects, setProjects] = useState({})      // id → name
  const [clients, setClients] = useState({})        // id → name
  const [selId, setSelId] = useState(null)          // role id or 'new'
  const [draft, setDraft] = useState(null)
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState(null)              // { kind: 'ok'|'err', text }
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const canEdit = hasPerm('admin.roles')
  const [archived, setArchived] = useState([])        // archived roles (can be restored)
  const [showArchived, setShowArchived] = useState(false)
  const [delegation, setDelegation] = useState([])    // { role_id, assignable_role_id }
  const [levels, setLevels] = useState({})            // profile_id → level
  const [handRaw, setHandRaw] = useState({ adds: [], labels: {} })   // 12/3: people whose access is set by hand

  const load = useCallback(async () => {
    const [c, r, g, a, p, pr, cl] = await Promise.all([
      supabase.from('perm_catalog').select('*').order('sort'),
      supabase.from('access_roles').select('*').is('archived_at', null).order('sort').order('name'),
      supabase.from('access_role_permissions').select('role_id, perm_key'),
      supabase.from('access_assignments').select('*'),
      supabase.from('profiles').select('id, full_name').eq('is_active', true),
      supabase.from('projects').select('id, name'),
      supabase.from('clients').select('id, name'),
    ])
    setCatalog(c.data || []); setRoles(r.data || []); setGrants(g.data || []); setAssigns(a.data || [])
    const [ar, dl, lv] = await Promise.all([
      supabase.from('access_roles').select('*').not('archived_at', 'is', null).order('archived_at', { ascending: false }),
      supabase.from('access_role_delegation').select('*'),
      supabase.from('access_levels').select('profile_id, level'),
    ])
    setArchived(ar.data || []); setDelegation(dl.data || [])
    setLevels(Object.fromEntries((lv.data || []).map(x => [x.profile_id, x.level])))
    setPeople(Object.fromEntries((p.data || []).map(x => [x.id, x.full_name])))
    setProjects(Object.fromEntries((pr.data || []).map(x => [x.id, x.name])))
    setClients(Object.fromEntries((cl.data || []).map(x => [x.id, x.name])))
    const [ov, ls] = await Promise.all([
      supabase.from('access_overrides').select('profile_id').eq('effect', 'add'),
      supabase.from('access_person_settings').select('profile_id, access_label'),
    ])
    setHandRaw({ adds: [...new Set((ov.data || []).map(x => x.profile_id))], labels: Object.fromEntries((ls.data || []).map(x => [x.profile_id, x.access_label])) })
    setLoading(false)
    return r.data || []
  }, [])
  useEffect(() => { load().then(rs => { if (rs.length && !selId) setSelId(initialRoleId && rs.some(r => r.id === initialRoleId) ? initialRoleId : rs[0].id) }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const catByKey = useMemo(() => Object.fromEntries(catalog.map(c => [c.key, c])), [catalog])
  const handPeople = handRaw.adds.filter(pid => !assigns.some(a => a.profile_id === pid) && people[pid])
    .map(pid => ({ id: pid, name: people[pid], label: handRaw.labels[pid] })).sort((a, b) => a.name.localeCompare(b.name))
  const permsOf = useCallback((roleId) => new Set(grants.filter(g => g.role_id === roleId).map(g => g.perm_key)), [grants])
  const peopleOf = (roleId) => assigns.filter(a => a.role_id === roleId)

  // open a role into the editor
  useEffect(() => {
    if (selId === 'new') return
    const r = roles.find(x => x.id === selId)
    if (r) setDraft({ id: r.id, name: r.name, description: r.description || '', icon: r.icon || '👤', color: r.color || '#0F766E', is_owner: r.is_owner, is_starter: r.is_starter, perms: permsOf(r.id) })
  }, [selId, roles, permsOf])

  const original = useMemo(() => {
    if (!draft || draft.id === null) return null
    const r = roles.find(x => x.id === draft.id)
    return r ? { name: r.name, description: r.description || '', icon: r.icon || '👤', color: r.color || '#0F766E', perms: permsOf(r.id) } : null
  }, [draft, roles, permsOf])
  const dirty = !!draft && (draft.id === null || !original || draft.name !== original.name || draft.description !== original.description
    || draft.icon !== original.icon || draft.color !== original.color || draft.perms.size !== original.perms.size || [...draft.perms].some(k => !original.perms.has(k)))

  // group the catalog: group → module → { label, cells: { action → key }, items }
  const groups = useMemo(() => {
    const out = []
    for (const c of catalog) {
      let g = out.find(x => x.name === c.module_group)
      if (!g) { g = { name: c.module_group, modules: [] }; out.push(g) }
      let m = g.modules.find(x => x.module === c.module)
      if (!m) { m = { module: c.module, label: c.module_label, cells: {}, items: [] }; g.modules.push(m) }
      // a module whose checkboxes don't fit the grid (action-style permissions, or two sharing a
      // column) is shown as a labeled list instead, so none get hidden (2026-11-05)
      if (c.action === 'special' || m.cells[c.action]) m.list = true
      m.cells[c.action] = c; m.items.push(c)
    }
    return out
  }, [catalog])

  const locked = !canEdit || draft?.is_owner
  // 12/8 (Brittney): each section opens and closes like the sidebar groups. Starts closed; remembered on this device.
  const [openMods, setOpenMods] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('rm_open_mods') || '[]')) } catch { return new Set() } })
  const saveOpen = (next) => { try { localStorage.setItem('rm_open_mods', JSON.stringify([...next])) } catch { /* ignore */ } return next }
  const flipMod = (id) => setOpenMods(o => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return saveOpen(n) })
  const setAllMods = (ids, on) => setOpenMods(o => { const n = new Set(o); ids.forEach(id => on ? n.add(id) : n.delete(id)); return saveOpen(n) })
  const has = (k) => draft?.is_owner || draft?.perms.has(k)
  const toggle = (k) => { if (locked) return; setDraft(d => { const p = new Set(d.perms); p.has(k) ? p.delete(k) : p.add(k); return { ...d, perms: p } }) }
  const setMany = (keys, on) => { if (locked) return; setDraft(d => { const p = new Set(d.perms); keys.forEach(k => on ? p.add(k) : p.delete(k)); return { ...d, perms: p } }) }

  function newRole(from) {
    if (!canEdit) return
    if (dirty && !confirmLeave()) return
    setSelId('new'); setMsg(null)
    setDraft({ id: null, name: from ? `${from.name} (copy)` : 'New role', description: from ? from.description : '', icon: from ? from.icon : '👤',
      color: from ? from.color : '#2563EB', is_owner: false, is_starter: false, perms: from ? new Set(from.is_owner ? catalog.map(c => c.key) : from.perms) : new Set() })
  }
  function pick(id) {
    if (id === selId) return
    if (dirty && !confirmLeave()) return
    setMsg(null); setSelId(id)
  }
  const [leaveAsk, setLeaveAsk] = useState(false)
  function confirmLeave() { if (leaveAsk) { setLeaveAsk(false); return true } setLeaveAsk(true); setMsg({ kind: 'err', text: 'You have unsaved changes — save them, or click again to discard.' }); return false }

  async function save() {
    if (!draft || !canEdit) return
    const name = draft.name.trim()
    if (!name) return setMsg({ kind: 'err', text: 'Give the role a name.' })
    if (roles.some(r => r.id !== draft.id && r.name.toLowerCase() === name.toLowerCase())) return setMsg({ kind: 'err', text: `There's already a role called “${name}”.` })
    setSaving(true); setMsg(null)
    try {
      let id = draft.id
      const fields = { name, description: draft.description.trim() || null, icon: draft.icon, color: draft.color }
      if (!id) {
        const { data, error } = await supabase.from('access_roles').insert({ ...fields, sort: 100 }).select().single()
        if (error) throw error
        id = data.id
      } else {
        const { error } = await supabase.from('access_roles').update(fields).eq('id', id)
        if (error) throw error
      }
      if (!draft.is_owner) {
        const before = draft.id ? permsOf(id) : new Set()
        const add = [...draft.perms].filter(k => !before.has(k))
        const remove = [...before].filter(k => !draft.perms.has(k))
        if (remove.length) { const { error } = await supabase.from('access_role_permissions').delete().eq('role_id', id).in('perm_key', remove); if (error) throw error }
        if (add.length) { const { error } = await supabase.from('access_role_permissions').insert(add.map(k => ({ role_id: id, perm_key: k }))); if (error) throw error }
      }
      await load(); setSelId(id); setLeaveAsk(false)
      await loadPermissions(supabase)   // my own menus update right away if I changed a role I hold
      setMsg({ kind: 'ok', text: `Saved “${name}”.` })
    } catch (e) {
      setMsg({ kind: 'err', text: friendly(e) })
    } finally { setSaving(false) }
  }

  const levelOfPerson = (pid) => assigns.some(a => a.profile_id === pid && roles.find(r => r.id === a.role_id)?.is_owner) ? 'owner' : (levels[pid] || 'user')
  async function toggleDelegation(assignableId, on) {
    if (!canEdit || !draft?.id) return
    setMsg(null)
    const { error } = on
      ? await supabase.from('access_role_delegation').delete().eq('role_id', draft.id).eq('assignable_role_id', assignableId)
      : await supabase.from('access_role_delegation').insert({ role_id: draft.id, assignable_role_id: assignableId })
    if (error) return setMsg({ kind: 'err', text: friendly(error) })
    setDelegation(ds => on ? ds.filter(d => !(d.role_id === draft.id && d.assignable_role_id === assignableId)) : [...ds, { role_id: draft.id, assignable_role_id: assignableId }])
  }
  async function restoreRole(r) {
    setMsg(null)
    const { error } = await supabase.from('access_roles').update({ archived_at: null }).eq('id', r.id)
    if (error) return setMsg({ kind: 'err', text: friendly(error) })
    await load(); setSelId(r.id); setMsg({ kind: 'ok', text: `Restored “${r.name}”.` })
  }

  async function archive() {
    if (!draft?.id || draft.is_owner || !canEdit) return
    const n = peopleOf(draft.id).length
    if (n) return setMsg({ kind: 'err', text: `${n} ${n === 1 ? 'person has' : 'people have'} this role. Move them to another role first.` })
    if (!leaveAsk) { setLeaveAsk(true); return setMsg({ kind: 'err', text: `Click Archive again to archive “${draft.name}”.` }) }
    const { error } = await supabase.from('access_roles').update({ archived_at: new Date().toISOString() }).eq('id', draft.id)
    if (error) return setMsg({ kind: 'err', text: friendly(error) })
    setLeaveAsk(false)
    const rs = await load(); setSelId(rs[0]?.id || null); setMsg({ kind: 'ok', text: 'Role archived.' })
  }

  // Delete a role for good (12/3). People who still have it switch to "set by hand" and keep every box they have today.
  const [delAsk, setDelAsk] = useState(null)
  async function deleteRole(r) {
    if (!r?.id || r.is_owner || !canEdit) return
    const n = peopleOf(r.id).length
    if (delAsk !== r.id) { setDelAsk(r.id); return setMsg({ kind: 'err', text: n ? `${n} ${n === 1 ? 'person has' : 'people have'} “${r.name}”. Click Delete again to delete it — they'll switch to "set by hand" and keep every box they have today.` : `Click Delete again to delete “${r.name}” for good.` }) }
    setDelAsk(null)
    const { data, error } = await supabase.rpc('access_role_delete', { p_role: r.id, p_keep_people: n > 0 })
    if (error) return setMsg({ kind: 'err', text: friendly(error) })
    const rs = await load(); setSelId(rs[0]?.id || null)
    setMsg({ kind: 'ok', text: `Deleted “${data?.deleted || r.name}”.${data?.moved ? ` ${data.moved} ${data.moved === 1 ? 'person' : 'people'} now have access set by hand, with the same boxes.` : ''}` })
  }

  if (loading) return <div className="page-sub" style={{ padding: 20 }}>Loading roles…</div>
  const shown = roles.filter(r => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()))
  const scopeText = (a) => a.scope_type === 'all' ? ['Everything']
    : [...(a.client_ids || []).map(id => clients[id] || 'Client'), ...(a.project_ids || []).map(id => projects[id] || 'Project')]

  return (
    <div>
      <style>{CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <p className="page-sub" style={{ margin: 0 }}>Create as many roles as you need and check exactly what each one can do. When you give a role to someone (People tab), you choose which projects and clients it applies to.</p>
        {canEdit && <button className="btn btn-primary" onClick={() => newRole(null)}>＋ Create role</button>}
      </div>
      {!canEdit && <div className="rm-msg err" style={{ background: 'var(--canvas)', color: 'var(--ink-soft)' }}>You can look at roles, but changing them needs the “Create and edit roles” permission.</div>}

      <div className="rm">
        {/* ---------- role list ---------- */}
        <div className="card rm-list">
          <div className="rm-list-head">
            <input className="rm-search" placeholder="Search roles…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search roles" />
            <div className="page-sub" style={{ fontSize: 12 }}>{roles.length} role{roles.length === 1 ? '' : 's'}</div>
          </div>
          {selId === 'new' && draft && (
            <button className="rm-role on"><span className="rm-dot" style={{ background: draft.color + '22' }}>{draft.icon}</span><span style={{ flex: 1, fontWeight: 700 }}>{draft.name || 'New role'}</span><span className="rm-badge">New</span></button>
          )}
          {shown.map(r => {
            const n = peopleOf(r.id).length
            return (
              <button key={r.id} className={'rm-role' + (r.id === selId ? ' on' : '')} onClick={() => pick(r.id)}>
                <span className="rm-dot" style={{ background: 'var(--canvas)' }}>{r.icon || '👤'}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 700, fontSize: 14 }}>{r.name}</span>
                  <span className="page-sub" style={{ fontSize: 12 }}>{n} {n === 1 ? 'person' : 'people'}</span>
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
                  {r.is_owner ? <span className="rm-badge" title="Protected">🔒 Protected</span> : r.is_starter ? <span className="rm-badge">Starter</span> : <span className="rm-badge">Custom</span>}
                  {!r.is_owner && <LevelBadge level={roleLevelOf(r, permsOf(r.id), catByKey)} suffix="-level" title="The highest access level this role's permissions need" />}
                </span>
              </button>
            )
          })}
          {handPeople.length > 0 && (
            <div style={{ borderTop: '1px solid var(--line)', padding: '10px 12px' }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--ink-soft)', marginBottom: 4 }}>Set by hand (no role)</div>
              {handPeople.map(p => <div key={p.id} style={{ fontSize: 13, padding: '4px 0' }}>{p.name}{p.label ? <span className="page-sub" style={{ margin: 0 }}> · {p.label}</span> : null}</div>)}
              <div className="page-sub" style={{ fontSize: 11.5, margin: '4px 0 0' }}>Change their boxes on the People tab.</div>
            </div>
          )}
          {archived.length > 0 && (
            <div style={{ borderTop: '1px solid var(--line)' }}>
              <button className="rm-role" style={{ borderBottom: 0, fontSize: 13, color: 'var(--ink-soft)' }} onClick={() => setShowArchived(v => !v)}>
                📦 Archived roles ({archived.length}) <span style={{ marginLeft: 'auto' }}>{showArchived ? '▾' : '▸'}</span>
              </button>
              {showArchived && archived.map(r => (
                <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px 8px', fontSize: 13 }}>
                  <span>{r.icon}</span><span style={{ flex: 1, color: 'var(--ink-soft)' }}>{r.name}</span>
                  {canEdit && <button className="rm-row-all" onClick={() => restoreRole(r)}>↩ Restore</button>}
                  {canEdit && <button className="rm-row-all" style={{ color: '#B91C1C' }} onClick={() => deleteRole(r)}>{delAsk === r.id ? 'Click to delete' : 'Delete'}</button>}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ---------- editor ---------- */}
        {draft && (
          <div className="card" style={{ padding: 0 }}>
            <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
              {msg && <div className={'rm-msg ' + msg.kind}>{msg.text}</div>}
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 1fr) minmax(200px, 1.4fr)', gap: 12 }}>
                <div className="field" style={{ margin: 0 }}>
                  <label>Role name</label>
                  <input value={draft.name} disabled={!canEdit} maxLength={60} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} />
                </div>
                <div className="field" style={{ margin: 0 }}>
                  <label>Description</label>
                  <input value={draft.description} disabled={!canEdit} maxLength={200} placeholder="What is this role for?" onChange={e => setDraft(d => ({ ...d, description: e.target.value }))} />
                </div>
              </div>
              {canEdit && (
                <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}><span className="page-sub" style={{ fontSize: 12, marginRight: 4 }}>Icon</span>
                    {ICONS.map(i => <button key={i} className={'rm-icon' + (draft.icon === i ? ' on' : '')} onClick={() => setDraft(d => ({ ...d, icon: i }))} aria-label={'Icon ' + i}>{i}</button>)}</div>
                </div>
              )}
              {draft.id && <RolePeople role={draft} assigns={assigns} onChanged={load} />}
              {draft.is_owner && <div className="rm-msg" style={{ background: '#FFFBEB', color: '#92400E', margin: '12px 0 0' }}>👑 Owners always have every permission. You can rename this role, but it can't lose access or be deleted — so nobody gets locked out of their own company.</div>}
            </div>

            <div className="page-sub" style={{ fontSize: 12, padding: '8px 16px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
              <span><span className="rm-lvdot" style={{ background: LEVEL_STYLE.manager[1], marginLeft: 0 }} /> Manager level and up</span>
              <span><span className="rm-lvdot" style={{ background: LEVEL_STYLE.administrator[1], marginLeft: 0 }} /> Administrators only</span>
<span>· People only get what their access level allows, even if it's checked here.</span>
              <span style={{ flexBasis: '100%' }}><b style={{ color: 'var(--accent)' }}>SHOWS THE TAB</b> = without this box the tab is hidden and the page won’t open. <b>View only</b> (next to All / None) turns on just the boxes that open and see things, and turns off everything that changes something.</span>
            </div>
            <div style={{ maxHeight: 'calc(100vh - 360px)', minHeight: 300, overflow: 'auto' }}>
              <table className="rm-grid rm-list-grid">
                <tbody>
                  {groups.map(g => {
                    const admin = g.name === 'Administration'
                    // 12/3: one permission per row everywhere — checkbox in one straight column, the full description beside it
                    const mods = admin ? [{ module: '_admin', label: 'Company-wide settings', items: g.modules.flatMap(m => m.items) }] : g.modules
                    return (
                      <React.Fragment key={g.name}>
                        <tr className="grp"><td colSpan={2}>
                          <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                            <span>{admin ? 'Administration — company-wide settings' : g.name}</span>
                            {(() => { const ids = mods.map(m => g.name + '|' + m.module); const allOpen = ids.every(id => openMods.has(id)); return (
                              <button type="button" className="rm-row-all" style={{ textTransform: 'none', letterSpacing: 0 }} onClick={() => setAllMods(ids, !allOpen)}>{allOpen ? 'Close all' : 'Open all'}</button>) })()}
                          </span>
                        </td></tr>
                        {mods.map(m => {
                          const items0 = m.list || admin ? m.items : ACTIONS.map(([a]) => m.cells[a]).filter(Boolean)
                          // the "opens the tab" box goes first
                          const items = [...items0.filter(i => OPENS[i.key]), ...items0.filter(i => !OPENS[i.key])]
                          const keys = items.map(i => i.key)
                          const allOn = keys.every(has)
                          // View only (12/8): the tab-opening box + every "see" box on; every change/create/delete box off
                          // 12/8: never in setup / admin sections, and never a setup box (those are admin pages, not "viewing").
                          const adminish = admin || ['Admin settings', 'Configuration', 'Administration'].includes(g.name) || items.some(i => /\.setup/.test(i.key))
                          const viewKeys = adminish ? [] : items.filter(i => OPENS[i.key] || i.action === 'view').map(i => i.key)
                          const isViewOnly = viewKeys.length > 0 && viewKeys.every(has) && keys.filter(k => !viewKeys.includes(k)).every(k => !has(k))
                          return (
                            <React.Fragment key={m.module}>
                              <tr className="sub-head">
                                <td>
                                  <button type="button" onClick={() => flipMod(g.name + '|' + m.module)} aria-expanded={openMods.has(g.name + '|' + m.module)}
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, border: 0, background: 'none', padding: 0, font: 'inherit', fontWeight: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
                                    <span aria-hidden="true" style={{ display: 'inline-block', fontSize: 11, opacity: .7, transition: 'transform .15s ease', transform: openMods.has(g.name + '|' + m.module) ? 'rotate(90deg)' : 'rotate(0deg)' }}>▸</span>
                                    {m.label}
                                    <span className="page-sub" style={{ fontSize: 12, fontWeight: 500, margin: 0 }}>{keys.filter(has).length} of {keys.length}</span>
                                  </button>
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>{!locked && <>
                                  {viewKeys.length > 0 && viewKeys.length < keys.length && <button className="rm-row-all" style={{ marginRight: 6, fontWeight: isViewOnly ? 800 : undefined }} title="Turn on only the boxes that open and see things here, and turn off every box that changes something"
                                    onClick={() => { setMany(keys.filter(k => !viewKeys.includes(k)), false); setMany(viewKeys, true) }}>{isViewOnly ? '✓ View only' : 'View only'}</button>}
                                  <button className="rm-row-all" onClick={() => setMany(keys, !allOn)}>{allOn ? 'None' : 'All'}</button>
                                </>}</td>
                              </tr>
                              {openMods.has(g.name + '|' + m.module) && items.map((c, i) => (
                                <tr key={c.key} className={'sub-item' + (i === items.length - 1 ? ' last' : '')}>
                                  <td colSpan={2}>
                                    <label title={c.label + (c.scopeable ? ' · can be limited to projects/clients' : '')} style={{ cursor: locked ? 'default' : 'pointer' }}>
                                      <input type="checkbox" className="rm-cb" checked={!!has(c.key)} disabled={locked} onChange={() => toggle(c.key)} />
                                      <span>{c.label}{OPENS[c.key] && <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--accent)', border: '1px solid var(--accent)', borderRadius: 999, padding: '1px 7px', verticalAlign: 'middle' }} title={'Without this box the tab is hidden from the sidebar and the page won\u2019t open (' + OPENS[c.key] + ')'}>Shows the tab</span>}</span>
                                      {c.min_level && c.min_level !== 'user' ? <span className="rm-lvdot" style={{ background: LEVEL_STYLE[c.min_level][1] }} title={`${LEVEL_LABEL[c.min_level]} level and up`} /> : <span />}
                                    </label>
                                  </td>
                                </tr>
                              ))}
                            </React.Fragment>
                          )
                        })}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {draft.id && !draft.is_owner && (() => {
              // people holding this role whose access level is below what some checked boxes need
              const need = roleLevelOf(draft, [...draft.perms], catByKey)
              const below = peopleOf(draft.id).filter(a => rankOf(levelOfPerson(a.profile_id)) < rankOf(need))
              return below.length > 0 && (
                <div className="rm-msg" style={{ background: '#FFFBEB', color: '#92400E', margin: '12px 16px 0' }}>
                  ⚠️ This role includes {LEVEL_LABEL[need]}-level permissions. {below.map(a => people[a.profile_id] || 'Someone').join(', ')} {below.length === 1 ? 'is' : 'are'} below that level, so they won't get those permissions. Raise their access level on the People tab if they should.
                </div>
              )
            })()}
            {draft.id && !draft.is_owner && (
              <div style={{ padding: '12px 16px', borderTop: '1px solid var(--line)' }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 2 }}>People with this role can assign…</div>
                <div className="page-sub" style={{ fontSize: 12.5, marginBottom: 8 }}>
                  Roles they may give to others — only within their own clients and projects, and only to people below their level.
                  {!draft.perms.has('admin.assign') && <b> Turn on “Give people roles” (Administration) for this to take effect.</b>}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
                  {roles.filter(r => !r.is_owner && r.id !== draft.id).map(r => {
                    const on = delegation.some(d => d.role_id === draft.id && d.assignable_role_id === r.id)
                    return (
                      <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: canEdit ? 'pointer' : 'default' }}>
                        <input type="checkbox" className="rm-cb" checked={on} disabled={!canEdit} onChange={() => toggleDelegation(r.id, on)} /> {r.icon} {r.name}
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
            {draft.id && (
              <div style={{ padding: '12px 16px', borderTop: '1px solid var(--line)' }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6 }}>Who has this role</div>
                {peopleOf(draft.id).length === 0 ? <div className="page-sub" style={{ fontSize: 12.5 }}>Nobody yet. Give it to people on the People tab.</div>
                  : peopleOf(draft.id).map(a => (
                    <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', padding: '3px 0', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, fontSize: 13, minWidth: 150 }}>{people[a.profile_id] || 'Someone'} <LevelBadge level={levelOfPerson(a.profile_id)} /></span>
                      <span>{scopeText(a).map((t, i) => <span key={i} className="rm-chip">{t}</span>)}</span>
                    </div>
                  ))}
              </div>
            )}

            {canEdit && (
              <div style={{ display: 'flex', gap: 8, padding: 14, borderTop: '1px solid var(--line)', flexWrap: 'wrap', alignItems: 'center' }}>
                <button className="btn btn-primary" onClick={save} disabled={saving || !dirty}>{saving ? 'Saving…' : draft.id ? 'Save changes' : 'Create role'}</button>
                {dirty && <button className="btn btn-ghost" onClick={() => { setMsg(null); setLeaveAsk(false); if (draft.id) { const id = draft.id; setSelId(null); setTimeout(() => setSelId(id)) } else { setSelId(roles[0]?.id || null); setDraft(null) } }}>Discard changes</button>}
                <span style={{ flex: 1 }} />
                {draft.id && <button className="btn btn-ghost" onClick={() => newRole({ ...draft, perms: draft.perms })}>⧉ Duplicate</button>}
                {draft.id && !draft.is_owner && <div className="page-sub" style={{ flexBasis: '100%', fontSize: 12, margin: '4px 0 0' }}>Changing a box here changes it for everyone with this role, except boxes changed just for one person on the People tab. Those stay the way they were set.</div>}
                {draft.id && !draft.is_owner && <button className="btn btn-ghost" style={{ color: 'var(--failed, #B91C1C)' }} onClick={archive}>Archive</button>}
                {draft.id && !draft.is_owner && canEdit && <button className="btn btn-ghost" style={{ color: 'var(--failed, #B91C1C)', borderColor: '#F0C4BC' }} onClick={() => deleteRole(draft)}>{delAsk === draft.id ? 'Click to delete for good' : 'Delete'}</button>}
                <span className="page-sub" style={{ fontSize: 12, width: '100%' }}>{draft.is_owner ? 'All permissions' : `${draft.perms.size} of ${catalog.length} permissions`}{dirty ? ' · unsaved changes' : ''}</span>
                {hiddenTabs.length > 0 && <span className="page-sub" style={{ fontSize: 12, width: '100%', background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px' }}>{hiddenTabs.length} {hiddenTabs.length === 1 ? 'tab is' : 'tabs are'} turned off or hidden, so {hiddenTabs.length === 1 ? 'its boxes aren’t' : 'their boxes aren’t'} shown: {hiddenTabs.join(', ')}. They come back, as they were, when the tab is visible again.</span>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function friendly(e) {
  const m = String(e?.message || e || '')
  if (/row-level security|permission denied/i.test(m)) return 'You don’t have permission to change roles.'
  if (/duplicate key|access_roles_name_unique/i.test(m)) return 'There’s already a role with that name.'
  return m.replace(/^.*?ERROR:\s*/, '') || 'Something went wrong — please try again.'
}


// ============================================================
// ACCESS & PERMISSIONS — tabs (2026-10-30): Roles · People · History
// ============================================================
export default function AccessPermissions() {
  const [focusRole, setFocusRole] = useState(null)   // role to open when jumping People → Roles
  const canPeople = hasPerm('admin.assign') || hasPerm('admin.roles')
  const [tab, setTab] = useState('roles')
  // Clients & projects are set up on the Clients page; this section only reads them.
  // 12/3: "Client & project access" (the fence) sits between Roles and People; View as history has its own box
  const canFence = hasPerm('admin.fence_view') || hasPerm('admin.fence_edit') || hasPerm('admin.ws_access_view') || hasPerm('admin.ws_access_edit')
  // 12/4: Pools (agent side) between Client & project access and People; Account tags sit on the People tab
  const canPools = ['pools.view', 'pools.create', 'pools.edit', 'pools.covers', 'pools.members', 'pools.hide', 'pools.history', 'pools.schedules', 'pools.chat', 'pools.kb'].some(k => hasPerm(k))
  const canTags = hasPerm('tags.manage') || hasPerm('tags.assign')
  const tabs = [['roles', '🛡️ Roles'], ...(canFence ? [['fence', '🏢 Client & project access']] : []), ...(canPools ? [['pools', '🧩 Pools']] : []), ...((canPeople || canTags) ? [['people', '👥 People']] : []),
    ...(hasPerm('admin.audit') ? [['history', '📜 History']] : []), ...(hasPerm('viewas.history') ? [['viewas', '👁️ View as history']] : [])]
  return (
    <div>
      <style>{CSS}</style>
      <h1 className="page-title" style={{ margin: '0 0 10px' }}>Access & Permissions</h1>
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--line)', marginBottom: 16 }}>
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} style={{ border: 0, background: 'transparent', padding: '9px 14px', fontFamily: 'inherit', fontSize: 14, fontWeight: 700, cursor: 'pointer',
            color: tab === k ? 'var(--accent)' : 'var(--ink-soft)', borderBottom: '2px solid ' + (tab === k ? 'var(--accent)' : 'transparent'), marginBottom: -1 }}>{l}</button>
        ))}
      </div>
      {tab === 'roles' && <RolesTab key={focusRole || 'roles'} initialRoleId={focusRole} />}
      {tab === 'people' && <>{canTags && <AccountTags />}{canPeople && <PeopleTab onOpenRole={(id) => { setFocusRole(id); setTab('roles') }} />}</>}
      {tab === 'pools' && <Pools />}
      {tab === 'history' && <HistoryTab />}
      {tab === 'fence' && <AccessFence />}
      {tab === 'viewas' && <ViewAsHistory />}
    </div>
  )
}

// ---------- 👥 People: roles (scoped to clients/projects) + per-person adjustments ----------
function scopeLabel(x, clients, projects) {
  if (x.scope_type === 'all') return 'Everything'
  const names = [...(x.client_ids || []).map(id => clients.find(c => c.id === id)?.name), ...(x.project_ids || []).map(id => projects.find(p => p.id === id)?.name)].filter(Boolean)
  return names.length ? names.join(', ') : 'Nothing selected yet'
}

// Pick where something applies: Everything, or Client → its projects. (2026-10-30)
// Check a client, then choose "All of its projects" (includes ones added later) or only
// specific projects of THAT client. Internal projects (no client) are listed on their own.
// Managers only see the clients/projects they're allowed to give.
function ScopePicker({ value, onChange, clients, projects, inMyScope, myAll }) {
  const T = useTerms()
  const { scope_type, client_ids = [], project_ids = [] } = value
  const set = (patch) => onChange({ ...value, ...patch })
  const projOf = (cid) => projects.filter(p => p.client_id === cid && inMyScope('p', p.id) || p.client_id === cid && inMyScope('c', cid))
  const internal = projects.filter(p => !p.client_id && inMyScope('p', p.id))
  const visibleClients = clients.filter(c => inMyScope('c', c.id) || projects.some(p => p.client_id === c.id && inMyScope('p', p.id)))
  // per-client state: 'all' (client chosen = all its projects), 'some' (specific projects), or off
  const stateOf = (cid) => client_ids.includes(cid) ? 'all' : (projOf(cid).some(p => project_ids.includes(p.id)) ? 'some' : 'off')
  const [open, setOpen] = useState(() => Object.fromEntries(clients.map(c => [c.id, stateOf(c.id) === 'some'])))
  const pickClient = (cid, on) => {
    const theirs = projOf(cid).map(p => p.id)
    if (on) {
      // whole client only if I'm allowed the whole client; otherwise start with "only these projects"
      if (inMyScope('c', cid)) set({ client_ids: [...new Set([...client_ids, cid])], project_ids: project_ids.filter(id => !theirs.includes(id)) })
      else setOpen(o => ({ ...o, [cid]: true }))
    } else {
      set({ client_ids: client_ids.filter(x => x !== cid), project_ids: project_ids.filter(id => !theirs.includes(id)) })
      setOpen(o => ({ ...o, [cid]: false }))
    }
  }
  const setMode = (cid, mode) => {
    const theirs = projOf(cid).map(p => p.id)
    if (mode === 'all') set({ client_ids: [...new Set([...client_ids, cid])], project_ids: project_ids.filter(id => !theirs.includes(id)) })
    else { set({ client_ids: client_ids.filter(x => x !== cid) }); setOpen(o => ({ ...o, [cid]: true })) }
  }
  const toggleProject = (pid) => set({ project_ids: project_ids.includes(pid) ? project_ids.filter(x => x !== pid) : [...project_ids, pid] })
  const row = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5, padding: '3px 0', cursor: 'pointer' }
  return (
    <div>
      <div style={{ display: 'flex', gap: 16, marginBottom: 10, fontSize: 13.5, flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
          <input type="radio" checked={scope_type === 'scoped'} onChange={() => set({ scope_type: 'scoped' })} /> Only these {T.clients.toLowerCase()} & {T.projects.toLowerCase()}</label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: myAll ? 'pointer' : 'not-allowed', opacity: myAll ? 1 : .5 }} title={myAll ? '' : 'Only people with access to everything can give access to everything'}>
          <input type="radio" disabled={!myAll} checked={scope_type === 'all'} onChange={() => set({ scope_type: 'all', client_ids: [], project_ids: [] })} /> Everything</label>
      </div>
      {scope_type === 'scoped' && (
        <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '8px 12px' }}>
          <div className="page-sub" style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>{T.clients}</div>
          {visibleClients.length === 0 && <div className="page-sub" style={{ fontSize: 13 }}>No {T.clients.toLowerCase()} yet.</div>}
          {visibleClients.map(c => {
            const st = stateOf(c.id), theirs = projOf(c.id), expanded = st === 'some' || open[c.id]
            const checked = st !== 'off' || !!open[c.id]
            return (
              <div key={c.id} style={{ padding: '2px 0' }}>
                <label style={row}>
                  <input type="checkbox" className="rm-cb" checked={checked} onChange={() => pickClient(c.id, !checked)} />
                  <b style={{ fontWeight: 600 }}>{c.name}</b>
                  <span className="page-sub" style={{ fontSize: 12 }}>
                    {st === 'all' ? `· all ${T.projects.toLowerCase()}` : st === 'some' ? `· ${theirs.filter(p => project_ids.includes(p.id)).length} of ${theirs.length} ${theirs.length === 1 ? T.project.toLowerCase() : T.projects.toLowerCase()}` : `· ${theirs.length} ${theirs.length === 1 ? T.project.toLowerCase() : T.projects.toLowerCase()}`}
                  </span>
                </label>
                {checked && (
                  <div style={{ margin: '2px 0 8px 26px', paddingLeft: 10, borderLeft: '2px solid var(--line)' }}>
                    {inMyScope('c', c.id) && (
                      <label style={row}><input type="radio" checked={st === 'all' && !open[c.id + ':some']} onChange={() => { setOpen(o => ({ ...o, [c.id + ':some']: false })); setMode(c.id, 'all') }} />
                        All of {c.name}'s {T.projects.toLowerCase()} <span className="page-sub" style={{ fontSize: 12 }}>(including new ones)</span></label>
                    )}
                    <label style={row}><input type="radio" checked={st !== 'all' || !!open[c.id + ':some']} onChange={() => { setOpen(o => ({ ...o, [c.id + ':some']: true })); setMode(c.id, 'some') }} />
                      Only these {T.projects.toLowerCase()}:</label>
                    {(st !== 'all' || open[c.id + ':some']) && (
                      <div style={{ marginLeft: 24 }}>
                        {theirs.length === 0 ? <div className="page-sub" style={{ fontSize: 12.5, padding: '2px 0' }}>{c.name} has no {T.projects.toLowerCase()} yet.</div>
                          : theirs.map(p => (
                            <label key={p.id} style={row}><input type="checkbox" className="rm-cb" checked={project_ids.includes(p.id)} onChange={() => toggleProject(p.id)} /> {p.name}</label>
                          ))}
                      </div>
                    )}
                  </div>
                )}
                {!checked && expanded && null}
              </div>
            )
          })}
          {internal.length > 0 && (
            <>
              <div className="page-sub" style={{ fontSize: 12, fontWeight: 700, margin: '10px 0 4px' }}>Internal {T.projects.toLowerCase()} <span style={{ fontWeight: 400 }}>(no {T.client.toLowerCase()})</span></div>
              {internal.map(p => (
                <label key={p.id} style={row}><input type="checkbox" className="rm-cb" checked={project_ids.includes(p.id)} onChange={() => toggleProject(p.id)} /> {p.name}</label>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function PeopleTab({ onOpenRole }) {
  const [labels, setLabels] = useState({})   // profile_id → access name (12/3)
  const [people, setPeople] = useState([])
  const [roles, setRoles] = useState([])
  const [grants, setGrants] = useState([])
  const [assigns, setAssigns] = useState([])
  const [overrides, setOverrides] = useState([])
  const [projects, setProjects] = useState([])
  const [clients, setClients] = useState([])
  const [catalogAll, setCatalog] = useState([])
  const hiddenTabsInfo = useHiddenTabs()   // 12/7: boxes for tabs that are off / hidden aren't shown
  const { visible: catalog, hiddenTabs } = useMemo(() => splitCatalog(catalogAll, hiddenTabsInfo), [catalogAll, hiddenTabsInfo])
  const [selId, setSelId] = useState(null)
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(null)       // { role_id, scope_type, client_ids, project_ids }
  const [adjusting, setAdjusting] = useState(null) // { perm_key, effect, scope_type, client_ids, project_ids }
  const isOwner = isAccessOwner()
  const myScope = permScope('admin.assign')
  const canAssign = hasPerm('admin.assign')
  const { user } = useAuth()
  const [levels, setLevels] = useState({})           // profile_id → stored level
  const [delegation, setDelegation] = useState([])   // { role_id, assignable_role_id }
  const [authority, setAuthority] = useState(null)   // my_authority(): what I may do here
  const canAdjust = !!authority?.can_adjust
  const canSetLevels = !!authority?.can_set_levels

  const load = useCallback(async () => {
    const [p, r, g, a, o, pr, cl, c] = await Promise.all([
      supabase.from('profiles').select('id, full_name, job_title, email, manager_id, role').eq('is_active', true).is('client_id', null).order('full_name'),
      supabase.from('access_roles').select('*').is('archived_at', null).order('sort').order('name'),
      supabase.from('access_role_permissions').select('role_id, perm_key'),
      supabase.from('access_assignments').select('*'),
      supabase.from('access_overrides').select('*'),
      supabase.from('projects').select('id, name, client_id').is('deleted_at', null).order('name'),
      supabase.from('clients').select('id, name').order('name'),
      supabase.from('perm_catalog').select('*').order('sort'),
    ])
    setPeople(p.data || []); setRoles(r.data || []); setGrants(g.data || []); setAssigns(a.data || []); setOverrides(o.data || [])
    setProjects(pr.data || []); setClients(cl.data || []); setCatalog(c.data || [])
    const [lv, dl, au] = await Promise.all([
      supabase.from('access_levels').select('profile_id, level'),
      supabase.from('access_role_delegation').select('*'),
      supabase.rpc('my_authority'),
    ])
    setLevels(Object.fromEntries((lv.data || []).map(x => [x.profile_id, x.level])))
    setDelegation(dl.data || []); setAuthority(au.data || null)
    const { data: ls } = await supabase.from('access_person_settings').select('profile_id, access_label')
    setLabels(Object.fromEntries((ls || []).filter(x => x.access_label).map(x => [x.profile_id, x.access_label])))
  }, [])
  useEffect(() => { load() }, [load])

  const roleById = Object.fromEntries(roles.map(r => [r.id, r]))
  const catByKey = Object.fromEntries(catalog.map(c => [c.key, c]))
  const permsOf = (roleId) => grants.filter(g => g.role_id === roleId).map(g => g.perm_key)
  // Roles I'm allowed to hand out (Owners: any · Administrators: any but Owner · Managers: their "Can assign" list)
  const grantable = (r) => (authority?.assignable_roles || []).includes(r.id)
  const levelOfPerson = (pid) => assigns.some(a => a.profile_id === pid && roleById[a.role_id]?.is_owner) ? 'owner' : (levels[pid] || 'user')
  const roleLevel = (r) => roleLevelOf(r, permsOf(r.id), catByKey)
  // Reports to (2026-11-04): team leads see the people who report to them on the Dashboard.
  async function setManager(pid, managerId) {
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('profiles').update({ manager_id: managerId || null }).eq('id', pid)
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: friendly(error) })
    await load(); setMsg({ kind: 'ok', text: managerId ? `Now reports to ${people.find(p => p.id === managerId)?.full_name || 'their manager'}.` : 'No longer reports to anyone.' })
  }
  async function setLevel(pid, level) {
    setBusy(true); setMsg(null)
    const { error } = level === 'user'
      ? await supabase.from('access_levels').delete().eq('profile_id', pid)
      : await supabase.from('access_levels').upsert({ profile_id: pid, level }, { onConflict: 'profile_id' })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: friendly(error) })
    await load(); setMsg({ kind: 'ok', text: `Access level set to ${LEVEL_LABEL[level]}.` })
  }
  const inMyScope = (kind, id) => myScope.all || (kind === 'p' ? myScope.projects.includes(id) : myScope.clients.includes(id))
  const sel = people.find(x => x.id === selId)
  const mine = assigns.filter(a => a.profile_id === selId)
  const myAdj = overrides.filter(o => o.profile_id === selId)
  const defaultScope = () => myScope.all ? { scope_type: 'scoped', client_ids: [], project_ids: [] } : { scope_type: 'scoped', client_ids: [...myScope.clients], project_ids: [...myScope.projects] }

  async function run(fn, ok) {
    setBusy(true); setMsg(null)
    const { error } = await fn()
    setBusy(false)
    if (error) { setMsg({ kind: 'err', text: friendly(error) }); return false }
    await load(); if (ok) setMsg({ kind: 'ok', text: ok }); return true
  }
  const canCreateRoles = hasPerm('admin.roles')
  async function addRole() {
    // ＋ Create a new role on the spot (self-service): make the role — blank or copied from an
    // existing one — then give it to this person, in one step. (2026-10-30)
    if (adding?.role_id === '__new') {
      const name = (adding.newName || '').trim()
      if (!name) return setMsg({ kind: 'err', text: 'Give the new role a name.' })
      if (roles.some(r => r.name.toLowerCase() === name.toLowerCase())) return setMsg({ kind: 'err', text: `There's already a role called “${name}” — pick it from the list instead.` })
      const scoped = adding.scope_type === 'scoped'
      if (scoped && !adding.client_ids.length && !adding.project_ids.length) return setMsg({ kind: 'err', text: 'Pick at least one client or project — or choose Everything.' })
      const from = roleById[adding.startFrom]
      setBusy(true); setMsg(null)
      const { data: nr, error: e1 } = await supabase.from('access_roles')
        .insert({ name, description: from ? `Started from ${from.name}` : null, icon: from?.icon || '👤', color: from?.color || '#2563EB', sort: 100 }).select().single()
      if (e1) { setBusy(false); return setMsg({ kind: 'err', text: friendly(e1) }) }
      const keys = from ? (from.is_owner ? catalog.map(c => c.key) : permsOf(from.id)) : []
      if (keys.length) {
        const { error: e2 } = await supabase.from('access_role_permissions').insert(keys.map(k => ({ role_id: nr.id, perm_key: k })))
        if (e2) { setBusy(false); await load(); return setMsg({ kind: 'err', text: friendly(e2) }) }
      }
      const { error: e3 } = await supabase.from('access_assignments').insert({ profile_id: sel.id, role_id: nr.id, scope_type: scoped ? 'scoped' : 'all',
        client_ids: scoped ? adding.client_ids : [], project_ids: scoped ? adding.project_ids : [] })
      setBusy(false); await load()
      if (e3) return setMsg({ kind: 'err', text: `Created the “${name}” role, but couldn't give it to ${sel.full_name}: ${friendly(e3)}` })
      setAdding(null)
      return setMsg({ kind: 'ok', text: `Created “${name}”${from ? ` (a copy of ${from.name})` : ' (no permissions yet)'} and gave it to ${sel.full_name}.`, roleId: nr.id })
    }
    const r = roleById[adding?.role_id]; if (!r || !sel) return
    const scoped = !r.is_owner && adding.scope_type === 'scoped'
    if (scoped && !adding.client_ids.length && !adding.project_ids.length) return setMsg({ kind: 'err', text: 'Pick at least one client or project — or choose Everything.' })
    if (await run(() => supabase.from('access_assignments').insert({ profile_id: sel.id, role_id: r.id, scope_type: scoped ? 'scoped' : 'all',
      client_ids: scoped ? adding.client_ids : [], project_ids: scoped ? adding.project_ids : [] }), `Gave ${sel.full_name} the ${r.name} role.`)) setAdding(null)
  }
  async function saveAdjustment() {
    const c = catByKey[adjusting?.perm_key]; if (!c || !sel) return
    const scoped = adjusting.effect === 'add' && c.scopeable && adjusting.scope_type === 'scoped'
    if (scoped && !adjusting.client_ids.length && !adjusting.project_ids.length) return setMsg({ kind: 'err', text: 'Pick at least one client or project — or choose Everything.' })
    const row = { profile_id: sel.id, perm_key: c.key, effect: adjusting.effect, scope_type: scoped ? 'scoped' : 'all', client_ids: scoped ? adjusting.client_ids : [], project_ids: scoped ? adjusting.project_ids : [] }
    if (await run(() => supabase.from('access_overrides').upsert(row, { onConflict: 'profile_id,perm_key' }),
      `${adjusting.effect === 'add' ? 'Added' : 'Removed'} “${c.label}” for ${sel.full_name.split(' ')[0]}.`)) setAdjusting(null)
  }
  const [sure, setSure] = useState(null)
  async function removeRow(table, row, label) {
    if (sure !== row.id) { setSure(row.id); return }
    setSure(null)
    await run(() => supabase.from(table).delete().eq('id', row.id), label)
  }

  // What this person can do: roles + adjustments, split into client/project work vs personal tools
  const summary = useMemo(() => {
    if (!sel) return { scoped: [], personal: [] }
    const ownerHere = mine.some(a => roleById[a.role_id]?.is_owner)
    const removed = new Set(myAdj.filter(o => o.effect === 'remove').map(o => o.perm_key))
    const entries = new Map()   // key → { where:Set, everywhere:bool, adj:'add'|null }
    const addEntry = (k, src, adj) => {
      if (!ownerHere && removed.has(k)) return
      if (!ownerHere && rankOf(catByKey[k]?.min_level) > rankOf(levelOfPerson(sel.id))) return   // above their level → they don't get it
      const e = entries.get(k) || { where: new Set(), everywhere: false, adj: null }
      if (src.scope_type === 'all') e.everywhere = true
      else scopeLabel(src, clients, projects).split(', ').forEach(n => n !== 'Nothing selected yet' && e.where.add(n))
      if (adj) e.adj = adj
      entries.set(k, e)
    }
    for (const a of mine) { const r = roleById[a.role_id]; if (!r) continue; (r.is_owner ? catalog.map(c => c.key) : permsOf(r.id)).forEach(k => addEntry(k, a)) }
    if (!ownerHere) myAdj.filter(o => o.effect === 'add').forEach(o => addEntry(o.perm_key, o, 'add'))
    const mods = { scoped: new Map(), personal: new Map() }
    for (const [k, e] of entries) {
      const c = catByKey[k]; if (!c) continue
      const bucket = c.scopeable ? mods.scoped : mods.personal
      if (!bucket.has(c.module_label)) bucket.set(c.module_label, [])
      const where = e.everywhere ? 'everywhere' : ([...e.where].join(', ') || 'nowhere yet')
      bucket.get(c.module_label).push({ act: (c.module === 'admin' || c.action === 'special' || ['dashboard'].includes(c.module)) ? c.label : c.action[0].toUpperCase() + c.action.slice(1), where, adj: e.adj })
    }
    return { scoped: [...mods.scoped.entries()], personal: [...mods.personal.entries()], removed: [...removed].filter(() => !ownerHere) }
  }, [sel, mine, myAdj, roleById, catalog, clients, projects]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = people.filter(x => !q.trim() || (x.full_name || '').toLowerCase().includes(q.trim().toLowerCase()))
  const permOptions = useMemo(() => {
    const groups = {}
    catalog.forEach(c => { (groups[c.module_label] = groups[c.module_label] || []).push(c) })
    return Object.entries(groups)
  }, [catalog])

  return (
    <div className="rm">
      <div className="card rm-list">
        <div className="rm-list-head">
          <input className="rm-search" placeholder="Search people…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search people" />
          <div className="page-sub" style={{ fontSize: 12 }}>{people.length} people</div>
        </div>
        <div style={{ maxHeight: 'calc(100vh - 300px)', overflow: 'auto' }}>
          {shown.map(x => {
            const rs = assigns.filter(a => a.profile_id === x.id).map(a => roleById[a.role_id]).filter(Boolean)
            const nAdj = overrides.filter(o => o.profile_id === x.id).length
            return (
              <button key={x.id} className={'rm-role' + (x.id === selId ? ' on' : '')} onClick={() => { setSelId(x.id); setMsg(null); setAdding(null); setAdjusting(null) }}>
                <span className="rm-dot" style={{ background: 'var(--canvas)', fontSize: 13, fontWeight: 700 }}>{(x.full_name || '?').split(' ').map(w => w[0]).slice(0, 2).join('')}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 700, fontSize: 14 }}>{x.full_name}</span>
                  <span className="page-sub" style={{ fontSize: 12 }}>{labels[x.id] ? labels[x.id] + (rs.length ? '' : ' (set by hand)') : rs.length ? rs.map(r => r.icon + ' ' + r.name).join(' · ') : nAdj ? 'Set by hand' : 'No roles yet'}{nAdj ? ` · ✎ ${nAdj} adjustment${nAdj === 1 ? '' : 's'}` : ''}</span>
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {!sel ? <div className="card page-sub" style={{ padding: 24 }}>Pick someone to see and change their access.</div> : (
        <div className="card" style={{ padding: 0 }}>
          <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
            {msg && <div className={'rm-msg ' + msg.kind}>{msg.text}{msg.roleId && onOpenRole && <> <button className="rm-row-all" onClick={() => onOpenRole(msg.roleId)}>Fine-tune its permissions →</button></>}</div>}
            <div style={{ fontSize: 18, fontWeight: 800 }}>{sel.full_name}</div>
            <div className="page-sub" style={{ fontSize: 13 }}>{[sel.job_title, sel.email].filter(Boolean).join(' · ')}</div>
            {(() => {
              const lv = levelOfPerson(sel.id)
              const myRank = rankOf(authority?.level)
              const editable = canSetLevels && sel.id !== user?.id && lv !== 'owner' && (myRank >= 4 || rankOf(lv) < 3)
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>Access level</span>
                  {editable ? (
                    <select value={lv} disabled={busy} onChange={e => setLevel(sel.id, e.target.value)}
                      style={{ padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }}>
                      <option value="user">User — daily work only</option>
                      <option value="manager">Manager — runs their own areas</option>
                      {myRank >= 4 && <option value="administrator">Administrator — company-wide settings</option>}
                    </select>
                  ) : <LevelBadge level={lv} />}
                  <span className="page-sub" style={{ fontSize: 12 }}>
                    {lv === 'owner' ? 'Full control (Owner role).' : lv === 'administrator' ? 'Can manage company settings, roles and people.' : lv === 'manager' ? 'Can manage only their own areas — never company settings.' : 'Daily work only — never settings, roles or permissions.'}
                    {' '}This is the most authority they can have, whatever their roles say.
                  </span>
                </div>
              )
            })()}
            {(() => {
              const mgr = people.find(p => p.id === sel.manager_id)
              const reports = people.filter(p => p.manager_id === sel.id)
              // can't report to yourself or to someone who (directly or indirectly) reports to you
              const below = new Set(); const walk = (id) => people.filter(p => p.manager_id === id).forEach(p => { if (!below.has(p.id)) { below.add(p.id); walk(p.id) } }); walk(sel.id)
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>Reports to</span>
                  {canSetLevels ? (
                    <select value={sel.manager_id || ''} disabled={busy} onChange={e => setManager(sel.id, e.target.value)}
                      style={{ padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', minWidth: 200 }}>
                      <option value="">— Nobody —</option>
                      {people.filter(p => p.id !== sel.id && !below.has(p.id) && String(p.role || '').toLowerCase() !== 'agent').map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                    </select>
                  ) : <span style={{ fontSize: 13 }}>{mgr?.full_name || 'Nobody'}</span>}
                  <span className="page-sub" style={{ fontSize: 12 }}>
                    {reports.length ? `${reports.length} ${reports.length === 1 ? 'person reports' : 'people report'} to ${sel.full_name.split(' ')[0]}: ${reports.map(r => r.full_name).join(', ')}.` : 'Team leads see the people who report to them on the Dashboard.'}
                  </span>
                </div>
              )
            })()}
          </div>

          {/* ---- Roles ---- */}
          <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
            <div style={{ fontWeight: 700, marginBottom: 10 }}>Roles</div>
            {mine.length === 0 && <div className="page-sub" style={{ fontSize: 13, marginBottom: 10 }}>No roles yet — they can't see anything until you give them one.</div>}
            {mine.map(a => <AssignmentRow key={a.id} a={a} role={roleById[a.role_id]} clients={clients} projects={projects}
              canEdit={canAssign && !!roleById[a.role_id] && grantable(roleById[a.role_id])} inMyScope={inMyScope} myAll={myScope.all}
              busy={busy} onSave={(patch) => run(() => supabase.from('access_assignments').update(patch).eq('id', a.id), 'Saved.')}
              onRemove={() => removeRow('access_assignments', a, `Removed the ${roleById[a.role_id]?.name} role.`)} sure={sure === a.id} />)}
            {canAssign && !adding && (
              <button className="btn btn-ghost" style={{ marginTop: 6 }} onClick={() => setAdding({ role_id: '', ...defaultScope() })}>＋ Give a role</button>
            )}
            {canAssign && adding && (
              <div style={{ border: '1px dashed var(--line)', borderRadius: 10, padding: 12, marginTop: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Give a role</div>
                <select value={adding.role_id} onChange={e => setAdding(x => ({ ...x, role_id: e.target.value }))} style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 9, fontFamily: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)', minWidth: 240, marginBottom: 10 }}>
                  <option value="">Choose a role…</option>
                  {roles.filter(r => !mine.some(a => a.role_id === r.id) && grantable(r)).map(r => {
                    const need = roleLevel(r), tooHigh = !r.is_owner && rankOf(need) > rankOf(levelOfPerson(sel.id))
                    return <option key={r.id} value={r.id} disabled={tooHigh}>{r.icon} {r.name}{tooHigh ? ` — needs ${LEVEL_LABEL[need]} level` : ''}</option>
                  })}
                  {canCreateRoles && <option value="__new">＋ Create a new role…</option>}
                </select>
                {adding.role_id === '__new' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 10 }}>
                    <div className="field" style={{ margin: 0 }}>
                      <label>New role name</label>
                      <input autoFocus maxLength={60} value={adding.newName || ''} placeholder="e.g. Scheduling Lead" onChange={e => setAdding(x => ({ ...x, newName: e.target.value }))} />
                    </div>
                    <div className="field" style={{ margin: 0 }}>
                      <label>Start from</label>
                      <select value={adding.startFrom || ''} onChange={e => setAdding(x => ({ ...x, startFrom: e.target.value }))}>
                        <option value="">Blank — no permissions yet</option>
                        {roles.filter(r => grantable(r)).map(r => <option key={r.id} value={r.id}>Copy of {r.icon} {r.name}</option>)}
                      </select>
                    </div>
                  </div>
                )}
                {adding.role_id && (adding.role_id === '__new' || !roleById[adding.role_id]?.is_owner) && (<>
                  <div className="page-sub" style={{ fontSize: 12.5, fontWeight: 700, margin: '4px 0 6px' }}>Where does it apply?</div>
                  <ScopePicker value={adding} onChange={v => setAdding(x => ({ ...x, ...v }))} clients={clients} projects={projects} inMyScope={inMyScope} myAll={myScope.all} />
                </>)}
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button className="btn btn-primary" disabled={!adding.role_id || busy || (adding.role_id === '__new' && !(adding.newName || '').trim())} onClick={addRole}>{adding.role_id === '__new' ? 'Create & give role' : 'Add role'}</button>
                  <button className="btn btn-ghost" onClick={() => setAdding(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>

          {/* ---- Their boxes (12/3): full grid — start from a role and change boxes just for them, or set every box by hand ---- */}
          <PersonAccess person={sel} mine={mine} myAdj={myAdj} roleById={roleById} permsOf={permsOf} catalog={catalog}
            canAdjust={canAdjust} canAssign={canAssign} isSelf={sel.id === user?.id} onChanged={load}
            onAddRole={() => setAdding({ role_id: '', ...defaultScope() })} />

          {/* ---- Authority: who/what this person can manage ---- */}
          {(() => {
            const lv = levelOfPerson(sel.id)
            if (rankOf(lv) < 2) return (
              <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>Authority</div>
                <div className="page-sub" style={{ fontSize: 13 }}>None — Users do their assigned work but can't manage other people, roles or settings.</div>
              </div>
            )
            const myRoleIds = mine.map(a => a.role_id)
            const holdsAssign = mine.some(a => permsOf(a.role_id).includes('admin.assign')) && !myAdj.some(o => o.effect === 'remove' && o.perm_key === 'admin.assign')
            const assignable = lv === 'owner' ? 'Any role, including Owner'
              : lv === 'administrator' ? 'Any role except Owner'
              : [...new Set(delegation.filter(d => myRoleIds.includes(d.role_id)).map(d => roleById[d.assignable_role_id]?.name).filter(Boolean))].join(', ') || 'None yet — add roles to their role\'s “Can assign” list'
            const where = rankOf(lv) >= 3 ? 'Everywhere'
              : [...new Set(mine.filter(a => permsOf(a.role_id).includes('admin.assign')).flatMap(a => a.scope_type === 'all' ? ['Everything'] : scopeLabel(a, clients, projects).split(', ')))].join(', ') || '—'
            return (
              <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
                <div style={{ fontWeight: 700, marginBottom: 8 }}>Authority</div>
                <table className="rm-grid"><tbody>
                  <tr><td style={{ width: '34%' }}>Can give roles</td><td style={{ textAlign: 'left' }}>{lv === 'owner' || (holdsAssign) ? assignable : 'No — “Give people roles” isn\'t on any of their roles'}</td></tr>
                  {rankOf(lv) < 3 && <tr><td>…for these clients & projects</td><td style={{ textAlign: 'left' }}>{where}</td></tr>}
                  <tr><td>…to people at level</td><td style={{ textAlign: 'left' }}>{lv === 'owner' ? 'Anyone' : lv === 'administrator' ? 'Managers and Users' : 'Users only'}</td></tr>
                  <tr><td>Individual adjustments</td><td style={{ textAlign: 'left' }}>{rankOf(lv) >= 3 ? 'Yes' : 'No'}</td></tr>
                  <tr><td>Change access levels</td><td style={{ textAlign: 'left' }}>{lv === 'owner' ? 'Yes — anyone' : lv === 'administrator' ? 'Yes — Managers and Users' : 'No'}</td></tr>
                  <tr><td>Company settings, roles & integrations</td><td style={{ textAlign: 'left' }}>{rankOf(lv) >= 3 ? 'Yes (per their checkboxes)' : 'Never — above a Manager\'s level'}</td></tr>
                </tbody></table>
              </div>
            )
          })()}

          {/* ---- What they can do ---- */}
          <div style={{ padding: 16 }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>What {sel.full_name.split(' ')[0]} can do</div>
            {!summary.scoped.length && !summary.personal.length ? <div className="page-sub" style={{ fontSize: 13 }}>Nothing yet.</div> : (<>
              {[['For their clients & projects', summary.scoped, 'Only where shown — not anywhere else.'], ['Personal tools', summary.personal, 'Not tied to a client, so these work everywhere.']].map(([title, rows, hint]) => rows.length > 0 && (
                <div key={title} style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--ink-soft)', margin: '6px 0 2px' }}>{title}</div>
                  <div className="page-sub" style={{ fontSize: 12, marginBottom: 6 }}>{hint}</div>
                  <table className="rm-grid">
                    <tbody>
                      {rows.map(([label, acts]) => (
                        <tr key={label}><td style={{ width: '24%' }}>{label}</td><td style={{ textAlign: 'left' }}>
                          {(() => {
                            const scoped = title.startsWith('For')
                            const same = scoped && acts.every(x => x.where === acts[0].where)   // one place for the whole row → say it once
                            return (<>
                              {acts.map((x, i) => (
                                <span key={i} className="rm-chip" style={x.adj ? { background: '#ECFDF5', color: '#047857' } : undefined} title={x.adj ? 'Added just for this person' : ''}>
                                  {x.adj ? '➕ ' : ''}{x.act}{scoped && !same ? ` · ${x.where}` : ''}
                                </span>
                              ))}
                              {same && <span className="page-sub" style={{ fontSize: 12, marginLeft: 4 }}>· {acts[0].where}</span>}
                            </>)
                          })()}
                        </td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
              {summary.removed?.length > 0 && (
                <div className="page-sub" style={{ fontSize: 12.5 }}>➖ Removed for them: {summary.removed.map(k => catByKey[k] ? `${catByKey[k].module_label}: ${catByKey[k].label}` : k).join(' · ')}</div>
              )}
            </>)}
          </div>
        </div>
      )}
    </div>
  )
}

function AssignmentRow({ a, role, clients, projects, canEdit, inMyScope, myAll, busy, onSave, onRemove, sure }) {
  const [open, setOpen] = useState(false)
  const [val, setVal] = useState({ scope_type: a.scope_type, client_ids: a.client_ids || [], project_ids: a.project_ids || [] })
  useEffect(() => { setVal({ scope_type: a.scope_type, client_ids: a.client_ids || [], project_ids: a.project_ids || [] }) }, [a])
  if (!role) return null
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', marginBottom: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="rm-dot" style={{ background: 'var(--canvas)', width: 28, height: 28 }}>{role.icon}</span>
        <div style={{ flex: 1, minWidth: 160 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{role.name}</div>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Applies to: <b>{role.is_owner ? 'Everything (Owner)' : scopeLabel(a, clients, projects)}</b></div>
        </div>
        {canEdit && !role.is_owner && <button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }} onClick={() => setOpen(o => !o)}>{open ? 'Close' : 'Change where'}</button>}
        {canEdit && <button className="btn btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px', color: '#B91C1C' }} disabled={busy} onClick={onRemove}>{sure ? 'Click to confirm' : 'Remove'}</button>}
      </div>
      {open && (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
          <ScopePicker value={val} onChange={setVal} clients={clients} projects={projects} inMyScope={inMyScope} myAll={myAll} />
          <button className="btn btn-primary" style={{ marginTop: 10, fontSize: 13 }} disabled={busy}
            onClick={() => { onSave({ scope_type: val.scope_type, client_ids: val.scope_type === 'all' ? [] : val.client_ids, project_ids: val.scope_type === 'all' ? [] : val.project_ids }); setOpen(false) }}>Save</button>
        </div>
      )}
    </div>
  )
}

// ---------- 📜 History: every role and access change ----------
function HistoryTab() {
  const [rows, setRows] = useState(null)
  const [names, setNames] = useState({})
  const [roleNames, setRoleNames] = useState({})
  useEffect(() => {
    (async () => {
      const [l, p, r] = await Promise.all([
        supabase.from('access_audit_log').select('*').order('at', { ascending: false }).limit(200),
        supabase.from('profiles').select('id, full_name'),
        supabase.from('access_roles').select('id, name'),
      ])
      setRows(l.data || []); setNames(Object.fromEntries((p.data || []).map(x => [x.id, x.full_name]))); setRoleNames(Object.fromEntries((r.data || []).map(x => [x.id, x.name])))
    })()
  }, [])
  if (!rows) return <div className="page-sub">Loading history…</div>
  const say = (x) => {
    const who = names[x.actor_id] || 'System', role = roleNames[x.target_role] || x.detail?.name || 'a role', person = names[x.target_profile] || 'someone'
    switch (x.action) {
      case 'role.insert': return `${who} created the role “${x.detail?.name || role}”`
      case 'role.update': return `${who} updated the role “${x.detail?.name || role}”`
      case 'client.add': return `${who} added the ${'client'} “${x.detail?.name}”`
      case 'client.update': return x.detail?.from ? `${who} renamed “${x.detail.from}” to “${x.detail?.name}”` : `${who} updated “${x.detail?.name}”`
      case 'client.archive': return `${who} archived “${x.detail?.name}”`
      case 'client.restore': return `${who} restored “${x.detail?.name}”`
      case 'role.archive': return `${who} archived the role “${x.detail?.name || role}”`
      case 'role.restore': return `${who} restored the archived role “${x.detail?.name || role}”`
      case 'role.rename': return `${who} renamed the role “${x.detail?.from || ''}” to “${x.detail?.name || role}”`
      case 'level.insert': case 'level.update': case 'level.delete': return `${who} changed ${person}'s access level from ${(x.detail?.from || 'user')} to ${(x.detail?.to || 'user')}`
      case 'delegate.add': return `${who} let people with the ${role} role assign “${x.detail?.assignable}”`
      case 'delegate.remove': return `${who} stopped people with the ${role} role from assigning “${x.detail?.assignable}”`
      case 'role.delete': return `${who} deleted the role “${x.detail?.name || role}”`
      case 'perm.add': return `${who} added “${x.detail?.perm}” to ${role}`
      case 'perm.remove': return `${who} removed “${x.detail?.perm}” from ${role}`
      case 'assign.insert': return `${who} gave ${person} the ${role} role`
      case 'assign.update': return `${who} changed where ${person}'s ${role} role applies`
      case 'assign.delete': return `${who} removed ${person}'s ${role} role`
      case 'adjust.insert': case 'adjust.update': return `${who} ${x.detail?.effect === 'remove' ? 'removed' : 'added'} “${x.detail?.perm}” ${x.detail?.effect === 'remove' ? 'for' : 'for'} ${person} (adjustment)`
      case 'adjust.delete': return `${who} undid an adjustment (“${x.detail?.perm}”) for ${person}`
      default: return `${who}: ${x.action}`
    }
  }
  return (
    <div className="card" style={{ padding: 0 }}>
      {rows.length === 0 ? <div className="page-sub" style={{ padding: 20 }}>No changes yet.</div> : rows.map(x => (
        <div key={x.id} style={{ display: 'flex', gap: 12, padding: '10px 16px', borderBottom: '1px solid var(--line)', fontSize: 13.5 }}>
          <span className="page-sub" style={{ minWidth: 150, fontSize: 12.5 }}>{new Date(x.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          <span>{say(x)}</span>
        </div>
      ))}
    </div>
  )
}


// ---------- 👁️ View as history (12/3): who switched into which test account, and when ----------
function ViewAsHistory() {
  const [rows, setRows] = useState(null)
  useEffect(() => {
    Promise.all([
      supabase.from('role_preview_log').select('admin_id, target_id, role_key, action, created_at').order('created_at', { ascending: false }).limit(200),
      supabase.from('profiles').select('id, full_name'),
    ]).then(([l, p]) => {
      const n = Object.fromEntries((p.data || []).map(x => [x.id, x.full_name]))
      setRows((l.data || []).map(r => ({ ...r, who: n[r.admin_id] || 'Someone', as: n[r.target_id] || r.role_key || '' })))
    })
  }, [])
  if (!rows) return <p className="page-sub">Loading…</p>
  if (!rows.length) return <p className="page-sub">Nobody has used View as yet.</p>
  return (
    <div className="card" style={{ padding: 0, overflow: 'auto' }}>
      <table className="rm-grid">
        <thead><tr><th>When</th><th style={{ textAlign: 'left' }}>Who</th><th style={{ textAlign: 'left' }}>What</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i}><td style={{ whiteSpace: 'nowrap', fontWeight: 400 }}>{new Date(r.created_at).toLocaleString()}</td>
            <td style={{ textAlign: 'left' }}>{r.who}</td>
            <td style={{ textAlign: 'left' }}>{r.action === 'enter' ? `Switched into ${r.as}` : 'Came back to their own account'}</td></tr>
        ))}</tbody>
      </table>
    </div>
  )
}


// People with this role (Brittney 12/8): see who has the role and add or remove people right from the Roles tab.
// Adding gives the role for everything; which clients and projects they see is still Client & project access.
function RolePeople({ role, assigns, onChanged }) {
  const [staff, setStaff] = useState([])
  const [authority, setAuthority] = useState(null)
  const [pick, setPick] = useState('')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  const [sure, setSure] = useState(null)
  useEffect(() => {
    let off = false
    Promise.all([
      supabase.from('profiles').select('id, full_name, job_title, role, client_id').eq('is_active', true).is('client_id', null).order('full_name'),
      supabase.rpc('my_authority'),
    ]).then(([p, a]) => { if (off) return; setStaff((p.data || []).filter(x => !['client', 'csr'].includes(String(x.role || '').toLowerCase()))); setAuthority(a.data || null) })
    return () => { off = true }
  }, [])
  useEffect(() => { setPick(''); setQ(''); setNote(null); setSure(null) }, [role.id])
  const canGive = hasPerm('admin.assign') && (authority?.assignable_roles || []).includes(role.id)
  const rows = assigns.filter(a => a.role_id === role.id)
  const byId = Object.fromEntries(staff.map(p => [p.id, p]))
  const has = new Set(rows.map(a => a.profile_id))
  const options = staff.filter(p => !has.has(p.id) && (!q || (p.full_name || '').toLowerCase().includes(q.toLowerCase())))
  const add = async () => {
    const p = byId[pick]; if (!p) return
    setBusy(true); setNote(null)
    const { error } = await supabase.from('access_assignments').insert({ profile_id: p.id, role_id: role.id, scope_type: 'all', client_ids: [], project_ids: [] })
    setBusy(false)
    if (error) return setNote({ err: true, text: error.message })
    setPick(''); setQ(''); setNote({ text: `Gave ${p.full_name} the ${role.name} role.` }); onChanged()
  }
  const remove = async (a) => {
    if (sure !== a.id) return setSure(a.id)
    setSure(null); setBusy(true); setNote(null)
    const { error } = await supabase.from('access_assignments').delete().eq('id', a.id)
    setBusy(false)
    if (error) return setNote({ err: true, text: error.message })
    setNote({ text: `Took the ${role.name} role away from ${byId[a.profile_id]?.full_name || 'them'}.` }); onChanged()
  }
  return (
    <div style={{ marginTop: 14, border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 14 }}>People with this role</b><span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>{rows.length}</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {rows.length === 0 && <span className="page-sub" style={{ margin: 0, fontSize: 13 }}>Nobody has this role yet.</span>}
        {rows.map(a => (
          <span key={a.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 6px 4px 11px', borderRadius: 999, background: 'var(--canvas)', border: '1px solid var(--line)', fontSize: 13 }}>
            {byId[a.profile_id]?.full_name || 'Someone'}{a.scope_type === 'scoped' && <span className="page-sub" style={{ margin: 0, fontSize: 11 }}>· some clients</span>}
            {canGive && !(role.is_owner && rows.length <= 1) && (
              <button type="button" disabled={busy} onClick={() => remove(a)} title="Take this role away" aria-label={'Remove ' + (byId[a.profile_id]?.full_name || '')}
                style={{ border: 0, background: sure === a.id ? '#B42318' : 'transparent', color: sure === a.id ? '#fff' : 'var(--ink-soft)', borderRadius: 999, padding: sure === a.id ? '1px 8px' : '0 6px', cursor: 'pointer', fontSize: sure === a.id ? 11.5 : 14, fontWeight: 700 }}>
                {sure === a.id ? 'Remove?' : '×'}
              </button>
            )}
          </span>
        ))}
      </div>
      {canGive ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input value={q} onChange={e => { setQ(e.target.value); setPick('') }} placeholder="Find a person…" style={{ height: 36, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 13.5, width: 180, background: 'var(--surface)', color: 'var(--ink)' }} />
          <select value={pick} onChange={e => setPick(e.target.value)} style={{ height: 36, border: '1px solid var(--line)', borderRadius: 8, padding: '0 8px', font: 'inherit', fontSize: 13.5, minWidth: 220, background: 'var(--surface)', color: 'var(--ink)' }}>
            <option value="">{options.length ? `Pick a person (${options.length})` : 'Nobody else to add'}</option>
            {options.map(p => <option key={p.id} value={p.id}>{p.full_name}{p.job_title ? ` — ${p.job_title}` : ''}</option>)}
          </select>
          <button className="btn btn-primary" disabled={!pick || busy} onClick={add}>{busy ? 'Saving…' : '+ Add to role'}</button>
          <span className="page-sub" style={{ margin: 0, fontSize: 12 }}>Which clients and projects they see is set on the Client & project access tab.</span>
        </div>
      ) : <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>{role.is_owner ? 'Only Owners can make someone an Owner.' : 'You need the “Give people roles” box (and to be allowed to hand out this role) to add people here.'}</span>}
      {note && <div role="status" style={{ fontSize: 13, color: note.err ? '#B42318' : '#1F6B3A' }}>{note.text}</div>}
    </div>
  )
}
