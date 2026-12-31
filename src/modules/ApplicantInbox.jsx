import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'

// 12/31: an applicant's emails in the Opsis Inbox (Help Center mailbox tickets), shown on their Hiring card.
// Only people who can open that mailbox see anything here (the database decides).
const STATUS = { open: 'Open', pending: 'Waiting on them', resolved: 'Resolved', closed: 'Closed' }
const fmt = iso => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })

export default function ApplicantInbox({ app }) {
  const [rows, setRows] = useState(null)
  useEffect(() => {
    let on = true
    setRows(null)
    if (!app?.email || /@(opsiscx|turritopsisconsulting)\.com$/i.test(app.email.trim())) { setRows([]); return }
    supabase.from('help_tickets').select('id, ticket_number, subject, status, mailbox, updated_at, created_at')
      .not('mailbox', 'is', null).ilike('source_email', app.email.trim().replace(/[\\%_]/g, m => '\\' + m))
      .order('updated_at', { ascending: false }).limit(20)
      .then(({ data }) => { if (on) setRows(data || []) }, () => { if (on) setRows([]) })
    return () => { on = false }
  }, [app?.id, app?.email])
  if (!rows || rows.length === 0) return null
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-soft)', marginBottom: 6 }}>📥 Emails from them ({rows.length})</div>
      <div style={{ display: 'grid', gap: 6 }}>
        {rows.map(t => (
          <Link key={t.id} to={`/help?ticket=${t.id}`} style={{ display: 'flex', gap: 8, alignItems: 'baseline', textDecoration: 'none', color: 'var(--ink)', border: '1px solid var(--line)', background: 'var(--canvas)', borderRadius: 8, padding: '7px 10px', fontSize: 13 }}>
            <b style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>#{t.ticket_number} · {t.subject}</b>
            <span style={{ fontSize: 11.5, color: t.status === 'open' ? 'var(--failed)' : 'var(--ink-soft)', fontWeight: 700, flex: 'none' }}>{STATUS[t.status] || t.status}</span>
            <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', flex: 'none' }}>{fmt(t.updated_at || t.created_at)}</span>
          </Link>
        ))}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 4 }}>Opens the conversation in the Help Center, where you can reply by email.</div>
    </div>
  )
}
