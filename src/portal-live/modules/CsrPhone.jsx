// ============================================================
//  CsrPhone — the GarageCo CSR's phone, inside the CSR portal (2026-11-10, Becky).
//
//  • Log in for the day (csr_day_start → Ready) / Log out for the day (csr_day_end → Offline).
//    Every log-in, log-out and status change is saved (csr_workdays, agent_status_log)
//    for supervisors' wallboards and reports.
//  • Ready / Not ready (with a reason) — only while logged in for the day.
//  • TAKE calls: while Ready, calls to their location's line ring here (Softphone).
//    Answering opens the guided call screen (the Dialer component's inbound screen).
//  • MAKE calls: type a customer's number → csr_manual_dial puts it through the dialer
//    guardrails (do-not-call, calling hours, caller ID, recording) → disposition.
//  • Dispositions are two-level (gc_csr_dispositions): Sales / Service / No contact,
//    which is what Rob's intent rate and booking rates are built on.
//  Everything is enforced in the database; CSR logins can only reach csr_* and the
//  phone RPCs (api_pre_request).
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useVoice } from '../lib/voice'
import CallScreen from '../components/CallScreen'
import Dialer from './Dialer'
import CxCallPanel, { PHONE_PAGE } from '../components/CxCallPanel'
import ScreenRecording from '../components/ScreenRecording'
import CxConsole from '../components/CxConsole'
import AgentHome from '../components/AgentHome'
import ExtensionCard from '../components/ExtensionCard'

const REASONS = ['Break', 'Lunch', 'Meeting', 'Training', 'Coaching', 'Other']
const sleep = ms => new Promise(r => setTimeout(r, ms))
const mmss = s => `${Math.floor((s || 0) / 60)}:${String((s || 0) % 60).padStart(2, '0')}`
const hhmm = s => { const h = Math.floor((s || 0) / 3600), m = Math.floor(((s || 0) % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m` }
const tme = ts => (ts ? new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '')
const fmtPhone = v => { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : v }
const STATE_LOOK = {
  ready: { label: 'Ready', color: '#16a34a', bg: 'light-dark(#dcfce7, #133920)' },
  not_ready: { label: 'Not ready', color: 'light-dark(#b45309, #e07524)', bg: 'light-dark(#fef3c7, #393213)' },
  on_call: { label: 'On a call', color: 'light-dark(#0e7490, #1da4c9)', bg: 'light-dark(#cffafe, #133639)' },
  wrap: { label: 'Wrapping up', color: 'light-dark(#7c3aed, #a378ec)', bg: 'light-dark(#ede9fe, #1a1339)' },
  offline: { label: 'Logged out', color: 'light-dark(#64748b, #9fb4bb)', bg: 'light-dark(#f1f5f9, #1b2327)' },
}

// 11/28 (Becky): cards held for the Acumatica import. Opsis admins only (the RPC returns null for everyone else).
// Downloading erases the card numbers from our system in the same step. Import the file, then delete it.
const GARAGECO = 'c7c50cda-92a6-4665-baa3-3e207f853326'
function CardExport() {
  const [n, setN] = useState(null)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(() => { supabase.rpc('cx_card_pending', { p_client: GARAGECO }).then(({ data }) => setN(data ?? null)) }, [])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  if (n == null || (n === 0 && !msg)) return null
  const go = async () => {
    setBusy(true); setSure(false)
    const { data, error } = await supabase.rpc('cx_card_export', { p_client: GARAGECO })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    const rows = data || []
    const cols = ['call_at', 'brand', 'location', 'customer', 'phone', 'email', 'address', 'outcome', 'card_type', 'card_number', 'card_exp', 'name_on_card']
    const q = v => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t }
    const csv = [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const a = document.createElement('a'); a.href = url; a.download = `acumatica-cards-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    setMsg(`${rows.length} card${rows.length === 1 ? '' : 's'} downloaded and erased from our system. Import the file into Acumatica, then delete it.`)
    load()
  }
  return (
    <div role="status" style={{ ...S.card, marginTop: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <span style={{ flex: 1, minWidth: 220 }}>{msg || <><b>{n} card{n === 1 ? '' : 's'} waiting for the Acumatica import.</b> Downloading erases them here. Cards not downloaded within 4 days are erased automatically.</>}</span>
      {n > 0 && !sure && <button disabled={busy} onClick={() => setSure(true)} style={S.btn}>Download cards</button>}
      {n > 0 && sure && <><button disabled={busy} onClick={go} style={{ ...S.btn, background: '#b45309', borderColor: '#b45309', color: '#fff' }}>Download and erase</button><button onClick={() => setSure(false)} style={S.btn}>Cancel</button></>}
      {msg && n === 0 && <button onClick={() => setMsg('')} style={S.btn}>OK</button>}
    </div>
  )
}

export default function CsrPhone({ accent = '#14302A', clientId = null, modern = false }) {
  const voice = useVoice()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [num, setNum] = useState('')
  const [name, setName] = useState('')
  const [call, setCall] = useState(null)       // manual call: {queue_id, dispositions, script, name, last4, brand}
  const [phase, setPhase] = useState('idle')   // idle | calling | dispo
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState('')
  const [now, setNow] = useState(Date.now())
  const started = useRef(false)
  // 12/15 (Becky): manual calls happen while Not ready, so inbound and dialer calls stop ringing. backTo = the
  // status to return to after the call is dispositioned (Ready only if they were Ready before).
  const backTo = useRef(null)
  const [pauseAfter, setPauseAfter] = useState(false)   // 12/15: "Go Not ready after this call"
  // 12/9 (Becky, phone v2): the call is this page. body.csr-phone hides the floating phone button/popup
  // (Softphone) and the live call panel renders inline below instead of as a fixed column.
  useEffect(() => { document.body.classList.add('csr-phone'); return () => document.body.classList.remove('csr-phone') }, [])
  // 12/14: on this page the live call panel sits in the page's own right column, so the floating copy stays hidden
  useEffect(() => { PHONE_PAGE.on = true; return () => { PHONE_PAGE.on = false } }, [])
  const [booked, setBooked] = useState(0)

  const load = useCallback(async () => {
    // 12/16 (Becky): this agent's permissions (Phone setup → Agents) and the account's not-ready reasons
    const [{ data, error }, pm, rc] = await Promise.all([(modern && clientId ? supabase.rpc('csr_phone_get_for', { p_client: clientId }) : supabase.rpc('csr_phone_get')), supabase.rpc('cx_my_agent_perms'), supabase.rpc('csr_reason_codes')])
    if (error) setErr(error.message); else { setD(data ? { ...data, can_dial: pm.data?.dial_external !== false, reason_codes: rc.data || null } : data); setErr('') }
    // 12/17 (Becky): Ready in a new portal = Ready for this client's lines only (refreshed every 20 s; lapses 60 s after you leave)
    if (modern && clientId) supabase.rpc('csr_ready_scope', { p_client: clientId }).then(() => {})
    const b = await supabase.rpc('csr_today_booked')
    if (!b.error) setBooked(Number(b.data) || 0)
  }, [modern, clientId])
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t) }, [load])
  // 11/28 (Becky): a call that ended without a disposition (page refreshed, box closed) — offer to finish it
  const [resume, setResume] = useState(null)
  useEffect(() => {
    if (call || voice?.busy) { setResume(null); return }
    supabase.rpc('csr_resume_dispo').then(({ data }) => setResume(data || null))
  }, [d, call, voice?.busy])
  async function openDispo(attemptId) {
    const { data, error } = await supabase.rpc('csr_resume_dispo', attemptId ? { p_attempt: attemptId } : {})
    if (error) { setErr(error.message); return }
    if (!data) { setErr('That call already has a disposition.'); return }
    started.current = false; setCall(data); setPhase('dispo'); setResume(null); window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  // 11/27 (Becky): this page has the call controls — the floating Phone popup stays closed here
  useEffect(() => { if (voice?.open) voice.setOpen(false) }, [voice?.open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  // 11/30 (Becky): during a call from your lists the script goes to the top and the dial pad, today, history and
  // tasks step aside (the live call column is docked, or the phone is connecting / ringing / on a call)
  const [docked, setDocked] = useState(() => typeof document !== 'undefined' && document.body.classList.contains('cx-docked'))
  useEffect(() => {
    const sync = () => setDocked(document.body.classList.contains('cx-docked'))
    const mo = new MutationObserver(sync); mo.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])
  // keep the softphone's own status in step with ours
  useEffect(() => { voice?.refreshStatus?.() }, [d?.status?.state]) // eslint-disable-line

  async function act(rpc, args) {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc(rpc, args || {})
    setBusy(false)
    if (error) { setErr(error.message); return null }
    setD(data); voice?.refreshStatus?.()
    return data
  }

  // ---------- manual call ----------
  async function holdForManual() {
    const cur = d?.status?.state
    const why = d?.status?.reason || ''
    if (cur === 'ready') backTo.current = { state: 'ready' }
    else if (why !== 'Outbound call' || !backTo.current) backTo.current = { state: 'not_ready', reason: why || 'Outbound call' }
    if (cur === 'ready') return !!(await act('csr_set_status', { p_state: 'not_ready', p_reason: 'Outbound call' }))
    return true
  }
  async function startManual() {
    if (!(await holdForManual())) return
    setTimeout(() => { const el = document.getElementById('csr-dial-num'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus() } }, 50)
  }
  async function dial() {
    if (voice?.busy || voice?.incoming || voice?.inboundCall) { setErr('Finish the current call first.'); return }
    if (!(await holdForManual())) return
    setBusy(true); setErr('')
    const { data, error } = await (modern && clientId ? supabase.rpc('csr_manual_dial_for', { p_client: clientId, p_phone: num, p_name: name || null }) : supabase.rpc('csr_manual_dial', { p_phone: num, p_name: name || null }))
    setBusy(false)
    if (error) { setErr(error.message); return }
    setCall(data); setPhase('calling'); started.current = true
    voice.callQueue(data.queue_id, data.name || `…${data.last4}`)
  }
  useEffect(() => {
    if (phase !== 'calling' || !started.current) return
    if (voice.status === 'ended' || voice.status === 'error') {
      started.current = false
      setPhase('dispo')
      supabase.rpc('dialer_set_state', { p_state: 'wrap', p_campaign: call?.campaign_id || null })
    }
  }, [voice?.status, phase]) // eslint-disable-line

  async function saveDispo({ code, notes, fields, callbackAt }) {
    if (!call) return
    setSaving(true); setSaveErr('')
    let error = null
    for (let i = 0; i < 14; i++) {
      ;({ error } = await supabase.rpc('dialer_disposition', { p_queue: call.queue_id, p_code: code, p_callback_at: callbackAt, p_notes: notes || null }))
      if (!error || !/Still finishing the call record/.test(error.message)) break
      await sleep(500)
    }
    if (error) { setSaving(false); setSaveErr(error.message); return false }
    if (fields && Object.keys(fields).length) supabase.rpc('dialer_save_fields', { p_queue: call.queue_id, p_fields: fields }).then(() => {})
    setSaving(false); voice.reset(); setCall(null); setPhase('idle'); setNum(''); setName('')
    const b = pauseAfter ? { state: 'not_ready', reason: 'Break' } : backTo.current; backTo.current = null; setPauseAfter(false)
    if (!b || b.state === 'ready') await act('csr_set_status', { p_state: 'ready' })
    else await act('csr_set_status', { p_state: 'not_ready', p_reason: b.reason || 'Outbound call' })
  }

  if (!d) return <div className="csr-wrap" style={S.wrap}><div style={S.card}>{err || 'Loading your phone…'}</div></div>

  const st = d.status?.state || 'offline'
  const loggedIn = !!d.day
  const look0 = STATE_LOOK[voice?.busy ? 'on_call' : st] || STATE_LOOK.offline
  const look = st === 'ready' && !voice?.busy && voice && !voice.registered ? { ...look0, label: 'Ready · connecting…', color: 'light-dark(#b45309, #e07524)', bg: 'light-dark(#fef3c7, #393213)' } : look0
  const since = d.status?.since ? Math.max(0, Math.floor((now - new Date(d.status.since).getTime()) / 1000)) : 0
  const dayLen = d.day ? Math.max(0, Math.floor((now - new Date(d.day.started_at).getTime()) / 1000)) : 0
  const onInbound = !!(voice?.inboundCall || voice?.incoming)

  // ---------- an answered inbound call: the guided call screen ----------
  // auto-answer (lib/voice.jsx answers after a short ring): show who's calling while it connects
  if (voice?.incoming && !voice?.inboundCall && phase === 'idle') {
    return (
      <div className="csr-wrap" style={S.wrap}>{CSS}
        <StatusBar {...{ d, look, since, dayLen, loggedIn, busy, act, accent, modern }} onMakeCall={phase === 'idle' && d.manual && d.can_dial !== false && !d.inbound_only ? startManual : null} />
        <div style={{ ...S.center, marginTop: 40 }}>
          <div style={{ ...S.card, textAlign: 'center', padding: '36px 24px' }}>
            <div style={S.eyebrow}>Incoming call</div>
            <h1 style={{ margin: '12px 0 0', fontSize: 34 }}>{voice.label || 'Caller'}</h1>
            {voice.sub && <div style={{ fontSize: 17, marginTop: 6, color: 'light-dark(#56605B, #b3c1c7)' }}>{voice.sub}</div>}
            {voice.agent?.state === 'ready'
              ? <div style={{ marginTop: 22, display: 'inline-flex', alignItems: 'center', gap: 10, background: 'light-dark(#E9F1ED, #16302a)', borderRadius: 12, padding: '12px 18px', fontWeight: 700 }}>Connecting you now. Greet them with the brand and your name.</div>
              : <div style={{ marginTop: 22, display: 'flex', gap: 10, justifyContent: 'center' }}>
                  {/* 12/15: a transfer to your extension rings here — you choose to take it */}
                  <button onClick={() => voice.acceptIncoming?.()} style={{ ...S.big, background: '#16a34a' }}>Answer</button>
                  <button onClick={() => voice.declineIncoming?.()} style={{ ...S.big, background: '#64748b' }}>Decline</button>
                </div>}
          </div>
        </div>
      </div>
    )
  }
  if (onInbound && phase === 'idle') {
    return <div className="csr-wrap" style={{ ...S.wrap, maxWidth: modern ? 1760 : 1440 }}>{CSS}<StatusBar {...{ d, look, since, dayLen, loggedIn, busy, act, accent, modern }} onMakeCall={phase === 'idle' && d.manual && d.can_dial !== false && !d.inbound_only ? startManual : null} />{callRow(modern, <Dialer embedded />)}</div>
  }

  // ---------- a manual call in progress / wrapping up ----------
  if (call && phase !== 'idle') {
    const live = ['connecting', 'ringing', 'in-call'].includes(voice.status)
    const callBar = (
      <div>
        <div style={{ fontWeight: 800, fontSize: 17 }}>{call.name || 'Customer'} <span style={{ fontWeight: 500, opacity: 0.6, fontSize: 13 }}>…{call.last4}</span></div>
        <div style={{ marginTop: 4, fontSize: 14, color: voice.status === 'in-call' ? '#16a34a' : '#475569' }}>
          {voice.status === 'in-call' ? `Connected · ${mmss(voice.seconds)}` : voice.status === 'ringing' ? 'Ringing…' : voice.status === 'connecting' ? 'Connecting…' : 'Call ended — save the disposition'}
        </div>
        {live && (
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button onClick={() => voice.toggleMute()} style={S.btn}>{voice.muted ? 'Unmute' : 'Mute'}</button>
            <button onClick={() => voice.hangUp()} style={{ ...S.btn, background: '#dc2626', color: '#fff', borderColor: '#dc2626' }}>Hang up</button>
          </div>
        )}
        {voice.error && <div style={S.error}>{voice.error}</div>}
      </div>
    )
    return (
      <div className="csr-wrap" style={{ ...S.wrap, maxWidth: modern ? 1760 : 1440 }}>{CSS}
        <StatusBar {...{ d, look, since, dayLen, loggedIn, busy, act, accent, modern }} onMakeCall={phase === 'idle' && d.manual && d.can_dial !== false && !d.inbound_only ? startManual : null} />
        {callRow(modern, <>
          <CallScreen script={call.script} ctx={{ first_name: (call.name || '').split(' ')[0] || '', customer_name: call.name || '', brand: call.brand || '' }}
            context={[{ label: 'Calling', value: `${call.name || 'Customer'} · …${call.last4}` }, { label: 'Brand', value: call.brand }]}
            contact={null} contactNote="You typed this number." callBar={callBar}
            dispositions={call.dispositions || []} canSave={phase === 'dispo'} onSave={saveDispo} saving={saving} error={saveErr} pauseAfter={pauseAfter} onPauseAfter={setPauseAfter}
            saveHint="pick now, save when the call ends" />
        </>)}
      </div>
    )
  }

  // ---------- home (12/9 phone v2): status bar, the next call, today's four numbers ----------
  const t = d.today || {}
  // 12/17 (Becky): new portals are inbound-first — the call screen opens for any call, no outbound campaign needed
  const onCall = loggedIn && (modern || (d.queue_campaigns || 0) > 0) && (docked || ['connecting', 'ringing', 'in-call', 'ended'].includes(voice?.status))
  const tiles = [
    ['Calls today', (t.inbound || 0) + (t.outbound || 0)],
    modern ? ['Avg handle', (() => { const n = (t.inbound || 0) + (t.outbound || 0); return n ? mmss(Math.round(((t.talk_secs || 0) + (t.inbound_talk || 0)) / n)) : '—' })()] : ['Booked', booked],
    ['Talk time', hhmm((t.talk_secs || 0) + (t.inbound_talk || 0))],
    ['Logged in', hhmm(dayLen)],
  ]
  return (
    <div className="csr-wrap" style={{ ...S.wrap, maxWidth: modern ? 1760 : onCall ? 1440 : S.wrap.maxWidth }}>{CSS}
      <StatusBar {...{ d, look, since, dayLen, loggedIn, busy, act, accent, modern }} onMakeCall={phase === 'idle' && d.manual && d.can_dial !== false && !d.inbound_only ? startManual : null} />
      {err && <div style={{ ...S.error, marginTop: 10 }}>{err}</div>}
      {/* 12/15 (Becky): people with an extension (GM, sales, techs, billing) — status, where calls ring, call a customer, voicemail */}
      {!modern && <ExtensionCard accent={accent} />}
      {loggedIn && <ScreenRecording />}
      {resume && (
        <div role="status" style={{ ...S.card, marginTop: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', borderColor: 'rgba(180,83,9,0.45)', background: 'light-dark(#fff7ed, #2a1d10)' }}>
          <span style={{ flex: 1, minWidth: 220 }}><b>Your {resume.at ? tme(resume.at) : 'last'} call{resume.name ? ` with ${resume.name}` : ''} (…{resume.last4}) still needs a disposition.</b></span>
          <button onClick={() => openDispo(resume.attempt_id)} style={{ ...S.btn, background: '#b45309', color: '#fff', borderColor: '#b45309', fontWeight: 700 }}>Disposition it</button>
        </div>
      )}

      {!loggedIn ? (
        <div style={{ ...S.center, marginTop: 40 }}>
          <div style={{ ...S.card, textAlign: 'center', padding: '40px 20px' }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: accent }}>Good to see you{d.me?.name ? `, ${d.me.name.split(' ')[0]}` : ''}.</div>
            <p style={{ color: 'light-dark(#475569, #b3c1c7)', margin: '8px 0 20px', fontSize: 15 }}>Log in for the day when you're at your desk with your headset on. Calls come to you on their own.</p>
            <button disabled={busy} onClick={() => act('csr_day_start')} style={{ ...S.big, background: accent }}>Log in for the day</button>
            <p style={{ fontSize: 12.5, color: 'light-dark(#64748b, #9fb4bb)', marginTop: 14 }}>Your browser will ask to use the microphone the first time.</p>
          </div>
        </div>
      ) : onCall ? (
        callRow(modern, <Dialer embedded inboundOnly={modern} />)
      ) : (
        <div style={{ marginTop: 20, display: 'grid', gap: 16 }}>
          {(d.queue_campaigns || 0) > 0 ? <Dialer embedded inboundOnly={modern} /> : null}
          {modern ? <AgentHome clientId={clientId} status={st} registered={!!voice?.registered} meName={d.me?.name} /> : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'stretch' }}>
            {(d.queue_campaigns || 0) > 0 ? null : (
              <div style={{ ...S.card, flex: '2 1 520px', minHeight: 240, alignItems: 'center', justifyContent: 'center', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={S.eyebrow}>Next call</div>
                <span aria-hidden="true" style={{ width: 64, height: 64, borderRadius: 999, display: 'grid', placeItems: 'center', background: st === 'ready' ? 'light-dark(#E3F4EC, #133920)' : 'light-dark(#f1f5f9, #1b2327)', boxShadow: st === 'ready' ? '0 0 0 10px rgba(31,157,99,.10), 0 0 0 22px rgba(31,157,99,.05)' : 'none' }}>
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={st === 'ready' ? '#1F9D63' : '#94a3b8'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg>
                </span>
                <div style={{ fontSize: 24, fontWeight: 800 }}>{st === 'ready' ? (voice?.registered ? 'Waiting for your next call…' : 'Connecting your phone…') : "You're not Ready"}</div>
                <div style={{ fontSize: 15, color: 'light-dark(#245866, #b3c1c7)' }}>{st === 'ready' ? 'Calls connect here on their own.' : 'Click Ready at the top to start taking calls.'}</div>
              </div>
            )}
            <div style={{ ...S.card, flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={S.eyebrow}>Today</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                {tiles.map(([l, v]) => (
                  <div key={l} style={{ background: 'light-dark(#f4f7f8, #1b2327)', borderRadius: 10, padding: '12px 14px' }}>
                    <div style={{ fontSize: 12.5, color: 'light-dark(#245866, #9fb4bb)' }}>{l}</div>
                    <div style={{ fontSize: 26, fontWeight: 800 }}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>)}
          {d.manual && d.can_dial !== false && !d.inbound_only && (
            <div style={{ ...S.card, display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
              <div style={{ flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={S.eyebrow}>Make a call</div>
                <div style={{ fontSize: 12.5, color: 'light-dark(#56605B, #9fb4bb)' }}>Works while you're Not ready. If you're Ready, calling puts you on Not ready · Outbound call so nothing else rings, and you go back to Ready after the disposition.</div>
                <label style={S.lbl}>Phone number
                  <input id="csr-dial-num" style={{ ...S.input, fontSize: 20, fontWeight: 700, letterSpacing: '.02em' }} inputMode="tel" value={num} onChange={e => setNum(e.target.value)} placeholder="(555) 555-0100" />
                </label>
                <label style={S.lbl}>Customer name (optional)
                  <input style={S.input} value={name} onChange={e => setName(e.target.value)} />
                </label>
                <button disabled={busy || String(num).replace(/\D/g, '').length < 10} onClick={dial} style={{ ...S.btn, minHeight: 48, background: '#1F9D63', borderColor: '#1F9D63', color: '#fff', fontWeight: 700, fontSize: 15 }}>Call</button>
              </div>
              <div style={{ flex: '0 1 240px', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map(k => (
                  <button key={k} type="button" onClick={() => setNum(v => (v + k).slice(0, 20))} style={{ ...S.btn, minHeight: 52, fontSize: 20, fontWeight: 700, background: 'light-dark(#f4f7f8, #1b2327)', borderColor: 'transparent' }}>{k}</button>
                ))}
                <button type="button" onClick={() => setNum(v => v.slice(0, -1))} style={{ ...S.btn, gridColumn: '1 / -1', minHeight: 40 }}>⌫ Delete</button>
              </div>
            </div>
          )}
          {d.inbound_only && <div style={{ fontSize: 13, color: 'light-dark(#56605B, #9fb4bb)', textAlign: 'center' }}>Your manager has you on incoming calls only right now.</div>}
          {!modern && <CardExport />}
        </div>
      )}
    </div>
  )
}

// 12/9 phone v2: on a call, the call screen and the live call panel sit side by side on the page (no overlay)
function callRow(modern, main) {
  if (modern) return <CxConsole main={main} />
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start', marginTop: 12 }}>
      <div style={{ flex: '999 1 560px', minWidth: 0 }}>{main}</div>
      <div className="csr-cxcol" style={{ flex: '1 1 420px', minWidth: 300, maxWidth: 520 }}><CxCallPanel inline /><div id="csr-dispo-slot" style={{ marginTop: 12 }} /></div>
    </div>
  )
}
const CSS = <style>{'.csr-cxcol:empty{display:none} body.csr-phone.cx-docked .cs-root{padding-right:0 !important} body.csr-phone .sp-fab{display:none !important}'}</style>

function StatusBar({ d, look, since, dayLen, loggedIn, busy, act, accent, onMakeCall = null, modern = false }) {
  const onCallNow = look.label === STATE_LOOK.on_call.label  // 12/11: no Ready button in the middle of a call
  const reasons = (d.reason_codes || []).map(r => r?.name).filter(Boolean)
  const reasonList = reasons.length ? reasons : REASONS
  const [reason, setReason] = useState(reasonList[0])
  const st = d.status?.state || 'offline'
  const brands = modern ? (d.client_name ? [d.client_name] : []) : [...new Set((d.lines || []).map(l => String(l.name || '').split(/\s+[—·-]\s+/)[0]).filter(Boolean))]
  // 12/11 restyle (Becky): the films' look — page title, a status pill and plain buttons. Same controls as before.
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 800, letterSpacing: '-.02em' }}>My phone</h1>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 13px', borderRadius: 999, fontWeight: 700, fontSize: 13, background: look.bg, color: look.color }}>
          <span style={{ width: 8, height: 8, borderRadius: 999, background: look.color }} />
          {look.label}{st === 'not_ready' && d.status?.reason ? ` · ${d.status.reason}` : ''}{loggedIn ? ` · ${since >= 3600 ? hhmm(since) : mmss(since)}` : ''}
        </span>
        <span style={{ fontSize: 14, color: 'light-dark(#245866, #9fb4bb)' }}>{d.me?.name || ''}{brands.length ? ` · ${brands.join(', ')}` : d.me?.brand ? ` · ${d.me.brand}` : ''}</span>
      </div>
      {loggedIn && modern && <StateSwitch {...{ st, reasonList, busy, act, onCallNow, onMakeCall }} />}
      {loggedIn && !modern && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {onMakeCall && !onCallNow && <button disabled={busy} onClick={onMakeCall} title="Stops new calls ringing to you while you dial" style={{ ...S.btn, minHeight: 44, fontWeight: 700 }}>Make a call</button>}
          {st !== 'ready' && !onCallNow && <button disabled={busy} onClick={() => act('csr_set_status', { p_state: 'ready' })} style={{ ...S.btn, minHeight: 44, background: '#1F9D63', borderColor: '#1F9D63', color: '#fff', fontWeight: 700, padding: '0 20px' }}>Ready</button>}
          {st === 'ready' && (<>
            <label style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }} htmlFor="csr-break">Reason</label>
            <select id="csr-break" value={reason} onChange={e => setReason(e.target.value)} style={{ ...S.btn, minHeight: 44, paddingRight: 8 }}>{reasonList.map(r => <option key={r}>{r}</option>)}</select>
            <button disabled={busy} onClick={() => act('csr_set_status', { p_state: 'not_ready', p_reason: reason })} style={{ ...S.btn, minHeight: 44 }}>Take a break</button>
          </>)}
          <button disabled={busy} onClick={() => { if (window.confirm('Log out for the day? Calls will stop coming to you.')) act('csr_day_end') }} style={{ ...S.btn, minHeight: 44, border: '1px solid transparent', background: 'transparent', color: 'light-dark(#245866, #9fb4bb)' }}>Log out</button>
        </div>
      )}
    </div>
  )
}
// 12/17 (Becky: "I've dialed 3 people before I can figure out how to go not ready"): one clear switch —
// Ready | Not ready, and Not ready opens the reasons right there.
function StateSwitch({ st, reasonList, busy, act, onCallNow, onMakeCall }) {
  const [menu, setMenu] = useState(false)
  const seg = (on, bg) => ({ minHeight: 44, padding: '0 18px', fontWeight: 800, fontSize: 14.5, border: 0, cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit',
    background: on ? bg : 'transparent', color: on ? '#fff' : 'inherit' })
  const nr = st === 'not_ready'
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', position: 'relative' }}>
      <div role="group" aria-label="My status" style={{ display: 'inline-flex', borderRadius: 12, overflow: 'hidden', border: '1px solid light-dark(#cbd5e1, #2a3439)' }}>
        <button disabled={busy || st === 'ready' || onCallNow} onClick={() => act('csr_set_status', { p_state: 'ready' })} style={seg(st === 'ready' || onCallNow, onCallNow ? '#0e7490' : '#1F9D63')}>
          {onCallNow ? '● On a call' : '● Ready'}</button>
        <button disabled={busy || onCallNow} aria-haspopup="menu" aria-expanded={menu} title={onCallNow ? 'Use “Go Not ready after this call” next to the disposition' : 'Pick a reason'} onClick={() => setMenu(m => !m)} style={seg(nr, '#b45309')}>⏸ Not ready ▾</button>
      </div>
      {menu && (
        <div role="menu" style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 50, minWidth: 240, background: 'light-dark(#fff, #11191d)', border: '1px solid light-dark(#e2e8f0, #2a3439)', borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,.18)', padding: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.7, padding: '6px 10px' }}>Why are you stepping away?</div>
          {reasonList.map(r => (
            <button key={r} role="menuitem" disabled={busy} onClick={() => { setMenu(false); act('csr_set_status', { p_state: 'not_ready', p_reason: r }) }}
              style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, background: 'none', color: 'inherit', padding: '10px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 14.5, fontFamily: 'inherit' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'light-dark(#f1f5f9, #1b2327)' }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>{r}</button>
          ))}
        </div>
      )}
      {onMakeCall && !onCallNow && <button disabled={busy} onClick={onMakeCall} title="Stops new calls ringing to you while you dial" style={{ ...S.btn, minHeight: 44, fontWeight: 700 }}>Make a call</button>}
      <button disabled={busy} onClick={() => { if (window.confirm('Log out for the day? Calls will stop coming to you.')) act('csr_day_end') }} style={{ ...S.btn, minHeight: 44, border: '1px solid transparent', background: 'transparent', color: 'light-dark(#245866, #9fb4bb)' }}>Log out</button>
    </div>
  )
}
function Stat({ label, value }) { return <div><div style={{ fontSize: 22, fontWeight: 800 }}>{value}</div><div style={{ fontSize: 12, color: 'light-dark(#64748b, #9fb4bb)' }}>{label}</div></div> }

const TASK_KIND = { ai_csr: 'AI CSR message', billing: 'Billing / collections', phone_callback: 'Queue callback', abandoned: 'Hung up waiting', csr_callback: 'Your callback', s2l: 'Speed to lead', manual: 'Task' }
function MyTasks({ onCall }) {
  const [d, setD] = useState(null)
  const [close, setClose] = useState(null) // { id, st }
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [hist, setHist] = useState({}) // Speed to Lead tasks: task id → the AI's calls on that lead (or 'loading')
  const [ai, setAi] = useState(null)   // task id with the "Send back to the AI" choices open
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('csr_tasks_mine')
    if (error) { setErr(error.message); return }
    setErr(''); setD(data)
  }, [])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  const save = async (id, st, outcome) => {
    setBusy(true)
    const { error } = await supabase.rpc('csr_task_set', { p_id: id, p_status: st, p_outcome: outcome || null })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setClose(null); setOut(''); load()
  }
  const toggleHist = async (id) => {
    if (hist[id] && hist[id] !== 'loading') { setHist(h => { const n = { ...h }; delete n[id]; return n }); return }
    setHist(h => ({ ...h, [id]: 'loading' }))
    const { data, error } = await supabase.rpc('csr_s2l_task_timeline', { p_task: id })
    setHist(h => ({ ...h, [id]: error ? { error: error.message } : (data || { error: 'No AI history for this task.' }) }))
  }
  const toAi = async (id, when) => {
    setBusy(true)
    const { error } = await supabase.rpc('csr_s2l_task_send_to_ai', { p_task: id, p_when: when })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setAi(null); load()
  }
  const tasks = d?.tasks || []
  if (!d || (!tasks.length && !err)) return null
  return (
    <div style={{ ...S.card, marginTop: 12 }}>
      <div style={{ ...S.h, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <span>My tasks ({tasks.length})</span>
        {d.counts?.overdue ? <span style={{ fontSize: 12.5, color: 'light-dark(#9a3412, #f0905a)' }}>{d.counts.overdue} overdue</span> : null}
      </div>
      {err && <div style={S.error}>{err}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {tasks.map(t => {
          const overdue = t.overdue
          return (
            <div key={t.id} style={{ border: '1px solid light-dark(#e2e8f0, #2a3439)', borderRadius: 10, padding: 12, borderColor: overdue ? 'light-dark(#fdba74, #7c3a12)' : undefined }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <b>{t.name || 'Unknown caller'}</b> {t.phone ? <span style={S.mut}>{fmtPhone(t.phone)}</span> : null}
                  <div style={S.mut}>{TASK_KIND[t.kind] || t.kind}{t.calls > 1 ? ` · ${t.calls} calls` : ''} · {overdue ? 'overdue' : 'due'} {new Date(t.due).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}{t.urgent ? ' · URGENT' : ''}</div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  {t.phone && <button style={S.btn} onClick={() => onCall(t.phone, t.name)}>Call</button>}
                  {t.status === 'open' && <button style={S.btn} disabled={busy} onClick={() => save(t.id, 'in_progress')}>Start</button>}
                  <button style={S.btn} onClick={() => { setClose({ id: t.id, st: 'done' }); setOut('') }}>Done</button>
                  <button style={S.btn} onClick={() => { setClose({ id: t.id, st: 'cant_reach' }); setOut('') }}>Can’t reach</button>
                </div>
              </div>
              {t.reason && <div style={{ marginTop: 6, fontWeight: 600, fontSize: 13.5 }}>{t.reason}</div>}
              {t.summary && <div style={{ ...S.mut, marginTop: 2 }}>{t.summary}</div>}
              {t.kind === 's2l' && (
                <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button style={{ ...S.btn, padding: '4px 10px', fontSize: 12.5 }} onClick={() => toggleHist(t.id)}>{hist[t.id] ? 'Hide AI calls' : 'AI calls so far'}</button>
                  {ai === t.id ? (<>
                    <span style={S.mut}>AI calls:</span>
                    {[['now', 'Now'], ['1h', 'In 1 hour'], ['tomorrow', 'Tomorrow morning']].map(([k, l]) => <button key={k} disabled={busy} style={{ ...S.btn, padding: '4px 10px', fontSize: 12.5 }} onClick={() => toAi(t.id, k)}>{l}</button>)}
                    <button style={{ ...S.btn, padding: '4px 10px', fontSize: 12.5 }} onClick={() => setAi(null)}>Cancel</button>
                  </>) : <button style={{ ...S.btn, padding: '4px 10px', fontSize: 12.5 }} onClick={() => setAi(t.id)}>Send back to the AI</button>}
                </div>
              )}
              {t.kind === 's2l' && hist[t.id] && <AiHistory h={hist[t.id]} />}
              {close?.id === t.id && (
                <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                  <label style={{ flex: '1 1 220px' }}><span style={{ position: 'absolute', left: -9999 }}>Outcome</span>
                    <input autoFocus style={{ ...S.input, marginTop: 0, fontSize: 13.5 }} value={out} onChange={e => setOut(e.target.value)} placeholder={close.st === 'done' ? 'What happened? e.g. booked Tue 9–12' : 'How many tries, and how?'} />
                  </label>
                  <button style={S.btn} disabled={busy || !out.trim()} onClick={() => save(t.id, close.st, out.trim())}>Save</button>
                  <button style={S.btn} onClick={() => setClose(null)}>Cancel</button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Speed to Lead task (Becky 11/25): what the AI already did, so the CSR never starts cold.
const AI_OUT = { booked: 'Booked', transferred: 'Live transfer', callback: 'Asked for a callback', question_answered: 'Question answered', voicemail: 'Voicemail left', no_answer: 'No answer', busy: 'Busy', not_interested: 'Not interested', wrong_number: 'Wrong number', do_not_call: 'Opted out', already_handled: 'Already handled', failed: 'Call didn’t go through', callback_to_csr: 'Callback handed to a CSR' }
const AI_KIND = { first: 'First AI call', retry: 'AI re-dial', callback: 'AI callback they asked for' }
const aiWhen = x => (x ? new Date(x).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '')
function AiHistory({ h }) {
  if (h === 'loading') return <div style={{ ...S.mut, marginTop: 6 }}>Loading the AI’s calls…</div>
  if (!h || h.error) return <div style={{ ...S.mut, marginTop: 6 }}>{(h && h.error) || 'No AI history for this task.'}</div>
  return (
    <div style={{ marginTop: 8, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={S.mut}>Request: {h.service}{h.message ? ` — ${h.message}` : ''}</div>
      {(h.calls || []).map(c => {
        const x = c.data || {}
        const extra = [x.callback_time && `wants a call ${x.callback_time}`, x.urgency && x.urgency !== 'unknown' && x.urgency, x.property_type && x.property_type !== 'unknown' && x.property_type].filter(Boolean).join(' · ')
        return (
          <div key={c.id} style={{ borderTop: '1px solid light-dark(#e2e8f0, #2a3439)', paddingTop: 6 }}>
            <b>{AI_KIND[c.kind] || `AI call ${c.attempt}`}</b> · {aiWhen(c.placed_at || c.scheduled_at)} · {c.status === 'scheduled' ? 'scheduled' : (AI_OUT[c.outcome] || c.outcome || c.status)}
            {extra && <div style={S.mut}>{extra}</div>}
            {c.summary && <div style={{ marginTop: 2 }}>{c.summary}</div>}
          </div>
        )
      })}
      {(h.dials || []).map((a, i) => <div key={i} style={{ borderTop: '1px solid light-dark(#e2e8f0, #2a3439)', paddingTop: 6 }}><b>{a.by || 'CSR'}</b> called · {aiWhen(a.at)} · {a.result}{a.notes ? <div style={S.mut}>{a.notes}</div> : null}</div>)}
    </div>
  )
}

const S = {
  center: { width: '100%', maxWidth: 760, marginLeft: 'auto', marginRight: 'auto' },
  eyebrow: { fontSize: 11, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'light-dark(#245866, #9fb4bb)' },
  wrap: { maxWidth: 1180, margin: '0 auto', padding: '24px 24px 8px' },
  card: { background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#dfe6e9, #2a3439)', borderRadius: 14, padding: 18, boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.05)' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12, marginTop: 12 },
  h: { fontSize: 11, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'light-dark(#245866, #9fb4bb)', marginBottom: 12 },
  mut: { fontSize: 12.5, color: 'light-dark(#64748b, #9fb4bb)', margin: 0 },
  lbl: { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'light-dark(#334155, #b3c1c7)', marginBottom: 8 },
  input: { display: 'block', width: '100%', marginTop: 4, padding: '9px 11px', border: '1px solid light-dark(#cbd5e1, #3a464c)', borderRadius: 9, fontSize: 15, fontFamily: 'inherit', boxSizing: 'border-box' },
  pad: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, margin: '6px 0 10px' },
  key: { padding: '10px 0', fontSize: 18, fontWeight: 700, borderRadius: 10, border: '1px solid light-dark(#e2e8f0, #2a3439)', background: 'light-dark(#f8fafc, #161d21)', cursor: 'pointer' },
  big: { padding: '0 24px', minHeight: 48, fontSize: 16, fontWeight: 800, color: '#fff', border: 'none', borderRadius: 12, cursor: 'pointer', fontFamily: 'inherit' },
  btn: { padding: '0 14px', minHeight: 40, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 13.5, fontWeight: 600, color: 'inherit', border: '1px solid light-dark(#dfe6e9, #3a464c)', borderRadius: 10, background: 'light-dark(#fff, #161d21)', cursor: 'pointer', fontFamily: 'inherit' },
  pill: { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '6px 12px', borderRadius: 999, fontWeight: 800, fontSize: 14 },
  dot: { width: 9, height: 9, borderRadius: 999, display: 'inline-block' },
  stats: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 },
  error: { color: 'light-dark(#b91c1c, #e86464)', background: 'light-dark(#fef2f2, #391313)', border: '1px solid light-dark(#fecaca, #642b2b)', borderRadius: 9, padding: '8px 10px', fontSize: 13 },
}
