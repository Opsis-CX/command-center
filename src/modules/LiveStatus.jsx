import { intervalTitle } from '../lib/intervalTitle'
import React, { useEffect, useState, useCallback, useRef } from 'react'
import { supabase, fetchAllRows } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, canOld } from '../lib/permissions'
import { notifyCheckInNudge, notifyPickTaskNudge } from '../lib/notify'

// ============================================================
// LIVE STATUS — who's on right now.
// Joins schedule check-ins (shift_claims) with live task timers
// (time_entries) so admins see the whole team and agents see
// themselves. Three states per person:
//   • green  — checked in (task + live elapsed if a timer runs)
//   • amber  — checked in, no running timer ("Checked in — no task")
//   • red    — scheduled for an interval happening NOW, not checked in
//
// TIME CONVENTION: interval times are Eastern, matching Schedule.jsx.
// Timers count in real elapsed time from time_entries.started_at.
//
// Refresh: realtime + a 20s poll fallback (same pattern as Schedule.jsx),
// plus a 1s local tick so running timers count up smoothly between loads.
// ============================================================

const POLL_MS = 20000

function etNow() { return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })) }
function isoDate(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

function formatTime(t) {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${period}`
}

// Live H:MM:SS elapsed since an ISO timestamp (same shape as TimeTracking.jsx).
function elapsed(startedAt) {
  const diff = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000))
  const h = String(Math.floor(diff / 3600)).padStart(2, '0')
  const m = String(Math.floor((diff % 3600) / 60)).padStart(2, '0')
  const s = String(diff % 60).padStart(2, '0')
  return `${h}:${m}:${s}`
}

function initials(name) {
  const p = (name || '?').trim().split(/\s+/)
  return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '?'
}
function avatarColor(name) {
  const colors = ['#0077B6', '#16A34A', '#D97706', '#7C3AED', '#DC2626', '#0891B2', '#DB2777', '#65A30D']
  let h = 0; for (const c of (name || '?')) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return colors[h % colors.length]
}

// ---- Check-in time helpers (Eastern, matching the app's TIME CONVENTION) ----
// A <input type="datetime-local"> value is a NAIVE wall-clock string with no tz,
// so we treat what the admin types as Eastern and convert to a real instant.
function clockET(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
}
function etOffsetMinutes(instant) {
  // Eastern offset (minutes) at this instant, e.g. -240 during EDT.
  const local = new Date(instant.toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const utc = new Date(instant.toLocaleString('en-US', { timeZone: 'UTC' }))
  return Math.round((local - utc) / 60000)
}
// ISO instant -> 'YYYY-MM-DDTHH:MM' in Eastern (for the input's default value).
function isoToEtLocalInput(iso) {
  const d = iso ? new Date(iso) : new Date()
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d)
  const g = {}; for (const p of parts) g[p.type] = p.value
  const hour = g.hour === '24' ? '00' : g.hour
  return `${g.year}-${g.month}-${g.day}T${hour}:${g.minute}`
}
// 'YYYY-MM-DDTHH:MM' typed as Eastern wall-clock -> UTC ISO instant.
function etLocalInputToISO(str) {
  const [datePart, timePart] = str.split('T')
  const [y, mo, d] = datePart.split('-').map(Number)
  const [h, mi] = timePart.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)          // treat wall-clock as UTC…
  const off = etOffsetMinutes(new Date(guess))          // …then correct by ET offset
  return new Date(guess - off * 60000).toISOString()
}

// Is a shift block happening right now, in Eastern Time?
// block_date is a plain YYYY-MM-DD; start/end are HH:MM(:SS) with no tz.
function intervalIsNow(block, now) {
  if (block.block_date !== isoDate(now)) return false
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const [sh, sm] = block.start_time.slice(0, 5).split(':').map(Number)
  const [eh, em] = block.end_time.slice(0, 5).split(':').map(Number)
  return (sh * 60 + sm) <= nowMin && nowMin < (eh * 60 + em)
}

export default function LiveStatus() {
  const { isAdmin, appRole } = useAuth()
  // Floor oversight is a coordinator feature, not admin-only. The roster + counts
  // are visible to anyone with the live_status permission (admin/asc/certification/
  // quality); the check-out / adjust / nudge actions require interval-assign rights
  // (admin/asc), matching can_assign_intervals() on the DB side.
  const canSeeAll = canOld(isAdmin, appRole, 'live_status')
  const canManage = canOld(isAdmin, appRole, 'schedule.ability_to_assign_intervals_to_agents')
  const [userId, setUserId] = useState(null)
  const [profiles, setProfiles] = useState([])
  const [blocks, setBlocks] = useState([])
  const [claims, setClaims] = useState([])
  const [running, setRunning] = useState([])   // open time_entries (ended_at null)
  const [tasks, setTasks] = useState([])
  const [projects, setProjects] = useState([])
  const [breaks, setBreaks] = useState([])     // open unpaid breaks
  const [loading, setLoading] = useState(true)
  const [, forceTick] = useState(0)
  const tickRef = useRef(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      setUserId(user?.id || null)
      // Only what this page shows: today's intervals (±1 day so no timezone edge drops one), the claims on
      // them, and the tasks behind running timers. It used to read EVERY interval, claim and task ever made
      // every 20 seconds.
      const d0 = new Date(); const dMin = new Date(d0); dMin.setDate(d0.getDate() - 1); const dMax = new Date(d0); dMax.setDate(d0.getDate() + 1)
      const [profRes, blkRes, runRes, projRes, brkRes] = await Promise.all([
        supabase.from('profiles').select('id, full_name, avatar_url'),
        fetchAllRows(() => supabase.from('shift_blocks').select('id, block_date, start_time, end_time, role, schedule_id')
          .gte('block_date', isoDate(dMin)).lte('block_date', isoDate(dMax)).order('id')),
        // a running timer = started but not ended
        supabase.from('time_entries').select('id, user_id, task_id, started_at').is('ended_at', null),
        supabase.from('projects').select('id, name'),
        // open unpaid breaks (ended_at null)
        supabase.from('shift_breaks').select('id, claim_id, profile_id, started_at').is('ended_at', null),
      ])
      const blockIds = (blkRes.data || []).map(b => b.id)
      const taskIds = [...new Set((runRes.data || []).map(r => r.task_id).filter(Boolean))]
      const [clmRes, taskRes] = await Promise.all([
        blockIds.length
          ? fetchAllRows(() => supabase.from('shift_claims').select('id, shift_block_id, profile_id, status, checked_in_at').in('shift_block_id', blockIds).order('id'))
          : Promise.resolve({ data: [] }),
        taskIds.length
          ? supabase.from('tasks').select('id, name, project_id').in('id', taskIds)
          : Promise.resolve({ data: [] }),
      ])
      setProfiles(profRes.data || [])
      setBlocks(blkRes.data || [])
      setClaims(clmRes.data || [])
      setRunning(runRes.data || [])
      setTasks(taskRes.data || [])
      setProjects(projRes.data || [])
      setBreaks(brkRes.data || [])
    } finally { if (!silent) setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const checkOut = useCallback(async (claimId, pid) => {
    if (!claimId) return
    const nowISO = new Date().toISOString()
    const { error } = await supabase.from('shift_claims').update({ checked_out_at: nowISO, status: 'completed' }).eq('id', claimId)
    if (error) { alert('Could not check this person out: ' + error.message); return }
    // If they were on a break, the checkout ends it too.
    await supabase.from('shift_breaks').update({ ended_at: nowISO }).eq('claim_id', claimId).is('ended_at', null)
    // Stop any running timer for this person — otherwise a running time entry keeps
    // them showing as "active" on the board and the check-out looks like it did nothing.
    if (pid) {
      const { data: openEntries } = await supabase
        .from('time_entries').select('id, started_at').eq('user_id', pid).is('ended_at', null)
      for (const te of openEntries || []) {
        const mins = Math.max(0, Math.round((new Date(nowISO) - new Date(te.started_at)) / 60000))
        await supabase.from('time_entries').update({ ended_at: nowISO, duration_minutes: mins }).eq('id', te.id)
      }
    }
    load(true)
  }, [load])

  // Admin: set/correct a person's check-in time on their claim.
  // `wasCheckedIn` false means they were scheduled-but-absent, so we also flip
  // their status to 'checked_in' (which puts them on the board as checked in).
  const adjustCheckIn = useCallback(async (claimId, isoInstant, wasCheckedIn) => {
    if (!claimId || !isoInstant) return
    const patch = { checked_in_at: isoInstant }
    if (!wasCheckedIn) patch.status = 'checked_in'
    const { error } = await supabase.from('shift_claims').update(patch).eq('id', claimId)
    if (error) { alert('Could not update check-in time: ' + error.message); return }
    load(true)
  }, [load])

  // One nudge per person per page-visit — the button flips to "Nudged ✓" so
  // nobody gets machine-gunned with reminders.
  const [nudged, setNudged] = useState({})
  const nudge = useCallback(async (row) => {
    const actorName = profiles.find(p => p.id === userId)?.full_name
    setNudged(prev => ({ ...prev, [row.pid]: true }))
    try {
      if (row.state === 'absent') {
        const label = row.interval
          ? `${formatTime(row.interval.start_time)}–${formatTime(row.interval.end_time)}`
          : null
        await notifyCheckInNudge({ recipientId: row.pid, actorId: userId, actorName, intervalLabel: label })
      } else {
        await notifyPickTaskNudge({ recipientId: row.pid, actorId: userId, actorName })
      }
    } catch (e) {
      console.error('Nudge failed:', e)
      setNudged(prev => ({ ...prev, [row.pid]: false }))
    }
  }, [profiles, userId])

  // realtime + polling fallback (matches Schedule.jsx)
  useEffect(() => {
    const ch = supabase.channel('livestatus')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_claims' }, () => load(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'time_entries' }, () => load(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_breaks' }, () => load(true))
      .subscribe()
    const t = setInterval(() => load(true), POLL_MS)
    return () => { supabase.removeChannel(ch); clearInterval(t) }
  }, [load])

  // 1s local tick so running timers count up between loads
  useEffect(() => {
    tickRef.current = setInterval(() => forceTick(t => t + 1), 1000)
    return () => clearInterval(tickRef.current)
  }, [])

  if (loading) return <div className="card"><div className="page-sub" style={{ padding: 8 }}>Loading live status…</div></div>

  const now = etNow()
  const runningByUser = {}
  for (const r of running) runningByUser[r.user_id] = r   // one timer per user by design

  // Build one row per relevant person.
  // Relevant = checked in today, OR running a timer, OR scheduled for an
  // interval happening right now (even if not checked in — that's the red case).
  const claimById = {}
  for (const c of claims) claimById[c.id] = c

  // person -> the interval they're scheduled for right now (if any)
  const nowIntervalByPerson = {}
  for (const c of claims) {
    const b = blocks.find(x => x.id === c.shift_block_id)
    if (b && intervalIsNow(b, now)) nowIntervalByPerson[c.profile_id] = { block: b, claim: c }
  }

  // person -> are they checked in for a now-or-today interval?
  const checkedInByPerson = {}
  for (const c of claims) {
    if (c.checked_in_at && c.status === 'checked_in') {
      const b = blocks.find(x => x.id === c.shift_block_id)
      if (b && b.block_date === isoDate(now)) checkedInByPerson[c.profile_id] = { block: b, claim: c }
    }
  }

  const relevantIds = new Set([
    ...Object.keys(checkedInByPerson),
    ...Object.keys(runningByUser),
    ...Object.keys(nowIntervalByPerson),
  ])

  let rows = [...relevantIds].map(pid => {
    const profile = profiles.find(p => p.id === pid)
    const timer = runningByUser[pid] || null
    const task = timer ? tasks.find(t => t.id === timer.task_id) : null
    const project = task ? projects.find(pr => pr.id === task.project_id) : null
    const checkedIn = checkedInByPerson[pid] || null
    const scheduledNow = nowIntervalByPerson[pid] || null

    const openBreak = checkedIn ? breaks.find(b => b.claim_id === checkedIn.claim?.id) : null

    // state resolution
    let state, detail
    if (openBreak) {
      state = 'break'   // checked in but on an unpaid break
      detail = { startedAt: openBreak.started_at }
    } else if (checkedIn || timer) {
      if (timer && task) {
        state = 'active'
        detail = { taskName: task.name, projectName: project?.name || null, startedAt: timer.started_at }
      } else {
        state = 'idle'   // checked in, no running timer
        detail = null
      }
    } else if (scheduledNow) {
      state = 'absent'   // scheduled now, not checked in
      detail = null
    } else {
      state = 'idle'; detail = null
    }

    const interval = checkedIn?.block || scheduledNow?.block || null
    const claimId = checkedIn?.claim?.id || null
    // For adjusting check-in: works whether they're already checked in OR
    // scheduled-now-but-absent (so an admin can check them in from here).
    const adjClaimId = checkedIn?.claim?.id || scheduledNow?.claim?.id || null
    const checkedInAt = checkedIn?.claim?.checked_in_at || scheduledNow?.claim?.checked_in_at || null
    return { pid, name: profile?.full_name || 'Unknown', photo: profile?.avatar_url || null, state, detail, interval, claimId, adjClaimId, checkedInAt }
  })

  // Agents (and coordinators without floor-oversight) only see themselves.
  if (!canSeeAll) rows = rows.filter(r => r.pid === userId)

  // Sort: active first, then idle, then absent; alpha within each.
  const order = { active: 0, break: 1, idle: 2, absent: 3 }
  rows.sort((a, b) => (order[a.state] - order[b.state]) || a.name.localeCompare(b.name))

  const onCount = rows.filter(r => r.state === 'active' || r.state === 'idle').length
  const breakCount = rows.filter(r => r.state === 'break').length
  const absentCount = rows.filter(r => r.state === 'absent').length

  if (!rows.length) {
    return (
      <div className="card">
        <div className="page-sub" style={{ padding: 12, textAlign: 'center' }}>
          {canSeeAll ? 'Nobody is checked in or tracking time right now.' : "You're not checked in or tracking time right now."}
        </div>
      </div>
    )
  }

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
        <span style={{ position: 'relative', display: 'inline-flex', width: 8, height: 8 }}>
          <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'var(--passed)', opacity: .35, animation: 'ls-ping 1.8s cubic-bezier(0,0,.2,1) infinite' }} />
          <span style={{ position: 'relative', width: 8, height: 8, borderRadius: '50%', background: 'var(--passed)' }} />
        </span>
        <span style={{ fontSize: 13, fontWeight: 700 }}>{onCount} on now</span>
        {canSeeAll && breakCount > 0 && (
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--needed)' }}>· {breakCount} on break</span>
        )}
        {canSeeAll && absentCount > 0 && (
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--failed)' }}>· {absentCount} scheduled, not here</span>
        )}
      </div>

      <div>
        {rows.map((r, i) => (
          <StatusRow key={r.pid} row={r} last={i === rows.length - 1} canManage={canManage} onCheckOut={checkOut} onAdjustCheckIn={adjustCheckIn} onNudge={nudge} nudged={!!nudged[r.pid]} meId={userId} />
        ))}
      </div>

      <style>{`
        @keyframes ls-ping { 75%,100% { transform: scale(2.4); opacity: 0 } }
      `}</style>
    </div>
  )
}

function StatusRow({ row, last, canManage, onCheckOut, onAdjustCheckIn, onNudge, nudged, meId }) {
  const dot = { active: 'var(--passed)', break: '#0891B2', idle: 'var(--needed)', absent: 'var(--failed)' }[row.state]
  const bg = {
    active: 'var(--passed-bg)', break: '#E0F2FE', idle: 'var(--needed-bg)', absent: 'var(--failed-bg)',
  }[row.state]
  // managers (admin/asc) can check out anyone who's checked in (active or idle) and has a claim
  const canCheckOut = canManage && row.claimId && (row.state === 'active' || row.state === 'idle' || row.state === 'break')
  // managers can nudge: absent people to check in, idle people (not themselves) to pick a task
  const canNudge = canManage && row.pid !== meId && (row.state === 'absent' || row.state === 'idle')
  // managers can set/correct check-in time on any current claim (checked in OR absent-now)
  const canAdjust = canManage && !!row.adjClaimId

  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState('')
  const [saving, setSaving] = useState(false)

  function openEditor() {
    // default to their existing check-in, or "now" (ET) if they haven't checked in
    setVal(isoToEtLocalInput(row.checkedInAt))
    setEditing(true)
  }
  async function saveCheckIn() {
    if (!val) return
    setSaving(true)
    await onAdjustCheckIn(row.adjClaimId, etLocalInputToISO(val), row.state !== 'absent')
    setSaving(false)
    setEditing(false)
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '11px 16px', fontSize: 13,
      borderBottom: last ? 'none' : '1px solid var(--line-soft)',
    }}>
      {/* status dot */}
      <span title={row.state} style={{ width: 9, height: 9, borderRadius: '50%', background: dot, flexShrink: 0 }} />

      {/* avatar + name */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, width: 190 }}>
        {row.photo
          ? <img src={row.photo} alt="" style={{ width: 26, height: 26, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
          : <div style={{ width: 26, height: 26, borderRadius: '50%', background: avatarColor(row.name), color: '#fff', fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              {initials(row.name)}
            </div>}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.name}</div>
          {row.interval && (
            <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>
              {formatTime(row.interval.start_time)}–{formatTime(row.interval.end_time)}{row.interval.role ? ` · ${intervalTitle(row.interval.role)}` : ''}
            </div>
          )}
        </div>
      </div>

      {/* task / state detail */}
      <div style={{ flex: 1, minWidth: 0 }}>
        {row.state === 'active' ? (
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.detail.taskName}</div>
            {row.detail.projectName && <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{row.detail.projectName}</div>}
          </div>
        ) : row.state === 'break' ? (
          <span style={{ fontSize: 12.5, color: '#0891B2', fontWeight: 600 }}>On unpaid break · {elapsed(row.detail.startedAt)}</span>
        ) : row.state === 'idle' ? (
          <span style={{ fontSize: 12.5, color: 'var(--needed)', fontWeight: 600 }}>Checked in — no task</span>
        ) : (
          <span style={{ fontSize: 12.5, color: 'var(--failed)', fontWeight: 600 }}>Scheduled — not checked in</span>
        )}
      </div>

      {/* right: live elapsed or status pill */}
      <div style={{ flexShrink: 0, textAlign: 'right', display: 'flex', alignItems: 'center', gap: 10 }}>
        {row.state === 'active' ? (
          <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700, fontSize: 14, color: 'var(--passed)' }}>
            {elapsed(row.detail.startedAt)}
          </span>
        ) : (
          <span className="badge" style={{ background: bg, color: dot }}>
            {row.state === 'break' ? 'On break' : row.state === 'idle' ? 'Idle' : 'Absent'}
          </span>
        )}
        {canNudge && (
          <button onClick={() => !nudged && onNudge(row)} disabled={nudged}
            title={row.state === 'absent' ? 'Send a reminder to check in' : 'Send a reminder to start a task'}
            style={{ border: '1px solid ' + (nudged ? 'var(--line)' : row.state === 'absent' ? 'var(--failed)' : 'var(--needed)'),
              background: nudged ? 'var(--canvas)' : row.state === 'absent' ? 'var(--failed-bg)' : 'var(--needed-bg)',
              color: nudged ? 'var(--ink-soft)' : row.state === 'absent' ? 'var(--failed)' : 'var(--needed)',
              borderRadius: 6, padding: '4px 9px', fontSize: 11, fontWeight: 700, cursor: nudged ? 'default' : 'pointer', whiteSpace: 'nowrap' }}>
            {nudged ? 'Nudged ✓' : '👋 Nudge'}
          </button>
        )}
        {canAdjust && !editing && (
          <button onClick={openEditor}
            title={row.state === 'absent' ? 'Check this person in / set their check-in time' : 'Adjust check-in time (Eastern)'}
            style={{ border: '1px solid var(--line)', background: 'var(--canvas)', borderRadius: 6, padding: '4px 9px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>
            {row.state === 'absent' ? 'Check in' : `🕐 ${row.checkedInAt ? clockET(row.checkedInAt) : 'Set time'}`}
          </button>
        )}
        {canAdjust && editing && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input type="datetime-local" value={val} onChange={e => setVal(e.target.value)} disabled={saving}
              title="Check-in time (Eastern)"
              style={{ fontSize: 11, padding: '3px 5px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--canvas)', color: 'var(--ink)' }} />
            <button onClick={saveCheckIn} disabled={saving || !val}
              style={{ border: '1px solid var(--passed)', background: 'var(--passed-bg)', color: 'var(--passed)', borderRadius: 6, padding: '4px 9px', fontSize: 11, fontWeight: 700, cursor: saving ? 'default' : 'pointer', whiteSpace: 'nowrap' }}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button onClick={() => setEditing(false)} disabled={saving}
              style={{ border: '1px solid var(--line)', background: 'var(--canvas)', color: 'var(--ink-soft)', borderRadius: 6, padding: '4px 9px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
              Cancel
            </button>
          </span>
        )}
        {canCheckOut && (
          <button onClick={() => onCheckOut(row.claimId, row.pid)} title="Check this person out"
            style={{ border: '1px solid var(--line)', background: 'var(--canvas)', borderRadius: 6, padding: '4px 9px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>
            Check out
          </button>
        )}
      </div>
    </div>
  )
}
