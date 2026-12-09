import React, { useEffect, useMemo, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm } from '../lib/permissions'
import { loadAccountTags, TagChip } from './AccountTags'

// ============================================================
// POOLS (Brittney, 12/4) — the agent side of Client & project access.
// A pool = a group of agents you invite to things (schedules now; KB folders, chat, polls, courses,
// certifications and the dialer next). No "covers" list (Brittney 12/4): agents see what they're invited to
// (schedules pass the fence for their people list) plus their own records (own-row rule on fence_guard).
// Only people with an account tag that shows in Pools can be members.
// Boxes: pools.view / create / edit / members / hide / history / schedules.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const inp = { height: 38, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)' }
const lab = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }
const blank = { name: '', description: '' }

export default function Pools() {
  const can = {
    create: hasPerm('pools.create'), edit: hasPerm('pools.edit'), members: hasPerm('pools.members'),
    hide: hasPerm('pools.hide'), history: hasPerm('pools.history'), schedules: hasPerm('pools.schedules'), chat: hasPerm('pools.chat'), kb: hasPerm('pools.kb'),
  }
  const [pools, setPools] = useState([])
  const [members, setMembers] = useState([])
  const [people, setPeople] = useState([])
  const [banned, setBanned] = useState(new Set())
  const [memQ, setMemQ] = useState('')
  const [memSort, setMemSort] = useState('name')
  const [memPick, setMemPick] = useState(new Set())
  const [tags, setTags] = useState([])
  const [byPerson, setByPerson] = useState({})
  const [clients, setClients] = useState([])
  const [projects, setProjects] = useState([])
  const [mine, setMine] = useState({ all: false, clients: [], projects: [] })
  const [schedules, setSchedules] = useState([])
  const [invites, setInvites] = useState([])
  const [channels, setChannels] = useState([])
  const [chanInv, setChanInv] = useState([])
  const [folders, setFolders] = useState([])
  const [kbGrants, setKbGrants] = useState([])
  const [useQ, setUseQ] = useState('')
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
    const [po, pm, pr, cl, pj, my, t, sc, sp, ch, cp, kf, kg] = await Promise.all([
      supabase.from('pools').select('*').order('name'),
      supabase.from('pool_members').select('pool_id, profile_id, added_at'),
      supabase.from('profiles').select('id, full_name, job_title, role, is_active').is('client_id', null).order('full_name'),   // 12/9: inactive too, so members show their status
      supabase.from('clients').select('id, name').order('name'),
      supabase.from('projects').select('id, name, client_id').is('deleted_at', null).order('name'),
      supabase.rpc('my_fence'),
      loadAccountTags(),
      supabase.from('schedules').select('id, week_start_date, status, client_id, project_id, call_type_id').order('week_start_date', { ascending: false }),
      supabase.from('schedule_pools').select('schedule_id, pool_id'),
      supabase.from('channels').select('id, name, is_dm, schedule_id, support_line_id').eq('is_dm', false).order('name'),
      supabase.from('channel_pools').select('channel_id, pool_id'),
      supabase.from('kb_folders').select('id, name, parent_id').order('name'),
      supabase.from('kb_grants').select('object_id, principal_id').eq('object_type', 'folder').eq('principal_type', 'pool'),
    ])
    // 12/9: who has the BANNED tag (shown on the member list)
    const { data: bt } = await supabase.from('tags').select('id').eq('namespace', 'team').eq('key', 'banned').maybeSingle()
    const { data: bx } = bt ? await supabase.from('taggables').select('entity_id').eq('tag_id', bt.id).eq('entity_type', 'profile') : { data: [] }
    setBanned(new Set((bx || []).map(x => x.entity_id)))
    setPools(po.data || []); setMembers(pm.data || []); setPeople(pr.data || []); setClients(cl.data || []); setProjects(pj.data || [])
    setMine(my.data || { all: false, clients: [], projects: [] }); setTags(t.tags); setByPerson(t.byPerson)
    setSchedules(sc.data || []); setInvites(sp.data || [])
    setChannels((ch.data || []).filter(c => !c.support_line_id)); setChanInv(cp.data || []); setFolders(kf.data || []); setKbGrants(kg.data || [])
    return po.data || []
  }, [])
  useEffect(() => { load() }, [load])

  const cName = useMemo(() => Object.fromEntries(clients.map(c => [c.id, c.name])), [clients])
  const pName = useMemo(() => Object.fromEntries(projects.map(p => [p.id, p.name])), [projects])
  const projOf = useMemo(() => { const m = {}; projects.forEach(p => { if (p.client_id) (m[p.client_id] = m[p.client_id] || []).push(p) }); return m }, [projects])
  const poolTagIds = tags.filter(t => !t.archived_at && t.show_in_pools).map(t => t.id)
  const poolPeople = people.filter(p => p.is_active !== false && !banned.has(p.id) && (byPerson[p.id] || []).some(id => poolTagIds.includes(id)))
  const sel = pools.find(p => p.id === selId) || null
  const memberIds = (pid) => members.filter(m => m.pool_id === pid).map(m => m.profile_id)
  const subText = (p) => {
    const n = invites.filter(i => i.pool_id === p.id).length
    return [p.description, n ? `${n} schedule${n === 1 ? '' : 's'}` : 'Not invited to anything yet'].filter(Boolean).join(' · ')
  }
  const canSee = (cid) => mine.all || (mine.clients || []).includes(cid)
  const canSeeProj = (pid) => mine.all || (mine.projects || []).includes(pid)

  const pick = async (p) => {
    setMsg(null); setOpen({}); setAddPick(new Set()); setAddQ(''); setMemPick(new Set()); setMemQ('')
    if (p === 'new') { setSelId('new'); setDraft({ ...blank }); setHist([]); return }
    setSelId(p.id)
    setDraft({ name: p.name, description: p.description || '' })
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

  const save = async () => {
    const res = await run(() => supabase.rpc('pool_save', { p_id: selId === 'new' ? null : selId, p_name: draft.name, p_description: draft.description }),
      `Saved ${draft.name}.`)
    if (!res) return
    const list = await load()
    const p = list.find(x => x.id === res.data); if (p) pick(p)
  }
  const setMembers_ = async (ids, on) => {
    const res = await run(() => supabase.rpc('pool_members_set', { p_pool: sel.id, p_profiles: ids, p_on: on }),
      on ? `Added ${ids.length} ${ids.length === 1 ? 'person' : 'people'}.` : 'Removed.')
    if (res) { setAddPick(new Set()); setMemPick(new Set()); await load() }
  }
  const setChannel = async (channelId, on) => {
    const res = await run(() => supabase.rpc('channel_pool_set', { p_channel: channelId, p_pool: sel.id, p_on: on }), on ? 'Added to the channel.' : 'Taken out of the channel.')
    if (res) await load()
  }
  const setFolder = async (folderId, on) => {
    const res = await run(() => supabase.rpc('kb_pool_folder_set', { p_folder: folderId, p_pool: sel.id, p_on: on }), on ? 'Folder shared with the pool.' : 'Folder taken away.')
    if (res) await load()
  }
  const folderPath = (f) => { const names = []; let x = f, hops = 0; while (x && hops++ < 8) { names.unshift(x.name); x = folders.find(y => y.id === x.parent_id) } return names.join(' › ') }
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
    if (!window.confirm(`Create ${made.length} pool${made.length === 1 ? '' : 's'}: ${made.map(m => m.name).join(', ')}? Each gets the agents on that schedule's list and is invited to that schedule.`)) return
    setBusy(true); setMsg(null)
    let err = null
    for (const { s, name } of made) {
      const r = await supabase.rpc('pool_save', { p_id: null, p_name: name, p_description: 'Started from the schedule list' })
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
  const dirty = draft && (isNew || (sel && JSON.stringify({ name: sel.name, description: sel.description || '' }) !== JSON.stringify(draft)))
  const canFields = isNew ? can.create : can.edit
  const addable = poolPeople.filter(p => !mIds.includes(p.id) && (!addQ || p.full_name.toLowerCase().includes(addQ.toLowerCase())))
  const fmtWeek = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''
  const schedName = (s) => `${[cName[s.client_id], pName[s.project_id]].filter(Boolean).join(' – ') || 'No client'} · week of ${fmtWeek(s.week_start_date)}`
  const invitedIds = sel ? invites.filter(i => i.pool_id === sel.id).map(i => i.schedule_id) : []
  const histText = (h) => ({ created: 'created the pool', changed: 'changed the pool', hidden: 'hid the pool', restored: 'brought it back',
    members_added: `added ${(h.detail?.people || []).length} member(s)`, members_removed: `removed ${(h.detail?.people || []).length} member(s)`,
    schedule_invited: 'invited it to a schedule', schedule_removed: 'took it off a schedule',
    channel_invited: 'added it to a chat channel', channel_removed: 'took it out of a chat channel',
    kb_folder_added: 'shared a knowledge base folder with it', kb_folder_removed: 'took away a knowledge base folder' }[h.kind] || h.kind)

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        <b>Pools are the agent side of Client &amp; project access.</b> A pool is a group of agents tied to work. Invite a pool to something and everyone in it gets it — add a new agent to the right pool and they get everything that pool is invited to. Schedules work now; knowledge base folders, chat, polls, courses and certifications come next. Their own calls, call reviews, scorecard, time and shifts always show. Only people with an account tag that shows in Pools (today: Agent) can be members.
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
                <span className="page-sub" style={{ fontSize: 12, textAlign: 'left' }}>{p.archived_at ? 'Hidden · ' : ''}{subText(p)}</span>
              </button>
            ))}
            {!shown.length && <div className="page-sub" style={{ padding: 16, fontSize: 13 }}>No pools yet.</div>}
          </div>
          <div style={{ padding: 12, display: 'grid', gap: 8, borderTop: '1px solid var(--line)' }}>
            {can.create && <button className="btn btn-ghost" disabled={busy} onClick={starter}>Start pools from today's schedule lists</button>}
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
                  {canFields && <button className="btn btn-primary" disabled={busy || !dirty || !draft.name.trim()} onClick={save}>{busy ? 'Saving…' : isNew ? 'Create pool' : 'Save'}</button>}
                </div>
              </div>
              <fieldset disabled={!canFields} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 700 }}>Pool name<input style={inp} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="GCo – LSA Leads" /></label>
                <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 700 }}>Description<input style={inp} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} placeholder="Who this pool is for" /></label>
              </fieldset>
              {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}
            </div>

            {!isNew && sel && (
              <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
                {(() => {
                  // 12/9 (Brittney): members as a sortable, searchable list with each person's status
                  const status = (id, p) => banned.has(id) ? ['Banned', '#991B1B', '#FEE2E2'] : p && p.is_active === false ? ['Inactive', '#475569', '#E2E8F0'] : !p ? ['Not found', '#475569', '#E2E8F0'] : ['Active', '#065F46', '#D1FAE5']
                  const added = Object.fromEntries(members.filter(m => m.pool_id === sel.id).map(m => [m.profile_id, m.added_at]))
                  const rows = mIds.map(id => ({ id, p: people.find(x => x.id === id), at: added[id] }))
                    .filter(r => !memQ || (r.p?.full_name || '').toLowerCase().includes(memQ.toLowerCase()))
                    .sort((x, y) => memSort === 'added' ? String(y.at || '').localeCompare(String(x.at || '')) : memSort === 'status' ? status(x.id, x.p)[0].localeCompare(status(y.id, y.p)[0]) || (x.p?.full_name || '').localeCompare(y.p?.full_name || '') : (x.p?.full_name || '').localeCompare(y.p?.full_name || ''))
                  const allPicked = rows.length > 0 && rows.every(r => memPick.has(r.id))
                  const flip = (id) => setMemPick(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
                  const off = rows.filter(r => status(r.id, r.p)[0] !== 'Active').length
                  return (<>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: 15, flex: 1 }}>Members · {mIds.length}{off ? <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--failed)' }}> · {off} not active</span> : null}</h3>
                      <input style={{ ...inp, width: 200 }} placeholder="Search members…" value={memQ} onChange={e => setMemQ(e.target.value)} aria-label="Search members" />
                      <select style={inp} value={memSort} onChange={e => setMemSort(e.target.value)} aria-label="Sort members">
                        <option value="name">A–Z</option><option value="added">Newest first</option><option value="status">By status</option>
                      </select>
                      {can.members && memPick.size > 0 && <button className="btn btn-ghost" style={{ color: 'var(--failed)' }} disabled={busy} onClick={() => setMembers_([...memPick], false)}>Remove {memPick.size} selected</button>}
                    </div>
                    <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: (can.members ? '34px ' : '') + 'minmax(0,2fr) 110px 120px' + (can.members ? ' 80px' : ''), gap: 10, alignItems: 'center', padding: '8px 12px', background: 'var(--canvas)', fontSize: 11, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>
                        {can.members && <input type="checkbox" aria-label="Select all shown" checked={allPicked} onChange={() => setMemPick(allPicked ? new Set() : new Set(rows.map(r => r.id)))} />}
                        <span>Name</span><span>Status</span><span>Added</span>{can.members && <span />}
                      </div>
                      <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                        {rows.map(({ id, p, at }) => { const [st, fg, bg] = status(id, p); return (
                          <div key={id} style={{ display: 'grid', gridTemplateColumns: (can.members ? '34px ' : '') + 'minmax(0,2fr) 110px 120px' + (can.members ? ' 80px' : ''), gap: 10, alignItems: 'center', padding: '7px 12px', borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
                            {can.members && <input type="checkbox" aria-label={'Select ' + (p?.full_name || 'person')} checked={memPick.has(id)} onChange={() => flip(id)} />}
                            <span style={{ minWidth: 0 }}><span style={{ fontWeight: 600 }}>{p?.full_name || 'Unknown person'}</span>{p?.job_title ? <span style={{ color: 'var(--ink-soft)', fontSize: 12.5 }}> · {p.job_title}</span> : null}</span>
                            <span><span style={{ fontSize: 11.5, fontWeight: 700, padding: '2px 9px', borderRadius: 999, color: fg, background: bg }}>{st}</span></span>
                            <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{at ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</span>
                            {can.members && <button className="btn btn-ghost" style={{ fontSize: 12, padding: '3px 8px', justifySelf: 'end' }} disabled={busy} onClick={() => setMembers_([id], false)}>Remove</button>}
                          </div>) })}
                        {!rows.length && <div className="page-sub" style={{ fontSize: 13, padding: 12 }}>{mIds.length ? 'Nobody matches.' : 'No members yet.'}</div>}
                      </div>
                    </div>
                  </>)
                })()}
                {can.members && (
                  <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
                    {/* 12/9 (Brittney): search only — matches appear as you type; pick as many as you like, then Add */}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <b style={{ fontSize: 13.5 }}>Add agents</b>
                      <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 360 }}>
                        <input style={{ ...inp, width: '100%', boxSizing: 'border-box' }} placeholder="Search by name…" value={addQ} onChange={e => setAddQ(e.target.value)} aria-label="Search agents to add"
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); const f = addable.find(p => !addPick.has(p.id)); if (addQ.trim() && f) { setAddPick(s => new Set([...s, f.id])); setAddQ('') } } if (e.key === 'Escape') setAddQ('') }} />
                        {addQ.trim() && (
                          <div role="listbox" aria-label="Matching agents" style={{ position: 'absolute', zIndex: 10, top: '100%', left: 0, right: 0, marginTop: 4, maxHeight: 240, overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.14)', padding: 4 }}>
                            {addable.filter(p => !addPick.has(p.id)).slice(0, 20).map(p => (
                              <button key={p.id} type="button" role="option" aria-selected="false" onClick={() => { setAddPick(s => new Set([...s, p.id])); setAddQ('') }}
                                style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, background: 'none', padding: '8px 10px', borderRadius: 7, font: 'inherit', fontSize: 13.5, cursor: 'pointer', color: 'var(--ink)' }}
                                onMouseEnter={e => { e.currentTarget.style.background = 'var(--canvas)' }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>
                                {p.full_name}{p.job_title ? <span style={{ color: 'var(--ink-soft)', fontSize: 12.5 }}> · {p.job_title}</span> : null}
                              </button>
                            ))}
                            {!addable.some(p => !addPick.has(p.id)) && <div className="page-sub" style={{ fontSize: 12.5, padding: '8px 10px' }}>Nobody matches.</div>}
                          </div>
                        )}
                      </div>
                      <button className="btn btn-primary" disabled={busy || !addPick.size} onClick={() => setMembers_([...addPick], true)}>{addPick.size ? `Add ${addPick.size}` : 'Add'}</button>
                      <span className="page-sub" style={{ fontSize: 12.5 }}>Only people tagged {tags.filter(t => !t.archived_at && t.show_in_pools).map(t => <TagChip key={t.id} tag={t} />)}</span>
                    </div>
                    {addPick.size > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>Ready to add:</span>
                        {[...addPick].map(id => { const p = people.find(x => x.id === id); return (
                          <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, padding: '3px 4px 3px 10px', borderRadius: 999, background: 'var(--accent-bg)', color: 'var(--accent)', fontWeight: 600 }}>
                            {p?.full_name || 'Person'}
                            <button type="button" aria-label={'Take ' + (p?.full_name || 'person') + ' off the list'} onClick={() => setAddPick(s => { const n = new Set(s); n.delete(id); return n })}
                              style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: '0 4px' }}>×</button>
                          </span>) })}
                        <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => setAddPick(new Set())}>Clear</button>
                      </div>
                    )}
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
                <div style={{ display: 'grid', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                  <b style={{ fontSize: 13.5 }}>Chat channels</b>
                  <span className="page-sub" style={{ fontSize: 12.5 }}>Everyone in the pool is added to the channel, and taken out when they leave the pool. People added by hand stay.</span>
                  <input style={{ ...inp, maxWidth: 260 }} placeholder="Search channels and folders…" value={useQ} onChange={e => setUseQ(e.target.value)} aria-label="Search channels and folders" />
                  <div style={{ maxHeight: 180, overflow: 'auto', display: 'grid', gap: 4 }}>
                    {channels.filter(c => chanInv.some(i => i.channel_id === c.id && i.pool_id === sel.id) || !useQ || (c.name || '').toLowerCase().includes(useQ.toLowerCase())).slice(0, 60).map(c => (
                      <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
                        <input type="checkbox" disabled={!can.chat || busy} checked={chanInv.some(i => i.channel_id === c.id && i.pool_id === sel.id)} onChange={e => setChannel(c.id, e.target.checked)} />#{c.name}
                      </label>
                    ))}
                  </div>
                  {!can.chat && <span className="page-sub" style={{ fontSize: 12.5 }}>You can look, but you don't have the box to add pools to channels.</span>}
                </div>
                <div style={{ display: 'grid', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                  <b style={{ fontSize: 13.5 }}>Knowledge base folders</b>
                  <span className="page-sub" style={{ fontSize: 12.5 }}>Members can open and download what's in the folder (and the folders inside it). Agents also see open folders for the clients and projects whose schedules they're on; locked folders need to be shared here.</span>
                  <div style={{ maxHeight: 200, overflow: 'auto', display: 'grid', gap: 4 }}>
                    {folders.filter(f => kbGrants.some(g => g.object_id === f.id && g.principal_id === sel.id) || !useQ || folderPath(f).toLowerCase().includes(useQ.toLowerCase())).slice(0, 80).map(f => (
                      <label key={f.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
                        <input type="checkbox" disabled={!can.kb || busy} checked={kbGrants.some(g => g.object_id === f.id && g.principal_id === sel.id)} onChange={e => setFolder(f.id, e.target.checked)} />{folderPath(f)}
                      </label>
                    ))}
                  </div>
                  {!can.kb && <span className="page-sub" style={{ fontSize: 12.5 }}>You can look, but you don't have the box to share folders with pools.</span>}
                </div>
                <div className="page-sub" style={{ fontSize: 12.5 }}>Polls, courses, certifications and the dialer will be able to use pools next.</div>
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
