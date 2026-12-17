// ============================================================
//  PhoneSetup — clients build their own inbound lines and outbound campaigns (2026-11-10, Becky).
//  Portal page "Phone setup". Edit: Opsis staff, client admins (all brands), RMs (their brand).
//  GMs see their location read-only. Phone numbers are connected by Opsis.
//  RPCs: pc_setup_get, pc_line_save, pc_campaign_save, pc_campaign_contacts.
// ============================================================
import Scripts from '../../modules/Scripts'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import CxEngineSetup, { StormSwitch, LINE_DEFAULTS, ScreenRecSetting, SpamBlocks } from '../components/CxEngineSetup'
import ExtensionsAdmin from '../components/ExtensionsAdmin'
import { AgentsPage, AgentProfilesPage, SkillsPage, DispositionsPage, ReasonCodesPage } from '../components/AgentAdmin'

// Speed-to-lead "middle ground" cadence (Becky's doc, Sept 2026): 8 dials over 5 dialing days, 5 in the first two days.
const WHEN = [['asap', 'Right away (within 15 seconds)'], ['after_minutes', 'Minutes after the last step'], ['after_hours', 'Hours after the last dial'], ['morning', 'Morning (8–11 am)'], ['late_morning', 'Late morning (10 am–12 pm)'],
  ['evening', 'Evening (5:30–7:30 pm)'], ['late_morning_or_evening', 'Late morning or evening'], ['any', 'Any open time']]
const VMS = [['leave', 'Leave VM'], ['none', 'No VM'], ['final', 'Final VM, then retire']]
// 12/14 (Rob #46): a plan can mix calls, texts and emails. Texts go out through SalesMsg and emails through HubSpot —
// for now the CSR sends them (the step shows up on their phone screen with the wording); automatic later.
const CHANNELS = [['call', '📞 Call'], ['text', '💬 Text'], ['email', '✉️ Email']]
const STEPS_PLAN = [
  { day: 1, when: 'asap', vm: 'leave', channel: 'call' },
  { day: 1, when: 'after_minutes', mins: 2, vm: 'none', channel: 'text', text: 'Hi {{first_name}}, this is {{agent_first}} with {{brand}}. I just tried you about your {{reason}}. Is now a good time to call, or would you rather book online?' },
  { day: 1, when: 'after_hours', hours: 2, vm: 'none', channel: 'call' },
  { day: 2, when: 'morning', vm: 'none', channel: 'email', subject: 'Your {{brand}} request', text: 'Hi {{first_name}},\n\nWe tried to reach you about your {{reason}}. Reply to this email or call us to set up a time that works for you.\n\n{{agent_first}}, {{brand}}' },
  { day: 3, when: 'late_morning_or_evening', vm: 'final', channel: 'call' },
]
const S2L_CADENCE = [
  { day: 1, when: 'asap', vm: 'leave' }, { day: 1, when: 'after_hours', hours: 3, vm: 'none' }, { day: 1, when: 'evening', vm: 'none' },
  { day: 2, when: 'morning', vm: 'leave' }, { day: 2, when: 'evening', vm: 'none' },
  { day: 3, when: 'late_morning_or_evening', vm: 'none' }, { day: 4, when: 'late_morning_or_evening', vm: 'leave' }, { day: 5, when: 'any', vm: 'final' },
]
const S2L_HOURS = { 1: ['08:00', '19:30'], 2: ['08:00', '19:30'], 3: ['08:00', '19:30'], 4: ['08:00', '19:30'], 5: ['08:00', '19:30'], 6: ['08:00', '14:00'], 0: ['10:00', '14:00'] }
const DAYS = [['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['0', 'Sun']]
const TZS = [['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Los_Angeles', 'Pacific']]
const MODES = [
  ['preview', 'Preview', 'CSR sees the contact, then clicks Call'],
  ['progressive', 'Progressive', 'Calls automatically after a short countdown'],
  ['auto', 'Auto-dial (speed to lead)', 'Calls the moment a lead arrives — no countdown'],
]
// Campaign types (2026-11-10): outbound is worked in the location's chosen order (Blending tab).
const KINDS = [['missed', 'Missed calls'], ['s2l', 'Speed to lead'], ['callback', 'Callbacks'], ['lifecycle', 'Lifecycle'], ['not_booked', 'Not booked / open quotes'], ['other', 'Other']]
const kindLabel = k => (KINDS.find(x => x[0] === k) || KINDS[5])[1]
const STATUS = { active: ['Live', '#15803d', '#dcfce7'], paused: ['Paused', '#b45309', '#fef3c7'], draft: ['Draft', '#475569', '#f1f5f9'] }
const fmtPhone = v => { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (v || '') }
// Manual dialing isn't a campaign choice (2026-11-10, Becky) — CSRs use the dial pad on their Phone page.
const modeOf = c => c.is_manual ? 'preview' : c.mode === 'progressive' && Number(c.delay) === 0 ? 'auto' : c.mode

export default function PhoneSetup({ clientId = null }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('in')
  const [edit, setEdit] = useState(null)   // {kind:'line'|'camp', row}
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const args = useCallback(x => (clientId ? { ...x, p_client: clientId } : x), [clientId])

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('pc_setup_get', args({}))
    if (error) setErr(error.message); else { setD(data); setErr('') }
  }, [args])
  useEffect(() => { load() }, [load])
  // The portal's ← Back button closes an open form first, so you land back on the list/tab you came from (2026-11-10, Becky).
  useEffect(() => {
    if (!edit) return
    window.__oqExtBack = () => { setEdit(null); setMsg(''); return true }
    return () => { delete window.__oqExtBack }
  }, [edit])

  async function save(kind, row) {
    setSaving(true); setMsg('')
    const { data, error } = await supabase.rpc(kind === 'line' ? 'pc_line_save' : 'pc_campaign_save', args({ p: row }))
    setSaving(false)
    if (error) { setMsg(error.message); return false }
    setD(data); setEdit(null); setMsg('Saved.'); setTimeout(() => setMsg(''), 2500)
    return true
  }

  if (err && !d) return <div style={S.card}><b>Couldn’t load phone setup.</b><p style={S.mut}>{err}</p></div>
  if (!d) return <div style={S.card}>Loading phone setup…</div>
  const can = !!d.can_edit
  // Becky 12/16: a client with no brands (new portals) gets a plain Phone setup: no brand scope, "agents", and only the
  // tabs that apply. Outbound campaigns + Blending come back once the client has campaigns; Central team needs brands.
  const brandless = !(d.brands || []).length
  const hasCamps = d.campaigns.some(c => !c.is_manual)
  const scope = brandless ? '' : d.scope.location ? `${d.scope.brand} · ${d.scope.location}` : d.scope.brand || 'All brands'

  if (edit?.kind === 'line') return <LineForm d={d} row={edit.row} can={can} saving={saving} msg={msg} args={args} onData={setD} onCancel={() => { setEdit(null); setMsg('') }} onSave={r => save('line', r)} />
  if (edit?.kind === 'camp') return <CampForm d={d} row={edit.row} can={can} saving={saving} msg={msg} args={args} reload={load} onCancel={() => { setEdit(null); setMsg('') }} onSave={r => save('camp', r)} />
  if (brandless) return <PhoneSetupV2 d={d} setD={setD} load={load} args={args} can={can} msg={msg} onEdit={setEdit} clientId={clientId} />

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ ...S.card, display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={S.h1}>Phone setup {scope && <span style={{ fontWeight: 600, color: 'light-dark(#5F6763, #b3c1c7)', fontSize: 14 }}>· {scope}</span>}</div>
          <div style={S.mut}>{can ? (brandless ? 'Build the lines your customers call and how your agents answer them.' : 'Build the lines your customers call and the lists your CSRs call out to.') : (brandless ? 'View only. Ask an admin to make changes.' : 'View only. Ask an admin or your RM to make changes.')}</div>
        </div>
        <div style={S.seg}>
          {(brandless
            ? [['in', `Inbound lines (${d.lines.length})`]].concat(hasCamps ? [['out', `Outbound campaigns (${d.campaigns.filter(c => !c.is_manual).length})`], ['blend', 'Blending']] : [])
                .concat([['access', 'Agent access']]).concat(can ? [['people', 'Agents & extensions']] : []).concat([['cx', 'Call routing'], ['scripts', 'Scripts'], ['fields', 'Script fields']])
            : [['in', `Inbound lines (${d.lines.length})`], ['out', `Outbound campaigns (${d.campaigns.filter(c => !c.is_manual).length})`], ['blend', 'Blending']].concat([['access', 'CSR access']]).concat(!d.scope.brand && can ? [['people', 'People & extensions']] : []).concat(!d.scope.brand && can ? [['central', 'Central team']] : []).concat([['cx', 'Advanced engine']])
          ).map(([k, l]) => (
            <button key={k} onClick={() => { if (tab === 'scripts' && k !== 'scripts') load(); setTab(k) }} style={{ ...S.segBtn, ...(tab === k ? S.segOn : {}) }}>{l}</button>
          ))}
        </div>
      </div>
      {msg && <div style={S.ok}>{msg}</div>}

      {tab === 'scripts' ? <div style={S.card}><Scripts portalClient={clientId || 'self'} /></div> : tab === 'fields' ? <ScriptFields /> : tab === 'people' ? <ExtensionsAdmin args={args} can={can} /> : tab === 'access' ? <CsrAccess d={d} args={args} /> : tab === 'cx' ? <CxEngineSetup args={args} people={d.people || []} can={can} /> : tab === 'central' ? <CentralTeam args={args} onChange={load} /> : tab === 'blend' ? <Blending d={d} args={args} /> : tab === 'in' ? (
        <>
          {/* Storm / emergency closure — moved here from the Wallboard (Becky 11/20: the wallboard is informational only) */}
          {/* Becky 12/16: for new (brandless) portals it's a small pill that opens the closure box only when an admin needs it */}
          {(d.brands || []).length ? <StormSwitch clientId={clientId} /> : <StormPill clientId={clientId} />}
          {can && <div><button style={S.primary} onClick={() => setEdit({ kind: 'line', row: null })}>+ New inbound line</button></div>}
          {d.lines.length === 0 && <div style={S.card}><p style={S.mut}>No inbound lines yet.</p></div>}
          <div style={S.grid}>
            {d.lines.map(l => (
              <div key={l.id} style={S.card}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>{l.name}</div>
                  <span style={{ ...S.pill, color: l.active ? 'light-dark(#15803d, #20c55e)' : 'light-dark(#475569, #b3c1c7)', background: l.active ? 'light-dark(#dcfce7, #133920)' : 'light-dark(#f1f5f9, #1b2327)' }}>{l.active ? 'On' : 'Off'}</span>
                </div>
                <div style={S.mut}>{[l.brand, l.location].filter(Boolean).join(' · ')}</div>
                <div style={{ marginTop: 8, fontSize: 13 }}>{l.number ? <>Rings on <b>{fmtPhone(l.number)}</b></> : <span style={{ color: 'light-dark(#b45309, #e07524)' }}>No number connected yet — Opsis connects it</span>}</div>
                <div style={S.statRow}>
                  <Stat v={(l.menu || []).length || '—'} l="Menu options" /><Stat v={new Set((l.members || []).map(m => m.profile_id)).size} l="People answering" />
                  <Stat v={l.today?.calls || 0} l="Calls 24h" /><Stat v={l.today?.missed || 0} l="Missed 24h" warn={l.today?.missed > 0} />
                </div>
                <button style={{ ...S.btn, marginTop: 10 }} onClick={() => setEdit({ kind: 'line', row: l })}>{can ? 'Edit' : 'View'}</button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          {can && <div><button style={S.primary} onClick={() => setEdit({ kind: 'camp', row: null })}>+ New outbound campaign</button></div>}
          {d.campaigns.filter(c => !c.is_manual).length === 0 && <div style={S.card}><p style={S.mut}>No campaigns yet.</p></div>}
          <div style={S.grid}>
            {d.campaigns.filter(c => !c.is_manual).map(c => {
              const st = STATUS[c.status] || STATUS.draft
              const m = MODES.find(x => x[0] === modeOf(c))
              return (
                <div key={c.id} style={S.card}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ fontWeight: 800, fontSize: 15 }}>{c.name}</div>
                    <span style={{ ...S.pill, color: st[1], background: st[2] }}>{st[0]}</span>
                  </div>
                  <div style={S.mut}>{[c.brand, c.location].filter(Boolean).join(' · ')} · {kindLabel(c.kind)} · {m ? m[1] : c.mode}</div>
                  <div style={S.statRow}>
                    <Stat v={c.stats?.pending || 0} l="Waiting to call" /><Stat v={c.stats?.done || 0} l="Finished" />
                    <Stat v={(c.agents || []).length} l="CSRs" /><Stat v={c.max_attempts} l="Max tries" />
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <button style={S.btn} onClick={() => setEdit({ kind: 'camp', row: c })}>{can ? 'Edit' : 'View'}</button>
                    {can && c.status !== 'active' && <button style={{ ...S.btn, color: 'light-dark(#15803d, #20c55e)', borderColor: '#86efac' }} disabled={saving} onClick={() => save('camp', { id: c.id, name: c.name, brand: c.brand, location: c.location, status: 'active' })}>Go live</button>}
                    {can && c.status === 'active' && <button style={{ ...S.btn, color: 'light-dark(#b45309, #e07524)' }} disabled={saving} onClick={() => save('camp', { id: c.id, name: c.name, brand: c.brand, location: c.location, status: 'paused' })}>Pause</button>}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

function Stat({ v, l, warn }) { return <div><div style={{ fontSize: 18, fontWeight: 800, color: warn ? '#b91c1c' : '#1C2421' }}>{v}</div><div style={{ fontSize: 11, color: 'light-dark(#5F6763, #b3c1c7)' }}>{l}</div></div> }

// ---------- shared bits ----------
// Dial-by-dial plan (2026-11-10, Becky): each dial gets a day, a time window and a voicemail rule.
function Cadence({ value, onChange, disabled }) {
  const rows = value || []
  const upd = (i, k, v) => onChange(rows.map((r, j) => j === i ? { ...r, [k]: v } : r))
  const calls = rows.filter((r, i) => i === 0 || (r.channel || 'call') === 'call')
  const vmCount = calls.filter(r => r.vm !== 'none').length
  const texts = rows.filter((r, i) => i > 0 && r.channel === 'text').length, emails = rows.filter((r, i) => i > 0 && r.channel === 'email').length
  const days = rows.reduce((m, r) => Math.max(m, Number(r.day) || 1), 1)
  return (
    <div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ textAlign: 'left', color: 'light-dark(#5F6763, #b3c1c7)', fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4 }}>
            <th style={{ padding: '6px 8px' }}>Step</th><th style={{ padding: '6px 8px' }}>Type</th><th style={{ padding: '6px 8px' }}>Day</th><th style={{ padding: '6px 8px' }}>Timing</th><th style={{ padding: '6px 8px' }}>Voicemail</th><th />
          </tr></thead>
          <tbody>{rows.map((r, i) => { const ch = r.channel || 'call'; return (<Fragment key={i}>
            <tr style={{ borderTop: '1px solid light-dark(#EEEAE2, #2a3439)', background: Number(r.day) <= 2 ? 'light-dark(#F4F8F5, #1b2528)' : 'transparent' }}>
              <td style={{ padding: '6px 8px', fontWeight: 800 }}>{i + 1}</td>
              <td style={{ padding: '6px 8px' }}><select disabled={disabled || i === 0} value={i === 0 ? 'call' : ch} onChange={e => upd(i, 'channel', e.target.value)} style={S.inSm}>
                {CHANNELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
              <td style={{ padding: '6px 8px' }}><select disabled={disabled} value={r.day || 1} onChange={e => upd(i, 'day', Number(e.target.value))} style={S.inSm}>
                {Array.from({ length: 14 }, (_, k) => k + 1).map(n => <option key={n} value={n}>Day {n}</option>)}</select></td>
              <td style={{ padding: '6px 8px' }}>
                <select disabled={disabled || i === 0} value={i === 0 ? 'asap' : (r.when || 'any')} onChange={e => upd(i, 'when', e.target.value)} style={S.inSm}>
                  {WHEN.filter(w => i === 0 || w[0] !== 'asap').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                {r.when === 'after_minutes' && i > 0 && <select disabled={disabled} value={r.mins || 5} onChange={e => upd(i, 'mins', Number(e.target.value))} style={{ ...S.inSm, marginLeft: 6 }}>
                  {[1, 2, 5, 10, 15, 30, 45].map(n => <option key={n} value={n}>{n} min</option>)}</select>}
                {r.when === 'after_hours' && i > 0 && <select disabled={disabled} value={r.hours || 3} onChange={e => upd(i, 'hours', Number(e.target.value))} style={{ ...S.inSm, marginLeft: 6 }}>
                  {[1, 2, 3, 4, 6, 8, 24].map(n => <option key={n} value={n}>{n} hr{n > 1 ? 's' : ''}</option>)}</select>}
              </td>
              <td style={{ padding: '6px 8px' }}>{ch === 'call' ? <select disabled={disabled} value={r.vm || 'none'} onChange={e => upd(i, 'vm', e.target.value)} style={S.inSm}>
                {VMS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select> : <span style={S.mut}>{ch === 'text' ? 'CSR sends it in SalesMsg' : 'CSR sends it from HubSpot'}</span>}</td>
              <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{!disabled && <>
                <button style={S.link} disabled={i === 0} onClick={() => { const n = [...rows]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onChange(n) }}>↑</button>
                <button style={S.link} disabled={i === rows.length - 1} onClick={() => { const n = [...rows]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; onChange(n) }}>↓</button>
                {rows.length > 1 && <button style={S.link} onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button>}
              </>}</td>
            </tr>
            {ch !== 'call' && <tr style={{ background: Number(r.day) <= 2 ? 'light-dark(#F4F8F5, #1b2528)' : 'transparent' }}><td />
              <td colSpan={5} style={{ padding: '0 8px 10px' }}>
                {ch === 'email' && <input disabled={disabled} value={r.subject || ''} onChange={e => upd(i, 'subject', e.target.value)} placeholder="Email subject" style={{ ...S.inSm, width: '100%', boxSizing: 'border-box', marginBottom: 6 }} />}
                <textarea disabled={disabled} rows={ch === 'email' ? 4 : 2} value={r.text || ''} onChange={e => upd(i, 'text', e.target.value)}
                  placeholder={ch === 'text' ? 'Text message' : 'Email message'} style={{ ...S.inSm, width: '100%', boxSizing: 'border-box', resize: 'vertical' }} />
                <span style={S.mut}>Fills in: {'{{first_name}}'} {'{{agent_first}}'} {'{{brand}}'} {'{{reason}}'}</span>
              </td></tr>}
          </Fragment>) })}</tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
        {!disabled && rows.length < 20 && <button style={S.btn} onClick={() => onChange([...rows, { day: Math.min(14, (Number(rows[rows.length - 1]?.day) || 1) + 1), when: 'any', vm: 'none', channel: 'call' }])}>+ Add a step</button>}
        {!disabled && <button style={S.link} onClick={() => onChange(S2L_CADENCE.map(x => ({ ...x })))}>Reset to the speed-to-lead plan</button>}
        {!disabled && <button style={S.link} onClick={() => onChange(STEPS_PLAN.map(x => ({ ...x })))}>Use the call · text · call · email plan</button>}
        <span style={S.mut}>{calls.length} call{calls.length === 1 ? '' : 's'}{texts ? ` · ${texts} text${texts > 1 ? 's' : ''}` : ''}{emails ? ` · ${emails} email${emails > 1 ? 's' : ''}` : ''} over {days} day{days > 1 ? 's' : ''} · {vmCount} voicemail{vmCount === 1 ? '' : 's'} · weekends count as days · retired after the last step</span>
      </div>
    </div>
  )
}
function Hours({ value, onChange, disabled }) {
  const h = value || {}
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {DAYS.map(([k, l]) => {
        const on = Array.isArray(h[k])
        return (
          <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ width: 70, display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" disabled={disabled} checked={on} onChange={() => { const n = { ...h }; if (on) delete n[k]; else n[k] = ['09:00', '17:00']; onChange(n) }} /> {l}
            </label>
            {on ? (<>
              <input type="time" disabled={disabled} value={h[k][0]} onChange={e => onChange({ ...h, [k]: [e.target.value, h[k][1]] })} style={S.inSm} />
              <span style={S.mut}>to</span>
              <input type="time" disabled={disabled} value={h[k][1]} onChange={e => onChange({ ...h, [k]: [h[k][0], e.target.value] })} style={S.inSm} />
            </>) : <span style={S.mut}>Closed</span>}
          </div>
        )
      })}
    </div>
  )
}
// Only people from the line's / campaign's brand (and location, when one is set) — 2026-11-10, Becky.
// Anyone already picked stays visible so they can be unchecked.
// Centralized CSRs approved for this brand (Central team tab) show too, tagged "Central".
// Admins can flip "Show everyone" to pick from every CSR.
// Becky 12/16: a client with no brands (brandless) never sees brand wording: everyone shows, and CSRs are "Agents".
function People({ people, selected, onChange, disabled, filter, brand, location, allowAll, brandless }) {
  const [all, setAll] = useState(false)
  const loc = String(location || '').trim().toLowerCase()
  const central = p => !!brand && p.brand !== brand && (p.approved || []).includes(brand)
  const list = people.filter(p => selected.includes(p.id) || all || (brandless && (!filter || filter(p))) || (
    (!filter || filter(p)) && (
      central(p) ||
      ((brand ? p.brand === brand : false) && (!loc || !p.location || String(p.location).toLowerCase() === loc)))))
  const groups = [['CSR', brandless ? 'Agents' : 'CSRs'], ['GM', 'GMs'], ['RM', 'RMs'], ['ADMIN', 'Admins'], ['MANAGER', 'Managers']]
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {groups.map(([r, label]) => {
        const g = list.filter(p => p.role === r); if (!g.length) return null
        return (
          <div key={r}>
            <div style={S.cap}>{label}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {g.map(p => {
                const on = selected.includes(p.id)
                return (
                  <label key={p.id} style={{ ...S.chip, background: on ? 'light-dark(#E6F0EA, #222c31)' : 'light-dark(#fff, #161d21)', borderColor: on ? '#2F7D5B' : 'light-dark(#E1DCD2, #2a3439)' }}>
                    <input type="checkbox" disabled={disabled} checked={on} onChange={() => onChange(on ? selected.filter(x => x !== p.id) : [...selected, p.id])} />
                    {p.name}{p.brand && p.brand !== brand ? <span style={{ color: '#8a918d' }}> · {p.brand}</span> : ''}{p.location ? <span style={{ color: '#8a918d' }}> · {p.location}</span> : ''}
                    {central(p) && <span style={{ ...S.pill, padding: '1px 7px', fontSize: 10.5, background: 'light-dark(#E0E7FF, #131c39)', color: 'light-dark(#3730A3, #8a85db)' }}>Central</span>}
                  </label>
                )
              })}
            </div>
          </div>
        )
      })}
      {list.length === 0 && <span style={S.mut}>{brandless ? 'No agents yet. Add them under People & extensions.' : brand ? `No ${brand}${loc ? ' ' + location : ''} people yet.` : 'Pick a brand first.'}</span>}
      {allowAll && !disabled && !brandless && <label style={{ fontSize: 12.5, color: 'light-dark(#5F6763, #b3c1c7)', display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        <input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Show every CSR (all brands)</label>}
    </div>
  )
}
// Script fields directory (Becky 12/16): every placeholder a call script can use, with Copy buttons.
const SCRIPT_FIELDS = [
  ['The agent', [['{{agent.Name}}', "Agent's full name", 'Jordan Lee'], ['{{agent.FirstName}}', "Agent's first name", 'Jordan']]],
  ['The customer', [['{{customer.Name}}', "Customer's full name", 'Dana Whitfield'], ['{{customer.FirstName}}', "Customer's first name", 'Dana'], ['{{customer.LastName}}', "Customer's last name", 'Whitfield'],
    ['{{customer.Phone}}', 'Number they called from', '(555) 010-4477'], ['{{customer.Email}}', 'Email on their record', 'dana@example.com'], ['{{customer.Address}}', 'Address on their record', '12 Elm St'],
    ['{{company}}', "Customer's company, if they have one", 'Whitfield Design']]],
  ['The call', [['{{reason}}', 'Why they called (menu, AI assistant or the lead)', 'Where is my order'], ['{{menu_option}}', 'Menu option they picked', 'Orders & delivery'],
    ['{{callback_number}}', 'Best number to call them back', '(555) 010-9921'], ['{{lead_source}}', 'Where the contact came from (outbound lists)', 'Website form']]],
  ['Your own fields', [['{{order_number}}', 'Any field on the customer’s record or contact list works the same way: put its name in double braces', 'LK-48213']]],
]
function ScriptFields() {
  const [copied, setCopied] = useState('')
  const copy = (t) => { try { navigator.clipboard.writeText(t).then(() => { setCopied(t); setTimeout(() => setCopied(''), 1500) }) } catch { /* copy blocked */ } }
  return (
    <Section title="Script fields" hint="Put these in a call script and the agent's screen fills them in on every call. Anything with no value shows highlighted, like [customer name], so the agent knows to ask. Capital letters don't matter.">
      {SCRIPT_FIELDS.map(([group, rows]) => (
        <div key={group} style={{ marginBottom: 14 }}>
          <div style={S.cap}>{group}</div>
          <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
            {rows.map(([tag, what, ex]) => (
              <div key={tag} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '8px 10px', border: '1px solid light-dark(#EEEAE2, #2a3439)', borderRadius: 10 }}>
                <code style={{ fontWeight: 700, minWidth: 190 }}>{tag}</code>
                <span style={{ flex: '1 1 220px', minWidth: 0 }}>{what}<span style={S.mut}> · e.g. {ex}</span></span>
                <button type="button" style={S.btn} onClick={() => copy(tag)}>{copied === tag ? 'Copied' : 'Copy'}</button>
              </div>
            ))}
          </div>
        </div>
      ))}
      <div style={S.mut}>Example: “Thanks for calling, this is {'{{agent.FirstName}}'}. Am I speaking with {'{{customer.FirstName}}'}?”</div>
    </Section>
  )
}
function StormPill({ clientId }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        style={{ border: '1px solid light-dark(#E1DCD2, #2a3439)', background: open ? 'light-dark(#FEF2F2, #2a1515)' : 'light-dark(#fff, #161d21)', color: 'light-dark(#991b1b, #f19a9a)', borderRadius: 999, padding: '6px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer', minHeight: 32 }}>
        {open ? 'Hide emergency closure' : 'Emergency closure…'}
      </button>
      {open && <div style={{ marginTop: 10 }}><StormSwitch clientId={clientId} /></div>}
    </div>
  )
}
function Section({ title, hint, children }) {
  return <div style={S.card}><div style={{ fontWeight: 800, fontSize: 15, marginBottom: hint ? 2 : 10 }}>{title}</div>{hint && <div style={{ ...S.mut, marginBottom: 12 }}>{hint}</div>}{children}</div>
}
function Field({ label, children, hint }) { return <label style={S.lbl}>{label}{children}{hint && <span style={{ ...S.mut, fontWeight: 400 }}>{hint}</span>}</label> }
function FormBar({ title, onCancel, onSave, saving, can, msg }) {
  return (
    <div style={{ ...S.card, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', position: 'sticky', top: 0, zIndex: 5 }}>
      <div style={S.h1}>{title}</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {msg && <span style={{ fontSize: 13, color: /Saved/.test(msg) ? 'light-dark(#15803d, #20c55e)' : 'light-dark(#b91c1c, #e86464)' }}>{msg}</span>}
        <button style={S.btn} onClick={onCancel}>{can ? 'Cancel' : 'Back'}</button>
        {can && <button style={S.primary} disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  )
}

// ---------- inbound line ----------
function LineForm({ d, row, can, saving, msg, args, onData, onCancel, onSave }) {
  const [f, setF] = useState(() => row ? JSON.parse(JSON.stringify(row)) : {
    name: '', brand: d.scope.brand || '', location: d.scope.location || '', active: true, timezone: 'America/Chicago', ring_seconds: 25, record_calls: true, ai_enabled: true,
    greeting: '', menu: [], members: [], hours: { 1: ['08:00', '17:00'], 2: ['08:00', '17:00'], 3: ['08:00', '17:00'], 4: ['08:00', '17:00'], 5: ['08:00', '17:00'] }, callback_campaign_id: null,
  })
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const queues = useMemo(() => ['main', ...new Set((f.menu || []).map(m => m.queue).filter(Boolean))], [f.menu])
  const membersOf = q => (f.members || []).filter(m => (m.queue || 'main') === q).map(m => m.profile_id)
  const setMembers = (q, ids) => set('members', [...(f.members || []).filter(m => (m.queue || 'main') !== q), ...ids.map(id => ({ profile_id: id, queue: q }))])
  const dis = !can
  // Missed-call campaigns: this line's brand (and location, if the campaign has one). Missed-call campaigns first.
  const [mcBusy, setMcBusy] = useState(false)
  const [mcMsg, setMcMsg] = useState('')
  const kindLabel = k => (KINDS.find(x => x[0] === (k || 'other')) || [, 'Other'])[1]
  const missedCamps = d.campaigns
    .filter(c => !c.is_manual && (!f.brand || c.brand === f.brand) && (!f.location || !c.location || String(c.location).toLowerCase() === String(f.location).toLowerCase()))
    .sort((a, b) => ((a.kind === 'missed') ? 0 : 1) - ((b.kind === 'missed') ? 0 : 1) || a.name.localeCompare(b.name))
  async function createMissed() {
    if (!f.brand && (d.brands || []).length) { setMcMsg('Pick a brand first.'); return }
    setMcBusy(true); setMcMsg('')
    const name = [f.brand, f.location].filter(Boolean).join(' ') ? `${[f.brand, f.location].filter(Boolean).join(' ')} — Missed calls` : `${f.name || 'Main line'} — Missed calls`
    const agents = [...new Set((f.members || []).map(m => m.profile_id))]
    const { data, error } = await supabase.rpc('pc_campaign_save', args({ p: {
      name, brand: f.brand, location: f.location || null, status: 'active', kind: 'missed', timezone: f.timezone || 'America/Chicago',
      hours: f.hours, max_attempts: 3, retry_minutes: [15, 120, 1440], record_calls: true, script_id: null, agents,
      dispositions: d.dispositions, is_manual: false, mode: 'preview', delay: 3 } }))
    setMcBusy(false)
    if (error) { setMcMsg(error.message); return }
    onData(data)
    const made = (data.campaigns || []).filter(c => c.name === name && c.kind === 'missed').pop()
    if (made) { set('callback_campaign_id', made.id); setMcMsg('Created. Save the line to keep it.') }
  }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <FormBar title={row ? `Edit: ${row.name}` : 'New inbound line'} onCancel={onCancel} onSave={() => onSave(f)} saving={saving} can={can} msg={msg} />
      <Section title="Basics">
        <div style={S.form}>
          <Field label="Line name"><input disabled={dis} value={f.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Cheney Door — Salina main line" style={S.input} /></Field>
          {(d.brands || []).length > 0 && <Field label="Brand">{d.scope.brand ? <input disabled value={d.scope.brand} style={S.input} /> :
            <select disabled={dis} value={f.brand || ''} onChange={e => set('brand', e.target.value)} style={S.input}><option value="">Pick a brand</option>{d.brands.map(b => <option key={b}>{b}</option>)}</select>}</Field>}
          <Field label="Location"><input disabled={dis || !!d.scope.location} value={f.location || ''} onChange={e => set('location', e.target.value)} placeholder="e.g. Salina" style={S.input} /></Field>
          <Field label="Number customers call" hint={f.number ? `Connected: ${fmtPhone(f.number)}` : 'Opsis connects the line to this number.'}>
            <input disabled={dis} value={f.published_number || ''} onChange={e => set('published_number', e.target.value)} placeholder="(785) 555-0100" style={S.input} /></Field>
          <Field label="Time zone"><select disabled={dis} value={f.timezone} onChange={e => set('timezone', e.target.value)} style={S.input}>{TZS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Line is on"><select disabled={dis} value={f.active ? '1' : '0'} onChange={e => set('active', e.target.value === '1')} style={S.input}><option value="1">On</option><option value="0">Off</option></select></Field>
        </div>
      </Section>
      <Section title="Greeting" hint="What callers hear first.">
        <textarea disabled={dis} rows={3} value={f.greeting || ''} onChange={e => set('greeting', e.target.value)} placeholder="Thank you for calling Cheney Door in Salina." style={{ ...S.input, resize: 'vertical' }} />
      </Section>
      <Section title="Phone menu" hint="Optional. Callers press a number (or say the option) to reach the right group. No options = everyone rings in one group.">
        {(f.menu || []).map((m, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ ...S.pill, background: '#14302A', color: '#fff' }}>Press {m.key}</span>
            <input disabled={dis} value={m.label || ''} onChange={e => { const n = [...f.menu]; n[i] = { ...m, label: e.target.value, queue: (m.queue && m.queue !== slug(m.label)) ? m.queue : slug(e.target.value) }; set('menu', n) }} placeholder="e.g. Schedule service" style={{ ...S.input, width: 220, marginTop: 0 }} />
            <select disabled={dis} value={m.script_id || ''} onChange={e => { const n = [...f.menu]; n[i] = { ...m, script_id: e.target.value || null }; set('menu', n) }} style={{ ...S.input, width: 240, marginTop: 0 }}>
              <option value="">No script</option>{d.scripts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {/* Advanced engine (2026-11-13): only CSRs with this skill get these calls; priority jumps the line */}
            <input disabled={dis} value={m.skill || ''} onChange={e => { const n = [...f.menu]; n[i] = { ...m, skill: e.target.value.trim() ? e.target.value : null }; set('menu', n) }} placeholder="Skill (optional)" title="Advanced engine: only CSRs with this skill get these calls" style={{ ...S.input, width: 140, marginTop: 0 }} />
            <select disabled={dis} value={m.priority || 0} onChange={e => { const n = [...f.menu]; n[i] = { ...m, priority: Number(e.target.value) || 0 }; set('menu', n) }} title="Advanced engine: higher priority callers are answered first" style={{ ...S.input, width: 130, marginTop: 0 }}>
              <option value={0}>Normal priority</option><option value={10}>High priority</option><option value={20}>Urgent</option>
            </select>
            {!dis && <button style={S.link} onClick={() => set('menu', f.menu.filter((_, j) => j !== i).map((x, j) => ({ ...x, key: String(j + 1) })))}>Remove</button>}
          </div>
        ))}
        {!dis && (f.menu || []).length < 9 && <button style={S.btn} onClick={() => set('menu', [...(f.menu || []), { key: String((f.menu || []).length + 1), label: '', queue: '', words: [] }])}>+ Add option</button>}
      </Section>
      <Section title="Who answers" hint="These people ring when they're logged in and Ready.">
        {queues.map(q => (
          <div key={q} style={{ marginBottom: 12 }}>
            {queues.length > 1 && <div style={{ fontWeight: 700, marginBottom: 6 }}>{q === 'main' ? 'Everyone else / no option picked' : (f.menu.find(m => m.queue === q)?.label || q)}</div>}
            <People people={d.people} brandless={!(d.brands || []).length} allowAll={!d.scope.brand} brand={d.scope.brand || f.brand} location={d.scope.location || f.location} selected={membersOf(q)} onChange={ids => setMembers(q, ids)} disabled={dis} />
          </div>
        ))}
      </Section>
      <Section title="Hours" hint="When CSRs answer. Outside these hours the after-hours option below takes over.">
        <Hours value={f.hours} onChange={v => set('hours', v)} disabled={dis} />
      </Section>
      <Section title="Dispositions" hint="What CSRs pick after an incoming call on this line. Add, remove, rename or reorder them.">
        <DispoEditor salesLabel={d.sales_label} value={f.dispositions || d.dispositions} standard={d.dispositions} disabled={dis} onChange={v => set('dispositions', v)} />
      </Section>
      <Section title="When nobody answers">
        <div style={S.form}>
          <Field label="Ring CSRs for"><select disabled={dis} value={f.ring_seconds} onChange={e => set('ring_seconds', Number(e.target.value))} style={S.input}>{[15, 20, 25, 30, 45, 60].map(s => <option key={s} value={s}>{s} seconds</option>)}</select></Field>
          <Field label="Then"><select disabled={dis} value={f.no_answer || (f.ai_enabled ? 'ai' : 'vm')} onChange={e => { const v = e.target.value; setF(x => ({ ...x, no_answer: v, ai_enabled: v === 'ai' })) }} style={S.input}><option value="ai">The AI CSR answers</option><option value="vm">Voicemail</option>{!(d.brands || []).length && <option value="hold">Keep them on hold (abandon if they hang up)</option>}</select></Field>
          <Field label="Missed calls go to" hint={mcMsg || (missedCamps.length ? 'Missed and hung-up callers are added to this campaign so a CSR calls them back.' : `No ${f.brand || ''} campaigns yet — pick "Create a missed calls campaign" and we'll set one up with this line's CSRs.`)}>
            <select disabled={dis || mcBusy} value={f.callback_campaign_id || ''} onChange={e => { const v = e.target.value; if (v === '__new') { createMissed(); return } set('callback_campaign_id', v || null) }} style={S.input}>
              <option value="">Don't call them back automatically</option>
              {missedCamps.map(c => <option key={c.id} value={c.id}>{c.name}{c.kind === 'missed' ? '' : ` (${kindLabel(c.kind)})`}{c.status !== 'active' ? ` · ${c.status}` : ''}</option>)}
              {!dis && <option value="__new">+ Create a missed calls campaign</option>}
            </select>{mcBusy && <span style={S.mut}> Creating…</span>}</Field>
          <Field label="Record calls"><select disabled={dis} value={f.record_calls ? '1' : '0'} onChange={e => set('record_calls', e.target.value === '1')} style={S.input}><option value="1">Yes (for QA)</option><option value="0">No</option></select></Field>
        </div>
      </Section>
    </div>
  )
}
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30)

// ---------- outbound campaign ----------
function CampForm({ d, row, can, saving, msg, args, reload, onCancel, onSave }) {
  const [f, setF] = useState(() => row ? { ...JSON.parse(JSON.stringify(row)), _mode: modeOf(row) } : {
    name: '', brand: d.scope.brand || '', location: d.scope.location || '', status: 'draft', kind: 'other', _mode: 'preview', delay: 3, timezone: 'America/Chicago', max_attempts: 4,
    retry_minutes: [60, 240, 1440], record_calls: true, script_id: null, agents: [],
    scheduling_mode: 'cadence', scheduling: { cadence: S2L_CADENCE, skip_afternoon: true, vary_hour: true },
    hours: { ...S2L_HOURS },
  })
  const [csv, setCsv] = useState('')
  const [upMsg, setUpMsg] = useState('')
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const dis = !can
  const sch = f.scheduling || {}
  const cad = Array.isArray(sch.cadence) && sch.cadence.length ? sch.cadence : S2L_CADENCE
  const setSch = (k, v) => set('scheduling', { ...sch, cadence: cad, [k]: v })
  // AI first call is only offered for brands set up (and consent confirmed) on AI Speed to Lead.
  const [aiReady, setAiReady] = useState(null)
  useEffect(() => { let on = true; if (!f.brand) { setAiReady(false); return }
    supabase.rpc('dialer_ai_ready', { p_brand: f.brand }).then(({ data }) => { if (on) setAiReady(!!data) }); return () => { on = false } }, [f.brand])
  function payload() {
    const m = f._mode
    return { id: f.id, name: f.name, brand: f.brand, location: f.location, status: f.status, kind: f.kind || 'other', timezone: f.timezone, hours: f.hours, max_attempts: f.max_attempts,
      retry_minutes: f.retry_minutes, record_calls: f.record_calls, script_id: f.script_id, agents: f.agents, dispositions: f.dispositions || d.dispositions,
      scheduling_mode: f.scheduling_mode || 'smart', ...(f.scheduling_mode === 'cadence' ? { scheduling: { cadence: cad, skip_afternoon: sch.skip_afternoon !== false, vary_hour: sch.vary_hour !== false, ai_overflow: !!sch.ai_overflow && aiReady === true, ai_after_secs: Number(sch.ai_after_secs) || 60 } } : {}),
      is_manual: false, mode: m === 'auto' ? 'progressive' : m, delay: m === 'auto' ? 0 : (m === 'progressive' ? Math.max(1, Number(f.delay) || 3) : f.delay) }
  }
  async function upload() {
    setUpMsg('')
    const rows = parseCsv(csv)
    if (!rows.length) { setUpMsg('Paste rows with at least a phone column.'); return }
    const { data, error } = await supabase.rpc('pc_campaign_contacts', args({ p_campaign: f.id, p_rows: rows }))
    if (error) { setUpMsg(error.message); return }
    setUpMsg(`Added ${data.added}. ${data.duplicates} already waiting, ${data.dnc} on do-not-call, ${data.invalid} bad numbers.`); setCsv(''); reload()
  }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <FormBar title={row ? `Edit: ${row.name}` : 'New outbound campaign'} onCancel={onCancel} onSave={() => onSave(payload())} saving={saving} can={can} msg={msg} />
      <Section title="Basics">
        <div style={S.form}>
          <Field label="Campaign name"><input disabled={dis} value={f.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Missed calls — Cheney Salina" style={S.input} /></Field>
          {(d.brands || []).length > 0 && <Field label="Brand">{d.scope.brand ? <input disabled value={d.scope.brand} style={S.input} /> :
            <select disabled={dis} value={f.brand || ''} onChange={e => set('brand', e.target.value)} style={S.input}><option value="">Pick a brand</option>{d.brands.map(b => <option key={b}>{b}</option>)}</select>}</Field>}
          <Field label="Location (optional)"><input disabled={dis || !!d.scope.location} value={f.location || ''} onChange={e => set('location', e.target.value)} style={S.input} /></Field>
          <Field label="Type" hint="Sets where it falls in the calling order (Blending)."><select disabled={dis} value={f.kind || 'other'} onChange={e => set('kind', e.target.value)} style={S.input}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Status"><select disabled={dis} value={f.status} onChange={e => set('status', e.target.value)} style={S.input}>
            <option value="draft">Draft (not calling)</option><option value="active">Live</option><option value="paused">Paused</option><option value="archived">Archived (hide)</option></select></Field>
        </div>
      </Section>
      <Section title="How it dials" hint="Never predictive — one call per CSR at a time.">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
          {MODES.map(([k, l, h]) => (
            <label key={k} style={{ ...S.choice, borderColor: f._mode === k ? '#2F7D5B' : 'light-dark(#E1DCD2, #2a3439)', background: f._mode === k ? 'light-dark(#E6F0EA, #222c31)' : 'light-dark(#fff, #161d21)' }}>
              <input type="radio" disabled={dis} checked={f._mode === k} onChange={() => set('_mode', k)} /> <b>{l}</b><div style={S.mut}>{h}</div>
            </label>
          ))}
        </div>
        {f._mode === 'progressive' && <Field label="Countdown before each call"><select disabled={dis} value={f.delay} onChange={e => set('delay', Number(e.target.value))} style={{ ...S.input, width: 160 }}>{[2, 3, 5, 8, 10, 15].map(s => <option key={s} value={s}>{s} seconds</option>)}</select></Field>}
      </Section>
      {f._mode !== 'manual' && (
        <Section title="Calling rules" hint="Calls only go out inside these hours in the customer's time zone. Booked, Not interested and Callback stop the cadence; No answer moves to the next dial.">
          <Field label="How redials are timed">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginTop: 4 }}>
              {[['cadence', 'Dial-by-dial plan', 'Set the day, time window and voicemail for every dial'], ['smart', 'Smart timing', 'Picks the hours people answer most'], ['fixed', 'Simple wait times', 'Waits a set number of minutes between tries']].map(([k, l, h]) => (
                <label key={k} style={{ ...S.choice, borderColor: (f.scheduling_mode || 'smart') === k ? '#2F7D5B' : 'light-dark(#E1DCD2, #2a3439)', background: (f.scheduling_mode || 'smart') === k ? 'light-dark(#E6F0EA, #222c31)' : 'light-dark(#fff, #161d21)' }}>
                  <input type="radio" disabled={dis} checked={(f.scheduling_mode || 'smart') === k} onChange={() => setF(x => ({ ...x, scheduling_mode: k, scheduling: k === 'cadence' ? { ...(x.scheduling || {}), cadence: cad } : x.scheduling }))} /> <b>{l}</b><div style={S.mut}>{h}</div>
                </label>))}
            </div>
          </Field>
          {f.scheduling_mode === 'cadence' && (
            <div style={{ marginTop: 12 }}>
              <Cadence value={cad} disabled={dis} onChange={v => setSch('cadence', v)} />
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 10, fontSize: 13 }}>
                <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" disabled={dis} checked={sch.skip_afternoon !== false} onChange={e => setSch('skip_afternoon', e.target.checked)} /> Skip weekday 2–5 pm for redials (Dial 1 always goes out)</label>
                <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" disabled={dis} checked={sch.vary_hour !== false} onChange={e => setSch('vary_hour', e.target.checked)} /> Don't redial at the same hour twice in a row</label>
              </div>
              <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 10, background: 'light-dark(#F4F8F5, #1b2528)', fontSize: 13 }}>
                <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', opacity: aiReady ? 1 : 0.6 }}>
                  <input type="checkbox" disabled={dis || !aiReady} checked={!!sch.ai_overflow && !!aiReady} onChange={e => setSch('ai_overflow', e.target.checked)} />
                  <b>AI makes the first call</b> if no CSR picks up a new lead within
                  <select disabled={dis || !aiReady} value={sch.ai_after_secs || 60} onChange={e => setSch('ai_after_secs', Number(e.target.value))} style={S.inSm}>{[30, 60, 90, 120, 300].map(n => <option key={n} value={n}>{n < 120 ? `${n} seconds` : `${n / 60} minutes`}</option>)}</select>
                </label>
                <div style={{ ...S.mut, marginTop: 4 }}>{aiReady === false ? `Turn on AI Speed to Lead for ${f.brand || 'this brand'} (and confirm consent) to use this.` : 'Off = CSRs make every call. If the AI doesn\'t book, the lead goes back to your CSRs with the AI\'s notes. AI calls are billed per minute.'}</div>
              </div>
            </div>
          )}
          <div style={{ ...S.form, marginTop: 12 }}>
            {f.scheduling_mode !== 'cadence' && <Field label="Tries per contact"><select disabled={dis} value={f.max_attempts} onChange={e => set('max_attempts', Number(e.target.value))} style={S.input}>{[1, 2, 3, 4, 5, 6, 8, 10].map(n => <option key={n} value={n}>{n}</option>)}</select></Field>}
            {f.scheduling_mode === 'fixed' && <Field label="Wait between tries (minutes)" hint="e.g. 60, 240, 1440 = 1 hour, 4 hours, next day">
              <input disabled={dis} value={(f.retry_minutes || []).join(', ')} onChange={e => set('retry_minutes', e.target.value.split(/[,\s]+/).map(Number).filter(n => n > 0))} style={S.input} /></Field>}
            <Field label="Default time zone"><select disabled={dis} value={f.timezone} onChange={e => set('timezone', e.target.value)} style={S.input}>{TZS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Record calls"><select disabled={dis} value={f.record_calls ? '1' : '0'} onChange={e => set('record_calls', e.target.value === '1')} style={S.input}><option value="1">Yes (for QA)</option><option value="0">No</option></select></Field>
          </div>
          <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 13.5 }}>Dialing hours</b>
            {!dis && <button style={S.link} onClick={() => set('hours', { ...S2L_HOURS })}>Use speed-to-lead hours (weekdays to 7:30 pm · Sat 8 am–2 pm · Sun 10 am–2 pm)</button>}
          </div>
          <div style={{ marginTop: 8 }}><Hours value={f.hours} onChange={v => set('hours', v)} disabled={dis} /></div>
        </Section>
      )}
      <Section title="Call script" hint="What CSRs see on the call screen.">
        <select disabled={dis} value={f.script_id || ''} onChange={e => set('script_id', e.target.value || null)} style={{ ...S.input, maxWidth: 420 }}>
          <option value="">No script</option>{d.scripts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Section>
      <Section title="CSRs on this campaign"><People people={d.people} brandless={!(d.brands || []).length} allowAll={!d.scope.brand} brand={d.scope.brand || f.brand} location={d.scope.location || f.location} selected={f.agents || []} onChange={v => set('agents', v)} disabled={dis} /></Section>
      <Section title="Dispositions" hint="What CSRs pick at the end of each call. Add, remove, rename or reorder them. The group decides Rob's intent and booking rates.">
        <DispoEditor salesLabel={d.sales_label} value={f.dispositions || d.dispositions} standard={d.dispositions} disabled={dis} onChange={v => set('dispositions', v)} />
      </Section>
      {row && f._mode !== 'manual' && (
        <Section title="Contacts to call" hint={`${row.stats?.pending || 0} waiting · ${row.stats?.done || 0} finished`}>
          {can && (<>
            <div style={S.mut}>Paste or upload a CSV with columns <b>name, phone, state, reason</b> (phone is required). Up to 5,000 rows.</div>
            <textarea rows={4} value={csv} onChange={e => setCsv(e.target.value)} placeholder={'name,phone,state,reason\nKerri Smith,785-555-0123,KS,Open quote day 15'} style={{ ...S.input, resize: 'vertical', fontFamily: 'monospace', fontSize: 12.5 }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input type="file" accept=".csv,text/csv" onChange={async e => { const file = e.target.files?.[0]; if (file) setCsv(await file.text()) }} />
              <button style={S.primary} onClick={upload} disabled={!csv.trim()}>Add contacts</button>
              {upMsg && <span style={{ fontSize: 13 }}>{upMsg}</span>}
            </div>
          </>)}
          {row.intake && (
            <div style={{ marginTop: 14, padding: 12, background: 'light-dark(#FAF8F4, #1b2327)', borderRadius: 10, border: '1px solid light-dark(#EEEAE2, #2a3439)' }}>
              <div style={{ fontWeight: 700 }}>Send contacts automatically (HubSpot or any system)</div>
              <div style={S.mut}>POST JSON to this address with the header <code>X-Opsis-Key</code>. HubSpot decides when to call by sending <code>call_after</code>.</div>
              <Copy label="Address" value={row.intake.url} /><Copy label="Key" value={row.intake.key} secret />
            </div>
          )}
        </Section>
      )}
    </div>
  )
}
function Copy({ label, value, secret }) {
  const [show, setShow] = useState(!secret)
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
      <span style={{ width: 60, fontSize: 12.5, color: 'light-dark(#5F6763, #b3c1c7)' }}>{label}</span>
      <code style={{ fontSize: 12, background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#E1DCD2, #2a3439)', borderRadius: 6, padding: '4px 8px', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{show ? value : '••••••••••••'}</code>
      {secret && <button style={S.link} onClick={() => setShow(s => !s)}>{show ? 'Hide' : 'Show'}</button>}
      <button style={S.link} onClick={() => { try { navigator.clipboard.writeText(value) } catch { /* ignore */ } }}>Copy</button>
    </div>
  )
}
// ---------- Disposition editor (2026-11-10, Becky: 100% customizable) ----------
// Each disposition: label, group (sales / service / none), result (done / try again / call back / do not call),
// booked (sales only) and "talked to the customer". The code is made from the group so reporting keeps working:
// s_booked_* = booked, s_* = wanted service / new door, c_* = existing customer, n_* = not a customer / no answer.
const DGROUPS = [['sales', 'Wanted service or a new door', '#15803d'], ['service', 'Existing customer', '#0e7490'], ['none', 'Not a customer / no answer', '#64748b']]
const OUTCOMES = [['final', 'Done'], ['retry', 'Try again later'], ['callback', 'Call back at a set time'], ['dnc', 'Do not call']]
const KEEP = ['no_answer', 'voicemail', 'busy', 'dnc', 'booked', 's_booked']
function dispoCode(x) {
  if (KEEP.includes(x.code) && (x.code === 's_booked' || x.code === 'booked' ? x.group === 'sales' && x.is_success : x.group === 'none')) return x.code
  const base = slug(x.label) || 'item'
  const pre = x.group === 'sales' ? (x.is_success ? 's_booked_' : 's_') : x.group === 'service' ? 'c_' : 'n_'
  const cur = String(x.code || '')
  if (cur.startsWith(pre) && !(pre === 's_' && cur.startsWith('s_booked'))) return cur
  return pre + base
}
function DispoEditor({ value, standard, onChange, disabled, salesLabel }) {
  // Company's own heading for the sales group (GarageCo: "Wanted service or a new door"; others from setup).
  const GROUPS = DGROUPS.map(([k, l, c]) => [k, k === 'sales' && salesLabel ? salesLabel : l, c])
  const list = Array.isArray(value) ? value : []
  const upd = (i, patch) => {
    const n = list.map((x, j) => {
      if (j !== i) return x
      const y = { ...x, ...patch }
      if (y.group !== 'sales') y.is_success = false
      if (y.outcome === 'dnc') y.is_contact = true
      y.code = dispoCode(y)
      return y
    })
    onChange(n)
  }
  const move = (i, dir) => { const j = i + dir; if (j < 0 || j >= list.length) return; const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; onChange(n) }
  const add = (group) => {
    const label = 'New disposition'
    let x = { label, group, outcome: 'final', is_contact: group !== 'none', is_success: false }
    x.code = dispoCode(x) + '_' + Math.random().toString(36).slice(2, 6)
    onChange([...list, x])
  }
  const dupes = new Set(list.map(x => x.code).filter((c, i, a) => a.indexOf(c) !== i))
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {GROUPS.map(([g, gl, color]) => {
        const rows = list.map((x, i) => [x, i]).filter(([x]) => (x.group || 'none') === g)
        return (
          <div key={g}>
            <div style={{ ...S.cap, color }}>{gl}</div>
            <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
              {rows.length === 0 && <span style={S.mut}>None</span>}
              {rows.map(([x, i]) => (
                <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', padding: '6px 8px', border: '1px solid light-dark(#EEEAE2, #2a3439)', borderRadius: 10, background: x.is_success ? '#F0FBF4' : '#fff' }}>
                  <input disabled={disabled} value={x.label} onChange={e => upd(i, { label: e.target.value })} style={{ ...S.input, width: 220, marginTop: 0 }} />
                  <select disabled={disabled} value={x.group || 'none'} onChange={e => upd(i, { group: e.target.value })} style={{ ...S.inSm }}>
                    {GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                  <select disabled={disabled} value={x.outcome || 'final'} onChange={e => upd(i, { outcome: e.target.value })} style={{ ...S.inSm }}>
                    {OUTCOMES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                  {g === 'sales' && <label style={{ fontSize: 12.5, display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" disabled={disabled} checked={!!x.is_success} onChange={e => upd(i, { is_success: e.target.checked })} /> Counts as booked</label>}
                  <label style={{ fontSize: 12.5, display: 'inline-flex', gap: 4, alignItems: 'center' }} title="Used to stop 'no answer' style results on long calls"><input type="checkbox" disabled={disabled} checked={!!x.is_contact} onChange={e => upd(i, { is_contact: e.target.checked })} /> Talked to the customer</label>
                  {dupes.has(x.code) && <span style={{ fontSize: 12, color: 'light-dark(#b91c1c, #e86464)' }}>Same name as another one</span>}
                  {!disabled && <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 4 }}>
                    <button style={S.link} onClick={() => move(i, -1)} title="Move up">↑</button>
                    <button style={S.link} onClick={() => move(i, 1)} title="Move down">↓</button>
                    <button style={{ ...S.link, color: 'light-dark(#b91c1c, #e86464)' }} onClick={() => onChange(list.filter((_, j) => j !== i))}>Remove</button>
                  </span>}
                </div>
              ))}
              {!disabled && <div><button style={S.btn} onClick={() => add(g)}>+ Add to “{gl}”</button></div>}
            </div>
          </div>
        )
      })}
      {!disabled && <div><button style={S.link} onClick={() => { if (window.confirm('Put back the standard GarageCo dispositions? Your changes here will be replaced.')) onChange(standard) }}>Reset to the standard list</button></div>}
    </div>
  )
}

// ---------- Central team (2026-11-10, Becky): approve CSRs to answer for other brands ----------
function CentralTeam({ args, onChange }) {
  const [a, setA] = useState(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { supabase.rpc('pc_approvals_get', args({})).then(({ data, error }) => { if (error) setErr(error.message); else setA(data) }) }, [args])
  async function toggle(id, brand, on) {
    const { data, error } = await supabase.rpc('pc_approval_set', args({ p_profile: id, p_brand: brand, p_on: on }))
    if (error) setErr(error.message); else { setA(data); onChange && onChange() }
  }
  if (!a) return <div style={S.card}>{err || 'Loading…'}</div>
  const rows = a.csrs.filter(c => !q || `${c.name} ${c.brand || ''} ${c.location || ''}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <Section title="Central team" hint="Approve CSRs to answer for brands other than their own. Approved CSRs show up (tagged Central) when you pick who answers a line or works a campaign for that brand.">
      {err && <div style={{ ...S.mut, color: 'light-dark(#b91c1c, #e86464)', marginBottom: 8 }}>{err}</div>}
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search CSRs" style={{ ...S.input, maxWidth: 320, marginBottom: 10 }} />
      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map(c => (
          <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 10px', border: '1px solid light-dark(#EEEAE2, #2a3439)', borderRadius: 10 }}>
            <div style={{ width: 230, minWidth: 0 }}><b>{c.name}</b><div style={S.mut}>{[c.brand || 'No home brand', c.location].filter(Boolean).join(' · ')}</div></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, flex: 1 }}>
              {a.brands.filter(b => b !== c.brand).map(b => {
                const on = (c.approved || []).includes(b)
                return <label key={b} style={{ ...S.chip, background: on ? 'light-dark(#E0E7FF, #131c39)' : 'light-dark(#fff, #161d21)', borderColor: on ? '#6366F1' : 'light-dark(#E1DCD2, #2a3439)' }}>
                  <input type="checkbox" checked={on} onChange={() => toggle(c.id, b, !on)} /> {b}</label>
              })}
            </div>
          </div>
        ))}
        {rows.length === 0 && <span style={S.mut}>No CSRs found.</span>}
      </div>
    </Section>
  )
}

// ---------- Blending (2026-11-10, Becky) ----------
// Inbound always comes first. Outbound fills the gaps in this order; outbound pauses while a
// customer is waiting on the location's line. GMs/RMs can set CSRs to inbound only.
// CSR access (Becky 11/25): every CSR login gets their scorecard; the phone is on or off per CSR.
// Off = scorecard only: no Phone tab, can't log in to take calls, and they stop ringing right away.
function CsrAccess({ d, args }) {
  const [off, setOff] = useState(null)
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('pc_phone_access_get', args({}))
    if (error) setMsg(error.message); else setOff(new Set(data?.off || []))
  }, [args])
  useEffect(() => { load() }, [load])
  async function setPhone(p, on) {
    if (!on && !window.confirm(`Turn the phone off for ${p.name}? They'll keep their scorecard, but they won't be able to take or make calls.`)) return
    setBusy(p.id); setMsg('')
    const { error } = await supabase.rpc('pc_phone_access_set', args({ p_profile: p.id, p_on: on }))
    setBusy(null)
    if (error) setMsg(error.message); else load()
  }
  const csrs = (d.people || []).filter(p => p.role === 'CSR' && (!q || `${p.name} ${p.brand || ''} ${p.location || ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => `${a.brand || ''}${a.location || ''}${a.name}`.localeCompare(`${b.brand || ''}${b.location || ''}${b.name}`))
  const nOff = off ? (d.people || []).filter(p => p.role === 'CSR' && off.has(p.id)).length : 0
  return (
    <Section title="Who gets the phone" hint="Every CSR has their scorecard. Turn the phone on only for CSRs who take or make calls in this portal. Turning it off stops their phone ringing right away.">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search CSRs" style={{ ...S.input, width: 220, marginTop: 0 }} aria-label="Search CSRs" />
        {off && <span style={S.mut}>{csrs.length} CSRs · {nOff} scorecard only</span>}
        {msg && <span style={{ fontSize: 13, color: 'light-dark(#b91c1c, #e86464)' }}>{msg}</span>}
      </div>
      {!off ? <p style={S.mut}>Loading…</p> : csrs.length === 0 ? <p style={S.mut}>No CSRs here yet.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13.5 }}>
            <thead><tr>{['CSR', 'Brand · location', 'Scorecard', 'Phone'].map(h => <th key={h} style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid light-dark(#E8E4DC, #2a3439)', fontSize: 12, color: 'light-dark(#5F6763, #b3c1c7)' }}>{h}</th>)}</tr></thead>
            <tbody>{csrs.map(p => {
              const on = !off.has(p.id)
              return (
                <tr key={p.id}>
                  <td style={{ padding: '8px 10px', borderBottom: '1px solid light-dark(#F1EEE8, #222b30)', fontWeight: 600 }}>{p.name}</td>
                  <td style={{ padding: '8px 10px', borderBottom: '1px solid light-dark(#F1EEE8, #222b30)' }}>{[p.brand, p.location].filter(Boolean).join(' · ') || '—'}</td>
                  <td style={{ padding: '8px 10px', borderBottom: '1px solid light-dark(#F1EEE8, #222b30)', color: 'light-dark(#15803d, #20c55e)' }}>On</td>
                  <td style={{ padding: '8px 10px', borderBottom: '1px solid light-dark(#F1EEE8, #222b30)' }}>
                    <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                      <input type="checkbox" checked={on} disabled={busy === p.id} onChange={() => setPhone(p, !on)} aria-label={`Phone for ${p.name}`} />
                      <span style={{ fontWeight: 600, color: on ? 'light-dark(#15803d, #20c55e)' : 'light-dark(#5F6763, #b3c1c7)' }}>{on ? 'On' : 'Off (scorecard only)'}</span>
                    </label>
                  </td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      )}
    </Section>
  )
}

function Blending({ d, args }) {
  const [brand, setBrand] = useState(d.scope.brand || d.brands[0] || '')
  const [loc, setLoc] = useState(d.scope.location || '')
  const [b, setB] = useState(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const locs = useMemo(() => [...new Set([...d.lines, ...d.campaigns].filter(x => x.brand === brand && x.location).map(x => x.location))], [d, brand])
  const load = useCallback(async () => {
    if (!brand) return
    const { data, error } = await supabase.rpc('pc_blend_get', args({ p_brand: brand, p_location: loc || null }))
    if (error) setMsg(error.message); else setB(data)
  }, [brand, loc, args])
  useEffect(() => { load() }, [load])
  if (!b) return <div style={S.card}>{msg || 'Loading…'}</div>
  const can = !!b.can_edit
  const order = b.kind_order || []
  const move = (i, dir) => { const n = [...order]; const j = i + dir; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setB({ ...b, kind_order: n }) }
  async function save() {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('pc_blend_save', args({ p: { brand, location: loc || null, kind_order: order, guard_waiting: b.guard_waiting, guard_missed_30m: b.guard_missed_30m, wrap_limit_secs: b.wrap_limit_secs } }))
    setBusy(false)
    if (error) setMsg(error.message); else { setB(data); setMsg('Saved.'); setTimeout(() => setMsg(''), 2500) }
  }
  async function inboundOnly(pid, on) {
    const { error } = await supabase.rpc('pc_inbound_only_set', args({ p_profile: pid, p_on: on, p_until: null }))
    if (error) setMsg(error.message); else load()
  }
  const io = new Set((b.inbound_only || []).map(x => x.profile_id))
  const csrs = d.people.filter(p => p.role === 'CSR' && (!brand || p.brand === brand || !p.brand) && (!loc || (p.location || '').toLowerCase() === loc.toLowerCase()))
  const campsOf = k => d.campaigns.filter(c => !c.is_manual && (c.kind || 'other') === k && c.brand === brand && (!loc || !c.location || c.location.toLowerCase() === loc.toLowerCase()))
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ ...S.card, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Field label="Brand">{d.scope.brand ? <input disabled value={brand} style={S.input} /> :
            <select value={brand} onChange={e => { setBrand(e.target.value); setLoc('') }} style={S.input}>{d.brands.map(x => <option key={x}>{x}</option>)}</select>}</Field>
          <Field label="Location">{d.scope.location ? <input disabled value={loc} style={S.input} /> :
            <select value={loc} onChange={e => setLoc(e.target.value)} style={S.input}><option value="">All locations (brand default)</option>{locs.map(x => <option key={x}>{x}</option>)}</select>}</Field>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {msg && <span style={{ fontSize: 13, color: /Saved/.test(msg) ? 'light-dark(#15803d, #20c55e)' : 'light-dark(#b91c1c, #e86464)' }}>{msg}</span>}
          {can && <button style={S.primary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
      {b.inherited && <div style={S.ok}>This location uses the {brand} brand default until you save settings for it.</div>}

      <Section title="1. Inbound always comes first" hint="A customer calling in rings the location's Ready CSRs before any list call goes out.">
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
          <input type="checkbox" disabled={!can} checked={!!b.guard_waiting} onChange={e => setB({ ...b, guard_waiting: e.target.checked })} />
          Pause list calls while a customer is waiting on this location's line
        </label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5, marginTop: 10, flexWrap: 'wrap' }}>
          Also pause list calls when
          <select disabled={!can} value={b.guard_missed_30m} onChange={e => setB({ ...b, guard_missed_30m: Number(e.target.value) })} style={{ ...S.inSm }}>
            <option value={0}>— (off)</option>{[1, 2, 3, 5, 8].map(n => <option key={n} value={n}>{n}+</option>)}
          </select>
          calls were missed in the last 30 minutes
        </div>
      </Section>

      <Section title="2. Then list calls, in this order" hint="When nobody is waiting, each Ready CSR gets the next contact from the first type that has someone to call.">
        {order.map((k, i) => {
          const cs = campsOf(k)
          return (
            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid light-dark(#EEEAE2, #2a3439)', borderRadius: 12, marginBottom: 8, background: i === 0 ? '#FAF8F4' : '#fff' }}>
              <span style={{ width: 26, height: 26, borderRadius: 999, background: '#14302A', color: '#fff', fontWeight: 800, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>{i + 1}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800 }}>{kindLabel(k)}</div>
                <div style={S.mut}>{cs.length ? cs.map(c => `${c.name}${c.status !== 'active' ? ' (' + (STATUS[c.status] || STATUS.draft)[0].toLowerCase() + ')' : ''}`).join(' · ') : 'No campaign of this type yet'}</div>
              </div>
              {can && <div style={{ display: 'flex', gap: 4 }}>
                <button style={S.btn} disabled={i === 0} onClick={() => move(i, -1)} title="Move up">↑</button>
                <button style={S.btn} disabled={i === order.length - 1} onClick={() => move(i, 1)} title="Move down">↓</button>
              </div>}
            </div>
          )
        })}
      </Section>

      <Section title="3. Wrap-up time" hint="After each call the CSR picks a disposition. Over this time, their timer turns red and the wallboard flags it.">
        <select disabled={!can} value={b.wrap_limit_secs} onChange={e => setB({ ...b, wrap_limit_secs: Number(e.target.value) })} style={{ ...S.input, width: 200 }}>
          {[30, 45, 60, 90, 120, 180, 300].map(n => <option key={n} value={n}>{n < 60 ? `${n} seconds` : `${n / 60} minute${n === 60 ? '' : 's'}`}</option>)}
        </select>
      </Section>

      <Section title="4. Inbound-only CSRs" hint="Keep some phones free for busy times — these CSRs only take incoming calls, no list calls. GMs can change this too.">
        {csrs.length === 0 ? <p style={S.mut}>No CSRs here yet.</p> : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {csrs.map(p => {
              const on = io.has(p.id)
              return (
                <label key={p.id} style={{ ...S.chip, background: on ? 'light-dark(#FFF8E8, #392e13)' : 'light-dark(#fff, #161d21)', borderColor: on ? '#E0B85C' : 'light-dark(#E1DCD2, #2a3439)' }}>
                  <input type="checkbox" checked={on} onChange={() => inboundOnly(p.id, !on)} /> {p.name}{on ? ' · inbound only' : ''}
                </label>
              )
            })}
          </div>
        )}
      </Section>
    </div>
  )
}

function parseCsv(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (!lines.length) return []
  const split = l => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') q = false; else cur += ch } else if (ch === '"') q = true; else if (ch === ',' || ch === '\t') { out.push(cur.trim()); cur = '' } else cur += ch } out.push(cur.trim()); return out }
  let head = split(lines[0]).map(h => h.toLowerCase())
  let start = 1
  if (!head.some(h => /phone|number/.test(h))) { head = ['name', 'phone', 'state', 'reason']; start = 0 }
  const idx = k => head.findIndex(h => h.includes(k))
  const ip = head.findIndex(h => /phone|number/.test(h)), iname = idx('name'), ist = idx('state'), ir = idx('reason')
  return lines.slice(start).map(l => { const c = split(l); return { phone: c[ip], name: iname >= 0 ? c[iname] : '', state: ist >= 0 ? c[ist] : '', reason: ir >= 0 ? c[ir] : '' } }).filter(r => r.phone)
}

const S = {
  card: { background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#E8E4DC, #2a3439)', borderRadius: 14, padding: 16 },
  h1: { fontSize: 18, fontWeight: 800, color: 'light-dark(#14302A, #e8eef0)' },
  mut: { fontSize: 12.5, color: 'light-dark(#5F6763, #b3c1c7)', margin: 0 },
  cap: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', color: 'light-dark(#56605B, #b3c1c7)' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 },
  statRow: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 10 },
  form: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, alignItems: 'start' },
  lbl: { display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 700, color: 'light-dark(#3B4541, #b3c1c7)' },
  input: { width: '100%', boxSizing: 'border-box', marginTop: 2, padding: '9px 11px', border: '1px solid light-dark(#E1DCD2, #2a3439)', borderRadius: 10, fontSize: 13.5, fontFamily: 'inherit', background: 'light-dark(#fff, #161d21)' },
  inSm: { padding: '6px 8px', border: '1px solid light-dark(#E1DCD2, #2a3439)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13 },
  btn: { border: '1px solid light-dark(#E1DCD2, #2a3439)', borderRadius: 10, padding: '8px 14px', fontSize: 13, background: 'light-dark(#fff, #161d21)', cursor: 'pointer', fontWeight: 700, fontFamily: 'inherit' },
  primary: { border: '1px solid #14302A', borderRadius: 10, padding: '9px 16px', fontSize: 13.5, background: '#14302A', color: '#fff', cursor: 'pointer', fontWeight: 700, fontFamily: 'inherit' },
  link: { border: 'none', background: 'none', color: 'light-dark(#2F5E4E, #50a085)', fontWeight: 700, cursor: 'pointer', fontSize: 12.5, fontFamily: 'inherit' },
  pill: { display: 'inline-block', padding: '3px 9px', borderRadius: 999, fontWeight: 700, fontSize: 12, whiteSpace: 'nowrap' },
  chip: { display: 'inline-flex', gap: 6, alignItems: 'center', border: '1px solid light-dark(#E1DCD2, #2a3439)', borderRadius: 999, padding: '5px 11px', fontSize: 12.5, cursor: 'pointer', background: 'light-dark(#fff, #161d21)' },
  choice: { display: 'block', border: '1px solid light-dark(#E1DCD2, #2a3439)', borderRadius: 12, padding: 12, cursor: 'pointer', fontSize: 13.5 },
  seg: { display: 'inline-flex', background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#E1DCD2, #2a3439)', borderRadius: 10, padding: 3, gap: 2 },
  segBtn: { border: 'none', background: 'transparent', padding: '7px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600, fontFamily: 'inherit' },
  segOn: { background: '#14302A', color: '#fff' },
  ok: { background: 'light-dark(#E6F0EA, #222c31)', border: '1px solid light-dark(#CFE3D8, #355a46)', color: 'light-dark(#14302A, #e8eef0)', borderRadius: 10, padding: '8px 12px', fontSize: 13 },
}

// =====================================================================================================================
// Phone setup v2 (Becky 12/16, "world-class" redesign, mockup https://claude.ai/artifact/V6jgCbBepFmR3FRnp88Yun).
// Used for new (brandless, module-picked) portals only; GarageCo keeps the tabbed page above. Left menu of setup
// areas. No prices anywhere. Reuses the line editor, scripts, access, extensions and engine pieces.
// =====================================================================================================================
const V2_NAV = [
  ['Calls'],
  ['lines', 'Lines & menus', 'M4 5a2 2 0 0 1 2-2h2l2 5-2.5 1.5a11 11 0 0 0 5 5L14 12l5 2v2a2 2 0 0 1-2 2A15 15 0 0 1 4 5z'],
  ['routing', 'Routing & queues', 'M4 6h10M4 12h16M4 18h7M18 4l2 2-2 2M15 16l2 2-2 2'],
  ['hours', 'Hours & closures', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2'],
  ['People'],
  ['agents', 'Agents', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 11a3 3 0 1 0 0-6M22 21a6 6 0 0 0-4-5.6'],
  ['profiles', 'Agent profiles', 'M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7zM9 12l2 2 4-4'],
  ['skills', 'Skills', 'M12 2l3 6 6 .9-4.5 4.3 1 6.3L12 16.5 6.5 19.5l1-6.3L3 8.9 9 8z'],
  ['directory', 'Transfer directory', 'M4 4h12a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2zM8 9h6M8 13h6M20 8v12'],
  ['During the call'],
  ['scripts', 'Scripts & fields', 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5'],
  ['dispositions', 'Dispositions', 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9'],
  ['reasons', 'Not-ready reasons', 'M10 9v6M14 9v6M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
  ['recording', 'Recording & quality', 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3'],
]
const TEAL = 'var(--gd, #00728A)'   // darker shade of the client's accent, so white text always reads
const V = {
  wrap: { display: 'grid', gridTemplateColumns: 'minmax(0, 230px) minmax(0, 1fr)', gap: 22, alignItems: 'start' },
  side: { position: 'sticky', top: 12, display: 'grid', gap: 2 },
  h1: { fontSize: 22, fontWeight: 800, margin: 0, lineHeight: 1.15, color: 'light-dark(#0B1A20, #E6F1F5)' },
  navBtn: { display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left', border: 0, background: 'none', padding: '10px 12px', borderRadius: 10, cursor: 'pointer', fontWeight: 600, color: 'light-dark(#3B4B53, #B3C4CB)', minHeight: 44, fontFamily: 'inherit', fontSize: 14.5, width: '100%', boxShadow: 'none' },
  navOn: { background: 'light-dark(#fff, #0A181D)', color: 'light-dark(#0B1A20, #E6F1F5)', boxShadow: '0 0 0 1px light-dark(#E2E8EC, #1B2C33)' },
  card: { background: 'light-dark(#fff, #0A181D)', color: 'light-dark(#0B1A20, #E6F1F5)', border: '1px solid light-dark(#E2E8EC, #1B2C33)', borderRadius: 16, padding: '18px 20px', marginBottom: 14 },
  hd: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 16 },
  h2: { fontSize: 21, fontWeight: 800, margin: 0, lineHeight: 1.15 },
  h3: { fontSize: 16, fontWeight: 800, margin: '0 0 2px' },
  sub: { color: 'light-dark(#5B6B73, #9DB2BA)', fontSize: 13.5, margin: 0 },
  btn: { border: '1px solid light-dark(#E2E8EC, #1B2C33)', background: 'light-dark(#fff, #0A181D)', borderRadius: 10, padding: '9px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 40, fontFamily: 'inherit', fontSize: 14 },
  pri: { border: 0, background: TEAL, color: '#fff', borderRadius: 10, padding: '9px 16px', fontWeight: 700, cursor: 'pointer', minHeight: 40, fontFamily: 'inherit', fontSize: 14 },
  pill: { display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700, background: 'light-dark(#E1F3FA, #0E2730)', color: TEAL },
  pillOk: { background: 'light-dark(#E3F6EF, #0D2A22)', color: 'light-dark(#0F7B5C, #3DD6A3)' },
  pillOff: { background: 'light-dark(#F3F6F8, #102027)', color: 'light-dark(#5B6B73, #9DB2BA)' },
  row: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, padding: '14px 0', borderTop: '1px solid light-dark(#E2E8EC, #1B2C33)', flexWrap: 'wrap' },
  kv: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginTop: 14 },
  kvc: { background: 'light-dark(#F3F6F8, #0E1E24)', borderRadius: 12, padding: '10px 12px' },
  kvs: { display: 'block', color: 'light-dark(#5B6B73, #9DB2BA)', fontSize: 12, fontWeight: 600 },
  step: { background: 'light-dark(#F3F6F8, #0E1E24)', border: '1px solid light-dark(#E2E8EC, #1B2C33)', borderRadius: 12, padding: '10px 12px', fontSize: 13.5, minWidth: 0, maxWidth: 260 },
  stepCap: { display: 'block', color: 'light-dark(#5B6B73, #9DB2BA)', fontSize: 11.5, fontWeight: 700 },
  chip: { display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid light-dark(#E2E8EC, #1B2C33)', borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 600 },
  chipOn: { borderColor: TEAL, background: 'light-dark(#E1F3FA, #0E2730)', color: TEAL },
  sel: { border: '1px solid light-dark(#E2E8EC, #1B2C33)', background: 'light-dark(#fff, #0A181D)', borderRadius: 10, padding: '8px 10px', minHeight: 40, fontSize: 15, fontFamily: 'inherit', color: 'inherit' },
  th: { textAlign: 'left', fontSize: 12, color: 'light-dark(#5B6B73, #9DB2BA)', fontWeight: 700, padding: '8px 10px', borderBottom: '1px solid light-dark(#E2E8EC, #1B2C33)' },
  td: { padding: '12px 10px', borderBottom: '1px solid light-dark(#E2E8EC, #1B2C33)', verticalAlign: 'middle' },
  ok: { background: 'light-dark(#E3F6EF, #0D2A22)', color: 'light-dark(#0F7B5C, #3DD6A3)', borderRadius: 10, padding: '8px 12px', fontSize: 13.5, fontWeight: 600, marginBottom: 12 },
  err: { background: 'light-dark(#FEF2F2, #2a1515)', color: 'light-dark(#B42318, #ff9b8f)', borderRadius: 10, padding: '8px 12px', fontSize: 13.5, marginBottom: 12 },
}
const NO_ANSWER = [['hold', 'Keep them on hold (abandon if they hang up)'], ['ai', 'AI agent answers'], ['vm', 'Voicemail']]
const V2_DAYS = [['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['0', 'Sun']]
const fmtT = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h >= 12 ? 'PM' : 'AM'}` }
function hoursOf(l) {
  const h = l.hours || {}
  return V2_DAYS.map(([k, n]) => { const w = h[k] ?? (k === '0' ? h['7'] : null); return [n, Array.isArray(w) && w.length >= 2 ? `${fmtT(w[0])} – ${fmtT(w[1])}` : 'Closed'] })
}
function V2Switch({ on, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ width: 46, height: 26, borderRadius: 999, border: 0, padding: 3, cursor: disabled ? 'not-allowed' : 'pointer', flex: 'none', background: on ? TEAL : 'light-dark(#D5DEE3, #24363d)', opacity: disabled ? 0.5 : 1 }}>
      <span style={{ display: 'block', width: 20, height: 20, borderRadius: 999, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transform: on ? 'translateX(20px)' : 'none', transition: 'transform .15s' }} />
    </button>
  )
}
function V2Row({ title, hint, children }) {
  return <div style={V.row}><div style={{ flex: '1 1 280px', minWidth: 0 }}><b style={{ display: 'block' }}>{title}</b>{hint && <span style={V.sub}>{hint}</span>}</div>{children}</div>
}

export function PhoneSetupV2({ d, setD, load, args, can, msg, onEdit, clientId, initialPage = 'lines' }) {
  const [page, setPage] = useState(initialPage)
  const [cx, setCx] = useState(null)       // cx_setup_get: engine + settings per line, skills
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const loadCx = useCallback(async () => {
    const { data, error } = await supabase.rpc('cx_setup_get', args({}))
    if (error) setErr(error.message); else setCx(data)
  }, [args])
  useEffect(() => { loadCx() }, [loadCx])
  const flash = t => { setNote(t); setErr(''); setTimeout(() => setNote(''), 2500) }
  const cxLine = id => (cx?.lines || []).find(l => l.id === id)
  // Save Advanced-engine settings for a line. New portals always use the Advanced engine for these features.
  async function saveCx(line, patch) {
    const cur = cxLine(line.id)
    const next = { ...LINE_DEFAULTS, ...(cur?.cx || {}), ...patch }
    const { error } = await supabase.rpc('cx_line_cx_save', args({ p_line: line.id, p_engine: 'conf', p_cx: next }))
    if (error) { setErr(error.message); return } flash('Saved.'); loadCx(); load()
  }
  async function saveLine(line, patch) {
    const { data, error } = await supabase.rpc('pc_line_save', args({ p: { id: line.id, name: line.name, ...patch } }))
    if (error) { setErr(error.message); return } setD(data); flash('Saved.'); loadCx()
  }
  const agents = (d.people || [])
  const skills = cx?.skills || []
  const skillNames = [...new Set([...skills.map(s => s.skill), ...d.lines.flatMap(l => (l.menu || []).map(m => m.skill).filter(Boolean))])].sort()

  const page_ = {
    lines: () => (
      <>
        <div style={V.hd}><div><h2 style={V.h2}>Lines</h2><p style={V.sub}>The phone numbers customers call. Open a line to change its greeting, menu and who answers.</p></div>
          {can && <button style={V.pri} onClick={() => onEdit({ kind: 'line', row: null })}>+ New line</button>}</div>
        {d.lines.length === 0 && <div style={V.card}><b>No lines yet.</b><p style={V.sub}>Add your first line. Your success manager connects the phone number.</p></div>}
        {d.lines.map(l => {
          const menu = l.menu || []
          const na = NO_ANSWER.find(x => x[0] === l.no_answer)?.[1] || 'Voicemail'
          return (
            <div key={l.id} style={V.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div><h3 style={V.h3}>{l.name}</h3><p style={V.sub}>{l.published_number || (l.number ? fmtPhone(l.number) : 'No phone number yet. Your success manager connects it.')} · {(TZS.find(t => t[0] === l.timezone) || [, l.timezone])[1]}</p></div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ ...V.pill, ...(l.active ? V.pillOk : V.pillOff) }}>{l.active ? 'On' : 'Off'}</span>
                  <button style={V.btn} onClick={() => onEdit({ kind: 'line', row: l })}>{can ? 'Edit line' : 'View line'}</button>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                <div style={V.step}><span style={V.stepCap}>1 · Greeting</span>{l.greeting ? `“${String(l.greeting).slice(0, 48)}${String(l.greeting).length > 48 ? '…' : ''}”` : 'Default greeting'}</div><span aria-hidden="true">→</span>
                <div style={V.step}><span style={V.stepCap}>2 · Menu</span>{menu.length ? menu.map(m => m.label).join(' · ') : 'No menu, straight to agents'}</div><span aria-hidden="true">→</span>
                <div style={V.step}><span style={V.stepCap}>3 · Who answers</span>{menu.some(m => m.skill) ? 'Matched by skill' : `${(l.members || []).length} agent${(l.members || []).length === 1 ? '' : 's'}`}</div><span aria-hidden="true">→</span>
                <div style={V.step}><span style={V.stepCap}>4 · Nobody free</span>{na}</div>
              </div>
              <div style={V.kv}>
                <div style={V.kvc}><span style={V.kvs}>Calls, last 24 hours</span><b>{l.today?.calls ?? 0}</b></div>
                <div style={V.kvc}><span style={V.kvs}>Missed, last 24 hours</span><b>{l.today?.missed ?? 0}</b></div>
                <div style={V.kvc}><span style={V.kvs}>Recording</span><b>{l.record_calls ? 'On' : 'Off'}</b></div>
              </div>
            </div>
          )
        })}
      </>
    ),
    routing: () => (
      <>
        <div style={V.hd}><div><h2 style={V.h2}>Routing & queues</h2><p style={V.sub}>Where each menu choice goes, which skill answers it, and what callers hear while they wait.</p></div></div>
        {d.lines.length === 0 && <div style={V.card}><p style={V.sub}>Add a line first.</p></div>}
        {d.lines.map(l => {
          const c = { ...LINE_DEFAULTS, ...(cxLine(l.id)?.cx || {}) }
          return (
            <Fragment key={l.id}>
              <div style={V.card}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div><h3 style={V.h3}>{l.name}: menu</h3><p style={V.sub}>Each option sends callers to a queue. Add a skill so only agents with it get those calls.</p></div>
                  {can && <button style={V.btn} onClick={() => onEdit({ kind: 'line', row: l })}>Edit menu</button>}
                </div>
                <div style={{ overflowX: 'auto', marginTop: 10 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                    <thead><tr>{['Key', 'Option', 'Skill needed', 'Priority'].map(h => <th key={h} style={V.th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {(l.menu || []).length === 0 && <tr><td style={V.td} colSpan={4}><span style={V.sub}>No menu. Every caller goes straight to the agents on this line.</span></td></tr>}
                      {(l.menu || []).map((m, i) => (
                        <tr key={i}><td style={V.td}><b>{m.key}</b></td><td style={V.td}>{m.label}</td>
                          <td style={V.td}>{m.skill ? <span style={{ ...V.chip, ...V.chipOn }}>{m.skill}</span> : <span style={V.sub}>Anyone</span>}</td>
                          <td style={V.td}>{(m.priority || 0) > 0 ? 'High' : 'Normal'}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div style={V.card}>
                <h3 style={V.h3}>{l.name}: while callers wait</h3>
                <V2Row title="When nobody is free" hint="What happens if every agent is busy.">
                  <select disabled={!can} value={l.no_answer || 'vm'} style={V.sel} aria-label="When nobody is free"
                    onChange={e => saveLine(l, { no_answer: e.target.value, ai_enabled: e.target.value === 'ai' })}>{NO_ANSWER.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
                </V2Row>
                <V2Row title="Tell callers their place in line" hint="“You are caller number 3. Your wait is about 2 minutes.”"><V2Switch disabled={!can} on={c.announce_position} label="Place in line" onChange={v => saveCx(l, { announce_position: v })} /></V2Row>
                <V2Row title="Offer a callback while they wait" hint={l.callback_campaign_id ? 'They keep their place and an agent calls them back.' : 'Needs “Missed calls go to” set on the line.'}><V2Switch disabled={!can || !l.callback_campaign_id} on={c.callback_offer && !!l.callback_campaign_id} label="Offer callback" onChange={v => saveCx(l, { callback_offer: v })} /></V2Row>
                <V2Row title="Offer hold options after" hint="Seconds on hold before the callback offer plays.">
                  <select disabled={!can} value={c.hold_options_after_secs} style={V.sel} aria-label="Offer hold options after" onChange={e => saveCx(l, { hold_options_after_secs: Number(e.target.value) })}>{[30, 60, 90, 120, 180].map(n => <option key={n} value={n}>{n} seconds</option>)}</select>
                </V2Row>
                <V2Row title="Returning callers go to the agent they spoke with last" hint="If that agent is free within 20 seconds."><V2Switch disabled={!can} on={c.sticky} label="Returning callers" onChange={v => saveCx(l, { sticky: v })} /></V2Row>
                <V2Row title="Ring each agent for">
                  <select disabled={!can} value={c.ring_seconds} style={V.sel} aria-label="Ring each agent for" onChange={e => saveCx(l, { ring_seconds: Number(e.target.value) })}>{[10, 15, 20, 25, 30].map(n => <option key={n} value={n}>{n} seconds</option>)}</select>
                </V2Row>
                <V2Row title="Answer target" hint="Calls answered within this time count toward your service level.">
                  <select disabled={!can} value={c.sla_secs} style={V.sel} aria-label="Answer target" onChange={e => saveCx(l, { sla_secs: Number(e.target.value) })}>{[10, 20, 30, 45, 60, 90].map(n => <option key={n} value={n}>{n} seconds</option>)}</select>
                </V2Row>
                <V2Row title="Alert supervisors when a caller waits longer than">
                  <select disabled={!can} value={c.alert_wait_secs} style={V.sel} aria-label="Alert supervisors after" onChange={e => saveCx(l, { alert_wait_secs: Number(e.target.value) })}>{[60, 90, 120, 180, 300].map(n => <option key={n} value={n}>{n / 60 >= 1 && n % 60 === 0 ? `${n / 60} minute${n === 60 ? '' : 's'}` : `${n} seconds`}</option>)}</select>
                </V2Row>
                <V2Row title="Block spam and robocalls" hint="Known spam numbers are rejected automatically."><V2Switch disabled={!can} on={c.block_spam} label="Block spam" onChange={v => saveCx(l, { block_spam: v })} /></V2Row>
              </div>
            </Fragment>
          )
        })}
        {d.lines.length > 0 && <SpamBlocks clientId={clientId} />}
      </>
    ),
    agents: () => <AgentsPage d={d} args={args} can={can} clientId={clientId} onChanged={load} />,
    profiles: () => <AgentProfilesPage args={args} can={can} />,
    skills: () => <SkillsPage args={args} can={can} onChanged={() => { load(); loadCx() }} />,
    dispositions: () => <DispositionsPage args={args} can={can} />,
    reasons: () => <ReasonCodesPage args={args} can={can} />,
    directory: () => (
      <>
        <div style={V.hd}><div><h2 style={V.h2}>Transfer directory</h2><p style={V.sub}>People and numbers agents can transfer callers to, like a supervisor or the warehouse. Agents with an extension show here too. Adding someone here doesn’t make them an agent.</p></div></div>
        <ExtensionsAdmin args={args} can={can} plain />
      </>
    ),
    scripts: () => (
      <>
        <div style={V.card}><Scripts portalClient={clientId || 'self'} /></div>
        <ScriptFields />
      </>
    ),
    recording: () => (
      <>
        <div style={V.hd}><div><h2 style={V.h2}>Recording & quality</h2><p style={V.sub}>What gets recorded, transcribed and scored.</p></div></div>
        {d.lines.map(l => {
          const c = { ...LINE_DEFAULTS, ...(cxLine(l.id)?.cx || {}) }
          return (
            <div key={l.id} style={V.card}>
              <h3 style={V.h3}>{l.name}</h3>
              <V2Row title="Record calls" hint="Callers hear “This call may be recorded.”"><V2Switch disabled={!can} on={l.record_calls} label="Record calls" onChange={v => saveLine(l, { record_calls: v })} /></V2Row>
              <V2Row title="Live transcript & agent assist" hint="Agents see the conversation as text with real-time suggestions; AI writes the wrap-up."><V2Switch disabled={!can} on={c.transcribe} label="Live transcript" onChange={v => saveCx(l, { transcribe: v })} /></V2Row>
              <V2Row title="Score every call" hint="Answered calls go to Call reviews with their transcript."><V2Switch disabled={!can || !c.transcribe} on={c.auto_qa && c.transcribe} label="Score every call" onChange={v => saveCx(l, { auto_qa: v })} /></V2Row>
              <V2Row title="Pause recording for card numbers" hint="Pauses automatically when a card number is heard. Agents can also pause by hand."><V2Switch disabled={!can} on={c.pci_auto} label="Pause for card numbers" onChange={v => saveCx(l, { pci_auto: v })} /></V2Row>
              <V2Row title="Post-call survey" hint="After the agent hangs up, the caller rates the call 1 to 5."><V2Switch disabled={!can} on={c.survey} label="Post-call survey" onChange={v => saveCx(l, { survey: v })} /></V2Row>
            </div>
          )
        })}
        <div style={V.card}><h3 style={V.h3}>Screen recording</h3><ScreenRecSetting args={args} can={can} flash={flash} onErr={setErr} plain /></div>
      </>
    ),
    hours: () => (
      <>
        <div style={V.hd}><div><h2 style={V.h2}>Hours & closures</h2><p style={V.sub}>When your lines are open, and closing right away for an emergency.</p></div></div>
        {d.lines.map(l => (
          <div key={l.id} style={V.card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <h3 style={V.h3}>{l.name}: regular hours</h3>{can && <button style={V.btn} onClick={() => onEdit({ kind: 'line', row: l })}>Edit hours</button>}
            </div>
            <div style={V.kv}>{hoursOf(l).map(([n, t]) => <div key={n} style={V.kvc}><span style={V.kvs}>{n}</span><b>{t}</b></div>)}</div>
          </div>
        ))}
        <div style={{ ...V.card, borderColor: 'light-dark(#F4C7C0, #4a2320)' }}>
          <h3 style={{ ...V.h3, color: 'light-dark(#B42318, #ff9b8f)' }}>Emergency closure</h3>
          <p style={V.sub}>Close lines right now for weather, an outage or an emergency. Callers hear your message.</p>
          <div style={{ marginTop: 10 }}><StormPill clientId={clientId} /></div>
        </div>
      </>
    ),
  }

  return (
    <div style={V.wrap} className="ps2">
      <style>{'@media (max-width: 820px){ .ps2{grid-template-columns:minmax(0,1fr)!important} .ps2 .ps2nav{grid-auto-flow:column;overflow-x:auto;position:static!important} }'}</style>
      <div style={{ background: 'none', color: 'inherit' }}>
        <div role="heading" aria-level={1} style={V.h1}>Phone setup</div>
        <p style={{ ...V.sub, margin: '4px 0 16px' }}>How customers reach you and how your agents answer.</p>
        <div className="ps2nav" role="navigation" style={V.side} aria-label="Phone setup sections">
          {V2_NAV.map(([k, label, ic]) => !label ? <div key={k} style={{ ...V.kvs, textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 11, padding: '12px 12px 4px' }}>{k}</div> : (
            <button key={k} type="button" aria-current={page === k ? 'page' : undefined} onClick={() => { if (page === 'scripts' && k !== 'scripts') load(); setPage(k); setErr('') }} style={{ ...V.navBtn, ...(page === k ? V.navOn : {}) }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={page === k ? 'currentColor' : 'currentColor'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none', color: page === k ? undefined : undefined }}><path d={ic} /></svg>
              {label}
              {k === 'lines' && <span style={{ marginLeft: 'auto', fontSize: 12 }}>{d.lines.length}</span>}
              {k === 'agents' && <span style={{ marginLeft: 'auto', fontSize: 12 }}>{agents.length}</span>}
            </button>
          ))}
        </div>
        <div style={{ ...V.card, marginTop: 16, padding: 14 }}>
          <div style={{ ...V.kvs, marginBottom: 6 }}>At a glance</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.7 }}>{d.lines.filter(l => l.active).length} line{d.lines.filter(l => l.active).length === 1 ? '' : 's'} on<br />{agents.length} agent{agents.length === 1 ? '' : 's'} · {skillNames.length} skill{skillNames.length === 1 ? '' : 's'}<br />{d.lines.reduce((n, l) => n + (l.today?.calls || 0), 0)} calls in the last 24 hours</div>
        </div>
      </div>
      <div style={{ minWidth: 0 }}>
        {(msg || note) && <div style={V.ok}>{note || msg}</div>}
        {err && <div style={V.err}>{err}</div>}
        {page_[page]()}
      </div>
    </div>
  )
}

function SkillsCard({ agents, skills, names, can, args, onDone, onErr }) {
  const [newSkill, setNewSkill] = useState('')
  const [who, setWho] = useState('')
  async function setSkill(profile, skill, level) {
    const { error } = await supabase.rpc('cx_skill_set', args({ p_profile: profile, p_skill: skill, p_level: level }))
    if (error) onErr(error.message); else onDone()
  }
  const has = (id, sk) => skills.some(s => s.profile_id === id && s.skill === sk)
  return (
    <div style={V.card}>
      <h3 style={V.h3}>Skills</h3>
      <p style={V.sub}>Give agents skills, then require a skill on a menu option (Routing & queues) so only those agents get those calls.</p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
        {names.length === 0 && <span style={V.sub}>No skills yet.</span>}
        {names.map(n => <span key={n} style={{ ...V.chip, ...V.chipOn }}>{n} · {skills.filter(s => s.skill === n).length} agent{skills.filter(s => s.skill === n).length === 1 ? '' : 's'}</span>)}
      </div>
      {can && agents.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12, alignItems: 'center' }}>
          <select value={who} onChange={e => setWho(e.target.value)} style={V.sel} aria-label="Agent"><option value="">Pick an agent…</option>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <input value={newSkill} onChange={e => setNewSkill(e.target.value)} list="ps2-skills" placeholder="Skill, e.g. Returns" style={{ ...V.sel, minWidth: 180 }} aria-label="Skill" />
          <datalist id="ps2-skills">{names.map(n => <option key={n} value={n} />)}</datalist>
          <button style={V.pri} disabled={!who || !newSkill.trim()} onClick={() => { setSkill(who, newSkill.trim(), 3); setNewSkill('') }}>Give skill</button>
        </div>
      )}
      {agents.length > 0 && (
        <div style={{ overflowX: 'auto', marginTop: 14 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr><th style={V.th}>Agent</th><th style={V.th}>Skills</th></tr></thead>
            <tbody>{agents.map(a => (
              <tr key={a.id}><td style={V.td}><b>{a.name}</b></td>
                <td style={V.td}><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {names.filter(n => has(a.id, n)).map(n => <span key={n} style={{ ...V.chip, ...V.chipOn }}>{n}{can && <button type="button" aria-label={`Remove ${n} from ${a.name}`} onClick={() => setSkill(a.id, n, 0)} style={{ border: 0, background: 'none', cursor: 'pointer', color: 'inherit', padding: '0 0 0 4px', fontSize: 14 }}>×</button>}</span>)}
                  {names.filter(n => has(a.id, n)).length === 0 && <span style={V.sub}>None</span>}
                </div></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {agents.length === 0 && <p style={{ ...V.sub, marginTop: 12 }}>No agents yet. Invite them under Team & access, then give them skills here.</p>}
    </div>
  )
}

// Agents (Becky 12/16): one list of everyone who answers this client's calls, with + Add agent (Opsis CX team
// members, for Opsis staff) and each agent's own settings (skills) behind Edit.
function AgentsCard({ agents, skills, names, can, args, staff, onData, onDone, onErr }) {
  const [adding, setAdding] = useState(false)
  const [team, setTeam] = useState(null)
  const [pick, setPick] = useState('')
  const [open, setOpen] = useState(null)        // agent id whose settings are open
  const [newSkill, setNewSkill] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!adding || team) return
    supabase.rpc('pc_staff_pick', args({})).then(({ data }) => setTeam(data || []))
  }, [adding, team, args])
  const has = (id, sk) => skills.some(s => s.profile_id === id && s.skill === sk)
  async function setSkill(profile, skill, on) {
    const { error } = await supabase.rpc('cx_skill_set', args({ p_profile: profile, p_skill: skill, p_level: on ? 3 : 0 }))
    if (error) onErr(error.message); else onDone()
  }
  async function add() {
    if (!pick) return
    setBusy(true)
    const { data, error } = await supabase.rpc('pc_agent_add', args({ p_profile: pick }))
    setBusy(false)
    if (error) return onErr(error.message)
    setAdding(false); setPick(''); setOpen(pick); onData(data)
  }
  async function remove(a) {
    if (!window.confirm(`Remove ${a.name} from this client's lines? Their calls stop ringing them here.`)) return
    const { data, error } = await supabase.rpc('pc_agent_remove', args({ p_profile: a.id }))
    if (error) onErr(error.message); else { setOpen(null); onData(data) }
  }
  const ids = new Set(agents.map(a => a.id))
  return (
    <div style={V.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div><h3 style={V.h3}>Agents</h3><p style={V.sub}>Everyone who answers this client’s calls. Open an agent to set their skills.</p></div>
        {can && staff && <button style={V.pri} onClick={() => setAdding(x => !x)}>{adding ? 'Close' : '+ Add agent'}</button>}
      </div>
      {adding && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12, padding: 12, borderRadius: 12, background: 'light-dark(#F3F6F8, #0E1E24)' }}>
          <select value={pick} onChange={e => setPick(e.target.value)} style={{ ...V.sel, minWidth: 240 }} aria-label="Opsis CX team member">
            <option value="">{team ? 'Pick someone on the Opsis CX team…' : 'Loading…'}</option>
            {(team || []).filter(t => !ids.has(t.id)).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <button style={V.pri} disabled={!pick || busy} onClick={add}>{busy ? 'Adding…' : 'Add as agent'}</button>
          <span style={V.sub}>They answer every line on this account. Only people with a Command Center login are listed.</span>
        </div>
      )}
      {names.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
          {names.map(n => <span key={n} style={{ ...V.chip, ...V.chipOn }}>{n} · {skills.filter(s => s.skill === n && ids.has(s.profile_id)).length}</span>)}
        </div>
      )}
      {agents.length === 0 ? <p style={{ ...V.sub, marginTop: 12 }}>No agents yet.{staff ? ' Click + Add agent.' : ' Ask your success manager to add them.'}</p> : (
        <div style={{ marginTop: 12 }}>
          {agents.map(a => {
            const mine = names.filter(n => has(a.id, n))
            return (
              <div key={a.id} style={{ borderTop: '1px solid light-dark(#E2E8EC, #1B2C33)', padding: '12px 0' }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <b style={{ flex: '0 1 200px' }}>{a.name}</b>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: '1 1 240px' }}>
                    {mine.length ? mine.map(n => <span key={n} style={{ ...V.chip, ...V.chipOn }}>{n}</span>) : <span style={V.sub}>No skills</span>}
                  </div>
                  {can && <button style={V.btn} onClick={() => { setOpen(o => (o === a.id ? null : a.id)); setNewSkill('') }}>{open === a.id ? 'Done' : 'Edit'}</button>}
                </div>
                {open === a.id && (
                  <div style={{ marginTop: 10, padding: 14, borderRadius: 12, background: 'light-dark(#F3F6F8, #0E1E24)' }}>
                    <div style={{ fontWeight: 700, marginBottom: 8 }}>{a.name}: skills</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {names.map(n => (
                        <label key={n} style={{ ...V.chip, ...(has(a.id, n) ? V.chipOn : {}), cursor: 'pointer', padding: '6px 12px' }}>
                          <input type="checkbox" checked={has(a.id, n)} onChange={e => setSkill(a.id, n, e.target.checked)} /> {n}
                        </label>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
                      <input value={newSkill} onChange={e => setNewSkill(e.target.value)} placeholder="New skill, e.g. Returns" style={{ ...V.sel, minWidth: 200 }} aria-label="New skill" />
                      <button style={V.btn} disabled={!newSkill.trim()} onClick={() => { setSkill(a.id, newSkill.trim(), true); setNewSkill('') }}>Add skill</button>
                      <span style={{ flex: 1 }} />
                      <button style={{ ...V.btn, color: 'light-dark(#B42318, #ff9b8f)' }} onClick={() => remove(a)}>Remove agent</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
