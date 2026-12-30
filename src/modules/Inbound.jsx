// ============================================================
//  Inbound (/inbound) — the Opsis CX business line (and later, client lines).
//
//  Everyone on a line:  the single Ready / Not ready status + recent calls with the
//                       AI assistant's summary and transcript. No caller numbers shown.
//  Managers also get:   Settings (hours, greeting, menu, ring time, AI instructions),
//                       Holidays & closures (closed days / special hours, a typed
//                       message or uploaded recording, a note for the AI assistant),
//                       Who answers (people per menu option), Setup (Twilio steps).
//
//  Server: voice-inbound edge function (routing + AI receptionist).
//  Data:   inbound_lines, inbound_queue_members (RLS: can_manage_dialer),
//          inbound_line_closures + storage bucket 'line-audio' (managers),
//          rpc inbound_recent_calls / inbound_my_status / inbound_set_ready.
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import AgentStatus from '../components/AgentStatus'
import { usePageCfg, pbox } from '../lib/pageCfg'
import { usingNewPermissions } from '../lib/permissions'

// Inbound setup (Admin settings › Configuration › Inbound) + boxes inbound.* — Brittney 12/7.
// Old permission system = today's rule (managers get every tab, line members get Calls).
export const INBOUND_DEF = { tabs: { calls: true, settings: true, holidays: true, people: true, setup: true } }
const INBOUND_BOX = { calls: 'inbound.calls', settings: 'inbound.settings', holidays: 'inbound.holidays', people: 'inbound.people', setup: 'inbound.lines' }

// Uses whichever database this site is set to (live or staging) — never hard-code the live address.
const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/voice-inbound`
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']]
const STATUS = {
  new: ['Starting', '#64748b'], menu: ['At menu', '#64748b'], ringing: ['Ringing', '#0891b2'],
  answered: ['On call', '#16a34a'], completed: ['Answered', '#16a34a'], ai: ['AI assistant', '#7c3aed'],
  missed: ['Missed', '#dc2626'], abandoned: ['Hung up', '#dc2626'],
}
// Amazon Polly neural voices Twilio can speak with (US English, adult).
const VOICES = [
  ['Polly.Joanna-Neural', 'Joanna — female, warm (default)'], ['Polly.Ruth-Neural', 'Ruth — female, conversational'],
  ['Polly.Danielle-Neural', 'Danielle — female, friendly'], ['Polly.Kendra-Neural', 'Kendra — female, crisp'],
  ['Polly.Salli-Neural', 'Salli — female, bright'], ['Polly.Kimberly-Neural', 'Kimberly — female, upbeat'],
  ['Polly.Matthew-Neural', 'Matthew — male, warm'], ['Polly.Stephen-Neural', 'Stephen — male, conversational'],
  ['Polly.Gregory-Neural', 'Gregory — male, calm'], ['Polly.Joey-Neural', 'Joey — male, casual'],
]
const CALLER_TYPE = { team: 'Team', applicant: 'Applicant', campaign_contact: 'Campaign contact', unknown: '' }
const CB_STATUS = { pending: 'Callback waiting', in_progress: 'Calling back', done: 'Called back', removed: 'Removed', dnc: 'Do not call', max_attempts: 'No answer (max tries)', expired: 'Expired' }

function fmt(ts) { return ts ? new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '' }
function dur(s) { if (!s) return '—'; return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s` }

export default function Inbound() {
  const [me, setMe] = useState(null)
  const [tab, setTab] = useState('calls')
  const pcfg = usePageCfg('inbound_page_settings', INBOUND_DEF)

  useEffect(() => {
    supabase.rpc('inbound_my_status').then(({ data }) => setMe(data || { member: false, manager: false }))
  }, [])

  if (!me) return <div style={S.page}>Loading…</div>
  const all = [['calls', 'Calls'], ['settings', 'Settings'], ['holidays', 'Holidays & closures'], ['people', 'Who answers'], ['setup', 'Setup']]
  const tabs = all.filter(([k]) => pcfg.tabs[k] !== false && pbox(INBOUND_BOX[k], me.manager || k === 'calls'))
  const cur = tabs.some(([k]) => k === tab) ? tab : tabs[0]?.[0]
  if (usingNewPermissions() ? tabs.length === 0 : (!me.member && !me.manager)) {
    return <div style={S.page}><h2 style={S.h2}>Inbound</h2><p>You're not on an inbound line yet. Ask the Opsis CX Support team to add you under Inbound → Who answers.</p></div>
  }

  return (
    <div style={S.page}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <h2 style={S.h2}>Inbound</h2>
        <AgentStatus />
      </div>
      <p style={{ margin: '4px 0 14px', opacity: 0.75, fontSize: 13.5 }}>
        Callers pick an option (or say it), then ring everyone who's ready for that option. No one ready, no answer, or after hours → the AI assistant takes the details and drops a callback into the <Link to="/campaigns" style={S.link}>Callbacks campaign</Link>.
      </p>
      <div style={S.tabs}>
        {tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} style={{ ...S.tab, ...(cur === k ? S.tabOn : {}) }}>{l}</button>)}
      </div>
      {cur === 'calls' && <Calls manager={!!me.manager} />}
      {cur === 'settings' && <Settings />}
      {cur === 'holidays' && <Holidays />}
      {cur === 'people' && <People />}
      {cur === 'setup' && <Setup />}
    </div>
  )
}

// ---------------- CallRail (12/14, Rob #129) ----------------
// CallRail keeps forwarding calls to our lines; its webhook tells us the tracking number + marketing source,
// which we attach to the matching call. Setup = paste the URL below into CallRail once. No per-call cost.
function CallRailCard() {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [rep, setRep] = useState(null)
  const [days, setDays] = useState(7)
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (!open) return
    supabase.rpc('callrail_hook_url').then(({ data }) => setUrl(data || ''))
    const end = new Date(); const start = new Date(Date.now() - (days - 1) * 86400000)
    const d = x => x.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    supabase.rpc('callrail_source_report', { p_start: d(start), p_end: d(end) }).then(({ data }) => setRep(data || []))
  }, [open, days])
  const tracked = (rep || []).filter(r => r.source !== '(no CallRail source)').reduce((a, r) => a + Number(r.calls), 0)
  return (
    <div style={{ ...S.card, marginBottom: 12 }}>
      <div onClick={() => setOpen(o => !o)} style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
        <b>CallRail sources</b><span style={{ fontSize: 12.5, opacity: 0.7 }}>{open ? 'Hide' : 'Calls by marketing source · setup'}</span>
      </div>
      {open && <div style={{ marginTop: 10, display: 'grid', gap: 10, fontSize: 13.5 }}>
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Connect once in CallRail</div>
          <div style={{ opacity: 0.8 }}>In CallRail: <b>Settings → Integrations → Webhooks</b>. Paste this link into <b>Pre-Call Webhook</b> (and Post-Call if you like), then save. Do it for each CallRail company that forwards to our lines. From then on every forwarded call shows its source on the CSR's screen and here.</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input readOnly value={url || 'Loading…'} style={{ flex: 1, padding: '6px 8px', borderRadius: 8, border: '1px solid rgba(100,116,139,0.35)', background: 'transparent', color: 'inherit', fontSize: 12.5 }} onFocus={e => e.target.select()} />
            <button style={S.chip} disabled={!url} onClick={() => { try { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* */ } }}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <div style={{ fontSize: 12, opacity: 0.65, marginTop: 4 }}>Keep this link private — it lets CallRail post to us.</div>
        </div>
        <div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700 }}>Calls by source</span>
            {[1, 7, 30].map(n => <button key={n} onClick={() => setDays(n)} style={{ ...S.chip, ...(days === n ? S.chipOn : {}) }}>{n === 1 ? 'Today' : `Last ${n} days`}</button>)}
          </div>
          {!rep ? <div style={{ opacity: 0.7 }}>Loading…</div> : !tracked ? <div style={{ opacity: 0.7 }}>No CallRail-tracked calls yet{rep.length ? ` (${rep.reduce((a, r) => a + Number(r.calls), 0)} calls in this range had no CallRail record)` : ''}.</div> :
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['Source', 'Calls', 'Answered', 'Missed', 'Avg talk'].map(h => <th key={h} style={{ textAlign: 'left', fontSize: 11.5, opacity: 0.65, padding: '4px 6px' }}>{h}</th>)}</tr></thead>
              <tbody>{rep.map(r => <tr key={r.source} style={{ borderTop: '1px solid rgba(100,116,139,0.15)' }}>
                <td style={{ padding: '5px 6px' }}>{r.source}</td><td style={{ padding: '5px 6px' }}>{r.calls}</td><td style={{ padding: '5px 6px' }}>{r.answered}</td>
                <td style={{ padding: '5px 6px' }}>{r.missed}</td><td style={{ padding: '5px 6px' }}>{dur(r.avg_talk)}</td></tr>)}</tbody>
            </table>}
        </div>
      </div>}
    </div>
  )
}

// ---------------- Calls ----------------
function Calls({ manager = false }) {
  const [rows, setRows] = useState(null)
  const [src, setSrc] = useState({})     // 12/14 (Rob #129): CallRail source per call id
  const [err, setErr] = useState('')
  const [openId, setOpenId] = useState(null)
  const [filter, setFilter] = useState('all')

  const load = () => supabase.rpc('inbound_recent_calls_v2', { p_limit: 200 }).then(({ data, error }) => {
    if (error) { setErr(error.message); return }
    setRows(data || [])
    const ids = (data || []).map(r => r.id)
    if (ids.length) supabase.rpc('inbound_call_sources', { p_ids: ids }).then(({ data: s2 }) => setSrc(Object.fromEntries((s2 || []).map(x => [x.id, x]))))
  })
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [])

  const shown = useMemo(() => (rows || []).filter(r =>
    filter === 'all' ? true
      : filter === 'callbacks' ? r.callback_status === 'pending' || r.callback_status === 'in_progress'
      : filter === 'ai' ? (r.ai_transcript || []).length > 0
      : ['missed', 'abandoned'].includes(r.status)), [rows, filter])

  if (err) return <div style={S.error}>{err}</div>
  if (!rows) return <div>Loading…</div>

  const today = rows.filter(r => new Date(r.started_at).toDateString() === new Date().toDateString())
  const stat = (n, l) => <div style={S.stat}><div style={{ fontSize: 22, fontWeight: 800 }}>{n}</div><div style={{ fontSize: 12, opacity: 0.7 }}>{l}</div></div>

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        {stat(today.length, 'Calls today')}
        {stat(today.filter(r => r.status === 'completed' || r.status === 'answered').length, 'Answered live')}
        {stat(today.filter(r => (r.ai_transcript || []).length > 0).length, 'Handled by AI')}
        {stat(rows.filter(r => r.callback_status === 'pending').length, 'Callbacks waiting')}
      </div>
      {manager && <CallRailCard />}
      <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
        {[['all', 'All'], ['callbacks', 'Needs callback'], ['ai', 'AI handled'], ['missed', 'Missed / hung up']].map(([k, l]) =>
          <button key={k} onClick={() => setFilter(k)} style={{ ...S.chip, ...(filter === k ? S.chipOn : {}) }}>{l}</button>)}
      </div>
      {!shown.length && <div style={{ opacity: 0.7, padding: 20, textAlign: 'center' }}>No calls yet.</div>}
      {shown.map(r => {
        const [label, color] = STATUS[r.status] || [r.status, '#64748b']
        const f = r.ai_fields || {}
        const open = openId === r.id
        return (
          <div key={r.id} style={S.card}>
            <div onClick={() => setOpenId(open ? null : r.id)} style={{ cursor: 'pointer', display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>
                  {r.caller_name}
                  {CALLER_TYPE[r.caller_type] && <span style={S.tag}>{CALLER_TYPE[r.caller_type]}</span>}
                  {src[r.id] && <span style={{ ...S.tag, background: 'rgba(8,145,178,0.12)', color: '#0e7490' }} title={`CallRail tracking number ${src[r.id].tracking_number || ''}${src[r.id].lead_campaign ? ' · ' + src[r.id].lead_campaign : ''}`}>{src[r.id].lead_source}</span>}
                  {f.urgency === 'high' && <span style={{ ...S.tag, background: 'rgba(220,38,38,0.12)', color: '#b91c1c' }}>Urgent</span>}
                </div>
                <div style={{ fontSize: 12.5, opacity: 0.7, marginTop: 2 }}>
                  {fmt(r.started_at)} · {r.menu_choice || 'No option picked'}{r.after_hours ? ' · after hours' : ''}
                  {r.answered_by_name ? ` · answered by ${r.answered_by_name}` : ''}{r.talk_seconds ? ` · ${dur(r.talk_seconds)}` : ''}
                </div>
                {r.ai_summary && <div style={{ fontSize: 13.5, marginTop: 6 }}>{r.ai_summary}</div>}
                {f.callback_time && <div style={{ fontSize: 12.5, marginTop: 3, opacity: 0.8 }}>Best time: {f.callback_time}</div>}
              </div>
              <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
                <span style={{ ...S.badge, background: color }}>{label}</span>
                {r.disposition_label && <span style={{ fontSize: 12, fontWeight: 700 }}>{r.disposition_label}</span>}
                {r.callback_status && <span style={{ fontSize: 12, fontWeight: 600, color: r.callback_status === 'pending' ? '#d97706' : 'inherit' }}>{CB_STATUS[r.callback_status] || r.callback_status}</span>}
                {r.has_recording && <span style={{ fontSize: 11.5, opacity: 0.6 }}>Recorded</span>}
              </div>
            </div>
            {open && (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(100,116,139,0.2)', fontSize: 13.5 }}>
                {(r.ai_transcript || []).length ? (r.ai_transcript || []).map((t, i) => (
                  <div key={i} style={{ margin: '4px 0' }}><strong style={{ color: t.r === 'ai' ? '#7c3aed' : 'inherit' }}>{t.r === 'ai' ? 'Assistant' : 'Caller'}:</strong> {t.t}</div>
                )) : <div style={{ opacity: 0.7 }}>No AI conversation on this call.</div>}
                {(f.company || f.reason || f.requested_person) && (
                  <div style={{ marginTop: 8, opacity: 0.85 }}>
                    {f.company && <div>Company: {f.company}</div>}
                    {f.reason && <div>Reason: {f.reason}</div>}
                    {f.requested_person && <div>Asked for: {f.requested_person}</div>}
                  </div>
                )}
                {r.notes && <div style={{ marginTop: 8 }}><strong>Agent notes:</strong> {r.notes}</div>}
                {r.wrap_fields && Object.keys(r.wrap_fields).length > 0 && (
                  <div style={{ marginTop: 6, opacity: 0.85 }}>{Object.entries(r.wrap_fields).filter(([, v]) => v).map(([k, v]) => <div key={k}>{k.replace(/_/g, ' ')}: {String(v)}</div>)}</div>
                )}
                {r.callback_status === 'pending' && <div style={{ marginTop: 8 }}><Link to="/dialer" style={S.link}>Call back from the Dialer →</Link></div>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ---------------- Settings ----------------
function Settings() {
  const [line, setLine] = useState(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const [scripts, setScripts] = useState([])

  useEffect(() => {
    supabase.from('inbound_lines').select('*').order('created_at').limit(1).maybeSingle().then(({ data }) => setLine(data))
    supabase.from('call_scripts').select('id, name, kind').eq('active', true).neq('kind', 'outbound').order('name').then(({ data }) => setScripts(data || []))
  }, [])
  if (!line) return <div>Loading…</div>
  const set = p => setLine(l => ({ ...l, ...p }))
  const setDay = (d, i, v) => {
    const h = { ...(line.hours || {}) }
    const cur = h[d] || ['09:00', '17:00']
    h[d] = i === 0 ? [v, cur[1]] : [cur[0], v]
    set({ hours: h })
  }
  const toggleDay = (d, on) => { const h = { ...(line.hours || {}) }; if (on) h[d] = ['09:00', '17:00']; else delete h[d]; set({ hours: h }) }
  const setMenu = (i, p) => set({ menu: line.menu.map((m, j) => (j === i ? { ...m, ...p } : m)) })

  const save = async () => {
    setSaving(true); setMsg('')
    const { error } = await supabase.from('inbound_lines').update({
      name: line.name, active: line.active, greeting: line.greeting, hours: line.hours, timezone: line.timezone,
      ring_seconds: Number(line.ring_seconds) || 25, record_calls: line.record_calls, ai_enabled: line.ai_enabled,
      ai_instructions: line.ai_instructions, ai_voice: line.ai_voice, menu: line.menu, updated_at: new Date().toISOString(),
    }).eq('id', line.id)
    setSaving(false)
    setMsg(error ? error.message : 'Saved — applies to the next call.')
  }

  return (
    <div style={{ display: 'grid', gap: 14, maxWidth: 760 }}>
      <div style={S.card}>
        <label style={S.lbl}>Line name<input style={S.input} value={line.name || ''} onChange={e => set({ name: e.target.value })} /></label>
        <label style={S.check}><input type="checkbox" checked={!!line.active} onChange={e => set({ active: e.target.checked })} /> Line is on</label>
        <label style={S.lbl}>Greeting (said first on every call)<input style={S.input} value={line.greeting || ''} onChange={e => set({ greeting: e.target.value })} /></label>
        <label style={S.check}><input type="checkbox" checked={!!line.record_calls} onChange={e => set({ record_calls: e.target.checked })} /> Record answered calls (adds "This call may be recorded…" to the greeting)</label>
        <label style={S.lbl}>Ring the team for (seconds) before the AI picks up
          <input style={{ ...S.input, width: 100 }} type="number" min={10} max={60} value={line.ring_seconds || 25} onChange={e => set({ ring_seconds: e.target.value })} />
        </label>
      </div>

      <div style={S.card}>
        <div style={S.sectionTitle}>Business hours <span style={{ fontWeight: 400, opacity: 0.7 }}>(Eastern)</span></div>
        {DAYS.map(([d, l]) => {
          const h = line.hours?.[d]
          return (
            <div key={d} style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '6px 0' }}>
              <label style={{ ...S.check, width: 70, margin: 0 }}><input type="checkbox" checked={!!h} onChange={e => toggleDay(d, e.target.checked)} /> {l}</label>
              {h ? <>
                <input type="time" style={{ ...S.input, width: 120, margin: 0 }} value={h[0]} onChange={e => setDay(d, 0, e.target.value)} />
                <span>to</span>
                <input type="time" style={{ ...S.input, width: 120, margin: 0 }} value={h[1]} onChange={e => setDay(d, 1, e.target.value)} />
              </> : <span style={{ opacity: 0.6, fontSize: 13 }}>Closed — AI assistant answers</span>}
            </div>
          )
        })}
      </div>

      <div style={S.card}>
        <div style={S.sectionTitle}>Menu</div>
        <div style={{ fontSize: 12.5, opacity: 0.7, marginBottom: 8 }}>Callers press the key or say one of the words. Team members calling from their phone on file skip the menu. The script is the call screen the agent sees when they answer (edit scripts on the <Link to="/scripts" style={S.link}>Scripts</Link> page).</div>
        {(line.menu || []).map((m, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '50px 1fr 1.4fr 1.4fr', gap: 8, marginBottom: 8 }}>
            <input style={{ ...S.input, margin: 0, textAlign: 'center' }} value={m.key} disabled />
            <input style={{ ...S.input, margin: 0 }} value={m.label} onChange={e => setMenu(i, { label: e.target.value })} />
            <input style={{ ...S.input, margin: 0 }} value={(m.words || []).join(', ')} placeholder="words callers might say"
              onChange={e => setMenu(i, { words: e.target.value.split(',').map(w => w.trim()).filter(Boolean) })} />
            <select style={{ ...S.input, margin: 0 }} value={m.script_id || ''} onChange={e => setMenu(i, { script_id: e.target.value || null })}>
              <option value="">No script (default dispositions)</option>
              {scripts.map(sc => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
            </select>
          </div>
        ))}
      </div>

      <div style={S.card}>
        <label style={S.check}><input type="checkbox" checked={!!line.ai_enabled} onChange={e => set({ ai_enabled: e.target.checked })} /> AI assistant answers when nobody can (off = voicemail)</label>
        <VoicePicker value={line.ai_voice || 'Polly.Joanna-Neural'} onChange={v => set({ ai_voice: v })} hearText={line.greeting || 'Thank you for calling Opsis CX.'} />
        <label style={S.lbl}>What the AI should know / how it should behave
          <textarea style={{ ...S.input, minHeight: 160, fontFamily: 'inherit' }} value={line.ai_instructions || ''} onChange={e => set({ ai_instructions: e.target.value })} />
        </label>
        <div style={{ fontSize: 12, opacity: 0.65 }}>It also uses the public facts from the website chat knowledge. It never quotes pricing.</div>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button onClick={save} disabled={saving} style={{ ...S.btn, background: '#0891b2', color: '#fff', borderColor: '#0891b2' }}>{saving ? 'Saving…' : 'Save'}</button>
        {msg && <span style={{ fontSize: 13 }}>{msg}</span>}
      </div>
    </div>
  )
}

// ---------------- Voice picker (2026-12-11, Becky: same voice options as the GarageCo Portal) ----------------
// Free Amazon Polly voices + every voice in the Opsis ElevenLabs account (same list as the portal's AI CSR
// picker, via the ai-voices function). voice-inbound plays ElevenLabs voices as saved audio and falls back
// to Polly Joanna if ElevenLabs is down, so a call never breaks.
const FN = name => `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}`
const isEl = v => /^[A-Za-z0-9]{16,32}$/.test(String(v || ''))
async function fnPost(name, body) {
  const { data: { session } } = await supabase.auth.getSession()
  return fetch(FN(name), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` }, body: JSON.stringify(body) })
}
const elLabel = v => {
  const bits = [v.accent, v.age].filter(Boolean).map(x => String(x).replace(/_/g, ' '))
  return String(v.name).replace(/\s+-\s+/, ' — ') + (bits.length ? ` (${bits.join(', ')})` : '')
}
let audioNow = null
function playUrl(u) { try { audioNow?.pause() } catch { /* */ } audioNow = new Audio(u); return audioNow.play() }

function VoicePicker({ value, onChange, hearText }) {
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => {
    fnPost('ai-voices', { op: 'list' }).then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => { if (!ok || j.error) throw new Error(j.error || 'Couldn’t load the ElevenLabs voices.'); setList(j.voices || []) })
      .catch(e => { setErr(e.message); setList([]) })
  }, [])
  const el = list || []
  const cur = el.find(v => v.id === value)
  const grp = (lab, f) => { const xs = el.filter(f); return xs.length ? <optgroup label={lab}>{xs.map(v => <option key={v.id} value={v.id}>{elLabel(v)}</option>)}</optgroup> : null }
  const sample = () => { setErr(''); if (cur?.preview) playUrl(cur.preview).catch(() => setErr('Couldn’t play the sample.')) }
  const hear = async () => {
    setErr(''); setBusy('hear')
    try {
      const r = await fnPost('ai-csr-say', { brand: 'Opsis CX', text: hearText, voice: value })
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Couldn’t make the audio.')
      await playUrl(URL.createObjectURL(await r.blob()))
    } catch (e) { setErr(e.message) }
    setBusy('')
  }
  const elOn = isEl(value)
  return (
    <div style={S.lbl}>
      Voice (used for the greeting, menu and AI assistant)
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
        <select style={{ ...S.input, marginTop: 0, flex: '1 1 300px', width: 'auto' }} value={value} onChange={e => onChange(e.target.value)}>
          {elOn && !cur && <option value={value}>{list ? 'Current ElevenLabs voice' : 'Loading voices…'}</option>}
          <optgroup label="Free voices (Amazon Polly)">
            {VOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </optgroup>
          {grp('ElevenLabs · Female voices', v => v.gender === 'female')}
          {grp('ElevenLabs · Male voices', v => v.gender === 'male')}
          {grp('ElevenLabs · Other voices', v => v.gender !== 'female' && v.gender !== 'male')}
        </select>
        {elOn && <>
          <button type="button" style={S.btn} disabled={!cur?.preview} onClick={sample} title="ElevenLabs’ own short demo clip of this voice">▶ Voice sample</button>
          <button type="button" style={S.btn} disabled={busy === 'hear'} onClick={hear} title="Your greeting, spoken in this voice">{busy === 'hear' ? 'Making it…' : '▶ Hear my greeting'}</button>
        </>}
      </div>
      <div style={{ fontSize: 12, fontWeight: 400, opacity: 0.7, marginTop: 6 }}>
        {list === null ? 'Loading the ElevenLabs voices…' : elOn
          ? 'ElevenLabs voice: costs ElevenLabs credits for each new line spoken. The greeting and menu are saved after the first call, so only the AI assistant’s replies cost each time. If ElevenLabs is down, the line falls back to Joanna.'
          : 'Polly voices are free but can only be heard on a call. Pick an ElevenLabs voice (same ones as the GarageCo Portal’s AI CSR) to play a voice sample or hear your greeting here.'}
      </div>
      {err && <div style={{ ...S.error, marginTop: 6, marginBottom: 0, fontWeight: 400 }}>{err}</div>}
    </div>
  )
}

// ---------------- Holidays & closures ----------------
// A closure covers one day or a range. "Closed all day" or "special hours" (e.g. open
// 9–12 on Christmas Eve). When a caller reaches us during a closure, the line plays the
// uploaded recording (or reads the typed message), then the AI assistant helps them —
// it knows the reopen time, answers hours/holiday questions, and holds the callback
// until we reopen.
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const nthDow = (y, m, dow, n) => { const d = new Date(y, m, 1); d.setDate(1 + ((dow - d.getDay() + 7) % 7) + (n - 1) * 7); return d }
const lastDow = (y, m, dow) => { const d = new Date(y, m + 1, 0); d.setDate(d.getDate() - ((d.getDay() - dow + 7) % 7)); return d }
const observed = d => { const x = new Date(d); if (x.getDay() === 6) x.setDate(x.getDate() - 1); else if (x.getDay() === 0) x.setDate(x.getDate() + 1); return x }
function usHolidays(y) {
  return [
    ["New Year's Day", observed(new Date(y, 0, 1)), true],
    ['Martin Luther King Jr. Day', nthDow(y, 0, 1, 3), false],
    ["Presidents' Day", nthDow(y, 1, 1, 3), false],
    ['Memorial Day', lastDow(y, 4, 1), true],
    ['Juneteenth', observed(new Date(y, 5, 19)), false],
    ['Independence Day', observed(new Date(y, 6, 4)), true],
    ['Labor Day', nthDow(y, 8, 1, 1), true],
    ['Thanksgiving', nthDow(y, 10, 4, 4), true],
    ['Day after Thanksgiving', new Date(nthDow(y, 10, 4, 4).getTime() + 86400000), true],
    ['Christmas Eve', new Date(y, 11, 24), false],
    ['Christmas Day', observed(new Date(y, 11, 25)), true],
    ["New Year's Eve", new Date(y, 11, 31), false],
  ].map(([name, d, on]) => ({ name, date: ymd(d), on }))
}
const niceDate = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : ''
const BLANK = { name: '', starts_on: '', ends_on: '', all_day: true, open_time: '09:00', close_time: '12:00', message: '', audio_url: '', ai_note: '' }

function Holidays() {
  const [line, setLine] = useState(null)
  const [rows, setRows] = useState([])
  const [edit, setEdit] = useState(null)       // closure being added/edited
  const [preset, setPreset] = useState(null)   // US holiday picker
  const [showPast, setShowPast] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const today = ymd(new Date())

  const load = async () => {
    const { data: l } = await supabase.from('inbound_lines').select('id, name, ai_voice').order('created_at').limit(1).maybeSingle()
    setLine(l)
    if (!l) return
    const { data, error } = await supabase.from('inbound_line_closures').select('*').eq('line_id', l.id).order('starts_on')
    if (error) setErr(error.message)
    setRows(data || [])
  }
  useEffect(() => { load() }, [])
  if (!line) return <div>Loading…</div>

  const save = async () => {
    const c = edit
    if (!c.name.trim() || !c.starts_on) return setErr('Give it a name and a start date.')
    const ends = c.ends_on && c.ends_on >= c.starts_on ? c.ends_on : c.starts_on
    if (!c.all_day && (!c.open_time || !c.close_time || c.close_time <= c.open_time)) return setErr('Special hours need an open time before the close time.')
    setBusy(true); setErr('')
    const row = {
      line_id: line.id, name: c.name.trim(), starts_on: c.starts_on, ends_on: ends, all_day: !!c.all_day,
      open_time: c.all_day ? null : c.open_time, close_time: c.all_day ? null : c.close_time,
      message: c.message?.trim() || null, audio_url: c.audio_url || null, ai_note: c.ai_note?.trim() || null,
    }
    const { error } = c.id
      ? await supabase.from('inbound_line_closures').update(row).eq('id', c.id)
      : await supabase.from('inbound_line_closures').insert(row)
    setBusy(false)
    if (error) return setErr(error.message)
    setEdit(null); load()
  }
  const remove = async c => {
    if (!window.confirm(`Remove "${c.name}"?`)) return
    const { error } = await supabase.from('inbound_line_closures').delete().eq('id', c.id)
    if (error) setErr(error.message); else load()
  }
  const upload = async file => {
    if (!file) return
    if (!/\.(mp3|wav)$/i.test(file.name)) return setErr('Use an MP3 or WAV file — those are what phones can play.')
    if (file.size > 10 * 1024 * 1024) return setErr('Keep recordings under 10 MB (a minute or two is plenty).')
    setBusy(true); setErr('')
    const path = `${line.id}/${Date.now()}-${file.name.replace(/[^a-z0-9._-]+/gi, '_')}`
    const { error } = await supabase.storage.from('line-audio').upload(path, file, { contentType: file.type || 'audio/mpeg', upsert: false })
    setBusy(false)
    if (error) return setErr(error.message)
    const { data } = supabase.storage.from('line-audio').getPublicUrl(path)
    setEdit(e => ({ ...e, audio_url: data.publicUrl }))
  }

  const openPreset = () => {
    const y = new Date().getFullYear()
    const have = new Set(rows.map(r => r.starts_on))
    const list = [...usHolidays(y), ...usHolidays(y + 1)]
      .filter(h => h.date >= today && !have.has(h.date))
      .slice(0, 14)
    setPreset(list)
  }
  const addPreset = async () => {
    const pick = preset.filter(h => h.on)
    if (!pick.length) return setPreset(null)
    setBusy(true); setErr('')
    const { error } = await supabase.from('inbound_line_closures').insert(pick.map(h => ({
      line_id: line.id, name: h.name, starts_on: h.date, ends_on: h.date, all_day: true,
      message: `Thank you for calling Opsis CX. Our office is closed today for ${h.name}.`,
    })))
    setBusy(false)
    if (error) return setErr(error.message)
    setPreset(null); load()
  }

  const shown = rows.filter(r => showPast || r.ends_on >= today)
  const active = rows.find(r => r.starts_on <= today && today <= r.ends_on)

  return (
    <div style={{ maxWidth: 860 }}>
      <p style={{ fontSize: 13.5, opacity: 0.8, marginTop: 0, lineHeight: 1.6 }}>
        Add days the office is closed or has special hours. On those days callers hear your recording (or typed message) after the greeting,
        then the AI assistant helps them: it tells them when we reopen, answers questions about hours and holidays, takes their details,
        and holds the callback in <Link to="/campaigns" style={S.link}>Callbacks</Link> until we're open again.
      </p>
      {active && <div style={{ ...S.card, borderColor: '#f59e0b', background: 'rgba(245,158,11,0.08)' }}>
        <strong>Today: {active.name}</strong> — {active.all_day ? 'closed all day' : `open ${active.open_time}–${active.close_time} only`}.
      </div>}
      {err && <div style={S.error}>{err}</div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button style={{ ...S.btn, background: '#0891b2', color: '#fff', borderColor: '#0891b2' }} onClick={() => { setErr(''); setPreset(null); setEdit({ ...BLANK }) }}>+ Add closure</button>
        <button style={S.btn} onClick={() => { setErr(''); setEdit(null); openPreset() }}>Add US holidays…</button>
        <label style={{ ...S.check, margin: '0 0 0 auto' }}><input type="checkbox" checked={showPast} onChange={e => setShowPast(e.target.checked)} /> Show past</label>
      </div>

      {preset && (
        <div style={S.card}>
          <div style={S.sectionTitle}>Pick the holidays the office closes</div>
          {!preset.length && <div style={{ fontSize: 13, opacity: 0.7 }}>All the upcoming US holidays are already added.</div>}
          {preset.map((h, i) => (
            <label key={h.date + h.name} style={{ ...S.check, margin: '4px 0' }}>
              <input type="checkbox" checked={h.on} onChange={e => setPreset(p => p.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
              <span style={{ width: 210 }}>{h.name}</span><span style={{ opacity: 0.7 }}>{niceDate(h.date)}</span>
            </label>
          ))}
          <div style={{ fontSize: 12.5, opacity: 0.7, margin: '8px 0' }}>Weekend holidays use the observed weekday. Each gets a simple closed message — edit any of them afterwards to change the wording, upload a recording, or add a note for the AI.</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={{ ...S.btn, background: '#0891b2', color: '#fff', borderColor: '#0891b2' }} disabled={busy} onClick={addPreset}>{busy ? 'Adding…' : `Add ${preset.filter(h => h.on).length}`}</button>
            <button style={S.btn} onClick={() => setPreset(null)}>Cancel</button>
          </div>
        </div>
      )}

      {edit && (
        <div style={S.card}>
          <div style={S.sectionTitle}>{edit.id ? 'Edit closure' : 'New closure'}</div>
          <label style={S.lbl}>Name<input style={S.input} value={edit.name} placeholder="e.g. Thanksgiving, Team offsite, Snow day" onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ ...S.lbl, flex: '1 1 180px' }}>First day<input type="date" style={S.input} value={edit.starts_on} onChange={e => setEdit({ ...edit, starts_on: e.target.value })} /></label>
            <label style={{ ...S.lbl, flex: '1 1 180px' }}>Last day <span style={{ fontWeight: 400, opacity: 0.6 }}>(blank = one day)</span><input type="date" style={S.input} value={edit.ends_on || ''} min={edit.starts_on || undefined} onChange={e => setEdit({ ...edit, ends_on: e.target.value })} /></label>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={S.check}><input type="radio" checked={!!edit.all_day} onChange={() => setEdit({ ...edit, all_day: true })} /> Closed all day</label>
            <label style={S.check}><input type="radio" checked={!edit.all_day} onChange={() => setEdit({ ...edit, all_day: false })} /> Special hours</label>
            {!edit.all_day && <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="time" style={{ ...S.input, width: 120, margin: 0 }} value={edit.open_time || ''} onChange={e => setEdit({ ...edit, open_time: e.target.value })} />
              <span>to</span>
              <input type="time" style={{ ...S.input, width: 120, margin: 0 }} value={edit.close_time || ''} onChange={e => setEdit({ ...edit, close_time: e.target.value })} />
              <span style={{ fontSize: 12, opacity: 0.65 }}>Eastern</span>
            </span>}
          </div>

          <div style={{ ...S.sectionTitle, marginTop: 10 }}>What callers hear</div>
          <label style={S.lbl}>Recording <span style={{ fontWeight: 400, opacity: 0.6 }}>(MP3 or WAV — plays instead of the typed message)</span>
            <input type="file" accept=".mp3,.wav,audio/mpeg,audio/wav" style={{ ...S.input, padding: 6 }} disabled={busy} onChange={e => upload(e.target.files?.[0])} />
          </label>
          {edit.audio_url && <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0 8px', flexWrap: 'wrap' }}>
            <audio controls src={edit.audio_url} style={{ height: 34 }} />
            <button style={S.chip} onClick={() => setEdit({ ...edit, audio_url: '' })}>Remove recording</button>
          </div>}
          <label style={S.lbl}>Typed message <span style={{ fontWeight: 400, opacity: 0.6 }}>(read in the line's voice when there's no recording)</span>
            <textarea style={{ ...S.input, minHeight: 70, fontFamily: 'inherit' }} value={edit.message || ''}
              placeholder="Thank you for calling Opsis CX. Our office is closed today for Thanksgiving. We reopen Monday at 9 AM."
              onChange={e => setEdit({ ...edit, message: e.target.value })} />
          </label>
          <div style={{ fontSize: 12.5, opacity: 0.7, marginTop: -4 }}>The AI assistant already says when we reopen, so the message doesn't have to.</div>

          <label style={S.lbl}>Note for the AI assistant <span style={{ fontWeight: 400, opacity: 0.6 }}>(optional — what to tell callers or watch for)</span>
            <textarea style={{ ...S.input, minHeight: 60, fontFamily: 'inherit' }} value={edit.ai_note || ''}
              placeholder="e.g. Team members calling out for an interval should still leave details — the Opsis CX Support team checks messages at noon."
              onChange={e => setEdit({ ...edit, ai_note: e.target.value })} />
          </label>

          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button style={{ ...S.btn, background: '#0891b2', color: '#fff', borderColor: '#0891b2' }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            <button style={S.btn} onClick={() => { setEdit(null); setErr('') }}>Cancel</button>
          </div>
        </div>
      )}

      <div style={{ overflowX: 'auto' }}>
        <table style={S.table}>
          <thead><tr><th style={S.th}>When</th><th style={S.th}>Name</th><th style={S.th}>Hours</th><th style={S.th}>Callers hear</th><th style={S.th}></th></tr></thead>
          <tbody>
            {!shown.length && <tr><td style={{ ...S.td, opacity: 0.6 }} colSpan={5}>No closures yet. Add one, or start with US holidays.</td></tr>}
            {shown.map(r => (
              <tr key={r.id} style={{ opacity: r.ends_on < today ? 0.5 : 1 }}>
                <td style={{ ...S.td, whiteSpace: 'nowrap' }}>{niceDate(r.starts_on)}{r.ends_on !== r.starts_on && <> – {niceDate(r.ends_on)}</>}</td>
                <td style={S.td}>{r.name}{r.ai_note && <span style={S.tag} title={r.ai_note}>AI note</span>}</td>
                <td style={S.td}>{r.all_day ? 'Closed' : `${r.open_time}–${r.close_time}`}</td>
                <td style={{ ...S.td, fontSize: 12.5 }}>{r.audio_url ? 'Recording' : r.message ? <span title={r.message}>{r.message.length > 60 ? r.message.slice(0, 60) + '…' : r.message}</span> : <span style={{ opacity: 0.6 }}>AI says we're closed</span>}</td>
                <td style={{ ...S.td, whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button style={S.chip} onClick={() => { setErr(''); setPreset(null); setEdit({ ...BLANK, ...r, open_time: r.open_time || '09:00', close_time: r.close_time || '12:00', message: r.message || '', audio_url: r.audio_url || '', ai_note: r.ai_note || '' }) }}>Edit</button>{' '}
                  <button style={S.chip} onClick={() => remove(r)}>Remove</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------------- Who answers ----------------
function People() {
  const [line, setLine] = useState(null)
  const [people, setPeople] = useState([])
  const [members, setMembers] = useState([])
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')

  const load = async () => {
    const { data: l } = await supabase.from('inbound_lines').select('id, menu').order('created_at').limit(1).maybeSingle()
    setLine(l)
    if (!l) return
    const [{ data: d }, { data: m }] = await Promise.all([
      supabase.rpc('call_directory'),
      supabase.from('inbound_queue_members').select('queue, profile_id, priority').eq('line_id', l.id),
    ])
    setPeople(d || []); setMembers(m || [])
  }
  useEffect(() => { load() }, [])

  if (!line) return <div>Loading…</div>
  const has = (pid, queue) => members.some(m => m.profile_id === pid && m.queue === queue)
  const toggle = async (pid, queue, on) => {
    setErr('')
    const { error } = on
      ? await supabase.from('inbound_queue_members').insert({ line_id: line.id, queue, profile_id: pid })
      : await supabase.from('inbound_queue_members').delete().eq('line_id', line.id).eq('queue', queue).eq('profile_id', pid)
    if (error) setErr(error.message)
    load()
  }
  // Sales rings in order (12/30, sales-line function); the other options ring everyone at once.
  const order = pid => {
    const sales = members.filter(m => m.queue === 'sales'), levels = [...new Set(sales.map(m => m.priority || 0))].sort((a, b) => a - b)
    const mine = sales.find(m => m.profile_id === pid)
    return mine && levels.length > 1 ? ['1st', '2nd', '3rd'][levels.indexOf(mine.priority || 0)] || 'last' : ''
  }
  const memberIds = new Set(members.map(m => m.profile_id))
  const list = people
    .filter(p => !q || (p.full_name || '').toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (memberIds.has(b.profile_id) - memberIds.has(a.profile_id)) || (a.full_name || '').localeCompare(b.full_name || ''))
    .slice(0, q ? 100 : 30)

  return (
    <div>
      <p style={{ fontSize: 13.5, opacity: 0.8, marginTop: 0 }}>
        Tick who rings for each option. They also need to set themselves <strong>Ready</strong> (phone button, bottom right, or the Dialer) and keep a Command Center tab open.
      </p>
      {err && <div style={S.error}>{err}</div>}
      <input style={{ ...S.input, maxWidth: 320 }} placeholder="Search people…" value={q} onChange={e => setQ(e.target.value)} />
      <div style={{ overflowX: 'auto' }}>
        <table style={S.table}>
          <thead><tr><th style={S.th}>Person</th>{(line.menu || []).map(m => <th key={m.queue} style={{ ...S.th, textAlign: 'center' }}>{m.key}. {m.label}</th>)}</tr></thead>
          <tbody>
            {list.map(p => (
              <tr key={p.profile_id}>
                <td style={S.td}>{p.full_name}<div style={{ fontSize: 11.5, opacity: 0.6 }}>{p.role}</div></td>
                {(line.menu || []).map(m => (
                  <td key={m.queue} style={{ ...S.td, textAlign: 'center' }}>
                    <input type="checkbox" checked={has(p.profile_id, m.queue)} onChange={e => toggle(p.profile_id, m.queue, e.target.checked)} />
                    {m.queue === 'sales' && order(p.profile_id) && <div style={{ fontSize: 11, opacity: 0.7 }}>rings {order(p.profile_id)}</div>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------------- Setup ----------------
function Setup() {
  const [line, setLine] = useState(null)
  useEffect(() => { supabase.from('inbound_lines').select('twilio_number, name').order('created_at').limit(1).maybeSingle().then(({ data }) => setLine(data)) }, [])
  const copy = t => navigator.clipboard?.writeText(t)
  const Row = ({ label, value }) => (
    <div style={{ margin: '8px 0' }}>
      <div style={{ fontSize: 12.5, opacity: 0.7 }}>{label}</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <code style={S.code}>{value}</code>
        <button style={S.chip} onClick={() => copy(value)}>Copy</button>
      </div>
    </div>
  )
  return (
    <div style={{ maxWidth: 760, display: 'grid', gap: 14 }}>
      <div style={S.card}>
        <div style={S.sectionTitle}>1 · Point the Twilio number at Command Center</div>
        <div style={{ fontSize: 13.5 }}>Twilio Console → Phone Numbers → Active numbers → your number → <strong>Voice configuration</strong>:</div>
        <Row label='"A call comes in" → Webhook, HTTP POST' value={FN_URL} />
        <Row label='"Call status changes" → HTTP POST' value={`${FN_URL}?step=status`} />
        <div style={{ fontSize: 13, opacity: 0.8 }}>Save. Status: {line?.twilio_number ? <strong style={{ color: '#16a34a' }}>first call received — line is linked</strong> : <strong>waiting for the first call</strong>}</div>
      </div>
      <div style={S.card}>
        <div style={S.sectionTitle}>2 · Forward your existing business line</div>
        <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
          At your current phone carrier, set <strong>unconditional call forwarding</strong> (forward all calls) to the Twilio number. Your published number stays the same; callers never see the Twilio number.
        </div>
      </div>
      <div style={S.card}>
        <div style={S.sectionTitle}>3 · Test</div>
        <ol style={{ fontSize: 13.5, lineHeight: 1.7, margin: 0, paddingLeft: 18 }}>
          <li>Phone button (bottom right) → set your status to <strong>Ready</strong>.</li>
          <li>From a phone that is <em>not</em> on your profile, call the business line, press 1 → this browser rings → Answer.</li>
          <li>Set yourself Not ready and call again → the AI assistant answers; a callback lands in Callbacks and you get a notification.</li>
          <li>Call from your own cell (on your profile) → it skips the menu and rings the team option.</li>
        </ol>
      </div>
    </div>
  )
}

const S = {
  page: { padding: 20, maxWidth: 1100, margin: '0 auto' },
  h2: { margin: 0, fontSize: 22 },
  link: { color: '#0891b2', fontWeight: 600 },
  tabs: { display: 'flex', gap: 4, borderBottom: '1px solid rgba(100,116,139,0.25)', marginBottom: 14, flexWrap: 'wrap' },
  tab: { padding: '8px 14px', border: 'none', background: 'none', color: 'inherit', cursor: 'pointer', fontWeight: 600, fontSize: 14, borderBottom: '2px solid transparent', opacity: 0.7 },
  tabOn: { borderBottomColor: '#0891b2', opacity: 1, color: '#0891b2' },
  card: { padding: 14, borderRadius: 12, border: '1px solid rgba(100,116,139,0.25)', background: 'var(--card, transparent)', marginBottom: 10 },
  stat: { padding: '10px 14px', borderRadius: 12, border: '1px solid rgba(100,116,139,0.25)', minWidth: 120 },
  badge: { color: '#fff', padding: '3px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap' },
  tag: { marginLeft: 8, padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 600, background: 'rgba(100,116,139,0.15)' },
  chip: { padding: '5px 11px', borderRadius: 999, border: '1px solid rgba(100,116,139,0.35)', background: 'transparent', color: 'inherit', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' },
  chipOn: { background: '#0891b2', borderColor: '#0891b2', color: '#fff' },
  btn: { padding: '8px 14px', borderRadius: 10, border: '1px solid rgba(100,116,139,0.35)', background: 'transparent', color: 'inherit', fontWeight: 700, fontSize: 13, cursor: 'pointer' },
  input: { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(100,116,139,0.35)', background: 'transparent', color: 'inherit', fontSize: 14 },
  lbl: { display: 'block', fontSize: 13, fontWeight: 600, margin: '8px 0' },
  check: { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5, margin: '8px 0', cursor: 'pointer' },
  sectionTitle: { fontWeight: 700, marginBottom: 8 },
  error: { padding: '8px 10px', borderRadius: 8, background: 'rgba(220,38,38,0.1)', color: '#b91c1c', fontSize: 13, marginBottom: 10 },
  table: { width: '100%', borderCollapse: 'collapse', marginTop: 10, fontSize: 13.5 },
  th: { textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid rgba(100,116,139,0.3)', fontSize: 12.5, whiteSpace: 'nowrap' },
  td: { padding: '8px 10px', borderBottom: '1px solid rgba(100,116,139,0.15)' },
  code: { padding: '6px 8px', borderRadius: 6, background: 'rgba(100,116,139,0.12)', fontSize: 12.5, wordBreak: 'break-all', flex: 1 },
}
