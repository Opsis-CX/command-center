// ============================================================
//  PrivacyRequests — the portal's "Privacy requests" module (Becky 12/17), our version of Five9's Interaction Data
//  Compliance. Account admins handle a caller's privacy request:
//    • Right to know: find everything stored about a phone number / email and download a copy.
//    • Right to delete: erase it — recordings (Twilio + storage), transcripts, screen recordings, voicemails, notes,
//      call details and contact info. Call counts and agent scores stay, with the caller removed.
//  The request log keeps only "…1234" and a one-way hash, never the number or email.
//  RPCs: privacy_search, privacy_export, privacy_request_create, privacy_request_close, privacy_requests_list.
//  Erase runs in the edge function privacy-erase (needs Twilio + storage).
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const TEAL = 'var(--gd, #00728A)'
const LINE = 'light-dark(#E2E8EC, #1B2C33)'
const MUTED = 'light-dark(#5B6B73, #9DB2BA)'
const SOFT = 'light-dark(#F3F6F8, #0E1E24)'
const RED = 'light-dark(#B42318, #ff9b8f)'
const S = {
  card: { background: 'light-dark(#fff, #0A181D)', color: 'light-dark(#0B1A20, #E6F1F5)', border: `1px solid ${LINE}`, borderRadius: 16, padding: '18px 20px' },
  h2: { fontSize: 21, fontWeight: 800, margin: 0 }, h3: { fontSize: 16, fontWeight: 800, margin: '0 0 4px' },
  sub: { color: MUTED, fontSize: 13.5, margin: 0, lineHeight: 1.45 },
  in: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', borderRadius: 10, padding: '8px 10px', minHeight: 40, fontSize: 15, fontFamily: 'inherit', color: 'inherit', boxSizing: 'border-box', width: '100%' },
  lbl: { display: 'grid', gap: 5, fontSize: 13, fontWeight: 700 },
  btn: { border: `1px solid ${LINE}`, background: 'light-dark(#fff, #0A181D)', color: 'inherit', borderRadius: 10, padding: '8px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 40, fontFamily: 'inherit', fontSize: 14 },
  pri: { border: 0, background: TEAL, color: '#fff', borderRadius: 10, padding: '8px 16px', fontWeight: 700, cursor: 'pointer', minHeight: 40, fontFamily: 'inherit', fontSize: 14 },
  danger: { border: 0, background: 'light-dark(#B42318, #c2412f)', color: '#fff', borderRadius: 10, padding: '8px 16px', fontWeight: 700, cursor: 'pointer', minHeight: 40, fontFamily: 'inherit', fontSize: 14 },
  th: { textAlign: 'left', fontSize: 12, color: MUTED, fontWeight: 700, padding: '8px 10px', borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap' },
  td: { padding: '10px', borderBottom: `1px solid ${LINE}`, verticalAlign: 'top', fontSize: 14 },
  pill: { display: 'inline-flex', borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' },
  err: { background: 'light-dark(#FEF2F2, #2a1515)', color: RED, borderRadius: 10, padding: '8px 12px', fontSize: 13.5 },
  ok: { background: 'light-dark(#E3F6EF, #0D2A22)', color: 'light-dark(#0F7B5C, #3DD6A3)', borderRadius: 10, padding: '8px 12px', fontSize: 13.5, fontWeight: 600 },
}
const KINDS = { call: 'Phone calls', qa: 'Call reviews', classic: 'Older line calls', contact: 'Outbound contacts', attempt: 'Dial attempts', voicemail: 'Voicemails', task: 'Callbacks', survey: 'Surveys', ext_call: 'Extension calls' }
const fmt = t => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const day = t => (t ? new Date(t + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '')
const today = () => new Date().toLocaleDateString('en-CA')

export default function PrivacyRequests({ clientId = null }) {
  const args = useCallback(o => (clientId ? { ...o, p_client: clientId } : o), [clientId])
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [ref, setRef] = useState('')
  const [received, setReceived] = useState(today())
  const [found, setFound] = useState(null)
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('privacy_requests_list', args({}))
    if (error) setErr(error.message); else setList(data || [])
  }, [args])
  useEffect(() => { load() }, [load])

  async function search() {
    setErr(''); setNote(''); setFound(null); setConfirm(''); setBusy('search')
    const { data, error } = await supabase.rpc('privacy_search', args({ p_phone: phone || null, p_email: email || null }))
    setBusy('')
    if (error) setErr(error.message); else setFound(data)
  }
  async function exportCopy() {
    setErr(''); setBusy('export')
    const [{ data, error }, r] = await Promise.all([
      supabase.rpc('privacy_export', args({ p_phone: phone || null, p_email: email || null })),
      supabase.rpc('privacy_request_create', args({ p_kind: 'access', p_phone: phone || null, p_email: email || null, p_reference: ref, p_received: received, p_notes: null })),
    ])
    setBusy('')
    if (error || r.error) return setErr((error || r.error).message)
    await supabase.rpc('privacy_request_close', args({ p_id: r.data, p_status: 'done', p_notes: 'Copy downloaded' }))
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `privacy-copy-${today()}.json`; a.click(); URL.revokeObjectURL(a.href)
    setNote('Copy downloaded and logged. Send it to the person through a secure channel.'); load()
  }
  async function erase() {
    setErr(''); setBusy('erase')
    const { data, error } = await supabase.functions.invoke('privacy-erase', { body: { client: clientId, phone: phone || null, email: email || null, reference: ref, received } })
    setBusy('')
    if (error) { let m = 'Couldn’t erase.'; try { const j = await error.context.json(); if (j?.error) m = j.error } catch { /* */ } return setErr(m) }
    setFound(null); setConfirm(''); setPhone(''); setEmail('')
    const r = data?.result || {}
    setNote(`Erased. ${r.calls || 0} calls, ${r.call_reviews || 0} call reviews, ${r.voicemails || 0} voicemails, ${r.callbacks || 0} callbacks cleaned; ${r.media?.twilio_deleted || 0} recordings and ${r.media?.files_deleted || 0} files deleted.`)
    load()
  }
  const total = found ? Object.values(found.counts || {}).reduce((a, b) => a + b, 0) : 0
  const word = phone ? phone.replace(/\D/g, '').slice(-4) : (email || '').split('@')[0]

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div><h2 style={S.h2}>Privacy requests</h2><p style={S.sub}>When a caller asks what you have on them, or asks you to delete it (GDPR, CCPA and other privacy laws), handle it here. California gives you 45 days to respond.</p></div>
      {err && <div style={S.err}>{err}</div>}{note && <div style={S.ok}>{note}</div>}

      <div style={S.card}>
        <h3 style={S.h3}>Find a caller’s data</h3>
        <p style={{ ...S.sub, marginBottom: 12 }}>Verify who they are first. Then search by the phone number they called from, their email, or both.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <label style={S.lbl}>Phone number<input value={phone} onChange={e => { setPhone(e.target.value); setFound(null) }} inputMode="tel" placeholder="(555) 555-1234" style={S.in} /></label>
          <label style={S.lbl}>Email<input value={email} onChange={e => { setEmail(e.target.value); setFound(null) }} type="email" placeholder="Optional" style={S.in} /></label>
          <label style={S.lbl}>Request reference<input value={ref} onChange={e => setRef(e.target.value)} placeholder="Ticket # or note (optional)" style={S.in} /></label>
          <label style={S.lbl}>Date received<input type="date" value={received} onChange={e => setReceived(e.target.value)} style={S.in} /></label>
        </div>
        <div style={{ marginTop: 12 }}><button style={S.pri} disabled={busy || (!phone.trim() && !email.trim())} onClick={search}>{busy === 'search' ? 'Searching…' : 'Search'}</button></div>

        {found && (
          <div style={{ marginTop: 16, borderTop: `1px solid ${LINE}`, paddingTop: 14 }}>
            {total === 0 ? <p style={S.sub}><b>Nothing found</b> on this account for that phone number or email. You can still log the request as done.</p> : (<>
              <b>Found {total} record{total === 1 ? '' : 's'}</b>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0 12px' }}>
                {Object.entries(found.counts).map(([k, n]) => <span key={k} style={{ ...S.pill, background: SOFT }}>{KINDS[k] || k}: {n}</span>)}
                {found.media?.recordings > 0 && <span style={{ ...S.pill, background: SOFT }}>Recordings: {found.media.recordings}</span>}
                {found.media?.screen > 0 && <span style={{ ...S.pill, background: SOFT }}>Screen recordings: {found.media.screen}</span>}
              </div>
              <div style={{ maxHeight: 240, overflow: 'auto', border: `1px solid ${LINE}`, borderRadius: 10 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={S.th}>When</th><th style={S.th}>What</th></tr></thead>
                  <tbody>{found.items.map(i => <tr key={i.kind + i.id}><td style={{ ...S.td, whiteSpace: 'nowrap' }}>{fmt(i.at)}</td><td style={S.td}>{i.label}</td></tr>)}</tbody></table>
              </div>
            </>)}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12, marginTop: 14 }}>
              <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: 14 }}>
                <b>Right to know</b><p style={S.sub}>Download a copy of everything above: call dates, notes, transcripts, voicemail transcripts and callbacks. Recordings are listed, not included.</p>
                <button style={{ ...S.btn, marginTop: 10 }} disabled={!!busy || !total} onClick={exportCopy}>{busy === 'export' ? 'Preparing…' : 'Download a copy'}</button>
              </div>
              <div style={{ border: `1px solid light-dark(#F4C7C0, #4a2320)`, borderRadius: 12, padding: 14 }}>
                <b style={{ color: RED }}>Right to delete</b>
                <p style={S.sub}>Permanently deletes their recordings, screen recordings, transcripts, voicemails, notes and contact details. Call counts and agent scores stay, with the caller removed. This can’t be undone.</p>
                {total > 0 && <>
                  <label style={{ ...S.lbl, marginTop: 10 }}>Type <b>{word}</b> to confirm<input value={confirm} onChange={e => setConfirm(e.target.value)} style={S.in} aria-label="Confirm" /></label>
                  <button style={{ ...S.danger, marginTop: 10 }} disabled={!!busy || confirm.trim().toLowerCase() !== String(word).toLowerCase()} onClick={erase}>{busy === 'erase' ? 'Erasing…' : `Erase ${total} record${total === 1 ? '' : 's'}`}</button>
                </>}
              </div>
            </div>
          </div>
        )}
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>Request log</h3>
        <p style={{ ...S.sub, marginBottom: 10 }}>Your proof that each request was handled. Only the last 4 digits are kept, never the full number or email.</p>
        {!list ? 'Loading…' : list.length === 0 ? <p style={S.sub}>No requests yet.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['Received', 'Type', 'Caller', 'Reference', 'Status', 'Due', 'Handled by', 'Result'].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
              <tbody>{list.map(r => {
                const late = r.status === 'open' && r.due_on < today()
                return (
                  <tr key={r.id}>
                    <td style={S.td}>{day(r.received_on)}</td>
                    <td style={S.td}>{r.kind === 'delete' ? 'Delete' : 'Copy of data'}</td>
                    <td style={S.td}>{r.hint || '—'}</td><td style={S.td}>{r.reference || '—'}</td>
                    <td style={S.td}><span style={{ ...S.pill, background: r.status === 'done' ? 'light-dark(#E3F6EF, #0D2A22)' : late ? 'light-dark(#FEF2F2, #2a1515)' : 'light-dark(#FFF4DE, #2b2210)', color: r.status === 'done' ? 'light-dark(#0F7B5C, #3DD6A3)' : late ? RED : 'light-dark(#8A5A00, #e5b04a)' }}>{r.status === 'done' ? 'Done' : r.status === 'denied' ? 'Denied' : late ? 'Overdue' : 'Open'}</span></td>
                    <td style={S.td}>{day(r.due_on)}</td>
                    <td style={S.td}>{r.done_by || r.by || '—'}{r.done_at && <div style={{ ...S.sub, fontSize: 12 }}>{fmt(r.done_at)}</div>}</td>
                    <td style={{ ...S.td, fontSize: 12.5, color: MUTED }}>{r.result ? Object.entries(r.result).filter(([k, v]) => k !== 'media' && v).map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(', ') + (r.result.media ? `; ${r.result.media.twilio_deleted || 0} recordings, ${r.result.media.files_deleted || 0} files deleted` : '') : (r.notes || '—')}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
