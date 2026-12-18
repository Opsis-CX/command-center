// ============================================================
//  CxConsole — the agent console for new client portals (Becky 12/17: "I want our phone to look clean").
//  Three columns, one screen:
//    left   — the phone (status, timer, hold / mute / transfer / end), contact details, past contacts
//    center — the voice call: reason, who, when; Send a message; tabs Conversation · Script · Details · Related
//    right  — Turri, our built-in AI: next best action, Ask Turri, and the wrap-up it fills in
//             (close summary, contact reason, resolution, suggested disposition) above the disposition box.
//  Same data and controls as CxCallPanel (which GarageCo keeps). Turri recommendations: edge function turri-assist.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useVoice } from '../lib/voice'
import ScreenRecording from './ScreenRecording'
import { TransferBox } from './CxCallPanel'
import { cxControl, cxAsk } from '../lib/cx'

const ACC = 'var(--gd, #00728A)'
const INK = 'light-dark(#0f172a, #e8eef0)'
const MUT = 'light-dark(#5b6b73, #9fb4bb)'
const LINE = 'light-dark(#e5eaee, #263238)'
const CARD = 'light-dark(#fff, #12191c)'
const SOFT = 'light-dark(#f5f7f9, #1a2327)'
const RED = 'light-dark(#b42318, #ff9b8f)'
const mmss = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`
const hms = s => { s = Math.max(0, s); const h = Math.floor(s / 3600); return `${String(h).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }
const tm = t => (t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '')
const dt = t => (t ? new Date(t).toLocaleString([], { month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—')
const ago = t => { const s = Math.round((Date.now() - new Date(t).getTime()) / 1000); return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString() }
const fmtPhone = p => { const d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (p || '—') }

function Icon({ d, bg }) {
  return <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: 999, background: bg, display: 'inline-grid', placeItems: 'center', flex: 'none' }}>
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg></span>
}
const IC = {
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  contact: 'M4 5h16v14H4zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4M6 16c.6-1.8 1.8-3 3-3s2.4 1.2 3 3M14 9h4M14 13h4',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18',
  chat: 'M4 5h16v11H9l-5 4z',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  wrap: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5',
}
function Card({ icon, color, title, right, children, pad = 16, style }) {
  return (
    <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, boxShadow: '0 1px 2px rgba(15,23,42,.04)', ...style }}>
      {title && <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: `14px ${pad}px 0` }}>
        {icon && <Icon d={IC[icon]} bg={color || ACC} />}
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: INK, flex: 1 }}>{title}</h3>{right}
      </div>}
      <div style={{ padding: pad }}>{children}</div>
    </section>
  )
}
const Field = ({ label, children }) => (
  <div style={{ minWidth: 0 }}>
    <div style={{ fontSize: 12.5, color: MUT, marginBottom: 2 }}>{label}</div>
    <div style={{ fontSize: 14, color: INK, overflowWrap: 'anywhere' }}>{children || '—'}</div>
  </div>
)
const roundBtn = (on, danger) => ({ width: 38, height: 38, borderRadius: 999, border: `1px solid ${on ? 'transparent' : LINE}`, background: danger ? '#e11d48' : on ? 'light-dark(#334155, #cbd5e1)' : CARD, color: on || danger ? 'light-dark(#fff, #0b1418)' : INK, cursor: 'pointer', display: 'grid', placeItems: 'center', fontSize: 15, fontFamily: 'inherit' })

export default function CxConsole({ main }) {
  const voice = useVoice()
  const [iid, setIid] = useState(null)
  const [live, setLive] = useState(null)
  const [lines, setLines] = useState([])
  const [cust, setCust] = useState(null)
  const [tab, setTab] = useState('conv')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [xfer, setXfer] = useState(false)
  const [perms, setPerms] = useState(null)
  const [ended, setEnded] = useState(null)
  const [pushed, setPushed] = useState(null)
  const [streaming, setStreaming] = useState(null)
  const [partial, setPartial] = useState(null)
  const [rebuttal, setRebuttal] = useState(null)
  const [msgMenu, setMsgMenu] = useState(false)
  const [, tick] = useState(0)
  const lastId = useRef(0)
  const trBox = useRef(null)

  // 12/18 (Becky): caller details fill in as they're said — built into the console (no second floating panel).
  // Same data as the old panel (cx_call_details), only the fields that fit customer support.
  const [det, setDet] = useState(null)
  const reset = id => { setDet(null); setIid(id); setLines([]); lastId.current = 0; setLive(null); setCust(null); setEnded(null); setPushed(null); setStreaming(null); setPartial(null); setRebuttal(null); setTab('conv') }
  const active = !!(voice && (voice.busy || voice.inboundCall || voice.incoming))
  useEffect(() => {
    let alive = true
    const run = async () => {
      const { data } = await supabase.rpc('csr_cx_my_call')
      if (alive && data?.interaction_id && data.status === 'connected' && data.interaction_id !== iid) reset(data.interaction_id)
    }
    run(); const t = setInterval(run, active ? 2500 : 12000)
    return () => { alive = false; clearInterval(t) }
  }, [active, iid])
  useEffect(() => {
    const onSaved = () => { setIid(null); setEnded(null); setLive(null) }
    window.addEventListener('cx-dispo-saved', onSaved)
    return () => window.removeEventListener('cx-dispo-saved', onSaved)
  }, [])
  useEffect(() => { if (!iid) { setPerms(null); return } supabase.rpc('cx_my_agent_perms', { p_interaction: iid }).then(({ data }) => setPerms(data || null)) }, [iid])

  const load = useCallback(async () => {
    if (!iid) return
    const { data, error } = await supabase.rpc('csr_cx_live', { p_interaction: iid, p_after: lastId.current })
    if (error) { setErr(error.message); return }
    setLive(data)
    const add = data?.transcript || []
    if (add.length) { lastId.current = Math.max(lastId.current, add[add.length - 1].id); setLines(l => { const have = new Set(l.map(x => x.id)); return [...l, ...add.filter(x => !have.has(x.id))].slice(-400) }) }
    const st = data?.interaction?.status
    if (st && ['ended', 'survey', 'callback', 'abandoned'].includes(st)) setEnded(iid)
  }, [iid])
  useEffect(() => { if (!iid) return; load(); const t = setInterval(load, ended ? 6000 : 2000); return () => clearInterval(t) }, [iid, load, ended])
  useEffect(() => {
    if (!iid) return
    let ch = null, dead = false
    ;(async () => {
      try { const { data } = await supabase.auth.getSession(); if (data?.session?.access_token) await supabase.realtime.setAuth(data.session.access_token) } catch { /* */ }
      if (dead) return
      ch = supabase.channel(`cx:${iid}`, { config: { private: true } })
        .on('broadcast', { event: 'partial' }, ({ payload }) => setPartial(payload))
        .on('broadcast', { event: 'line' }, ({ payload }) => {
          setPartial(p => (p && p.speaker === payload.speaker ? null : p))
          if (payload?.id) { lastId.current = Math.max(lastId.current, payload.id); setLines(l => (l.some(x => x.id === payload.id) ? l : [...l, payload].slice(-400))) }
        })
        .on('broadcast', { event: 'assist_partial' }, ({ payload }) => setStreaming(payload))
        .on('broadcast', { event: 'assist' }, ({ payload }) => { setPushed(payload); setStreaming(null) })
        .on('broadcast', { event: 'rebuttal' }, ({ payload }) => setRebuttal({ ...payload, at: Date.now() }))
        .on('broadcast', { event: 'wrap' }, () => load())
        .on('broadcast', { event: 'details' }, ({ payload }) => setDet(d => ({ ...(d || {}), ...payload })))
        .subscribe()
    })()
    return () => { dead = true; if (ch) supabase.removeChannel(ch) }
  }, [iid, load])
  useEffect(() => { if (iid) supabase.rpc('csr_cx_customer', { p_interaction: iid }).then(({ data }) => setCust(data || null)) }, [iid])
  useEffect(() => {
    if (!iid) return
    const seed = () => supabase.rpc('cx_details_seed', { p_interaction: iid }).then(({ data }) => { if (data) setDet(d => ({ ...(d || {}), ...data })) })
    seed(); if (ended) return
    const t = setInterval(seed, 3000); return () => clearInterval(t)
  }, [iid, ended])
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  useEffect(() => { const b = trBox.current; if (b) b.scrollTop = b.scrollHeight }, [lines, partial, tab])

  const i = live?.interaction
  const parts = live?.participants || []
  const customer = parts.find(p => p.kind === 'customer' && !p.left_at)
  const pending = parts.filter(p => ['transfer', 'external'].includes(p.kind) && !p.left_at)
  const assist = useMemo(() => {
    const polled = [...(live?.assist || [])].reverse().find(a => a.kind === 'assist')
    if (pushed && (!polled || pushed.id >= polled.id)) return pushed.payload
    return polled?.payload || null
  }, [live, pushed])
  useEffect(() => { window.dispatchEvent(new CustomEvent('cx-covered', { detail: { checklist: assist?.checklist || [], fields: {}, doors: [] } })) }, [assist?.checklist])
  useEffect(() => { if (assist?.step_no) window.dispatchEvent(new CustomEvent('cx-step', { detail: { step_no: assist.step_no } })) }, [assist])
  const aiWrap = useMemo(() => [...(live?.assist || [])].reverse().find(a => a.kind === 'wrap')?.payload || i?.ai_wrap || null, [live, i])
  const liveNow = !!i && ['connected', 'held'].includes(i.status)
  const may = k => !perms || perms[k] !== false
  const mayXfer = ['transfer_agents', 'transfer_queues', 'transfer_directory', 'transfer_external', 'conference_agents', 'conference_directory', 'conference_external'].some(may)
  const showing = !!(iid && i && (liveNow || ended))
  useEffect(() => { document.body.classList.toggle('cx-docked', showing); if (showing) voice?.setOpen?.(false); return () => document.body.classList.remove('cx-docked') }, [showing]) // eslint-disable-line react-hooks/exhaustive-deps

  // 12/18 (Becky): End Call did nothing when the browser blocked its "End this call?" popup. Now: tap twice (no popup),
  // hang up this browser's phone leg right away, then close the conference on the server.
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [confirmSpam, setConfirmSpam] = useState(false)
  useEffect(() => { if (!confirmEnd) return; const t = setTimeout(() => setConfirmEnd(false), 4000); return () => clearTimeout(t) }, [confirmEnd])
  async function endCall() {
    if (!confirmEnd) { setConfirmEnd(true); return }
    setConfirmEnd(false); setBusy('end'); setErr('')
    try { voice?.hangUp?.() } catch { /* */ }
    try { await cxControl('end', iid, {}) } catch (e) { if (!/ended/i.test(e.message)) setErr(e.message) }
    try { await load() } catch { /* */ }
    setBusy('')
  }
  async function act(action, extra = {}, label = action) {
    setBusy(label); setErr('')
    try { await cxControl(action, iid, extra); await load() } catch (e) { setErr(e.message) } finally { setBusy('') }
  }
  const talk = i?.answered_at ? Math.round((Date.now() - new Date(i.answered_at).getTime()) / 1000) : 0
  const name = i?.customer_name || cust?.name || det?.fields?.name?.value || 'Caller'
  const sentiment = Number(assist?.sentiment)

  // ---------- left: phone, contact, past contacts ----------
  const left = (
    <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
      <Card icon="phone" color="var(--gd, #00728A)" title="Phone" right={i?.recording_sid || i?.recording_paused
        ? <span style={{ fontSize: 12.5, color: MUT, display: 'inline-flex', alignItems: 'center', gap: 6 }}>Recording
            <span style={{ width: 34, height: 20, borderRadius: 999, background: i.recording_paused ? 'light-dark(#cbd5e1, #3a464c)' : 'var(--gd, #00728A)', position: 'relative' }}>
              <span style={{ position: 'absolute', top: 2, left: i.recording_paused ? 2 : 16, width: 16, height: 16, borderRadius: 999, background: '#fff', transition: 'left .15s' }} /></span></span> : null}>
        {!i ? <div style={{ color: MUT, fontSize: 14 }}>{active ? 'Connecting the call…' : 'Waiting for the next call…'}</div> : (
          <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, padding: '3px 9px', borderRadius: 6, background: liveNow ? (i.status === 'held' ? 'light-dark(#fef3c7, #393213)' : 'color-mix(in srgb, var(--gd, #00728A) 14%, transparent)') : SOFT, color: liveNow ? (i.status === 'held' ? 'light-dark(#92400e, #e5b04a)' : 'var(--gd, #00728A)') : MUT }}>
                {liveNow ? (i.status === 'held' ? 'On hold' : 'Connected') : 'Ended'}</span>
              <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 800, fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {liveNow && <span style={{ width: 8, height: 8, borderRadius: 99, background: '#e11d48' }} />}{hms(liveNow ? talk : (i.talk_secs || talk))}</span>
            </div>
            <div><div style={{ fontWeight: 800, fontSize: 15 }}>{fmtPhone(i.customer_phone)}</div><div style={{ fontSize: 13, color: MUT }}>{i.direction === 'in' ? 'Inbound' : 'Outbound'}{i.queue ? ` · ${i.queue[0].toUpperCase() + i.queue.slice(1)} queue` : ''}</div></div>
            {liveNow && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {(may('hold') || i.status === 'held') && <button title={i.status === 'held' ? 'Resume' : 'Hold'} disabled={!!busy || !customer} onClick={() => act(i.status === 'held' ? 'unhold' : 'hold', {}, 'hold')} style={roundBtn(i.status === 'held')}>{i.status === 'held' ? '▶' : '❚❚'}</button>}
                <button title={voice?.muted ? 'Unmute' : 'Mute'} onClick={() => voice?.toggleMute()} style={roundBtn(voice?.muted)}>{voice?.muted ? '🔇' : '🎙'}</button>
                {mayXfer && <button title="Transfer" disabled={!!busy} onClick={() => setXfer(x => !x)} style={roundBtn(xfer)}>⇄</button>}
                {(may('pause_recording') || i.recording_paused) && <button title={i.recording_paused ? 'Resume recording' : 'Pause recording (card details)'} disabled={!!busy || !i.recording_sid} onClick={() => act(i.recording_paused ? 'resume_recording' : 'pause_recording', {}, 'rec')} style={roundBtn(i.recording_paused)}>⏺</button>}
                <span style={{ flex: 1 }} />
                <button disabled={busy === 'end'} onClick={endCall} style={{ border: 0, background: '#e11d48', color: '#fff', borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>{busy === 'end' ? 'Ending…' : confirmEnd ? 'Tap again to end' : 'End Call'}</button>
              </div>
            )}
            {liveNow && <div style={{ display: 'flex', gap: 12, fontSize: 12.5 }}>
              <button disabled={!!busy || i.needs_help} onClick={async () => { const { error } = await supabase.rpc('csr_cx_raise_hand', { p_interaction: iid, p_note: null }); setErr(error ? error.message : 'Your supervisor was notified.') }} style={linkBtn}>{i.needs_help ? 'Help asked' : '✋ Need help'}</button>
              {i.direction === 'in' && <button disabled={!!busy} onClick={async () => { if (!confirmSpam) { setConfirmSpam(true); setTimeout(() => setConfirmSpam(false), 4000); return } setConfirmSpam(false); const { error } = await supabase.rpc('cx_block_from_call', { p_interaction: iid, p_reason: null }); if (error) { setErr(error.message); return } try { await cxControl('end', iid, {}) } catch { /* */ } setErr('Number blocked for 30 days.'); load() }} style={linkBtn}>{confirmSpam ? '⛔ Tap again to block' : '⛔ Spam'}</button>}
            </div>}
            {pending.map(p => (
              <div key={p.id} style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><b>{p.label}</b> · {p.status === 'ringing' ? 'ringing…' : 'on the line'}
                {p.status === 'connected' && <button style={smallBtn} onClick={() => act('complete_transfer', {}, 'done')}>Complete transfer</button>}
                <button style={smallBtn} onClick={() => act('cancel_transfer', { participant_id: p.id }, 'cancel')}>{p.status === 'connected' ? 'Drop' : 'Cancel'}</button></div>
            ))}
          </div>
        )}
        {xfer && liveNow && <div style={{ marginTop: 10 }}><TransferBox iid={iid} perms={perms} onDone={() => { setXfer(false); load() }} onErr={setErr} inbound={i.direction === 'in'} /></div>}
        {err && <div style={{ marginTop: 8, fontSize: 13, color: /notified|blocked/.test(err) ? 'var(--gd, #00728A)' : RED }}>{err}</div>}
        {iid && <ScreenRecording iid={iid} paused={!!i?.recording_paused} ended={!!ended} />}
      </Card>
      {i && <Card icon="contact" color="#7c3aed" title="Caller Details">
        <CallerCapture iid={iid} det={det} setDet={setDet} fallbackName={name} fallbackPhone={fmtPhone(i.customer_phone)} locked={!!det?.finalized_at} />
        <div style={{ display: 'flex', gap: 16, marginTop: 10, fontSize: 12.5, color: MUT }}>
          <span>Past contacts: <b style={{ color: INK }}>{(cust?.history || []).length}</b></span>
          <span>Last contact: <b style={{ color: INK }}>{cust?.history?.[0]?.at ? ago(cust.history[0].at) : 'First call'}</b></span>
        </div>
      </Card>}
      {i && (cust?.history || []).length > 0 && <Card icon="clock" color="#db2777" title="Case History">
        <div style={{ display: 'grid', gap: 8 }}>
          {cust.history.slice(0, 6).map((h, n) => (
            <div key={n} style={{ borderBottom: n < 5 ? `1px solid ${LINE}` : 0, paddingBottom: 8 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>{h.kind}{h.status ? ` · ${h.status}` : ''}</div>
              <div style={{ fontSize: 12.5, color: MUT }}>{[h.at ? ago(h.at) : null, h.who].filter(Boolean).join(' · ')}</div>
              {h.summary && <div style={{ fontSize: 13, marginTop: 2 }}>{h.summary}</div>}
            </div>
          ))}
        </div>
      </Card>}
    </div>
  )

  // ---------- center: the voice call ----------
  const MSG = [['SMS text', 'Awaiting SMS registration (10DLC) to complete'], ['WhatsApp', 'Awaiting WhatsApp Business connection to complete'], ['Email', 'Awaiting email connection to complete'], ['Visual assist link', 'Awaiting video connection to complete']]
  const center = (
    <div style={{ display: 'grid', gap: 14, alignContent: 'start', minWidth: 0 }}>
      {i && <Card>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <Icon d={IC.phone} bg="var(--gd, #00728A)" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: MUT }}>Voice Call</div>
            <h2 style={{ margin: '2px 0 0', fontSize: 24, fontWeight: 700, letterSpacing: '-.01em' }}>{wrapReason(i) || assist?.topic || (i.direction === 'in' ? 'Customer support call' : 'Outbound call')}</h2>
          </div>
          <div style={{ position: 'relative' }}>
            <button onClick={() => setMsgMenu(m => !m)} style={{ ...pillBtn, display: 'inline-flex', gap: 8, alignItems: 'center' }}>Send a Message <span style={{ borderLeft: `1px solid ${LINE}`, paddingLeft: 8 }}>▾</span></button>
            {msgMenu && <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 30, width: 300, background: CARD, border: `1px solid ${LINE}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,.16)', padding: 6 }}>
              {MSG.map(([l, w]) => <div key={l} style={{ padding: '9px 10px', borderRadius: 8 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{l}</div><div style={{ fontSize: 12, fontWeight: 800, color: RED }}>{w}</div></div>)}
            </div>}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 14, marginTop: 16 }}>
          <Field label="Contact"><span style={{ color: ACC, textDecoration: 'underline', textUnderlineOffset: 3 }}>{name}</span></Field>
          <Field label="Call Type">{i.direction === 'in' ? 'Inbound' : 'Outbound'}</Field>
          <Field label="Caller Contact Info">{fmtPhone(i.customer_phone)}</Field>
          <Field label="Call Started">{dt(i.answered_at || i.created_at)}</Field>
        </div>
      </Card>}
      <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, minWidth: 0 }}>
        <div role="tablist" style={{ display: 'flex', gap: 6, borderBottom: `1px solid ${LINE}`, padding: '0 14px' }}>
          {[['conv', 'Conversation'], ['script', 'Script'], ['details', 'Details'], ['related', 'Related']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={{ border: 0, background: 'none', padding: '14px 12px 12px', fontSize: 15, fontWeight: tab === k ? 800 : 600, color: tab === k ? INK : MUT, borderBottom: `3px solid ${tab === k ? ACC : 'transparent'}`, marginBottom: -1, cursor: 'pointer', fontFamily: 'inherit' }}>{l}</button>
          ))}
        </div>
        <div style={{ display: tab === 'script' ? 'block' : 'none', padding: 12 }}>{main}</div>
        {tab === 'conv' && (
          <div style={{ padding: 14 }}>
            <div style={{ border: `1px solid ${LINE}`, borderRadius: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: `1px solid ${LINE}` }}><Icon d={IC.chat} bg="#0d9488" /><b style={{ fontSize: 15 }}>Conversation</b>
                <span style={{ flex: 1 }} />{i && (i.transcribing ? <span style={{ fontSize: 12.5, color: MUT }}>● Live transcript</span> : liveNow ? <button style={smallBtn} onClick={() => act('transcribe_on', {}, 'tr')}>Turn on live transcript</button> : null)}</div>
              <div ref={trBox} style={{ maxHeight: 'calc(100vh - 430px)', minHeight: 260, overflowY: 'auto', padding: '14px 16px', display: 'grid', gap: 12, alignContent: 'start' }}>
                {i && <div style={{ textAlign: 'center', fontSize: 12.5, color: MUT }}>Agent joined the conversation · {tm(i.answered_at || i.created_at)}</div>}
                {!i && <div style={{ textAlign: 'center', color: MUT, padding: 40 }}>The conversation shows here, live, as soon as a call connects.</div>}
                {i && lines.length === 0 && <div style={{ textAlign: 'center', color: MUT, fontSize: 13.5 }}>{i.transcribing ? 'Listening…' : 'No transcript on this call yet.'}</div>}
                {[...lines, ...(partial && liveNow ? [{ id: 'p', speaker: partial.speaker, text: partial.text + ' …', live: true }] : [])].map(l => {
                  const agent = l.speaker !== 'customer'
                  return (
                    <div key={l.id} style={{ display: 'grid', justifyItems: agent ? 'end' : 'start', opacity: l.live ? 0.65 : 1 }}>
                      <div style={{ maxWidth: '72%', padding: '10px 14px', borderRadius: 12, fontSize: 14.5, lineHeight: 1.45, background: agent ? 'light-dark(#5f6b73, #3c4a52)' : 'light-dark(#eef1f4, #1f292e)', color: agent ? '#fff' : INK }}>{l.text}</div>
                      <div style={{ fontSize: 11.5, color: MUT, marginTop: 3 }}>{agent ? 'Agent' : fmtPhone(i?.customer_phone)}{l.at ? ` · ${tm(l.at)}` : ''}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}
        {tab === 'details' && i && (
          <div style={{ padding: 16, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 16 }}>
            <Field label="Line">{i.line_name}</Field><Field label="Queue">{i.queue}</Field><Field label="Agent">{i.agent_name}</Field>
            <Field label="Waited">{i.wait_secs != null ? mmss(i.wait_secs) : '—'}</Field><Field label="Talk time">{mmss(liveNow ? talk : (i.talk_secs || 0))}</Field><Field label="On hold">{mmss(i.hold_secs || 0)}</Field>
            <Field label="Recording">{i.recording_paused ? 'Paused' : i.recording_sid ? 'On' : 'Off'}</Field><Field label="Live transcript">{i.transcribing ? 'On' : 'Off'}</Field>
            <Field label="Caller mood">{Number.isFinite(sentiment) ? (sentiment >= 0.3 ? '🙂 Positive' : sentiment <= -0.3 ? '🙁 Upset' : '😐 Neutral') : '—'}</Field>
          </div>
        )}
        {tab === 'related' && (
          <div style={{ padding: 16, display: 'grid', gap: 10 }}>
            {!(cust?.history || []).length && <div style={{ color: MUT }}>No earlier calls from this number.</div>}
            {(cust?.history || []).map((h, n) => (
              <div key={n} style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{h.kind} · {h.at ? dt(h.at) : ''}</div>
                <div style={{ fontSize: 13, color: MUT }}>{[h.status, h.who, h.secs ? `${Math.round(h.secs / 60)} min` : null].filter(Boolean).join(' · ')}</div>
                {h.summary && <div style={{ fontSize: 13.5, marginTop: 4 }}>{h.summary}</div>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )

  const right = (
    <div style={{ display: 'grid', gap: 14, alignContent: 'start', position: 'sticky', top: 12 }}>
      <TurriPanel iid={iid} live={liveNow} ended={!!ended} assist={assist} streaming={streaming} rebuttal={rebuttal} aiWrap={aiWrap} hasLines={lines.length > 0} />
      <div id="csr-dispo-slot" />
    </div>
  )

  return (
    <div className="cx-console" style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 300px) minmax(0, 1fr) minmax(300px, 360px)', gap: 14, marginTop: 12, alignItems: 'start', color: INK }}>
      <style>{'@media (max-width: 1180px){.cx-console{grid-template-columns:minmax(0,1fr) !important}}'}</style>
      {left}{center}{right}
    </div>
  )
}
const wrapReason = i => i?.pending?.wrapup?.contact_reason || null
const linkBtn = { border: 0, background: 'none', color: MUT, cursor: 'pointer', padding: 0, fontFamily: 'inherit', fontSize: 12.5, fontWeight: 600 }
const smallBtn = { border: `1px solid ${LINE}`, background: CARD, color: INK, borderRadius: 8, padding: '4px 10px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }
const pillBtn = { border: `1px solid ${LINE}`, background: CARD, color: ACC, borderRadius: 999, padding: '8px 14px', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }

// ---------- Turri: next best action, Ask Turri, wrap-up ----------
function TurriPanel({ iid, live, ended, assist, streaming, rebuttal, aiWrap, hasLines }) {
  const [rec, setRec] = useState(null)
  const [wrap, setWrap] = useState({ close_summary: '', contact_reason: '', resolution: '' })
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [ans, setAns] = useState(null)
  const autoRan = useRef(null)

  useEffect(() => { setRec(null); setWrap({ close_summary: '', contact_reason: '', resolution: '' }); setAns(null); setMsg(''); autoRan.current = null }, [iid])
  useEffect(() => {
    if (!iid) return
    supabase.rpc('turri_call_ctx', { p_interaction: iid }).then(({ data }) => { if (data?.wrapup) setWrap(w => ({ ...w, ...Object.fromEntries(Object.entries(data.wrapup).filter(([k]) => ['close_summary', 'contact_reason', 'resolution'].includes(k))) })) })
  }, [iid])
  useEffect(() => { if (aiWrap?.summary) setWrap(w => (w.close_summary ? w : { ...w, close_summary: aiWrap.summary })) }, [aiWrap?.summary])

  const getRecs = useCallback(async () => {
    if (!iid) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('turri-assist', { body: { interaction_id: iid } })
    setBusy(false)
    if (error || data?.error) { setMsg(data?.error || 'Turri couldn’t answer just now. Try again.'); return }
    const r = data.rec || {}
    setRec(r)
    const next = { close_summary: r.close_summary || '', contact_reason: r.contact_reason || '', resolution: r.resolution || '' }
    setWrap(next)
    supabase.rpc('turri_wrap_save', { p_interaction: iid, p_wrap: next }).then(() => {})
    if (r.disposition) window.dispatchEvent(new CustomEvent('turri-dispo', { detail: { label: r.disposition, notes: r.close_summary } }))
  }, [iid])
  // when the call ends, Turri fills in the wrap-up on its own
  useEffect(() => { if (ended && hasLines && iid && autoRan.current !== iid) { autoRan.current = iid; getRecs() } }, [ended, hasLines, iid, getRecs])

  const save = async (k, v) => { const w = { ...wrap, [k]: v }; setWrap(w); setEditing(null); if (iid) await supabase.rpc('turri_wrap_save', { p_interaction: iid, p_wrap: w }) }
  async function ask(e) {
    e.preventDefault(); const t = q.trim(); if (!t || !iid) return
    setAns({ q: t, answer: '…' })
    try { const r = await cxAsk(iid, t); setAns({ q: t, ...r }) } catch (er) { setAns({ q: t, answer: er.message }) }
  }
  const nba = streaming?.next || assist?.next || rec?.next_best_action
  const say = streaming?.say || assist?.say || rec?.say

  return (
    <>
      <section style={{ borderRadius: 16, overflow: 'hidden', border: `1px solid ${LINE}`, background: CARD }}>
        <div style={{ background: 'linear-gradient(135deg, light-dark(#dff3f7, #0f2a31), light-dark(#eef6ff, #142033))', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 999, background: ACC, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 900, fontSize: 16 }}>✦</span>
          <div style={{ flex: 1 }}><div style={{ fontWeight: 800, fontSize: 16 }}>Next Best Action</div><div style={{ fontSize: 12.5, color: MUT }}>Turri · listening to this call</div></div>
          {streaming && <span style={{ fontSize: 12, color: ACC, fontWeight: 700 }}>● live</span>}
        </div>
        <div style={{ padding: 16, display: 'grid', gap: 10 }}>
          {!iid ? <div style={{ color: MUT, fontSize: 14 }}>Turri’s suggestions show here during a call.</div>
            : nba ? (<>
              <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.4 }}>{nba}</div>
              {say && <div style={{ fontSize: 14, background: SOFT, borderRadius: 10, padding: '10px 12px', lineHeight: 1.45 }}><span style={{ fontSize: 11.5, fontWeight: 800, color: MUT, display: 'block', marginBottom: 2 }}>SAY</span>“{say}”</div>}
              {assist?.play?.line && <div style={{ fontSize: 13, color: MUT }}><b>Top agents say:</b> “{assist.play.line}”</div>}
            </>) : <div style={{ color: MUT, fontSize: 14 }}>{live ? 'Turri doesn’t have a recommendation yet — it will as the caller explains.' : 'No recommendations for this call.'}</div>}
          {rebuttal && live && <div style={{ background: 'light-dark(#fef9c3, #393613)', borderRadius: 10, padding: '10px 12px', fontSize: 14 }}><div style={{ fontSize: 12, fontWeight: 800, color: 'light-dark(#854d0e, #e0c35a)' }}>They asked: {rebuttal.q}</div>“{rebuttal.a}”</div>}
          {iid && <form onSubmit={ask} style={{ display: 'flex', gap: 6 }}>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask Turri… (e.g. what's the return window?)" style={{ flex: 1, minWidth: 0, border: `1px solid ${LINE}`, borderRadius: 10, padding: '8px 10px', fontSize: 13.5, background: CARD, color: INK, fontFamily: 'inherit' }} />
            <button type="submit" disabled={!q.trim()} style={smallBtn}>Ask</button>
          </form>}
          {ans && <div style={{ fontSize: 13.5, background: SOFT, borderRadius: 10, padding: '10px 12px' }}><div style={{ fontSize: 12, fontWeight: 800, color: MUT, display: 'flex', justifyContent: 'space-between' }}>{ans.q}<button onClick={() => setAns(null)} style={linkBtn} aria-label="Close">×</button></div>{ans.answer}{ans.say && <div style={{ marginTop: 4, fontWeight: 700 }}>“{ans.say}”</div>}</div>}
        </div>
      </section>

      <Card icon="wrap" color="#be185d" title="Wrap-Up">
        <button disabled={!iid || busy} onClick={getRecs} style={{ width: '100%', border: `1px solid ${LINE}`, background: CARD, color: INK, borderRadius: 999, padding: '10px 14px', fontWeight: 700, fontSize: 14, cursor: iid ? 'pointer' : 'default', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <span style={{ color: ACC }}>✦</span>{busy ? 'Turri is writing…' : 'Get Turri Recommendations'}</button>
        {msg && <div style={{ fontSize: 13, color: RED, marginTop: 8 }}>{msg}</div>}
        <div style={{ marginTop: 6 }}>
          {[['close_summary', 'Close Summary', 'A short summary of the call for the record.'], ['contact_reason', 'Contact Reason', 'Why the customer contacted us, in a few words.'], ['resolution', 'Resolution', 'What was done, or what is still open.']].map(([k, l, tip]) => (
            <div key={k} style={{ borderBottom: `1px solid ${LINE}`, padding: '12px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <b style={{ fontSize: 14 }}>{l}</b><span title={tip} style={{ width: 16, height: 16, borderRadius: 99, background: 'light-dark(#475569, #9fb4bb)', color: 'light-dark(#fff, #0b1418)', fontSize: 10.5, display: 'inline-grid', placeItems: 'center', cursor: 'help', fontWeight: 800 }}>i</span>
                <span style={{ flex: 1 }} />
                {iid && editing !== k && <button onClick={() => setEditing(k)} style={linkBtn} aria-label={`Edit ${l}`}>✎</button>}
              </div>
              {editing === k
                ? <textarea autoFocus defaultValue={wrap[k]} rows={k === 'contact_reason' ? 1 : 3} onBlur={e => save(k, e.target.value)} style={{ width: '100%', boxSizing: 'border-box', marginTop: 6, border: `1px solid ${ACC}`, borderRadius: 8, padding: 8, fontSize: 13.5, fontFamily: 'inherit', background: CARD, color: INK, resize: 'vertical' }} />
                : wrap[k] ? <div style={{ fontSize: 13.5, marginTop: 4, lineHeight: 1.45 }}>{wrap[k]}</div> : null}
            </div>
          ))}
        </div>
        {rec?.disposition && <div style={{ marginTop: 10, fontSize: 13 }}>Turri suggests: <b>{rec.disposition}</b> <span style={{ color: MUT }}>— you pick the disposition below.</span></div>}
        {(rec?.follow_ups || []).length > 0 && <div style={{ marginTop: 8, fontSize: 13 }}><b>Follow-ups</b>{rec.follow_ups.map((f, n) => <div key={n}>• {f}</div>)}</div>}
      </Card>
    </>
  )
}

// ---------- caller details: fill in as they're said, read back, tap ✓ ----------
const CAP_ROWS = [['name', 'Name'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Address'], ['issue', 'Reason for call']]
function CallerCapture({ iid, det, setDet, fallbackName, fallbackPhone, locked }) {
  const [edit, setEdit] = useState(null)
  const [val, setVal] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const f = det?.fields || {}
  async function save(field, value) {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('cx_details_set', { p_interaction: iid, p_field: field, p_value: value, p_doors: null })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setDet(d => ({ ...(d || {}), ...data })); setEdit(null)
  }
  const dot = st => st === 'confirmed' || st === 'edited'
    ? <span style={{ color: 'var(--gd, #00728A)', fontWeight: 800 }} aria-label="Confirmed">✓</span>
    : st === 'heard' ? <span style={{ color: '#b45309', fontWeight: 800 }} aria-label="Heard, read it back">●</span>
    : <span style={{ color: '#94a3b8' }} aria-label="Not heard yet">○</span>
  return (
    <div style={{ display: 'grid', gap: 2 }}>
      <div style={{ fontSize: 12, color: MUT, marginBottom: 4 }}>Fills in as the caller says it. Read it back, then tap ✓.</div>
      {CAP_ROWS.map(([k, label]) => {
        const r = f[k]
        const shown = r?.value || (k === 'name' && fallbackName !== 'Caller' ? fallbackName : k === 'phone' ? fallbackPhone : '')
        return (
          <div key={k} style={{ display: 'grid', gridTemplateColumns: '16px 74px minmax(0,1fr) auto', gap: 8, alignItems: 'center', padding: '6px 4px', borderBottom: `1px solid ${LINE}`, borderRadius: 6, background: r?.status === 'heard' ? 'light-dark(#fffbeb, #2a2213)' : 'transparent' }}>
            {dot(r?.status || (k === 'phone' && shown ? 'confirmed' : null))}
            <span style={{ fontSize: 12, color: MUT }}>{label}</span>
            {edit === k ? (
              <form onSubmit={e => { e.preventDefault(); if (val.trim()) save(k, val.trim()) }} style={{ display: 'flex', gap: 4, gridColumn: 'span 2' }}>
                <input autoFocus value={val} onChange={e => setVal(e.target.value)} aria-label={label} style={{ flex: 1, minWidth: 0, border: `1px solid ${LINE}`, borderRadius: 6, padding: '4px 6px', font: 'inherit', fontSize: 13, background: CARD, color: INK }} />
                <button type="submit" disabled={busy || !val.trim()} style={smallBtn}>Save</button>
                <button type="button" onClick={() => setEdit(null)} style={smallBtn}>×</button>
              </form>
            ) : (
              <>
                <span style={{ fontSize: 13.5, fontWeight: shown ? 600 : 400, color: shown ? INK : MUT, overflowWrap: 'anywhere' }}>{shown || 'Not heard yet'}</span>
                <span style={{ display: 'flex', gap: 4 }}>
                  {r?.status === 'heard' && !locked && <button disabled={busy} onClick={() => save(k, null)} aria-label={`Confirm ${label}`} style={{ ...smallBtn, background: 'var(--gd, #00728A)', borderColor: 'var(--gd, #00728A)', color: '#fff' }}>✓</button>}
                  {!locked && <button disabled={busy} onClick={() => { setEdit(k); setVal(r?.value || shown || '') }} style={smallBtn}>{shown ? 'Edit' : 'Add'}</button>}
                </span>
              </>
            )}
          </div>
        )
      })}
      {msg && <div style={{ fontSize: 12.5, color: RED, marginTop: 4 }}>{msg}</div>}
    </div>
  )
}
