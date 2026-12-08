import React, { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { pbox } from '../lib/pageCfg'

// ============================================================
// FINANCE PIN LOCK (Brittney 12/8)
// On top of the Finance boxes, each person opens Finance with their own PIN (6–12 numbers).
// The database enforces it: every Finance table, file and function checks finance_is_manager(), which now
// also needs an active unlock (finance_unlocks). This screen just asks for the PIN.
//   • Can be turned off in Configuration › Finance (box "Turn the Finance PIN lock on or off"); off = Finance as before.
//   • Invite-only: nobody can make a PIN until a Finance admin invites them (they get a notification). The Owner can
//     make their own. So someone given Finance access by mistake still sees nothing.
//   • First visit after an invite: they create their PIN (typed twice).
//   • It stays unlocked while they're in Finance: renewed every 4 minutes, ended when they leave the page,
//     reload, sign out or press "Lock now". If the browser just closes, it runs out 10 minutes later.
//   • 5 wrong PINs = locked for 15 minutes. Every unlock, wrong PIN, change and reset is in the Finance audit log.
//   • People with "Invite people to make a Finance PIN, and reset PINs" invite, cancel invites and reset PINs.
// ============================================================

const RENEW_MS = 4 * 60 * 1000
const wrap = { maxWidth: 420, margin: '40px auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 24, display: 'grid', gap: 14 }
const inp = { height: 44, border: '1px solid var(--line)', borderRadius: 10, padding: '0 12px', fontSize: 20, letterSpacing: '.3em', textAlign: 'center', fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)' }
const msgOf = (e) => String(e?.message || e || 'Something went wrong.').replace(/^.*?:\s(?=[A-Z])/, '')

function PinInput({ value, onChange, label, autoFocus, onEnter }) {
  return (
    <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>{label}
      <input type="password" inputMode="numeric" autoComplete="off" maxLength={12} autoFocus={autoFocus} value={value}
        onChange={e => onChange(e.target.value.replace(/\D/g, ''))} onKeyDown={e => { if (e.key === 'Enter' && onEnter) onEnter() }} style={inp} />
    </label>
  )
}

export default function FinanceLock({ children }) {
  const [st, setSt] = useState(null)      // { can_open, has_pin, unlocked, locked_until }
  const [a, setA] = useState(''), [b, setB] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState(null) // 'change' | 'people'
  const unlocked = !!st?.unlocked

  const status = useCallback(async () => {
    const { data, error } = await supabase.rpc('finance_pin_status')
    if (error) { setErr(msgOf(error)); setSt({ can_open: false }); return }
    setSt(data)
  }, [])

  // Every visit starts locked: end any unlock left over (another tab, a reload) and ask for the PIN.
  useEffect(() => { supabase.rpc('finance_lock').then(status, status) }, [status])
  const pinOff = st && st.pin_on === false

  // While unlocked: renew, and lock when they leave Finance or close the tab.
  useEffect(() => {
    if (!unlocked || pinOff) return
    const t = setInterval(async () => {
      const { data } = await supabase.rpc('finance_unlock_touch')
      if (data !== true) { setSt(s => ({ ...s, unlocked: false })); setErr('Finance locked again. Enter your PIN to keep going.') }
    }, RENEW_MS)
    const bye = () => { supabase.rpc('finance_lock') }
    window.addEventListener('pagehide', bye)
    return () => { clearInterval(t); window.removeEventListener('pagehide', bye); supabase.rpc('finance_lock') }
  }, [unlocked, pinOff])

  const go = async (fn, args) => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) return setErr(msgOf(error))
    setA(''); setB(''); setSt(data)
  }
  const lockNow = async () => { await supabase.rpc('finance_lock'); setPanel(null); setSt(s => ({ ...s, unlocked: false })) }

  if (!st) return <p className="page-sub" style={{ padding: 24 }}>Checking Finance…</p>
  if (!st.can_open) return <p className="page-sub" style={{ padding: 24 }}>You don’t have access to Finance.</p>
  if (pinOff) return children
  if (!unlocked && !st.has_pin && !st.invited && !st.is_owner) return (
    <div style={wrap} role="dialog" aria-label="Finance is locked">
      <div style={{ fontSize: 30 }}>🔒</div>
      <h1 style={{ margin: 0, fontSize: 22 }}>Finance is locked</h1>
      <p className="page-sub" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
        Finance needs your own PIN, and you haven’t been invited to make one yet. Ask a Finance admin to invite you. You’ll get a notification when they do.
      </p>
      <button className="btn btn-ghost" onClick={status}>I’ve been invited, check again</button>
    </div>
  )

  if (!unlocked) {
    const first = !st.has_pin
    const waitTill = st.locked_until ? new Date(st.locked_until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null
    const submit = () => first
      ? (a !== b ? setErr('The two PINs don’t match.') : go('finance_pin_set', { p_new: a }))
      : go('finance_unlock', { p_pin: a })
    return (
      <div style={wrap} role="dialog" aria-label="Finance is locked">
        <div style={{ fontSize: 30 }}>🔒</div>
        <h1 style={{ margin: 0, fontSize: 22 }}>{first ? 'Create your Finance PIN' : 'Finance is locked'}</h1>
        <p className="page-sub" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
          {first ? 'Pick 6 to 12 numbers only you know. You’ll type it each time you open Finance. Don’t use your phone PIN or a run like 123456.'
            : 'Enter your Finance PIN. Finance locks again when you leave it.'}
        </p>
        {waitTill ? <div role="alert" style={{ color: '#B42318', fontSize: 13.5 }}>Too many wrong PINs. Try again after {waitTill}.</div> : <>
          <PinInput label={first ? 'New PIN' : 'PIN'} value={a} onChange={setA} autoFocus onEnter={first ? undefined : submit} />
          {first && <PinInput label="Type it again" value={b} onChange={setB} onEnter={submit} />}
          {err && <div role="alert" style={{ color: '#B42318', fontSize: 13.5 }}>{err}</div>}
          <button className="btn btn-primary" disabled={busy || a.length < 6 || (first && b.length < 6)} onClick={submit}>{busy ? 'Checking…' : first ? 'Save PIN and open Finance' : 'Unlock'}</button>
          {!first && <div className="page-sub" style={{ fontSize: 12.5 }}>Forgot it? Ask a Finance admin to reset your PIN, then make a new one.</div>}
        </>}
      </div>
    )
  }

  return (
    <>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', marginBottom: 6 }}>
        <span className="page-sub" style={{ fontSize: 12.5, alignSelf: 'center', marginRight: 'auto' }}>🔓 Unlocked with your PIN. Locks when you leave Finance.</span>
        <button className="btn btn-ghost" onClick={() => setPanel(panel === 'change' ? null : 'change')}>Change my PIN</button>
        {pbox('finance.pin_reset') && <button className="btn btn-ghost" onClick={() => setPanel(panel === 'people' ? null : 'people')}>Invite & manage PINs</button>}
        <button className="btn btn-ghost" onClick={lockNow}>🔒 Lock now</button>
      </div>
      {panel === 'change' && <ChangePin onDone={() => setPanel(null)} />}
      {panel === 'people' && <PinPeople />}
      {children}
    </>
  )
}

function ChangePin({ onDone }) {
  const [o, setO] = useState(''), [n, setN] = useState(''), [n2, setN2] = useState('')
  const [err, setErr] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false)
  const save = async () => {
    if (n !== n2) return setErr('The two new PINs don’t match.')
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('finance_pin_set', { p_new: n, p_old: o })
    setBusy(false)
    if (error) return setErr(msgOf(error))
    setOk(true); setO(''); setN(''); setN2(''); setTimeout(onDone, 1500)
  }
  return (
    <div className="card" style={{ display: 'grid', gap: 10, maxWidth: 420, marginBottom: 14 }}>
      <b>Change my Finance PIN</b>
      <PinInput label="Current PIN" value={o} onChange={setO} autoFocus />
      <PinInput label="New PIN" value={n} onChange={setN} />
      <PinInput label="New PIN again" value={n2} onChange={setN2} onEnter={save} />
      {err && <div role="alert" style={{ color: '#B42318', fontSize: 13.5 }}>{err}</div>}
      {ok && <div role="status" style={{ color: '#1F6B3A', fontSize: 13.5 }}>PIN changed.</div>}
      <button className="btn btn-primary" disabled={busy || o.length < 6 || n.length < 6 || n2.length < 6} onClick={save}>Change PIN</button>
    </div>
  )
}

function PinPeople() {
  const [rows, setRows] = useState(null)
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('finance_pin_people')
    if (error) return setMsg(msgOf(error))
    setRows(data || [])
  }, [])
  useEffect(() => { load() }, [load])
  const act = async (fn, r, ask, done) => {
    if (ask && !window.confirm(ask)) return
    const { error } = await supabase.rpc(fn, { p_profile: r.profile_id })
    setMsg(error ? msgOf(error) : done); load()
  }
  const shown = (rows || []).filter(r => !q || (r.full_name || '').toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="card" style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
      <b>Invite & manage Finance PINs</b>
      <div className="page-sub" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
        Nobody can make a PIN until you invite them; they get a notification. Having the Finance box alone shows them nothing.
        PINs are never shown. Resetting clears a PIN; invite them again when they should make a new one.
      </div>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person…" style={{ height: 36, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)', maxWidth: 320 }} />
      {msg && <div role="status" style={{ fontSize: 13.5 }}>{msg}</div>}
      {rows === null ? <div className="page-sub">Loading…</div> : shown.length === 0 ? <div className="page-sub">No one found.</div> : shown.slice(0, 60).map(r => (
        <div key={r.profile_id} style={{ display: 'flex', alignItems: 'center', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 8, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 160 }}>{r.full_name}</span>
          <span className="page-sub" style={{ fontSize: 12.5 }}>
            {r.has_pin ? <>Has a PIN · set {new Date(r.set_at).toLocaleDateString()}{r.locked && <span style={{ color: '#B42318' }}> · locked out (too many tries)</span>}</>
              : r.invited_at ? `Invited ${new Date(r.invited_at).toLocaleDateString()}, no PIN yet` : 'Not invited'}
          </span>
          {r.has_pin
            ? <button className="btn btn-ghost" onClick={() => act('finance_pin_reset', r, `Reset ${r.full_name}'s Finance PIN? They won't see Finance until you invite them to make a new one.`, `${r.full_name}'s PIN was reset.`)}>Reset PIN</button>
            : r.invited_at
              ? <><button className="btn btn-ghost" onClick={() => act('finance_pin_invite', r, null, `Sent ${r.full_name} the invite again.`)}>Resend</button>
                  <button className="btn btn-ghost" onClick={() => act('finance_pin_uninvite', r, `Cancel ${r.full_name}'s invite?`, `${r.full_name}'s invite was canceled.`)}>Cancel invite</button></>
              : <button className="btn btn-primary" onClick={() => act('finance_pin_invite', r, `Invite ${r.full_name} to make a Finance PIN? They still need the Finance box to open Finance.`, `Invite sent to ${r.full_name}.`)}>Invite</button>}
        </div>
      ))}
      {shown.length > 60 && <div className="page-sub" style={{ fontSize: 12.5 }}>Showing 60. Type a name to find someone else.</div>}
    </div>
  )
}
