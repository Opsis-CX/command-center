// ============================================================
// My phone page (AgentPhone, 11/25) shows the same live call full-page, so this floating panel hides while it's open.
export const PHONE_PAGE = { on: false }

//  CxCallPanel — the live call side panel for CX-engine calls (2026-11-13).
//  Rendered once by <Softphone/>, so it follows the CSR across pages.
//  Shows: caller + timer, call controls (hold, transfer warm/cold/conference/queue,
//  pause recording for card details, raise hand, end), AGENT ASSIST (next best action,
//  what to say, call-flow checklist, facts, alerts, booking likelihood, sentiment),
//  LIVE TRANSCRIPT, caller history (screen pop), and the AI wrap-up after the call.
//  11/28 (Becky): CALLER DETAILS fill themselves from the live call (cx-transcript v8 -> cx_call_details);
//  the CSR confirms (✓) or edits each one, then confirms once at the end. Every call's details go to the
//  Acumatica import file, booked or not. Edits are logged (cx_capture_edits) to see what the AI mishears.
//  Only appears for calls on lines / campaigns switched to the Advanced engine.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useVoice } from '../lib/voice'
import ScreenRecording from './ScreenRecording'
import { cxControl, cxAssistNow, cxWrapNow, cxAsk } from '../lib/cx'

const G = '#14302A'
const GT = 'light-dark(#14302A, #9fd6bd)'  // brand green for text/lines: lighter in dark mode
const mmss = s => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`
const ago = t => { const s = Math.round((Date.now() - new Date(t).getTime()) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString() }

// inline (Becky 12/9, phone v2): rendered inside the CSR Phone page as part of the call screen, not a fixed overlay
export default function CxCallPanel({ inline = false } = {}) {
  const voice = useVoice()
  const [mine, setMine] = useState(null)           // csr_cx_my_call
  const [iid, setIid] = useState(null)
  const [live, setLive] = useState(null)           // interaction + participants + assist
  const [lines, setLines] = useState([])           // transcript
  const [cust, setCust] = useState(null)
  const [open, setOpen] = useState(true)
  const [tab, setTab] = useState('details')
  const [details, setDetails] = useState(null)     // cx_call_details row { fields, doors, outcome, notes, finalized_at }
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [xfer, setXfer] = useState(false)
  // 12/16 (Becky): this agent's permissions on this call's account (Phone setup → Agents). null = no limits.
  const [perms, setPerms] = useState(null)
  useEffect(() => {
    if (!iid) { setPerms(null); return }
    let on = true
    supabase.rpc('cx_my_agent_perms', { p_interaction: iid }).then(({ data }) => { if (on) setPerms(data || null) })
    return () => { on = false }
  }, [iid])
  const [ended, setEnded] = useState(null)         // interaction id we show the wrap-up for
  const [, tick] = useState(0)
  const lastId = useRef(0)
  const trBox = useRef(null)
  // 11/25 live push (private Realtime channel cx:<call>): word-by-word transcript and streaming suggestions
  const [pushed, setPushed] = useState(null)        // latest full suggestion pushed by the server { id, payload }
  const [streaming, setStreaming] = useState(null)  // { next, say } while the suggestion is still being written
  const [partial, setPartial] = useState(null)      // { speaker, text } the sentence being spoken right now
  const [risk, setRisk] = useState(null)            // { kind, label, reason }
  const [rebuttal, setRebuttal] = useState(null)    // { q, a } popped the instant the caller says the trigger words
  const [askQ, setAskQ] = useState('')
  const [askA, setAskA] = useState(null)
  const [asking, setAsking] = useState(false)

  // 12/15 (Becky: "Corinne can't disposition her call"): the call screen's Save is the one disposition. When it
  // saves, the caller details here are confirmed and filed with that outcome, and this panel closes — no second box.
  const latest = useRef({})
  latest.current = { iid: ended || iid, details }
  useEffect(() => {
    const onSaved = async (e) => {
      const { iid: id, details: d } = latest.current
      if (!id) return
      const f = d?.fields || {}
      try {
        await Promise.all([
          ...DETAIL_ROWS.filter(([k]) => f[k]?.status === 'heard').map(([k]) => supabase.rpc('cx_details_set', { p_interaction: id, p_field: k, p_value: null, p_doors: null })),
          ...((d?.doors || []).some(x => x.status === 'heard') ? [supabase.rpc('cx_details_set', { p_interaction: id, p_field: null, p_value: null, p_doors: (d.doors || []).map(x => ({ ...x, status: 'confirmed' })) })] : []),
        ])
        if (!d?.finalized_at) await supabase.rpc('cx_details_finalize', { p_interaction: id, p_outcome: String(e?.detail?.label || 'Saved on the call screen'), p_notes: e?.detail?.notes || null })
      } catch { /* the disposition itself is already saved */ }
      setIid(null); setEnded(null); setLive(null)
    }
    window.addEventListener('cx-dispo-saved', onSaved)
    return () => window.removeEventListener('cx-dispo-saved', onSaved)
  }, [])

  // 1) find my active CX call
  const active = !!(voice && (voice.busy || voice.inboundCall || voice.incoming))
  useEffect(() => {
    if (!voice) return
    let alive = true
    const run = async () => {
      const { data } = await supabase.rpc('csr_cx_my_call')
      if (!alive) return
      setMine(data || null)
      if (data?.interaction_id && data.status === 'connected') {
        if (data.interaction_id !== iid) { setIid(data.interaction_id); setLines([]); lastId.current = 0; setLive(null); setCust(null); setEnded(null); setOpen(true); setTab('details'); setDetails(null); setPushed(null); setStreaming(null); setPartial(null); setRisk(null); setRebuttal(null); setAskA(null); setAskQ('') }
      }
    }
    run()
    const t = setInterval(run, active ? 2500 : 12000)
    return () => { alive = false; clearInterval(t) }
  }, [voice, active, iid])

  // 11/28 (Becky): reopen a past call from Call history (CSR phone page)
  useEffect(() => {
    const on = e => { const id = e.detail?.iid; if (!id) return; setIid(id); setLines([]); lastId.current = 0; setLive(null); setCust(null); setEnded(id); setOpen(true); setTab('wrap'); setDetails(null); setPushed(null); setStreaming(null); setPartial(null); setRisk(null); setRebuttal(null) }
    window.addEventListener('cx-open-call', on)
    return () => window.removeEventListener('cx-open-call', on)
  }, [])
  // 2) live feed for the call (and for a few minutes after, for the wrap-up)
  const load = useCallback(async () => {
    if (!iid) return
    const { data, error } = await supabase.rpc('csr_cx_live', { p_interaction: iid, p_after: lastId.current })
    if (error) { setErr(error.message); return }
    setErr('')
    setLive(data)
    const add = data?.transcript || []
    if (add.length) { lastId.current = Math.max(lastId.current, add[add.length - 1].id); setLines(l => { const have = new Set(l.map(x => x.id)); return [...l, ...add.filter(x => !have.has(x.id))].slice(-400) }) }
    if (data?.interaction?.pending?.at_risk) setRisk(r => r || data.interaction.pending.at_risk)
    const st = data?.interaction?.status
    if (st && ['ended', 'survey', 'callback', 'abandoned'].includes(st)) setEnded(iid)
  }, [iid])
  useEffect(() => {
    if (!iid) return
    load()
    const t = setInterval(load, ended ? 6000 : 2000)
    return () => clearInterval(t)
  }, [iid, load, ended])
  // 12/11 (Becky, Kellee test call): rebuttals are also saved with the call, so they pop from the 2s poll when the
  // live push channel doesn't get through
  const seenReb = useRef(0)
  useEffect(() => {
    const r = [...(live?.assist || [])].reverse().find(a => a.kind === 'rebuttal')
    if (!r || r.id <= seenReb.current) return
    seenReb.current = r.id
    if (r.at && Date.now() - new Date(r.at).getTime() > 60000) return
    setRebuttal(x => {
      if (x && x.q === r.payload?.q) return x
      window.dispatchEvent(new CustomEvent('cx-rebuttal', { detail: r.payload }))
      return { ...r.payload, at: Date.now() }
    })
  }, [live])
  useEffect(() => { if (!rebuttal) return; const t = setTimeout(() => setRebuttal(r => (r && r.at === rebuttal.at ? null : r)), 60000); return () => clearTimeout(t) }, [rebuttal])
  // live push channel
  useEffect(() => {
    if (!iid) return
    let ch = null, dead = false
    ;(async () => {
      try { const { data } = await supabase.auth.getSession(); if (data?.session?.access_token) await supabase.realtime.setAuth(data.session.access_token) } catch { /* older client: uses the session automatically */ }
      if (dead) return
      ch = supabase.channel(`cx:${iid}`, { config: { private: true } })
        .on('broadcast', { event: 'partial' }, ({ payload }) => setPartial(payload))
        .on('broadcast', { event: 'line' }, ({ payload }) => {
          setPartial(p => (p && p.speaker === payload.speaker ? null : p))
          if (payload?.id) { lastId.current = Math.max(lastId.current, payload.id); setLines(l => (l.some(x => x.id === payload.id) ? l : [...l, payload].slice(-400))) }
        })
        .on('broadcast', { event: 'assist_partial' }, ({ payload }) => setStreaming(payload))
        .on('broadcast', { event: 'assist' }, ({ payload }) => { setPushed(payload); setStreaming(null) })
        .on('broadcast', { event: 'at_risk' }, ({ payload }) => setRisk(payload))
        .on('broadcast', { event: 'rebuttal' }, ({ payload }) => { setRebuttal(x => { if (x && x.q === payload?.q) return x; window.dispatchEvent(new CustomEvent('cx-rebuttal', { detail: payload })); return { ...payload, at: Date.now() } }) })
        .on('broadcast', { event: 'alert' }, () => load())
        .on('broadcast', { event: 'wrap' }, () => load())
        .on('broadcast', { event: 'details' }, ({ payload }) => setDetails(d => ({ ...(d || {}), ...payload })))
        .subscribe()
    })()
    return () => { dead = true; if (ch) supabase.removeChannel(ch) }
  }, [iid, load])
  // 11/28: caller ID fills the Phone row (already confirmed), then load what's been captured so far
  // (runs again once the call record has the caller's number, and logs a failure instead of hiding it)
  const callerNum = live?.interaction?.customer_phone || null
  // 12/11 (Becky: info capture not filling in): also re-read the caller details every 3s during the call, so they
  // show even when the live push channel doesn't get through (same backup the transcript already has).
  useEffect(() => { if (!iid || ended) return; const t = setInterval(() => { supabase.rpc('cx_details_seed', { p_interaction: iid }).then(({ data }) => { if (data) setDetails(d => ({ ...(d || {}), ...data })) }) }, 3000); return () => clearInterval(t) }, [iid, ended])
  useEffect(() => { if (!iid) return; supabase.rpc('cx_details_seed', { p_interaction: iid }).then(({ data, error }) => { if (error) console.warn('caller details seed', error.message); if (data) setDetails(d => ({ ...(d || {}), ...data, fields: { ...(data.fields || {}), ...((d && d.fields) || {}), ...(data.fields?.phone ? { phone: data.fields.phone } : {}) } })) }) }, [iid, callerNum])
  useEffect(() => { if (!iid) return; supabase.rpc('csr_cx_customer', { p_interaction: iid }).then(({ data }) => setCust(data || null)) }, [iid])
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  useEffect(() => { const b = trBox.current; if (b && tab === 'transcript') b.scrollTop = b.scrollHeight }, [lines, tab])

  const i = live?.interaction
  const parts = live?.participants || []
  const customer = parts.find(p => p.kind === 'customer' && !p.left_at)
  // 12/15: a transfer to an extension or group rings several legs at once (ring_set) — show it as one line
  const pending = Object.values(parts.filter(p => ['transfer', 'external'].includes(p.kind) && !p.left_at).reduce((m, p) => {
    const k = p.ring_set || p.id, nm = String(p.label || '').replace(/ \(cell\)$/, ''), cur = m[k]
    if (!cur) m[k] = { ...p, label: nm }
    else if (p.status === 'connected') m[k] = { ...p, label: nm }
    else if (!String(cur.label).includes(nm)) cur.label += ', ' + nm
    return m
  }, {}))
  const assist = useMemo(() => {
    const polled = [...(live?.assist || [])].reverse().find(a => a.kind === 'assist')
    if (pushed && (!polled || pushed.id >= polled.id)) return pushed.payload
    return polled?.payload || null
  }, [live, pushed])
  // 11/28 one script: the call screen ticks its checklist from what's been covered and captured
  useEffect(() => { window.dispatchEvent(new CustomEvent('cx-covered', { detail: { checklist: assist?.checklist || [], fields: details?.fields || {}, doors: details?.doors || [] } })) }, [assist?.checklist, details])
  // 2: the script follows the call — tell the call screen which step we're on
  useEffect(() => { if (assist?.step_no) window.dispatchEvent(new CustomEvent('cx-step', { detail: { step_no: assist.step_no } })) }, [assist])
  async function ask(e) {
    e?.preventDefault?.()
    const q = askQ.trim(); if (!q || asking) return
    setAsking(true); setAskA({ q, answer: '…' })
    try { const r = await cxAsk(iid, q); setAskA({ q, ...r }) } catch (er) { setAskA({ q, answer: er.message }) } finally { setAsking(false) }
  }
  const alerts = useMemo(() => (live?.assist || []).filter(a => a.kind === 'alert').slice(-3).reverse(), [live])
  const wrap = useMemo(() => [...(live?.assist || [])].reverse().find(a => a.kind === 'wrap')?.payload || i?.ai_wrap || null, [live, i])
  const liveNow = i && ['connected', 'held'].includes(i.status)
  const may = k => !perms || perms[k] !== false
  const mayXfer = ['transfer_agents', 'transfer_queues', 'transfer_directory', 'transfer_external', 'conference_agents', 'conference_directory', 'conference_external'].some(may)
  // 11/28 (Becky: "we need one script"): when the guided script is on screen, it is the only script —
  // this panel drops its Next card, checklist, facts and rebuttal box and keeps controls, caller details and transcript
  const hasScript = typeof document !== 'undefined' && !!document.querySelector('.cs-root')

  // 11/25: while the panel is open it is docked as the right column; the call screen makes room (body.cx-docked)
  const showing = !!(voice && iid && i && open && (liveNow || ended))
  useEffect(() => {
    document.body.classList.toggle('cx-docked', showing)
    // 11/27 (Becky): one set of call controls — the floating phone popup closes while this column is showing
    if (showing) voice?.setOpen?.(false)
    return () => document.body.classList.remove('cx-docked')
  }, [showing]) // eslint-disable-line react-hooks/exhaustive-deps

  // 12/15: the staff app and the GarageCo portal each load their own copy of this panel; the CSR phone page marks
  // the page with body.csr-phone, so every floating copy hides there, not only the one from the same bundle
  const phonePage = PHONE_PAGE.on || (typeof document !== 'undefined' && document.body.classList.contains('csr-phone'))
  // 12/18 (Becky): new client portals show caller details inside the phone console — no floating panel anywhere.
  // (The panel stays mounted so a saved disposition still files the caller details.)
  const modernPortal = typeof document !== 'undefined' && document.body.classList.contains('portal-modern')
  if (!voice || !iid || !i || (phonePage && !inline) || (modernPortal && !inline)) return null
  if (!liveNow && !ended) return null

  async function act(action, extra = {}, label = action) {
    setBusy(label); setErr('')
    try { await cxControl(action, iid, extra); await load() } catch (e) { setErr(e.message) } finally { setBusy('') }
  }
  async function raiseHand() {
    setBusy('hand')
    const { error } = await supabase.rpc('csr_cx_raise_hand', { p_interaction: iid, p_note: null })
    setBusy(''); if (error) setErr(error.message); else setErr('Your supervisor was notified.')
  }
  async function reportSpam() {
    if (!window.confirm('Block this number as spam and end the call?')) return
    setBusy('spam')
    const { error } = await supabase.rpc('cx_block_from_call', { p_interaction: iid, p_reason: null })
    if (error) { setBusy(''); setErr(error.message); return }
    try { await cxControl('end', iid, {}) } catch { /* already ended */ }
    setBusy(''); setErr('Number blocked for 30 days.'); load()
  }
  const talk = i.answered_at ? Math.round((Date.now() - new Date(i.answered_at).getTime()) / 1000) : 0
  const holdSecs = i.hold_started_at ? Math.round((Date.now() - new Date(i.hold_started_at).getTime()) / 1000) : 0

  if (!open && !inline) {
    return (
      <button onClick={() => setOpen(true)} style={{ ...S.tab, background: i.needs_help ? '#b45309' : G }}>
        {liveNow ? `● Live call · ${mmss(talk)}` : 'Call summary'}{alerts.length && liveNow ? ' · ⚠' : ''}
      </button>
    )
  }

  return (
    // 12/15 (Becky: "this is terrible"): a <section>, not an <aside> — the portal styles every <aside> as its green
    // sidebar (100vh tall, flex column), which cut the panel off and spilled its content onto the page.
    // On the phone page it stays in view and scrolls on its own, with the Ask box pinned at the bottom.
    <section style={inline ? { ...S.panel, position: 'sticky', top: 12, right: 'auto', bottom: 'auto', zIndex: 'auto', width: '100%', maxWidth: 'none', maxHeight: 'calc(100vh - 24px)', overflowY: 'auto', boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.05)' } : S.panel} aria-label="Live call">
      <div style={S.head}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 11, opacity: 0.8, textTransform: 'uppercase', letterSpacing: 0.6 }}>{liveNow ? (i.status === 'held' ? 'On hold' : 'Live call') : 'Call ended'} · {i.direction === 'in' ? 'Inbound' : 'Outbound'}</div>
          <div style={{ fontWeight: 800, fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.customer_name || cust?.name || 'Caller'}</div>
          <div style={{ fontSize: 12, opacity: 0.85 }}>{[i.line_name || i.campaign_name, i.queue].filter(Boolean).join(' · ')}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          {liveNow && <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
            {Number.isFinite(Number(assist?.sentiment)) && <span title="Caller mood" style={{ fontSize: 16 }}>{assist.sentiment >= 0.3 ? '🙂' : assist.sentiment <= -0.3 ? '🙁' : '😐'}</span>}
            <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 800, fontSize: 18 }}>{mmss(talk)}</span>
          </div>}
          <button onClick={() => setOpen(false)} style={S.min} aria-label="Minimize">–</button>
          {!liveNow && <button onClick={() => { setIid(null); setEnded(null); setLive(null) }} style={S.min} aria-label="Close">×</button>}
        </div>
      </div>

      {iid && <ScreenRecording iid={iid} paused={!!i?.recording_paused} ended={!!ended} />}
      {liveNow && (
        <div style={S.badges}>
          {i.recording_paused ? <span style={{ ...S.badge, background: 'light-dark(#fef3c7, #393213)', color: 'light-dark(#92400e, #e1712d)' }}>⏸ Recording paused</span> : i.recording_sid ? <span style={S.badge}>● Recording</span> : null}
          {i.transcribing ? <span style={S.badge}>Live transcript on</span> : <button style={S.badgeBtn} onClick={() => act('transcribe_on', {}, 'tr')}>Turn on live transcript</button>}
          {i.status === 'held' && <span style={{ ...S.badge, background: 'light-dark(#fee2e2, #391313)', color: 'light-dark(#991b1b, #e46767)' }}>Caller on hold {mmss(holdSecs)}</span>}
          {/^machine|^fax/.test(i.pending?.answered_by || '') && <span style={{ ...S.badge, background: 'light-dark(#e0f2fe, #132a39)', color: 'light-dark(#075985, #1f99db)' }}>{i.pending?.vm_dropped ? '📼 Voicemail left' : '📼 Answering machine'}</span>}
          {i.pending?.answered_by === 'human' && <span style={{ ...S.badge, background: 'light-dark(#dcfce7, #133920)', color: 'light-dark(#166534, #29bc61)' }}>Live person</span>}
          {parts.filter(p => p.kind === 'supervisor' && !p.left_at && p.mode !== 'listen').map(p => <span key={p.id} style={{ ...S.badge, background: 'light-dark(#ede9fe, #1a1339)', color: 'light-dark(#5b21b6, #a479e7)' }}>{p.label} {p.mode === 'whisper' ? 'is coaching you' : 'joined'}</span>)}
        </div>
      )}

      {liveNow && (
        <div style={S.controls}>
          <button onClick={() => voice.toggleMute()} style={{ ...S.ctl, ...(voice.muted ? { background: '#fef3c7', color: '#92400e', borderColor: '#f59e0b' } : {}) }}>{voice.muted ? 'Unmute' : 'Mute'}</button>
          {(may('hold') || i.status === 'held') && <button disabled={!!busy || !customer} onClick={() => act(i.status === 'held' ? 'unhold' : 'hold', {}, 'hold')} style={S.ctl}>{i.status === 'held' ? 'Resume' : 'Hold'}</button>}
          {mayXfer && <button disabled={!!busy} onClick={() => setXfer(x => !x)} style={S.ctl}>Transfer</button>}
          {(may('pause_recording') || i.recording_paused) && <button disabled={!!busy || !i.recording_sid} onClick={() => act(i.recording_paused ? 'resume_recording' : 'pause_recording', {}, 'rec')} style={S.ctl} title="Pause while the customer reads card details">{i.recording_paused ? 'Resume rec' : 'Pause rec'}</button>}
          <button disabled={!!busy || i.needs_help} onClick={raiseHand} style={S.ctl}>{i.needs_help ? 'Help asked' : 'Need help'}</button>
          {i.direction === 'out' && may('vm_drop') && <button disabled={!!busy || i.pending?.vm_dropped} onClick={() => act('vm_drop', {}, 'vm')} style={S.ctl} title="Plays the campaign’s voicemail message to the machine and frees you for the next call">Voicemail</button>}
          {i.direction === 'in' && <button disabled={!!busy} onClick={reportSpam} style={S.ctl} title="Block this number and end the call">Spam</button>}
          <button disabled={!!busy} onClick={() => { if (window.confirm('End this call for everyone?')) act('end', {}, 'end') }} style={{ ...S.ctl, background: '#dc2626', color: '#fff', borderColor: '#dc2626' }}>End</button>
        </div>
      )}
      {liveNow && pending.length > 0 && (
        <div style={S.pending}>
          {pending.map(p => (
            <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
              <span><b>{p.label}</b> · {p.status === 'ringing' ? 'ringing…' : 'on the line'}</span>
              <span style={{ display: 'flex', gap: 6 }}>
                {p.status === 'connected' && <button style={S.small} disabled={!!busy} onClick={() => act('complete_transfer', {}, 'done')}>Complete transfer</button>}
                <button style={S.small} disabled={!!busy} onClick={() => act('cancel_transfer', { participant_id: p.id }, 'cancel')}>{p.status === 'connected' ? 'Drop them' : 'Cancel'}</button>
              </span>
            </div>
          ))}
          <div style={{ fontSize: 11.5, opacity: 0.75, marginTop: 4 }}>Warm transfer: talk first, then Complete transfer. The caller hears hold music until then.</div>
        </div>
      )}
      {xfer && liveNow && <TransferBox iid={iid} perms={perms} onDone={() => { setXfer(false); load() }} onErr={setErr} inbound={i.direction === 'in'} />}
      {err && <div style={{ ...S.note, color: /notified|blocked/.test(err) ? 'light-dark(#166534, #29bc61)' : 'light-dark(#b91c1c, #e86464)' }}>{err}</div>}

      {/* only alerts that need action now: recording paused for card details (coaching notes no longer interrupt) */}
      {liveNow && alerts.filter(a => a.payload?.pci || !hasScript).slice(0, 1).map(a => <div key={a.id || 'a'} style={S.alert}>⚠ {a.payload?.text}</div>)}

      {liveNow && rebuttal && !hasScript && (
        <div style={{ margin: '0 14px 10px', padding: '10px 12px', borderRadius: 12, background: 'light-dark(#fef9c3, #393613)', border: '1px solid light-dark(#fde047, #6b5f1a)' }}>
          <div style={{ ...S.cap, display: 'flex', justifyContent: 'space-between', color: 'light-dark(#854d0e, #e0c35a)' }}>
            <span>They asked: {rebuttal.q}</span>
            <button onClick={() => setRebuttal(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', fontSize: 14 }} aria-label="Close">×</button>
          </div>
          <div style={{ fontWeight: 800, fontSize: 15, lineHeight: 1.4, color: 'light-dark(#0f172a, #f5f1d8)' }}>“{rebuttal.a}”</div>
        </div>
      )}

      {liveNow && risk && (risk.kind === 'upset' || talk >= 150) && (
        <div style={{ ...S.alert, background: 'light-dark(#fef2f2, #391313)', color: 'light-dark(#991b1b, #e46767)', borderColor: 'light-dark(#fecaca, #643030)' }}>
          {risk.kind === 'no_booking_ask' ? '📅 Ask for the booking before they go' : '❤️ Caller is upset — slow down, acknowledge, then solve'}{risk.reason ? <div style={{ fontWeight: 500, fontSize: 12.5, marginTop: 2 }}>{risk.reason}</div> : null}
        </div>
      )}

      {liveNow && !hasScript && (
        <div style={{ margin: '0 14px 10px', display: 'grid', gap: 8 }}>
          {(streaming?.next || assist) ? (
            <div style={S.next}>
              <div style={{ ...S.cap, display: 'flex', justifyContent: 'space-between' }}><span>Next</span>{streaming && <span style={{ textTransform: 'none', letterSpacing: 0 }}>● live</span>}</div>
              <div>{streaming?.next || assist?.next}</div>
              {(streaming?.say || assist?.say) && <div style={{ fontWeight: 500, fontSize: 13.5, marginTop: 6, color: 'light-dark(#0f172a, #e8eef0)' }}>“{streaming?.say || assist?.say}”</div>}
              {assist?.play?.line && <div style={{ fontWeight: 500, fontSize: 12.5, marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(20,48,42,0.12)', color: 'light-dark(#334155, #c9d4d8)' }}><b style={{ fontWeight: 700 }}>Top CSRs say:</b> “{assist.play.line}”</div>}
            </div>
          ) : (
            <div style={S.empty}>{i.transcribing ? 'Suggestions appear as soon as the caller starts talking.' : 'Turn on live transcript to get suggestions while you talk.'}</div>
          )}
        </div>
      )}

      <div style={S.tabs}>
        {(liveNow ? [['details', `Caller${detCount(details) ? ` · ${detCount(details, true)} of ${detCount(details)}` : ''}`], ...(hasScript ? [['transcript', 'Transcript'], ['customer', 'History']] : [['check', `Checklist${(assist?.checklist || []).length ? ` · ${assist.checklist.filter(c => c.done).length} of ${assist.checklist.length}` : ''}`], ['transcript', 'Transcript'], ['facts', 'Facts'], ['customer', 'History']])] : [['wrap', 'Wrap-up'], ['transcript', 'Transcript'], ['customer', 'History']]).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} style={{ ...S.tabBtn, ...((tab === k || (!liveNow && ['assist', 'check', 'facts', 'details'].includes(tab) && k === 'wrap')) ? S.tabOn : {}) }}>{l}</button>
        ))}
      </div>

      <div style={S.body}>
        {(tab === 'details' && liveNow) && <CallerDetails iid={iid} details={details} setDetails={setDetails} onErr={setErr} />}

        {(tab === 'check' && liveNow) && (
          (assist?.checklist || []).length > 0 ? (
            <div>
              {assist.checklist.map(c => (
                <div key={c.key || c.label} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '1px solid light-dark(#f1f5f9, #222c31)' }}>
                  <span style={{ width: 16, height: 16, flex: 'none', borderRadius: '50%', boxSizing: 'border-box', ...(c.done ? { background: '#16a34a' } : { border: '2px solid light-dark(#cbd5e1, #3a464c)' }) }} />
                  <span style={{ fontSize: 13.5, color: c.done ? 'light-dark(#64748b, #9fb4bb)' : 'inherit' }}>{c.label}</span>
                </div>
              ))}
            </div>
          ) : <div style={S.empty}>The checklist fills in once the caller starts talking.</div>
        )}

        {(tab === 'facts' && liveNow) && (
          (assist?.facts || []).length > 0
            ? <div>{assist.facts.map((f, n) => <div key={n} style={{ fontSize: 13, padding: '4px 0' }}><b>{f.label}:</b> {f.value}</div>)}</div>
            : <div style={S.empty}>No facts needed yet.</div>
        )}

        {tab === 'transcript' && (
          <div ref={trBox} style={{ maxHeight: 360, overflowY: 'auto', display: 'grid', gap: 6 }}>
            {lines.length === 0 && <div style={S.empty}>{i.transcribing ? 'Listening…' : 'No transcript for this call.'}</div>}
            {[...lines, ...(partial && liveNow ? [{ id: 'partial', speaker: partial.speaker, text: partial.text + ' …', live: true }] : [])].map(l => (
              <div key={l.id} style={{ display: 'flex', justifyContent: l.speaker === 'customer' ? 'flex-start' : 'flex-end', opacity: l.live ? 0.7 : 1 }}>
                <div style={{ ...S.bubble, background: l.speaker === 'customer' ? 'light-dark(#f1f5f9, #222c31)' : 'light-dark(#E6F0EA, #1d3a2e)', color: 'light-dark(#0f172a, #e8eef0)' }}>
                  <div style={{ fontSize: 10.5, opacity: 0.6, marginBottom: 2 }}>{l.speaker === 'customer' ? 'Caller' : 'You'}</div>{l.text}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'customer' && (
          <div style={{ display: 'grid', gap: 8 }}>
            {!cust ? <div style={S.empty}>Loading…</div> : (
              <>
                <div style={{ fontSize: 13 }}><b>{cust.name || 'Unknown caller'}</b>{cust.phone ? ` · …${String(cust.phone).slice(-4)}` : ''}</div>
                {cust.lead && (
                  <div style={S.box}>
                    <div style={S.cap}>Lead</div>
                    <div style={{ fontSize: 13 }}>{cust.lead.reason || '—'}</div>
                    <div style={{ fontSize: 12, opacity: 0.75 }}>{[cust.lead.source, cust.lead.list, cust.lead.attempts ? `${cust.lead.attempts} attempts` : null, cust.lead.last_disposition].filter(Boolean).join(' · ')}</div>
                  </div>
                )}
                <div style={S.cap}>History</div>
                {(cust.history || []).length === 0 && <div style={S.empty}>First time we’ve talked to this number.</div>}
                {(cust.history || []).slice(0, 12).map((h, n) => (
                  <div key={n} style={S.box}>
                    <div style={{ fontSize: 12.5 }}><b style={h.source === 'acumatica' ? { color: '#0e7490' } : undefined}>{h.kind}</b> · {h.at ? ago(h.at) : ''}{h.who ? ` · ${h.who}` : ''}</div>
                    <div style={{ fontSize: 12, opacity: 0.8 }}>{[h.status, h.brand, h.secs ? `${Math.round(h.secs / 60)} min` : null].filter(Boolean).join(' · ')}</div>
                    {h.summary && <div style={{ fontSize: 12.5, marginTop: 3 }}>{h.summary}</div>}
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {(!liveNow && ['wrap', 'assist', 'check', 'facts', 'details'].includes(tab)) && <CallerDetails iid={iid} details={details} setDetails={setDetails} onErr={setErr} ended wrap={wrap} onSaved={() => { setIid(null); setEnded(null); setLive(null) }} />}
        {(!liveNow && ['wrap', 'assist', 'check', 'facts', 'details'].includes(tab)) && (
          wrap ? (
            <div style={{ display: 'grid', gap: 10 }}>
              <div style={S.next}><div style={S.cap}>AI summary</div>{wrap.summary}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {wrap.disposition && <span style={{ ...S.chip, background: wrap.booked ? 'light-dark(#dcfce7, #133920)' : 'light-dark(#f1f5f9, #1b2327)' }}>Suggested disposition: <b>{wrap.disposition}</b></span>}
              </div>
              {(wrap.follow_ups || []).length > 0 && <div><div style={S.cap}>Follow-ups</div>{wrap.follow_ups.map((f, n) => <div key={n} style={{ fontSize: 13 }}>• {f}</div>)}</div>}
              {wrap.notes && (
                <div><div style={S.cap}>Notes</div><div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{wrap.notes}</div>
                  <button style={{ ...S.small, marginTop: 6 }} onClick={() => navigator.clipboard?.writeText(wrap.notes)}>Copy notes</button></div>
              )}
              {wrap.coaching && <div style={S.say}><div style={S.cap}>Coach’s note</div>{wrap.coaching}</div>}
              <div style={{ fontSize: 11.5, opacity: 0.7 }}>Pick the disposition on the call screen — the AI only suggests it.</div>
            </div>
          ) : (
            <div style={S.empty}>
              {lines.length ? 'Writing the summary…' : 'No transcript on this call, so there is no AI summary.'}
              {lines.length > 0 && <div><button style={{ ...S.small, marginTop: 8 }} onClick={() => cxWrapNow(iid).then(load).catch(e => setErr(e.message))}>Build it now</button></div>}
            </div>
          )
        )}
      </div>
      {mine?.kind === 'transfer' && liveNow && <div style={S.note}>This call was transferred to you.</div>}
      {liveNow && (
        <div style={{ position: 'sticky', bottom: 0, padding: '10px 14px', background: 'light-dark(#fff, #161d21)', borderTop: '1px solid light-dark(#e2e8f0, #2a3439)', display: 'grid', gap: 8 }}>
          <form onSubmit={ask} style={{ display: 'flex', gap: 6 }}>
            <input value={askQ} onChange={e => setAskQ(e.target.value)} placeholder="Ask anything… (e.g. do we fix openers?)" style={{ ...S.input, flex: 1 }} />
            <button type="submit" disabled={asking || !askQ.trim()} style={S.small}>{asking ? '…' : 'Ask'}</button>
          </form>
          {askA && (
            <div style={S.say}>
              <div style={{ ...S.cap, display: 'flex', justifyContent: 'space-between' }}><span>{askA.q}</span><button onClick={() => setAskA(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit' }} aria-label="Close">×</button></div>
              {askA.answer}
              {askA.say && <div style={{ marginTop: 4, fontWeight: 600 }}>“{askA.say}”</div>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// ---------- 11/28: caller details (fill themselves; CSR confirms or edits) ----------
// 11/28 (Becky): card on file. The CSR types it once; after saving, only the last 4 show (even to the CSR).
// The number is held encrypted on the server until the Acumatica export, which erases it. No CVV is ever kept.
function CardOnFile({ iid, done, onErr }) {
  const [card, setCard] = useState(null)
  const [open, setOpen] = useState(false)
  const [num, setNum] = useState('')
  const [exp, setExp] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!iid) return; supabase.rpc('csr_card_get', { p_interaction: iid }).then(({ data }) => setCard(data || null)) }, [iid])
  const clear = () => { setNum(''); setExp(''); setName('') }
  const save = async (e) => {
    e.preventDefault(); setBusy(true)
    const { data, error } = await supabase.rpc('csr_card_set', { p_interaction: iid, p_number: num, p_exp: exp, p_name: name || null })
    setBusy(false)
    if (error) { onErr?.(error.message); return }
    clear(); setOpen(false); setCard(data)
  }
  const remove = async () => {
    setBusy(true); const { error } = await supabase.rpc('csr_card_clear', { p_interaction: iid }); setBusy(false)
    if (error) onErr?.(error.message); else setCard(null)
  }
  const fmt = v => v.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ')
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ ...S.cap, marginTop: 6, marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Card on file</span>
        {!done && !open && <button style={S.small} disabled={busy} onClick={() => { clear(); setOpen(true) }}>{card ? 'Replace' : 'Add'}</button>}
      </div>
      {card && !open && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <span style={{ color: '#15803d', fontWeight: 800 }}>✓</span>
          <b>{card.kind} •••• {card.last4}</b>
          <span style={{ fontSize: 11.5, color: 'light-dark(#64748b, #9fb4bb)', flex: 1 }}>Held for the Acumatica import, then erased</span>
          {!done && <button style={S.small} disabled={busy} onClick={remove}>Remove</button>}
        </div>
      )}
      {!card && !open && <div style={{ fontSize: 12.5, color: 'light-dark(#94a3b8, #6b7c83)' }}>No card yet. The recording pauses while the caller reads it.</div>}
      {open && (
        <form onSubmit={save} autoComplete="off" style={{ display: 'grid', gap: 6 }}>
          <input aria-label="Card number" placeholder="Card number" inputMode="numeric" autoComplete="off" value={num} onChange={e => setNum(fmt(e.target.value))} style={S.input} />
          <div style={{ display: 'flex', gap: 6 }}>
            <input aria-label="Expiration (MM/YY)" placeholder="MM/YY" inputMode="numeric" autoComplete="off" value={exp} onChange={e => setExp(e.target.value.replace(/[^\d/]/g, '').slice(0, 7))} style={{ ...S.input, width: 90 }} />
            <input aria-label="Name on card (optional)" placeholder="Name on card (optional)" autoComplete="off" value={name} onChange={e => setName(e.target.value.slice(0, 80))} style={{ ...S.input, flex: 1 }} />
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="submit" disabled={busy || num.replace(/\D/g, '').length < 13 || !exp} style={{ ...S.small, background: '#15803d', color: '#fff', borderColor: '#15803d' }}>Save card</button>
            <button type="button" onClick={() => { clear(); setOpen(false) }} style={S.small}>Cancel</button>
          </div>
          <div style={{ fontSize: 11.5, color: 'light-dark(#64748b, #9fb4bb)' }}>Don’t read the full number back. After saving, only the last 4 show.</div>
        </form>
      )}
    </div>
  )
}

const DETAIL_ROWS = [['name', 'Name'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Service address'], ['home_business', 'Home or business'], ['approver', 'Who approves'], ['heard_about', 'Heard about us'], ['issue', 'What’s going on']]
const OUTCOMES = ['Booked', 'Not booked', 'Transferred', 'No opportunity']
function detCount(d, confirmedOnly) {
  if (!d) return 0
  const f = d.fields || {}
  const doors = d.doors || []
  if (confirmedOnly) return DETAIL_ROWS.filter(([k]) => ['confirmed', 'edited'].includes(f[k]?.status)).length + (doors.length && doors.every(x => ['confirmed', 'edited'].includes(x.status)) ? 1 : 0)
  return DETAIL_ROWS.length + 1
}
function CallerDetails({ iid, details, setDetails, onErr, ended, wrap, onSaved }) {
  const [reopen, setReopen] = useState(false)   // a saved call opened from Call history, being changed
  const [edit, setEdit] = useState(null)        // field key being edited, or 'doors'
  const [val, setVal] = useState('')
  const [doorsDraft, setDoorsDraft] = useState([])
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState(null)
  const [notes, setNotes] = useState(null)
  const f = details?.fields || {}
  const doors = details?.doors || []
  const suggested = details?.outcome || (wrap ? (wrap.booked ? 'Booked' : (/transfer/i.test(wrap.disposition || '') ? 'Transferred' : null)) : null)
  const pick = outcome || suggested
  const noteText = notes ?? details?.notes ?? wrap?.notes ?? ''
  async function save(field, value, doorsList) {
    setBusy(true)
    const { data, error } = await supabase.rpc('cx_details_set', { p_interaction: iid, p_field: field, p_value: value, p_doors: doorsList || null })
    setBusy(false)
    if (error) { onErr(error.message); return }
    setDetails(d => ({ ...(d || {}), ...data })); setEdit(null)
  }
  async function finish() {
    if (!pick) { onErr('Pick the outcome first.'); return }
    setBusy(true)
    // anything still only "heard" counts as confirmed when the CSR confirms the whole card
    // 12/15 (Becky: saving the outcome took a second): confirm everything at once, not one field after another
    await Promise.all([
      ...DETAIL_ROWS.filter(([k]) => f[k]?.status === 'heard').map(([k]) => supabase.rpc('cx_details_set', { p_interaction: iid, p_field: k, p_value: null, p_doors: null })),
      ...(doors.some(x => x.status === 'heard') ? [supabase.rpc('cx_details_set', { p_interaction: iid, p_field: null, p_value: null, p_doors: doors.map(x => ({ ...x, status: 'confirmed' })) })] : []),
    ])
    const { data, error } = await supabase.rpc('cx_details_finalize', { p_interaction: iid, p_outcome: pick, p_notes: noteText })
    setBusy(false)
    if (error) { onErr(error.message); return }
    setDetails(d => ({ ...(d || {}), ...data })); setReopen(false)
    onSaved?.()   // 11/28 (Becky): saved → the box goes away; Call history brings it back
  }
  const dot = st => st === 'confirmed' || st === 'edited' ? <span style={{ color: '#15803d', fontWeight: 800 }} aria-label="Confirmed">✓</span> : st === 'heard' ? <span style={{ color: '#b45309', fontWeight: 800 }} aria-label="Heard, read it back">●</span> : <span style={{ color: '#94a3b8' }} aria-label="Not heard yet">○</span>
  const done = !!details?.finalized_at && !reopen
  return (
    <div style={{ display: 'grid', gap: 8, marginBottom: ended ? 14 : 0 }}>
      {ended && <div style={{ ...S.cap, marginBottom: 0 }}>{done ? 'Caller details · saved for Acumatica' : 'Check the caller details'}</div>}
      {!ended && <div style={{ fontSize: 12, color: 'light-dark(#64748b, #9fb4bb)' }}>Fills in from the call. Read it back, then tap ✓. Tap Edit to fix anything.</div>}
      {DETAIL_ROWS.map(([k, label]) => {
        const r = f[k]
        return (
          <div key={k} style={{ display: 'grid', gridTemplateColumns: '18px 92px minmax(0,1fr) auto', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid light-dark(#f1f5f9, #222c31)', background: r?.status === 'heard' ? 'light-dark(#fffbeb, #2a2213)' : 'transparent' }}>
            {dot(r?.status)}
            <span style={{ fontSize: 11.5, color: 'light-dark(#64748b, #9fb4bb)' }}>{label}</span>
            {edit === k ? (
              <form onSubmit={e => { e.preventDefault(); save(k, val.trim()) }} style={{ display: 'flex', gap: 4, gridColumn: 'span 2' }}>
                <input autoFocus value={val} onChange={e => setVal(e.target.value)} aria-label={label} style={{ ...S.input, flex: 1 }} />
                <button type="submit" disabled={busy || !val.trim()} style={S.small}>Save</button>
                <button type="button" onClick={() => setEdit(null)} style={S.small}>×</button>
              </form>
            ) : (
              <>
                <span style={{ fontSize: 13, fontWeight: r?.value ? 600 : 400, color: r?.value ? 'inherit' : 'light-dark(#94a3b8, #6b7c83)', overflowWrap: 'anywhere' }}>{r?.value || 'Not heard yet'}{r?.source === 'acumatica' && r?.status === 'heard' && <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: '#0e7490', background: 'light-dark(#e8f4f6, #12303a)', borderRadius: 10, padding: '2px 7px', whiteSpace: 'nowrap' }} title="Filled from Acumatica. Read it back and confirm.">From Acumatica</span>}</span>
                <span style={{ display: 'flex', gap: 4 }}>
                  {r?.status === 'heard' && !done && <button disabled={busy} onClick={() => save(k, null)} style={{ ...S.small, background: '#15803d', color: '#fff', borderColor: '#15803d' }} aria-label={`Confirm ${label}`}>✓</button>}
                  {!done && <button disabled={busy} onClick={() => { setEdit(k); setVal(r?.value || '') }} style={S.small}>{r?.value ? 'Edit' : 'Add'}</button>}
                </span>
              </>
            )}
          </div>
        )
      })}
      <CardOnFile iid={iid} done={done} onErr={onErr} />
      <div style={{ ...S.cap, marginTop: 6, marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Doors{doors.length ? ` · ${doors.length}` : ''}</span>
        {!done && edit !== 'doors' && <button style={S.small} onClick={() => { setEdit('doors'); setDoorsDraft(doors.length ? doors.map(x => ({ ...x })) : [{ kind: '', size: '', age: '', issue: '' }]) }}>{doors.length ? 'Edit' : 'Add'}</button>}
      </div>
      {edit === 'doors' ? (
        <div style={{ display: 'grid', gap: 6 }}>
          {doorsDraft.map((d, n) => (
            <div key={n} style={{ ...S.box, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 4 }}>
              {[['kind', 'Single, double…'], ['size', 'Size, e.g. 16x7'], ['age', 'Age'], ['issue', 'What’s wrong']].map(([k, ph]) => (
                <input key={k} value={d[k] || ''} placeholder={ph} aria-label={`Door ${n + 1} ${k}`} onChange={e => setDoorsDraft(a => a.map((x, m) => (m === n ? { ...x, [k]: e.target.value } : x)))} style={S.input} />
              ))}
              <button type="button" style={{ ...S.small, gridColumn: 'span 2' }} onClick={() => setDoorsDraft(a => a.filter((_, m) => m !== n))}>Remove door {n + 1}</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" style={S.small} onClick={() => setDoorsDraft(a => [...a, { kind: '', size: '', age: '', issue: '' }])}>+ Door</button>
            <button type="button" disabled={busy} style={{ ...S.small, marginLeft: 'auto' }} onClick={() => save(null, null, doorsDraft.filter(x => x.kind || x.size || x.age || x.issue).map(x => ({ ...x, status: 'edited' })))}>Save doors</button>
            <button type="button" style={S.small} onClick={() => setEdit(null)}>×</button>
          </div>
        </div>
      ) : doors.length ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 6 }}>
          {doors.map((d, n) => (
            <div key={n} style={{ ...S.box, fontSize: 12.5, background: d.status === 'heard' ? 'light-dark(#fffbeb, #2a2213)' : undefined }}>
              <div style={{ fontWeight: 700 }}>Door {n + 1}{d.kind ? ` · ${d.kind}` : ''}</div>
              <div>{[d.size, d.age].filter(Boolean).join(' · ') || <span style={{ opacity: 0.6 }}>Size and age not heard</span>}</div>
              {d.issue && <div>{d.issue}</div>}
            </div>
          ))}
        </div>
      ) : <div style={S.empty}>No doors heard yet.</div>}
      {doors.some(d => d.status === 'heard') && !done && <button disabled={busy} style={{ ...S.small, justifySelf: 'start' }} onClick={() => save(null, null, doors.map(x => ({ ...x, status: 'confirmed' })))}>✓ Doors are right</button>}

      {ended && !done && (
        <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
          <div style={{ ...S.cap, marginBottom: 0 }}>Outcome</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {OUTCOMES.map(o => <button key={o} onClick={() => setOutcome(o)} style={{ ...S.small, ...(pick === o ? { background: 'light-dark(#E6F0EA, #1d3a2e)', borderColor: GT, color: GT } : {}) }}>{o}</button>)}
          </div>
          {suggested && !outcome && <div style={{ fontSize: 11.5, opacity: 0.75 }}>Suggested from the call. Change it if that’s wrong.</div>}
          <div style={{ ...S.cap, marginBottom: 0 }}>Notes</div>
          <textarea value={noteText} onChange={e => setNotes(e.target.value)} rows={3} aria-label="Call notes" style={{ ...S.input, resize: 'vertical', fontFamily: 'inherit' }} />
          <button disabled={busy || !pick} onClick={finish} style={{ padding: '10px 12px', fontSize: 13.5, fontWeight: 800, borderRadius: 10, border: 'none', background: G, color: '#fff', cursor: 'pointer' }}>{busy ? 'Saving…' : 'Looks right, save for Acumatica'}</button>
          <div style={{ fontSize: 11.5, opacity: 0.7 }}>Every call goes in the Acumatica file, booked or not.</div>
        </div>
      )}
      {ended && done && <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}><span style={{ fontSize: 12.5, color: '#15803d', fontWeight: 700 }}>✓ Saved · outcome {details.outcome}</span><button style={S.small} onClick={() => { setReopen(true); setOutcome(details.outcome || null); setNotes(details.notes ?? null) }}>Change details</button></div>}
    </div>
  )
}

export function TransferBox({ iid, onDone, onErr, inbound, perms = null }) {
  const may = k => !perms || perms[k] !== false
  const [dir, setDir] = useState(null)
  const [type, setType] = useState(() => (['transfer_agents', 'transfer_queues', 'transfer_directory', 'transfer_external'].some(k => !perms || perms[k] !== false) ? 'warm' : 'conference'))
  const [num, setNum] = useState('')
  const [q, setQ] = useState('')
  const [scope, setScope] = useState('here')
  const [busy, setBusy] = useState(false)
  useEffect(() => { supabase.rpc('csr_cx_directory', { p_interaction: iid }).then(({ data, error }) => { if (error) onErr(error.message); else setDir(data) }) }, [iid, onErr])
  async function go(target) {
    setBusy(true)
    try { await cxControl('transfer', iid, { type, target }); onDone() } catch (e) { onErr(e.message) } finally { setBusy(false) }
  }
  // 12/15 (Becky): send the caller to a person's or group's voicemail when nobody can take it
  async function vm(target) {
    setBusy(true)
    try { await cxControl('ext_voicemail', iid, target); onDone() } catch (e) { onErr(e.message) } finally { setBusy(false) }
  }
  // 12/9 (Becky): one search box finds a department (queue), an outside number or a person
  const hit = t => !q || String(t || '').toLowerCase().includes(q.toLowerCase())
  const here = dir?.here || {}
  const inScope = x => q || scope === 'all' || (scope === 'brand' ? x.brand === here.brand : (x.brand === here.brand && (!here.location || x.location === here.location)))
  const people = (dir?.people || []).filter(p => hit(p.name) || hit(p.location))
  const exts = (dir?.extensions || []).filter(x => (hit(x.name) || hit(x.role) || hit(x.ext) || hit(x.location)) && inScope(x))
  const groups = (dir?.groups || []).filter(x => (hit(x.name) || hit(x.location)) && inScope(x))
  const queues = (dir?.queues || []).filter(x => hit(x.label) || hit(x.line))
  const numbers = (dir?.numbers || []).filter(x => hit(x.label))
  const hasExt = (dir?.extensions || []).length > 0 || (dir?.groups || []).length > 0
  const ok = kind => may((type === 'conference' ? 'conference_' : 'transfer_') + kind) && !(type === 'conference' && kind === 'queues')
  const canVm = may('send_voicemail')
  const anyXfer = ['agents', 'queues', 'directory', 'external'].some(k => may('transfer_' + k))
  const anyConf = ['agents', 'directory', 'external'].some(k => may('conference_' + k))
  const DOT = { available: '#2F7D5B', on_call: '#C2562A', busy: '#E0A82A', off: '#B9B5AA' }
  const STL = { available: 'Available', on_call: 'On a call', busy: 'Busy', off: 'Off' }
  const rowS = { ...S.row, cursor: 'default' }
  const rings = x => x.rings === 'cell' ? ' · rings cell' : x.rings === 'both' ? ' · computer + cell' : ''
  return (
    <div style={S.xfer}>
      <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
        {[['warm', 'Warm (talk first)'], ['cold', 'Cold (send now)'], ['conference', 'Add to call']].filter(([k]) => (k === 'conference' ? anyConf : anyXfer)).map(([k, l]) => (
          <button key={k} onClick={() => setType(k)} style={{ ...S.tabBtn, ...(type === k ? S.tabOn : {}), flex: 1, fontSize: 11.5 }}>{l}</button>
        ))}
      </div>
      {!dir ? <div style={S.empty}>Loading…</div> : (
        <>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a person, role, extension or department" aria-label="Search a person, role, extension or department" style={S.input} />
          {hasExt && !q && (
            <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
              {[['here', here.location || 'This location'], ['brand', 'All ' + (here.brand || 'brand')], ['all', 'All brands']].map(([k, l]) => (
                <button key={k} onClick={() => setScope(k)} style={{ ...S.tabBtn, ...(scope === k ? S.tabOn : {}), flex: 1, fontSize: 11, padding: '5px 4px' }}>{l}</button>
              ))}
            </div>
          )}
          <div style={{ maxHeight: 260, overflowY: 'auto', marginTop: 6 }}>
            {(ok('directory') || canVm) && groups.length > 0 && <div style={{ ...S.cap, marginTop: 4 }}>Groups · rings whoever is available</div>}
            {(ok('directory') || canVm) && groups.map(g => (
              <div key={g.id} style={rowS}>
                <span><b>{g.name}</b> <span style={{ opacity: 0.6, fontSize: 11.5 }}>· {g.available} of {g.members} available</span></span>
                {g.available > 0 && ok('directory')
                  ? <button disabled={busy} onClick={() => go({ group_id: g.id })} style={S.small}>Transfer</button>
                  : canVm ? <button disabled={busy} onClick={() => vm({ group_id: g.id })} style={S.small}>Voicemail</button> : null}
              </div>
            ))}
            {(ok('directory') || canVm) && exts.length > 0 && <div style={{ ...S.cap, marginTop: 8 }}>People</div>}
            {(ok('directory') || canVm) && exts.map(x => (
              <div key={x.id} style={rowS}>
                <span style={{ minWidth: 0 }}>
                  <span aria-hidden="true" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 8, background: DOT[x.state] || DOT.off, marginRight: 6 }} />
                  <b>{x.name}</b> <span style={{ opacity: 0.6, fontSize: 11.5 }}>{[x.role, x.ext].filter(Boolean).join(' · ')}{x.location && x.location !== here.location ? ' · ' + x.location : ''} · {STL[x.state] || 'Off'}{x.state === 'available' || x.state === 'busy' ? rings(x) : ''}</span>
                </span>
                <span style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  {(x.state === 'available' || x.state === 'busy') && ok('directory') && <button disabled={busy} onClick={() => go({ ext_id: x.id })} style={S.small}>Transfer</button>}
                  {canVm && <button disabled={busy} onClick={() => vm({ ext_id: x.id })} style={S.small}>Voicemail</button>}
                </span>
              </div>
            ))}
            {ok('agents') && (people.length > 0 || !hasExt) && <div style={{ ...S.cap, marginTop: 8 }}>{perms ? 'Agents' : 'CSRs'}</div>}
            {ok('agents') && people.map(p => (
              <button key={p.id} disabled={busy} onClick={() => go({ profile_id: p.id })} style={S.row}>
                <span>{p.name}{p.location ? <span style={{ opacity: 0.6 }}> · {p.location}</span> : null}</span>
                <span style={{ fontSize: 11, color: p.state === 'ready' ? '#15803d' : '#64748b' }}>{p.state === 'ready' ? 'Ready' : p.state === 'on_call' ? 'On a call' : p.state === 'not_ready' ? (p.reason || 'Not ready') : 'Offline'}</span>
              </button>
            ))}
            {people.length === 0 && exts.length === 0 && groups.length === 0 && <div style={S.empty}>{q ? 'Nobody by that name.' : 'Nobody found.'}</div>}
          </div>
          {inbound && ok('queues') && queues.length > 0 && (
            <>
              <div style={{ ...S.cap, marginTop: 8 }}>Send back to a queue</div>
              {queues.map(x => <button key={x.line_id + x.queue} disabled={busy} onClick={() => go({ line_id: x.line_id, queue: x.queue })} style={S.row}><span>{x.label}</span><span style={{ fontSize: 11, opacity: 0.6 }}>{x.line}</span></button>)}
            </>
          )}
          {ok('external') && numbers.length > 0 && (
            <>
              <div style={{ ...S.cap, marginTop: 8 }}>Outside numbers</div>
              {numbers.map((x, n) => <button key={n} disabled={busy} onClick={() => go({ number: x.number, label: x.label })} style={S.row}><span>{x.label}</span><span style={{ fontSize: 11, opacity: 0.6 }}>…{String(x.number).slice(-4)}</span></button>)}
            </>
          )}
          {ok('external') && <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <input value={num} onChange={e => setNum(e.target.value)} placeholder="Other number (admins)" inputMode="tel" style={{ ...S.input, flex: 1 }} />
            <button disabled={busy || num.replace(/\D/g, '').length < 10} onClick={() => go({ number: num })} style={S.small}>Call</button>
          </div>}
          {hasExt && <div style={{ fontSize: 11.5, opacity: 0.75, marginTop: 6 }}>Everyone’s computer and cell ring at once; the first to answer gets the caller. If nobody answers in 25 seconds, the caller comes back to you.</div>}
        </>
      )}
    </div>
  )
}

const S = {
  panel: { position: 'fixed', top: 72, right: 16, bottom: 16, zIndex: 999, width: 380, maxWidth: 'calc(100vw - 32px)', overflowY: 'auto', background: 'light-dark(#fff, #161d21)', color: 'light-dark(#0f172a, #e8eef0)', borderRadius: 14, border: '1px solid light-dark(#dfe6e9, #2a3439)', boxShadow: '0 16px 48px rgba(0,0,0,0.22)', fontFamily: 'inherit' },
  head: { display: 'flex', justifyContent: 'space-between', gap: 10, padding: '12px 14px', background: G, color: '#fff', borderRadius: '16px 16px 0 0' },
  min: { background: 'transparent', border: 'none', color: '#fff', fontSize: 20, cursor: 'pointer', padding: '0 4px', opacity: 0.85 },
  tab: { position: 'fixed', top: 72, right: 16, zIndex: 999, color: '#fff', border: 'none', borderRadius: 999, padding: '8px 14px', fontWeight: 700, fontSize: 13, cursor: 'pointer', boxShadow: '0 6px 20px rgba(0,0,0,0.25)' },
  badges: { display: 'flex', flexWrap: 'wrap', gap: 6, padding: '12px 16px 0' },
  badge: { fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: 'light-dark(#E6F0EA, #222c31)', color: GT },
  badgeBtn: { fontSize: 11.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'light-dark(#fff, #161d21)', color: GT, border: `1px dashed ${GT}`, cursor: 'pointer' },
  controls: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, padding: '12px 16px' },
  ctl: { padding: '0 4px', minHeight: 44, fontSize: 12.5, whiteSpace: 'nowrap', fontWeight: 600, borderRadius: 10, border: '1px solid light-dark(#dfe6e9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'light-dark(#0d1518, #e8eef0)', cursor: 'pointer', fontFamily: 'inherit' },
  pending: { margin: '0 16px 10px', padding: 12, borderRadius: 10, background: 'light-dark(#f4f7f8, #161d21)', border: '1px solid light-dark(#dfe6e9, #2a3439)', fontSize: 13, display: 'grid', gap: 6 },
  xfer: { margin: '0 16px 10px', padding: 12, borderRadius: 10, background: 'light-dark(#f4f7f8, #161d21)', border: '1px solid light-dark(#dfe6e9, #2a3439)' },
  alert: { margin: '0 14px 8px', padding: '8px 10px', borderRadius: 10, background: 'light-dark(#fff7ed, #392813)', color: 'light-dark(#9a3412, #e56f48)', fontSize: 13, fontWeight: 600, border: '1px solid light-dark(#fed7aa, #64492b)' },
  note: { margin: '0 14px 8px', fontSize: 12.5 },
  tabs: { display: 'grid', gridAutoFlow: 'column', gridAutoColumns: '1fr', gap: 2, margin: '4px 16px 0', padding: 3, borderRadius: 10, background: 'light-dark(#f4f7f8, #1b2327)' },
  tabBtn: { padding: '8px 6px', fontSize: 13, fontWeight: 600, border: 'none', borderRadius: 8, background: 'transparent', color: 'light-dark(#245866, #9fb4bb)', cursor: 'pointer', fontFamily: 'inherit' },
  tabOn: { color: GT, fontWeight: 700, background: 'light-dark(#fff, #161d21)', boxShadow: '0 1px 3px rgba(0,0,0,.08)' },
  body: { padding: 16 },
  cap: { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.12em', color: 'light-dark(#245866, #9fb4bb)', marginBottom: 6 },
  next: { padding: '12px 14px', borderRadius: 12, background: 'light-dark(#E6F0EA, #222c31)', color: GT, fontWeight: 700, fontSize: 14.5, lineHeight: 1.45 },
  say: { padding: '12px 14px', borderRadius: 12, background: 'light-dark(#f4f7f8, #161d21)', border: '1px solid light-dark(#dfe6e9, #2a3439)', fontSize: 14, lineHeight: 1.5 },
  chip: { fontSize: 11.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'light-dark(#f1f5f9, #1b2327)', color: 'light-dark(#334155, #b3c1c7)' },
  empty: { fontSize: 13, color: 'light-dark(#64748b, #9fb4bb)', padding: '6px 0' },
  bubble: { maxWidth: '85%', padding: '6px 10px', borderRadius: 12, fontSize: 13, lineHeight: 1.4 },
  box: { padding: 10, borderRadius: 10, background: 'light-dark(#f4f7f8, #161d21)', border: '1px solid light-dark(#dfe6e9, #2a3439)' },
  small: { padding: '0 12px', minHeight: 34, fontSize: 12.5, fontWeight: 600, borderRadius: 8, border: '1px solid light-dark(#dfe6e9, #3a464c)', background: 'light-dark(#fff, #161d21)', cursor: 'pointer', color: 'light-dark(#0d1518, #e8eef0)', fontFamily: 'inherit' },
  input: { width: '100%', boxSizing: 'border-box', padding: '7px 9px', fontSize: 13, borderRadius: 8, border: '1px solid light-dark(#cbd5e1, #3a464c)' },
  row: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', padding: '7px 8px', fontSize: 13, border: 'none', borderBottom: '1px solid light-dark(#eef2f7, #2a3439)', background: 'transparent', cursor: 'pointer', textAlign: 'left', color: 'light-dark(#0f172a, #e8eef0)' },
}
