// ============================================================
//  Turri settings → Scheduled posts (staging, 12/3, Brittney)
//  Set up posts Turri makes in chat on a schedule, without a developer:
//   - "Turri writes it": a plain-English instruction; each time it runs she looks up fresh
//     data and writes the post (e.g. "Every Monday 8am, last week's LSA bookings by brand").
//   - "My message": posted word for word.
//  Once / daily / weekdays / weekly (pick days, every N weeks) / monthly (day 1-28), at one or more times in Eastern,
//  with optional start / end dates (12/8).
//  Preview (nothing is posted), Post now (posts for real), on/off, history of every run.
//  Also lists the reports that were built by hand (cron jobs) so they can be paused/resumed.
//  Rules (Brittney 12/3) — what you'd tell Claude when setting up an automation, per post:
//   reporting period (exact ET dates), this post's rules, checks before posting (Turri skips and tells
//   you if one fails), an example to copy, To/Cc lines, who gets notified, and failure/skip alerts.
//   Rules are per post only (Brittney 12/3: rules vary by post). "Copy rules from…" reuses another post's.
//  Who: admins + anyone given "Create and change Turri scheduled posts" (turri.scheduled_posts).
//  Server: tables turri_scheduled_posts / turri_post_runs; the `turri` edge function does the
//  writing and posting; cron 'turri-scheduled-posts' checks every 5 minutes.
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { mdToHtml } from '../components/Turri'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const FREQS = [['once', 'Once'], ['daily', 'Every day'], ['weekdays', 'Weekdays (Mon–Fri)'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]
const EXAMPLES = [
  "Post last week's LSA chat leads by brand: how many came in and how many were booked. Call out the brand with the best booking rate.",
  'Post a reminder of overdue tasks: how many per person, and the 5 oldest ones.',
  "Post yesterday's Call QA results by brand: calls scored and average score. Highlight the top 3 CSRs by score.",
  'Post who is scheduled tomorrow and any intervals that still have open spots.',
]
const PERIODS = [['none', 'No set period (the instruction says)'], ['yesterday', 'Yesterday (Mondays: the previous Friday)'], ['today', 'Today so far'], ['last_7', 'Last 7 days'], ['week_to_date', 'This week so far'], ['last_week', 'Last full week (Mon–Sun)'], ['month_to_date', 'This month so far'], ['last_month', 'Last full month']]
const todayET = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const blank = () => ({ name: '', channel_ids: [], kind: 'turri', body: '', at_here: false, freq: 'weekly', time_et: '08:00', weekdays: [1], month_day: 1, once_date: todayET(), enabled: true, extra_times: [], every_n_weeks: 1, start_date: '', end_date: '',
  period: 'none', rules: '', checks: '', example: '', email_to: '', email_cc: '', notify_mode: 'channel', notify_ids: [], notify_owner: true })

function fmt12(t) {
  if (!t) return ''
  const [h, m] = String(t).split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
function scheduleText(p) {
  // 12/8: several times a day, every N weeks, start / end dates
  const times = [p.time_et, ...(p.extra_times || [])].filter(Boolean).map((t) => String(t).slice(0, 5)).filter((t, i, a) => a.indexOf(t) === i).sort()
  const at = `at ${times.map(fmt12).join(', ')} ET`
  const base = scheduleBase(p, at)
  const range = p.freq === 'once' ? '' : `${p.start_date ? ` · from ${p.start_date}` : ''}${p.end_date ? ` · until ${p.end_date}` : ''}`
  return base + range
}
function scheduleBase(p, at) {
  if (p.freq === 'once') return `Once on ${new Date(p.once_date + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${at}`
  if (p.freq === 'daily') return `Every day ${at}`
  if (p.freq === 'weekdays') return `Weekdays ${at}`
  if (p.freq === 'weekly') return `${(p.every_n_weeks || 1) > 1 ? `Every ${p.every_n_weeks === 2 ? 'other' : p.every_n_weeks + ' weeks on'}` : 'Every'} ${(p.weekdays || []).slice().sort().map((d) => DAYS[d]).join(', ')} ${at}`
  return `Monthly on the ${p.month_day}${['th', 'st', 'nd', 'rd'][(p.month_day % 10 > 3 || [11, 12, 13].includes(p.month_day)) ? 0 : p.month_day % 10]} ${at}`
}
const when = (iso) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'
async function fnError(data, error) {
  let m = data?.error
  if (!m && error?.context?.json) { try { m = (await error.context.json())?.error } catch { /* ignore */ } }
  return m || error?.message || 'Something went wrong.'
}

const inp = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit', fontSize: 14 }
const lbl = { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)', margin: '14px 0 6px' }

export default function TurriPosts() {
  const [posts, setPosts] = useState(null)
  const [channels, setChannels] = useState([])
  const [builtin, setBuiltin] = useState([])
  const [people, setPeople] = useState([])
  const [editing, setEditing] = useState(null)   // draft object (with id when editing)
  const [historyFor, setHistoryFor] = useState(null)
  const [runs, setRuns] = useState([])
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState(null)

  useEffect(() => { load() }, [])
  async function load() {
    const [a, b, c, d] = await Promise.all([
      supabase.from('turri_scheduled_posts').select('*, creator:profiles!turri_scheduled_posts_created_by_fkey(full_name)').order('created_at', { ascending: false }),
      supabase.rpc('turri_post_channels'),
      supabase.rpc('turri_builtin_list'),
      supabase.rpc('turri_post_people'),
    ])
    setPeople(d.data || [])
    if (a.error) setMsg({ ok: false, text: a.error.message })
    setPosts(a.data || [])
    setChannels(b.data || [])
    setBuiltin(c.data || [])
  }
  const chanName = useMemo(() => Object.fromEntries(channels.map((c) => [c.id, c.name])), [channels])

  async function toggle(p) {
    setBusy(p.id)
    const { error } = await supabase.from('turri_scheduled_posts').update({ enabled: !p.enabled }).eq('id', p.id)
    setBusy(null)
    if (error) setMsg({ ok: false, text: error.message }); else load()
  }
  async function remove(p) {
    if (!window.confirm(`Delete "${p.name}"? Its history goes too.`)) return
    const { error } = await supabase.from('turri_scheduled_posts').delete().eq('id', p.id)
    if (error) setMsg({ ok: false, text: error.message }); else { setMsg({ ok: true, text: 'Deleted.' }); load() }
  }
  async function postNow(p) {
    if (!window.confirm(`Post "${p.name}" now in ${p.channel_ids.map((c) => '#' + (chanName[c] || 'channel')).join(', ')}? This posts for real.`)) return
    setBusy(p.id); setMsg(null)
    const { data, error } = await supabase.functions.invoke('turri', { body: { action: 'post_now', post_id: p.id } })
    setBusy(null)
    if (data?.ok) setMsg({ ok: true, text: `Posted "${p.name}".` })
    else if (data?.skipped) setMsg({ ok: false, text: data.error })
    else setMsg({ ok: false, text: await fnError(data, error) })
    load()
  }
  async function openHistory(p) {
    setHistoryFor(p)
    const { data } = await supabase.from('turri_post_runs').select('*').eq('post_id', p.id).order('ran_at', { ascending: false }).limit(30)
    setRuns(data || [])
  }
  async function setBuiltinActive(b) {
    setBusy(b.jobid)
    const { error } = await supabase.rpc('turri_builtin_set_active', { p_jobid: b.jobid, p_active: !b.active })
    setBusy(null)
    if (error) setMsg({ ok: false, text: error.message }); else load()
  }

  if (!posts) return <div className="card">Loading scheduled posts…</div>

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
        <p className="page-sub" style={{ margin: 0, flex: 1 }}>Posts Turri makes in chat on a schedule. Write a message, or tell Turri what to report and she'll look up fresh numbers every time it runs.</p>
        <button className="btn btn-primary" onClick={() => { setMsg(null); setEditing(blank()) }}>+ New scheduled post</button>
      </div>
      {msg && <div className="card" style={{ marginBottom: 12, padding: '10px 14px', color: msg.ok ? 'var(--ink)' : '#b42318' }}>{msg.ok ? '✓ ' : ''}{msg.text}</div>}

      <div className="card" style={{ marginBottom: 14, padding: 0 }}>
        {!posts.length && <div style={{ padding: 18, fontSize: 14, color: 'var(--ink-soft)' }}>No scheduled posts yet. Click <b>+ New scheduled post</b> to set one up.</div>}
        {posts.map((p) => (
          <div key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 16px', borderTop: '1px solid var(--line-soft)', opacity: p.enabled ? 1 : 0.6, flexWrap: 'wrap' }}>
            <label title={p.enabled ? 'On' : 'Off'} style={{ display: 'flex', alignItems: 'center' }}>
              <input type="checkbox" checked={!!p.enabled} disabled={busy === p.id} onChange={() => toggle(p)} />
            </label>
            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{p.name} <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 7px', borderRadius: 999, background: 'var(--canvas)', border: '1px solid var(--line)', color: 'var(--ink-soft)', marginLeft: 4 }}>{p.kind === 'turri' ? '🪼 Turri writes it' : '✍️ Message'}</span>{p.at_here && <span style={{ fontSize: 11, marginLeft: 6, color: 'var(--accent)' }}>@here</span>}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 2 }}>
                {p.channel_ids.map((c) => '#' + (chanName[c] || 'channel')).join(', ')} · {scheduleText(p)}
              </div>
              <RuleChips p={p} />
              <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 2 }}>
                Next: {p.enabled && p.next_run_at ? when(p.next_run_at) : p.freq === 'once' && p.last_run_at ? 'done' : 'off'}
                {p.last_run_at && <> · Last: {when(p.last_run_at)} {p.last_status === 'error' ? <span style={{ color: '#b42318', fontWeight: 600 }} title={p.last_error || ''}>failed</span> : p.last_status === 'skipped' ? <span style={{ color: '#b54708', fontWeight: 600 }} title={p.last_error || ''}>skipped</span> : '✓'}</>}
                {p.creator?.full_name && <> · by {p.creator.full_name}</>}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-ghost" onClick={() => { setMsg(null); setEditing({ ...p }) }}>Edit</button>
              <button className="btn btn-ghost" disabled={busy === p.id} onClick={() => postNow(p)}>{busy === p.id ? 'Posting…' : 'Post now'}</button>
              <button className="btn btn-ghost" onClick={() => openHistory(p)}>History</button>
              <button className="btn btn-ghost" onClick={() => remove(p)} title="Delete">🗑</button>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div style={{ fontWeight: 700, marginBottom: 4 }}>Built-in reports</div>
        <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 10 }}>Reports that were built by hand and post as Turri. You can pause or resume them here; changing what they say still needs a developer (or recreate one above as a scheduled post).</div>
        {builtin.map((b) => (
          <div key={b.match} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid var(--line-soft)', fontSize: 13.5 }}>
            <div style={{ flex: 1 }}><b>{b.label}</b> <span style={{ color: 'var(--ink-soft)' }}>· {b.description}</span></div>
            {b.jobid
              ? <>
                  <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{b.schedule} (UTC)</span>
                  <button className="btn btn-ghost" disabled={busy === b.jobid} onClick={() => setBuiltinActive(b)}>{b.active ? '⏸ Pause' : '▶ Resume'}</button>
                </>
              : <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Not scheduled here</span>}
          </div>
        ))}
      </div>

      {editing && <Editor draft={editing} channels={channels} people={people} others={posts.filter((x) => x.id !== editing.id)} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); setMsg({ ok: true, text: t }); load() }} />}

      {historyFor && (
        <Modal title={`History · ${historyFor.name}`} onClose={() => setHistoryFor(null)}>
          {!runs.length && <div style={{ color: 'var(--ink-soft)', fontSize: 14 }}>It hasn't run yet.</div>}
          {runs.map((r) => (
            <details key={r.id} style={{ borderTop: '1px solid var(--line-soft)', padding: '8px 0' }}>
              <summary style={{ cursor: 'pointer', fontSize: 13.5 }}>
                {r.status === 'posted' ? '✓' : r.status === 'skipped' ? '⏭' : '✗'} {when(r.ran_at)} · {r.trigger === 'manual' ? 'Post now' : 'On schedule'}
                {r.status === 'error' && <span style={{ color: '#b42318' }}> · {r.error}</span>}
                {r.status === 'skipped' && <span style={{ color: '#b54708' }}> · Skipped: {r.error}</span>}
              </summary>
              {r.content && <div className="tu-bub" style={{ marginTop: 6, background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', fontSize: 13.5 }} dangerouslySetInnerHTML={{ __html: mdToHtml(r.content) }} />}
            </details>
          ))}
        </Modal>
      )}
    </div>
  )
}

function RuleChips({ p }) {
  const per = PERIODS.find(([k]) => k === p.period)
  const chips = [
    p.kind === 'turri' && p.period && p.period !== 'none' && `📅 ${per ? per[1] : p.period}`,
    p.rules?.trim() && '📋 Rules',
    p.kind === 'turri' && p.checks?.trim() && '✅ Checks before posting',
    p.example?.trim() && '🧩 Example',
    (p.email_to?.trim() || p.email_cc?.trim()) && '✉️ To/Cc',
    p.notify_mode === 'none' ? '🔕 No one notified' : p.notify_mode === 'people' ? `🔔 ${(p.notify_ids || []).length} people notified` : '🔔 Channel notified',
  ].filter(Boolean)
  return (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
      {chips.map((c) => <span key={c} style={{ fontSize: 11, padding: '1px 7px', borderRadius: 999, background: 'var(--canvas)', border: '1px solid var(--line)', color: 'var(--ink-soft)' }}>{c}</span>)}
    </div>
  )
}

function Modal({ title, onClose, children, footer }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(10,20,24,.35)', zIndex: 9995, display: 'grid', placeItems: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, width: 'min(720px, 100%)', maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,.3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '14px 18px', borderBottom: '1px solid var(--line)' }}>
          <div style={{ fontWeight: 700, fontSize: 16, flex: 1 }}>{title}</div>
          <button onClick={onClose} aria-label="Close" style={{ border: 0, background: 'transparent', fontSize: 22, cursor: 'pointer', color: 'var(--ink-soft)' }}>×</button>
        </div>
        <div style={{ padding: '6px 18px 16px', overflowY: 'auto' }}>{children}</div>
        {footer && <div style={{ padding: '12px 18px', borderTop: '1px solid var(--line)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{footer}</div>}
      </div>
    </div>
  )
}

function Editor({ draft, channels, people, others = [], onClose, onSaved }) {
  const [d, setD] = useState({ ...blank(), ...draft, time_et: String(draft.time_et || '08:00').slice(0, 5), extra_times: (draft.extra_times || []).map((t) => String(t).slice(0, 5)), start_date: draft.start_date || '', end_date: draft.end_date || '' })
  const [q, setQ] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const [preview, setPreview] = useState(null)   // { loading } | { content } | { skipped } | { error }
  const [pq, setPq] = useState('')
  const [showRules, setShowRules] = useState(true)
  const set = (k, v) => setD((x) => ({ ...x, [k]: v }))
  const shown = channels.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()))
  const valid = d.name.trim() && d.body.trim() && d.channel_ids.length && (d.freq !== 'weekly' || d.weekdays.length) && (d.notify_mode !== 'people' || d.notify_ids.length)
  const shownPeople = people.filter((x) => !pq || x.full_name.toLowerCase().includes(pq.toLowerCase()))

  async function doPreview() {
    setPreview({ loading: true })
    const { data, error } = await supabase.functions.invoke('turri', { body: { action: 'preview', draft: {
      name: d.name, kind: d.kind, body: d.body, channel_ids: d.channel_ids,
      period: d.period, rules: d.rules, checks: d.checks, example: d.example, email_to: d.email_to, email_cc: d.email_cc } } })
    if (data?.skipped) setPreview({ skipped: data.reason })
    else if (data?.ok) setPreview({ content: data.content })
    else setPreview({ error: await fnError(data, error) })
  }
  async function save() {
    setSaving(true); setErr(null)
    const row = { name: d.name.trim(), channel_ids: d.channel_ids, kind: d.kind, body: d.body.trim(), at_here: d.notify_mode === 'channel' && !!d.at_here, freq: d.freq, time_et: d.time_et, weekdays: d.weekdays, month_day: Number(d.month_day) || 1, once_date: d.freq === 'once' ? d.once_date : null, enabled: d.enabled !== false,
      extra_times: (d.extra_times || []).filter(Boolean), every_n_weeks: d.freq === 'weekly' ? Math.min(12, Math.max(1, Number(d.every_n_weeks) || 1)) : 1,
      start_date: d.freq !== 'once' && d.start_date ? d.start_date : null, end_date: d.freq !== 'once' && d.end_date ? d.end_date : null,
      period: d.kind === 'turri' ? d.period : 'none', rules: (d.rules || '').trim(), checks: d.kind === 'turri' ? (d.checks || '').trim() : '', example: (d.example || '').trim(),
      email_to: (d.email_to || '').trim(), email_cc: (d.email_cc || '').trim(), notify_mode: d.notify_mode, notify_ids: d.notify_mode === 'people' ? d.notify_ids : [], notify_owner: !!d.notify_owner }
    const { error } = d.id
      ? await supabase.from('turri_scheduled_posts').update(row).eq('id', d.id)
      : await supabase.from('turri_scheduled_posts').insert(row)
    setSaving(false)
    if (error) setErr(error.message)
    else onSaved(d.id ? `Saved "${row.name}".` : `"${row.name}" is scheduled.`)
  }

  return (
    <Modal title={d.id ? 'Edit scheduled post' : 'New scheduled post'} onClose={onClose}
      footer={<>
        <button className="btn btn-primary" disabled={!valid || saving} onClick={save}>{saving ? 'Saving…' : d.id ? 'Save' : 'Schedule it'}</button>
        <button className="btn btn-ghost" disabled={!d.body.trim() || preview?.loading} onClick={doPreview}>{preview?.loading ? 'Turri is writing…' : 'Preview'}</button>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        {err && <span style={{ color: '#b42318', fontSize: 13 }}>{err}</span>}
      </>}>
      <label style={lbl}>Name (only you see this)</label>
      <input style={{ ...inp, width: '100%', boxSizing: 'border-box' }} value={d.name} maxLength={120} placeholder="e.g. Monday LSA recap" onChange={(e) => set('name', e.target.value)} />

      <label style={lbl}>What gets posted</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {[['turri', '🪼 Turri writes it from fresh data'], ['message', '✍️ Post my message as written']].map(([k, l]) => (
          <button key={k} type="button" onClick={() => { set('kind', k); setPreview(null) }}
            style={{ ...inp, cursor: 'pointer', fontWeight: d.kind === k ? 700 : 500, border: d.kind === k ? '2px solid var(--accent)' : '1px solid var(--line)' }}>{l}</button>
        ))}
      </div>
      <textarea style={{ ...inp, width: '100%', boxSizing: 'border-box', marginTop: 8, minHeight: 110, resize: 'vertical' }} value={d.body} maxLength={8000}
        placeholder={d.kind === 'turri' ? 'Tell Turri what to post, in plain words. She looks up fresh numbers each time.' : 'Your message. **bold** and - bullets work.'}
        onChange={(e) => { set('body', e.target.value); setPreview(null) }} />
      {d.kind === 'turri' && !d.body && (
        <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 6 }}>
          Ideas: {EXAMPLES.map((x, i) => <button key={i} type="button" onClick={() => set('body', x)} style={{ border: 0, background: 'transparent', color: 'var(--accent)', cursor: 'pointer', padding: '2px 4px', fontSize: 12.5, textAlign: 'left' }}>“{x.slice(0, 48)}…”</button>)}
        </div>
      )}
      {preview && !preview.loading && (
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)', marginBottom: 6 }}>Preview (not posted)</div>
          {preview.error
            ? <div style={{ color: '#b42318', fontSize: 13 }}>{preview.error}</div>
            : preview.skipped
            ? <div style={{ color: '#b54708', fontSize: 13 }}>⏭ Turri would skip this one: {preview.skipped}</div>
            : <div style={{ display: 'flex', gap: 10, padding: 12, border: '1px dashed var(--line)', borderRadius: 10, background: 'var(--canvas)' }}>
                <span style={{ width: 34, height: 34, borderRadius: '50%', background: '#0891B2', display: 'grid', placeItems: 'center', fontSize: 18, flex: 'none' }}>🪼</span>
                <div className="tu-bub" style={{ fontSize: 13.5, minWidth: 0 }} dangerouslySetInnerHTML={{ __html: mdToHtml(preview.content) }} />
              </div>}
        </div>
      )}

      <label style={lbl}>Channels ({d.channel_ids.length} picked)</label>
      <input style={{ ...inp, width: '100%', boxSizing: 'border-box', marginBottom: 6 }} value={q} placeholder="Search channels…" onChange={(e) => setQ(e.target.value)} />
      <div style={{ maxHeight: 150, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8, padding: '4px 8px' }}>
        {shown.map((c) => (
          <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 13.5 }}>
            <input type="checkbox" checked={d.channel_ids.includes(c.id)}
              onChange={(e) => set('channel_ids', e.target.checked ? [...d.channel_ids, c.id] : d.channel_ids.filter((x) => x !== c.id))} />
            # {c.name}
          </label>
        ))}
        {!shown.length && <div style={{ fontSize: 13, color: 'var(--ink-soft)', padding: 4 }}>No channels match.</div>}
      </div>

      <label style={lbl}>Who gets notified</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {[['channel', '🔔 Everyone in the channel'], ['people', '👤 Only people I pick'], ['none', '🔕 No one (it just shows in the channel)']].map(([k, l]) => (
          <button key={k} type="button" onClick={() => set('notify_mode', k)}
            style={{ ...inp, cursor: 'pointer', fontSize: 13, fontWeight: d.notify_mode === k ? 700 : 500, border: d.notify_mode === k ? '2px solid var(--accent)' : '1px solid var(--line)' }}>{l}</button>
        ))}
      </div>
      {d.notify_mode === 'channel' && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, fontSize: 13.5 }}>
          <input type="checkbox" checked={!!d.at_here} onChange={(e) => set('at_here', e.target.checked)} /> Mark it @here (flags everyone, like an urgent post)
        </label>
      )}
      {d.notify_mode === 'people' && (
        <div style={{ marginTop: 8 }}>
          <input style={{ ...inp, width: '100%', boxSizing: 'border-box', marginBottom: 6 }} value={pq} placeholder={`Search people… (${d.notify_ids.length} picked)`} onChange={(e) => setPq(e.target.value)} />
          <div style={{ maxHeight: 140, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8, padding: '4px 8px' }}>
            {shownPeople.map((x) => (
              <label key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '3px 0', fontSize: 13.5 }}>
                <input type="checkbox" checked={d.notify_ids.includes(x.id)}
                  onChange={(e) => set('notify_ids', e.target.checked ? [...d.notify_ids, x.id] : d.notify_ids.filter((i) => i !== x.id))} />
                {x.full_name}
              </label>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
        <button type="button" onClick={() => setShowRules((v) => !v)} style={{ border: 0, background: 'transparent', padding: 0, cursor: 'pointer', fontWeight: 700, fontSize: 15, color: 'var(--ink)', fontFamily: 'inherit' }}>
          {showRules ? '▾' : '▸'} 📋 Rules for this post
        </button>
        <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 2 }}>Everything you'd tell Claude when setting up an automation: dates, what to include, checks, who it's addressed to.</div>
      </div>
      {showRules && <>
        {others.length > 0 && (
          <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13 }}>Start from another post's rules:</span>
            <select style={inp} value="" onChange={(e) => {
              const o = others.find((x) => x.id === e.target.value)
              if (!o) return
              if ((d.rules || d.checks || d.example || d.email_to || d.email_cc) && !window.confirm(`Replace this post's rules with the rules from "${o.name}"?`)) return
              setD((x) => ({ ...x, period: o.period || 'none', rules: o.rules || '', checks: o.checks || '', example: o.example || '', email_to: o.email_to || '', email_cc: o.email_cc || '',
                notify_mode: o.notify_mode || 'channel', notify_ids: o.notify_ids || [], at_here: !!o.at_here, notify_owner: o.notify_owner !== false }))
              setPreview(null)
            }}>
              <option value="">Copy rules from…</option>
              {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </div>
        )}
        {d.kind === 'turri' && <>
          <label style={lbl}>Reporting period</label>
          <select style={inp} value={d.period} onChange={(e) => { set('period', e.target.value); setPreview(null) }}>
            {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 4 }}>Turri gets the exact dates each time it runs (Eastern), so "yesterday" on a Monday means Friday.</div>
        </>}

        <label style={lbl}>{d.kind === 'turri' ? 'What to include, leave out, and how it should read' : 'Notes for this post (for your team)'}</label>
        <textarea style={{ ...inp, width: '100%', boxSizing: 'border-box', minHeight: 90, resize: 'vertical' }} value={d.rules || ''} onChange={(e) => { set('rules', e.target.value); setPreview(null) }}
          placeholder={d.kind === 'turri' ? 'e.g. Only these brands: Apple, Cedar Park, Cunningham, Genson, TVG. Show booked / asked / captured and the ask rate per brand. Include a "Strongest" and "Needs attention" line. End with one coaching tip.' : ''} />

        {d.kind === 'turri' && <>
          <label style={lbl}>Checks before posting (if one fails, Turri doesn't post and tells you)</label>
          <textarea style={{ ...inp, width: '100%', boxSizing: 'border-box', minHeight: 70, resize: 'vertical' }} value={d.checks || ''} onChange={(e) => { set('checks', e.target.value); setPreview(null) }}
            placeholder={'e.g. Only post if there are calls for every brand on the report day.\nDon\'t post if the brand totals don\'t add up to the overall total.\nSkip it on holidays when nobody worked.'} />

          <label style={lbl}>Example of how it should look (optional, paste a past post)</label>
          <textarea style={{ ...inp, width: '100%', boxSizing: 'border-box', minHeight: 70, resize: 'vertical' }} value={d.example || ''} onChange={(e) => { set('example', e.target.value); setPreview(null) }}
            placeholder="Turri copies the layout and style, with fresh numbers." />
        </>}

        <label style={lbl}>Email recipients to show at the top (optional)</label>
        <div style={{ display: 'grid', gridTemplateColumns: '40px 1fr', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 13 }}>To</span>
          <input style={{ ...inp, boxSizing: 'border-box' }} value={d.email_to || ''} placeholder="name@company.com, name2@company.com" onChange={(e) => set('email_to', e.target.value)} />
          <span style={{ fontSize: 13 }}>Cc</span>
          <input style={{ ...inp, boxSizing: 'border-box' }} value={d.email_cc || ''} placeholder="optional" onChange={(e) => set('email_cc', e.target.value)} />
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 4 }}>For drafts someone forwards by email: the post starts with these To/Cc lines exactly as typed.</div>

        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, fontSize: 13.5 }}>
          <input type="checkbox" checked={!!d.notify_owner} onChange={(e) => set('notify_owner', e.target.checked)} /> Tell me if it fails or gets skipped
        </label>
      </>}

      <label style={lbl}>When (Eastern time)</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select style={inp} value={d.freq} onChange={(e) => set('freq', e.target.value)}>
          {FREQS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {d.freq === 'once' && <input type="date" style={inp} value={d.once_date || todayET()} min={todayET()} onChange={(e) => set('once_date', e.target.value)} />}
        {d.freq === 'monthly' && (
          <select style={inp} value={d.month_day} onChange={(e) => set('month_day', Number(e.target.value))}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Day {n}</option>)}
          </select>
        )}
        <span style={{ fontSize: 13.5 }}>at</span>
        <input type="time" style={inp} value={d.time_et} step={300} onChange={(e) => set('time_et', e.target.value)} aria-label="Time" />
        {(d.extra_times || []).map((t, i) => (
          <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            <input type="time" style={inp} value={t} step={300} aria-label={'Extra time ' + (i + 1)} onChange={(e) => set('extra_times', d.extra_times.map((x, j) => (j === i ? e.target.value : x)))} />
            <button type="button" aria-label="Remove this time" onClick={() => set('extra_times', d.extra_times.filter((_, j) => j !== i))} style={{ border: 0, background: 'none', cursor: 'pointer', color: 'var(--ink-soft)', fontSize: 16, padding: '4px 6px' }}>×</button>
          </span>
        ))}
        {(d.extra_times || []).length < 11 && <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => set('extra_times', [...(d.extra_times || []), '12:00'])}>+ Another time</button>}
      </div>
      {d.freq === 'weekly' && (
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          {DAYS.map((n, i) => (
            <button key={n} type="button" onClick={() => set('weekdays', d.weekdays.includes(i) ? d.weekdays.filter((x) => x !== i) : [...d.weekdays, i])}
              style={{ ...inp, padding: '6px 10px', cursor: 'pointer', fontWeight: d.weekdays.includes(i) ? 700 : 500, border: d.weekdays.includes(i) ? '2px solid var(--accent)' : '1px solid var(--line)' }}>{n}</button>
          ))}
          <select style={{ ...inp, marginLeft: 6 }} value={d.every_n_weeks || 1} onChange={(e) => set('every_n_weeks', Number(e.target.value))} aria-label="How often">
            <option value={1}>every week</option>
            <option value={2}>every other week</option>
            {[3, 4, 5, 6, 8, 12].map((n) => <option key={n} value={n}>every {n} weeks</option>)}
          </select>
        </div>
      )}
      {d.freq !== 'once' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8, fontSize: 13.5 }}>
          <span>Starting</span>
          <input type="date" style={inp} value={d.start_date || ''} onChange={(e) => set('start_date', e.target.value)} aria-label="Start date (optional)" />
          <span>ending</span>
          <input type="date" style={inp} value={d.end_date || ''} min={d.start_date || undefined} onChange={(e) => set('end_date', e.target.value)} aria-label="End date (optional)" />
          <span style={{ color: 'var(--ink-soft)', fontSize: 12.5 }}>both optional · blank = starts now, never ends</span>
        </div>
      )}
      <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 8 }}>{scheduleText(d)}. Posts can arrive up to 5 minutes after the time.</div>
    </Modal>
  )
}
