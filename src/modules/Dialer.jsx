// ============================================================
//  Dialer (/dialer) — the agent workspace. One screen for every call:
//
//  • INBOUND: answering a call anywhere in Command Center opens it here with the
//    guided script for the menu option the caller picked (Inbound → Settings sets
//    which script each option uses), the caller's details, AI notes, past calls,
//    and the disposition. Saving the disposition puts you back to Ready.
//  • OUTBOUND: while you're Ready and no inbound call is waiting, the Dialer hands you
//    the next contact from your campaigns ("All my campaigns" or one you pick).
//    Preview → Call (or auto-dial after a countdown in progressive mode) → disposition.
//
//  One status for both: Ready / Not ready (reason) / Offline (components/AgentStatus).
//  Phone, email and address appear only once you're on the call (rpc call_contact_info,
//  logged). Everything that matters is enforced in the database:
//    dialer_next / dialer_disposition / dialer_save_fields — outbound
//    inbound_call_context / inbound_disposition            — inbound
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useVoice } from '../lib/voice'
import CallScreen, { prettyPhone, mergeText } from '../components/CallScreen'
import AgentStatus from '../components/AgentStatus'
import { usePageCfg, pbox } from '../lib/pageCfg'

const POLL_MS = 15000
const AUTO_POLL_MS = 4000
// Becky 11/25: CSRs don't choose outbound work. The next contact pops with who and why, and dials itself
// after this many seconds. Speed-to-lead (auto-dial) campaigns still dial right away.
// 11/30 (Becky): Cheney lists are set to dial immediately (0 seconds) with the script on screen as the call goes out.
const POP_SECS = 15   // auto-dial (speed-to-lead) campaigns look for new leads every 4s
// Auto-dial = progressive with a 0-second countdown: calls go out as soon as a lead is handed over.
const isAutoDial = c => !!c && c.mode === 'progressive' && Number(c.progressive_delay_sec) === 0
// 11/29 (Becky): the countdown before each call follows the campaign's setting (Cheney: 20 seconds); 15s if none
// Dialer setup (Admin settings › Configuration › Dialer) + boxes dialer.* — Brittney 12/7. Old permission system = today's page.
export const DIALER_DEF = { pop_secs: POP_SECS, show: { ai_notes: true, history: true, pause_after: true } }
let DCFG = DIALER_DEF   // set by <Dialer> from dialer_settings before its children render
const popSecs = c => (c && c.mode === 'progressive' && Number(c.progressive_delay_sec) > 0 ? Math.min(60, Number(c.progressive_delay_sec)) : (Number(DCFG.pop_secs) > 0 ? Number(DCFG.pop_secs) : POP_SECS))
const sleep = ms => new Promise(r => setTimeout(r, ms))
function mmss(s) { return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
function fmt(ts) { return ts ? new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '' }
const TYPE_LABEL = { team: 'Team member', applicant: 'Job applicant', campaign_contact: 'Campaign contact', unknown: 'New caller' }

// A campaign that only has the old plain-text script still gets a usable screen.
// 11/30 (Becky): one callback list holds missed calls, callbacks, not-booked follow-ups and AI CSR messages.
// A script can carry open_by_kind: the opening step for each kind, so the CSR reads the right first line.
function scriptFor(campaign, contact) {
  const cfg = campaign?.script_config
  if (cfg && Object.keys(cfg).length) {
    const open = cfg.open_by_kind?.[contact?.data?.kind]
    if (open && Array.isArray(cfg.steps) && cfg.steps.length) return { ...cfg, steps: [open, ...cfg.steps.slice(1)] }
    return cfg
  }
  return {
    eyebrow: campaign?.brand ? `Call script · ${campaign.brand}` : 'Call script', title: campaign?.name || 'Call',
    steps: [{ title: 'Script', blocks: campaign?.script ? [{ type: 'say', text: campaign.script }] : [{ type: 'note', text: 'No script yet — assign one on the Scripts page.' }] }],
  }
}

// embedded (Becky 11/20): inside the CSR phone, which has its own status bar — one status control, not two.
export default function Dialer({ embedded = false, inboundOnly = false } = {}) {
  const voice = useVoice()
  const [me, setMe] = useState({ name: '', first: '' })
  DCFG = usePageCfg('dialer_settings', DIALER_DEF)
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      const uid = data?.user?.id
      if (!uid) return
      const { data: p } = await supabase.from('profiles').select('full_name').eq('id', uid).maybeSingle()
      const name = p?.full_name || data.user.email || ''
      setMe({ name, first: name.split(' ')[0] })
    })
  }, [])

  if (!voice) return <div className="card">Calling isn't available for your login.</div>
  return (
    <div>
      {!embedded && <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div>
          <h1 className="page-title" style={{ marginBottom: 2 }}>Agent workspace</h1>
          <p className="page-sub" style={{ margin: 0 }}>Set yourself Ready — inbound calls ring you first, and the Dialer feeds you outbound contacts in between.</p>
        </div>
        <AgentStatus />
      </div>}
      {voice.inboundCall
        ? <InboundWork key={voice.inboundCall.id || voice.inboundCall.answeredAt} call={voice.inboundCall} me={me} />
        : inboundOnly ? null   // 12/17: new portals are inbound — no outbound campaign screen
        : pbox('dialer.outbound') ? <OutboundWork me={me} embedded={embedded} />
          : <div className="card"><div className="page-sub" style={{ margin: 0 }}>Inbound calls ring you here when you're Ready. Outbound calling isn't turned on for you.</div></div>}
    </div>
  )
}

// =====================================================================
//  INBOUND
// =====================================================================
function InboundWork({ call, me }) {
  const voice = useVoice()
  const [ctx, setCtx] = useState(null)
  const [err, setErr] = useState('')
  const [contact, setContact] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState('')
  const [talk, setTalk] = useState(0)
  const [pauseAfter, setPauseAfter] = useState(false)   // 12/15 (Becky): go Not ready before the disposition is saved

  useEffect(() => {
    if (!call.id) return
    let alive = true
    ;(async () => {
      for (let i = 0; i < 4 && alive; i++) {
        const { data, error } = await supabase.rpc('inbound_call_context', { p_call: call.id })
        if (!error && data) { setCtx(data); setErr(''); return }
        setErr(error?.message || 'Loading the call…')
        await sleep(1500)
      }
    })()
    return () => { alive = false }
  }, [call.id])

  // contact details once connected (answered_by can lag a second behind)
  useEffect(() => {
    if (!call.id || contact || !['in-call', 'ended'].includes(voice.status)) return
    let alive = true
    ;(async () => {
      for (let i = 0; i < 5 && alive && pbox('dialer.contact_info'); i++) {
        const { data, error } = await supabase.rpc('call_contact_info', { p_kind: 'inbound', p_ref: call.id })
        if (!error && data) { setContact(data); return }
        await sleep(1500)
      }
    })()
    return () => { alive = false }
  }, [call.id, voice.status, contact])

  useEffect(() => { if (voice.status === 'in-call') setTalk(voice.seconds) }, [voice.status, voice.seconds])

  const script = ctx?.script || null
  const f = ctx?.ai_fields || {}
  const known = ctx?.caller_name || (call.callerName || '').replace(/\s*\(.*\)$/, '') || ''
  // 11/25: the CSR can type the caller's name (saved on the call as soon as they leave the box)
  const [typed, setTyped] = useState(null)
  const [nameMsg, setNameMsg] = useState('')
  const name = (typed ?? known).trim() || ''
  async function saveName() {
    if (typed == null || typed.trim() === (known || '').trim()) return
    const { error } = await supabase.rpc('csr_set_caller_name', { p_call: call.id, p_name: typed })
    setNameMsg(error ? error.message : 'Saved')
    if (!error) setTimeout(() => setNameMsg(''), 2000)
  }
  const mctx = useMemo(() => ({
    first_name: name.split(' ')[0] || '', last_name: name.split(' ').slice(1).join(' '), customer_name: name,
    agent_name: me.name, agent_first: me.first, brand: ctx?.brand || 'Opsis CX',
    callback_number: script?.callback_number || '', menu_option: ctx?.menu_choice || call.queueLabel,
    reason: f.reason || '', company: f.company || '',
  }), [name, me, ctx, script, f.reason, f.company, call.queueLabel])

  const context = [
    { label: 'Who they are', value: TYPE_LABEL[ctx?.caller_type] || 'New caller' },
    ...(ctx?.lead_source ? [{ label: 'Lead source (CallRail)', value: [ctx.lead_source, ctx.lead_campaign, ctx.tracking_number ? prettyPhone(ctx.tracking_number) : ''].filter(Boolean).join(' · ') }] : []),
    { label: 'Menu option', value: ctx?.menu_choice || call.queueLabel },
    { label: 'Line', value: ctx?.line || call.lineName },
    { label: 'Agent', value: me.name },
    { label: 'Callback number — brand', value: script?.callback_number ? prettyPhone(script.callback_number) : '' },
  ]

  async function save({ code, notes, fields, callbackAt }) {
    setSaving(true); setSaveErr('')
    const [{ error }] = await Promise.all([
      supabase.rpc('inbound_disposition', { p_call: call.id, p_code: code, p_notes: notes || null, p_fields: fields || {}, p_callback_at: callbackAt }),
      typed != null ? supabase.rpc('csr_set_caller_name', { p_call: call.id, p_name: typed }) : Promise.resolve({}),
    ])
    setSaving(false)
    if (error) { setSaveErr(error.message); return false }
    if (pauseAfter) { await voice.setStatus('not_ready', 'Break'); voice.clearInbound() } else voice.clearInbound()
  }

  const live = voice.busy
  const callBar = (
    <div>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: '#d97706' }}>Inbound call</div>
      <label style={{ display: 'block', marginTop: 4 }}>
        <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.65 }}>Caller name{nameMsg ? ` · ${nameMsg}` : ''}</span>
        <input value={typed ?? known} onChange={e => setTyped(e.target.value)} onBlur={saveName}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          placeholder="Type the caller's name"
          style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 2, padding: '7px 10px', borderRadius: 8, border: '1px solid rgba(100,116,139,0.35)', background: 'transparent', color: 'inherit', fontSize: 17, fontWeight: 800, fontFamily: 'inherit' }} />
      </label>
      <div style={{ fontSize: 13, opacity: 0.7 }}>{[call.queueLabel, ctx?.after_hours ? 'after hours' : ''].filter(Boolean).join(' · ')}</div>
      <div style={{ marginTop: 8, fontWeight: 700, color: voice.status === 'in-call' ? '#16a34a' : 'inherit' }}>
        {voice.status === 'in-call' ? `On call · ${mmss(voice.seconds)}` : voice.status === 'connecting' ? 'Connecting…' : live ? 'Connecting…' : `Call ended${talk ? ` · talked ${mmss(talk)}` : ''} — save the disposition`}
      </div>
      {live && (
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <button onClick={voice.toggleMute} style={{ ...S.btn, flex: 1, background: voice.muted ? 'rgba(234,179,8,0.25)' : 'transparent' }}>{voice.muted ? 'Unmute' : 'Mute'}</button>
          <button onClick={voice.hangUp} style={{ ...S.btn, flex: 1, background: '#dc2626', borderColor: '#dc2626', color: '#fff' }}>Hang up</button>
        </div>
      )}
      {err && !ctx && <div style={{ ...S.small, marginTop: 8 }}>{err}</div>}
    </div>
  )

  const extra = (
    <>
      {DCFG.show.ai_notes !== false && (ctx?.ai_summary || f.callback_time || f.urgency) && (
        <div style={S.card}>
          <div style={S.cardTitle}>AI assistant notes</div>
          {ctx?.ai_summary && <div style={{ fontSize: 14 }}>{ctx.ai_summary}</div>}
          {f.callback_time && <div style={{ ...S.small, marginTop: 6 }}>Best time: {f.callback_time}</div>}
          {f.urgency && <div style={{ ...S.small, marginTop: 2 }}>Urgency: {f.urgency}</div>}
        </div>
      )}
      {DCFG.show.history !== false && (ctx?.history || []).length > 0 && (
        <div style={S.card}>
          <div style={S.cardTitle}>Earlier calls from this caller</div>
          {ctx.history.map((h, i) => (
            <div key={i} style={{ padding: '6px 0', borderTop: i ? '1px solid rgba(100,116,139,0.15)' : 'none', fontSize: 13 }}>
              <div style={{ fontWeight: 700 }}>{fmt(h.at)} · {h.menu || '—'}</div>
              <div style={{ opacity: 0.8 }}>{h.disposition || h.status}{h.summary ? ` — ${h.summary}` : ''}{h.notes ? ` — ${h.notes}` : ''}</div>
            </div>
          ))}
        </div>
      )}
    </>
  )

  if (!call.id) {
    return <div className="card">This call came in without its call record. Finish the call from the phone panel; a refresh of the inbound setup fixes it for the next call.
      <div style={{ marginTop: 10 }}><button style={S.btn} onClick={() => voice.clearInbound()}>Done</button></div></div>
  }

  return (
    <CallScreen
      script={script} ctx={mctx} context={context} contact={contact}
      contactNote="Shows once the call connects."
      callBar={callBar} extra={extra}
      dispositions={ctx?.dispositions || []}
      canSave={!live} saveHint="pick now, save after you hang up"
      onSave={save} saving={saving} error={saveErr}
      saveLabel={pauseAfter ? 'Save & go Not ready' : voice.agent.state === 'not_ready' ? 'Save' : 'Save & go Ready'}
      pauseAfter={pauseAfter} onPauseAfter={setPauseAfter}
      showVoicemail={false}
    />
  )
}

// =====================================================================
//  OUTBOUND
// =====================================================================
function OutboundWork({ me, embedded = false }) {
  const voice = useVoice()
  const [campaigns, setCampaigns] = useState(null)
  const sel = 'all'   // always every campaign I'm on, in the location's order (no picker)
  const [contact, setContact] = useState(null)        // dialer_next row + campaign_id
  const [phase, setPhase] = useState('idle')            // idle | preview | countdown | calling | dispo
  const [countdown, setCountdown] = useState(0)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState('')
  const [lastTalk, setLastTalk] = useState(0)
  const [info, setInfo] = useState(null)
  const callStarted = useRef(false)
  const wasReady = useRef(false)
  const busyFetch = useRef(false)
  // After-call work target (location's blending setting) + when wrap-up started
  const [wrapLimit, setWrapLimit] = useState(60)
  const [wrapStart, setWrapStart] = useState(null)
  const [, setTick] = useState(0)
  // 11/30 (Becky): "so hard to get into Not ready when calls are coming in" — tap during the call or wrap-up and
  // you go Not ready when you save, instead of the next call dialing; and a few seconds' breather after each save
  const [pauseAfter, setPauseAfter] = useState(false)
  const lastSave = useRef(0)

  const ready = voice.agent.state === 'ready'
  const campaign = (campaigns || []).find(c => c.id === (contact?.campaign_id || sel)) || null

  const loadCampaigns = useCallback(async () => {
    const { data, error } = await supabase.rpc('dialer_my_campaigns_v2')
    if (error) { setErr(error.message); setCampaigns([]); return }
    setCampaigns(data || [])
  }, [])
  useEffect(() => { loadCampaigns() }, [loadCampaigns])

  // Leaving the page hands back a contact we never called.
  const contactRef = useRef(null); const phaseRef = useRef('idle')
  useEffect(() => { contactRef.current = contact; phaseRef.current = phase }, [contact, phase])
  useEffect(() => () => {
    if (contactRef.current && ['preview', 'countdown', 'task'].includes(phaseRef.current)) supabase.rpc('dialer_skip', { p_queue: contactRef.current.queue_id })
  }, [])

  const fetchNext = useCallback(async () => {
    if (!campaigns?.length || busyFetch.current) return
    busyFetch.current = true
    setErr(''); setMsg('')
    try {
      // Blended (2026-11-10): the server picks the next contact across all my campaigns in the
      // location's chosen order (missed calls, speed to lead, callbacks, lifecycle, not booked…) and
      // holds outbound while a customer is waiting on one of my inbound lines.
      const { data: nx, error: nxErr } = await supabase.rpc('csr_dialer_next', sel === 'all' ? {} : { p_campaign: sel })
      if (nxErr) { setErr(nxErr.message); return }
      if (nx?.wrap_limit) setWrapLimit(Number(nx.wrap_limit))
      if (nx?.held) { setContact(null); setPhase('idle'); setMsg(nx.reason || 'Outbound is paused right now.'); return }
      const row = nx?.contact
      const c = row && campaigns.find(x => x.id === row.campaign_id)
      if (row && c) {
        setContact(row); setInfo(null); callStarted.current = false
        // 12/14 (Rob #46): a text or email step in a multi-step plan — the CSR sends it, nothing is dialed.
        if (row.channel === 'text' || row.channel === 'email') { setPhase('task'); return }
        // Progressive with a 0-second countdown = auto-dial: the call goes out the moment the
        // lead is handed over — no Call, Pause or Skip for the agent.
        setPhase('countdown'); setCountdown(Date.now() - lastSave.current < 30000 ? Math.max(10, isAutoDial(c) ? 0 : popSecs(c)) : (isAutoDial(c) ? 0 : popSecs(c)))  // 11/30 Becky: at least 10s between outbound calls
        return
      }
      setContact(null); setPhase('idle'); setMsg('No one to call right now. Checking again every few seconds…')
    } finally { busyFetch.current = false }
  }, [campaigns, sel])

  const free = !voice.incoming && !voice.inboundCall
  // Ready with nothing on screen → get work (now, then poll).
  useEffect(() => {
    if (!ready || contact || phase !== 'idle' || !free || !campaigns?.length) return
    fetchNext()
    const auto = campaigns.some(c => isAutoDial(c) && (sel === 'all' || c.id === sel))
    const t = setInterval(fetchNext, auto ? AUTO_POLL_MS : POLL_MS)
    return () => clearInterval(t)
  }, [ready, contact, phase, free, campaigns, fetchNext, sel])

  // Not ready (or an inbound call came in) while previewing → hand the contact back / pause.
  useEffect(() => {
    if (!contact) return
    if (!ready && ['preview', 'countdown', 'task'].includes(phase) && voice.agent.state !== 'on_call') {
      supabase.rpc('dialer_skip', { p_queue: contact.queue_id }); setContact(null); setPhase('idle')
    }
    if (voice.incoming && phase === 'countdown' && countdown < 3) setCountdown(3)
  }, [ready, voice.incoming, phase, contact, voice.agent.state]) // eslint-disable-line

  // Progressive countdown → auto-dial.
  useEffect(() => {
    if (phase !== 'countdown') return
    if (countdown <= 0) { placeCall(); return }
    const t = setTimeout(() => setCountdown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [phase, countdown]) // eslint-disable-line

  // Contact details once the call is placed (the attempt record must exist first).
  useEffect(() => {
    if (phase !== 'calling' || info || !contact || !['ringing', 'in-call'].includes(voice.status)) return
    let alive = true
    ;(async () => {
      for (let i = 0; i < 4 && alive && pbox('dialer.contact_info'); i++) {
        const { data, error } = await supabase.rpc('call_contact_info', { p_kind: 'queue', p_ref: contact.queue_id })
        if (!error && data) { setInfo(data); return }
        await sleep(1500)
      }
    })()
    return () => { alive = false }
  }, [phase, voice.status, info, contact])

  // Call finished → disposition.
  useEffect(() => {
    if (phase !== 'calling') return
    if (voice.status === 'in-call') setLastTalk(voice.seconds)
    if ((voice.status === 'ended' || voice.status === 'error') && callStarted.current) {
      setPhase('dispo'); setWrapStart(Date.now())
      supabase.rpc('dialer_set_state', { p_state: 'wrap', p_campaign: contact?.campaign_id || null })
    }
  }, [voice.status, voice.seconds, phase]) // eslint-disable-line
  // wrap-up clock ticks once a second while the disposition is open
  useEffect(() => { if (phase !== 'dispo') return; const t = setInterval(() => setTick(x => x + 1), 1000); return () => clearInterval(t) }, [phase])

  function placeCall() {
    if (!contact) return
    // An inbound call is ringing / on screen: hold the auto-dial and retry in a moment
    // instead of dropping the agent into a manual preview.
    if (voice.incoming || voice.inboundCall) {
      setPhase('countdown'); setCountdown(3); return
    }
    wasReady.current = wasReady.current || voice.agent.state === 'ready'
    callStarted.current = true
    setLastTalk(0)
    setPhase('calling')
    voice.callQueue(contact.queue_id, contact.contact_name || 'Customer')
  }
  async function skip() {
    if (!contact) return
    await supabase.rpc('dialer_skip', { p_queue: contact.queue_id })
    setContact(null); setPhase('idle'); voice.reset()
  }

  async function save({ code, notes, fields, callbackAt }) {
    if (!contact) return
    setSaving(true); setSaveErr('')
    let error = null
    // 12/15 (Becky: the disposition took a second): retry the "call record not in yet" case quickly, then clear the
    // screen right away; fields, status and the campaign list finish in the background
    for (let i = 0; i < 12; i++) {
      ;({ error } = await supabase.rpc('dialer_disposition', { p_queue: contact.queue_id, p_code: code, p_callback_at: callbackAt, p_notes: notes || null }))
      if (!error || !/Still finishing the call record/.test(error.message)) break
      await sleep(500)
    }
    if (error) { setSaving(false); setSaveErr(error.message); return false }
    const qid = contact.queue_id
    setSaving(false)
    voice.reset()
    setContact(null); setPhase('idle'); setInfo(null); setWrapStart(null); setMsg('Saved.')
    const back = wasReady.current && !pauseAfter && voice.agent.state !== 'not_ready'
    const reason = back ? null : (pauseAfter ? 'Break' : 'Other')
    wasReady.current = false; setPauseAfter(false); lastSave.current = Date.now()
    if (fields && Object.keys(fields).length) supabase.rpc('dialer_save_fields', { p_queue: qid, p_fields: fields }).then(() => {})
    voice.setStatus(back ? 'ready' : 'not_ready', reason).then(() => loadCampaigns())
  }

  if (campaigns === null) return <p className="page-sub">Loading…</p>

  if (!contact && embedded) {
    // 12/9 (Becky, phone v2): the Ready screen's "Next call" card, waiting for the next customer
    return (
      <div style={NC.card}>
        {err && <div style={S.error}>{err}</div>}
        <div style={NC.eyebrow}>Next call</div>
        {campaigns.length === 0 ? (
          <div style={{ fontSize: 16, marginTop: 14, color: 'light-dark(#56605B, #b3c1c7)' }}>
            {voice.agent.inbound_member ? "You're set up for incoming calls. They connect here on their own when you're Ready." : 'You are not on any calling lists yet. Your manager adds you.'}
          </div>
        ) : (
          <>
            <div style={{ fontSize: 26, fontWeight: 800, marginTop: 14 }}>{ready ? 'Finding your next customer…' : "You're not Ready"}</div>
            <div style={{ fontSize: 15, marginTop: 8, color: 'light-dark(#56605B, #b3c1c7)' }}>
              {ready ? (msg && !/^Saved/.test(msg) ? msg : 'Calls dial on their own. Incoming calls connect first.') : 'Click Ready at the top to start taking calls.'}
            </div>
          </>
        )}
      </div>
    )
  }

  if (!contact) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '40px 16px' }}>
        {err && <div style={S.error}>{err}</div>}
        {campaigns.length === 0 ? (
          <div className="page-sub" style={{ margin: 0 }}>
            You're not on any active calling campaigns. {voice.agent.inbound_member ? 'Set yourself Ready and inbound calls will ring you here.' : 'The Opsis CX Support team adds you on the Campaigns page.'}
          </div>
        ) : (
          <>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{ready ? 'Waiting for your next call…' : "You're not Ready"}</div>
            <div className="page-sub" style={{ margin: '6px 0 0' }}>
              {ready ? 'Calls come to you automatically.' : 'Set yourself Ready at the top to start taking calls.'}
            </div>
          </>
        )}
      </div>
    )
  }

  const script = scriptFor(campaign, contact)
  const d = contact.data || {}
  const first = (contact.contact_name || '').split(' ')[0] || ''
  const flat = Object.fromEntries(Object.entries(d).filter(([, v]) => v != null && typeof v !== 'object').map(([k, v]) => [k, String(v)]))
  const mctx = {
    ...flat, first_name: first, last_name: (contact.contact_name || '').split(' ').slice(1).join(' '), customer_name: contact.contact_name || '',
    agent_name: me.name, agent_first: me.first, brand: campaign?.brand || '',
    callback_number: script.callback_number || '', reason: contact.reason || d.service || d.message || '',
    lead_source: d.lead_source || d.source || '', company: d.company || '',
  }
  const context = [
    { label: 'Customer', value: contact.contact_name },
    { label: 'Agent', value: me.name },
    { label: 'Brand', value: campaign?.brand },
    { label: 'Lead source', value: mctx.lead_source },
    { label: 'What they asked about', value: mctx.reason },
    { label: 'Callback number — brand', value: script.callback_number ? prettyPhone(script.callback_number) : '' },
    { label: 'Their local time', value: contact.customer_local_time },
    { label: 'Attempt', value: String((contact.attempts || 0) + (['preview', 'countdown'].includes(phase) ? 1 : 0)) },
  ]

  if (phase === 'task') return <StepTask contact={contact} ctx={mctx} campaign={campaign}
    onDone={() => { lastSave.current = Date.now(); setContact(null); setPhase('idle') }} />

  if (embedded && ['preview', 'countdown'].includes(phase)) {
    const total = isAutoDial(campaign) ? 1 : popSecs(campaign)
    const pct = Math.max(0, Math.min(100, Math.round(100 * (1 - countdown / Math.max(1, total)))))
    return (
      <div style={NC.card}>
        <div style={NC.eyebrow}>Next call</div>
        <div style={NC.why}>{campaign?.name || 'Call back'}{contact.attempts ? ` · try ${(contact.attempts || 0) + 1}` : ''}</div>
        <h1 style={{ margin: '12px 0 0', fontSize: 34, lineHeight: 1.15 }}>{contact.contact_name || 'Customer'}</h1>
        <div style={{ fontSize: 18, marginTop: 6, color: 'light-dark(#56605B, #b3c1c7)' }}>{campaign?.brand || ''}{contact.location ? ` · ${contact.location}` : ''}{contact.customer_local_time ? ` · their time ${contact.customer_local_time}` : ''}</div>
        {contact.best && <BestWhy best={contact.best} big />}
        {mctx.reason && <div style={{ fontSize: 16, marginTop: 14 }}>{mctx.reason}</div>}
        <div style={{ marginTop: 24, fontSize: 22, fontWeight: 800, color: 'light-dark(#14302A, #9fd6bd)' }}>{countdown > 0 ? `Dialing in ${countdown}…` : 'Dialing…'}</div>
        <div style={{ height: 6, background: 'light-dark(#EEEAE2, #2a3439)', borderRadius: 99, margin: '10px auto 0', maxWidth: 360 }}><div style={{ width: `${pct}%`, height: 6, background: '#2F7D5B', borderRadius: 99, transition: 'width 1s linear' }} /></div>
        <button onClick={async () => { const q = contact?.queue_id; setContact(null); setPhase('idle'); if (q) await supabase.rpc('dialer_skip', { p_queue: q }); await voice.setStatus('not_ready', 'Break') }}
          style={{ marginTop: 18, background: 'transparent', color: 'inherit', border: '1px solid light-dark(#D6D1C6, #3a464c)', borderRadius: 10, padding: '0 18px', minHeight: 44, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>Pause auto-dial</button>
      </div>
    )
  }

  const notReadyBtn = DCFG.show.pause_after === false ? null : (
    <button onClick={() => setPauseAfter(v => !v)} aria-pressed={pauseAfter} title="No next call: you go Not ready when you save this call"
      style={{ ...S.btn, width: '100%', fontWeight: 700, borderColor: '#b45309', background: pauseAfter ? 'light-dark(#fef3c7, #393213)' : 'transparent', color: 'light-dark(#b45309, #e07524)' }}>
      {pauseAfter ? '✓ Going Not ready after this call (tap to undo)' : 'Not ready after this call'}
    </button>
  )
  const callBar = (
    <div>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'light-dark(#0e7490, #1da4c9)' }}>{phase === 'countdown' ? 'Next call' : campaign?.name}</div>
      <div style={{ fontSize: 19, fontWeight: 800, marginTop: 2 }}>{contact.contact_name || 'Unknown name'}</div>
      <div style={{ fontSize: 14, marginTop: 4 }}><b>Why:</b> {mctx.reason || campaign?.name || 'Follow-up call'}{campaign?.brand ? ` · ${campaign.brand}` : ''}</div>
      <div style={S.small}>{info?.phone ? prettyPhone(info.phone) : `Phone ending ${contact.phone_last4}`} · their time {contact.customer_local_time}</div>
      {contact.dial_no && <div style={{ marginTop: 6, display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'light-dark(#E6F0EA, #222c31)', color: 'light-dark(#14532d, #2db964)' }}>Dial {contact.dial_no} of {contact.dial_total}</span>
        <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: contact.voicemail === 'none' ? '#F3F4F6' : '#FEF3C7', color: contact.voicemail === 'none' ? '#374151' : '#92400E' }}>
          {contact.voicemail === 'leave' ? 'Leave a voicemail' : contact.voicemail === 'final' ? 'Leave the final voicemail' : 'No voicemail — hang up'}</span>
      </div>}
      {contact.best && <BestWhy best={contact.best} />}
      {contact.last_disposition && <div style={{ ...S.small, marginTop: 2 }}>Last result: {(campaign?.dispositions || []).find(x => x.code === contact.last_disposition)?.label || contact.last_disposition}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
        {['preview', 'countdown'].includes(phase) && (
          <>
            <div style={{ width: '100%', fontWeight: 800, fontSize: 15, color: 'light-dark(#15803d, #2db964)' }}>📞 {countdown > 0 ? `Dialing in ${countdown}…` : 'Dialing…'}</div>
            <button onClick={async () => { const q = contact?.queue_id; setContact(null); setPhase('idle'); if (q) await supabase.rpc('dialer_skip', { p_queue: q }); await voice.setStatus('not_ready', 'Break') }}
              style={{ ...S.btn, flex: 1, fontWeight: 700, borderColor: '#b45309', color: 'light-dark(#b45309, #e07524)' }}>Stop — go Not ready</button>
          </>
        )}
        {phase === 'calling' && <>
          <div style={{ width: '100%', fontWeight: 700, color: voice.status === 'in-call' ? '#16a34a' : 'inherit' }}>
            {voice.status === 'connecting' ? 'Connecting…' : voice.status === 'ringing' ? 'Ringing…' : voice.status === 'in-call' ? `On call · ${mmss(voice.seconds)}` : 'Ending…'}
          </div>
          <button onClick={voice.toggleMute} disabled={voice.status !== 'in-call'} style={{ ...S.btn, flex: 1, background: voice.muted ? 'rgba(234,179,8,0.25)' : 'transparent' }}>{voice.muted ? 'Unmute' : 'Mute'}</button>
          <button onClick={voice.hangUp} style={{ ...S.btn, flex: 1, background: '#dc2626', borderColor: '#dc2626', color: '#fff' }}>Hang up</button>
          {notReadyBtn}
        </>}
        {phase === 'dispo' && <>
          <div style={{ width: '100%', fontWeight: 700 }}>Call ended{lastTalk ? ` · talked ${mmss(lastTalk)}` : ''}</div>
          {wrapStart && (() => { const w = Math.floor((Date.now() - wrapStart) / 1000), over = w > wrapLimit; return (
            <div style={{ width: '100%', fontSize: 13, fontWeight: 700, color: over ? 'light-dark(#b91c1c, #e86464)' : 'light-dark(#475569, #b3c1c7)' }}>
              Wrap-up {mmss(w)} / {mmss(wrapLimit)}{over ? ' — over your wrap-up time, save the disposition' : ''}
            </div>) })()}
          {voice.status === 'error' && voice.error && <div style={{ ...S.small, width: '100%' }}>{voice.error}</div>}
          <button onClick={placeCall} style={{ ...S.btn, flex: 1 }} title="Call again (e.g. dropped call) — counts as another attempt">Redial</button>
          {voice.status === 'error' && <button onClick={() => { voice.reset(); skip() }} style={{ ...S.btn, flex: 1 }} title="The call never went through — put this contact back in the queue">Skip</button>}
          {notReadyBtn}
        </>}
      </div>
    </div>
  )

  return (
    <CallScreen
      key={contact.queue_id}
      script={script} ctx={mctx} context={context} contact={info}
      contactNote="Shows once you place the call."
      callBar={callBar}
      dispositions={campaign?.dispositions || []}
      canSave={phase === 'dispo'} saveHint={phase === 'dispo' ? '' : 'pick now, save after the call'}
      onSave={save} saving={saving} error={saveErr}
      saveLabel={pauseAfter ? 'Save & go Not ready' : wasReady.current || ready ? 'Save & next' : 'Save'}
      pauseAfter={pauseAfter} onPauseAfter={setPauseAfter}
      showVoicemail
    />
  )
}

// 12/9 phone v2: the Ready screen's next-call card
const NC = {
  card: { background: 'var(--card, #fff)', border: '1px solid light-dark(#E2DDD2, #2a3439)', borderRadius: 18, padding: '32px 24px', textAlign: 'center' },
  eyebrow: { fontSize: 13, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'light-dark(#56605B, #b3c1c7)' },
  why: { display: 'inline-block', marginTop: 14, background: 'light-dark(#FBEBE3, #3a2418)', color: 'light-dark(#8A3414, #f0a57e)', borderRadius: 8, padding: '4px 12px', fontWeight: 700, fontSize: 14 },
}

const S = {
  card: { padding: 18, borderRadius: 14, border: '1px solid light-dark(#dfe6e9, #2a3439)', background: 'var(--card, #fff)', boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.05)' },
  cardTitle: { fontSize: 11, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'light-dark(#245866, #9fb4bb)', marginBottom: 10 },
  select: { padding: '0 10px', minHeight: 40, borderRadius: 10, border: '1px solid light-dark(#dfe6e9, #3a464c)', background: 'transparent', color: 'inherit', fontSize: 14, maxWidth: 360, fontFamily: 'inherit' },
  btn: { padding: '0 14px', minHeight: 40, borderRadius: 10, border: '1px solid light-dark(#dfe6e9, #3a464c)', background: 'light-dark(#fff, transparent)', color: 'inherit', fontWeight: 600, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit' },
  callBtn: { padding: '0 18px', minHeight: 44, borderRadius: 10, border: 'none', background: '#1F9D63', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' },
  small: { fontSize: 12.5, opacity: 0.7 },
  error: { marginBottom: 12, padding: '10px 12px', background: 'rgba(220,38,38,0.1)', border: '1px solid rgba(220,38,38,0.35)', color: '#b91c1c', borderRadius: 10, fontSize: 13.5 },
}

// 12/14 (Rob's #22, next-best-contact): why this contact was picked + call or text. Score comes from csr_dialer_next
// (contact.best); no AI model, just the campaign's own history. Text = do it in SalesMsg (no SMS from here).
function BestWhy({ best, big }) {
  if (!best) return null
  const text = best.channel === 'text'
  return (
    <div style={{ marginTop: big ? 14 : 8, textAlign: big ? 'center' : 'left' }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: big ? 'center' : 'flex-start', alignItems: 'center' }}>
        <span title="Priority: lead age, job value, tries so far and answer rates by hour" style={{ fontSize: 12, fontWeight: 800, padding: '3px 9px', borderRadius: 999, background: 'light-dark(#D7F2E3, #16352a)', color: 'light-dark(#14532D, #8fdcae)' }}>Priority {best.score}</span>
        {(best.reasons || []).map(r => <span key={r} style={{ fontSize: 12, padding: '3px 9px', borderRadius: 999, background: 'light-dark(#E1F3FA, #0f2a33)', color: 'light-dark(#05465A, #9fd3e4)' }}>{r}</span>)}
      </div>
      {text && <div style={{ marginTop: 8, fontSize: 13.5, padding: '8px 12px', borderRadius: 10, background: 'light-dark(#FFF6E5, #362a12)', color: 'light-dark(#7a4b00, #f0c27a)', display: 'inline-block' }}>
        💬 <b>Best way: text them in SalesMsg</b>, then call again {String(best.best_time || 'tomorrow').toLowerCase()}.</div>}
    </div>
  )
}

// 12/14 (Rob #46): one text or email step of a multi-step campaign. Texts are sent in SalesMsg and emails from
// HubSpot by the CSR for now; this screen gives them the wording and the number/email, then records what happened.
function StepTask({ contact, ctx, campaign, onDone }) {
  const text = contact.channel === 'text'
  const [info, setInfo] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const body = mergeText(contact.step_text || '', ctx)
  const subject = mergeText(contact.step_subject || '', ctx)
  useEffect(() => { let on = true
    supabase.rpc('call_contact_info', { p_kind: 'queue', p_ref: contact.queue_id }).then(({ data, error }) => { if (!on) return; if (error) setErr(error.message); else setInfo(data) })
    return () => { on = false } }, [contact.queue_id])
  const copy = (v, k) => { try { navigator.clipboard.writeText(v); setCopied(k); setTimeout(() => setCopied(''), 1500) } catch { /* ignore */ } }
  async function done(result) {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('dialer_step_done', { p_queue: contact.queue_id, p_result: result })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onDone()
  }
  const noEmail = !text && info && !info.email
  const box = { border: '1px solid rgba(100,116,139,0.3)', borderRadius: 10, padding: '10px 12px', whiteSpace: 'pre-wrap', fontSize: 14.5, lineHeight: 1.45 }
  const btn = { padding: '9px 14px', borderRadius: 10, border: '1px solid rgba(100,116,139,0.35)', background: 'transparent', color: 'inherit', fontWeight: 700, cursor: 'pointer' }
  return (
    <div style={{ maxWidth: 640, margin: '0 auto', padding: 20, display: 'grid', gap: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'light-dark(#0e7490, #1da4c9)' }}>
        Step {contact.dial_no} of {contact.dial_total} · {campaign?.name}</div>
      <div style={{ fontSize: 22, fontWeight: 800 }}>{text ? '💬 Send a text' : '✉️ Send an email'} to {contact.contact_name || 'this customer'}</div>
      <div style={{ fontSize: 14, opacity: 0.8 }}>{text ? 'Send this from SalesMsg, then click Sent.' : 'Send this from HubSpot, then click Sent.'}{campaign?.brand ? ` · ${campaign.brand}` : ''}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 14 }}>
        <b>{text ? 'Mobile:' : 'Email:'}</b>
        {info ? <>{text ? prettyPhone(info.phone) : (info.email || 'No email on file')}
          {(text ? info.phone : info.email) && <button style={{ ...btn, padding: '4px 10px' }} onClick={() => copy(text ? info.phone : info.email, 'to')}>{copied === 'to' ? 'Copied' : 'Copy'}</button>}</> : <span style={{ opacity: 0.6 }}>Loading…</span>}
      </div>
      {!text && subject && <div style={{ fontSize: 14 }}><b>Subject:</b> {subject} <button style={{ ...btn, padding: '4px 10px' }} onClick={() => copy(subject, 'subj')}>{copied === 'subj' ? 'Copied' : 'Copy'}</button></div>}
      <div style={box}>{body || <span style={{ opacity: 0.6 }}>No wording set for this step. Write your own.</span>}</div>
      {body && <div><button style={btn} onClick={() => copy(body, 'body')}>{copied === 'body' ? 'Copied' : 'Copy message'}</button></div>}
      {err && <div style={{ color: '#b91c1c', fontSize: 13 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button disabled={busy || noEmail} onClick={() => done('sent')} style={{ ...btn, background: '#15803d', borderColor: '#15803d', color: '#fff', flex: 1 }}>Sent</button>
        <button disabled={busy} onClick={() => done('replied')} style={{ ...btn, flex: 1 }} title="They wrote back. The steps stop; keep the conversation going in SalesMsg or HubSpot.">They replied — stop steps</button>
        <button disabled={busy} onClick={() => done('skipped')} style={{ ...btn, flex: 1 }} title={noEmail ? 'No email on file' : 'Move on to the next step without sending'}>Skip this step</button>
      </div>
    </div>
  )
}
