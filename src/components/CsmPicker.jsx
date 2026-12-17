// Customer Success Manager (Becky 12/16): the Opsis CX person who is the client's account admin for settings and
// implementation, and responsible for their success. Saving also gives that person the client's data and workspace
// (RPC client_set_csm).
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

let _staff = null
function loadStaff() {
  if (_staff) return Promise.resolve(_staff)
  return supabase.from('profiles').select('id, full_name, email').is('client_id', null).eq('is_active', true).order('full_name')
    .then(({ data }) => { _staff = (data || []).filter(p => p.full_name); return _staff })
}

export default function CsmPicker({ client, disabled, onSaved, compact }) {
  const [staff, setStaff] = useState(_staff)
  const [val, setVal] = useState(client.csm_id || '')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  useEffect(() => { let on = true; loadStaff().then(s => { if (on) setStaff(s) }); return () => { on = false } }, [])
  useEffect(() => { setVal(client.csm_id || ''); setNote(null) }, [client.id, client.csm_id])

  async function pick(v) {
    setVal(v); setBusy(true); setNote(null)
    const { error } = await supabase.rpc('client_set_csm', { p_client: client.id, p_profile: v || null })
    setBusy(false)
    if (error) { setVal(client.csm_id || ''); return setNote({ err: true, text: error.message }) }
    setNote({ text: v ? 'Saved. They can now open this client and manage its settings.' : 'Removed.' })
    onSaved && onSaved(v || null)
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <label htmlFor={'csm-' + client.id} style={{ fontSize: 13, fontWeight: 700 }}>Success manager</label>
      <select id={'csm-' + client.id} className="cl-in" value={val} disabled={disabled || busy || !staff} onChange={e => pick(e.target.value)}
        style={{ minWidth: 200, maxWidth: '100%', width: 'auto', fontSize: 16, padding: '6px 10px' }}>
        <option value="">{staff ? 'Not assigned' : 'Loading…'}</option>
        {(staff || []).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
      </select>
      {!compact && <span className="page-sub" style={{ fontSize: 12 }}>Opsis CX's admin for this account, responsible for their success.</span>}
      {note && <span style={{ fontSize: 12.5, color: note.err ? '#B91C1C' : 'var(--ink-soft)', flexBasis: '100%' }}>{note.text}</span>}
    </div>
  )
}
