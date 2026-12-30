import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// One step for "Five9 account is ready": emails the hire their Five9 login + mock call
// steps, then (hiring_record_five9_login) saves the username, moves them to Mock call,
// logs it and closes the "Create Five9 account" task. The temp password is only put in
// the email, never stored. Used on the hiring card and in People & Tags.
export default function Five9LoginForm({ app, person, onDone }) {
  const [hire, setHire] = useState(app || null)
  const [prof, setProf] = useState(person || null)
  const [user, setUser] = useState(person?.five9_username || '')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    let off = false
    async function find() {
      let h = app, p = person
      if (!h && p?.email) {
        const { data } = await supabase.from('hiring_applications').select('id, full_name, email, status, profile_id')
          .ilike('email', p.email).order('created_at', { ascending: false }).limit(1)
        h = data?.[0] || null
      }
      if (!p && h) {
        let q = supabase.from('profiles').select('id, full_name, email, five9_username, five9_sent_at').is('client_id', null)
        q = h.profile_id ? q.eq('id', h.profile_id) : q.ilike('email', h.email)
        const { data } = await q.limit(1)
        p = data?.[0] || null
      }
      if (!off) { setHire(h); setProf(p); if (p?.five9_username && !user) setUser(p.five9_username) }
    }
    find()
    return () => { off = true }
  }, [app?.id, person?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    if (!user.trim() || !pass.trim()) { setMsg({ ok: false, t: 'Enter both the Five9 username and the temporary password.' }); return }
    if (!prof) { setMsg({ ok: false, t: "They don't have a Command Center login yet, so nothing was sent." }); return }
    setBusy(true); setMsg(null)
    try {
      const { error: mailErr } = await supabase.functions.invoke('send-hiring-email', {
        body: { kind: 'five9_credentials', to: prof.email || hire?.email, data: {
          name: prof.full_name || hire?.full_name, username: user.trim(), tempPassword: pass.trim(),
          scheduleLink: `${window.location.origin}/mock-call`, appId: hire?.id,
        } },
      })
      if (mailErr) { setMsg({ ok: false, t: "The email did NOT send, so nothing was changed. Try again, or give them the login another way." }); return }
      if (!hire) {
        // Not someone from the hiring pipeline (e.g. an existing agent): just remember the username.
        const { error: pe } = await supabase.from('profiles').update({ five9_username: user.trim(), five9_sent_at: new Date().toISOString() }).eq('id', prof.id)
        setPass('')
        setMsg(pe ? { ok: false, t: 'The email went out, but saving the username failed: ' + pe.message } : { ok: true, t: '✓ Login emailed.' })
        if (!pe && onDone) onDone({})
        return
      }
      const { data, error } = await supabase.rpc('hiring_record_five9_login', { p_application_id: hire.id, p_username: user.trim() })
      if (error) { setMsg({ ok: false, t: 'The email went out, but saving it failed: ' + error.message }); return }
      setPass('')
      setMsg({ ok: true, t: `✓ Login emailed.${data?.moved ? ' Moved to Mock call.' : ''}${data?.tasks_closed ? ' Five9 task closed.' : ''}` })
      onDone && onDone(data)
    } catch (e) {
      setMsg({ ok: false, t: e.message || 'Something went wrong. Nothing was changed.' })
    } finally { setBusy(false) }
  }

  const inp = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }
  return (
    <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px' }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>🎧 Send Five9 login</div>
      {prof?.five9_sent_at && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 6 }}>Last sent {new Date(prof.five9_sent_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{prof.five9_username ? ` (${prof.five9_username})` : ''}. Sending again emails a new one.</div>}
      <div style={{ display: 'grid', gap: 6 }}>
        <input value={user} onChange={e => setUser(e.target.value)} placeholder="Five9 username" autoComplete="off" style={inp} />
        <input value={pass} onChange={e => setPass(e.target.value)} placeholder="Temporary password" autoComplete="new-password" style={inp} />
        <button disabled={busy} onClick={send}
          style={{ border: 0, borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13.5, fontWeight: 700, padding: '9px 12px', cursor: 'pointer', fontFamily: 'inherit', opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Sending…' : 'Email login + move to Mock call'}
        </button>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 6, lineHeight: 1.4 }}>Emails their Five9 login and mock call steps, moves them to Mock call, and closes the Five9 task. The password is only in the email, never saved.</div>
      {msg && <div style={{ fontSize: 12.5, marginTop: 6, color: msg.ok ? 'light-dark(#047857, #34d399)' : 'var(--failed)' }}>{msg.t}</div>}
    </div>
  )
}
