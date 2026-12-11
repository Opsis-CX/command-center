import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { usingNewPermissions, hasPerm } from '../lib/permissions'
// 12/4: each Meetings action is its own box (old rules when the new system is off)
const mBox = (k, old) => usingNewPermissions() ? hasPerm(k) : old
// 12/7: company switches from Admin settings › Configuration › Meetings (loaded once, shared)
let _msCache = null
function useMeetSetup() {
  const [ms, setMs] = useState(_msCache)
  useEffect(() => {
    if (_msCache) return
    supabase.from('meeting_settings').select('notetaker_on, apps, add_upload, add_paste, share_links').eq('id', true).maybeSingle()
      .then(({ data }) => { _msCache = data || {}; setMs(_msCache) })
  }, [])
  const m = ms || {}
  return { botOn: m.notetaker_on !== false, uploadOn: m.add_upload !== false, pasteOn: m.add_paste !== false, shareOn: m.share_links !== false }
}

// ============================================================
// Meetings — in-app notetaker (Phase 1). Upload audio or paste a transcript;
// the `meeting-process` edge function transcribes (Deepgram) + summarizes
// (Claude) into summary / decisions / topics / action items, auto-tags the
// client by attendee email domain, and can push action items into Tasks.
// Virtual-meeting auto-capture (Recall.ai) + client billing report come next.
// ============================================================

const STATUS_STYLE = {
  new: { bg: 'light-dark(#eef2ff, #1b2327)', fg: 'light-dark(#3730a3, #8a85db)', label: 'New' },
  transcribing: { bg: 'light-dark(#fef9c3, #393613)', fg: 'light-dark(#854d0e, #d27d1e)', label: 'Transcribing…' },
  ready: { bg: 'light-dark(#e0f2fe, #132a39)', fg: 'light-dark(#075985, #1f99db)', label: 'Ready' },
  summarizing: { bg: 'light-dark(#fef9c3, #393613)', fg: 'light-dark(#854d0e, #d27d1e)', label: 'Summarizing…' },
  cancelled: { bg: 'light-dark(#f1f5f9, #1b2327)', fg: 'light-dark(#475569, #b3c1c7)', label: 'Notetaker off' },
  done: { bg: 'light-dark(#dcfce7, #133920)', fg: 'light-dark(#166534, #29bc61)', label: 'Done' },
  error: { bg: 'light-dark(#fee2e2, #391313)', fg: 'light-dark(#b91c1c, #e86464)', label: 'Error' },
}
const todayISO = () => new Date().toISOString().slice(0, 10)
const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'

// ---------- Shareable recording links ----------
// Every meeting row carries a `share_token` (uuid, defaulted in the DB). The
// public `meeting-share` edge function turns that token into a watch page and
// re-fetches a FRESH presigned video URL from Recall on every click, so a link
// you paste in an email never goes stale. The token is the only secret —
// anyone with the link can watch, exactly like a Fathom share link.
const FN_BASE = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
const shareUrl = (m) => (m?.share_token ? `${FN_BASE}/functions/v1/meeting-share?t=${m.share_token}` : '')
const hasRecording = (m) => !!m?.recording_link

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch { return false }
  }
}

// ---------- Send the notetaker (recall-schedule edge fn) ----------
// action 'bot_for_url'     → paste any Zoom/Teams/Meet/Webex link (impromptu)
// action 'bot_for_meeting' → (re)send to an existing meeting row (retry)
async function callNotetaker(body) {
  const { data, error } = await supabase.functions.invoke('recall-schedule', { body })
  if (error) {
    let msg = error.message || 'Something went wrong.'
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error } catch { /* keep generic */ }
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

function StatusBadge({ status }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.new
  return <span className="badge" style={{ background: s.bg, color: s.fg, fontWeight: 700, fontSize: 12 }}>{s.label}</span>
}

// Small copy-the-share-link control. Rendered as a span (not a button) so it can
// live inside the clickable meeting rows without nesting buttons.
function CopyShareLink({ meeting, compact }) {
  const [copied, setCopied] = useState(false)
  const { shareOn } = useMeetSetup()
  const url = shareUrl(meeting)
  if (!url || !hasRecording(meeting) || !shareOn || !mBox('meetings.share', true)) return null

  async function onCopy(e) {
    e.preventDefault()
    e.stopPropagation()
    await copyText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const base = {
    cursor: 'pointer', userSelect: 'none', borderRadius: 8, fontWeight: 600,
    border: '1px solid var(--line)', background: copied ? 'var(--ok-bg, #dcfce7)' : 'transparent',
    color: copied ? 'var(--ok, #166534)' : 'inherit', whiteSpace: 'nowrap',
  }
  const style = compact
    ? { ...base, fontSize: 11, padding: '2px 7px' }
    : { ...base, fontSize: 13, padding: '6px 11px' }

  return (
    <span role="button" tabIndex={0} onClick={onCopy}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onCopy(e) }}
      title={compact ? 'Copy shareable recording link' : url}
      style={style}>
      {copied ? '✓ Copied' : compact ? '🔗' : '🔗 Copy share link'}
    </span>
  )
}

export default function Meetings() {
  const { user, isClientPortal } = useAuth()
  const [meetings, setMeetings] = useState(null)
  const [clients, setClients] = useState([])
  const [selId, setSelId] = useState(() => { try { return new URLSearchParams(window.location.search).get('meeting') } catch { return null } })   // ?meeting=<id> (Turri review alerts)
  const [detail, setDetail] = useState(null)      // { meeting, items }
  const [showNew, setShowNew] = useState(false)
  const [showBot, setShowBot] = useState(false)
  const [busy, setBusy] = useState('')            // '' | 'processing' | 'tasks' | 'saving'
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [q, setQ] = useState('')                  // meetings search box
  const [contentHits, setContentHits] = useState(null)   // ids whose summary/transcript match q (null = not searched)
  const setup = useMeetSetup()
  const canBot = setup.botOn && mBox('meetings.notetaker_add', true)
  const canUpload = setup.uploadOn && mBox('meetings.upload', true), canPaste = setup.pasteOn && mBox('meetings.paste', true)
  const canOwnAcc = mBox('meetings.own_account', false)
  const [showAcc, setShowAcc] = useState(false)

  const load = useCallback(async () => {
    const [{ data: m }, { data: c }] = await Promise.all([
      supabase.from('meetings').select('id, title, meeting_date, client_name, participants, status, source, created_at, share_token, recording_link').order('meeting_date', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('clients').select('id, name').order('name'),
    ])
    setMeetings(m || [])
    setClients(c || [])
  }, [])
  useEffect(() => { load() }, [load])

  // Search: title / client / participants match instantly; summaries and transcripts are searched server-side (debounced)
  const term = q.trim()
  useEffect(() => {
    const clean = term.replace(/[,()*%\\]/g, ' ').trim()
    if (clean.length < 3) { setContentHits(null); return }
    let alive = true
    const t = setTimeout(async () => {
      const pat = `%${clean}%`
      const { data } = await supabase.from('meetings').select('id')
        .or(`summary.ilike.${pat},transcript.ilike.${pat}`).limit(500)
      if (alive) setContentHits(new Set((data || []).map(r => r.id)))
    }, 300)
    return () => { alive = false; clearTimeout(t) }
  }, [term])

  const filtered = useMemo(() => {
    if (!meetings) return meetings
    const n = term.toLowerCase()
    if (!n) return meetings
    return meetings.filter(m => {
      const hay = [m.title, m.client_name, Array.isArray(m.participants) ? m.participants.join(' ') : m.participants, fmtDate(m.meeting_date)]
        .filter(Boolean).join(' ').toLowerCase()
      return hay.includes(n) || (contentHits && contentHits.has(m.id))
    })
  }, [meetings, term, contentHits])

  // First name for the bot label ("Becky's Notetaker")
  const [myFirstName, setMyFirstName] = useState('')
  useEffect(() => {
    if (!user?.id) return
    supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle()
      .then(({ data }) => setMyFirstName(String(data?.full_name || '').trim().split(/\s+/)[0] || ''))
  }, [user?.id])

  const loadDetail = useCallback(async (id) => {
    if (!id) { setDetail(null); return }
    const [{ data: meeting }, { data: items }] = await Promise.all([
      supabase.from('meetings').select('*').eq('id', id).single(),
      supabase.from('meeting_action_items').select('*').eq('meeting_id', id).order('created_at'),
    ])
    setDetail({ meeting, items: items || [] })
  }, [])
  useEffect(() => { loadDetail(selId) }, [selId, loadDetail])

  if (isClientPortal) return null

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title">Meetings</h1>
          <p className="page-sub">The notetaker joins your calendar meetings automatically. For an impromptu call, click 🎙️ Add notetaker and paste the link. You can also upload a recording or paste a transcript. Every meeting gets a summary, decisions, action items and a 🔗 shareable recording link.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canBot && <button className="btn btn-primary" onClick={() => { setShowBot(true); setShowNew(false); setErr(''); setNote('') }}>🎙️ Add notetaker</button>}
          {(canUpload || canPaste) && <button className="btn btn-ghost" onClick={() => { setShowNew(true); setShowBot(false); setErr(''); setNote('') }}>{canUpload && canPaste ? '+ Upload / paste' : canUpload ? '+ Upload recording' : '+ Paste transcript'}</button>}
          {canOwnAcc && <button className="btn btn-ghost" onClick={() => setShowAcc(v => !v)}>🔗 My meeting accounts</button>}
        </div>
      </div>

      {err && <div className="card" style={{ padding: 12, marginBottom: 12, color: 'var(--failed, #b42318)' }}>{err}</div>}
      {note && <div className="card" style={{ padding: 12, marginBottom: 12, background: 'var(--ok-bg, #f0fdf4)', color: 'var(--ok, #166534)' }}>{note}</div>}

      {showBot && (
        <AddNotetaker
          myFirstName={myFirstName}
          onCancel={() => setShowBot(false)}
          onError={(m) => { setErr(m); if (m) setNote('') }}
          onDone={async (id, msg) => { setShowBot(false); setErr(''); setNote(msg); await load(); if (id) setSelId(id) }}
        />
      )}

      {showAcc && <MyMeetingAccounts userId={user?.id} onClose={() => setShowAcc(false)} />}

      {showNew && (
        <NewMeeting
          canUpload={canUpload} canPaste={canPaste}
          clients={clients} userId={user?.id} busy={busy} setBusy={setBusy}
          onCancel={() => setShowNew(false)}
          onDone={async (id) => { setShowNew(false); await load(); setSelId(id) }}
          onError={setErr}
        />
      )}

      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* list */}
        <div className="card" style={{ padding: 0, overflow: 'hidden', flex: '1 1 320px', minWidth: 300, maxWidth: 460 }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>
              {term ? `Matching meetings (${filtered ? filtered.length : 0} of ${meetings ? meetings.length : 0})` : `All meetings ${meetings ? `(${meetings.length})` : ''}`}
            </div>
            <div style={{ position: 'relative' }}>
              <input type="search" value={q} onChange={e => setQ(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setQ('') }}
                placeholder="🔍 Search meetings — title, people, client, notes, transcript"
                aria-label="Search meetings"
                style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg, #fff)', fontSize: 13 }} />
            </div>
          </div>
          <div style={{ maxHeight: 620, overflow: 'auto' }}>
            {meetings == null && <div style={{ padding: 16 }} className="page-sub">Loading…</div>}
            {meetings && meetings.length === 0 && <div style={{ padding: 16 }} className="page-sub">No meetings yet. Click “New meeting” to add one.</div>}
            {meetings && meetings.length > 0 && filtered && filtered.length === 0 && <div style={{ padding: 16 }} className="page-sub">No meetings match “{term}”.</div>}
            {(filtered || []).map(m => (
              <button key={m.id} onClick={() => setSelId(m.id)}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '12px 16px', border: 'none', borderBottom: '1px solid var(--line)', background: selId === m.id ? 'var(--canvas, #f1f5f9)' : 'transparent', cursor: 'pointer' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>{m.title || '(untitled)'}</span>
                  <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <CopyShareLink meeting={m} compact />
                    <StatusBadge status={m.status} />
                  </span>
                </div>
                <div className="page-sub" style={{ fontSize: 12, marginTop: 2 }}>
                  {fmtDate(m.meeting_date)}{m.client_name ? ` · ${m.client_name}` : ''}
                  {hasRecording(m) ? ' · 🎥 Recording' : ''}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* detail */}
        <div style={{ flex: '2 1 460px', minWidth: 320 }}>
          {!selId && <div className="card page-sub" style={{ padding: 24 }}>Select a meeting to see its summary and action items.</div>}
          {selId && !detail && <div className="card" style={{ padding: 24 }}><span className="page-sub">Loading…</span></div>}
          {selId && detail && (
            <MeetingDetail
              detail={detail} busy={busy} setBusy={setBusy}
              onRefresh={async () => { await loadDetail(selId); await load() }}
              onError={setErr}
              onDeleted={async () => { setSelId(null); setDetail(null); await load() }}
            />
          )}
        </div>
      </div>
    </div>
  )
}

// ---------- Add notetaker to any link (impromptu meetings) ----------
function AddNotetaker({ myFirstName, onCancel, onDone, onError }) {
  const [link, setLink] = useState('')
  const [title, setTitle] = useState('')
  const [later, setLater] = useState(false)
  const [when, setWhen] = useState('')
  const [sending, setSending] = useState(false)

  const inp = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg, #fff)', width: '100%' }
  const lbl = { fontSize: 12, fontWeight: 600, color: 'var(--muted, #64748b)', marginBottom: 4, display: 'block' }
  const botName = myFirstName ? `${myFirstName}'s Notetaker` : 'the notetaker'

  async function send() {
    onError('')
    if (!link.trim()) { onError('Paste the meeting link first.'); return }
    if (later && !when) { onError('Pick a time, or switch back to "Join now".'); return }
    setSending(true)
    try {
      const body = { action: 'bot_for_url', meeting_url: link.trim(), title: title.trim() || undefined }
      if (later && when) body.join_at = new Date(when).toISOString()
      const d = await callNotetaker(body)
      const msg = d.already
        ? '🎙️ A notetaker is already booked for this link today — no need to send another.'
        : later
          ? `🎙️ Booked — ${botName} will join at ${new Date(when).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
          : `🎙️ ${botName} is joining now (usually within 30 seconds). If the meeting has a waiting room, admit it.`
      await onDone(d.meeting_id, msg)
    } catch (e) {
      onError(String(e.message || e))
    } finally { setSending(false) }
  }

  return (
    <div className="card" style={{ padding: 16, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <strong>🎙️ Add notetaker to a meeting</strong>
        <button className="btn btn-ghost" onClick={onCancel} disabled={sending}>Cancel</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginBottom: 12 }}>
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={lbl}>Meeting link (Zoom, Teams, Google Meet or Webex)</label>
          <input style={inp} value={link} autoFocus onChange={e => setLink(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') send() }}
            placeholder="https://zoom.us/j/…  ·  https://teams.microsoft.com/l/meetup-join/…  ·  https://meet.google.com/…" />
        </div>
        <div>
          <label style={lbl}>Title (optional)</label>
          <input style={inp} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Quick call with Rob" />
        </div>
        <div>
          <label style={lbl}>When</label>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => setLater(false)} style={{ border: '1px solid var(--line)', background: !later ? 'var(--accent, #2563eb)' : 'transparent', color: !later ? '#fff' : 'inherit', borderRadius: 8 }}>Join now</button>
            <button className="btn" onClick={() => setLater(true)} style={{ border: '1px solid var(--line)', background: later ? 'var(--accent, #2563eb)' : 'transparent', color: later ? '#fff' : 'inherit', borderRadius: 8 }}>Later</button>
            {later && <input type="datetime-local" style={{ ...inp, width: 'auto' }} value={when} onChange={e => setWhen(e.target.value)} />}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span className="page-sub" style={{ fontSize: 12 }}>
          It joins as “{botName}”. If there’s a waiting room or the host must admit guests, let it in — it waits up to 30 minutes.
        </span>
        <button className="btn btn-primary" onClick={send} disabled={sending}>
          {sending ? 'Sending…' : later ? 'Book notetaker' : 'Send notetaker now'}
        </button>
      </div>
    </div>
  )
}

// ---------- New meeting form ----------
function NewMeeting({ clients, userId, busy, setBusy, onCancel, onDone, onError, canUpload = true, canPaste = true }) {
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(todayISO())
  const [participants, setParticipants] = useState('')
  const [clientId, setClientId] = useState('')
  const [mode, setMode] = useState(canPaste ? 'transcript' : 'audio')   // 'transcript' | 'audio'
  const [transcript, setTranscript] = useState('')
  const [file, setFile] = useState(null)

  const inp = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg, #fff)', width: '100%' }
  const lbl = { fontSize: 12, fontWeight: 600, color: 'var(--muted, #64748b)', marginBottom: 4, display: 'block' }

  async function submit() {
    onError('')
    if (mode === 'transcript' && !transcript.trim()) { onError('Paste a transcript, or switch to Upload audio.'); return }
    if (mode === 'audio' && !file) { onError('Choose an audio file, or switch to Paste transcript.'); return }
    setBusy('saving')
    try {
      const parts = participants.split(/[\n,]+/).map(s => s.trim()).filter(Boolean)
      const row = {
        title: title.trim() || '(untitled meeting)',
        meeting_date: date || null,
        participants: parts,
        client_id: clientId || null,
        source: mode === 'audio' ? 'upload' : 'manual',
        status: mode === 'audio' ? 'new' : 'ready',
        created_by: userId || null,
        transcript: mode === 'transcript' ? transcript.trim() : null,
      }
      const { data: ins, error: insErr } = await supabase.from('meetings').insert(row).select('id').single()
      if (insErr) throw insErr
      const id = ins.id

      if (mode === 'audio' && file) {
        const safe = file.name.replace(/[^\w.\-]+/g, '_')
        const path = `${id}/${Date.now()}_${safe}`
        const { error: upErr } = await supabase.storage.from('meeting-media').upload(path, file, { contentType: file.type || undefined, upsert: false })
        if (upErr) throw new Error('Upload failed: ' + upErr.message)
        await supabase.from('meetings').update({ recording_path: path }).eq('id', id)
      }

      setBusy('processing')
      const body = { meeting_id: id }
      if (mode === 'transcript') body.transcript = transcript.trim()
      const { error: fnErr } = await supabase.functions.invoke('meeting-process', { body })
      if (fnErr) throw new Error('Processing failed: ' + (fnErr.message || fnErr))
      await onDone(id)
    } catch (e) {
      onError(String(e.message || e))
    } finally {
      setBusy('')
    }
  }

  const working = busy === 'saving' || busy === 'processing'
  return (
    <div className="card" style={{ padding: 16, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <strong>New meeting</strong>
        <button className="btn btn-ghost" onClick={onCancel} disabled={working}>Cancel</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 12 }}>
        <div><label style={lbl}>Title</label><input style={inp} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Weekly sync — Acme" /></div>
        <div><label style={lbl}>Date</label><input type="date" style={inp} value={date} max={todayISO()} onChange={e => setDate(e.target.value)} /></div>
        <div><label style={lbl}>Client (optional — auto-detected from emails)</label>
          <select style={inp} value={clientId} onChange={e => setClientId(e.target.value)}>
            <option value="">Auto-detect</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div><label style={lbl}>Participants (comma or line separated; include emails to auto-tag client)</label>
          <input style={inp} value={participants} onChange={e => setParticipants(e.target.value)} placeholder="Jane Doe, ops@acme.com" /></div>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {canPaste && <button className="btn" onClick={() => setMode('transcript')} style={{ border: '1px solid var(--line)', background: mode === 'transcript' ? 'var(--accent, #2563eb)' : 'transparent', color: mode === 'transcript' ? '#fff' : 'inherit', borderRadius: 8 }}>Paste transcript</button>}
        {canUpload && <button className="btn" onClick={() => setMode('audio')} style={{ border: '1px solid var(--line)', background: mode === 'audio' ? 'var(--accent, #2563eb)' : 'transparent', color: mode === 'audio' ? '#fff' : 'inherit', borderRadius: 8 }}>Upload audio</button>}
      </div>

      {mode === 'transcript'
        ? <textarea style={{ ...inp, minHeight: 160, fontFamily: 'inherit' }} value={transcript} onChange={e => setTranscript(e.target.value)} placeholder="Paste the meeting transcript here…" />
        : <div>
            <input type="file" accept="audio/*,video/*" onChange={e => setFile(e.target.files?.[0] || null)} />
            <p className="page-sub" style={{ fontSize: 12, marginTop: 6 }}>Audio is transcribed with Deepgram. Large files can take up to a minute or two.</p>
          </div>}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
        <button className="btn btn-primary" onClick={submit} disabled={working}>
          {busy === 'saving' ? 'Saving…' : busy === 'processing' ? 'Processing…' : 'Save & summarize'}
        </button>
      </div>
    </div>
  )
}

// ---------- Shareable recording link ----------
function ShareCard({ meeting }) {
  const url = shareUrl(meeting)
  const { shareOn } = useMeetSetup()
  if (!shareOn || !mBox('meetings.share', true)) return null
  const has = hasRecording(meeting)

  if (!has) {
    return (
      <div className="card page-sub" style={{ padding: 14, fontSize: 13 }}>
        🎥 No recording is available for this meeting yet, so there’s nothing to share.
        {meeting.status === 'error' ? ' The notetaker didn’t capture it — see the reason above.' : ''}
      </div>
    )
  }

  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>Share recording</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input readOnly value={url} onFocus={e => e.target.select()}
          style={{ flex: '1 1 320px', minWidth: 240, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--canvas, #f8fafc)', fontSize: 13 }} />
        <CopyShareLink meeting={meeting} />
        <a className="btn btn-ghost" href={url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>Open ↗</a>
      </div>
      <p className="page-sub" style={{ fontSize: 12, marginTop: 10, marginBottom: 0, lineHeight: 1.6 }}>
        Anyone with this link can watch the recording — no Command Center login needed. The link shows the video, title and date only (never the summary, transcript or action items), and it pulls a fresh video URL from Recall each time it’s opened, so it won’t expire.
      </p>
    </div>
  )
}

// ---------- Meeting detail ----------
// Live meeting (12/11, Becky): while the notetaker is in the meeting, show the transcript as it streams in and
// Turri's suggestions (what to say next, questions, follow-ups heard so far). Edge function meeting-assist.
function LiveMeeting({ meeting }) {
  const live = meeting && meeting.status === 'new' && !meeting.ended_at && !meeting.summary
  const [segs, setSegs] = useState(meeting?.transcript_segments || [])
  const [tip, setTip] = useState(null)
  const [thinking, setThinking] = useState(false)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [ans, setAns] = useState(null)
  const [asking, setAsking] = useState(false)
  const lastN = useRef(0), lastAt = useRef(0), boxRef = useRef(null)
  useEffect(() => { setSegs(meeting?.transcript_segments || []); setTip(null); lastN.current = 0; lastAt.current = 0 }, [meeting?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live) return
    let on = true
    const pull = async () => {
      const { data } = await supabase.from('meetings').select('transcript_segments, status, ended_at').eq('id', meeting.id).maybeSingle()
      if (on && data) setSegs(data.transcript_segments || [])
    }
    pull(); const t = setInterval(pull, 4000)
    return () => { on = false; clearInterval(t) }
  }, [live, meeting?.id])
  const assist = useCallback(async () => {
    setThinking(true); setErr('')
    const { data, error } = await supabase.functions.invoke('meeting-assist', { body: { meeting_id: meeting.id } })
    setThinking(false)
    if (error || data?.error) { setErr(data?.error || 'Turri could not read the meeting right now.'); return }
    if (!data?.empty) setTip(data)
  }, [meeting?.id])
  useEffect(() => {
    if (!live || !segs.length) return
    const now = Date.now()
    if (segs.length !== lastN.current && now - lastAt.current > 20000 && !thinking) { lastN.current = segs.length; lastAt.current = now; assist() }
  }, [segs, live, thinking, assist])
  useEffect(() => { const el = boxRef.current; if (el) el.scrollTop = el.scrollHeight }, [segs.length])
  if (!live) return null
  const ask = async () => {
    if (!q.trim()) return
    setAsking(true); setAns(null)
    const { data, error } = await supabase.functions.invoke('meeting-assist', { body: { meeting_id: meeting.id, ask: q.trim() } })
    setAsking(false)
    setAns(error || data?.error ? (data?.error || 'Could not answer right now.') : data.answer)
  }
  const cap = { fontSize: 11, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--ink-soft)' }
  const list = (arr) => (arr || []).filter(Boolean)
  return (
    <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, borderColor: 'light-dark(#9EDCEB, #1d5a6b)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 13, padding: '5px 12px', borderRadius: 999, background: 'light-dark(#fdecec, #391313)', color: '#B3261E' }}>
          <span style={{ width: 8, height: 8, borderRadius: 999, background: '#B3261E' }} />Live now
        </span>
        <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{segs.length ? `${segs.length} lines so far · updates on its own` : 'Waiting for the first words…'}</span>
        <span style={{ flex: 1 }} />
        <button className="btn" disabled={thinking || !segs.length} onClick={() => { lastAt.current = Date.now(); lastN.current = segs.length; assist() }}>{thinking ? 'Turri is listening…' : '🪼 Refresh suggestions'}</button>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'stretch' }}>
        <div style={{ flex: '3 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={cap}>Live transcript</div>
          <div ref={boxRef} style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 2px' }}>
            {segs.slice(-40).map((x, i) => (
              <div key={i} style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                <b style={{ fontSize: 12, color: 'var(--accent)' }}>{x.speaker || 'Someone'}</b>
                <div>{x.text}</div>
              </div>
            ))}
            {!segs.length && <div style={{ fontSize: 13.5, color: 'var(--ink-soft)' }}>The notetaker is in the meeting. Lines show here as people talk.</div>}
          </div>
        </div>
        <div style={{ flex: '2 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10, background: 'light-dark(#F5FCFE, #12262c)', border: '1px solid light-dark(#9EDCEB, #1d5a6b)', borderRadius: 12, padding: 14 }}>
          <div style={cap}>🪼 Turri suggests</div>
          {err && <div style={{ fontSize: 13, color: 'var(--failed, #b42318)' }}>{err}</div>}
          {!tip && !err && <div style={{ fontSize: 13.5, color: 'var(--ink-soft)' }}>{thinking ? 'Reading the meeting…' : 'Suggestions show here once people start talking.'}</div>}
          {tip && (<>
            {tip.now && <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}><b>Now:</b> {tip.now}</div>}
            {tip.say && <div style={{ fontSize: 14.5, lineHeight: 1.45 }}><b>Say next:</b> “{tip.say}”</div>}
            {list(tip.ask).length > 0 && <div><div style={{ ...cap, marginBottom: 4 }}>Ask</div><ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.5 }}>{list(tip.ask).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
            {tip.watch && <div style={{ fontSize: 13, padding: '8px 10px', borderRadius: 8, background: 'light-dark(#fff7ed, #2a1d10)', color: 'light-dark(#9a3412, #f0905a)' }}><b>Watch:</b> {tip.watch}</div>}
            {list(tip.follow_ups).length > 0 && <div><div style={{ ...cap, marginBottom: 4 }}>Follow-ups so far</div><ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.5 }}>{list(tip.follow_ups).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
            {list(tip.points).length > 0 && <div><div style={{ ...cap, marginBottom: 4 }}>Key points</div><ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.5 }}>{list(tip.points).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          </>)}
          <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
            <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ask() }} placeholder="Ask Turri about this meeting…" aria-label="Ask Turri about this meeting" style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', fontFamily: 'inherit', fontSize: 13.5 }} />
            <button className="btn" disabled={asking || !q.trim()} onClick={ask}>{asking ? '…' : 'Ask'}</button>
          </div>
          {ans && <div style={{ fontSize: 13.5, lineHeight: 1.45 }}>{ans}</div>}
        </div>
      </div>
    </div>
  )
}

function MeetingDetail({ detail, busy, setBusy, onRefresh, onError, onDeleted }) {
  const { meeting, items } = detail
  const { isAdmin: wasAdmin, user } = useAuth()
  const isAdmin = mBox('meetings.tasks', wasAdmin)   // action items / Turri auto-assign
  const setup = useMeetSetup()
  const can = {
    recording: mBox('meetings.recording', true), transcript: mBox('meetings.transcript', true),
    bot: setup.botOn && mBox('meetings.notetaker_add', true), cancelBot: mBox('meetings.notetaker_cancel', true),
    turriMode: mBox('meetings.setup_ai', wasAdmin), approve: mBox('meetings.turri_approve', wasAdmin),
    done: mBox('meetings.items_done', true), dismiss: mBox('meetings.items_dismiss', wasAdmin),
  }
  const mineM = !!meeting?.created_by && meeting.created_by === user?.id
  const canEditM = mineM || mBox('meetings.edit', true), canDelM = mineM || mBox('meetings.delete_any', wasAdmin)
  const canResum = mBox('meetings.resummarize', canEditM)
  const [showTranscript, setShowTranscript] = useState(false)
  // Turri auto-assign (2026-10-28): proposals per item, admin review, preview/live switch
  const usesTurri = items.some(i => i.auto_status && i.auto_status !== 'manual')
  const [showRemoved, setShowRemoved] = useState(false)
  const removed = items.filter(i => i.auto_status === 'dismissed')
  const visibleItems = items.filter(i => i.auto_status !== 'dismissed')
  const [look, setLook] = useState({ people: [], joined: [], clients: [], projects: [], mode: 'preview' })
  useEffect(() => {
    let alive = true
    Promise.all([
      supabase.rpc('meeting_eligible_people', { mid: meeting.id }),
      supabase.from('profiles').select('id, full_name').eq('is_active', true).is('client_id', null).order('full_name'),
      supabase.from('clients').select('id, name').order('name'),
      supabase.from('projects').select('id, name').order('name'),
      supabase.from('automation_settings').select('value').eq('key', 'meeting_autotasks_mode').maybeSingle(),
    ]).then(([j, p, c, pr, m]) => { if (alive) setLook({ joined: j.data || [], people: p.data || [], clients: c.data || [], projects: pr.data || [], mode: m.data?.value || 'preview' }) })
    return () => { alive = false }
  }, [meeting.id])
  const nameOf = (id) => look.people.find(p => p.id === id)?.full_name || look.joined.find(p => p.id === id)?.full_name || 'someone'
  const clientOf = (id) => look.clients.find(c => c.id === id)?.name
  const projectOf = (id) => look.projects.find(c => c.id === id)?.name
  async function setMode(mode) {
    const { error } = await supabase.rpc('meeting_settings_save', { p_cfg: { turri_mode: mode }, p_parts: ['ai'] })
    if (error) return onError(error.message)
    setLook(l => ({ ...l, mode }))
  }
  async function reviewAssign(item, f) {
    onError('')
    if (!f.owner || !f.client || !f.project || !f.due) return onError('Pick a person, client, project and due date first.')
    const { error } = await supabase.rpc('meeting_review_assign', { p_item: item.id, p_owner: f.owner, p_client: f.client, p_project: f.project, p_due: f.due, p_text: f.text })
    if (error) return onError(error.message)
    await onRefresh()
  }
  async function reviewDismiss(item) {
    if (!window.confirm(`Remove this task? It won’t be assigned to anyone.\n\n“${item.text}”`)) return
    const { error } = await supabase.rpc('meeting_review_dismiss', { p_item: item.id })
    if (error) return onError(error.message)
    await onRefresh()
  }

  async function reprocess() {
    onError(''); setBusy('processing')
    try {
      const { error } = await supabase.functions.invoke('meeting-process', { body: { meeting_id: meeting.id } })
      if (error) throw new Error(error.message || error)
      await onRefresh()
    } catch (e) { onError(String(e.message || e)) } finally { setBusy('') }
  }
  async function createTasks() {
    onError(''); setBusy('tasks')
    try {
      const { error } = await supabase.functions.invoke('meeting-process', { body: { meeting_id: meeting.id, only_tasks: true } })
      if (error) throw new Error(error.message || error)
      await onRefresh()
    } catch (e) { onError(String(e.message || e)) } finally { setBusy('') }
  }
  async function toggleDone(item) {
    const { error } = await supabase.from('meeting_action_items').update({ done: !item.done }).eq('id', item.id)
    if (error) return onError(error.message)
    await onRefresh()
  }
  async function del() {
    if (!confirm('Delete this meeting and its action items? Tasks already created will remain.')) return
    await supabase.from('meetings').delete().eq('id', meeting.id)
    await onDeleted()
  }
  async function removeNotetaker() {
    if (!confirm('Remove the notetaker from this meeting? The bot won’t join (or leaves if already in), and it won’t be re-added.')) return
    onError(''); setBusy('cancelling')
    try {
      const { error } = await supabase.functions.invoke('recall-cancel', { body: { meeting_id: meeting.id } })
      if (error) throw new Error(error.message || error)
      await onRefresh()
    } catch (e) { onError(String(e.message || e)) } finally { setBusy('') }
  }

  async function sendNotetaker() {
    onError(''); setBusy('sending')
    try {
      await callNotetaker({ action: 'bot_for_meeting', meeting_id: meeting.id })
      await onRefresh()
    } catch (e) { onError(String(e.message || e)) } finally { setBusy('') }
  }

  const chip = { display: 'inline-block', padding: '2px 10px', borderRadius: 999, background: 'var(--canvas, #f1f5f9)', border: '1px solid var(--line)', fontSize: 12, marginRight: 6, marginBottom: 6 }
  const working = busy === 'processing' || busy === 'tasks' || busy === 'cancelling' || busy === 'sending'
  const canRemoveBot = can.cancelBot && meeting.source === 'recall' && meeting.recall_bot_id && ['new', 'transcribing'].includes(meeting.status)
  // Retry / send: any meeting with a video link whose bot failed, was removed, or never got one.
  const canSendBot = can.bot && !!meeting.meeting_url && !meeting.transcript &&
    (['error', 'cancelled'].includes(meeting.status) || (meeting.status === 'new' && !meeting.recall_bot_id))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0 }}>{meeting.title || '(untitled)'}</h2>
            <div className="page-sub" style={{ fontSize: 13, marginTop: 4 }}>
              {fmtDate(meeting.meeting_date)}{meeting.client_name ? ` · ${meeting.client_name}` : ''}
              {(meeting.participants || []).length ? ` · ${meeting.participants.length} participant${meeting.participants.length === 1 ? '' : 's'}` : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <StatusBadge status={meeting.status} />
            {hasRecording(meeting) && can.recording && (
              <a className="btn btn-ghost" href={shareUrl(meeting)} target="_blank" rel="noopener noreferrer"
                title="Open the recording in a new tab" style={{ textDecoration: 'none' }}>▶ Play recording</a>
            )}
            {canResum && <button className="btn btn-ghost" onClick={reprocess} disabled={working} title="Re-run summary + action items">
              {busy === 'processing' ? 'Working…' : '↻ Re-summarize'}
            </button>}
            {canSendBot && (
              <button className="btn btn-primary" onClick={sendNotetaker} disabled={working} title="Send the notetaker into this meeting now (or at its start time if it hasn't started)">
                {busy === 'sending' ? 'Sending…' : meeting.status === 'new' ? '🎙️ Send notetaker' : '↻ Retry notetaker'}
              </button>
            )}
            {canRemoveBot && (
              <button className="btn btn-ghost" onClick={removeNotetaker} disabled={working} title="Cancel the notetaker for this meeting">
                {busy === 'cancelling' ? 'Removing…' : '✖ Remove notetaker'}
              </button>
            )}
            {canDelM && <button className="btn btn-ghost" onClick={del} disabled={working} style={{ color: 'var(--failed, #b42318)' }}>Delete</button>}
          </div>
        </div>
        {meeting.status === 'error' && meeting.error && (
          <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: 'var(--failed-bg, #fef2f2)', color: 'var(--failed, #b42318)', fontSize: 13 }}>{meeting.error}</div>
        )}
      </div>

      <ShareCard meeting={meeting} />
      <LiveMeeting meeting={meeting} />

      {meeting.summary && (
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Summary</div>
          <p style={{ margin: 0, lineHeight: 1.6 }}>{meeting.summary}</p>
          {(meeting.topics || []).length > 0 && (
            <div style={{ marginTop: 12 }}>
              {meeting.topics.map((t, i) => <span key={i} style={chip}>{t}</span>)}
            </div>
          )}
        </div>
      )}

      {(meeting.decisions || []).length > 0 && (
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Decisions</div>
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            {meeting.decisions.map((d, i) => <li key={i}>{d}</li>)}
          </ul>
        </div>
      )}

      <div className="card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 700 }}>Action items {items.length ? `(${items.length})` : ''}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {can.turriMode && (
              <div title="Turri auto-assign: Preview shows what Turri would do without creating anything. Live creates the tasks." style={{ display: 'inline-flex', border: '1px solid var(--line)', borderRadius: 999, padding: 2, fontSize: 12 }}>
                <span style={{ padding: '3px 8px', color: 'var(--ink-soft)' }}>🪼 Turri</span>
                {['off', 'preview', 'live'].map(k => (
                  <button key={k} onClick={() => setMode(k)} style={{ border: 0, borderRadius: 999, padding: '3px 10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
                    background: look.mode === k ? (k === 'live' ? '#059669' : k === 'off' ? '#64748b' : 'var(--accent)') : 'transparent', color: look.mode === k ? '#fff' : 'var(--ink-soft)' }}>{k === 'live' ? 'Live' : k === 'off' ? 'Off' : 'Preview'}</button>
                ))}
              </div>
            )}
          </div>
        </div>
        {usesTurri && look.mode === 'preview' && (
          <div style={{ fontSize: 12.5, background: 'var(--accent-bg)', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>
            🪼 <b>Preview mode:</b> Turri shows who it <i>would</i> assign — nothing is created until an admin switches to Live (or assigns an item below).
          </div>
        )}
        {usesTurri && <div className="page-sub" style={{ fontSize: 12, marginBottom: 6 }}>Turri only assigns people who joined: {look.joined.map(p => p.full_name).join(', ') || '—'}</div>}
        {items.length === 0 && <div className="page-sub">No action items{meeting.status === 'done' ? ' were found in this meeting.' : ' yet.'}</div>}
        {visibleItems.map(item => (
          <ActionItemRow key={item.id} item={item} isAdmin={isAdmin || (can.approve && item.auto_status === 'proposed')} canDismiss={can.dismiss} canDone={can.done || item.owner_id === user?.id} look={look} nameOf={nameOf} clientOf={clientOf} projectOf={projectOf}
            onToggle={() => toggleDone(item)} onAssign={(f) => reviewAssign(item, f)} onDismiss={() => reviewDismiss(item)} />
        ))}
        {removed.length > 0 && (
          <div style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
            <button className="btn btn-ghost" style={{ fontSize: 12, padding: '2px 6px', color: 'var(--ink-soft)' }} onClick={() => setShowRemoved(v => !v)}>
              {showRemoved ? '▾' : '▸'} Removed ({removed.length})
            </button>
            {showRemoved && removed.map(item => (
              <ActionItemRow key={item.id} item={item} isAdmin={false} canDismiss={false} canDone={can.done || item.owner_id === user?.id} look={look} nameOf={nameOf} clientOf={clientOf} projectOf={projectOf}
                onToggle={() => toggleDone(item)} onAssign={() => {}} onDismiss={() => {}} />
            ))}
          </div>
        )}
      </div>

      {meeting.transcript && can.transcript && (
        <div className="card" style={{ padding: 16 }}>
          <button className="btn btn-ghost" onClick={() => setShowTranscript(s => !s)} style={{ padding: 0 }}>
            {showTranscript ? '▾ Hide transcript' : '▸ Show transcript'}
          </button>
          {showTranscript && (
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.6, marginTop: 10, maxHeight: 420, overflow: 'auto' }}>{meeting.transcript}</pre>
          )}
        </div>
      )}
    </div>
  )
}


// One action item: what Turri did / proposes, plus admin review controls when it needs a person.
function ActionItemRow({ item, isAdmin, canDismiss = isAdmin, canDone = true, look, nameOf, clientOf, projectOf, onToggle, onAssign, onDismiss }) {
  const st = item.auto_status || 'manual'
  // any item that hasn't become a task can be reviewed (old meetings included)
  const open = !item.task_id && st !== 'dismissed'
  const [f, setF] = useState({ owner: item.proposed_owner_id || '', client: item.client_id || '', project: item.project_id || '', due: item.due_date || '', text: item.text })
  const [editing, setEditing] = useState(st === 'needs_review')   // needs review → the who-picker is open right away
  const chip = (bg, fg, txt) => <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: bg, color: fg }}>{txt}</span>
  const sel = { padding: '5px 7px', border: '1px solid var(--line)', borderRadius: 7, fontFamily: 'inherit', fontSize: 12.5, background: 'var(--surface)', color: 'var(--ink)', minWidth: 0 }
  const joinedIds = new Set(look.joined.map(p => p.id))
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 0', borderTop: '1px solid var(--line)', opacity: st === 'dismissed' ? .55 : 1 }}>
      <input type="checkbox" checked={!!item.done} onChange={onToggle} disabled={!canDone} style={{ marginTop: 3 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ textDecoration: item.done || st === 'dismissed' ? 'line-through' : 'none' }}>{item.text}</span>
          {st === 'assigned' && chip('#ECFDF5', '#047857', '✓ Task created')}
          {st === 'proposed' && !item.task_id && chip('var(--accent-bg)', 'var(--accent)', '🪼 Turri would assign')}
          {st === 'needs_review' && !item.task_id && chip('#FEF3C7', '#B45309', '⚠ Needs review')}
          {st === 'dismissed' && chip('var(--canvas)', 'var(--ink-soft)', 'Dismissed')}
        </div>
        <div className="page-sub" style={{ fontSize: 12, marginTop: 2 }}>
          {st === 'manual'
            ? <>{item.owner_name ? `Owner: ${item.owner_name}` : 'Owner: unassigned'}{item.due_date ? ` · Due ${fmtDate(item.due_date)}` : ''}{item.task_id ? ' · ✓ Task created' : ''}</>
            : <>
                {(item.task_id ? item.owner_id : item.proposed_owner_id) ? `👤 ${nameOf(item.task_id ? item.owner_id : item.proposed_owner_id)}` : '👤 —'}
                {item.client_id ? ` · 🏢 ${clientOf(item.client_id) || 'client'}` : ' · 🏢 —'}
                {item.project_id ? ` · 📁 ${projectOf(item.project_id) || 'project'}` : ' · 📁 —'}
                {item.due_date ? ` · 📅 ${fmtDate(item.due_date)}` : ' · 📅 —'}
                {item.task_id && <a href={`/projects?task=${item.task_id}`} style={{ marginLeft: 6 }}>Open task ↗</a>}
                {st === 'needs_review' && item.review_reason && <span style={{ color: 'light-dark(#B45309, #e07524)' }}> · {item.review_reason}</span>}
              </>}
        </div>
        {isAdmin && open && (editing ? (
          <div style={{ marginTop: 8, padding: 10, border: '1px solid var(--line)', borderRadius: 10, display: 'grid', gap: 8 }}>
            <input value={f.text} onChange={e => setF({ ...f, text: e.target.value })} style={{ ...sel, fontSize: 13 }} aria-label="Task title" />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              <select value={f.owner} onChange={e => setF({ ...f, owner: e.target.value })} style={sel} aria-label="Assign to">
                <option value="">Who should do this?</option>
                <optgroup label="Joined the meeting">{look.joined.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</optgroup>
                <optgroup label="Others (won’t see the meeting)">{look.people.filter(p => !joinedIds.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</optgroup>
              </select>
              <select value={f.client} onChange={e => setF({ ...f, client: e.target.value })} style={sel} aria-label="Client">
                <option value="">Client…</option>{look.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select value={f.project} onChange={e => setF({ ...f, project: e.target.value })} style={sel} aria-label="Project">
                <option value="">Project…</option>{look.projects.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input type="date" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} style={sel} aria-label="Due date" />
            </div>
            {f.owner && !joinedIds.has(f.owner) && <div style={{ fontSize: 12, color: 'light-dark(#B45309, #e07524)' }}>⚠ This person didn’t join the meeting. They’ll get the task but <b>can’t</b> open the meeting.</div>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" style={{ fontSize: 12.5 }} onClick={() => onAssign(f)}>✓ Assign task</button>
              {canDismiss && <button className="btn btn-ghost" style={{ fontSize: 12.5, color: 'var(--failed)' }} onClick={onDismiss}>🗑 Remove</button>}
              {st !== 'needs_review' && <button className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => setEditing(false)}>Cancel</button>}
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button className="btn btn-ghost" style={{ fontSize: 12, padding: '3px 10px' }} onClick={() => setEditing(true)}>👤 Assign</button>
            {canDismiss && <button className="btn btn-ghost" style={{ fontSize: 12, padding: '3px 10px', color: 'var(--failed)' }} onClick={onDismiss}>🗑 Remove</button>}
          </div>
        ))}
      </div>
    </div>
  )
}


// ---------- My meeting accounts (box: "Connect their own Zoom or Teams account") ----------
function MyMeetingAccounts({ userId, onClose }) {
  const [list, setList] = useState(null)
  const [f, setF] = useState({ app: 'zoom', name: '', ics_url: '', auto_join: true })
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('meeting_accounts').select('id, app, name, status, last_error, auto_join').is('hidden_at', null).eq('owner_id', userId).order('created_at')
    setList(data || [])
  }, [userId])
  useEffect(() => { load() }, [load])
  const inp = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg, #fff)', width: '100%' }
  async function add() {
    setErr('')
    const { error } = await supabase.rpc('meeting_account_save', { p: { ...f, scope: 'person', owner_id: userId, connect_method: 'calendar_link' } })
    if (error) return setErr(error.message)
    setF({ app: 'zoom', name: '', ics_url: '', auto_join: true }); load()
  }
  async function remove(a) {
    if (!window.confirm(`Remove “${a.name}”? The notetaker stops joining its calls.`)) return
    const { error } = await supabase.rpc('meeting_account_remove', { p_id: a.id })
    if (error) return setErr(error.message)
    load()
  }
  return (
    <div className="card" style={{ padding: 16, marginBottom: 16, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>🔗 My meeting accounts</strong>
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
      </div>
      <div className="page-sub" style={{ fontSize: 12.5 }}>Connect your own Zoom or Teams calendar and the notetaker joins those calls on its own.</div>
      {err && <div style={{ color: 'var(--failed, #b42318)', fontSize: 13 }}>{err}</div>}
      {(list || []).map(a => (
        <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--line)', paddingTop: 8, fontSize: 13.5 }}>
          <b style={{ minWidth: 120 }}>{a.app === 'teams' ? 'Microsoft Teams' : 'Zoom'}</b>
          <span style={{ flex: 1 }}>{a.name} <span className="page-sub" style={{ fontSize: 12 }}>· {a.status === 'connected' ? 'Connected' : a.status === 'error' ? `Problem: ${a.last_error || 'calendar link failed'}` : 'Waiting for sign-in'}</span></span>
          <button className="btn btn-ghost" onClick={() => remove(a)}>Remove</button>
        </div>
      ))}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
        <select style={inp} value={f.app} onChange={e => setF({ ...f, app: e.target.value })} aria-label="App"><option value="zoom">Zoom</option><option value="teams">Microsoft Teams</option></select>
        <input style={inp} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Name, e.g. My Zoom" aria-label="Account name" />
        <input style={{ ...inp, gridColumn: '1 / -1' }} value={f.ics_url} onChange={e => setF({ ...f, ics_url: e.target.value })} placeholder="Calendar link (https://… or webcal://…)" aria-label="Calendar link" />
      </div>
      <div><button className="btn btn-primary" onClick={add}>Connect</button></div>
    </div>
  )
}
