// ============================================================
//  ExtensionCard — 12/15 (Becky). For people with an extension (GMs, sales, technicians, billing, office).
//  Shows on their phone page (CsrPhone), on a computer or on their cell's browser:
//    • Status: Available / Busy / Off (Busy turns on by itself during a call; Off sends callers to voicemail)
//    • Where calls ring: this computer, my cell, or both (first to answer wins; a cell must press 1)
//    • Call customer: we ring you first (cell or computer), then connect the customer with the brand's number. Recorded.
//    • Recent calls and voicemail (yours and your groups')
//  Data: csr_ext_me / csr_ext_set / csr_ext_vm_heard (RPC) and the cx-ext edge function (bridge, cancel, voicemail audio).
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useVoice } from '../lib/voice'

const fmtPhone = v => { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (v || '') }
const tme = ts => { if (!ts) return ''; const d = new Date(ts), today = new Date().toDateString() === d.toDateString(); return d.toLocaleString('en-US', today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }
const mmss = s => (s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)
const LOOK = {
  available: { label: 'Available', color: '#1F5A41', bg: 'light-dark(#E3F2E9, #16302a)' },
  on_call: { label: 'On a call', color: '#A8441A', bg: 'light-dark(#FBE7DC, #3a2418)' },
  busy: { label: 'Busy', color: '#8A5A00', bg: 'light-dark(#FBF0DC, #3a3018)' },
  off: { label: 'Off', color: 'light-dark(#5F6763, #b3c1c7)', bg: 'light-dark(#F1EEE8, #22292c)' },
}

async function extFn(body) {
  const { data, error } = await supabase.functions.invoke('cx-ext', { body })
  if (error) { let m = 'That didn’t work. Try again.'; try { const j = await error.context?.json?.(); if (j?.error) m = j.error } catch { /* */ } throw new Error(m) }
  if (data?.error) throw new Error(data.error)
  return data
}

export default function ExtensionCard({ accent = '#14302A' }) {
  const voice = useVoice()
  const [me, setMe] = useState(undefined)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [cellEdit, setCellEdit] = useState(null)
  const [to, setTo] = useState('')
  const [via, setVia] = useState(null)
  const [outCall, setOutCall] = useState(null)
  const [audio, setAudio] = useState({})
  const [showAll, setShowAll] = useState(false)
  const alive = useRef(true)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('csr_ext_me')
    if (!alive.current) return
    if (error) { if (!/CSR403|not available/i.test(error.message || '')) setErr(error.message); setMe(null); return }
    setMe(data || null)
  }, [])
  useEffect(() => { alive.current = true; load(); const t = setInterval(load, 15000); return () => { alive.current = false; clearInterval(t) } }, [load])

  // ring this browser for transfers while Available/Busy and ringing on the computer
  const wantWeb = !!me && me.status !== 'off' && (me.ring_on === 'web' || me.ring_on === 'both')
  useEffect(() => { if (me === undefined || !voice?.setExtOnline) return; voice.setExtOnline(wantWeb) }, [wantWeb, me === undefined]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { voice?.setExtOnline?.(false) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (me === undefined || me === null) return err ? <div style={S.err}>{err}</div> : null

  async function save(patch, tag) {
    setBusy(tag); setErr('')
    try {
      const { data, error } = await supabase.rpc('csr_ext_set', { p_status: patch.status ?? null, p_ring_on: patch.ring_on ?? null, p_cell: patch.cell ?? null })
      if (error) throw error
      setMe(data); if (patch.cell !== undefined) setCellEdit(null)
    } catch (e) { setErr(e.message || 'Could not save.') } finally { setBusy('') }
  }
  async function callCustomer() {
    setBusy('call'); setErr('')
    try {
      const r = await extFn({ action: 'bridge', to, via: via || undefined })
      setOutCall({ id: r.call_id, via: r.via, to })
      setTimeout(load, 4000)
    } catch (e) { setErr(e.message) } finally { setBusy('') }
  }
  async function cancelCall() {
    if (!outCall) return
    try { await extFn({ action: 'cancel', call_id: outCall.id }) } catch { /* already over */ }
    setOutCall(null); load()
  }
  async function play(v) {
    if (audio[v.id]) return
    setAudio(a => ({ ...a, [v.id]: 'loading' }))
    try {
      const r = await extFn({ action: 'vm_audio', id: v.id })
      setAudio(a => ({ ...a, [v.id]: `data:${r.type || 'audio/mpeg'};base64,${r.b64}` }))
      if (!v.heard) { await supabase.rpc('csr_ext_vm_heard', { p_id: v.id }); load() }
    } catch (e) { setAudio(a => ({ ...a, [v.id]: null })); setErr(e.message) }
  }

  const look = LOOK[me.state] || LOOK.off
  const viaNow = via || (me.ring_on === 'web' || !me.cell ? 'web' : 'cell')
  const ringing = outCall && me.calls?.[0]?.status === 'ringing_me'
  const unheard = (me.voicemails || []).filter(v => !v.heard).length
  const calls = showAll ? (me.calls || []) : (me.calls || []).slice(0, 5)
  const seg = (opts, cur, onPick, tag) => (
    <div style={S.seg} role="group">
      {opts.map(([k, l]) => (
        <button key={k} disabled={!!busy} aria-pressed={cur === k} onClick={() => cur !== k && onPick(k)}
          style={{ ...S.segBtn, ...(cur === k ? { background: accent, color: '#fff' } : {}), ...(busy === tag ? { opacity: 0.7 } : {}) }}>{l}</button>
      ))}
    </div>
  )

  return (
    <div style={S.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>My extension · {me.ext}</div>
          <div style={S.mut}>{[me.role, [me.brand, me.location].filter(Boolean).join(' '), me.direct_number ? fmtPhone(me.direct_number) : null].filter(Boolean).join(' · ')}</div>
        </div>
        <span style={{ fontSize: 12.5, fontWeight: 700, padding: '5px 11px', borderRadius: 999, background: look.bg, color: look.color }}>● {look.label}</span>
      </div>

      <div style={S.lbl}>My status</div>
      {seg([['available', 'Available'], ['busy', 'Busy'], ['off', 'Off']], me.status, k => save({ status: k }, 'status'), 'status')}
      <div style={S.hint}>{me.has_login ? 'Log in for the day turns your extension on; Log out turns it off (it also goes Off overnight). ' : ''}Busy turns on by itself while you’re on a call. Off sends callers to your voicemail.</div>

      <div style={S.lbl}>Ring my calls on</div>
      {seg([['web', 'This computer'], ['cell', 'My cell'], ['both', 'Both']], me.ring_on, k => save({ ring_on: k }, 'ring'), 'ring')}
      <div style={S.hint}>
        {cellEdit === null
          ? <>Cell: {me.cell ? fmtPhone(me.cell) : 'not added'} · <button style={S.link} onClick={() => setCellEdit(me.cell ? fmtPhone(me.cell) : '')}>{me.cell ? 'change' : 'add'}</button>{me.ring_on === 'both' ? ' · whichever answers first gets the call' : ''}{me.ring_on !== 'web' ? ' · press 1 on your cell to take a call' : ''}</>
          : <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <input value={cellEdit} onChange={e => setCellEdit(e.target.value)} inputMode="tel" placeholder="Your cell number" aria-label="Your cell number" style={{ ...S.input, width: 170 }} />
              <button disabled={!!busy} style={S.btnSm} onClick={() => save({ cell: cellEdit }, 'cell')}>Save</button>
              <button style={S.link} onClick={() => setCellEdit(null)}>Cancel</button>
            </span>}
      </div>
      {(me.ring_on === 'web' || me.ring_on === 'both') && voice && !voice.registered && me.status !== 'off' && (
        <div style={{ ...S.hint, color: '#A8441A' }}>This computer isn’t connected to the phone yet. Keep this page open and allow the microphone.</div>
      )}

      {(me.groups || []).length > 0 && (<>
        <div style={S.lbl}>Groups I’m in</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{me.groups.map(g => <span key={g} style={S.chip}>{g}</span>)}</div>
      </>)}

      <div style={{ ...S.box, marginTop: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>Call a customer</div>
        {!outCall ? (<>
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <input value={to} onChange={e => setTo(e.target.value)} inputMode="tel" placeholder="Customer’s number" aria-label="Customer’s number" style={{ ...S.input, flex: '1 1 160px' }} />
            <button disabled={!!busy || to.replace(/\D/g, '').length < 10} onClick={callCustomer} style={{ ...S.btn, background: accent, color: '#fff', borderColor: accent }}>📞 Call customer</button>
          </div>
          {me.cell && (
            <div style={{ ...S.hint, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              Ring me on:
              {[['cell', 'my cell'], ['web', 'this computer']].map(([k, l]) => (
                <label key={k} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', cursor: 'pointer' }}><input type="radio" name="extvia" checked={viaNow === k} onChange={() => setVia(k)} /> {l}</label>
              ))}
            </div>
          )}
          <div style={S.hint}>We ring you first, then connect the customer. They see {me.brand || 'the company'}’s number, never yours. The call is recorded.</div>
        </>) : (
          <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14 }}>{ringing || !me.calls?.[0] ? (outCall.via === 'cell' ? 'Ringing your cell — answer and press 1…' : 'Ringing this computer — click Answer…') : `Call to ${fmtPhone(outCall.to)}: ${String(me.calls[0].status).replace('_', ' ')}`}</span>
            <button onClick={cancelCall} style={S.btnSm}>{ringing ? 'Cancel' : 'Done'}</button>
          </div>
        )}
      </div>

      {(me.voicemails || []).length > 0 && (<>
        <div style={{ ...S.lbl, marginTop: 16 }}>Voicemail{unheard ? ` · ${unheard} new` : ''}</div>
        {me.voicemails.slice(0, 8).map(v => (
          <div key={v.id} style={S.row}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: v.heard ? 500 : 700 }}>{v.name || fmtPhone(v.from) || 'Caller'}{v.group ? <span style={S.mut}> · {v.group}</span> : null}</div>
              {v.text && <div style={{ ...S.mut, marginTop: 2 }}>“{v.text}”</div>}
              {audio[v.id] && audio[v.id] !== 'loading' && <audio controls autoPlay src={audio[v.id]} style={{ width: '100%', marginTop: 6, height: 34 }} />}
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={S.mut}>{tme(v.at)}{v.secs ? ` · ${mmss(v.secs)}` : ''}</div>
              {!audio[v.id] && <button style={S.btnSm} onClick={() => play(v)}>▶ Play</button>}
              {audio[v.id] === 'loading' && <span style={S.mut}>Loading…</span>}
              {v.from && <button style={{ ...S.btnSm, marginLeft: 4 }} onClick={() => { setTo(fmtPhone(v.from)); window.scrollTo?.({ top: 0, behavior: 'smooth' }) }}>Call back</button>}
            </div>
          </div>
        ))}
      </>)}

      {(me.calls || []).length > 0 && (<>
        <div style={{ ...S.lbl, marginTop: 16 }}>Recent calls</div>
        {calls.map((c, n) => (
          <div key={n} style={S.row}>
            <span style={{ minWidth: 0 }}>
              {c.dir === 'transfer' ? `⇢ Transfer${c.from ? ' from ' + c.from : ''}${c.to ? ' · ' + c.to : ''}` : `↗ Called ${fmtPhone(c.to)}`}
              {['no_answer', 'canceled', 'missed', 'failed'].includes(c.status) && <span style={{ color: '#A8441A' }}> · {c.dir === 'transfer' ? 'missed' : String(c.status).replace('_', ' ')}</span>}
              {c.summary && <div style={S.mut}>{c.summary}</div>}
            </span>
            <span style={{ ...S.mut, flexShrink: 0 }}>{tme(c.at)}{c.secs ? ` · ${mmss(c.secs)}` : ''}</span>
          </div>
        ))}
        {(me.calls || []).length > 5 && <button style={S.link} onClick={() => setShowAll(x => !x)}>{showAll ? 'Show fewer' : 'Show all'}</button>}
      </>)}
      {err && <div style={S.err}>{err}</div>}
    </div>
  )
}

const S = {
  card: { background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#E4E0D6, #2a3439)', borderRadius: 14, padding: '16px 18px', marginTop: 12 },
  mut: { fontSize: 12.5, color: 'light-dark(#6B6A63, #9fb4bb)' },
  lbl: { fontSize: 12, fontWeight: 700, margin: '14px 0 6px', color: 'light-dark(#3A3A35, #c9d4d8)' },
  hint: { fontSize: 12, color: 'light-dark(#6B6A63, #9fb4bb)', marginTop: 6, lineHeight: 1.45 },
  seg: { display: 'flex', border: '1px solid light-dark(#CFCAB9, #3a464c)', borderRadius: 10, overflow: 'hidden', maxWidth: 420 },
  segBtn: { flex: 1, padding: '9px 6px', minHeight: 40, fontSize: 13, fontWeight: 600, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit' },
  chip: { fontSize: 12, background: 'light-dark(#EEF4F0, #1d2a26)', borderRadius: 999, padding: '4px 10px' },
  box: { padding: 12, borderRadius: 12, background: 'light-dark(#F7F5F0, #1b2327)', border: '1px solid light-dark(#E4E0D6, #2a3439)' },
  input: { padding: '8px 10px', minHeight: 40, fontSize: 14, borderRadius: 9, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', fontFamily: 'inherit' },
  btn: { padding: '0 14px', minHeight: 40, fontSize: 13.5, fontWeight: 700, borderRadius: 9, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit' },
  btnSm: { padding: '0 10px', minHeight: 32, fontSize: 12.5, fontWeight: 600, borderRadius: 8, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit' },
  link: { background: 'none', border: 'none', padding: 0, color: 'light-dark(#1F5A41, #9CC6B2)', textDecoration: 'underline', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit' },
  row: { display: 'flex', justifyContent: 'space-between', gap: 10, padding: '9px 0', borderBottom: '1px solid light-dark(#F0EDE5, #2a3439)', fontSize: 13.5, alignItems: 'flex-start' },
  err: { marginTop: 10, color: '#A8441A', fontSize: 13 },
}
