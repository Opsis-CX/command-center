// Contact center clients (Admin settings → Opsis admin, Brittney 11/30).
// Our agents' calls come in under a brand (the Five9 skill / campaign name). Assigning each brand to the client we
// took those calls for lets Overview split our team's work by client. New brands show up here as "Not assigned".
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function CcClients() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [q, setQ] = useState('')
  const load = () => supabase.rpc('cc_brand_client_list').then(({ data, error }) => { if (error) setErr(error.message); else setD(data) })
  useEffect(() => { load() }, [])
  const set = async (brand, client) => {
    setBusy(brand); setErr('')
    const { error } = await supabase.rpc('cc_brand_client_set', { p_brand: brand, p_client: client || null })
    setBusy('')
    if (error) setErr(error.message); else load()
  }
  const toggle = async (id, on) => {
    setBusy(id); setErr('')
    const { error } = await supabase.rpc('cc_project_set', { p_client: id, p_on: on })
    setBusy('')
    if (error) setErr(error.message); else load()
  }
  const [showAll, setShowAll] = useState(false)
  const rows = (d?.brands || []).filter(b => !q || b.brand.toLowerCase().includes(q.toLowerCase()))
  const open = rows.filter(b => !b.client_id).length
  return (
    <div>
      <h1 className="page-title">Contact center clients</h1>
      <p className="page-sub" style={{ maxWidth: 720 }}>
        Calls our agents take come in under a brand (the Five9 skill or campaign). Pick which client each brand is for, and
        Overview splits our team's work by client. Brands from the last 180 days are listed.
      </p>
      {err && <div className="ov-banner ov-err" style={{ margin: '10px 0' }}>{err}</div>}
      {!d ? <p className="page-sub">Loading…</p> : (<>
        <div className="card" style={{ marginTop: 12 }}>
          <h3 style={{ margin: '0 0 4px' }}>Contact center projects</h3>
          <p className="page-sub" style={{ margin: '0 0 10px' }}>The client projects our agents take calls for. Overview lists every one of these, even when there are no calls yet.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {(d.projects || []).map(p => (
              <span key={p.id} className="ov-pill ov-flat" style={{ gap: 6 }}>{p.label}
                <button className="ov-link" style={{ fontSize: 12 }} disabled={busy === p.id} onClick={() => toggle(p.id, false)} aria-label={`Remove ${p.label}`} title="Not a contact center project">✕</button></span>
            ))}
            {(d.projects || []).length === 0 && <span className="page-sub">None yet.</span>}
          </div>
          <button className="ov-link" style={{ marginTop: 10 }} onClick={() => setShowAll(v => !v)}>{showAll ? 'Done' : '+ Add a project'}</button>
          {showAll && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
              {(d.clients || []).filter(c => !c.cc_project).map(c => (
                <button key={c.id} className="btn btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }} disabled={busy === c.id} onClick={() => toggle(c.id, true)}>+ {c.name}</button>
              ))}
            </div>
          )}
        </div>
        <div className="card" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
            <input className="input" style={{ flex: '1 1 240px', maxWidth: 360 }} placeholder="Search brands…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search brands" />
            {open > 0 && <span className="ov-pill ov-down">{open} not assigned</span>}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="ov-tbl">
              <thead><tr><th>Brand (Five9 skill)</th><th>Calls, 180 days</th><th>Last call</th><th>Client</th></tr></thead>
              <tbody>
                {rows.map(b => (
                  <tr key={b.brand}>
                    <td><b style={{ fontWeight: 600 }}>{b.brand}</b></td>
                    <td>{Number(b.calls).toLocaleString()}</td>
                    <td>{b.last}</td>
                    <td>
                      <select className="input" style={{ minWidth: 220 }} value={b.client_id || ''} disabled={busy === b.brand}
                        onChange={e => set(b.brand, e.target.value)} aria-label={`Client for ${b.brand}`}>
                        <option value="">Not assigned</option>
                        {(d.projects || []).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>)}
    </div>
  )
}
