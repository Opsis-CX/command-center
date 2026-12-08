// ============================================================
//  TURRI REQUESTS (Brittney 12/4) — /turri-requests
//  When someone tags @Turri in chat and the answer is "something should change", Turri writes it up here
//  and asks the approvers (turri_settings.approver_ids: Brittney, Becky, Corinne) to approve it.
//  Nothing changes until an approver acts:
//    Approve a SETTING (turri_setting_catalog) → applied right away; Turri posts "changed from X to Y" in the thread
//    Approve anything else → the app calls turri {action:'dispatch'}: a GitHub issue for Claude, who builds it and
//      opens a pull request into main (live). Merge into live (Brittney 12/8). Turri posts "building" → "ready to review" → "done" (when merged) in the thread.
//    Decline  → Turri posts "Not approved" in the thread
//    Mark done (after approving) → Turri posts "Done" in the thread
//  Server: turri_requests (RLS: approvers, admins, and the person who asked), turri_request_decide().
// ============================================================
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

const STATUS = {
  pending: ['Waiting for approval', '#b54708'],
  approved: ['Approved — sending to Claude', '#0e7490'],
  building: ['Claude is building it', '#0e7490'],
  review: ['Ready to review', '#6941c6'],
  failed: ['Couldn’t send to Claude', '#b42318'],
  declined: ['Not approved', '#667085'],
  done: ['Done', '#027a48'],
}
const TYPE = { setting: 'Setting', code: 'How it works (code)', data: 'Data fix', access: 'Access', other: 'Other' }
const OPEN = ['pending', 'approved', 'building', 'review', 'failed']
const show = (v) => v === true ? 'on' : v === false ? 'off' : v == null ? '—' : typeof v === 'string' ? v : JSON.stringify(v)
const when = (iso) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''

export default function TurriRequests() {
  const [params] = useSearchParams()
  const focus = params.get('id')
  const [rows, setRows] = useState(null)
  const [names, setNames] = useState({})
  const [chans, setChans] = useState({})
  const [approver, setApprover] = useState(false)
  const [filter, setFilter] = useState('open')
  const [notes, setNotes] = useState({})
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState(null)
  const [catalog, setCatalog] = useState({})

  useEffect(() => { load() }, [])
  async function load() {
    const [{ data, error }, { data: isAppr }] = await Promise.all([
      supabase.from('turri_requests').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.rpc('is_turri_approver'),
    ])
    if (error) { setMsg({ ok: false, text: error.message }); setRows([]); return }
    setApprover(!!isAppr)
    setRows(data || [])
    const ids = [...new Set((data || []).flatMap(r => [r.asker_id, r.decided_by, r.done_by]).filter(Boolean))]
    const cids = [...new Set((data || []).map(r => r.channel_id).filter(Boolean))]
    const [p, c] = await Promise.all([
      ids.length ? supabase.from('profiles').select('id, full_name').in('id', ids) : { data: [] },
      cids.length ? supabase.from('channels').select('id, name, is_dm').in('id', cids) : { data: [] },
    ])
    supabase.from('turri_setting_catalog').select('key, label').then(({ data: cat }) => setCatalog(Object.fromEntries((cat || []).map(x => [x.key, x.label]))))
    setNames(Object.fromEntries((p.data || []).map(x => [x.id, x.full_name])))
    setChans(Object.fromEntries((c.data || []).map(x => [x.id, x.is_dm ? 'a direct message' : '#' + x.name])))
  }

  async function decide(r, decision) {
    setBusy(r.id + decision); setMsg(null)
    const { data: res, error } = await supabase.rpc('turri_request_decide', { p_id: r.id, p_decision: decision, p_note: (notes[r.id] || '').trim() || null })
    if (error) { setBusy(null); setMsg({ ok: false, text: error.message }); return }
    let text = decision === 'declined' ? 'Declined. Turri posted it in the thread.' : decision === 'done' ? 'Marked done. Turri posted it in the thread.'
      : res?.status === 'done' ? 'Approved and changed. It’s live now, and Turri posted it in the thread.' : 'Approved.'
    if (decision === 'approved' && res?.status === 'approved') {
      const d = await sendToClaude(r.id)
      text = d.ok ? 'Approved and sent to Claude. Turri will post in the thread when it’s ready to review.' : `Approved, but it couldn’t be sent to Claude: ${d.error}`
    }
    setBusy(null)
    setMsg({ ok: !text.includes('couldn’t'), text }); setNotes(n => ({ ...n, [r.id]: '' })); load()
  }
  async function sendToClaude(id) {
    const { data, error } = await supabase.functions.invoke('turri', { body: { action: 'dispatch', request_id: id } })
    if (error) {
      let detail = error.message
      try { detail = (await error.context?.json())?.error || detail } catch { /* keep message */ }
      return { ok: false, error: detail }
    }
    return { ok: true, ...data }
  }
  async function mergeIt(r) {
    setBusy(r.id + 'merge'); setMsg(null)
    const { error } = await supabase.functions.invoke('turri', { body: { action: 'merge_pr', request_id: r.id } })
    let detail = null
    if (error) { detail = error.message; try { detail = (await error.context?.json())?.error || detail } catch { /* keep message */ } }
    setBusy(null)
    setMsg(detail ? { ok: false, text: detail } : { ok: true, text: 'Merged into live. It shows up in a couple of minutes. Turri posted "Done" in the thread.' }); load()
  }
  async function retry(r) {
    setBusy(r.id + 'retry'); setMsg(null)
    const d = await sendToClaude(r.id)
    setBusy(null)
    setMsg(d.ok ? { ok: true, text: 'Sent to Claude.' } : { ok: false, text: d.error }); load()
  }

  if (!rows) return <div className="card">Loading…</div>
  const shown = rows.filter(r => filter === 'all' ? true : filter === 'open' ? OPEN.includes(r.status) : filter === 'approved' ? ['approved', 'building', 'review', 'failed'].includes(r.status) : r.status === filter)
    .sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0))
  const pendingCount = rows.filter(r => r.status === 'pending').length

  return (
    <div style={{ maxWidth: 900 }}>
      <h1 className="page-title">🪼 Turri requests</h1>
      <p className="page-sub">Changes Turri recommended after someone tagged her in chat. Nothing changes until an approver says yes, and Turri posts every decision back in the original thread.</p>
      {!approver && <div className="card" style={{ marginBottom: 12, fontSize: 13.5 }}>You can see requests you asked about. Only Turri's approvers can approve or decline.</div>}
      {msg && <div className="card" style={{ marginBottom: 12, padding: '10px 14px', color: msg.ok ? 'var(--ink)' : '#b42318' }}>{msg.text}</div>}

      <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        {[['open', `Open${pendingCount ? ` (${pendingCount} waiting)` : ''}`], ['pending', 'Waiting'], ['approved', 'Approved — in progress'], ['done', 'Done'], ['declined', 'Not approved'], ['all', 'All']].map(([k, l]) => (
          <button key={k} className={filter === k ? 'btn btn-primary' : 'btn btn-ghost'} onClick={() => setFilter(k)}>{l}</button>
        ))}
      </div>

      {!shown.length && <div className="card" style={{ color: 'var(--ink-soft)' }}>Nothing here.</div>}
      {shown.map(r => {
        const [label, color] = STATUS[r.status] || [r.status, 'var(--ink-soft)']
        return (
          <div key={r.id} className="card" style={{ marginBottom: 12, outline: r.id === focus ? '2px solid var(--accent)' : 'none' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700, fontSize: 15.5, flex: 1 }}>{r.summary}</div>
              <span style={{ fontSize: 12, fontWeight: 700, color }}>{label}</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 2 }}>
              {names[r.asker_id] || 'Someone'} asked in {chans[r.channel_id] || 'chat'} · {when(r.created_at)} · {TYPE[r.change_type] || r.change_type}
              {r.channel_id && <> · <a href={`/chat?channel=${r.channel_id}&message=${r.thread_id || r.message_id}${r.thread_id ? `&thread=${r.thread_id}` : ''}`}>Open the thread</a></>}
            </div>
            <div style={{ marginTop: 10, fontSize: 13.5 }}>
              <div style={{ fontWeight: 600, color: 'var(--ink-soft)', fontSize: 12 }}>THEY ASKED</div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{r.question}</div>
              <div style={{ fontWeight: 600, color: 'var(--ink-soft)', fontSize: 12, marginTop: 10 }}>WHAT TURRI FOUND</div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{r.findings}</div>
              <div style={{ fontWeight: 600, color: 'var(--ink-soft)', fontSize: 12, marginTop: 10 }}>WHAT SHE RECOMMENDS</div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{r.proposed_change}</div>
              <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--surface-2, rgba(127,127,127,.08))', fontSize: 13 }}>
                {r.setting_key
                  ? <>⚙️ <strong>{catalog[r.setting_key] || r.setting_key}</strong>: {r.status === 'done' && r.old_value != null ? <>changed from <strong>{show(r.old_value)}</strong> to <strong>{show(r.new_value)}</strong></> : <>will change to <strong>{show(r.new_value)}</strong> the moment it’s approved</>}</>
                  : <>🛠️ Approving sends this to Claude, who builds it and opens a pull request for you to review. Merging puts it on live.</>}
              </div>
              {(r.github_issue || r.github_pr_url || r.apply_error) && (
                <div style={{ fontSize: 12.5, marginTop: 8, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  {r.github_issue && <a href={`https://github.com/Opsis-CX/command-center/issues/${r.github_issue}`} target="_blank" rel="noopener noreferrer">GitHub task #{r.github_issue}</a>}
                  {r.github_pr_url && <a href={r.github_pr_url} target="_blank" rel="noopener noreferrer">Pull request #{r.github_pr} — review it</a>}
                  {r.apply_error && <span style={{ color: '#b42318' }}>{r.apply_error}</span>}
                </div>
              )}
            </div>
            {r.decided_at && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 10 }}>{r.status === 'declined' ? 'Declined' : 'Approved'} by {names[r.decided_by] || 'an approver'} · {when(r.decided_at)}{r.decision_note ? ` — “${r.decision_note}”` : ''}</div>}
            {r.done_at && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>Done by {names[r.done_by] || 'an approver'} · {when(r.done_at)}{r.done_note ? ` — “${r.done_note}”` : ''}</div>}
            {approver && OPEN.includes(r.status) && (
              <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input value={notes[r.id] || ''} onChange={e => setNotes(n => ({ ...n, [r.id]: e.target.value }))} placeholder="Optional note (Turri posts it in the thread)"
                  style={{ flex: '1 1 260px', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit', fontSize: 13.5 }} />
                {r.status === 'pending' ? <>
                  <button className="btn btn-primary" disabled={!!busy} onClick={() => decide(r, 'approved')}>{busy === r.id + 'approved' ? 'Approving…' : '👍 Approve'}</button>
                  <button className="btn btn-ghost" disabled={!!busy} onClick={() => decide(r, 'declined')}>{busy === r.id + 'declined' ? 'Declining…' : '✋ Decline'}</button>
                </> : <>
                  {r.status === 'review' && r.github_pr_url && <>
                    <a className="btn btn-ghost" href={`${r.github_pr_url}/files`} target="_blank" rel="noopener noreferrer">👀 See the change</a>
                    <button className="btn btn-primary" disabled={!!busy} onClick={() => mergeIt(r)}>{busy === r.id + 'merge' ? 'Merging…' : '🔀 Merge into live'}</button>
                  </>}
                  {['approved', 'failed'].includes(r.status) && !r.github_issue && <button className="btn btn-primary" disabled={!!busy} onClick={() => retry(r)}>{busy === r.id + 'retry' ? 'Sending…' : '🛠️ Send to Claude'}</button>}
                  <button className="btn btn-ghost" disabled={!!busy} onClick={() => decide(r, 'done')}>{busy === r.id + 'done' ? 'Saving…' : '✅ Mark done (made it myself)'}</button>
                </>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
