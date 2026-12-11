// ============================================================
// EXECUTIVE DESK · CHAT (Becky 12/10) — chat that isn't tied to one project, plus @mentions everywhere.
//   DeskChat     → channels (General + any the team adds) and direct messages, inside the desk
//   MentionInput → message box with @ autocomplete (desk members + Opsis CX admins); returns mention ids
//   MessageBody  → shows @Name in bold accent
// A mention sends a Command Center notification (bell + push) — trigger _exec_notify_mentions.
// Desk chat is separate from Command Center Chat on purpose: the executive's staff never land in Opsis CX's own chat.
// Tables: exec_chat_channels (member_ids null = everyone on the desk), exec_chat_messages, exec_chat_reads.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

const ago = iso => { const m = (Date.now() - new Date(iso)) / 60000; return m < 1 ? 'now' : m < 60 ? Math.round(m) + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('')
export const Avatar = ({ name, size = 28, color = '#0089A6' }) => <span title={name} style={{ width: size, height: size, borderRadius: size, background: color + '26', color, fontWeight: 800, fontSize: size * 0.38, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: `0 0 ${size}px` }}>{initials(name)}</span>

function Hint({ text }) {
  const [on, setOn] = useState(false)
  return <span style={{ position: 'relative', marginLeft: 5, textTransform: 'none', fontWeight: 600 }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)}>ⓘ{on && <span style={{ position: 'absolute', top: 'calc(100% + 6px)', left: -8, zIndex: 60, width: 220, padding: '8px 10px', borderRadius: 8, background: 'var(--ink)', color: 'var(--surface, #fff)', fontSize: 12, fontWeight: 400, lineHeight: 1.4 }}>{text}</span>}</span>
}

// cache desk people per desk for the session
const peopleCache = new Map()
export function useDeskPeople(deskId) {
  const [people, setPeople] = useState(peopleCache.get(deskId) || [])
  useEffect(() => {
    if (!deskId || peopleCache.has(deskId)) return
    supabase.rpc('exec_desk_people', { p_desk: deskId }).then(({ data }) => { peopleCache.set(deskId, data || []); setPeople(data || []) })
  }, [deskId])
  return people
}

// Find @Full Name mentions in text (longest names first so "Becky Jackson" beats "Becky").
export function findMentions(text, people) {
  const ids = new Set()
  for (const p of [...people].sort((a, b) => b.full_name.length - a.full_name.length)) {
    if (text.includes('@' + p.full_name)) ids.add(p.id)
  }
  return [...ids]
}

export function MessageBody({ text, people, me }) {
  const names = [...people].map(p => p.full_name).sort((a, b) => b.length - a.length)
  if (!names.length) return <>{text}</>
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp('(@(?:' + names.map(esc).join('|') + '))', 'g')
  return <>{text.split(re).map((part, i) => {
    if (!part.startsWith('@') || !names.includes(part.slice(1))) return <span key={i}>{part}</span>
    const isMe = people.some(p => p.id === me && p.full_name === part.slice(1))
    return <b key={i} style={{ color: isMe ? '#b45309' : 'inherit', background: isMe ? '#fde68a' : 'rgba(0,137,166,.14)', borderRadius: 4, padding: '0 3px' }}>{part}</b>
  })}</>
}

export function MentionInput({ value, onChange, onSend, people, placeholder, rows = 2, enterSends = true, below = false }) {
  const ref = useRef(null)
  const [q, setQ] = useState(null)       // text after @ while picking
  const [pick, setPick] = useState(0)
  const matches = q == null ? [] : people.filter(p => p.full_name.toLowerCase().includes(q.toLowerCase())).slice(0, 6)
  function changed(v) {
    onChange(v)
    const el = ref.current; const pos = el ? el.selectionStart : v.length
    const before = v.slice(0, pos)
    const m = before.match(/(^|\s)@([\w .'-]{0,30})$/)
    setQ(m ? m[2] : null); setPick(0)
  }
  function choose(p) {
    const el = ref.current; const pos = el ? el.selectionStart : value.length
    const before = value.slice(0, pos).replace(/@([\w .'-]{0,30})$/, '@' + p.full_name + ' ')
    const next = before + value.slice(pos)
    onChange(next); setQ(null)
    setTimeout(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = before.length } }, 0)
  }
  return (
    <div style={{ position: 'relative', flex: 1 }}>
      {matches.length > 0 && <div className="card" style={{ position: 'absolute', ...(below ? { top: 'calc(100% + 4px)' } : { bottom: 'calc(100% + 4px)' }), left: 0, zIndex: 40, padding: 4, minWidth: 240, boxShadow: '0 8px 24px rgba(0,0,0,.15)' }}>
        {matches.map((p, i) => <div key={p.id} onMouseDown={e => { e.preventDefault(); choose(p) }} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px', borderRadius: 6, cursor: 'pointer', background: i === pick ? 'var(--accent-bg, #e0f2fe)' : 'transparent', fontSize: 13.5 }}>
          <Avatar name={p.full_name} size={22} /><span>{p.full_name}</span><span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--ink-faint)' }}>{p.role === 'opsis' ? 'Opsis CX' : p.role}</span>
        </div>)}
      </div>}
      <textarea ref={ref} className="field" rows={rows} style={{ width: '100%', resize: 'vertical' }} placeholder={placeholder} value={value}
        onChange={e => changed(e.target.value)}
        onKeyDown={e => {
          if (matches.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setPick(i => (i + 1) % matches.length); return }
            if (e.key === 'ArrowUp') { e.preventDefault(); setPick(i => (i - 1 + matches.length) % matches.length); return }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(matches[pick]); return }
            if (e.key === 'Escape') { setQ(null); return }
          }
          if (enterSends && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend() }
        }} />
    </div>
  )
}

// ================= Desk chat =================
export default function DeskChat({ d, canManage, onRead, execView }) {
  const desk = d.desk.id
  const [params, setParams] = useSearchParams()
  const people = useDeskPeople(desk)
  const [me, setMe] = useState(null)
  const [chans, setChans] = useState(null)
  const [unread, setUnread] = useState({})
  const [msgs, setMsgs] = useState([])
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(null)   // 'channel' | 'dm'
  const [newName, setNewName] = useState('')
  const [projects, setProjects] = useState([])
  const [dmPick, setDmPick] = useState([])
  const listRef = useRef(null)
  const ch = params.get('ch') || chans?.[0]?.id || ''
  const setCh = id => { const p = new URLSearchParams(params); p.set('ch', id); setParams(p, { replace: true }) }
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMe(data?.user?.id || null)) }, [])
  const loadChans = useCallback(async () => {
    const [c, u, pr] = await Promise.all([
      supabase.from('exec_chat_channels').select('*').eq('desk_id', desk).order('kind').order('name'),
      supabase.rpc('exec_chat_unread', { p_desk: desk }),
      supabase.rpc('exec_projects', { p_desk: desk }),
    ])
    if (c.error) { setErr(c.error.message); return }
    setProjects((pr.data || []).filter(x => x.status !== 'done' && (!execView || x.visible_to_exec)))
    setChans(c.data || []); setUnread(Object.fromEntries((u.data || []).map(x => [x.channel_id, x])))
  }, [desk, execView])
  const isProj = ch.startsWith('p:')
  const loadMsgs = useCallback(async () => {
    if (!ch) return
    const q = ch.startsWith('p:') ? supabase.from('exec_project_chat').select('*').eq('project_id', ch.slice(2)) : supabase.from('exec_chat_messages').select('*').eq('channel_id', ch)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(200)
    if (error) { setErr(error.message); return }
    setMsgs((data || []).reverse())
    if (ch.startsWith('p:')) return
    await supabase.from('exec_chat_reads').upsert({ channel_id: ch, last_read_at: new Date().toISOString() })
    setUnread(u => ({ ...u, [ch]: { ...(u[ch] || {}), unread: 0, mentions: 0 } }))
    onRead && onRead()
  }, [ch, onRead])
  useEffect(() => { loadChans() }, [loadChans])
  useEffect(() => { loadMsgs() }, [loadMsgs])
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight }, [msgs])
  useEffect(() => {
    const sub = supabase.channel('exec-chat-' + desk)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'exec_chat_messages', filter: 'desk_id=eq.' + desk }, payload => {
        if (payload.new.channel_id === ch) loadMsgs(); else loadChans()
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'exec_project_chat', filter: 'desk_id=eq.' + desk }, payload => {
        if ('p:' + payload.new.project_id === ch) loadMsgs()
      }).subscribe()
    return () => { supabase.removeChannel(sub) }
  }, [desk, ch, loadMsgs, loadChans])

  const nameOf = id => people.find(p => p.id === id)?.full_name || 'Someone'
  const chanLabel = c => c.kind === 'project' ? '🗂️ ' + c.name : c.kind === 'dm' ? (c.member_ids || []).filter(x => x !== me).map(nameOf).join(', ') || 'Just you' : '# ' + c.name
  async function send() {
    const body = text.trim(); if (!body || !ch) return
    setText('')
    const row = { desk_id: desk, body, mentions: findMentions(body, people) }
    const { error } = isProj ? await supabase.from('exec_project_chat').insert({ ...row, project_id: ch.slice(2) }) : await supabase.from('exec_chat_messages').insert({ ...row, channel_id: ch })
    if (error) { setErr(error.message); setText(body) } else loadMsgs()
  }
  async function addChannel() {
    if (!newName.trim()) return
    const { data, error } = await supabase.from('exec_chat_channels').insert({ desk_id: desk, kind: 'channel', name: newName.trim() }).select('id').single()
    if (error) setErr(error.message); else { setAdding(null); setNewName(''); await loadChans(); setCh(data.id) }
  }
  // Direct or group message (Becky 12/10): pick one person or several.
  async function startDm(pids) {
    const ids = [...new Set([me, ...pids])].sort()
    const existing = (chans || []).find(c => c.kind === 'dm' && [...(c.member_ids || [])].sort().join(',') === ids.join(','))
    if (existing) { setAdding(null); setDmPick([]); setCh(existing.id); return }
    const { data, error } = await supabase.from('exec_chat_channels').insert({ desk_id: desk, kind: 'dm', member_ids: ids }).select('id').single()
    if (error) setErr(error.message); else { setAdding(null); setDmPick([]); await loadChans(); setCh(data.id) }
  }
  async function delMsg(m) { if (!window.confirm('Delete this message?')) return; await supabase.from(isProj ? 'exec_project_chat' : 'exec_chat_messages').delete().eq('id', m.id); loadMsgs() }

  if (!chans) return <div style={{ color: 'var(--ink-soft)' }}>Loading chat…</div>
  const projChans = projects.map(x => ({ id: 'p:' + x.id, kind: 'project', name: x.name, description: (x.about || x.description || '') + (x.visible_to_exec ? '' : ' · team only'), color: x.color, chat_7d: x.chat_7d }))
  const cur = chans.find(c => c.id === ch) || projChans.find(c => c.id === ch)
  const channels = chans.filter(c => c.kind === 'channel'), dms = chans.filter(c => c.kind === 'dm')
  const Item = ({ c }) => {
    const u = unread[c.id] || {}
    return <button type="button" onClick={() => setCh(c.id)} style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left', background: c.id === ch ? 'var(--accent-bg, #e0f2fe)' : 'none', border: 0, borderRadius: 8, padding: '7px 9px', cursor: 'pointer', fontSize: 13.5, fontWeight: u.unread ? 800 : 500, color: 'var(--ink)' }}>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{chanLabel(c)}</span>
      {u.mentions > 0 && <span className="badge" style={{ background: '#f59e0b', color: '#fff' }}>@{u.mentions}</span>}
      {!u.mentions && u.unread > 0 && <span className="badge" style={{ background: 'var(--accent)', color: '#fff' }}>{u.unread}</span>}
    </button>
  }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 230px) 1fr', gap: 14, minHeight: 560 }}>
      <div className="card" style={{ padding: 10, alignSelf: 'start' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', color: 'var(--ink-soft)', padding: '2px 6px' }}>Channels{canManage && <button className="btn btn-ghost" style={{ padding: '0 6px' }} onClick={() => setAdding(adding === 'channel' ? null : 'channel')}>+</button>}</div>
        {adding === 'channel' && <div style={{ display: 'flex', gap: 4, margin: '4px 0' }}><input className="field" style={{ flex: 1, minWidth: 0 }} placeholder="e.g. Elders, Staff" value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => e.key === 'Enter' && addChannel()} /><button className="btn btn-primary" onClick={addChannel}>Add</button></div>}
        {channels.map(c => <Item key={c.id} c={c} />)}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', color: 'var(--ink-soft)', padding: '10px 6px 2px' }}>Direct and group<button className="btn btn-ghost" style={{ padding: '0 6px' }} onClick={() => setAdding(adding === 'dm' ? null : 'dm')}>+</button></div>
        {adding === 'dm' && <div style={{ margin: '4px 0', padding: 6, border: '1px solid var(--line)', borderRadius: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 4 }}>Pick one person, or several for a group</div>
          <div style={{ maxHeight: 180, overflowY: 'auto' }}>{people.filter(p => p.id !== me).map(p => <label key={p.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, padding: '3px 2px' }}><input type="checkbox" checked={dmPick.includes(p.id)} onChange={e => setDmPick(v => e.target.checked ? [...v, p.id] : v.filter(x => x !== p.id))} />{p.full_name}</label>)}</div>
          <button className="btn btn-primary" style={{ width: '100%', marginTop: 6 }} disabled={!dmPick.length} onClick={() => startDm(dmPick)}>{dmPick.length > 1 ? `Start group (${dmPick.length + 1})` : 'Start'}</button>
        </div>}
        {dms.map(c => <Item key={c.id} c={c} />)}
        {!dms.length && <div style={{ fontSize: 12, color: 'var(--ink-faint)', padding: '4px 8px' }}>None yet</div>}
        <div style={{ fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', color: 'var(--ink-soft)', padding: '10px 6px 2px' }}>Projects<Hint text="Every open project has its own chat — the same one you see inside the project. Mentions notify people." /></div>
        {projChans.map(c => <button key={c.id} type="button" onClick={() => setCh(c.id)} style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left', background: c.id === ch ? 'var(--accent-bg, #e0f2fe)' : 'none', border: 0, borderRadius: 8, padding: '7px 9px', cursor: 'pointer', fontSize: 13.5, color: 'var(--ink)' }}><span style={{ width: 8, height: 8, borderRadius: 8, background: c.color || '#0089A6', flex: '0 0 8px' }} /><span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>{c.chat_7d > 0 && <span style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{c.chat_7d}</span>}</button>)}
        {!projChans.length && <div style={{ fontSize: 12, color: 'var(--ink-faint)', padding: '4px 8px' }}>No open projects</div>}
      </div>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', height: 620 }}>
        <div style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8, marginBottom: 8 }}>
          <b style={{ fontSize: 15 }}>{cur ? chanLabel(cur) : ''}</b>
          {cur?.description && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{cur.description}</div>}
          {err && <div style={{ fontSize: 12.5, color: 'var(--danger, #dc2626)' }}>{err}</div>}
        </div>
        <div ref={listRef} style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
          {msgs.map((m, i) => {
            const prev = msgs[i - 1]
            const grouped = prev && prev.author_id === m.author_id && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60000
            return <div key={m.id} style={{ display: 'flex', gap: 10, marginTop: grouped ? -6 : 0 }}>
              {grouped ? <span style={{ width: 30 }} /> : <Avatar name={nameOf(m.author_id)} size={30} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                {!grouped && <div style={{ fontSize: 13 }}><b>{nameOf(m.author_id)}</b> <span style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>{ago(m.created_at)}</span></div>}
                <div style={{ fontSize: 14, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}><MessageBody text={m.body} people={people} me={me} /></div>
              </div>
              {(m.author_id === me || canManage) && <button className="btn btn-ghost" style={{ padding: '0 6px', opacity: .5, alignSelf: 'flex-start' }} title="Delete" onClick={() => delMsg(m)}>✕</button>}
            </div>
          })}
          {!msgs.length && <div style={{ color: 'var(--ink-soft)', fontSize: 13 }}>No messages yet. Type @ to mention someone — they get a notification.</div>}
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 10, alignItems: 'flex-end' }}>
          <MentionInput value={text} onChange={setText} onSend={send} people={people} placeholder={cur ? `Message ${chanLabel(cur)}… (@ to mention, Enter to send)` : ''} />
          <button className="btn btn-primary" onClick={send}>Send</button>
        </div>
      </div>
    </div>
  )
}
