import React, { useEffect, useMemo, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm } from '../lib/permissions'
import { loadAccountTags, TagChip } from './AccountTags'

// ============================================================
// POOLS (Brittney, 12/4) — the agent side of Client & project access.
// A pool = a group of agents tied to work. Members see the clients/projects the pool covers
// (added to their access in the database: _fence_clients/_fence_projects include pools), and pools
// are what gets invited to schedules (and later KB folders, chat, polls, courses, certifications, the dialer).
// Only people with an account tag that shows in Pools can be members.
// Boxes: pools.view / create / edit / covers / members / hide / history / schedules.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const inp = { height: 38, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)' }
const lab = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }
const blank = { name: '', description: '', client_ids: [], project_ids: [] }

export default function Pools() {
  const can = {
    create: hasPerm('pools.create'), edit: hasPerm('pools.edit'), covers: hasPerm('pools.covers'), members: hasPerm('pools.members'),
    hide: hasPerm('pools.hide'), history: hasPerm('pools.history'), schedules: hasPerm('pools.schedules'),
  }
  const [pools, setPools] = useState([])
  const [members, setMembers] = useState([])
  const [people, setPeople] = useState([])
  const [tags, setTags] = useState([])
  const [byPerson, setByPerson] = useState({})
  const [clients, setClients] = useState([])
  const [projects, setProjects] = useState([])
  const [mine, setMine] = useState({ all: false, clients: [], projects: [] })
  const [schedules, setSchedules] = useState([])
  const [invites, setInvites] = useState([])
  const [selId, setSelId] = useState(null)   // pool id, or 'new'
  const [draft, setDraft] = useState(null)
  const [open, setOpen] = useState({})
  const [q, setQ] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [addQ, setAddQ] = useState('')
  const [addPick, setAddPick] = useState(new Set())
  const [hist, setHist] = useState([])
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [po, pm, pr, cl, pj, my, t, sc, sp] = await Promise.all([
      supabase.from('pools').select('*').order('name'),
      supabase.from('pool_members').select('pool_id, profile_id'),
      supabase.from('profiles').select('id, full_name, job_title, role').eq('is_active', true).is('client_id', null).order('full_name'),
      supabase.from('clients').select('id, name').order('name'),
      supabase.from('projects').select('id, name, client_id').is('deleted_at', null).order('name'),
      supabase.rpc('my_fence'),
      loadAccountTags(),
      supabase.from('schedules').select('id, week_start_date, status, client_id, project_id, call_type_id').order('week_start_date', { ascending: false }),
      supabase.from('schedule_pools').select('schedule_id, pool_id'),
    ])
    setPools(po.data || []); setMembers(pm.data || []); setPeople(pr.data || []); setClients(cl.data || []); setProjects(pj.data || [])
    setMine(my.data || { all: false, clients: [], projects: [] }); setTags(t.tags); setByPerson(t.byPerson)
    setSchedules(sc.data || []); setInvites(sp.data || [])
    return po.data || []
  }, [])
  useEffect(() => { load() }, [load])

  const cName = useMemo(() => Object.fromEntries(clients.map(c => [c.id, c.name])), [clients])
  const pName = useMemo(() => Object.fromEntries(projects.map(p => [p.id, p.name])), [projects])
  const projOf = useMemo(() => { const m = {}; projects.forEach(p => { if (p.client_id) (m[p.client_id] = m[p.client_id] || []).push(p) }); return m }, [projects])
  const poolTagIds = tags.filter(t => !t.archived_at && t.show_in_pools).map(t => t.id)
  const poolPeople = people.filter(p => (byPerson[p.id] || []).some(id => poolTagIds.includes(id)))
  const sel = pools.find(p => p.id === selId) || null
  const memberIds = (pid) => members.filter(m => m.pool_id === pid).map(m => m.profile_id)
  const coversText = (p) => {
    const parts = (p.client_ids || []).map(id => cName[id] || 'Client')
    const byC = {}
    ;(p.project_ids || []).forEach(id => { const pj = projects.find(x => x.id === id); if (pj && !(p.client_ids || []).includes(pj.client_id)) (byC[pj.client_id] = byC[pj.client_id] || []).push(pj.name) })
    Object.entries(byC).forEach(([c, names]) => parts.push(`${cName[c] || 'Client'} · ${names.join(', ')}`))
    return parts.join(' · ') || 'Covers nothing yet'
  }
  const canSee = (cid) => mine.all || (mine.clients || []).includes(cid)
  const canSeeProj = (pid) => mine.all || (mine.projects || []).includes(pid)

  const pick = async (p) => {
    setMsg(null); setOpen({}); setAddPick(new Set()); setAddQ('')
    if (p === 'new') { setSelId('new'); setDraft({ ...blank }); setHist([]); return }
    setSelId(p.id)
    setDraft({ name: p.name, description: p.description || '', client_ids: [...(p.client_ids || [])], project_ids: [...(p.project_ids || [])] })
    // open the clients that have single projects picked
    const o = {}; (p.project_ids || []).forEach(id => { const pj = projects.find(x => x.id === id); if (pj) o[pj.client_id] = true }); setOpen(o)
    if (can.history) {
      const { data } = await supabase.from('pool_history').select('*').eq('pool_id', p.id).order('changed_at', { ascending: false }).limit(8)
      setHist(data || [])
    }
  }
  const run = async (fn, ok) => {
    setBusy(true); setMsg(null)
    const res = await fn()
    setBusy(false)
    if (res.error) { setMsg({ kind: 'err', text: res.error.message }); return null }
    if (ok) setMsg({ kind: 'ok', text: ok })
    return res
  }

  // ---- covers editing ----
  const stOf = (cid) => draft.client_ids.includes(cid) ? 'all' : (projOf[cid] || []).some(p => draft.project_ids.includes(p.id)) ? 'some' : 'off'
  const setClient = (cid, on) => {
    const ids = (projOf[cid] || []).map(p => p.id)
    setDraft(d => ({ ...d, client_ids: on ? [...new Set([...d.client_ids, cid])] : d.client_ids.filter(x => x !== cid), project_ids: d.project_ids.filter(x => !ids.includes(x)) }))
  }
  const toggleProj = (cid, pid) => setDraft(d => {
    let { client_ids, project_ids } = d
    if (client_ids.includes(cid)) { client_ids = client_ids.filter(x => x !== cid); project_ids = [...new Set([...project_ids, ...(projOf[cid] || []).map(p => p.id)])] }
    project_ids = project_ids.includes(pid) ? project_ids.filter(x => x !== pid) : [...project_ids, pid]
    return { ...d, client_ids, project_ids }
  })

  const save = async () => {
    const res = await run(() => supabase.rpc('pool_save', { p_id: selId === 'new' ? null : selId, p_name: draft.name, p_description: draft.description, p_clients: draft.client_ids, p_projects: draft.project_ids }),
      `Saved ${draft.name}.`)
    if (!res) return
    const list = await load()
    const p = list.find(x => x.id === res.data); if (p) pick(p)
  }
  const setMembers_ = async (ids, on) => {
    const res = await run(() => supabase.rpc('pool_members_set', { p_pool: sel.id, p_profiles: ids, p_on: on }),
      on ? `Added ${ids.length} ${ids.length === 1 ? 'person' : 'people'}.` : 'Removed.')
    if (res) { setAddPick(new Set()); await load() }
  }
  const setInvite = async (scheduleId, on) => {
    const res = await run(() => supabase.rpc('schedule_pool_set', { p_schedule: scheduleId, p_pool: sel.id, p_on: on }), on ? 'Invited to the schedule.' : 'Taken off the schedule.')
    if (res) await load()
  }

  // starter pools from the current schedule lists (one per client + project, newest week)
  const starter = async () => {
    const seen = new Set(), made = []
    const agentSet = new Set(poolPeople.map(p => p.id))
    for (const s of schedules.filter(s => s.status === 'published' && s.client_id && s.project_id)) {
      const k = s.client_id + s.project_id
      if (seen.has(k)) continue
      seen.add(k)
      const name = `${cName[s.client_id] || 'Client'} – ${pName[s.project_id] || 'Project'}`
      if (pools.some(p => p.name.toLowerCase() === name.toLowerCase())) continue
      made.push({ s, name })
    }
    if (!made.length) return setMsg({ kind: 'ok', text: 'Every schedule list already has a pool.' })
    if (!window.confirm(`Create ${made.length} pool${made.length === 1 ? '' : 's'}: ${made.map(m => m.name).join(', ')}? Each covers its project and gets the agents on that schedule's list, and is invited to that schedule.`)) return
    setBusy(true); setMsg(null)
    let err = null
    for (const { s, name } of made) {
      const r = await supabase.rpc('pool_save', { p_id: null, p_name: name, p_description: 'Started from the schedule list', p_clients: [], p_projects: [s.project_id] })
      if (r.error) { err = r.error.message; break }
      const { data: aud } = await supabase.from('schedule_audience').select('profile_id').eq('schedule_id', s.id)
      const ids = [...new Set((aud || []).map(a => a.profile_id).filter(id => agentSet.has(id)))]
      if (ids.length && can.members) { const m = await supabase.rpc('pool_members_set', { p_pool: r.data, p_profiles: ids, p_on: true }); if (m.error) { err = m.error.message; break } }
      if (can.schedules) { const i = await supabase.rpc('schedule_pool_set', { p_schedule: s.id, p_pool: r.data, p_on: true }); if (i.error) { err = i.error.message; break } }
    }
    setBusy(false)
    setMsg(err ? { kind: 'err', text: err } : { kind: 'ok', text: `Created ${made.length} pool${made.length === 1 ? '' : 's'} from the schedule lists.` })
    await load()
  }

  const shown = pools.filter(p => (showHidden || !p.archived_at) && (!q || p.name.toLowerCase().includes(q.toLowerCase())))
  const isNew = selId === 'new'
  const mIds = sel ? memberIds(sel.id) : []
  const dirty = draft && (isNew || (sel && JSON.stringify({ name: sel.name, description: sel.description || '', client_ids: sel.client_ids || [], project_ids: sel.project_ids || [] }) !== JSON.stringify(draft)))
  const canFields = isNew ? can.create : can.edit
  const canCovers = can.covers && (isNew ? can.create : true)
  const addable = poolPeople.filter(p => !mIds.includes(p.id) && (!addQ || p.full_name.toLowerCase().includes(addQ.toLowerCase())))
  const fmtWeek = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''
  const schedName = (s) => `${[cName[s.client_id], pName[s.project_id]].filter(Boolean).join(' – ') || 'No client'} · week of ${fmtWeek(s.week_start_date)}`
  const invitedIds = sel ? invites.filter(i => i.pool_id === sel.id).map(i => i.schedule_id) : []
  const histText = (h) => ({ created: 'created the pool', changed: 'changed the pool', hidden: 'hid the pool', restored: 'brought it back',
    members_added: `added ${(h.detail?.people || []).length} member(s)`, members_removed: `removed ${(h.detail?.people || []).length} member(s)`,
    schedule_invited: 'invited it to a schedule', schedule_removed: 'took it off a schedule' }[h.kind] || h.kind)

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        <b>Pools are the agent side of Client &amp; project access.</b> A pool is a group of agents tied to work. Members can see the clients and projects their pool covers, and pools are what you invite to schedules (knowledge base folders, chat, polls, courses and certifications come next). Their own scorecard, shifts and call reviews show either way. Only people with an account tag that shows in Pools (today: Agent) can be members.
      </div>

      <div className="rm">
        <div className="rm-list" style={box}>
          <div className="rm-list-head" style={{ display: 'flex', gap: 8 }}>
            <input className="rm-search" placeholder="Search pools…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search pools" />
            {can.create && <button className="btn btn-primary" onClick={() => pick('new')}>New pool</button>}
          </div>
          <div style={{ maxHeight: 'calc(100vh - 340px)', overflow: 'auto' }}>
            {shown.map(p => (
              <button key={p.id} className={'rm-role' + (selId === p.id ? ' on' : '')} onClick={() => pick(p)} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, opacity: p.archived_at ? .6 : 1 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 8 }}><b style={{ fontSize: 13.5 }}>{p.name}</b><span className="page-sub" style={{ fontSize: 12 }}>{memberIds(p.id).length} agents</span></span>
                <span className="page-sub" style={{ fontSize: 12, textAlign: 'left' }}>{p.archived_at ? 'Hidden · ' : ''}{coversText(p)}</span>
              </button>
            ))}
            {!shown.length && <div className="page-sub" style={{ padding: 16, fontSize: 13 }}>No pools yet.</div>}
          </div>
          <div style={{ padding: 12, display: 'grid', gap: 8, borderTop: '1px solid var(--line)' }}>
            {can.create && can.covers && <button className="btn btn-ghost" disabled={busy} onClick={starter}>Start pools from today's schedule lists</button>}
            {pools.some(p => p.archived_at) && <button className="btn btn-ghost" onClick={() => setShowHidden(s => !s)}>{showHidden ? 'Hide hidden pools' : 'Show hidden pools'}</button>}
          </div>
        </div>

        {!draft ? (
          <div style={{ ...box, padding: 28, textAlign: 'center' }} className="page-sub">Pick a pool on the left{can.create ? ', or make a new one' : ''}.</div>
        ) : (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ ...box, padding: 18, display: 'grid', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>{isNew ? 'New pool' : sel?.name}</h2>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {!isNew && can.hide && <button className="btn btn-ghost" disabled={busy} onClick={async () => { if (await run(() => supabase.rpc('pool_hide', { p_id: sel.id, p_hide: !sel.archived_at }), sel.archived_at ? 'Brought back.' : 'Hidden. Members lose what it covered until it comes back.')) await load() }}>{sel?.archived_at ? 'Bring back' : 'Hide pool'}</button>}
                  {(canFields || canCovers) && <button className="btn btn-primary" disabled={busy || !dirty || !draft.name.trim()} onClick={save}>{busy ? 'Saving…' : isNew ? 'Create pool' : 'Save'}</button>}
                </div>
              </div>
              <fieldset disabled={!canFields} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 700 }}>Pool name<input style={inp} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="GCo – LSA Leads" /></label>
                <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 700 }}>Description<input style={inp} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} placeholder="Who this pool is for" /></label>
              </fieldset>
              <fieldset disabled={!canCovers} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 0, margin: 0, minWidth: 0, overflow: 'hidden' }}>
                <div style={{ ...lab, padding: '9px 14px', background: 'var(--canvas)', display: 'flex', justifyContent: 'space-between' }}><span>Covers (what members can see)</span>{!can.covers && <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>View only</span>}</div>
                {clients.filter(c => canSee(c.id) || stOf(c.id) !== 'off').map(c => {
                  const st = stOf(c.id), list = projOf[c.id] || []
                  return (
                    <div key={c.id} style={{ borderTop: '1px solid var(--line)' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '17px 1fr auto', gap: 10, alignItems: 'center', padding: '8px 14px' }}>
                        <input type="checkbox" className="rm-cb" checked={st !== 'off'} ref={el => { if (el) el.indeterminate = st === 'some' }} onChange={() => setClient(c.id, st === 'off')} aria-label={c.name} />
                        <span style={{ fontSize: 13.5, fontWeight: 700 }}>{c.name} <span className="page-sub" style={{ fontWeight: 400, fontSize: 12.5 }}>· {st === 'all' ? (list.length ? 'all projects' : 'everything for this client') : st === 'some' ? `${list.filter(p => draft.project_ids.includes(p.id)).length} of ${list.length} projects` : 'not covered'}</span></span>
                        {list.length > 0 && <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }} onClick={() => setOpen(o => ({ ...o, [c.id]: !o[c.id] }))}>{open[c.id] ? 'Hide projects' : 'Pick projects'}</button>}
                      </div>
                      {open[c.id] && (
                        <div style={{ padding: '0 14px 10px 41px', display: 'flex', flexWrap: 'wrap', gap: '6px 18px' }}>
                          {list.map(p => (
                            <label key={p.id} style={{ fontSize: 13.5, display: 'flex', gap: 6, alignItems: 'center', opacity: canSeeProj(p.id) ? 1 : .55 }}>
                              <input type="checkbox" className="rm-cb" disabled={!canSeeProj(p.id)} checked={st === 'all' || draft.project_ids.includes(p.id)} onChange={() => toggleProj(c.id, p.id)} />{p.name}
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </fieldset>
              {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}
            </div>

            {!isNew && sel && (
              <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>Members · {mIds.length}</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                  {mIds.map(id => { const p = people.find(x => x.id === id); return (
                    <div key={id} style={{ border: '1px solid var(--line)', borderRadius: 9, padding: '7px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
                      <span>{p?.full_name || 'Inactive person'}</span>
                      {can.members && <button className="btn btn-ghost" style={{ fontSize: 12, padding: '3px 8px' }} disabled={busy} onClick={() => setMembers_([id], false)}>Remove</button>}
                    </div>) })}
                  {!mIds.length && <div className="page-sub" style={{ fontSize: 13 }}>No members yet.</div>}
                </div>
                {can.members && (
                  <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <b style={{ fontSize: 13.5 }}>Add agents</b>
                      <input style={{ ...inp, width: 200 }} placeholder="Search…" value={addQ} onChange={e => setAddQ(e.target.value)} aria-label="Search agents" />
                      <button className="btn btn-primary" disabled={busy || !addPick.size} onClick={() => setMembers_([...addPick], true)}>Add {addPick.size || ''}</button>
                      <span className="page-sub" style={{ fontSize: 12.5 }}>Only people tagged {tags.filter(t => !t.archived_at && t.show_in_pools).map(t => <TagChip key={t.id} tag={t} />)}</span>
                    </div>
                    <div style={{ maxHeight: 200, overflow: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '4px 12px' }}>
                      {addable.map(p => (
                        <label key={p.id} style={{ fontSize: 13.5, display: 'flex', gap: 8, alignItems: 'center' }}>
                          <input type="checkbox" checked={addPick.has(p.id)} onChange={() => setAddPick(s => { const n = new Set(s); n.has(p.id) ? n.delete(p.id) : n.add(p.id); return n })} />{p.full_name}
                        </label>
                      ))}
                      {!addable.length && <span className="page-sub" style={{ fontSize: 12.5 }}>Nobody else to add.</span>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {!isNew && sel && (
              <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>Where this pool is used</h3>
                <div style={{ display: 'grid', gap: 6 }}>
                  <b style={{ fontSize: 13.5 }}>Schedules</b>
                  <span className="page-sub" style={{ fontSize: 12.5 }}>Members of an invited pool can see and pick up that schedule's shifts (they still need its certification if one is set). The schedule's own list of people still works too.</span>
                  {schedules.filter(s => s.status === 'published' && (invitedIds.includes(s.id) || (s.client_id && canSee(s.client_id)))).slice(0, 12).map(s => (
                    <label key={s.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
                      <input type="checkbox" disabled={!can.schedules || busy} checked={invitedIds.includes(s.id)} onChange={e => setInvite(s.id, e.target.checked)} />{schedName(s)}
                    </label>
                  ))}
                  {!can.schedules && <span className="page-sub" style={{ fontSize: 12.5 }}>You can look, but you don't have the box to invite pools to schedules.</span>}
                </div>
                <div className="page-sub" style={{ fontSize: 12.5 }}>Knowledge base folders, chat, polls, courses, certifications and the dialer will be able to use pools next.</div>
              </div>
            )}

            {!isNew && can.history && hist.length > 0 && (
              <div style={{ ...box, padding: 18, fontSize: 12.5 }} className="page-sub">
                <b style={{ color: 'var(--ink)' }}>Recent changes</b>
                {hist.map(h => <div key={h.id}>{new Date(h.changed_at).toLocaleString()} · {people.find(p => p.id === h.changed_by)?.full_name || 'Someone'} {histText(h)}</div>)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
