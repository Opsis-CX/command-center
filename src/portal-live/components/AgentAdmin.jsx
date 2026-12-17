// ============================================================
//  AgentAdmin — Phone setup (new portals): Agents, Agent profiles, Skills, Dispositions, Not-ready reasons.
//  Becky 12/16: "world-class", modeled on Five9's admin (Users → properties with General / Permissions / Media /
//  Skills / Queues / Callbacks / Voicemails / Recordings tabs).
//  RPCs: pc_setup_get people, pc_agent_get / pc_agent_set / pc_agent_queue_set / pc_agent_callback_set,
//        pc_agent_remove, pc_staff_pick, pc_agent_add, cx_skill_set, pc_catalog_get / pc_catalog_set.
//  Edge function cx-agent-admin: invite (new agent login), link (new sign-in link), audio (recordings, voicemails).
//  Permissions are enforced on the call by cx-control; an agent with nothing saved has no limits.
// ============================================================
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

const TEAL = 'var(--gd, #00728A)'
const LINE = 'light-dark(#E2E8EC, #1B2C33)'
const MUTED = 'light-dark(#5B6B73, #9DB2BA)'
const SOFT = 'light-dark(#F3F6F8, #0E1E24)'
const A = {
  hd: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 16 },
  h2: { fontSize: 21, fontWeight: 800, margin: 0, lineHeight: 1.15 },
  h3: { fontSize: 16, fontWeight: 800, margin: '0 0 2px' },
  sub: { color: MUTED, fontSize: 13.5, margin: 0, lineHeight: 1.45 },
  card: { background: 'light-dark(#fff, #0A181D)', color: 'light-dark(#0B1A20, #E6F1F5)', border: `1px solid ${LINE}`, borderRadius: 16, padding: '18px 20px', marginBottom: 14 },
  btn: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', color: 'inherit', borderRadius: 10, padding: '8px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 40, fontFamily: 'inherit', fontSize: 14 },
  sm: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', color: 'inherit', borderRadius: 8, padding: '4px 10px', fontWeight: 700, cursor: 'pointer', minHeight: 32, fontFamily: 'inherit', fontSize: 13 },
  pri: { border: 0, background: TEAL, color: '#fff', borderRadius: 10, padding: '8px 16px', fontWeight: 700, cursor: 'pointer', minHeight: 40, fontFamily: 'inherit', fontSize: 14 },
  danger: { color: 'light-dark(#B42318, #ff9b8f)' },
  in: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', borderRadius: 10, padding: '8px 10px', minHeight: 40, fontSize: 15, fontFamily: 'inherit', color: 'inherit', boxSizing: 'border-box' },
  lbl: { display: 'grid', gap: 5, fontSize: 13, fontWeight: 700 },
  th: { textAlign: 'left', fontSize: 12, color: MUTED, fontWeight: 700, padding: '8px 10px', borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap' },
  td: { padding: '11px 10px', borderBottom: `1px solid ${LINE}`, verticalAlign: 'middle' },
  chip: { display: 'inline-flex', alignItems: 'center', gap: 4, border: `1px solid ${LINE}`, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' },
  chipOn: { borderColor: TEAL, background: 'light-dark(#E1F3FA, #0E2730)', color: TEAL },
  pill: { display: 'inline-flex', alignItems: 'center', borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' },
  ok: { background: 'light-dark(#E3F6EF, #0D2A22)', color: 'light-dark(#0F7B5C, #3DD6A3)' },
  warn: { background: 'light-dark(#FFF4DE, #2b2210)', color: 'light-dark(#8A5A00, #e5b04a)' },
  off: { background: SOFT, color: MUTED },
  err: { background: 'light-dark(#FEF2F2, #2a1515)', color: 'light-dark(#B42318, #ff9b8f)', borderRadius: 10, padding: '8px 12px', fontSize: 13.5, marginBottom: 12 },
  note: { background: 'light-dark(#E3F6EF, #0D2A22)', color: 'light-dark(#0F7B5C, #3DD6A3)', borderRadius: 10, padding: '8px 12px', fontSize: 13.5, fontWeight: 600, marginBottom: 12 },
  tabs: { display: 'flex', gap: 2, borderBottom: `1px solid ${LINE}`, overflowX: 'auto', padding: '0 20px' },
  tab: { border: 0, background: 'none', padding: '12px 12px 10px', fontWeight: 700, fontSize: 14, cursor: 'pointer', color: MUTED, borderBottom: '3px solid transparent', fontFamily: 'inherit', whiteSpace: 'nowrap' },
  tabOn: { color: 'light-dark(#0B1A20, #E6F1F5)', borderBottomColor: TEAL },
  group: { border: `1px solid ${LINE}`, borderRadius: 12, padding: '12px 14px', marginBottom: 12 },
  gh: { fontSize: 13, fontWeight: 800, margin: '0 0 8px', textTransform: 'uppercase', letterSpacing: 0.4, color: MUTED },
}

// ---------- permissions (Five9 "Roles") — only ones the phone really enforces ----------
export const PERM_GROUPS = [
  ['Calls', [['dial_external', 'Make outbound calls (dial a number)'], ['receive_transfers', 'Receive transfers from other agents'], ['create_callbacks', 'Schedule callbacks']]],
  ['Transfer calls to', [['transfer_agents', 'Other agents'], ['transfer_queues', 'Queues and skills'], ['transfer_directory', 'Transfer directory (people and groups)'], ['transfer_external', 'Outside numbers']]],
  ['Add people to a call (conference)', [['conference_agents', 'Other agents'], ['conference_directory', 'Transfer directory'], ['conference_external', 'Outside numbers']]],
  ['During a call', [['hold', 'Put callers on hold'], ['pause_recording', 'Pause the recording (card numbers)'], ['send_voicemail', 'Send callers to someone’s voicemail'], ['vm_drop', 'Drop a recorded voicemail (outbound)']]],
]
const ALL_PERMS = PERM_GROUPS.flatMap(g => g[1].map(p => p[0]))
const FULL = Object.fromEntries(ALL_PERMS.map(k => [k, true]))
const TZ = [['', 'Same as the line'], ['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Los_Angeles', 'Pacific']]
const PRIOS = [[0, 'Normal'], [5, 'High'], [10, 'Highest']]
const NEXT = [['close', 'Close the call'], ['callback', 'Schedule a callback'], ['retry', 'Try again later'], ['escalate', 'Escalate to a supervisor'], ['block', 'Block the number'], ['dnc', 'Do not call again']]

const fmtPhone = p => { const d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (p || '') }
const fmtDate = t => t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
const mmss = s => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const title = s => String(s || '').replace(/\b\w/g, c => c.toUpperCase())

function Switch({ on, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ width: 46, height: 26, borderRadius: 999, border: 0, padding: 3, cursor: disabled ? 'not-allowed' : 'pointer', flex: 'none', background: on ? TEAL : 'light-dark(#D5DEE3, #24363d)', opacity: disabled ? 0.5 : 1 }}>
      <span style={{ display: 'block', width: 20, height: 20, borderRadius: 999, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transform: on ? 'translateX(20px)' : 'none', transition: 'transform .15s' }} />
    </button>
  )
}
function Check({ on, onChange, label, disabled }) {
  return (
    <label style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', fontSize: 14, cursor: disabled ? 'default' : 'pointer' }}>
      <input type="checkbox" checked={!!on} disabled={disabled} onChange={e => onChange(e.target.checked)} style={{ width: 18, height: 18, accentColor: TEAL }} />{label}
    </label>
  )
}
function PermEditor({ perms, onChange, disabled }) {
  const p = { ...FULL, ...(perms || {}) }
  return PERM_GROUPS.map(([g, items]) => (
    <div key={g} style={A.group}>
      <div style={A.gh}>{g}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', columnGap: 16 }}>
        {items.map(([k, l]) => <Check key={k} on={p[k] !== false} disabled={disabled} label={l} onChange={v => onChange({ ...p, [k]: v })} />)}
      </div>
    </div>
  ))
}
function Modal({ title: t, sub, onClose, children, wide }) {
  useEffect(() => { const k = e => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={t} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(6,16,20,.5)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 12px', overflowY: 'auto' }}>
      <div style={{ ...A.card, padding: 0, width: '100%', maxWidth: wide ? 920 : 560, marginBottom: 0, boxShadow: '0 20px 60px rgba(0,0,0,.3)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '18px 20px 12px', alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0 }}><div style={{ fontSize: 19, fontWeight: 800 }}>{t}</div>{sub && <div style={A.sub}>{sub}</div>}</div>
          <button style={A.sm} onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}
function Copy({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false)
  return <button style={A.sm} onClick={() => { try { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) } catch { /* */ } }}>{done ? 'Copied' : label}</button>
}
function InviteMail({ mail, onDone }) {
  if (!mail) return null
  const href = `mailto:${encodeURIComponent(mail.to)}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`
  return (
    <div style={{ ...A.group, background: SOFT }}>
      <b>Send this sign-in email from your own mailbox</b>
      <p style={A.sub}>We don’t email agents for you. The link works for 24 hours.</p>
      <div style={{ fontSize: 13.5, marginTop: 8 }}><b>To:</b> {mail.to}<br /><b>Subject:</b> {mail.subject}</div>
      <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13.5, background: 'light-dark(#fff, #0A181D)', border: `1px solid ${LINE}`, borderRadius: 10, padding: 10, marginTop: 8, maxHeight: 220, overflow: 'auto' }}>{mail.body}</pre>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <a href={href} style={{ ...A.pri, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Open in email</a>
        <Copy text={`Subject: ${mail.subject}\n\n${mail.body}`} label="Copy email" /><Copy text={mail.link} label="Copy link only" />
        {onDone && <button style={A.btn} onClick={onDone}>Done</button>}
      </div>
    </div>
  )
}
async function fnCall(body) {
  const { data, error } = await supabase.functions.invoke('cx-agent-admin', { body: { ...body, origin: window.location.origin } })
  if (error) { let m = 'Something went wrong.'; try { const j = await error.context.json(); if (j?.error) m = j.error } catch { /* */ } throw new Error(m) }
  return data
}
function Player({ client, kind, id }) {
  const [src, setSrc] = useState(null)
  const [st, setSt] = useState('')
  if (src) return <audio controls autoPlay src={src} style={{ height: 34, maxWidth: 260 }} />
  return <button style={A.sm} disabled={st === 'loading'} title={st && st !== 'loading' ? st : undefined}
    onClick={async () => { setSt('loading'); try { const r = await fnCall({ action: 'audio', client, kind, id }); setSrc(`data:${r.type || 'audio/mpeg'};base64,${r.b64}`) } catch (e) { setSt(e.message) } }}>
    {st === 'loading' ? 'Loading…' : st ? 'Couldn’t load' : '▶ Play'}</button>
}

// =====================================================================================================================
// Agents (Five9 "Users")
// =====================================================================================================================
export function AgentsPage({ d, args, can, clientId, onChanged }) {
  const people = d.people || []
  const [info, setInfo] = useState({})        // profile id → pc_agent_get
  const [open, setOpen] = useState(null)
  const [adding, setAdding] = useState(false)
  const [cat, setCat] = useState(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const loadAll = useCallback(async () => {
    if (!can) return
    const [c, ...rows] = await Promise.all([supabase.rpc('pc_catalog_get', args({})), ...people.map(p => supabase.rpc('pc_agent_get', args({ p_profile: p.id })))])
    if (!c.error) setCat(c.data)
    const m = {}; rows.forEach((r, i) => { if (r.data) m[people[i].id] = r.data }); setInfo(m)
  }, [args, can, people])
  useEffect(() => { loadAll() }, [loadAll])
  const profName = id => (cat?.agent_profiles || []).find(p => p.id === id)?.name
  const list = people.filter(p => !q || String(p.name).toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <div style={A.hd}>
        <div><h2 style={A.h2}>Agents</h2><p style={A.sub}>Everyone who answers this account’s calls. Open an agent for their full settings.</p></div>
        {can && <button style={A.pri} onClick={() => setAdding(true)}>+ Add agent</button>}
      </div>
      {err && <div style={A.err}>{err}</div>}
      <div style={A.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
          <b>{people.length} agent{people.length === 1 ? '' : 's'}</b>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search agents" aria-label="Search agents" style={{ ...A.in, width: 240 }} />
        </div>
        {people.length === 0 ? (
          <div style={{ padding: '22px 0', textAlign: 'center' }}>
            <b>No agents yet</b><p style={A.sub}>Click <b>+ Add agent</b> to create an agent login or add someone from the Opsis CX team.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr>{['Agent', 'Profile', 'Ext', 'Skills', 'Queues', 'Phone', 'Sign-in', ''].map(h => <th key={h} style={A.th}>{h}</th>)}</tr></thead>
              <tbody>{list.map(p => {
                const x = info[p.id]
                const qs = (x?.queues || []).filter(z => z.member).length
                return (
                  <tr key={p.id} style={{ cursor: can ? 'pointer' : 'default' }} onClick={() => can && setOpen(p.id)}>
                    <td style={A.td}><b>{p.name}</b>{x?.profile?.email && <div style={{ ...A.sub, fontSize: 12.5 }}>{x.profile.email}</div>}</td>
                    <td style={A.td}>{profName(x?.settings?.profile) || <span style={A.sub}>{x?.custom ? 'Custom' : 'No limits'}</span>}</td>
                    <td style={A.td}>{x?.ext?.active ? x.ext.ext : <span style={A.sub}>—</span>}</td>
                    <td style={A.td}><div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{(x?.skills || []).slice(0, 4).map(s => <span key={s.skill} style={{ ...A.chip, ...A.chipOn }}>{title(s.skill)} {s.level}</span>)}{(x?.skills || []).length > 4 && <span style={A.chip}>+{x.skills.length - 4}</span>}{x && !(x.skills || []).length && <span style={A.sub}>None</span>}</div></td>
                    <td style={A.td}>{x ? `${qs} of ${(x.queues || []).length}` : ''}</td>
                    <td style={A.td}>{x && <span style={{ ...A.pill, ...(x.profile.phone_on && x.settings?.media?.voice !== false ? A.ok : A.off) }}>{x.profile.phone_on && x.settings?.media?.voice !== false ? 'On' : 'Off'}</span>}</td>
                    <td style={A.td}>{x && (x.profile.opsis_team ? <span style={{ ...A.pill, ...A.off }}>Opsis CX team</span> : x.profile.invited ? <span style={{ ...A.pill, ...A.warn }}>Invited</span> : <span style={{ ...A.pill, ...A.ok }}>Active</span>)}</td>
                    <td style={{ ...A.td, textAlign: 'right' }}>{can && <button style={A.sm} onClick={e => { e.stopPropagation(); setOpen(p.id) }}>Open</button>}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        )}
      </div>
      {adding && <AddAgent d={d} args={args} clientId={clientId} onClose={() => setAdding(false)} onAdded={id => { onChanged(); if (id) setOpen(id) }} />}
      {open && <AgentProperties id={open} args={args} clientId={clientId} catalog={cat} people={people} onClose={() => { setOpen(null); loadAll() }} onChanged={() => { onChanged(); loadAll() }} onErr={setErr} />}
    </>
  )
}

function AddAgent({ d, args, clientId, onClose, onAdded }) {
  const staff = !!d.scope?.staff
  const [mode, setMode] = useState('new')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [team, setTeam] = useState(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [mail, setMail] = useState(null)
  const [newId, setNewId] = useState(null)
  useEffect(() => { if (mode === 'team' && !team) supabase.rpc('pc_staff_pick', args({})).then(({ data }) => setTeam(data || [])) }, [mode, team, args])
  const ids = new Set((d.people || []).map(p => p.id))
  async function go() {
    setBusy(true); setErr('')
    try {
      if (mode === 'new') {
        const r = await fnCall({ action: 'invite', client: clientId, name: name.trim(), email: email.trim() })
        setNewId(r.profile); onAdded(null)
        if (r.mail) setMail(r.mail); else { onAdded(r.profile); onClose() }
      } else {
        const { error } = await supabase.rpc('pc_agent_add', args({ p_profile: pick }))
        if (error) throw new Error(error.message)
        onAdded(pick); onClose()
      }
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <Modal title="Add an agent" sub="They’ll answer every queue on this account. Fine-tune it in their settings afterward." onClose={onClose}>
      <div style={{ padding: '0 20px 20px' }}>
        {mail ? <InviteMail mail={mail} onDone={() => { onAdded(newId); onClose() }} /> : <>
          {staff && (
            <div role="tablist" style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
              {[['new', 'New agent login'], ['team', 'Opsis CX team member']].map(([k, l]) => <button key={k} role="tab" aria-selected={mode === k} onClick={() => setMode(k)} style={{ ...A.btn, ...(mode === k ? { background: TEAL, color: '#fff', borderColor: TEAL } : {}) }}>{l}</button>)}
            </div>
          )}
          {mode === 'new' ? (
            <div style={{ display: 'grid', gap: 12 }}>
              <label style={A.lbl}>Full name<input autoFocus value={name} onChange={e => setName(e.target.value)} style={A.in} placeholder="Jordan Lee" /></label>
              <label style={A.lbl}>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} style={A.in} placeholder="jordan@company.com" /></label>
              <p style={A.sub}>We create their login and give you a sign-in email to send. If they already have a login, we just add them.</p>
            </div>
          ) : (
            <label style={A.lbl}>Team member
              <select value={pick} onChange={e => setPick(e.target.value)} style={A.in}>
                <option value="">{team ? 'Pick someone…' : 'Loading…'}</option>
                {(team || []).filter(t => !ids.has(t.id)).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
          {err && <div style={{ ...A.err, marginTop: 12, marginBottom: 0 }}>{err}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button style={A.btn} onClick={onClose}>Cancel</button>
            <button style={A.pri} disabled={busy || (mode === 'new' ? !name.trim() || !email.trim() : !pick)} onClick={go}>{busy ? 'Adding…' : 'Add agent'}</button>
          </div>
        </>}
      </div>
    </Modal>
  )
}

const TABS = [['general', 'General'], ['perms', 'Permissions'], ['media', 'Media'], ['skills', 'Skills'], ['queues', 'Queues'], ['callbacks', 'Callbacks'], ['vm', 'Voicemails'], ['rec', 'Recordings']]

function AgentProperties({ id, args, clientId, catalog, people, onClose, onChanged, onErr }) {
  const [x, setX] = useState(null)
  const [tab, setTab] = useState('general')
  const [draft, setDraft] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [mail, setMail] = useState(null)
  const flash = t => { setNote(t); setTimeout(() => setNote(''), 2200) }
  const take = useCallback(r => {
    setX(r)
    const s = r.settings || {}
    setDraft({ profile: s.profile || '', perms: { ...FULL, ...(s.perms || {}) }, media: { chat: false, email: false, chat_max: 1, email_max: 3, ...(s.media || {}), voice: r.profile.phone_on && s.media?.voice !== false },
      general: { start_date: s.general?.start_date || '', time_zone: s.general?.time_zone || '', notes: s.general?.notes || '' },
      ext: { ext: r.ext?.active ? r.ext.ext : '', title: r.ext?.title || '', cell: r.ext?.cell || '' } })
    setDirty(false)
  }, [])
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('pc_agent_get', args({ p_profile: id }))
    if (error) setErr(error.message); else take(data)
  }, [args, id, take])
  useEffect(() => { load() }, [load])
  const upd = (k, v) => { setDraft(o => ({ ...o, [k]: typeof v === 'function' ? v(o[k]) : v })); setDirty(true) }
  async function save(close) {
    setBusy(true); setErr('')
    const media = { ...draft.media }
    const { data, error } = await supabase.rpc('pc_agent_set', args({ p_profile: id, p_settings: { profile: draft.profile || null, perms: draft.perms, media, general: draft.general, ext: draft.ext } }))
    setBusy(false)
    if (error) return setErr(error.message)
    take(data); onChanged(); flash('Saved.')
    if (close) onClose()
  }
  async function rpc(name, a, msg) {
    setErr('')
    const { data, error } = await supabase.rpc(name, args(a))
    if (error) { setErr(error.message); return null }
    if (msg) flash(msg)
    return data
  }
  async function skill(sk, level) { if (await rpc('pc_skill_cell_set', { p_profile: id, p_skill: sk, p_level: level, p_lock: true }) !== null) { load(); onChanged() } }
  async function queue(z, on, prio) { const r = await rpc('pc_agent_queue_set', { p_profile: id, p_line: z.line_id, p_queue: z.queue, p_on: on, p_priority: prio ?? z.priority }); if (r) { take({ ...r }); onChanged() } }
  async function cb(t, action, to) { if (action === 'delete' && !window.confirm('Delete this callback?')) return; if (await rpc('pc_agent_callback_set', { p_task: t.id, p_action: action, p_to: to || null }) !== null) load() }
  async function remove() {
    if (!window.confirm(`Remove ${x.profile.name} from this account? They stop getting calls here. Their login isn’t deleted.`)) return
    if (await rpc('pc_agent_remove', { p_profile: id }) !== null) { onChanged(); onClose() }
  }
  async function link() { try { const r = await fnCall({ action: 'link', client: clientId, profile: id }); setMail(r.mail) } catch (e) { setErr(e.message) } }
  function close() { if (dirty && !window.confirm('Close without saving your changes?')) return; onClose() }

  const profiles = catalog?.agent_profiles || []
  const [newSkill, setNewSkill] = useState('')
  const mine = new Map((x?.skills || []).map(s => [s.skill, s.level]))
  const lines = useMemo(() => { const m = new Map(); (x?.queues || []).forEach(z => { if (!m.has(z.line_id)) m.set(z.line_id, { name: z.line, rows: [] }); m.get(z.line_id).rows.push(z) }); return [...m.values()] }, [x])

  if (!x || !draft) return <Modal title="Agent" onClose={onClose}><div style={{ padding: '0 20px 20px' }}>{err ? <div style={A.err}>{err}</div> : 'Loading…'}</div></Modal>
  const P = x.profile
  const status = P.opsis_team ? ['Opsis CX team', A.off] : P.invited ? ['Invited, hasn’t signed in', A.warn] : ['Active', A.ok]
  const saveBar = ['general', 'perms', 'media'].includes(tab)

  return (
    <Modal wide title={P.name} sub={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{P.email}<span style={{ ...A.pill, ...status[1] }}>{status[0]}</span>{P.last_sign_in && <span>Last signed in {fmtDate(P.last_sign_in)}</span>}</span>} onClose={close}>
      <div style={A.tabs} role="tablist">
        {TABS.map(([k, l]) => {
          const n = k === 'skills' ? x.skills.length : k === 'callbacks' ? x.callbacks.filter(t => !['done', 'closed'].includes(t.status)).length : k === 'vm' ? x.voicemails.filter(v => !v.heard).length : 0
          return <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={{ ...A.tab, ...(tab === k ? A.tabOn : {}) }}>{l}{n ? <span style={{ ...A.pill, ...A.chipOn, marginLeft: 6, padding: '0 7px' }}>{n}</span> : null}</button>
        })}
      </div>
      <div style={{ padding: 20, minHeight: 360 }}>
        {note && <div style={A.note}>{note}</div>}
        {err && <div style={A.err}>{err}</div>}

        {tab === 'general' && (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
              <label style={A.lbl}>Full name<input value={P.name || ''} readOnly style={{ ...A.in, background: SOFT }} /></label>
              <label style={A.lbl}>Email (sign-in)<input value={P.email || ''} readOnly style={{ ...A.in, background: SOFT }} /></label>
              <label style={A.lbl}>Extension<input value={draft.ext.ext} inputMode="numeric" placeholder="e.g. 210" onChange={e => upd('ext', o => ({ ...o, ext: e.target.value.replace(/\D/g, '').slice(0, 6) }))} style={A.in} /></label>
              <label style={A.lbl}>Title<input value={draft.ext.title} placeholder="Agent" onChange={e => upd('ext', o => ({ ...o, title: e.target.value }))} style={A.in} /></label>
              <label style={A.lbl}>Cell (for transfers when away)<input value={draft.ext.cell} inputMode="tel" placeholder="Optional" onChange={e => upd('ext', o => ({ ...o, cell: e.target.value }))} style={A.in} /></label>
              <label style={A.lbl}>Start date<input type="date" value={draft.general.start_date} onChange={e => upd('general', o => ({ ...o, start_date: e.target.value }))} style={A.in} /></label>
              <label style={A.lbl}>Time zone<select value={draft.general.time_zone} onChange={e => upd('general', o => ({ ...o, time_zone: e.target.value }))} style={A.in}>{TZ.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label style={A.lbl}>Agent profile
                <select value={draft.profile} onChange={e => { const v = e.target.value; const pr = profiles.find(p => p.id === v); upd('profile', v); if (pr) upd('perms', { ...FULL, ...(pr.perms || {}) }) }} style={A.in}>
                  <option value="">Custom permissions</option>{profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            </div>
            <p style={A.sub}>The extension puts them in the transfer directory so other agents can reach them. A profile sets their permissions; change the profile later and everyone on it updates.</p>
            <label style={A.lbl}>Notes<textarea rows={2} value={draft.general.notes} onChange={e => upd('general', o => ({ ...o, notes: e.target.value }))} style={{ ...A.in, minHeight: 60 }} /></label>
            {!P.opsis_team && <div style={A.group}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <div><b>Sign-in</b><p style={A.sub}>{P.invited ? 'They haven’t set a password yet.' : 'Send a link if they forgot their password.'}</p></div>
                <button style={A.btn} onClick={link}>{P.invited ? 'Resend sign-in email' : 'New sign-in link'}</button>
              </div>
              <InviteMail mail={mail} onDone={() => setMail(null)} />
            </div>}
            <div style={{ ...A.group, borderColor: 'light-dark(#F4C7C0, #4a2320)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <div><b style={A.danger}>Remove from this account</b><p style={A.sub}>Takes them off every queue here. Their login stays.</p></div>
                <button style={{ ...A.btn, ...A.danger }} onClick={remove}>Remove agent</button>
              </div>
            </div>
          </div>
        )}

        {tab === 'perms' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
              <p style={A.sub}>What {P.name.split(' ')[0]} can do on calls. These are checked on every call, not just hidden.</p>
              <select value={draft.profile} onChange={e => { const v = e.target.value; const pr = profiles.find(p => p.id === v); upd('profile', v); if (pr) upd('perms', { ...FULL, ...(pr.perms || {}) }) }} style={A.in} aria-label="Agent profile">
                <option value="">Custom permissions</option>{profiles.map(p => <option key={p.id} value={p.id}>Profile: {p.name}</option>)}
              </select>
            </div>
            {draft.profile && <div style={{ ...A.note, ...A.warn }}>Set by the “{profiles.find(p => p.id === draft.profile)?.name}” profile. Changing a box here switches this agent to custom permissions.</div>}
            <PermEditor perms={draft.perms} onChange={v => { upd('perms', v); upd('profile', '') }} />
          </>
        )}

        {tab === 'media' && (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 14, minWidth: 520 }}>
              <thead><tr><th style={A.th}></th>{[['voice', 'Voice'], ['chat', 'Chat'], ['email', 'Email']].map(([k, l]) => <th key={k} style={{ ...A.th, textAlign: 'center', width: 120 }}>{l}{k !== 'voice' && <div style={{ ...A.pill, ...A.off, marginTop: 4, fontSize: 10.5 }}>Not active yet</div>}</th>)}</tr></thead>
              <tbody>
                <tr><td style={A.td}><b>Enabled</b><div style={A.sub}>Voice off = no calls ring them here</div></td>
                  {['voice', 'chat', 'email'].map(k => <td key={k} style={{ ...A.td, textAlign: 'center' }}><Switch on={!!draft.media[k]} label={`${k} enabled`} onChange={v => upd('media', o => ({ ...o, [k]: v }))} /></td>)}</tr>
                <tr><td style={A.td}><b>Max at once</b></td>
                  <td style={{ ...A.td, textAlign: 'center' }}>1</td>
                  {['chat_max', 'email_max'].map(k => <td key={k} style={{ ...A.td, textAlign: 'center' }}><input type="number" min={1} max={10} value={draft.media[k]} onChange={e => upd('media', o => ({ ...o, [k]: Math.max(1, Math.min(10, Number(e.target.value) || 1)) }))} style={{ ...A.in, width: 70, textAlign: 'center' }} aria-label={k} /></td>)}
                </tr>
                <tr><td style={A.td}><b>Send to them automatically</b></td>
                  <td style={{ ...A.td, textAlign: 'center' }}>Always</td>
                  {['chat_auto', 'email_auto'].map(k => <td key={k} style={{ ...A.td, textAlign: 'center' }}><input type="checkbox" checked={draft.media[k] !== false} onChange={e => upd('media', o => ({ ...o, [k]: e.target.checked }))} style={{ width: 18, height: 18, accentColor: TEAL }} aria-label={k} /></td>)}
                </tr>
              </tbody>
            </table>
            {P.opsis_team && <p style={{ ...A.sub, marginTop: 10 }}>Opsis CX team members turn their own phone on and off for the day; Voice here only records your preference.</p>}
          </div>
        )}

        {tab === 'skills' && (
          <>
            <p style={{ ...A.sub, marginBottom: 12 }}>Calls that need a skill go to agents who have it, higher level first (1 = learning, 5 = expert). Levels update automatically every night; a level you set here is locked until you unlock it on the Skills page.</p>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr><th style={A.th}>Skill</th><th style={A.th}>Level</th><th style={A.th}></th></tr></thead>
              <tbody>
                {x.skills.length === 0 && <tr><td colSpan={3} style={A.td}><span style={A.sub}>No skills yet. Add one below.</span></td></tr>}
                {x.skills.map(s => (
                  <tr key={s.skill}><td style={A.td}><b>{title(s.skill)}</b></td>
                    <td style={A.td}><select value={s.level} onChange={e => skill(s.skill, Number(e.target.value))} style={A.in} aria-label={`${s.skill} level`}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}{n === 1 ? ' · learning' : n === 5 ? ' · expert' : ''}</option>)}</select></td>
                    <td style={{ ...A.td, textAlign: 'right' }}><button style={{ ...A.sm, ...A.danger }} onClick={() => skill(s.skill, 0)}>Remove</button></td></tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14, alignItems: 'center' }}>
              {(x.all_skills || []).filter(s => !mine.has(s)).map(s => <button key={s} style={A.sm} onClick={() => skill(s, 3)}>+ {title(s)}</button>)}
              <input value={newSkill} onChange={e => setNewSkill(e.target.value)} placeholder="New skill, e.g. Returns" style={{ ...A.in, minWidth: 200 }} aria-label="New skill"
                onKeyDown={e => { if (e.key === 'Enter' && newSkill.trim()) { skill(newSkill.trim(), 3); setNewSkill('') } }} />
              <button style={A.btn} disabled={!newSkill.trim()} onClick={() => { skill(newSkill.trim(), 3); setNewSkill('') }}>Add skill</button>
            </div>
          </>
        )}

        {tab === 'queues' && (
          <>
            <p style={{ ...A.sub, marginBottom: 12 }}>Which queues ring {P.name.split(' ')[0]}. Higher priority agents get calls before others with the same skill.</p>
            {lines.length === 0 && <span style={A.sub}>This account has no lines yet.</span>}
            {lines.map(l => (
              <div key={l.name} style={A.group}>
                <div style={A.gh}>{l.name}</div>
                {l.rows.map(z => (
                  <div key={z.queue} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderTop: `1px solid ${LINE}`, flexWrap: 'wrap' }}>
                    <Switch on={z.member} label={`Answers ${z.label}`} onChange={v => queue(z, v)} />
                    <b style={{ flex: '1 1 160px' }}>{z.label}</b>
                    <select disabled={!z.member} value={PRIOS.find(p => p[0] === z.priority) ? z.priority : 0} onChange={e => queue(z, true, Number(e.target.value))} style={A.in} aria-label={`${z.label} priority`}>{PRIOS.map(([v, t]) => <option key={v} value={v}>{t} priority</option>)}</select>
                  </div>
                ))}
              </div>
            ))}
          </>
        )}

        {tab === 'callbacks' && (
          x.callbacks.length === 0 ? <Empty title="No callbacks" text={`Callbacks assigned to ${P.name.split(' ')[0]} show up here.`} /> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead><tr>{['Done', 'Number', 'Complete by', 'Reason', 'Move to', ''].map(h => <th key={h} style={A.th}>{h}</th>)}</tr></thead>
                <tbody>{x.callbacks.map(t => {
                  const done = ['done', 'closed'].includes(t.status)
                  return (
                    <tr key={t.id} style={done ? { opacity: 0.55 } : null}>
                      <td style={A.td}><input type="checkbox" checked={done} onChange={e => cb(t, e.target.checked ? 'done' : 'reopen')} style={{ width: 18, height: 18, accentColor: TEAL }} aria-label="Done" /></td>
                      <td style={A.td}><b>{fmtPhone(t.phone)}</b>{t.name && <div style={A.sub}>{t.name}</div>}</td>
                      <td style={A.td}>{fmtDate(t.due_at) || <span style={A.sub}>Any time</span>}</td>
                      <td style={A.td}>{t.reason || <span style={A.sub}>—</span>}</td>
                      <td style={A.td}><select value="" onChange={e => e.target.value && cb(t, 'move', e.target.value)} style={A.in} aria-label="Move to"><option value="">Move to…</option>{people.filter(p => p.id !== id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td>
                      <td style={{ ...A.td, textAlign: 'right' }}><button style={{ ...A.sm, ...A.danger }} onClick={() => cb(t, 'delete')}>Delete</button></td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          )
        )}

        {tab === 'vm' && (
          x.voicemails.length === 0 ? <Empty title="No voicemails" text={x.ext?.active ? 'Voicemails left at their extension show up here.' : 'Give them an extension (General tab) so callers can leave them voicemail.'} /> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead><tr>{['From', 'New', 'Length', 'Message', 'Received', ''].map(h => <th key={h} style={A.th}>{h}</th>)}</tr></thead>
                <tbody>{x.voicemails.map(v => (
                  <tr key={v.id}><td style={A.td}><b>{fmtPhone(v.from)}</b>{v.name && <div style={A.sub}>{v.name}</div>}</td>
                    <td style={A.td}>{!v.heard && <span style={{ ...A.pill, ...A.chipOn }}>New</span>}</td>
                    <td style={A.td}>{mmss(v.secs)}</td><td style={{ ...A.td, maxWidth: 280 }}>{v.transcript || <span style={A.sub}>—</span>}</td>
                    <td style={A.td}>{fmtDate(v.created_at)}</td>
                    <td style={{ ...A.td, textAlign: 'right' }}>{v.has_audio && <Player client={clientId} kind="vm" id={v.id} />}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )
        )}

        {tab === 'rec' && (
          x.recordings.length === 0 ? <Empty title="No recordings yet" text="Recorded calls this agent answered or made show up here." /> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead><tr>{['Number', 'Direction', 'Line', 'Length', 'Date', ''].map(h => <th key={h} style={A.th}>{h}</th>)}</tr></thead>
                <tbody>{x.recordings.map(r => (
                  <tr key={r.id}><td style={A.td}><b>{fmtPhone(r.phone)}</b>{r.name && <div style={A.sub}>{r.name}</div>}</td>
                    <td style={A.td}>{r.direction === 'out' ? 'Outbound' : 'Inbound'}</td><td style={A.td}>{r.line || '—'}</td>
                    <td style={A.td}>{mmss(r.secs)}</td><td style={A.td}>{fmtDate(r.created_at)}</td>
                    <td style={{ ...A.td, textAlign: 'right' }}><Player client={clientId} kind="rec" id={r.id} /></td></tr>
                ))}</tbody>
              </table>
            </div>
          )
        )}
      </div>
      {saveBar && (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '12px 20px', borderTop: `1px solid ${LINE}`, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={A.sub}>{dirty ? 'You have unsaved changes.' : 'All changes saved.'}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={A.btn} onClick={close}>Cancel</button>
            <button style={A.btn} disabled={busy || !dirty} onClick={() => save(false)}>Apply</button>
            <button style={A.pri} disabled={busy} onClick={() => (dirty ? save(true) : onClose())}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      )}
    </Modal>
  )
}
function Empty({ title: t, text }) {
  return <div style={{ textAlign: 'center', padding: '40px 10px' }}><b>{t}</b><p style={A.sub}>{text}</p></div>
}

// =====================================================================================================================
// Agent profiles (Five9 "User Profiles") — permission templates
// =====================================================================================================================
function useCatalog(args) {
  const [cat, setCat] = useState(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('pc_catalog_get', args({})); if (error) setErr(error.message); else setCat(data) }, [args])
  useEffect(() => { load() }, [load])
  async function save(kind, items, msg = 'Saved.') {
    setErr('')
    const { data, error } = await supabase.rpc('pc_catalog_set', args({ p_kind: kind, p_items: items }))
    if (error) { setErr(error.message); return false }
    setCat(data); setNote(msg); setTimeout(() => setNote(''), 2200); return true
  }
  return { cat, err, note, save, setErr }
}
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'item'

export function AgentProfilesPage({ args, can }) {
  const { cat, err, note, save } = useCatalog(args)
  const [edit, setEdit] = useState(null)       // { i, name, perms } i = -1 for new
  if (!cat) return <div style={A.card}>{err || 'Loading…'}</div>
  const list = cat.agent_profiles || []
  const use = cat.profile_use || {}
  async function commit() {
    const item = { id: edit.id || slug(edit.name) + '_' + Math.random().toString(36).slice(2, 6), name: edit.name.trim(), perms: edit.perms }
    const next = edit.i < 0 ? [...list, item] : list.map((p, i) => (i === edit.i ? item : p))
    if (await save('agent_profiles', next, edit.i < 0 ? 'Profile added.' : `Saved. ${use[item.id] || 0} agent${use[item.id] === 1 ? '' : 's'} updated.`)) setEdit(null)
  }
  async function del(i) {
    const p = list[i]
    if (!window.confirm(`Delete the “${p.name}” profile? ${use[p.id] ? `${use[p.id]} agent(s) keep their current permissions as custom.` : ''}`)) return
    save('agent_profiles', list.filter((_, j) => j !== i), 'Profile deleted.')
  }
  return (
    <>
      <div style={A.hd}>
        <div><h2 style={A.h2}>Agent profiles</h2><p style={A.sub}>Permission templates. Give an agent a profile and they get its permissions; edit the profile and everyone on it updates.</p></div>
        {can && <button style={A.pri} onClick={() => setEdit({ i: -1, name: '', perms: { ...FULL } })}>+ New profile</button>}
      </div>
      {note && <div style={A.note}>{note}</div>}{err && <div style={A.err}>{err}</div>}
      <div style={A.card}>
        {list.length === 0 && <Empty title="No profiles yet" text="Create one like “Agent” or “Supervisor”." />}
        {list.map((p, i) => {
          const off = ALL_PERMS.filter(k => p.perms?.[k] === false)
          return (
            <div key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '14px 0', borderTop: i ? `1px solid ${LINE}` : 0, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                <b style={{ fontSize: 15 }}>{p.name}</b> <span style={{ ...A.pill, ...A.off, marginLeft: 6 }}>{use[p.id] || 0} agent{use[p.id] === 1 ? '' : 's'}</span>
                <p style={A.sub}>{off.length ? `Can’t: ${off.map(k => PERM_GROUPS.flatMap(g => g[1].map(x => [x[0], (g[0] === 'Calls' || g[0] === 'During a call' ? '' : g[0].replace(' (conference)', '').toLowerCase() + ': ') + x[1].toLowerCase()])).find(x => x[0] === k)?.[1]).join(' · ')}` : 'Everything allowed'}</p>
              </div>
              {can && <><button style={A.btn} onClick={() => setEdit({ i, id: p.id, name: p.name, perms: { ...FULL, ...(p.perms || {}) } })}>Edit</button><button style={{ ...A.btn, ...A.danger }} onClick={() => del(i)}>Delete</button></>}
            </div>
          )
        })}
      </div>
      {edit && (
        <Modal wide title={edit.i < 0 ? 'New agent profile' : `Edit ${edit.name}`} onClose={() => setEdit(null)}>
          <div style={{ padding: '0 20px 20px' }}>
            <label style={{ ...A.lbl, marginBottom: 14, maxWidth: 360 }}>Profile name<input autoFocus value={edit.name} onChange={e => setEdit(o => ({ ...o, name: e.target.value }))} style={A.in} placeholder="e.g. Agent, Supervisor, Trainee" /></label>
            <PermEditor perms={edit.perms} onChange={v => setEdit(o => ({ ...o, perms: v }))} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><button style={A.btn} onClick={() => setEdit(null)}>Cancel</button><button style={A.pri} disabled={!edit.name.trim()} onClick={commit}>Save profile</button></div>
          </div>
        </Modal>
      )}
    </>
  )
}

// =====================================================================================================================
// Skills (Five9 "Skills") — every skill, who has it and at what level, and the automatic levels (Becky 12/16):
// everyone starts at 1; levels 2-5 come from hours worked on the account + the agent's QA score on calls in that skill;
// levels go up and down (down after "wait before lowering"); a level set by hand is locked until unlocked.
// RPCs: pc_skill_overview, pc_skill_cell_set, pc_skill_rules_set, pc_skill_auto_run_now. Nightly: cx_skill_auto_run.
// =====================================================================================================================
const LV = [2, 3, 4, 5]
function rulesFor(rules, skill) { return skill && rules?.skills?.[skill] ? rules.skills[skill] : rules }
function RulesEditor({ ov, can, onSave }) {
  const [skill, setSkill] = useState('')
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(ov.rules || ov.defaults)))
  const [dirty, setDirty] = useState(false)
  const cur = rulesFor(draft, skill)
  const custom = !!(skill && draft.skills?.[skill])
  const levels = cur?.levels || ov.defaults.levels
  const setLv = (k, f, v) => {
    setDirty(true)
    setDraft(d => {
      const n = JSON.parse(JSON.stringify(d))
      const tgt = skill ? n.skills[skill] : n
      tgt.levels = tgt.levels || {}
      tgt.levels[k] = { ...(tgt.levels[k] || {}), [f]: v === '' ? undefined : Number(v) }
      if (f === 'score' && v === '') { delete tgt.levels[k].score; delete tgt.levels[k].calls }
      return n
    })
  }
  function makeCustom(on) {
    setDirty(true)
    setDraft(d => { const n = JSON.parse(JSON.stringify(d)); n.skills = n.skills || {}; if (on) n.skills[skill] = { levels: JSON.parse(JSON.stringify(n.levels || ov.defaults.levels)) }; else delete n.skills[skill]; return n })
  }
  const num = (v, k, f, ph, w = 76) => <input disabled={!can || (skill && !custom)} type="number" min={0} value={v ?? ''} placeholder={ph} onChange={e => setLv(k, f, e.target.value)} style={{ ...A.in, width: w, minHeight: 36, padding: '4px 8px' }} aria-label={`Level ${k} ${f}`} />
  return (
    <div style={A.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Switch disabled={!can} on={draft.on !== false} label="Automatic skill levels" onChange={v => { setDraft(d => ({ ...d, on: v })); setDirty(true) }} />
          <div><h3 style={A.h3}>Automatic skill levels</h3><p style={A.sub}>Checked every night at 4:20 AM Eastern. Everyone starts at level 1; agents move up and down as they earn it.</p></div>
        </div>
        <select value={skill} onChange={e => setSkill(e.target.value)} style={A.in} aria-label="Rules for">
          <option value="">Rules for every skill</option>{(ov.skills || []).map(k => <option key={k} value={k}>Rules for {title(k)}{draft.skills?.[k] ? ' (custom)' : ''}</option>)}
        </select>
      </div>
      {skill && can && <div style={{ marginTop: 10 }}><Check on={custom} label={`${title(skill)} has its own rules`} onChange={makeCustom} /></div>}
      <div style={{ overflowX: 'auto', marginTop: 10 }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 14, minWidth: 560 }}>
          <thead><tr>{['Level', 'Hours worked', 'QA score in this skill', 'Scored calls in this skill'].map(h => <th key={h} style={A.th}>{h}</th>)}</tr></thead>
          <tbody>
            <tr><td style={A.td}><b>1</b> <span style={A.sub}>learning</span></td><td style={A.td} colSpan={3}><span style={A.sub}>Everyone, from day one</span></td></tr>
            {LV.map(k => { const l = levels[k] || {}; return (
              <tr key={k}><td style={A.td}><b>{k}</b> {k === 5 && <span style={A.sub}>expert</span>}</td>
                <td style={A.td}>{num(l.hours, k, 'hours', '0')} <span style={A.sub}>+</span></td>
                <td style={A.td}>{num(l.score, k, 'score', 'Any')} <span style={A.sub}>or higher</span></td>
                <td style={A.td}>{l.score != null ? <>{num(l.calls, k, 'calls', '20')} <span style={A.sub}>at least</span></> : <span style={A.sub}>—</span>}</td></tr>
            ) })}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
        <label style={{ ...A.lbl, gridAutoFlow: 'column', alignItems: 'center' }}>Count QA from the last
          <select disabled={!can} value={draft.window_days || 30} onChange={e => { setDraft(d => ({ ...d, window_days: Number(e.target.value) })); setDirty(true) }} style={A.in}>{[14, 30, 60, 90].map(n => <option key={n} value={n}>{n} days</option>)}</select></label>
        <label style={{ ...A.lbl, gridAutoFlow: 'column', alignItems: 'center' }}>Wait before lowering a level
          <select disabled={!can} value={draft.wait_days ?? 14} onChange={e => { setDraft(d => ({ ...d, wait_days: Number(e.target.value) })); setDirty(true) }} style={A.in}>{[0, 7, 14, 21, 30].map(n => <option key={n} value={n}>{n ? `${n} days` : 'No wait'}</option>)}</select></label>
        <span style={{ flex: 1 }} />
        {can && <button style={A.pri} disabled={!dirty} onClick={async () => { if (await onSave(draft)) setDirty(false) }}>Save rules</button>}
      </div>
      <p style={{ ...A.sub, marginTop: 10 }}>Hours worked = time logged in on this account. The QA score only counts calls that came in for that skill, so an agent needs enough scored calls there before the score counts.</p>
    </div>
  )
}

export function SkillsPage({ args, can, onChanged }) {
  const [ov, setOv] = useState(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [newSkill, setNewSkill] = useState('')
  const [extra, setExtra] = useState([])
  const [busy, setBusy] = useState(false)
  const flash = t => { setNote(t); setTimeout(() => setNote(''), 2600) }
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('pc_skill_overview', args({})); if (error) setErr(error.message); else setOv(data) }, [args])
  useEffect(() => { load() }, [load])
  async function call(fn, a, msg) {
    setErr('')
    const { data, error } = await supabase.rpc(fn, args(a))
    if (error) { setErr(error.message); return false }
    setOv(data); if (msg) flash(typeof msg === 'function' ? msg(data) : msg); onChanged && onChanged(); return true
  }
  if (!ov) return <div style={A.card}>{err || 'Loading…'}</div>
  const skills = [...new Set([...(ov.skills || []), ...extra])]
  const agents = ov.agents || []
  async function delSkill(sk) {
    const who = agents.filter(a => a.cells?.[sk]?.level)
    if (!window.confirm(`Remove “${title(sk)}” from ${who.length} agent${who.length === 1 ? '' : 's'}? If a menu option still needs it, the nightly run gives it back at level 1.`)) return
    for (const a of who) await supabase.rpc('pc_skill_cell_set', args({ p_profile: a.id, p_skill: sk, p_level: 0, p_lock: true }))
    load(); onChanged && onChanged()
  }
  return (
    <>
      <div style={A.hd}>
        <div><h2 style={A.h2}>Skills</h2><p style={A.sub}>Calls that need a skill ring agents who have it, highest level first. Set the skill each menu option needs in Routing.</p></div>
        {can && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={newSkill} onChange={e => setNewSkill(e.target.value)} placeholder="New skill, e.g. Returns" style={A.in} aria-label="New skill" />
          <button style={A.btn} disabled={!newSkill.trim()} onClick={() => { setExtra(x => [...x, newSkill.trim().toLowerCase()]); setNewSkill('') }}>+ Add skill</button>
          <button style={A.pri} disabled={busy} onClick={async () => { setBusy(true); await call('pc_skill_auto_run_now', {}, d => (d.changed ? `${d.changed} level${d.changed === 1 ? '' : 's'} updated.` : 'Everyone is already at the right level.')); setBusy(false) }}>{busy ? 'Checking…' : 'Update levels now'}</button>
        </div>}
      </div>
      {note && <div style={A.note}>{note}</div>}{err && <div style={A.err}>{err}</div>}

      <div style={A.card}>
        {agents.length === 0 ? <Empty title="Add agents first" text="Skills belong to agents. Add agents on the Agents page." /> : skills.length === 0 ? <Empty title="No skills yet" text="Add a skill like “Returns” or “Spanish”, or require one on a menu option in Routing." /> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr><th style={A.th}>Agent</th><th style={A.th}>Hours</th>{skills.map(s => (
                <th key={s} style={{ ...A.th, textAlign: 'center' }}>{title(s)}{ov.rules?.skills?.[s] && <div style={{ ...A.pill, ...A.chipOn, fontSize: 10.5, marginTop: 2 }}>own rules</div>}
                  {can && agents.some(a => a.cells?.[s]?.level) && <div><button style={{ ...A.sm, ...A.danger, minHeight: 22, padding: '0 6px', fontSize: 11, marginTop: 4 }} onClick={() => delSkill(s)}>Remove</button></div>}</th>
              ))}</tr></thead>
              <tbody>{agents.map(a => (
                <tr key={a.id}><td style={A.td}><b>{a.name}</b></td><td style={A.td}>{a.hours != null ? a.hours : <span style={A.sub}>—</span>}</td>
                  {skills.map(s => {
                    const c = a.cells?.[s] || {}
                    return (
                      <td key={s} style={{ ...A.td, textAlign: 'center', minWidth: 140 }}>
                        <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                          <select disabled={!can} value={c.level || 0} onChange={e => call('pc_skill_cell_set', { p_profile: a.id, p_skill: s, p_level: Number(e.target.value), p_lock: true }, `${a.name}: ${title(s)} set and locked.`)} aria-label={`${a.name} ${s} level`}
                            style={{ ...A.in, minHeight: 34, padding: '4px 6px', fontSize: 13.5, ...(c.level ? { borderColor: TEAL, color: TEAL, fontWeight: 700 } : {}) }}>
                            <option value={0}>—</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>Level {n}</option>)}
                          </select>
                          <button disabled={!can} onClick={() => call('pc_skill_cell_set', { p_profile: a.id, p_skill: s, p_level: null, p_lock: !c.locked }, c.locked ? 'Unlocked. The nightly check can change it again.' : 'Locked. The nightly check won’t change it.')}
                            title={c.locked ? 'Locked: set by hand. Click to let the nightly check manage it.' : 'Automatic. Click to lock this level.'} aria-label={c.locked ? 'Unlock' : 'Lock'}
                            style={{ ...A.sm, minHeight: 30, padding: '0 7px', ...(c.locked ? { borderColor: TEAL, color: TEAL } : {}) }}>{c.locked ? '🔒' : 'Auto'}</button>
                        </div>
                        <div style={{ ...A.sub, fontSize: 11.5, marginTop: 3 }}>{c.calls ? `QA ${c.score} · ${c.calls} call${c.calls === 1 ? '' : 's'}` : 'No scored calls'}{c.below_since ? ` · lowering after ${new Date(new Date(c.below_since).getTime() + (ov.rules?.wait_days ?? 14) * 864e5).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}</div>
                      </td>
                    )
                  })}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>

      <RulesEditor key={JSON.stringify(ov.rules)} ov={{ ...ov, skills }} can={can} onSave={r => call('pc_skill_rules_set', { p_rules: r }, 'Rules saved. They apply at tonight’s check, or click Update levels now.')} />

      <div style={A.card}>
        <h3 style={A.h3}>Recent level changes</h3>
        {(ov.log || []).length === 0 ? <p style={A.sub}>No changes yet.</p> : (
          <div style={{ overflowX: 'auto', marginTop: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr>{['When', 'Agent', 'Skill', 'Change', 'Why'].map(h => <th key={h} style={A.th}>{h}</th>)}</tr></thead>
              <tbody>{ov.log.map((l, i) => (
                <tr key={i}><td style={A.td}>{fmtDate(l.at)}</td><td style={A.td}>{l.agent}</td><td style={A.td}>{title(l.skill)}</td>
                  <td style={A.td}><b>{l.from ?? '—'} → {l.to ?? 'removed'}</b>{l.from != null && l.to != null && <span style={{ marginLeft: 6, color: l.to > l.from ? 'light-dark(#0F7B5C, #3DD6A3)' : 'light-dark(#B42318, #ff9b8f)' }}>{l.to > l.from ? '▲' : '▼'}</span>}</td>
                  <td style={A.td}><span style={A.sub}>{l.reason}</span></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}

// =====================================================================================================================
// Dispositions (Five9 "Dispositions")
// =====================================================================================================================
export function DispositionsPage({ args, can }) {
  const { cat, err, note, save } = useCatalog(args)
  const [rows, setRows] = useState(null)
  const [dirty, setDirty] = useState(false)
  useEffect(() => { if (cat && !dirty) setRows((cat.dispositions || []).map(r => ({ ...r }))) }, [cat, dirty])
  if (!rows) return <div style={A.card}>{err || 'Loading…'}</div>
  const up = (i, k, v) => { setRows(r => r.map((x, j) => (j === i ? { ...x, [k]: v } : x))); setDirty(true) }
  const move = (i, dlt) => { setRows(r => { const n = [...r]; const [x] = n.splice(i, 1); n.splice(i + dlt, 0, x); return n }); setDirty(true) }
  async function commit() {
    const clean = rows.filter(r => String(r.label || '').trim()).map(r => {
      const final = r.outcome === 'final'
      return { ...r, label: r.label.trim(), code: r.code || 'c_' + slug(r.label), outcome: final ? 'final' : 'open', next: r.next || (final ? 'close' : 'callback'), resolved: !!r.resolved, is_contact: r.is_contact !== false }
    })
    if (await save('dispositions', clean, 'Dispositions saved. Agents see them on their next call.')) setDirty(false)
  }
  return (
    <>
      <div style={A.hd}>
        <div><h2 style={A.h2}>Dispositions</h2><p style={A.sub}>What agents pick when a call ends. Each one says what happened and what happens next.</p></div>
        {can && <div style={{ display: 'flex', gap: 8 }}>
          <button style={A.btn} onClick={() => { setRows(r => [...r, { label: '', definition: '', outcome: 'final', next: 'close', resolved: true, topic: '' }]); setDirty(true) }}>+ Add</button>
          <button style={A.pri} disabled={!dirty} onClick={commit}>Save</button>
        </div>}
      </div>
      {note && <div style={A.note}>{note}</div>}{err && <div style={A.err}>{err}</div>}
      <div style={A.card}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, minWidth: 860 }}>
            <thead><tr>{['', 'Disposition', 'What it means', 'Final?', 'What happens next', 'Resolved', 'Topic', ''].map((h, i) => <th key={i} style={A.th}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}>
                <td style={{ ...A.td, whiteSpace: 'nowrap' }}>{can && <><button style={{ ...A.sm, minHeight: 26, padding: '0 6px' }} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button><button style={{ ...A.sm, minHeight: 26, padding: '0 6px', marginLeft: 2 }} disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button></>}</td>
                <td style={A.td}><input disabled={!can} value={r.label || ''} onChange={e => up(i, 'label', e.target.value)} style={{ ...A.in, width: 180, fontWeight: 700 }} aria-label="Disposition name" /></td>
                <td style={A.td}><input disabled={!can} value={r.definition || ''} onChange={e => up(i, 'definition', e.target.value)} style={{ ...A.in, width: 240 }} aria-label="What it means" /></td>
                <td style={{ ...A.td, textAlign: 'center' }}><Switch disabled={!can} on={r.outcome === 'final'} label="Final" onChange={v => up(i, 'outcome', v ? 'final' : 'open')} /></td>
                <td style={A.td}><select disabled={!can} value={r.next || 'close'} onChange={e => up(i, 'next', e.target.value)} style={A.in} aria-label="What happens next">{NEXT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                <td style={{ ...A.td, textAlign: 'center' }}><input type="checkbox" disabled={!can} checked={!!r.resolved} onChange={e => up(i, 'resolved', e.target.checked)} style={{ width: 18, height: 18, accentColor: TEAL }} aria-label="Resolved" /></td>
                <td style={A.td}><input disabled={!can} value={r.topic || ''} onChange={e => up(i, 'topic', e.target.value)} style={{ ...A.in, width: 120 }} aria-label="Topic" /></td>
                <td style={{ ...A.td, textAlign: 'right' }}>{can && <button style={{ ...A.sm, ...A.danger }} onClick={() => { setRows(x => x.filter((_, j) => j !== i)); setDirty(true) }}>Delete</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {rows.length === 0 && <Empty title="No dispositions" text="Add the outcomes agents choose from, like “Order status given” or “Refund started”." />}
      </div>
      <p style={A.sub}><b>Final</b> closes the customer’s issue. <b>Resolved</b> counts toward first-call resolution. Callback schedules a follow-up for the agent.</p>
    </>
  )
}

// =====================================================================================================================
// Not-ready reasons (Five9 "Reason Codes")
// =====================================================================================================================
export function ReasonCodesPage({ args, can }) {
  const { cat, err, note, save } = useCatalog(args)
  const [rows, setRows] = useState(null)
  const [dirty, setDirty] = useState(false)
  useEffect(() => { if (cat && !dirty) setRows((cat.reason_codes || []).map(r => ({ ...r }))) }, [cat, dirty])
  if (!rows) return <div style={A.card}>{err || 'Loading…'}</div>
  const up = (i, k, v) => { setRows(r => r.map((x, j) => (j === i ? { ...x, [k]: v } : x))); setDirty(true) }
  return (
    <>
      <div style={A.hd}>
        <div><h2 style={A.h2}>Not-ready reasons</h2><p style={A.sub}>The reasons agents pick when they step away. They show on the supervisor board and in reports.</p></div>
        {can && <div style={{ display: 'flex', gap: 8 }}>
          <button style={A.btn} onClick={() => { setRows(r => [...r, { name: '', paid: true, max_mins: '' }]); setDirty(true) }}>+ Add</button>
          <button style={A.pri} disabled={!dirty} onClick={async () => { if (await save('reason_codes', rows.filter(r => String(r.name || '').trim()).map(r => ({ ...r, name: r.name.trim(), max_mins: r.max_mins ? Number(r.max_mins) : null })), 'Saved. Agents see these the next time they take a break.')) setDirty(false) }}>Save</button>
        </div>}
      </div>
      {note && <div style={A.note}>{note}</div>}{err && <div style={A.err}>{err}</div>}
      <div style={A.card}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead><tr>{['Reason', 'Paid time', 'Expected length (minutes)', ''].map(h => <th key={h} style={A.th}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td style={A.td}><input disabled={!can} value={r.name || ''} onChange={e => up(i, 'name', e.target.value)} style={{ ...A.in, width: 220, fontWeight: 700 }} aria-label="Reason" /></td>
              <td style={A.td}><Switch disabled={!can} on={r.paid !== false} label="Paid" onChange={v => up(i, 'paid', v)} /></td>
              <td style={A.td}><input disabled={!can} type="number" min={1} max={240} value={r.max_mins ?? ''} placeholder="No limit" onChange={e => up(i, 'max_mins', e.target.value)} style={{ ...A.in, width: 120 }} aria-label="Expected length" /></td>
              <td style={{ ...A.td, textAlign: 'right' }}>{can && <button style={{ ...A.sm, ...A.danger }} onClick={() => { setRows(x => x.filter((_, j) => j !== i)); setDirty(true) }}>Delete</button>}</td>
            </tr>
          ))}</tbody>
        </table>
        {rows.length === 0 && <Empty title="Using the standard list" text="Agents see Break, Lunch, Meeting and Training until you add your own." />}
      </div>
    </>
  )
}

