import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

// Starting passwords for a client portal's accounts (Becky, 2027-01-01).
// Lives in the client portal (Team & access), never in Command Center: these are the client's people.
// Shown to Opsis admins only; the client's own admins don't see it.
// One password typed once, set for every ticked account. Everyone must pick their own at first sign-in.
// Only lists client accounts that have never signed in, so nobody
// already using the portal can be reset from here. Admin only: admin-set-password checks it on the server too.
const roleLabel = (p) => p.role === 'csr' ? 'CSR'
  : ({ admin: 'Account admin', rm: 'Regional manager', gm: 'General manager', coach: 'Coach', viewer: 'Viewer' }[p.portal_role] || 'Brand manager (older role)')
const day = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export default function StartingPasswords({ clientId }) {
  const [people, setPeople] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState({})
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState({})   // { [id]: 'ok' | error text }
  const [err, setErr] = useState('')

  useEffect(() => {
    let active = true
    if (!clientId) return undefined
    const load = async () => {
      const { data: u } = await supabase.auth.getUser()
      const { data: p } = await supabase.from('profiles').select('role, is_admin, client_id').eq('id', u?.user?.id).maybeSingle()
      if (!p || p.client_id || !(p.role === 'admin' || p.is_admin)) return
      const { data, error } = await supabase.from('profiles')
      .select('id, full_name, email, role, portal_role, portal_brand, portal_location, created_at')
      .eq('client_id', clientId).in('role', ['csr', 'client']).eq('is_active', true).eq('must_change_password', true)
      .is('last_seen_at', null).order('full_name')
        if (!active) return
        if (error) setErr(error.message)
        const list = data || []
        setPeople(list)
        // Tick only the newest batch; anyone made earlier may already have been given a password.
        const newest = list.map(p => day(p.created_at) + '|' + p.created_at).sort((a, b) => a.split('|')[1] < b.split('|')[1] ? 1 : -1)[0]
        const d = newest ? newest.split('|')[0] : ''
        setPicked(Object.fromEntries(list.filter(p => day(p.created_at) === d).map(p => [p.id, true])))
        setLoaded(true)
    }
    load().catch(() => {})
    return () => { active = false }
  }, [clientId])

  const groups = useMemo(() => {
    const m = {}
    people.forEach(p => { const k = p.portal_brand || 'All brands'; (m[k] = m[k] || []).push(p) })
    return Object.entries(m).sort(([a], [b]) => a.localeCompare(b))
  }, [people])
  const todo = people.filter(p => picked[p.id] && result[p.id] !== 'ok')
  const done = people.filter(p => result[p.id] === 'ok').length

  async function apply() {
    if (busy) return
    if (pw.length < 8) { setErr('Use at least 8 characters.'); return }
    setBusy(true); setErr('')
    for (const p of todo) {
      let out = 'ok'
      try {
        const { data, error } = await supabase.functions.invoke('admin-set-password', { body: { userId: p.id, password: pw, requireChange: true } })
        if (error) {
          let detail = ''
          try { detail = (await error.context?.json())?.error } catch { /* no body */ }
          throw new Error(detail || error.message)
        }
        if (data?.error) throw new Error(data.error)
      } catch (e) { out = e.message || 'Could not set the password.' }
      setResult(r => ({ ...r, [p.id]: out }))
    }
    setBusy(false)
  }

  if (!loaded || (!people.length && !err)) return null
  return (
    <div className="card" style={{ padding: 16, marginBottom: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>Starting password for portal accounts</strong>
          <div className="page-sub" style={{ margin: 0 }}>{people.length} {people.length === 1 ? 'account has' : 'accounts have'} never signed in.</div>
        </div>
        <button className="btn" onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? 'Close' : 'Set password'}</button>
      </div>
      {open && (
        <div style={{ marginTop: 14 }}>
          <p style={{ fontSize: 13, margin: '0 0 10px' }}>Type the password once. It's set for everyone with a checked box, and they must choose their own the first time they sign in. No email is sent. The newest accounts are already checked. Check an older one only if they need a new password.</p>
          <form onSubmit={e => { e.preventDefault(); apply() }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <input type={show ? 'text' : 'password'} value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" aria-label="Starting password" placeholder="Starting password"
              style={{ flex: '1 1 220px', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', background: 'var(--canvas)', color: 'var(--ink)', fontFamily: 'inherit' }} />
            <button type="button" className="btn" onClick={() => setShow(s => !s)}>{show ? 'Hide' : 'Show'}</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !todo.length || !pw}>{busy ? `Setting… ${done} done` : `Set for ${todo.length}`}</button>
          </form>
          {groups.map(([brand, list]) => {
            const all = list.every(p => picked[p.id])
            return (
              <div key={brand} style={{ marginBottom: 10 }}>
                <label style={{ fontWeight: 700, fontSize: 13 }}>
                  <input type="checkbox" checked={all} disabled={busy} onChange={() => setPicked(s => ({ ...s, ...Object.fromEntries(list.map(p => [p.id, !all])) }))} /> {brand} ({list.length})
                </label>
                {list.map(p => (
                  <label key={p.id} style={{ display: 'block', fontSize: 13, padding: '3px 0 3px 20px' }}>
                    <input type="checkbox" checked={!!picked[p.id]} disabled={busy} onChange={() => setPicked(s => ({ ...s, [p.id]: !s[p.id] }))} />{' '}
                    {p.full_name} · {roleLabel(p)}{p.portal_location ? ` · ${p.portal_location}` : ''} · {p.email} · added {day(p.created_at)}
                    {result[p.id] === 'ok' && <strong style={{ color: '#15803d' }}> · Password set</strong>}
                    {result[p.id] && result[p.id] !== 'ok' && <strong style={{ color: '#b91c1c' }}> · {result[p.id]}</strong>}
                  </label>
                ))}
              </div>
            )
          })}
        </div>
      )}
      {err && <div role="alert" style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{err}</div>}
    </div>
  )
}
