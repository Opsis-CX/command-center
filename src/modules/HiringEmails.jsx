import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { sanitizeHtml } from '../lib/RichEditor'

// ============================================================
//  HIRING EMAILS (Brittney 12/23) — every hiring email: who, when, what,
//  sent or failed, and who sent it. Source: hiring_email_log (written by the
//  send-hiring-email, onboard-hire and pipeline-reminders functions). Rows marked
//  "From history" were rebuilt from the stage history; the full log starts 12/23.
//  <HiringEmails/> is the "Emails" view on the Hiring page; <ApplicantEmails/>
//  is the list inside one applicant's card.
// ============================================================

export const EMAIL_KIND = {
  received: 'Application received',
  out_of_area: 'Not hiring in their state',
  auto_denied: 'Declined (auto-screen)',
  denied: 'Declined',
  approved: 'Approved — assessment link',
  capacity_hold: 'On hold (at capacity)',
  capacity_release: 'Off hold — resuming',
  waitlist: 'Passed — waitlist',
  assessment_passed: 'Assessment passed',
  assessment_denied: 'Assessment declined',
  welcome: 'Welcome — login & certification',
  five9_credentials: 'Five9 login + book mock call',
  mock_passed: "Mock passed — you're in",
  mock_failed: 'Mock call declined',
  reminder: 'Reminder',
  reminder_approved: 'Reminder: take the assessment',
  reminder_assessment_sent: 'Reminder: take the assessment',
  reminder_rippling_awaiting_signature: 'Reminder: sign Rippling',
  reminder_cert_assigned: 'Reminder: start certification',
  reminder_certifying: 'Reminder: finish certification',
  reminder_mock_requested: 'Reminder: schedule mock call',
  reminder_mock_scheduled: 'Reminder: complete mock call',
  auto_decline: 'Declined (inactive 14 days)',
}
export const kindLabel = (k) => EMAIL_KIND[k] || (k || '').replace(/_/g, ' ')
const fmt = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'
const inp = { padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }

async function loadLog(applicationId) {
  const all = []
  for (let from = 0; ; from += 1000) {
    let q = supabase.from('hiring_email_log').select('id, created_at, application_id, to_email, kind, subject, status, error, sender, sent_by, source')
      .order('created_at', { ascending: false }).range(from, from + 999)
    if (applicationId) q = q.eq('application_id', applicationId)
    const { data, error } = await q
    if (error) throw error
    all.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return all
}
function useNames() {
  const [names, setNames] = useState({})
  useEffect(() => {
    supabase.from('profiles').select('id, full_name').is('client_id', null)
      .then(({ data }) => setNames(Object.fromEntries((data || []).map(p => [p.id, p.full_name]))))
  }, [])
  return names
}
const StatusChip = ({ s }) => s === 'failed'
  ? <span style={{ fontSize: 11.5, fontWeight: 800, color: 'light-dark(#B91C1C, #f87171)', background: 'light-dark(#FEF2F2, #391313)', border: '1px solid light-dark(#FECACA, #642b2b)', borderRadius: 999, padding: '1px 8px' }}>✗ Failed</span>
  : <span style={{ fontSize: 11.5, fontWeight: 800, color: 'light-dark(#047857, #34d399)', background: 'light-dark(#ECFDF5, #133927)', border: '1px solid light-dark(#A7F3D0, #2b644a)', borderRadius: 999, padding: '1px 8px' }}>✓ Sent</span>
const who = (r, names) => r.sent_by ? (names[r.sent_by] || 'A team member') : r.source === 'history' ? 'Automatic (from history)' : (r.source || 'Automatic')

// the saved copy of one email (passwords blanked out)
function EmailPreview({ row, onClose }) {
  const [html, setHtml] = useState(null)
  useEffect(() => {
    supabase.from('hiring_email_log').select('body_html').eq('id', row.id).maybeSingle()
      .then(({ data }) => setHtml(data?.body_html || ''))
  }, [row.id])
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 3000, display: 'grid', placeItems: 'center', padding: 20 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', borderRadius: 14, width: 'min(640px, 100%)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <div style={{ fontWeight: 800 }}>{row.subject || kindLabel(row.kind)}</div>
            <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>To {row.to_email} · {fmt(row.created_at)} · from {row.sender || '—'}</div>
          </div>
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
        <div style={{ padding: 16, overflowY: 'auto', background: '#fff', color: '#1a1a1a' }}>
          {html === null ? 'Loading…' : html ? <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }} />
            : <p style={{ color: '#666' }}>No copy of this email was saved (it was sent before the email log started on 12/23). What it was: <b>{kindLabel(row.kind)}</b>.</p>}
        </div>
      </div>
    </div>
  )
}

export default function HiringEmails({ apps, onOpen }) {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [range, setRange] = useState('30')
  const [view, setView] = useState(null)
  const names = useNames()
  useEffect(() => { loadLog().then(setRows).catch(e => { setErr(e.message); setRows([]) }) }, [])
  const appById = useMemo(() => Object.fromEntries((apps || []).map(a => [a.id, a])), [apps])

  const shown = useMemo(() => {
    const since = range === 'all' ? 0 : Date.now() - Number(range) * 86400000
    const s = q.trim().toLowerCase()
    return (rows || []).filter(r => {
      if (new Date(r.created_at).getTime() < since) return false
      if (kind && kindLabel(r.kind) !== kind) return false
      if (status && r.status !== status) return false
      if (s) {
        const a = appById[r.application_id]
        if (!`${a?.full_name || ''} ${r.to_email} ${r.subject || ''}`.toLowerCase().includes(s)) return false
      }
      return true
    })
  }, [rows, q, kind, status, range, appById])
  const kinds = useMemo(() => [...new Set((rows || []).map(r => kindLabel(r.kind)))].sort(), [rows])
  const failedN = shown.filter(r => r.status === 'failed').length
  const people = new Set(shown.map(r => r.to_email.toLowerCase())).size

  if (rows === null) return <p className="page-sub">Loading emails…</p>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input placeholder="Search name, email or subject…" value={q} onChange={e => setQ(e.target.value)} style={{ ...inp, minWidth: 240 }} />
        <select value={kind} onChange={e => setKind(e.target.value)} style={inp}><option value="">Every kind of email</option>{kinds.map(k => <option key={k}>{k}</option>)}</select>
        <select value={status} onChange={e => setStatus(e.target.value)} style={inp}><option value="">Sent and failed</option><option value="sent">Sent only</option><option value="failed">Failed only</option></select>
        <select value={range} onChange={e => setRange(e.target.value)} style={inp}>
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All time</option>
        </select>
        <span className="page-sub" style={{ fontSize: 12.5 }}>{shown.length} email{shown.length === 1 ? '' : 's'} to {people} {people === 1 ? 'person' : 'people'}{failedN ? <> · <b style={{ color: 'var(--failed)' }}>{failedN} failed</b></> : ''}</span>
      </div>
      {err && <div style={{ color: 'var(--failed)', fontSize: 13 }}>{err}</div>}
      <div style={{ overflowX: 'auto', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ textAlign: 'left', background: 'var(--canvas)' }}>
            {['When', 'To', 'What', 'Status', 'Sent by', ''].map(h => <th key={h} style={{ padding: '9px 12px', fontSize: 12, color: 'var(--ink-soft)', fontWeight: 700, borderBottom: '1px solid var(--line)' }}>{h}</th>)}
          </tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={6} style={{ padding: 20, textAlign: 'center', color: 'var(--ink-soft)' }}>No emails match.</td></tr>}
            {shown.slice(0, 500).map(r => { const a = appById[r.application_id]
              return (
                <tr key={r.id} style={{ borderBottom: '1px solid var(--line)' }}>
                  <td style={{ padding: '8px 12px', whiteSpace: 'nowrap' }}>{fmt(r.created_at)}</td>
                  <td style={{ padding: '8px 12px' }}>
                    {a ? <button onClick={() => onOpen(a)} style={{ border: 0, background: 'none', padding: 0, font: 'inherit', fontWeight: 700, color: 'var(--accent)', cursor: 'pointer' }}>{a.full_name}</button> : <b>—</b>}
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{r.to_email}</div>
                  </td>
                  <td style={{ padding: '8px 12px' }}>{kindLabel(r.kind)}<div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{r.subject}</div></td>
                  <td style={{ padding: '8px 12px' }}><StatusChip s={r.status} />{r.error && <div style={{ fontSize: 11.5, color: 'var(--failed)', marginTop: 3, maxWidth: 260 }}>{r.error}</div>}</td>
                  <td style={{ padding: '8px 12px' }}>{who(r, names)}</td>
                  <td style={{ padding: '8px 12px' }}><button className="btn btn-ghost" style={{ fontSize: 12, padding: '3px 9px' }} onClick={() => setView(r)}>View</button></td>
                </tr>
              ) })}
          </tbody>
        </table>
      </div>
      {shown.length > 500 && <div className="page-sub" style={{ fontSize: 12 }}>Showing the newest 500. Narrow the search to see more.</div>}
      <div className="page-sub" style={{ fontSize: 12 }}>The full email log starts Dec 23, 2026. Earlier rows marked “Automatic (from history)” come from the pipeline’s stage history (reminders and welcome emails only).</div>
      {view && <EmailPreview row={view} onClose={() => setView(null)} />}
    </div>
  )
}

// inside one applicant's card
export function ApplicantEmails({ app }) {
  const [rows, setRows] = useState(null)
  const [view, setView] = useState(null)
  const names = useNames()
  useEffect(() => { setRows(null); loadLog(app.id).then(setRows).catch(() => setRows([])) }, [app.id])
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-soft)', marginBottom: 6 }}>Emails sent{rows ? ` (${rows.length})` : ''}</div>
      {rows === null ? <div className="page-sub" style={{ fontSize: 12.5 }}>Loading…</div>
        : rows.length === 0 ? <div className="page-sub" style={{ fontSize: 12.5 }}>No emails on record yet.</div>
        : <div style={{ display: 'grid', gap: 5 }}>
          {rows.map(r => (
            <button key={r.id} onClick={() => setView(r)} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', textAlign: 'left', border: '1px solid var(--line)', background: 'var(--canvas)', borderRadius: 8, padding: '6px 10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, color: 'var(--ink)' }}>
              <span><b>{kindLabel(r.kind)}</b><div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{fmt(r.created_at)} · {who(r, names)}</div>{r.error && <div style={{ fontSize: 11.5, color: 'var(--failed)' }}>{r.error}</div>}</span>
              <StatusChip s={r.status} />
            </button>
          ))}
        </div>}
      {view && <EmailPreview row={view} onClose={() => setView(null)} />}
    </div>
  )
}
