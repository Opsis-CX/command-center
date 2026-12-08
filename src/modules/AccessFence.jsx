import React, { useEffect, useMemo, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm } from '../lib/permissions'
import { useAuth } from '../lib/auth'
import { loadAccountTags, TagChip } from './AccountTags'

// ============================================================
// CLIENT & PROJECT ACCESS — "the fence" (Brittney, 12/3)
// Whatever someone's role or boxes allow, they only ever see data for the clients and projects checked here.
// Boxes decide WHAT they can do; this decides WHOSE data. Enforced in the database (access_fence +
// _fence_* helpers on every client/project table and function); this screen only edits it.
// Everyone new starts with nothing picked. People who existed on 12/3 started at "Every client and project".
// Owners always see everything. You can only hand out clients/projects you can see yourself.
// ============================================================

const OPSIS_WS = '9726e6eb-1364-4dba-8ddb-10c07a408ecb'
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }

export default function AccessFence() {
  const { user } = useAuth()
  const canFenceView = hasPerm('admin.fence_view') || hasPerm('admin.fence_edit')
  const canEdit = hasPerm('admin.fence_edit')
  // 12/4: client workspaces are picked separately (own boxes) — opening a workspace is not tied to seeing a client's data
  const canWsView = hasPerm('admin.ws_access_view') || hasPerm('admin.ws_access_edit')
  const canWsEdit = hasPerm('admin.ws_access_edit')
  const [workspaces, setWorkspaces] = useState([])
  const [myWs, setMyWs] = useState({ all: false, ids: [] })
  const [wsDraft, setWsDraft] = useState(null)
  const [wsMsg, setWsMsg] = useState(null)
  const [wsBusy, setWsBusy] = useState(false)
  const [wsHist, setWsHist] = useState([])
  const [people, setPeople] = useState([])
  const [owners, setOwners] = useState(new Set())
  const [fences, setFences] = useState({})
  const [clients, setClients] = useState([])
  const [projects, setProjects] = useState([])
  const [mine, setMine] = useState({ all: false })
  const [sel, setSel] = useState(null)
  const [q, setQ] = useState('')
  const [draft, setDraft] = useState(null)
  const [open, setOpen] = useState({})
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [hist, setHist] = useState([])
  // 12/4: account tags keep this list to the internal team by default
  const [tags, setTags] = useState([])
  const [byPerson, setByPerson] = useState({})
  const [show, setShow] = useState('fence')

  const load = useCallback(async () => {
    const [p, a, f, c, pr, m, w, mw] = await Promise.all([
      supabase.from('profiles').select('id, full_name, job_title').eq('is_active', true).is('client_id', null).order('full_name'),
      supabase.from('access_assignments').select('profile_id, access_roles(is_owner, archived_at)'),
      supabase.from('access_fence').select('*'),
      supabase.from('clients').select('id, name, is_internal').is('archived_at', null).order('name'),   // same list as the Clients tab (archived ones drop off)
      supabase.from('projects').select('id, name, client_id').is('deleted_at', null).order('name'),
      supabase.rpc('my_fence'),
      supabase.from('clients').select('id, name, portal_name').not('portal_name', 'is', null).neq('id', OPSIS_WS).order('portal_name'),
      supabase.rpc('my_ws_pick'),
    ])
    setPeople(p.data || [])
    setOwners(new Set((a.data || []).filter(x => x.access_roles?.is_owner && !x.access_roles?.archived_at).map(x => x.profile_id)))
    setFences(Object.fromEntries((f.data || []).map(x => [x.profile_id, x])))
    setClients(c.data || [])
    setProjects(pr.data || [])
    setMine(m.data || { all: false })
    setWorkspaces(w.data || [])
    setMyWs(mw.data || { all: false, ids: [] })
    const t = await loadAccountTags(); setTags(t.tags); setByPerson(t.byPerson)
  }, [])
  useEffect(() => { load() }, [load])

  const projOf = useMemo(() => {
    const m = {}
    projects.forEach(p => { (m[p.client_id || '_none'] = m[p.client_id || '_none'] || []).push(p) })
    return m
  }, [projects])
  const cName = useMemo(() => Object.fromEntries(clients.map(c => [c.id, c.name])), [clients])
  // 12/8 (Brittney): look like the Clients tab — one row per client with its dropdown. Older "GarageCo: Web Leads"-style
  // clients (kept as separate clients for invoicing) sit inside their parent's dropdown instead of as their own rows.
  const { subsOf, isSub } = useMemo(() => {
    const byName = Object.fromEntries(clients.map(c => [c.name.trim().toLowerCase(), c.id]))
    const subsOf = {}, isSub = {}
    clients.forEach(c => {
      const m = c.name.match(/^(.+?):\s+(.+)$/)
      const parent = m && byName[m[1].trim().toLowerCase()]
      if (parent && parent !== c.id) { (subsOf[parent] = subsOf[parent] || []).push({ id: c.id, name: m[2].trim() }); isSub[c.id] = parent }
    })
    return { subsOf, isSub }
  }, [clients])

  const toDraft = (f) => f ? { mode: f.mode, client_ids: [...(f.client_ids || [])], project_ids: [...(f.project_ids || [])], internal_all: !!f.internal_all }
    : { mode: 'some', client_ids: [], project_ids: [], internal_all: false }

  const toWs = (f) => f ? { ws_mode: f.ws_mode || 'some', ws_ids: [...(f.ws_ids || [])] } : { ws_mode: 'some', ws_ids: [] }
  const loadWsHist = async (pid) => {
    const { data } = await supabase.from('access_ws_history').select('changed_at, changed_by, after').eq('profile_id', pid).order('changed_at', { ascending: false }).limit(5)
    setWsHist(data || [])
  }
  const pick = async (p) => {
    setSel(p); setMsg(null); setOpen({}); setWsMsg(null)
    setDraft(toDraft(fences[p.id]))
    setWsDraft(toWs(fences[p.id]))
    if (canWsView) loadWsHist(p.id)
    const { data } = await supabase.from('access_fence_history').select('changed_at, changed_by, after').eq('profile_id', p.id).order('changed_at', { ascending: false }).limit(5)
    setHist(data || [])
  }

  const wsSummary = (f) => !canWsView ? '' : !f || (f.ws_mode !== 'all' && !(f.ws_ids || []).length) ? ' · No client workspaces'
    : f.ws_mode === 'all' ? ' · Every workspace' : ` · ${f.ws_ids.length} workspace${f.ws_ids.length === 1 ? '' : 's'}`
  const summary = (pid) => {
    if (owners.has(pid)) return 'Owner · sees everything'
    const f = fences[pid]
    if (!canFenceView) return (wsSummary(f) || ' · ').slice(3)
    if (!f) return 'Nothing picked yet' + wsSummary(f)
    if (f.mode === 'all') return 'Every client and project' + wsSummary(f)
    const names = []
    ;(f.client_ids || []).forEach(id => names.push(isSub[id] ? `${cName[isSub[id]] || 'Client'} › ${(cName[id] || '').replace(/^.+?:\s+/, '')}` : (cName[id] || 'Client')))
    const byClient = {}
    ;(f.project_ids || []).forEach(id => { const pr = projects.find(x => x.id === id); if (pr) { const k = pr.client_id || '_none'; byClient[k] = (byClient[k] || 0) + 1 } })
    Object.entries(byClient).forEach(([k, n]) => { if (!(f.client_ids || []).includes(k)) names.push(`${k === '_none' ? 'Internal' : (cName[k] || 'Client')} (${n} project${n === 1 ? '' : 's'})`) })
    if (f.internal_all) names.push('All internal projects')
    return (names.length ? names.join(' · ') : 'Nothing picked yet') + wsSummary(f)
  }

  // ---- editing helpers ----
  const set = (patch) => setDraft(d => ({ ...d, ...patch }))
  const subIds = (cid) => (subsOf[cid] || []).map(x => x.id)
  const stateOf = (cid) => {
    if (cid === '_none') return draft.internal_all ? 'all' : ((projOf._none || []).some(p => draft.project_ids.includes(p.id)) ? 'some' : 'off')
    const subs = subIds(cid), whole = draft.client_ids.includes(cid)
    if (whole && subs.every(id => draft.client_ids.includes(id))) return 'all'
    return whole || subs.some(id => draft.client_ids.includes(id)) || (projOf[cid] || []).some(p => draft.project_ids.includes(p.id)) ? 'some' : 'off'
  }
  const theirs = (cid) => (projOf[cid] || []).map(p => p.id)
  const setClient = (cid, to) => {
    const ids = theirs(cid), subs = subIds(cid)
    const rest = draft.project_ids.filter(id => !ids.includes(id) && !subs.some(sid => theirs(sid).includes(id)))
    if (cid === '_none') return set({ internal_all: to === 'all', project_ids: rest, client_ids: to === 'all' ? [...new Set([...draft.client_ids, ...(internalId ? [internalId] : [])])] : draft.client_ids.filter(x => x !== internalId) })
    const without = draft.client_ids.filter(x => x !== cid && !subs.includes(x))
    set({ client_ids: to === 'all' ? [...without, cid, ...subs] : without, project_ids: rest })
  }
  const toggleProject = (cid, pid) => {
    let { client_ids, project_ids, internal_all } = draft
    // turning one project off while the whole client is on: switch to "some" with every other project still on
    if (cid === '_none' ? internal_all : client_ids.includes(cid)) {
      project_ids = [...new Set([...project_ids, ...theirs(cid)])]
      if (cid === '_none') internal_all = false; else client_ids = client_ids.filter(x => x !== cid)
    }
    project_ids = project_ids.includes(pid) ? project_ids.filter(x => x !== pid) : [...project_ids, pid]
    set({ client_ids, project_ids, internal_all })
  }
  const toggleSub = (sid) => set({ client_ids: draft.client_ids.includes(sid) ? draft.client_ids.filter(x => x !== sid) : [...draft.client_ids, sid] })
  const copyFrom = (pid) => {
    if (!pid) return
    if (owners.has(pid)) return set({ mode: 'all', client_ids: [], project_ids: [], internal_all: false })
    setDraft(toDraft(fences[pid]))
  }

  const save = async () => {
    if (draft.mode === 'some' && !draft.client_ids.length && !draft.project_ids.length && !draft.internal_all) {
      if (!window.confirm(`${sel.full_name} will see no client or project data at all. Save anyway?`)) return
    }
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('access_fence_set', { p_profile: sel.id, p_mode: draft.mode, p_clients: draft.client_ids, p_projects: draft.project_ids, p_internal_all: draft.internal_all })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: `Saved what ${sel.full_name.split(' ')[0]} can see.` })
    await load()
    const { data } = await supabase.from('access_fence_history').select('changed_at, changed_by, after').eq('profile_id', sel.id).order('changed_at', { ascending: false }).limit(5)
    setHist(data || [])
  }

  const saveWs = async () => {
    if (wsDraft.ws_mode === 'some' && !wsDraft.ws_ids.length) {
      if (!window.confirm(`${sel.full_name} won't be able to open any client workspace. Save anyway?`)) return
    }
    setWsBusy(true); setWsMsg(null)
    const { error } = await supabase.rpc('access_ws_set', { p_profile: sel.id, p_mode: wsDraft.ws_mode, p_ids: wsDraft.ws_ids })
    setWsBusy(false)
    if (error) return setWsMsg({ kind: 'err', text: error.message })
    setWsMsg({ kind: 'ok', text: `Saved which workspaces ${sel.full_name.split(' ')[0]} can open.` })
    await load(); loadWsHist(sel.id)
  }
  const toggleWs = (id) => setWsDraft(d => ({ ...d, ws_ids: d.ws_ids.includes(id) ? d.ws_ids.filter(x => x !== id) : [...d.ws_ids, id] }))
  const canGiveWs = (id) => myWs.all || (myWs.ids || []).includes(id)
  const clientSeen = (id) => draft && (draft.mode === 'all' || draft.client_ids.includes(id) || (projOf[id] || []).some(p => draft.project_ids.includes(p.id)))

  const liveTags = tags.filter(t => !t.archived_at)
  const tagsOf = (pid) => (byPerson[pid] || []).map(id => liveTags.find(t => t.id === id)).filter(Boolean)
  const inShow = (p) => {
    const mt = tagsOf(p.id)
    if (show === 'all') return true
    if (show === 'none') return !mt.length
    if (show === 'fence') return mt.some(t => t.show_in_fence)
    return mt.some(t => t.id === show)
  }
  const untagged = people.filter(p => !tagsOf(p.id).length).length
  const shown = people.filter(p => inShow(p) && (!q || (p.full_name || '').toLowerCase().includes(q.toLowerCase())))
  const isOwner = sel && owners.has(sel.id)
  const isMe = sel && sel.id === user?.id
  const locked = !canEdit || isOwner || (isMe && !isOwnerSelf(owners, user))
  const wsLocked = !canWsEdit || isOwner || (isMe && !isOwnerSelf(owners, user))
  const wsDirty = sel && wsDraft && JSON.stringify(toWs(fences[sel.id])) !== JSON.stringify(wsDraft)
  const dirty = sel && draft && JSON.stringify(toDraft(fences[sel.id])) !== JSON.stringify(draft)
  // 12/8: the built-in Internal client isn't listed as a client; the "Internal" row covers it plus the internal boards
  const internalId = (clients.find(c => c.is_internal) || {}).id
  const groups = [...clients.filter(c => !isSub[c.id] && !c.is_internal).map(c => ({ id: c.id, name: c.name })), { id: '_none', name: 'Internal' }]
  const pickedCount = draft ? groups.filter(g => stateOf(g.id) !== 'off').length : 0
  const first = sel ? (sel.full_name || '').split(' ')[0] : ''
  const scopeText = !draft ? '' : draft.mode === 'all' ? 'every client' : pickedCount ? `the ${pickedCount} checked` : 'nothing yet'

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        <b>This is the fence around everything else.</b> Whatever a person's role or boxes allow, they only ever see data for the clients and projects checked here: dashboards, reports, calls, scorecards, the wallboard, tasks and exports. Which client workspaces they can open is picked separately below. Boxes decide <i>what</i> they can do; this decides <i>whose data</i> and <i>which workspaces</i>. Owners always see everything. Everyone new starts with nothing.
      </div>

      <div className="rm">
        <div className="rm-list" style={box}>
          <div className="rm-list-head" style={{ display: 'grid', gap: 8 }}>
            <select value={show} onChange={e => setShow(e.target.value)} aria-label="Show people tagged"
              style={{ height: 38, padding: '0 10px', border: '1px solid var(--line)', borderRadius: 9, font: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }}>
              <option value="fence">Tags that show here ({people.filter(p => tagsOf(p.id).some(t => t.show_in_fence)).length})</option>
              {liveTags.map(t => <option key={t.id} value={t.id}>{t.name} ({people.filter(p => tagsOf(p.id).some(x => x.id === t.id)).length})</option>)}
              <option value="none">No account tag ({untagged})</option>
              <option value="all">Everyone ({people.length})</option>
            </select>
            <input className="rm-search" placeholder="Search people…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search people" />
          </div>
          <div style={{ maxHeight: 'calc(100vh - 300px)', overflow: 'auto' }}>
            {shown.map(p => (
              <button key={p.id} className={'rm-role' + (sel?.id === p.id ? ' on' : '')} onClick={() => pick(p)} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%', alignItems: 'center' }}><b style={{ fontSize: 13.5 }}>{p.full_name}</b><span style={{ display: 'flex', gap: 4 }}>{tagsOf(p.id).map(t => <TagChip key={t.id} tag={t} />)}</span></span>
                <span className="page-sub" style={{ fontSize: 12, textAlign: 'left' }}>{summary(p.id)}</span>
              </button>
            ))}
            {!shown.length && <div className="page-sub" style={{ padding: 16, fontSize: 13 }}>Nobody here.</div>}
          </div>
          {show === 'fence' && untagged > 0 && <div style={{ padding: '10px 14px', fontSize: 12.5, background: '#FFF8E6', color: '#7A4B00', borderTop: '1px solid var(--line)' }}>{untagged} {untagged === 1 ? 'person has' : 'people have'} no account tag, so they don't show here. Tag them on the People tab, or pick "No account tag" above.</div>}
        </div>

        {!sel || !draft ? (
          <div style={{ ...box, padding: 28, textAlign: 'center' }} className="page-sub">Pick someone on the left to see and change which clients, projects and workspaces they can see.</div>
        ) : (
          <div style={{ display: 'grid', gap: 14 }}>
            {canFenceView && <div style={{ ...box, padding: 18, display: 'grid', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>What {first} can see</h2>
                {isOwner && <span className="rm-badge">Owner</span>}
              </div>
              {isOwner && <div className="rm-msg" style={{ background: '#FFFBEB', color: '#92400E', margin: 0 }}>👑 Owners always see every client and project.</div>}
              {isMe && !isOwner && <div className="rm-msg" style={{ background: '#FFFBEB', color: '#92400E', margin: 0 }}>You can't change your own Client & project access. Ask an owner.</div>}
              {!canEdit && !isOwner && <div className="page-sub" style={{ fontSize: 12.5 }}>You can look, but you don't have the box to change Client & project access.</div>}

              {!isOwner && (
                <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 14 }}>
                  <div style={{ display: 'grid', gap: 8 }}>
                    <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, alignItems: 'start', fontSize: 14, cursor: 'pointer' }}>
                      <input type="radio" name="fence" checked={draft.mode === 'all'} disabled={!mine.all} onChange={() => set({ mode: 'all' })} style={{ margin: '3px 0 0' }} />
                      <span><b>Every client and project</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{mine.all ? 'Including new clients and projects added later.' : "Only someone who can see every client can give this."}</span></span>
                    </label>
                    <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, alignItems: 'start', fontSize: 14, cursor: 'pointer' }}>
                      <input type="radio" name="fence" checked={draft.mode === 'some'} onChange={() => set({ mode: 'some' })} style={{ margin: '3px 0 0' }} />
                      <span><b>Only the ones checked below</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Nothing new is added unless you check it.</span></span>
                    </label>
                  </div>

                  {draft.mode === 'some' && (
                    <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 14px', background: 'var(--canvas)', fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>
                        <span>Clients & projects</span><span>{pickedCount} of {groups.length}</span>
                      </div>
                      {groups.map(g => {
                        const st = stateOf(g.id), list = projOf[g.id] || [], subs = subsOf[g.id] || []
                        const whole = g.id === '_none' ? draft.internal_all : draft.client_ids.includes(g.id)
                        const total = list.length + subs.length
                        const n = (whole ? list.length : list.filter(p => draft.project_ids.includes(p.id)).length) + subs.filter(x => draft.client_ids.includes(x.id)).length
                        return (
                          <div key={g.id} style={{ borderTop: '1px solid var(--line)' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '17px 1fr auto', gap: 10, alignItems: 'center', padding: '9px 14px' }}>
                              <input type="checkbox" className="rm-cb" checked={st !== 'off'} ref={el => { if (el) el.indeterminate = st === 'some' }} onChange={() => setClient(g.id, st === 'off' ? 'all' : 'off')} aria-label={g.name} />
                              <button type="button" onClick={() => total && setOpen(o => ({ ...o, [g.id]: !o[g.id] }))} aria-expanded={!!open[g.id]}
                                style={{ display: 'flex', alignItems: 'center', gap: 8, border: 0, background: 'none', padding: 0, font: 'inherit', color: 'inherit', textAlign: 'left', cursor: total ? 'pointer' : 'default' }}>
                                {total > 0 && <span aria-hidden="true" style={{ display: 'inline-block', fontSize: 11, opacity: .7, transition: 'transform .15s ease', transform: open[g.id] ? 'rotate(90deg)' : 'none' }}>▸</span>}
                                <span style={{ fontSize: 13.5, fontWeight: 700 }}>{g.name} <span className="page-sub" style={{ fontWeight: 400, fontSize: 12.5 }}>· {st === 'all' ? (total ? 'everything, including new projects' : 'everything for this client') : st === 'some' ? `${n} of ${total}` : 'not visible'}</span></span>
                              </button>
                              <span className="page-sub" style={{ margin: 0, fontSize: 12 }}>{total ? `${total} project${total === 1 ? '' : 's'}` : ''}</span>
                            </div>
                            {open[g.id] && (
                              <div style={{ padding: '0 14px 10px 41px', display: 'grid', gap: 6 }}>
                                {list.map(p => (
                                  <label key={p.id} style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, alignItems: 'center', fontSize: 13.5, cursor: 'pointer' }}>
                                    <input type="checkbox" className="rm-cb" checked={whole || draft.project_ids.includes(p.id)} onChange={() => toggleProject(g.id, p.id)} />
                                    <span>{p.name}</span>
                                  </label>
                                ))}
                                {subs.map(x => (
                                  <label key={x.id} style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, alignItems: 'center', fontSize: 13.5, cursor: 'pointer' }}>
                                    <input type="checkbox" className="rm-cb" checked={draft.client_ids.includes(x.id)} onChange={() => toggleSub(x.id)} />
                                    <span>{x.name} <span className="page-sub" style={{ margin: 0, fontSize: 11.5 }}>· billed separately</span></span>
                                  </label>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
                    {dirty && <button className="btn btn-ghost" onClick={() => setDraft(toDraft(fences[sel.id]))}>Undo changes</button>}
                    <select value="" onChange={e => copyFrom(e.target.value)} aria-label="Copy from another person"
                      style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 9, font: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }}>
                      <option value="">Copy from another person…</option>
                      {people.filter(p => p.id !== sel.id).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                    </select>
                  </div>
                </fieldset>
              )}
              {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}
            </div>}

            {canWsView && wsDraft && (
              <div style={{ ...box, padding: 18, display: 'grid', gap: 14 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 18 }}>Client workspaces {first} can open</h2>
                  <div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>Which client workspaces show in {first}'s workspace switcher and can be opened. Separate from the client data above. The Opsis CX workspace has its own box in their role.</div>
                </div>
                {isOwner ? <div className="rm-msg" style={{ background: '#FFFBEB', color: '#92400E', margin: 0 }}>👑 Owners can open every workspace.</div> : (
                  <fieldset disabled={wsLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 14 }}>
                    {isMe && <div className="rm-msg" style={{ background: '#FFFBEB', color: '#92400E', margin: 0 }}>You can't change your own workspaces. Ask an owner.</div>}
                    {!canWsEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>You can look, but you don't have the box to change which workspaces someone can open.</div>}
                    <div style={{ display: 'grid', gap: 8 }}>
                      <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, alignItems: 'start', fontSize: 14, cursor: 'pointer' }}>
                        <input type="radio" name="wsmode" checked={wsDraft.ws_mode === 'all'} disabled={!myWs.all} onChange={() => setWsDraft(d => ({ ...d, ws_mode: 'all' }))} style={{ margin: '3px 0 0' }} />
                        <span><b>Every client workspace</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{myWs.all ? 'Including new workspaces added later.' : 'Only someone who can open every workspace can give this.'}</span></span>
                      </label>
                      <label style={{ display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, alignItems: 'start', fontSize: 14, cursor: 'pointer' }}>
                        <input type="radio" name="wsmode" checked={wsDraft.ws_mode === 'some'} onChange={() => setWsDraft(d => ({ ...d, ws_mode: 'some' }))} style={{ margin: '3px 0 0' }} />
                        <span><b>Only the ones checked below</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>New workspaces aren't added unless you check them.</span></span>
                      </label>
                    </div>
                    {wsDraft.ws_mode === 'some' && (
                      <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 14px', background: 'var(--canvas)', fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>
                          <span>Client workspaces</span><span>{wsDraft.ws_ids.length} of {workspaces.length}</span>
                        </div>
                        {workspaces.map(w => {
                          const on = wsDraft.ws_ids.includes(w.id), giveable = canGiveWs(w.id)
                          return (
                            <label key={w.id} style={{ borderTop: '1px solid var(--line)', display: 'grid', gridTemplateColumns: '17px 1fr', gap: 10, alignItems: 'center', padding: '9px 14px', cursor: giveable ? 'pointer' : 'not-allowed' }}>
                              <input type="checkbox" className="rm-cb" checked={on} disabled={!giveable && !on} onChange={() => toggleWs(w.id)} />
                              <span style={{ fontSize: 13.5, fontWeight: 700 }}>{w.portal_name}
                                {!giveable && <span className="page-sub" style={{ fontWeight: 400, fontSize: 12.5 }}> · you can't open this one yourself</span>}
                                {on && canFenceView && !clientSeen(w.id) && <span style={{ fontWeight: 400, fontSize: 12.5, color: '#92400E' }}> · can open it, but sees no data until {w.name} is checked above</span>}
                              </span>
                            </label>
                          )
                        })}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <button className="btn btn-primary" disabled={wsBusy || !wsDirty} onClick={saveWs}>{wsBusy ? 'Saving…' : 'Save workspaces'}</button>
                      {wsDirty && <button className="btn btn-ghost" onClick={() => setWsDraft(toWs(fences[sel.id]))}>Undo changes</button>}
                      <select value="" onChange={e => { const id = e.target.value; if (id) setWsDraft(owners.has(id) ? { ws_mode: 'all', ws_ids: [] } : toWs(fences[id])) }} aria-label="Copy workspaces from another person"
                        style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 9, font: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }}>
                        <option value="">Copy workspaces from another person…</option>
                        {people.filter(p => p.id !== sel.id).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                      </select>
                    </div>
                  </fieldset>
                )}
                {wsMsg && <div className="rm-msg" style={{ margin: 0, background: wsMsg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: wsMsg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{wsMsg.text}</div>}
                {wsHist.length > 0 && (
                  <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, fontSize: 12.5 }} className="page-sub">
                    <b style={{ color: 'var(--ink)' }}>Recent changes</b>
                    {wsHist.map((h, i) => (
                      <div key={i}>{new Date(h.changed_at).toLocaleString()} · {(people.find(p => p.id === h.changed_by)?.full_name) || 'Someone'} set it to {h.after?.ws_mode === 'all' ? 'every client workspace' : `${(h.after?.ws_ids || []).length} workspace(s)`}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!isOwner && canFenceView && (
              <div style={{ ...box, padding: 18, display: 'grid', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>What this means for {first}</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, fontSize: 13.5, lineHeight: 1.45 }}>
                  <div style={{ border: '1px solid var(--line)', borderRadius: 9, padding: '10px 12px' }}><b>Workspace switcher</b><br />{canWsView ? (wsDraft?.ws_mode === 'all' ? 'Every client workspace' : wsDraft?.ws_ids.length ? `${wsDraft.ws_ids.length} client workspace${wsDraft.ws_ids.length === 1 ? '' : 's'} (picked above)` : 'No client workspaces') : 'Picked separately'}</div>
                  <div style={{ border: '1px solid var(--line)', borderRadius: 9, padding: '10px 12px' }}><b>Dashboards, calls & scorecards</b><br />Only data for {scopeText}</div>
                  <div style={{ border: '1px solid var(--line)', borderRadius: 9, padding: '10px 12px' }}><b>Tasks & projects</b><br />Only projects checked above</div>
                  <div style={{ border: '1px solid var(--line)', borderRadius: 9, padding: '10px 12px' }}><b>All-client pages</b><br />{draft.mode === 'all' ? 'Allowed (if their boxes allow)' : 'Finance, call QA overview, WFM and billing reports cover every client, so they stay closed'}</div>
                </div>
                <p className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>Their boxes still apply on top: if they can't export, they can't export — even for a client they can see.</p>
                {hist.length > 0 && (
                  <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, fontSize: 12.5 }} className="page-sub">
                    <b style={{ color: 'var(--ink)' }}>Recent changes</b>
                    {hist.map((h, i) => (
                      <div key={i}>{new Date(h.changed_at).toLocaleString()} · {(people.find(p => p.id === h.changed_by)?.full_name) || 'Someone'} set it to {h.after?.mode === 'all' ? 'every client and project' : 'only some'}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function isOwnerSelf(owners, user) { return !!user && owners.has(user.id) }
