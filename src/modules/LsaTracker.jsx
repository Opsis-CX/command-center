import React, { useEffect, useState, useCallback, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { useDriveAccess } from '../lib/driveAccess'
import LsaReview from './LsaReview'

// LSA chat lead tracker — lives inside the #GarageCo LSA Chat Team channel.
// One row per LSA chat. Logging a booking auto-posts a celebration into this
// channel (Postgres trigger). Open leads get an escalating follow-up cadence
// (15m,30m,3h,24h,72h,120h,168h from came-in) that pops up for every channel
// member (fire_lsa_followups() cron -> notifications -> LsaReminderPopup).

const OUTCOMES = [
  'LSA waiting on customer reply',
  'LSA Follow Up',
  'LSA Outbound Call',
  'LSA Booked',
  'LSA Not Booked',
  'LSA Not relevant',
  'LSA Out of Service Area',
  'LSA Transferred to brand',
]

// Quick follow-up presets (label, minutes-from-now) — they fill the time field.
const PRESET_MINS = [['+15m', 15], ['+30m', 30], ['+3h', 180], ['+24h', 1440], ['+72h', 4320], ['+120h', 7200], ['+168h', 10080]]
const presetBtn = { padding: '4px 9px', fontSize: 12, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink-soft)', cursor: 'pointer', fontFamily: 'inherit' }

// <input type="datetime-local"> value <-> Date, in the browser's local time.
function isoToLocalInput(v) {
  if (!v) return ''
  const d = v instanceof Date ? v : new Date(v)
  if (isNaN(d)) return ''
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
function fromNow(min) { return isoToLocalInput(new Date(Date.now() + min * 60000)) }

const ctl = {
  padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 8,
  background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit', fontSize: 13,
}

function todayNY() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}
// Shifts a 'YYYY-MM-DD' string by whole calendar days (UTC-anchored, so this
// never gets reinterpreted into a different day by the browser's own zone).
function shiftDate(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  const p = n => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}
function shortDate(d) {
  if (!d) return '—'
  const [, m, day] = d.split('-').map(Number)
  const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m - 1]
  return `${mon} ${day}`
}
function shortDT(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('en-US', {
      timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    })
  } catch { return '—' }
}

export default function LsaTracker({ me }) {
  const [brands, setBrands] = useState([])
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [modalLead, setModalLead] = useState(undefined) // undefined = closed, null = new, obj = edit
  const [tab, setTab] = useState('followup') // 'followup' | 'today' | 'yesterday' | 'all'
  const [search, setSearch] = useState('')
  const staff = useDriveAccess() === true          // staff only (is_staff); agents never see quality reviews
  const [scores, setScores] = useState({})        // lead_id -> { score, agents, scored_at }
  const [reviewLead, setReviewLead] = useState(null)
  const loadScores = useCallback(async () => {
    const { data } = await supabase.from('lsa_chat_reviews').select('lead_id, score, agents, scored_at').order('scored_at', { ascending: false }).limit(1000)
    if (data) setScores(Object.fromEntries(data.map(x => [x.lead_id, x])))
  }, [])
  useEffect(() => { if (staff) loadScores() }, [staff, loadScores])
  const [gOpen, setGOpen] = useState(false)       // Google connection panel (12/14, Rob #75)
  const [g, setG] = useState(null)                // lsa-google status
  const loadG = useCallback(async () => {
    const { data } = await supabase.functions.invoke('lsa-google', { body: { action: 'status' } })
    if (data && !data.error) setG(data)
  }, [])
  useEffect(() => { loadG() }, [loadG])
  useEffect(() => {   // back from Google's sign-in page
    const u = new URL(window.location.href); const st = u.searchParams.get('lsa_google')
    if (!st) return
    setGOpen(true); if (st === 'error') setErr('Google sign-in: ' + (u.searchParams.get('msg') || 'failed'))
    u.searchParams.delete('lsa_google'); u.searchParams.delete('msg'); window.history.replaceState(null, '', u.toString()); loadG()
  }, [loadG])

  const load = useCallback(async () => {
    setErr('')
    const b = await supabase.from('qa_brands').select('name,sort_order,active').eq('active', true).order('sort_order')
    if (!b.error && b.data) {
      const seen = new Set(); const names = []
      for (const r of b.data) { if (!seen.has(r.name)) { seen.add(r.name); names.push(r.name) } }
      setBrands(names)
    }
    const r = await supabase.from('lsa_leads').select('*').eq('voided', false)
      .order('created_at', { ascending: false }).limit(500)
    if (r.error) setErr(r.error.message)
    else setRows(r.data || [])
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const ch = supabase.channel('lsa_leads_live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lsa_leads' }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [load])

  const today = todayNY()
  const yesterday = shiftDate(today, -1)
  const todays = useMemo(() => rows.filter(r => r.lead_date === today), [rows, today])
  const yesterdays = useMemo(() => rows.filter(r => r.lead_date === yesterday), [rows, yesterday])
  const openRows = useMemo(() => rows.filter(r => r.is_open).sort((a, b) =>
    (a.follow_up_at || '9999').localeCompare(b.follow_up_at || '9999') ||
    a.created_at.localeCompare(b.created_at)
  ), [rows])

  const tally = useMemo(() => {
    const m = {}
    for (const r of todays) {
      m[r.brand] = m[r.brand] || { total: 0, booked: 0 }
      m[r.brand].total++
      if (r.outcome === 'LSA Booked') m[r.brand].booked++
    }
    return Object.entries(m).sort((a, b) => a[0].localeCompare(b[0]))
  }, [todays])

  async function patch(id, fields) {
    const { error } = await supabase.from('lsa_leads').update(fields).eq('id', id)
    if (error) setErr(error.message); else load()
  }

  const tabBtn = (on) => ({
    padding: '5px 14px', fontSize: 13, fontWeight: 700, border: 'none', cursor: 'pointer',
    background: on ? 'var(--accent, #0d9488)' : 'var(--surface)', color: on ? '#fff' : 'var(--ink-soft)',
    fontFamily: 'inherit',
  })

  const baseList = tab === 'followup' ? openRows : tab === 'today' ? todays : tab === 'yesterday' ? yesterdays
    : tab === 'reviewed' ? rows.filter(r => scores[r.id]).sort((a, b) => scores[b.id].scored_at.localeCompare(scores[a.id].scored_at)) : rows

  const q = search.trim().toLowerCase()
  const list = useMemo(() => {
    if (!q) return baseList
    return baseList.filter(r => (
      (r.lead_name || '').toLowerCase().includes(q) ||
      (r.brand || '').toLowerCase().includes(q) ||
      (r.phone || '').toLowerCase().includes(q) ||
      (r.notes || '').toLowerCase().includes(q) ||
      (r.outcome || '').toLowerCase().includes(q) ||
      (r.lsa_link || '').toLowerCase().includes(q)
    ))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseList, q])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0, minHeight: 0, background: 'var(--surface)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--line)', flex: 'none', flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={() => setModalLead(null)}>＋ Log LSA lead</button>
        <button className="btn btn-ghost" onClick={() => setGOpen(true)} title="Bring Google LSA messages in automatically"
          style={{ padding: '5px 10px', fontSize: 13 }}>
          {g?.signed_in_as && g?.developer_token && g?.accounts?.some(a => a.enabled)
            ? <>🟢 Google · {g.accounts.filter(a => a.enabled).length} brand{g.accounts.filter(a => a.enabled).length === 1 ? '' : 's'}</>
            : <>⚪ Connect Google LSA</>}
        </button>
        <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}>
          <button onClick={() => setTab('followup')} style={tabBtn(tab === 'followup')}>Needs follow-up ({openRows.length})</button>
          <button onClick={() => setTab('today')} style={{ ...tabBtn(tab === 'today'), borderLeft: '1px solid var(--line)' }}>Today ({todays.length})</button>
          <button onClick={() => setTab('yesterday')} style={{ ...tabBtn(tab === 'yesterday'), borderLeft: '1px solid var(--line)' }}>Yesterday ({yesterdays.length})</button>
          <button onClick={() => setTab('all')} style={{ ...tabBtn(tab === 'all'), borderLeft: '1px solid var(--line)' }}>All ({rows.length})</button>
          {staff && <button onClick={() => setTab('reviewed')} style={{ ...tabBtn(tab === 'reviewed'), borderLeft: '1px solid var(--line)' }}>Reviewed ({rows.filter(r => scores[r.id]).length})</button>}
        </div>
        <div style={{ position: 'relative', marginLeft: 'auto', flex: '1 1 200px', maxWidth: 260 }}>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search chats… (name, brand, phone, notes)"
            style={{ ...ctl, width: '100%', paddingRight: search ? 26 : 8 }}
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              title="Clear search"
              style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-soft)', fontSize: 13, padding: 2, lineHeight: 1 }}
            >✕</button>
          )}
        </div>
        {err && <span className="login-err" style={{ margin: 0 }}>{err}</span>}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '10px 14px', flex: 'none', borderBottom: '1px solid var(--line)' }}>
        <span className="page-sub" style={{ fontSize: 12, alignSelf: 'center' }}>Today:</span>
        {tally.length === 0 && <span className="page-sub" style={{ fontSize: 12 }}>no leads logged yet</span>}
        {tally.map(([brand, t]) => (
          <span key={brand} className="badge" title={`${t.total} lead(s), ${t.booked} booked`}>
            {brand} · {t.total}{t.booked ? ` · ${t.booked}✓` : ''}
          </span>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {loading && <div className="page-sub">Loading…</div>}
        {!loading && list.length === 0 && (
          <div className="page-sub" style={{ padding: '20px 0', textAlign: 'center' }}>
            {q
              ? `No chats match "${search.trim()}".`
              : (tab === 'followup' ? 'Nothing waiting on follow-up. 🎉' : tab === 'today' ? 'No LSA leads logged today yet.' : tab === 'yesterday' ? 'No LSA leads logged yesterday.' : tab === 'reviewed' ? 'No chats reviewed yet. Click Review on any chat to score it.' : 'No LSA leads yet.')}
          </div>
        )}
        {list.map(r => (
          <LeadRow key={r.id} r={r} replies={!!g?.replies}
            review={scores[r.id]} onReview={staff ? () => setReviewLead(r) : null}
            onOutcome={(v) => patch(r.id, v === 'LSA Booked' && !r.booked_date ? { outcome: v, booked_date: r.lead_date } : { outcome: v })}
            onEdit={() => setModalLead(r)}
            onVoid={(reason) => patch(r.id, { voided: true, void_reason: reason || null })}
          />
        ))}
      </div>

      {gOpen && <GoogleSetup g={g} brands={brands} onClose={() => setGOpen(false)} onChanged={(d) => { setG(d); load() }} />}
      {reviewLead && <LsaReview lead={reviewLead} onClose={() => setReviewLead(null)} onSaved={loadScores} />}
      {modalLead !== undefined && (
        <LeadModal brands={brands} lead={modalLead}
          onClose={() => setModalLead(undefined)}
          onSaved={() => { setModalLead(undefined); load() }} />
      )}
    </div>
  )
}

function LeadRow({ r, replies, review, onReview, onOutcome, onEdit, onVoid }) {
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')
  const [thread, setThread] = useState(false)
  const google = r.source === 'google'
  return (
    <div className="card" style={{ padding: '10px 12px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', ...(google && r.unread ? { borderColor: 'var(--accent, #0d9488)' } : {}) }}>
      <div style={{ minWidth: 0, flex: '1 1 190px' }}>
        <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {google && r.unread && <span title="New message from the customer" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, background: 'var(--accent, #0d9488)', marginRight: 6 }} />}
          {r.lead_name || '(no name)'} <span style={{ color: 'var(--ink-soft)', fontWeight: 400 }}>· {r.brand}</span>
          {google && <span className="badge" style={{ marginLeft: 6, fontSize: 10.5 }} title="Came in automatically from Google">Google</span>}
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-soft)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>{r.phone || '—'}</span>
          <span>in {shortDate(r.lead_date)}</span>
          {r.booked_date && <span style={{ color: 'var(--accent)' }}>booked {shortDate(r.booked_date)}</span>}
          {r.is_open && r.follow_up_at && <span title="Next reminder">⏰ {shortDT(r.follow_up_at)}</span>}
          {r.lsa_link
            ? <a href={r.lsa_link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', fontWeight: 600 }}>↗ LSA chat</a>
            : <button onClick={onEdit} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--accent)', fontFamily: 'inherit', fontSize: 12 }}>🔗 add link</button>}
        </div>
        {r.notes && (
          <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            📝 {r.notes}
          </div>
        )}
      </div>
      {google && <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={() => setThread(t => !t)}>{thread ? 'Hide messages' : `Messages${r.unread ? ' •' : ''}`}</button>}
      <select value={r.outcome} onChange={e => onOutcome(e.target.value)} style={ctl} title="Outcome">
        {OUTCOMES.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      {onReview && <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={onReview} title="Quality review: score, who handled it and when">{review ? `Quality ${review.score ?? '—'}%` : 'Review'}</button>}
      <button className="btn btn-ghost" style={{ padding: '4px 10px' }} onClick={onEdit} title="Edit details / dates / notes / reminder">Edit</button>
      {!confirming
        ? <button className="btn btn-ghost" style={{ padding: '4px 9px' }} onClick={() => setConfirming(true)} title="Void (wrong entry)">✕</button>
        : (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <input value={reason} onChange={e => setReason(e.target.value)} placeholder="reason (optional)" style={{ ...ctl, width: 130 }} />
            <button className="btn btn-ghost" style={{ padding: '4px 8px' }} onClick={() => { setConfirming(false); setReason('') }}>Cancel</button>
            <button className="btn btn-primary" style={{ padding: '4px 8px', background: 'var(--failed, #dc2626)' }} onClick={() => { onVoid(reason); setConfirming(false); setReason('') }}>Void</button>
          </div>
        )}
      {thread && <Thread lead={r} replies={replies} />}
    </div>
  )
}

// 12/14 (Rob #75): the Google LSA conversation for one lead, with a reply box (sends through Google when an
// admin has turned replies on; otherwise CSRs reply in Google's LSA inbox).
function Thread({ lead, replies }) {
  const [msgs, setMsgs] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('lsa_google_messages').select('id, participant, text, at, attachments, sent_by').eq('lsa_lead_id', lead.id).order('at')
    if (error) setErr(error.message); else setMsgs(data || [])
  }, [lead.id])
  useEffect(() => { load()
    if (lead.unread) supabase.functions.invoke('lsa-google', { body: { action: 'mark_read', lead_id: lead.id } })
  }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  async function send() {
    setBusy(true); setErr('')
    const { data, error } = await supabase.functions.invoke('lsa-google', { body: { action: 'reply', lead_id: lead.id, text } })
    setBusy(false)
    const m = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error) || error?.message
    if (m) { setErr(m); return }
    setText(''); load()
  }
  return (
    <div style={{ flexBasis: '100%', borderTop: '1px solid var(--line)', paddingTop: 8, display: 'grid', gap: 6 }}>
      {msgs === null && <div className="page-sub" style={{ fontSize: 12 }}>Loading messages…</div>}
      {msgs?.length === 0 && <div className="page-sub" style={{ fontSize: 12 }}>No messages pulled from Google yet.</div>}
      {(msgs || []).map(m => {
        const us = m.participant === 'ADVERTISER'
        return (
          <div key={m.id} style={{ alignSelf: us ? 'end' : 'start', justifySelf: us ? 'end' : 'start', maxWidth: '80%', background: us ? 'var(--accent, #0d9488)' : 'var(--line)', color: us ? '#fff' : 'inherit', borderRadius: 12, padding: '6px 10px', fontSize: 13, whiteSpace: 'pre-wrap' }}>
            {m.text || (m.attachments?.length ? '📎 Attachment' : '(no text)')}
            <div style={{ fontSize: 10.5, opacity: 0.75, marginTop: 2 }}>{us ? 'Us' : 'Customer'} · {shortDT(m.at)}</div>
          </div>
        )
      })}
      {replies
        ? <div style={{ display: 'flex', gap: 6 }}>
            <textarea rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="Reply to the customer through Google…" style={{ ...ctl, flex: 1, resize: 'vertical' }} />
            <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={send}>{busy ? 'Sending…' : 'Send'}</button>
          </div>
        : <div className="page-sub" style={{ fontSize: 12 }}>Reply in Google's LSA inbox for now. Replies from here turn on once Google is connected and a test reply is confirmed.</div>}
      {err && <div className="login-err" style={{ margin: 0 }}>{err}</div>}
    </div>
  )
}

// 12/14 (Rob #75): what's needed to bring Google LSA messages in, step by step. Admins set it up; others see status.
function GoogleSetup({ g, brands, onClose, onChanged }) {
  const [token, setToken] = useState('')
  const [mgr, setMgr] = useState(g?.manager_id || '')
  const [customers, setCustomers] = useState(null)
  const [map, setMap] = useState(() => Object.fromEntries((g?.accounts || []).map(a => [a.brand, a.customer_id])))
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const admin = !!g?.is_admin
  async function call(action, body = {}) {
    setBusy(action); setErr(''); setNote('')
    const { data, error } = await supabase.functions.invoke('lsa-google', { body: { action, ...body } })
    setBusy('')
    const m = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error) || error?.message
    if (m) { setErr(m); return null }
    return data
  }
  const done = (ok) => <span style={{ fontWeight: 800, color: ok ? 'var(--accent, #0d9488)' : 'var(--ink-soft)', width: 22, flex: 'none' }}>{ok ? '✓' : '○'}</span>
  const step = { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 0', borderTop: '1px solid var(--line)' }
  const small = { fontSize: 12, color: 'var(--ink-soft)', margin: '3px 0 0' }
  const mapped = (g?.accounts || []).filter(a => a.enabled)
  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal" style={{ maxWidth: 680, width: '94vw', maxHeight: '88vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 4px' }}>Google LSA messages</h3>
        <p className="page-sub" style={{ margin: '0 0 8px', fontSize: 13 }}>Once connected, every LSA message lead shows up here on its own (no more logging by hand), with the customer's messages, every 2 minutes. Nothing is pulled until all four steps are done.</p>

        <div style={step}>{done(g?.developer_token)}<div style={{ flex: 1 }}>
          <b>1. Google Ads developer token</b>
          <p style={small}>In the Google Ads <b>manager account</b>: Tools → Setup → <b>API Center</b> → apply for a developer token. Google has to approve it (Basic access); it can take a few days. Paste it here once approved.</p>
          {admin && <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder={g?.developer_token ? 'Saved — paste a new one to replace' : 'Developer token'} style={{ ...ctl, flex: 1 }} />
            <button className="btn btn-primary" disabled={!token.trim() || !!busy} onClick={async () => { const d = await call('save_settings', { developer_token: token }); if (d) { setToken(''); onChanged(d) } }}>Save</button>
          </div>}
        </div></div>

        <div style={step}>{done(!!g?.manager_id)}<div style={{ flex: 1 }}>
          <b>2. Manager account ID</b>
          <p style={small}>The Google Ads manager (MCC) account that every brand's LSA account is linked under: whoever owns GarageCo's LSA accounts (GarageCo or their agency) sends a link request, or links the LSA accounts to a manager account we own. 10 digits, shown top-right in Google Ads.</p>
          {admin && <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input value={mgr} onChange={e => setMgr(e.target.value)} placeholder="123-456-7890" style={{ ...ctl, flex: 1 }} />
            <button className="btn btn-primary" disabled={!!busy} onClick={async () => { const d = await call('save_settings', { manager_id: mgr }); if (d) onChanged(d) }}>Save</button>
          </div>}
        </div></div>

        <div style={step}>{done(!!g?.signed_in_as)}<div style={{ flex: 1 }}>
          <b>3. Sign in with Google</b>
          <p style={small}>Someone with access to that manager account signs in once and allows Google Ads access. {g?.signed_in_as ? <>Signed in as <b>{g.signed_in_as}</b>.</> : 'Not signed in yet.'}</p>
          <p style={small}>Our Google Cloud OAuth client needs this redirect URI added once (APIs &amp; Services → Credentials): <code style={{ userSelect: 'all' }}>{g?.redirect_uri}</code>, and the Google Ads API enabled on that project.</p>
          {admin && <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button className="btn btn-primary" disabled={!!busy || !g?.oauth_client} onClick={async () => { const d = await call('oauth_start', { return_to: window.location.href }); if (d?.url) window.location.href = d.url }}>{g?.signed_in_as ? 'Sign in again' : 'Sign in with Google'}</button>
            {g?.signed_in_as && <button className="btn btn-ghost" disabled={!!busy} onClick={async () => { const d = await call('disconnect'); if (d) onChanged(d) }}>Disconnect</button>}
          </div>}
        </div></div>

        <div style={step}>{done(mapped.length > 0)}<div style={{ flex: 1 }}>
          <b>4. Match each brand to its LSA account</b>
          <p style={small}>Pick the Google Ads account each brand's Local Services ads run in. Brands left blank aren't pulled.</p>
          {admin && <button className="btn btn-ghost" style={{ marginTop: 6 }} disabled={!!busy || !g?.signed_in_as || !g?.developer_token || !g?.manager_id}
            onClick={async () => { const d = await call('customers'); if (d) setCustomers(d.customers || []) }}>{busy === 'customers' ? 'Loading…' : 'Load accounts from Google'}</button>}
          <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
            {brands.map(b => {
              const a = (g?.accounts || []).find(x => x.brand === b)
              return (
                <div key={b} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                  <span style={{ width: 150, fontWeight: 600 }}>{b}</span>
                  {admin && customers
                    ? <select value={map[b] || ''} style={{ ...ctl, flex: 1 }} onChange={async e => {
                        const c = customers.find(x => x.id === e.target.value); setMap(m => ({ ...m, [b]: e.target.value }))
                        const d = await call('save_account', { brand: b, customer_id: e.target.value, account_name: c?.name, time_zone: c?.time_zone }); if (d) onChanged(d)
                      }}>
                        <option value="">Not connected</option>
                        {customers.map(c => <option key={c.id} value={c.id}>{c.name || c.id} ({c.id})</option>)}
                      </select>
                    : <span style={{ color: 'var(--ink-soft)' }}>{a ? `${a.account_name || a.customer_id}` : 'Not connected'}</span>}
                  {a && <span style={{ fontSize: 11.5, color: a.last_error ? 'var(--failed, #dc2626)' : 'var(--ink-soft)' }}>
                    {a.last_error ? `⚠ ${a.last_error}` : a.last_sync_at ? `synced ${shortDT(a.last_sync_at)}` : 'waiting for first sync'}</span>}
                </div>
              )
            })}
          </div>
        </div></div>

        <div style={step}>{done(!!g?.replies)}<div style={{ flex: 1 }}>
          <b>Replies from Command Center</b>
          <p style={small}>Off until we send one test reply to a real lead and confirm the customer gets it. Until then CSRs reply in Google's LSA inbox; the conversation still shows here.</p>
          {admin && <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13, marginTop: 6 }}>
            <input type="checkbox" checked={!!g?.replies} disabled={!!busy || !mapped.length} onChange={async e => { const d = await call('save_settings', { replies: e.target.checked }); if (d) onChanged(d) }} /> Let CSRs reply from Command Center</label>}
        </div></div>

        {!admin && <p className="page-sub" style={{ fontSize: 12 }}>Only admins can change these settings.</p>}
        {err && <div className="login-err" style={{ margin: '8px 0 0' }}>{err}</div>}
        {note && <div className="page-sub" style={{ marginTop: 8 }}>{note}</div>}
        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          {admin && mapped.length > 0 && <button className="btn btn-ghost" disabled={!!busy} onClick={async () => { const d = await call('sync'); if (d) { const n = (d.accounts || []).map(a => `${a.brand}: ${a.error ? a.error : `${a.added} new, ${a.msgs} messages`}`).join(' · '); const s = await call('status'); if (s) onChanged(s); setNote(n) } }}>{busy === 'sync' ? 'Checking…' : 'Check Google now'}</button>}
          <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  )
}

function LeadModal({ brands, lead, onClose, onSaved }) {
  const isEdit = !!lead
  const [brand, setBrand] = useState(lead?.brand || brands[0] || '')
  const [name, setName] = useState(lead?.lead_name || '')
  const [phone, setPhone] = useState(lead?.phone || '')
  const [lsaLink, setLsaLink] = useState(lead?.lsa_link || '')
  const [outcome, setOutcome] = useState(lead?.outcome || 'LSA waiting on customer reply')
  const [leadDate, setLeadDate] = useState(lead?.lead_date || todayNY())
  const [bookedDate, setBookedDate] = useState(lead?.booked_date || '')
  const [notes, setNotes] = useState(lead?.notes || '')
  const [remindAt, setRemindAt] = useState(lead?.follow_up_at ? isoToLocalInput(lead.follow_up_at) : '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const booked = outcome === 'LSA Booked'

  async function save() {
    if (!brand) { setErr('Pick a brand'); return }
    if (!leadDate) { setErr('Pick the date the lead came in'); return }
    setSaving(true); setErr('')
    const payload = {
      brand,
      lead_name: name.trim() || null,
      phone: phone.trim() || null,
      lsa_link: lsaLink.trim() || null,
      outcome,
      lead_date: leadDate,
      booked_date: booked ? (bookedDate || leadDate) : (bookedDate || null),
      notes: notes.trim() || null,
    }
    // Follow-up reminder time. Set = that exact time; blank on a new lead = start
    // the auto cadence (trigger sets +15m); blank on edit = leave it unchanged.
    if (remindAt) {
      payload.follow_up_at = new Date(remindAt).toISOString()
    } else if (!isEdit) {
      payload.follow_up_at = null
    }
    const q = isEdit
      ? supabase.from('lsa_leads').update(payload).eq('id', lead.id)
      : supabase.from('lsa_leads').insert(payload)
    const { error } = await q
    if (error) { setErr(error.message); setSaving(false); return }
    onSaved()
  }

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal">
        <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>{isEdit ? 'Edit LSA lead' : 'Log LSA lead'}</h3>
        <p className="page-sub" style={{ marginBottom: 16 }}>LSA chats only. Logging a booking auto-posts it to this channel.</p>
        {err && <div className="login-err" style={{ marginBottom: 14 }}>{err}</div>}
        <div className="field"><label>Brand</label>
          <select value={brand} onChange={e => setBrand(e.target.value)} autoFocus>
            {brands.length === 0 && <option value="">—</option>}
            {brands.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>
        <div className="field"><label>Lead name</label>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Nick Bunch" /></div>
        <div className="field"><label>Phone</label>
          <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="optional" /></div>
        <div className="field"><label>LSA chat link</label>
          <input value={lsaLink} onChange={e => setLsaLink(e.target.value)} placeholder="paste the link from the LSA email (optional)" /></div>
        <div className="field"><label>Outcome</label>
          <select value={outcome} onChange={e => setOutcome(e.target.value)}>
            {OUTCOMES.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <div className="field" style={{ flex: '1 1 130px' }}><label>Date lead came in</label>
            <input type="date" value={leadDate} onChange={e => setLeadDate(e.target.value)} /></div>
          <div className="field" style={{ flex: '1 1 130px' }}><label>Booked date{booked ? '' : ' (if booked)'}</label>
            <input type="date" value={bookedDate} onChange={e => setBookedDate(e.target.value)} /></div>
        </div>
        <div className="field"><label>Notes</label>
          <textarea value={notes} rows={2} maxLength={200}
            onChange={e => setNotes(e.target.value.replace(/\n{2,}/g, '\n').split('\n').slice(0, 2).join('\n'))}
            placeholder="short note (2 lines max)" style={{ resize: 'none' }} /></div>
        <div className="field"><label>Follow-up reminder time</label>
          <input type="datetime-local" value={remindAt} onChange={e => setRemindAt(e.target.value)} />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {PRESET_MINS.map(([lbl, min]) => (
              <button type="button" key={lbl} style={presetBtn} onClick={() => setRemindAt(fromNow(min))}>{lbl}</button>
            ))}
            <button type="button" style={presetBtn} onClick={() => setRemindAt('')}>Auto</button>
          </div>
          <div className="page-sub" style={{ fontSize: 11, marginTop: 4 }}>Blank = auto cadence (15m → 168h from came-in).</div>
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={save} disabled={saving}>{saving ? 'Saving…' : (isEdit ? 'Save' : 'Log lead')}</button>
        </div>
      </div>
    </div>
  )
}
