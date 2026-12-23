import React, { useEffect, useState, useCallback, useMemo } from 'react'
import { supabase, fetchAllRows } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { canOld } from '../lib/permissions'
import { useScheduleRules, assignsOn, fillMode, fillNotify } from '../lib/scheduleRules'
import { notifyIntervalAssigned } from '../lib/notify'

// ============================================================
// SCHEDULE BUILDER — Stage 2 (admin)
// Create/edit schedules, manage intervals (blocks), CSV import,
// and set the audience (who can see each schedule).
// UI says "interval"; DB tables stay shift_blocks/shift_claims.
// ============================================================

function formatTime(t) {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${period}`
}
function nextWednesdayISO() {
  const now = new Date(); const day = now.getDay()
  const daysUntilWed = (3 - day + 7) % 7 || 7
  const d = new Date(now); d.setDate(now.getDate() + daysUntilWed)
  return d.toISOString().slice(0, 10)
}

// Has this claim's interval already ended (in ET)? Used to flag forgotten checkouts.
function isPastClaim(claim, blocks) {
  const b = blocks.find(x => x.id === claim.shift_block_id)
  if (!b) return false
  const end = new Date(`${b.block_date}T${b.end_time.slice(0, 5)}:00`)
  const nowET = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  return nowET > end
}
function workedMins(inISO, outISO) {
  if (!inISO || !outISO) return null
  return Math.max(0, Math.round((new Date(outISO) - new Date(inISO)) / 60000))
}
function hrsMin(mins) {
  if (mins == null) return '—'
  const h = Math.floor(mins / 60), m = mins % 60
  return h ? `${h}h ${m}m` : `${m}m`
}
// ISO <-> value for <input type="datetime-local"> (local time, no seconds)
function isoToLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso); const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function localInputToISO(v) { return v ? new Date(v).toISOString() : null }

export default function ScheduleBuilder() {
  const { isAdmin, appRole } = useAuth()
  useScheduleRules()   // loads "How intervals get filled" (Configuration → Schedule rules)
  // Bulk Assign (2026-12-10): same permission as assigning in the Schedule's interval popup
  const canAssign = canOld(isAdmin, appRole, 'schedule.ability_to_assign_intervals_to_agents')
  const [schedules, setSchedules] = useState([])
  const [blocks, setBlocks] = useState([])
  const [claims, setClaims] = useState([])
  const [callTypes, setCallTypes] = useState([])
  const [profiles, setProfiles] = useState([])
  const [audience, setAudience] = useState([])
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [toast, setToast] = useState('')
  const [editSchedule, setEditSchedule] = useState(null) // schedule obj or {} for new
  const [editBlock, setEditBlock] = useState(null)         // {scheduleId, block?}
  const [importFor, setImportFor] = useState(null)         // scheduleId
  const [copyFor, setCopyFor] = useState(null)             // schedule obj for copy modal
  const [deleteFor, setDeleteFor] = useState(null)         // {title, subtitle, blockIds} for the delete modal
  const [deleteSchedFor, setDeleteSchedFor] = useState(null) // schedule obj for the delete-schedule modal
  const [viewBySchedule, setViewBySchedule] = useState({}) // scheduleId -> 'list' | 'grid'
  const [pastBySchedule, setPastBySchedule] = useState({}) // scheduleId -> true when past days are expanded
  const [showPastScheds, setShowPastScheds] = useState(false) // schedules that are entirely in the past
  const [tab, setTab] = useState('schedules')              // 'schedules' | 'review'
  const [schedSearch, setSchedSearch] = useState('')       // filter the schedules list
  const [meId, setMeId] = useState(null)
  const [vtoWindows, setVtoWindows] = useState([])          // active VTO windows
  const [vtoFor, setVtoFor] = useState(null)                // schedule obj for the VTO modal

  // The window currently in force for a schedule, if any (schedule-specific or
  // an all-schedules one). Drives the button's "🟢 VTO open" state.
  const liveVtoFor = (scheduleId) => {
    const now = Date.now()
    return vtoWindows.find(w => (!w.schedule_id || w.schedule_id === scheduleId) &&
      now >= new Date(w.opens_at).getTime() && now <= new Date(w.closes_at).getTime()) || null
  }

  // quiet = refresh the data without the full-page "Loading…" (keeps grid
  // selections and scroll position while you make bulk changes).
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setErr('')
    try {
      const [schRes, blkRes, clmRes, ctRes, profRes, audRes, cliRes, vtoRes] = await Promise.all([
        supabase.from('schedules').select('*').order('week_start_date', { ascending: false }),
        fetchAllRows(() => supabase.from('shift_blocks').select('*').order('block_date').order('start_time').order('id')),
        fetchAllRows(() => supabase.from('shift_claims').select('*').order('id')),
        supabase.from('call_types').select('*').order('name'),
        supabase.from('profiles').select('id, full_name, email, is_active').is('client_id', null).eq('is_active', true).order('full_name'),
        supabase.from('schedule_audience').select('*'),
        supabase.from('clients').select('*').order('name'),
        supabase.from('vto_windows').select('*').eq('is_active', true).order('created_at', { ascending: false }),
      ])
      if (schRes.error) throw schRes.error
      setSchedules(schRes.data || [])
      setBlocks(blkRes.data || [])
      setClaims(clmRes.data || [])
      setCallTypes(ctRes.data || [])
      setProfiles(profRes.data || [])
      setAudience(audRes.data || [])
      setClients(cliRes.data || [])
      setVtoWindows(vtoRes.data || [])
    } catch (e) { setErr(e.message) } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMeId(data?.user?.id || null)) }, [])
  function flash(m) { setToast(m); setTimeout(() => setToast(''), 2800) }

  // Destructive schedule actions go through DB functions that first return
  // an exact preview (what gets deleted, whose claims disappear) and only
  // then execute — see migration `schedule_destructive_guards` (2026-08-14).
  function deleteSchedule(s) { setDeleteSchedFor(s) }

  // Both interval deletes (one interval, or a whole day) open the same in-app
  // modal. They used to chain window.confirm() calls — Chrome suppresses repeat
  // native dialogs and a suppressed confirm silently returns false, so the second
  // "are you sure" never appeared and the delete never ran. Nothing native now.
  function deleteBlock(b) {
    setDeleteFor({
      title: 'Delete this interval?',
      subtitle: `${new Date(b.block_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })} · ${formatTime(b.start_time)}–${formatTime(b.end_time)}${b.role ? ' · ' + b.role : ''}`,
      blockIds: [b.id],
      doneMsg: 'Interval deleted',
    })
  }

  // Every interval on ONE day of ONE schedule, through the same guarded RPC
  // (admin-only, 200 cap, past days refused server-side).
  function deleteDay(schedule, dayISO) {
    const dayBlocks = blocks.filter(b => b.schedule_id === schedule.id && b.block_date === dayISO)
    if (!dayBlocks.length) { flash('No intervals on that day'); return }
    const label = new Date(dayISO + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })
    setDeleteFor({
      title: `Delete every interval on ${label}?`,
      subtitle: `${schedule.title} · ${dayBlocks.length} interval${dayBlocks.length !== 1 ? 's' : ''} on this day`,
      blockIds: dayBlocks.map(b => b.id),
      doneMsg: `Deleted ${dayBlocks.length} interval(s) on ${label}`,
    })
  }

  // Several hand-picked intervals (grid "Select several"), same guarded RPC.
  function deleteMany(schedule, list) {
    if (!list.length) return
    setDeleteFor({
      title: `Delete ${list.length} interval${list.length !== 1 ? 's' : ''}?`,
      subtitle: `${schedule.title} · ${[...new Set(list.map(b => b.block_date))].length} day(s) selected`,
      blockIds: list.map(b => b.id),
      doneMsg: `Deleted ${list.length} interval(s)`,
    })
  }

  if (loading) return <p className="page-sub">Loading…</p>

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20, marginBottom: 22, flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Schedule builder</h1>
          <p className="page-sub">Create schedules, add intervals, and choose who can see them.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditSchedule({})}>+ New schedule</button>
      </div>

      {err && <div className="card" style={{ borderColor: 'var(--failed)', marginBottom: 16 }}><b style={{ color: 'var(--failed)' }}>Error.</b><p className="page-sub" style={{ marginTop: 6 }}>{err}</p></div>}
      {toast && <div style={{ position: 'fixed', bottom: 24, right: 24, background: 'var(--ink)', color: '#fff', padding: '11px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 2000, boxShadow: '0 8px 24px rgba(0,0,0,.3)' }}>{toast}</div>}

      <div style={{ display: 'flex', gap: 4, marginBottom: 18, borderBottom: '1px solid var(--line)' }}>
        {[['schedules', 'Schedules'], ['review', 'Review']].map(([key, label]) => {
          const pendingCount = key === 'review' ? claims.filter(c => c.status === 'pending_review' || (c.checked_in_at && !c.checked_out_at && isPastClaim(c, blocks))).length : 0
          const active = tab === key
          return (
            <button key={key} onClick={() => setTab(key)}
              style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '8px 14px', fontSize: 14, fontWeight: 600,
                color: active ? 'var(--ink)' : 'var(--ink-soft)', borderBottom: active ? '2px solid var(--accent, #0077B6)' : '2px solid transparent', marginBottom: -1 }}>
              {label}
              {key === 'review' && pendingCount > 0 && (
                <span style={{ marginLeft: 6, background: 'var(--needed)', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 10 }}>{pendingCount}</span>
              )}
            </button>
          )
        })}
      </div>

      {tab === 'review' ? (
        <ReviewQueue claims={claims} blocks={blocks} profiles={profiles} meId={meId}
          onDone={(msg) => { setToast(msg); load(); setTimeout(() => setToast(''), 2500) }} />
      ) : schedules.length === 0 ? (
        <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 24 }}>No schedules yet. Click <b>+ New schedule</b> to create one.</div></div>
      ) : (
        <>
        <div style={{ marginBottom: 14 }}>
          <input value={schedSearch} onChange={e => setSchedSearch(e.target.value)}
            placeholder="Search schedules by name, client, or position…"
            style={{ width: '100%', maxWidth: 440, padding: '9px 12px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 14, background: 'var(--surface)', color: 'var(--ink)', outline: 'none' }} />
        </div>
        {(() => {
          const q = schedSearch.trim().toLowerCase()
          const visible = schedules.filter(s => {
            if (!q) return true
            const cn = (clients.find(cl => cl.id === s.client_id)?.name || '').toLowerCase()
            const ctn = (callTypes.find(ct => ct.id === s.call_type_id)?.name || '').toLowerCase()
            return (s.title || '').toLowerCase().includes(q) || cn.includes(q) || ctn.includes(q)
          }).slice().sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }))
          if (!visible.length) return <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 20 }}>No schedules match “{schedSearch}”.</div></div>

          // Past = every interval on it is before today (ET). A schedule with no
          // intervals yet is NOT past — it's a new one waiting to be filled in.
          const today = todayISO()
          const blocksOf = (s) => blocks.filter(b => b.schedule_id === s.id)
          const isPastSchedule = (s) => { const bs = blocksOf(s); return bs.length > 0 && bs.every(b => b.block_date < today) }
          const currentScheds = visible.filter(s => !isPastSchedule(s))
          const pastScheds = visible.filter(isPastSchedule)

          const card = (s) => {
        const sBlocks = blocksOf(s).slice().sort((a, b) => (a.block_date + a.start_time).localeCompare(b.block_date + b.start_time))
        const totalSpots = sBlocks.reduce((sum, b) => sum + b.total_spots, 0)
        const totalClaimed = sBlocks.reduce((sum, b) => sum + claims.filter(c => c.shift_block_id === b.id).length, 0)
        const callTypeName = callTypes.find(ct => ct.id === s.call_type_id)?.name || 'No position'
        const clientName = clients.find(cl => cl.id === s.client_id)?.name || 'No client'
        const audienceCount = audience.filter(a => a.schedule_id === s.id).length

        // Past days are collapsed by default — they can't be edited into
        // anything useful (the DB refuses to delete or move them) and they push
        // the days that still matter off the side of the grid.
        const pastDayCount = new Set(sBlocks.filter(b => b.block_date < today).map(b => b.block_date)).size
        // A schedule that is entirely in the past opens expanded — you only got
        // to it by deliberately opening "finished schedules", and collapsing it
        // to nothing would be silly. Everything else starts collapsed.
        const showPast = pastBySchedule[s.id] ?? isPastSchedule(s)
        const shownBlocks = showPast ? sBlocks : sBlocks.filter(b => b.block_date >= today)

        return (
          <div className="card" key={s.id} style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>
                  {s.title}{' '}
                  <span className="badge" style={{ background: s.status === 'published' ? 'var(--passed-bg)' : s.status === 'archived' ? 'var(--failed-bg)' : 'var(--needed-bg)', color: s.status === 'published' ? 'var(--passed)' : s.status === 'archived' ? 'var(--failed)' : 'var(--needed)' }}>{s.status}</span>
                </div>
                <div className="page-sub" style={{ marginTop: 3 }}>
                  {clientName} · {callTypeName} · Week of {new Date(s.week_start_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · {sBlocks.length} interval{sBlocks.length !== 1 ? 's' : ''} · {totalClaimed}/{totalSpots} claimed · {audienceCount} in audience
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ display: 'inline-flex', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', marginRight: 2 }}>
                  {['grid', 'list'].map(mode => {
                    const active = (viewBySchedule[s.id] || 'grid') === mode
                    return (
                      <button key={mode} onClick={() => setViewBySchedule(v => ({ ...v, [s.id]: mode }))}
                        title={mode === 'grid' ? 'Calendar view' : 'List view'}
                        style={{ border: 'none', cursor: 'pointer', padding: '6px 12px', fontSize: 12, fontWeight: 600, textTransform: 'capitalize',
                          background: active ? 'var(--accent, #0077B6)' : 'transparent', color: active ? '#fff' : 'var(--ink-soft)' }}>
                        {mode}
                      </button>
                    )
                  })}
                </div>
                <button className="btn btn-ghost" onClick={() => setEditBlock({ scheduleId: s.id })}>+ Add interval</button>
                <button className="btn btn-ghost" onClick={() => setImportFor(s.id)}>Import CSV</button>
                <button className="btn btn-ghost" onClick={() => setCopyFor(s)}>Copy</button>
                <button className="btn btn-ghost" onClick={() => setVtoFor(s)}
                  title="Offer Voluntary Time Off: let people hand back intervals on these days with no attendance hit and no pay."
                  style={liveVtoFor(s.id) ? { color: 'var(--passed)', fontWeight: 700 } : undefined}>
                  {liveVtoFor(s.id) ? '🟢 VTO open' : 'VTO'}
                </button>
                <button className="btn btn-ghost" onClick={() => setEditSchedule(s)}>Edit</button>
                <button className="btn btn-ghost" style={{ color: 'var(--failed)' }} onClick={() => deleteSchedule(s)}>Delete</button>
              </div>
            </div>
            {pastDayCount > 0 && (viewBySchedule[s.id] || 'grid') === 'list' && (
              <button onClick={() => setPastBySchedule(v => ({ ...v, [s.id]: !showPast }))}
                style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-soft)', fontSize: 12.5, fontWeight: 600, padding: '2px 0', marginBottom: 8 }}>
                {showPast ? '▾ Hide' : '▸ Show'} {pastDayCount} past day{pastDayCount !== 1 ? 's' : ''}
              </button>
            )}
            {!sBlocks.length ? (
              <div className="page-sub" style={{ padding: '6px 0' }}>No intervals yet.</div>
            ) : (viewBySchedule[s.id] || 'grid') === 'grid' ? (
              <ScheduleGrid blocks={sBlocks} claims={claims} today={today} scheduleId={s.id}
                canAssign={canAssign} meId={meId} profiles={profiles} audienceIds={audience.filter(a => a.schedule_id === s.id).map(a => a.profile_id)}
                onEdit={(b) => setEditBlock({ scheduleId: s.id, block: b })}
                onAdd={(dayISO, startHM, mins) => setEditBlock({ scheduleId: s.id, preset: { date: dayISO, start: startHM, end: addMinsHM(startHM, mins) } })}
                onDeleteDay={(dayISO) => deleteDay(s, dayISO)}
                onDeleteMany={(list) => deleteMany(s, list)}
                onChanged={(msg) => { load(true); flash(msg) }} />
            ) : !shownBlocks.length ? (
              <div className="page-sub" style={{ padding: '6px 0' }}>Nothing upcoming — every interval on this schedule is in the past.</div>
            ) : (
              // List view is grouped by day so a whole day can be removed in one go.
              [...new Set(shownBlocks.map(b => b.block_date))].sort().map(dayISO => {
                const dayBlocks = shownBlocks.filter(b => b.block_date === dayISO)
                const dayClaims = claims.filter(c => dayBlocks.some(b => b.id === c.shift_block_id)).length
                const daySpots = dayBlocks.reduce((sum, b) => sum + b.total_spots, 0)
                return (
                  <div key={dayISO} style={{ marginBottom: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 2px 6px', borderBottom: '1px solid var(--line)', marginBottom: 6 }}>
                      <div style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>
                        {new Date(dayISO + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
                        <span className="page-sub" style={{ fontWeight: 400, marginLeft: 8 }}>
                          {dayBlocks.length} interval{dayBlocks.length !== 1 ? 's' : ''} · {dayClaims}/{daySpots} claimed
                        </span>
                      </div>
                      {dayISO >= today ? (
                        <button className="btn btn-ghost" title={`Delete all ${dayBlocks.length} interval(s) on this day`}
                          style={{ fontSize: 12, padding: '5px 10px', color: 'var(--failed)' }}
                          onClick={() => deleteDay(s, dayISO)}>Delete day</button>
                      ) : (
                        <span className="page-sub" style={{ fontSize: 11.5 }}>past</span>
                      )}
                    </div>
                    {dayBlocks.map(b => {
                      const cl = claims.filter(c => c.shift_block_id === b.id)
                      return (
                        <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'var(--canvas)', borderRadius: 8, marginBottom: 6, fontSize: 13 }}>
                          <div style={{ flex: 1 }}>
                            <b>{formatTime(b.start_time)}–{formatTime(b.end_time)}</b>
                            {b.role ? ` · ${b.role}` : ''}
                            {' · '}{cl.length}/{b.total_spots} claimed
                          </div>
                          <button className="btn btn-ghost" style={{ fontSize: 12, padding: '5px 10px' }} onClick={() => setEditBlock({ scheduleId: s.id, block: b })}>Edit</button>
                          <button className="btn btn-ghost" style={{ fontSize: 12, padding: '5px 10px', color: 'var(--failed)' }} onClick={() => deleteBlock(b)}>Delete</button>
                        </div>
                      )
                    })}
                  </div>
                )
              })
            )}
          </div>
        )
          }

          return (
            <>
              {currentScheds.length === 0 && pastScheds.length > 0 && (
                <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 20 }}>
                  Nothing current. Every schedule here has finished — open the past ones below.
                </div></div>
              )}
              {currentScheds.map(card)}
              {pastScheds.length > 0 && (
                <div style={{ margin: '4px 0 14px' }}>
                  <button onClick={() => setShowPastScheds(v => !v)}
                    style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-soft)', fontSize: 13, fontWeight: 600, padding: '4px 0' }}>
                    {showPastScheds ? '▾ Hide' : '▸ Show'} {pastScheds.length} finished schedule{pastScheds.length !== 1 ? 's' : ''}
                  </button>
                </div>
              )}
              {showPastScheds && pastScheds.map(card)}
            </>
          )
        })()}
        </>
      )}

      {editSchedule && <ScheduleModal schedule={editSchedule} callTypes={callTypes} clients={clients} profiles={profiles} audience={audience}
        onClose={() => setEditSchedule(null)} onSaved={() => { setEditSchedule(null); load(); flash('Schedule saved') }} />}
      {editBlock && <BlockModal editBlock={editBlock} schedules={schedules} claims={claims} profiles={profiles}
        onDelete={(b) => { setEditBlock(null); deleteBlock(b) }}
        onClose={() => setEditBlock(null)} onSaved={() => { setEditBlock(null); load(); flash('Interval saved') }} />}
      {importFor && <ImportModal scheduleId={importFor}
        onClose={() => setImportFor(null)} onDone={(n) => { setImportFor(null); load(); flash(`Imported ${n} interval${n !== 1 ? 's' : ''}`) }} />}
      {copyFor && <CopyModal schedule={copyFor} schedules={schedules} blocks={blocks}
        onClose={() => setCopyFor(null)} onDone={(msg) => { setCopyFor(null); load(); flash(msg) }} />}
      {deleteFor && <DeleteIntervalsModal request={deleteFor} claims={claims} profiles={profiles}
        onClose={() => setDeleteFor(null)} onDone={(msg) => { setDeleteFor(null); load(); flash(msg) }} />}
      {deleteSchedFor && <DeleteScheduleModal schedule={deleteSchedFor}
        onClose={() => setDeleteSchedFor(null)} onDone={(msg) => { setDeleteSchedFor(null); load(); flash(msg) }} />}
      {vtoFor && <VtoModal schedule={vtoFor} live={liveVtoFor(vtoFor.id)} meId={meId} blocks={blocks} claims={claims}
        onClose={() => setVtoFor(null)} onDone={(msg) => { setVtoFor(null); load(); flash(msg) }} />}
    </div>
  )
}

// ---------- VTO (Voluntary Time Off) ----------
// Opening a window waives the 4-day Schedule Lock for the days it covers, so
// people can hand intervals back for any reason. Those hand-backs never touch
// attendance (the claim row disappears, so the day leaves sc_no_show_days
// entirely) and are unpaid (pay follows Five9 login hours, not scheduled hours).
function VtoModal({ schedule, live, meId, blocks, claims, onClose, onDone }) {
  const todayET = todayISO()
  const [from, setFrom] = useState(todayET)
  const [to, setTo] = useState(todayET)
  const [closesAt, setClosesAt] = useState(() => {
    const d = new Date(); d.setHours(23, 59, 0, 0); return isoToLocalInput(d.toISOString())
  })
  const [closeSeat, setCloseSeat] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // How much time is actually on the table, so nobody opens a window blind.
  const affected = blocks.filter(b => b.schedule_id === schedule.id && b.block_date >= from && b.block_date <= to)
  const affectedClaims = claims.filter(c => affected.some(b => b.id === c.shift_block_id))
  const people = new Set(affectedClaims.map(c => c.profile_id)).size
  const hours = affected.reduce((s, b) => {
    const n = affectedClaims.filter(c => c.shift_block_id === b.id).length
    const [sh, sm] = b.start_time.split(':').map(Number); const [eh, em] = b.end_time.split(':').map(Number)
    return s + n * ((eh * 60 + em) - (sh * 60 + sm)) / 60
  }, 0)

  async function open() {
    setBusy(true); setErr('')
    const { error } = await supabase.from('vto_windows').insert({
      label: schedule.title,
      schedule_id: schedule.id,
      covers_from: from, covers_to: to,
      closes_at: new Date(closesAt).toISOString(),
      close_seat: closeSeat,
      created_by: meId,
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onDone('VTO is open — agents can now hand back those intervals')
  }

  async function close() {
    setBusy(true); setErr('')
    const { error } = await supabase.from('vto_windows').update({ is_active: false }).eq('id', live.id)
    setBusy(false)
    if (error) { setErr(error.message); return }
    onDone('VTO closed — the 4-day schedule lock is back in force')
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'grid', placeItems: 'center', zIndex: 3000, padding: 20 }} onClick={onClose}>
      <div className="card" style={{ maxWidth: 520, width: '100%', maxHeight: '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <h3 style={{ marginTop: 0, marginBottom: 4 }}>Voluntary Time Off</h3>
        <p className="page-sub" style={{ marginTop: 0 }}>{schedule.title}</p>

        {live ? (
          <>
            <div className="card" style={{ borderColor: 'var(--passed)', padding: '12px 14px', marginBottom: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>🟢 VTO is open right now</div>
              <p className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>
                Covering {live.covers_from} through {live.covers_to}. Closes {new Date(live.closes_at).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' })} ET.
                {live.close_seat ? ' Seats nobody is left on are closed to 0 spots, so they are not backfilled.' : ' Freed seats stay open for others to claim.'}
              </p>
            </div>
            {err && <p style={{ color: 'var(--failed)', fontSize: 13 }}>{err}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn btn-ghost" onClick={onClose}>Done</button>
              <button className="btn btn-primary" disabled={busy} onClick={close} style={{ background: 'var(--failed)' }}>
                {busy ? 'Closing…' : 'Close VTO now'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="page-sub" style={{ fontSize: 13, marginTop: 10 }}>
              While this is open, anyone holding an interval on these days can release it for any reason — the 4-day
              schedule lock is waived. It <b>won't count against their attendance</b>, and it's <b>unpaid</b>.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, margin: '14px 0' }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>Covers days from
                <input type="date" value={from} min={todayET} onChange={e => setFrom(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)' }} />
              </label>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>through
                <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)' }} />
              </label>
            </div>
            <label style={{ fontSize: 12.5, fontWeight: 600, display: 'block' }}>Offer closes (ET)
              <input type="datetime-local" value={closesAt} onChange={e => setClosesAt(e.target.value)}
                style={{ width: '100%', marginTop: 4, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)' }} />
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, margin: '12px 0 4px' }}>
              <input type="checkbox" checked={closeSeat} onChange={e => setCloseSeat(e.target.checked)} style={{ marginTop: 2 }} />
              <span>Don't backfill — when nobody is left on an interval, close it to 0 spots instead of putting it back on the board.</span>
            </label>
            <p className="page-sub" style={{ fontSize: 12.5, marginTop: 12 }}>
              In range right now: <b>{affected.length}</b> interval{affected.length !== 1 ? 's' : ''} · <b>{people}</b> {people === 1 ? 'person' : 'people'} holding <b>{Math.round(hours * 10) / 10}</b> hour{hours === 1 ? '' : 's'}.
              That's the most that could be handed back.
            </p>
            {err && <p style={{ color: 'var(--failed)', fontSize: 13 }}>{err}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || to < from} onClick={open}>{busy ? 'Opening…' : 'Open VTO'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ---------- REVIEW QUEUE (admin time correction + approval) ----------
function ReviewQueue({ claims, blocks, profiles, meId, onDone }) {
  const items = claims
    .filter(c => c.status === 'pending_review' || (c.checked_in_at && !c.checked_out_at && isPastClaim(c, blocks)))
    .map(c => ({ claim: c, block: blocks.find(b => b.id === c.shift_block_id) }))
    .filter(x => x.block)
    .sort((a, b) => (a.block.block_date + a.block.start_time).localeCompare(b.block.block_date + b.block.start_time))

  if (!items.length) {
    return <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 30 }}>Nothing to review. Clean checkouts don't appear here.</div></div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="page-sub" style={{ marginTop: -4 }}>Intervals checked out well outside their scheduled time, or never checked out. Adjust the times if needed, then approve — approved intervals count toward payroll.</p>
      {items.map(({ claim, block }) => (
        <ReviewCard key={claim.id} claim={claim} block={block}
          person={profiles.find(p => p.id === claim.profile_id)} meId={meId} onDone={onDone} />
      ))}
    </div>
  )
}

function ReviewCard({ claim, block, person, meId, onDone }) {
  const neverOut = !claim.checked_out_at
  const [inVal, setInVal] = useState(isoToLocalInput(claim.checked_in_at))
  const [outVal, setOutVal] = useState(isoToLocalInput(claim.checked_out_at) || isoToLocalInput(`${block.block_date}T${block.end_time.slice(0, 5)}:00`))
  const [saving, setSaving] = useState(false)

  const worked = workedMins(localInputToISO(inVal), localInputToISO(outVal))

  async function approve() {
    setSaving(true)
    const { error } = await supabase.from('shift_claims').update({
      checked_in_at: localInputToISO(inVal),
      checked_out_at: localInputToISO(outVal),
      status: 'approved',
      reviewed_by: meId,
      reviewed_at: new Date().toISOString(),
    }).eq('id', claim.id)
    setSaving(false)
    onDone(error ? 'Error approving interval' : `Approved ${person?.full_name || 'interval'}`)
  }

  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{person?.full_name || 'Unknown'}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>
            {new Date(block.block_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
            {' · '}Scheduled {formatTime(block.start_time)}–{formatTime(block.end_time)}{block.role ? ` · ${block.role}` : ''}
          </div>
        </div>
        <span className="badge" style={{ background: 'var(--needed-bg)', color: 'var(--needed)', fontWeight: 600 }}>
          {neverOut ? 'Never checked out' : 'Out of window'}
        </span>
      </div>

      {claim.checkout_note && (
        <div style={{ fontSize: 13, background: 'var(--canvas)', borderRadius: 8, padding: '8px 10px', marginBottom: 12 }}>
          <span style={{ color: 'var(--ink-soft)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>Agent's note</span>
          <div style={{ marginTop: 2 }}>{claim.checkout_note}</div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)' }}>
          Check-in<br />
          <input type="datetime-local" value={inVal} onChange={e => setInVal(e.target.value)}
            style={{ marginTop: 4, fontSize: 13, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line)' }} />
        </label>
        <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)' }}>
          Check-out {neverOut && <span style={{ color: 'var(--needed)' }}>(set this)</span>}<br />
          <input type="datetime-local" value={outVal} onChange={e => setOutVal(e.target.value)}
            style={{ marginTop: 4, fontSize: 13, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line)' }} />
        </label>
        <div style={{ fontSize: 13 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-soft)', fontWeight: 600, textTransform: 'uppercase' }}>Worked</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--passed)' }}>{hrsMin(worked)}</div>
        </div>
        <button className="btn btn-primary" style={{ marginLeft: 'auto' }} disabled={saving || !inVal || !outVal} onClick={approve}>
          {saving ? 'Approving…' : 'Approve'}
        </button>
      </div>
    </div>
  )
}

// ---------- CALENDAR GRID VIEW ----------
// Days as columns, start times as rows, built from the schedule's own blocks.
// Cell color = coverage: green full, amber partial, red unfilled.
//  • Click an interval → edit it (the edit popup also has Delete).
//  • Click an empty slot (today or later) → new interval prefilled there.
//  • "Select" mode → click / shift-click / day header / time label to pick
//    many intervals, then change spots, change times, or delete them together.
//    Empty slots can be picked in the same way, then added as new intervals
//    in one go (same length and spots for each).
// Past days are read-only: the DB refuses to re-time, re-size or delete them.
function ScheduleGrid({ blocks: allBlocks, claims, onEdit, onAdd, onDeleteDay, onDeleteMany, onChanged, today, scheduleId, canAssign, meId, profiles = [], audienceIds = [] }) {
  const claimCount = (b) => claims.filter(c => c.shift_block_id === b.id).length

  // One week (Mon–Sun) at a time. Opens on this week, or the schedule's next
  // week with intervals, or (for a finished schedule) its last week.
  const [week, setWeek] = useState(() => {
    const t = today || todayISO()
    const dates = allBlocks.map(b => b.block_date).sort()
    const thisWk = weekStartISO(t)
    if (dates.some(d => weekStartISO(d) === thisWk)) return thisWk
    const next = dates.find(d => d >= t)
    return weekStartISO(next || dates[dates.length - 1] || t)
  })
  const [focusDay, setFocusDay] = useState(null)   // highlighted after "Go to date"
  const weekEnd = addDaysISO(week, 6)
  const blocks = allBlocks.filter(b => b.block_date >= week && b.block_date <= weekEnd)
  const weeksWithIntervals = [...new Set(allBlocks.map(b => weekStartISO(b.block_date)))].sort()
  const goDate = (iso) => { if (!iso) return; setWeek(weekStartISO(iso)); setFocusDay(iso) }
  const [selecting, setSelecting] = useState(false)
  const [sel, setSel] = useState(() => new Set())
  const [anchor, setAnchor] = useState(null)   // {d, t} index of the last plain click, for shift-click ranges
  const [busy, setBusy] = useState(false)
  const [bulkErr, setBulkErr] = useState('')
  const [setTo, setSetTo] = useState('')
  const [assignTo, setAssignTo] = useState('')
  // Bulk Assign shows when the schedule is set to "Managers assign" or "Both" (Schedule rules → How intervals get filled)
  const showAssign = !!canAssign && !!scheduleId && assignsOn(scheduleId)
  const assignPeople = (audienceIds.length ? profiles.filter(p => audienceIds.includes(p.id)) : profiles)
  const [tStart, setTStart] = useState('')
  const [tEnd, setTEnd] = useState('')
  // Empty slots picked in Select mode, keyed "YYYY-MM-DD|HH:MM".
  const [emptySel, setEmptySel] = useState(() => new Set())
  const [newSpots, setNewSpots] = useState('1')
  const [newLen, setNewLen] = useState('')

  // All 7 days of the week as columns (empty days can still be clicked to add),
  // and every start time the schedule uses as rows (startKeys, below), so the
  // grid keeps the same shape from week to week.
  const dayKeys = [0, 1, 2, 3, 4, 5, 6].map(i => addDaysISO(week, i))

  // index blocks by day+start for quick lookup
  const byCell = {}
  for (const b of blocks) byCell[b.block_date + '|' + b.start_time.slice(0, 5)] = b

  // Most common interval length on this schedule (minutes) — used to prefill
  // the end time when adding into an empty slot.
  const typicalMins = (() => {
    const counts = {}
    for (const b of allBlocks) { const m = toMins(b.end_time) - toMins(b.start_time); if (m > 0) counts[m] = (counts[m] || 0) + 1 }
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
    return best ? Number(best[0]) : 30
  })()

  // Short-interval schedules also get empty rows for all of 7:30 AM to 9 PM ET
  // (Becky 12/22), so times nobody has used yet can be clicked and filled.
  const startKeys = (() => {
    const keys = new Set(allBlocks.map(b => b.start_time.slice(0, 5)))
    if (keys.size && typicalMins <= 60) {
      let t = toMins([...keys].sort()[0])
      while (t - typicalMins >= 450) t -= typicalMins
      for (; t + typicalMins <= 1260; t += typicalMins) if (t >= 450) keys.add(addMinsHM('00:00', t))
    }
    return [...keys].sort()
  })()

  // Most common role on this schedule — new intervals added from empty slots get it.
  const typicalRole = (() => {
    const counts = {}
    for (const b of allBlocks) if (b.role) counts[b.role] = (counts[b.role] || 0) + 1
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
    return best ? best[0] : null
  })()

  const editable = (b) => b && (!today || b.block_date >= today)
  const openDay = (dk) => !today || dk >= today
  const emptyKeyFor = (dk, sk) => (!byCell[dk + '|' + sk] && openDay(dk)) ? dk + '|' + sk : null
  const selBlocks = allBlocks.filter(b => sel.has(b.id))
  const selOtherWeeks = selBlocks.filter(b => b.block_date < week || b.block_date > weekEnd).length

  // Drop selections that no longer exist after a reload.
  useEffect(() => {
    setSel(prev => {
      const ids = new Set(allBlocks.map(b => b.id))
      const next = new Set([...prev].filter(id => ids.has(id)))
      return next.size === prev.size ? prev : next
    })
    // An empty slot that now has an interval is no longer "empty".
    setEmptySel(prev => {
      const taken = new Set(allBlocks.map(b => b.block_date + '|' + b.start_time.slice(0, 5)))
      const next = new Set([...prev].filter(k => !taken.has(k)))
      return next.size === prev.size ? prev : next
    })
  }, [allBlocks])

  // Toggle intervals and empty slots together. If everything given is already
  // picked, unpick it all; otherwise pick it all (or force with forceOn).
  function toggleMany(list, forceOn, empties = []) {
    const ids = list.filter(editable).map(b => b.id)
    const keys = empties.filter(Boolean)
    if (!ids.length && !keys.length) return
    const allOn = ids.every(id => sel.has(id)) && keys.every(k => emptySel.has(k))
    const turnOn = forceOn ?? !allOn
    if (ids.length) setSel(prev => { const next = new Set(prev); ids.forEach(id => turnOn ? next.add(id) : next.delete(id)); return next })
    if (keys.length) setEmptySel(prev => { const next = new Set(prev); keys.forEach(k => turnOn ? next.add(k) : next.delete(k)); return next })
  }

  function clickCell(dIdx, tIdx, b, e) {
    if (!selecting) { if (b) onEdit(b); else if (onAdd && (!today || dayKeys[dIdx] >= today)) onAdd(dayKeys[dIdx], startKeys[tIdx], typicalMins); return }
    if (!b && !openDay(dayKeys[dIdx])) return
    if (e.shiftKey && anchor) {
      // Range = the same kind of cell you started on (intervals, or empty slots).
      const d0 = Math.min(anchor.d, dIdx), d1 = Math.max(anchor.d, dIdx)
      const t0 = Math.min(anchor.t, tIdx), t1 = Math.max(anchor.t, tIdx)
      const list = [], empties = []
      for (let d = d0; d <= d1; d++) for (let t = t0; t <= t1; t++) {
        const x = byCell[dayKeys[d] + '|' + startKeys[t]]
        if (x) list.push(x); else empties.push(emptyKeyFor(dayKeys[d], startKeys[t]))
      }
      if (anchor.empty) toggleMany([], true, empties); else toggleMany(list, true)
    } else {
      if (b) toggleMany([b]); else toggleMany([], undefined, [emptyKeyFor(dayKeys[dIdx], startKeys[tIdx])])
      setAnchor({ d: dIdx, t: tIdx, empty: !b })
    }
  }

  function exitSelect() { setSelecting(false); setSel(new Set()); setEmptySel(new Set()); setAnchor(null); setBulkErr('') }

  // Create one new interval per picked empty slot.
  async function addEmpties() {
    const n = parseInt(newSpots, 10)
    const mins = parseInt(newLen || typicalMins, 10)
    if (!n || n < 1) { setBulkErr('Enter spots for the new intervals (1 or more).'); return }
    if (!mins || mins < 5) { setBulkErr('Enter a length in minutes (5 or more).'); return }
    const payload = [...emptySel].sort().map(k => {
      const [d, t] = k.split('|')
      return { schedule_id: scheduleId, block_date: d, start_time: t, end_time: addMinsHM(t, mins), total_spots: n, role: typicalRole, notes: null }
    }).filter(r => r.end_time > r.start_time)
    if (!payload.length) { setBulkErr('Those slots would end after midnight — pick a shorter length.'); return }
    setBusy(true); setBulkErr('')
    const { error } = await supabase.from('shift_blocks').insert(payload)
    setBusy(false)
    if (error) { setBulkErr(`Couldn't add intervals: ${error.message}`); return }
    setEmptySel(new Set())
    onChanged(`Added ${payload.length} interval${payload.length !== 1 ? 's' : ''}`)
  }

  // Run one update per interval; report what was skipped and why.
  async function runBulk(makePayload, label) {
    setBusy(true); setBulkErr('')
    let ok = 0; const fails = []
    for (const b of selBlocks) {
      const payload = makePayload(b)
      if (!payload) continue
      const { error } = await supabase.from('shift_blocks').update(payload).eq('id', b.id)
      if (error) fails.push(`${fmtDate(b.block_date)} ${formatTime(b.start_time)}: ${error.message}`)
      else ok++
    }
    setBusy(false)
    if (fails.length) setBulkErr(`${fails.length} not changed — ${fails.slice(0, 3).join(' · ')}${fails.length > 3 ? ' …' : ''}`)
    onChanged(`${label} on ${ok} interval${ok !== 1 ? 's' : ''}`)
  }

  // Put one person on every selected interval. The database checks each one (full, overlap, weekly cap,
  // certification) and we report what was skipped and why.
  async function assignMany() {
    const person = profiles.find(p => p.id === assignTo)
    if (!person) { setBulkErr('Pick a person to assign.'); return }
    setBusy(true); setBulkErr('')
    let ok = 0; const fails = []; const done = []
    for (const b of [...selBlocks].sort((x, y) => (x.block_date + x.start_time).localeCompare(y.block_date + y.start_time))) {
      if (claims.some(c => c.shift_block_id === b.id && c.profile_id === person.id)) continue
      const { error } = await supabase.from('shift_claims').insert({ shift_block_id: b.id, profile_id: person.id, status: 'claimed' })
      if (error) fails.push(`${fmtDate(b.block_date)} ${formatTime(b.start_time)}: ${error.code === '23505' ? 'already on it' : error.message}`)
      else { ok++; done.push(b) }
    }
    if (done.length) {
      try {
        await supabase.from('schedule_activity_log').insert(done.map(b => ({ actor_id: meId, action: 'assigned', schedule_id: scheduleId, shift_block_id: b.id,
          block_label: `${formatTime(b.start_time)}–${formatTime(b.end_time)} on ${b.block_date}`, affected_profile_name: person.full_name })))
      } catch (e) { /* non-blocking */ }
      if (fillNotify(scheduleId)) try {
        await notifyIntervalAssigned({ recipientId: person.id, actorId: meId, actorName: profiles.find(p => p.id === meId)?.full_name || 'Your scheduler',
          when: done.length === 1 ? `${formatTime(done[0].start_time)}–${formatTime(done[0].end_time)} on ${done[0].block_date}` : `${done.length} intervals (${done[0].block_date} to ${done[done.length - 1].block_date})` })
      } catch (e) { /* non-blocking */ }
    }
    setBusy(false)
    if (fails.length) setBulkErr(`${fails.length} not assigned — ${fails.slice(0, 3).join(' · ')}${fails.length > 3 ? ' …' : ''}`)
    onChanged(`Assigned ${person.full_name} to ${ok} interval${ok !== 1 ? 's' : ''}`)
  }

  function bumpSpots(delta) {
    runBulk(b => {
      const next = Math.max(1, b.total_spots + delta, claimCount(b))
      return next === b.total_spots ? null : { total_spots: next }
    }, delta > 0 ? 'Added a spot' : 'Removed a spot')
  }
  function setSpots() {
    const n = parseInt(setTo, 10)
    if (!n || n < 1) { setBulkErr('Enter a number of spots (1 or more).'); return }
    const tooSmall = selBlocks.filter(b => claimCount(b) > n)
    if (tooSmall.length) { setBulkErr(`${tooSmall.length} selected interval(s) already have more than ${n} people claimed — pick a bigger number or unselect them.`); return }
    runBulk(b => b.total_spots === n ? null : { total_spots: n }, `Set ${n} spot${n !== 1 ? 's' : ''}`)
  }
  function setTimes() {
    if (!tStart || !tEnd) { setBulkErr('Pick a start and end time.'); return }
    if (tEnd <= tStart) { setBulkErr('End time must be after the start time.'); return }
    const claimed = selBlocks.filter(b => claimCount(b) > 0)
    if (claimed.length) { setBulkErr(`${claimed.length} selected interval(s) have people on them, and their times can't move. Unselect those (or remove the people first).`); return }
    runBulk(() => ({ start_time: tStart, end_time: tEnd }), `Changed times`)
  }

  const tone = (b) => {
    if (!b) return null
    const c = claimCount(b), t = b.total_spots
    if (c === 0) return { bg: 'var(--failed-bg)', bd: 'var(--failed)', fg: 'var(--failed)' }
    if (c < t) return { bg: 'var(--needed-bg)', bd: 'var(--needed)', fg: 'var(--needed)' }
    return { bg: 'var(--passed-bg)', bd: 'var(--passed)', fg: 'var(--passed)' }
  }

  const dayLabel = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const hourLabel = (hm) => { const [h, m] = hm.split(':').map(Number); const p = h >= 12 ? 'p' : 'a'; const h12 = h % 12 === 0 ? 12 : h % 12; return m === 0 ? `${h12}${p}` : `${h12}:${String(m).padStart(2, '0')}${p}` }
  const small = { fontSize: 12, padding: '5px 10px' }

  const wkLabel = `${new Date(week + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${new Date(weekEnd + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
  const wkIdx = weeksWithIntervals.indexOf(week)
  const prevWithIntervals = [...weeksWithIntervals].reverse().find(w => w < week)
  const nextWithIntervals = weeksWithIntervals.find(w => w > week)

  return (
    <div style={{ marginTop: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <button className="btn btn-ghost" style={small} onClick={() => { setWeek(addDaysISO(week, -7)); setFocusDay(null) }} title="Previous week">‹</button>
        <div style={{ fontSize: 14, fontWeight: 700, minWidth: 190, textAlign: 'center' }}>
          Week of {wkLabel}
          <div className="page-sub" style={{ fontSize: 11, fontWeight: 500 }}>
            {blocks.length} interval{blocks.length !== 1 ? 's' : ''}{wkIdx >= 0 ? ` · week ${wkIdx + 1} of ${weeksWithIntervals.length}` : ''}
          </div>
        </div>
        <button className="btn btn-ghost" style={small} onClick={() => { setWeek(addDaysISO(week, 7)); setFocusDay(null) }} title="Next week">›</button>
        <button className="btn btn-ghost" style={small} onClick={() => goDate(today || todayISO())}>This week</button>
        <label className="page-sub" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          Go to date
          <input type="date" value={focusDay || ''} onChange={e => goDate(e.target.value)}
            style={{ padding: '4px 6px', border: '1px solid var(--line)', borderRadius: 6 }} />
        </label>
        {!blocks.length && (prevWithIntervals || nextWithIntervals) && (
          <span className="page-sub" style={{ fontSize: 12 }}>
            No intervals this week —{' '}
            {prevWithIntervals && <a href="#" onClick={e => { e.preventDefault(); setWeek(prevWithIntervals) }}>previous week with intervals</a>}
            {prevWithIntervals && nextWithIntervals && ' · '}
            {nextWithIntervals && <a href="#" onClick={e => { e.preventDefault(); setWeek(nextWithIntervals) }}>next week with intervals</a>}
          </span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 10, fontSize: 12, color: 'var(--ink-soft)', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 11, height: 11, borderRadius: 3, background: 'var(--passed-bg)', border: '1px solid var(--passed)' }} />Full</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 11, height: 11, borderRadius: 3, background: 'var(--needed-bg)', border: '1px solid var(--needed)' }} />Partial</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 11, height: 11, borderRadius: 3, background: 'var(--failed-bg)', border: '1px solid var(--failed)' }} />Unfilled</span>
        <span style={{ marginLeft: 'auto' }}>
          {selecting
            ? <>Click intervals or empty slots to select · Shift-click for a range · Click a day or time to select it all</>
            : <>Click an interval to edit or delete · Click an empty slot to add one</>}
        </span>
        <button className={'btn ' + (selecting ? 'btn-primary' : 'btn-ghost')} style={small}
          onClick={() => selecting ? exitSelect() : setSelecting(true)}>
          {selecting ? 'Done selecting' : '☑ Select several'}
        </button>
      </div>

      {selecting && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '10px 12px', marginBottom: 10, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--canvas)', fontSize: 13 }}>
          <b style={{ marginRight: 4 }}>{sel.size} selected{selOtherWeeks ? ` (${selOtherWeeks} on other weeks)` : ''}</b>
          {emptySel.size > 0 && <>
            <span style={{ flexBasis: '100%', height: 0 }} />
            <b style={{ marginRight: 4, color: 'var(--accent, #0077B6)' }}>{emptySel.size} empty slot{emptySel.size !== 1 ? 's' : ''} picked</b>
            <span className="page-sub" style={{ marginLeft: 6 }} title="How many people each new interval needs">Spots</span>
            <input type="number" min="1" value={newSpots} onChange={e => setNewSpots(e.target.value)} style={{ width: 60, padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 6 }} />
            <span className="page-sub" style={{ marginLeft: 6 }} title="Length of each new interval, from its start time">Length (min)</span>
            <input type="number" min="5" step="5" value={newLen} placeholder={String(typicalMins)} onChange={e => setNewLen(e.target.value)} style={{ width: 70, padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 6 }} />
            <button className="btn btn-primary" style={small} disabled={busy} onClick={addEmpties}>+ Add {emptySel.size} interval{emptySel.size !== 1 ? 's' : ''}</button>
            <button className="btn btn-ghost" style={small} disabled={busy} onClick={() => setEmptySel(new Set())}>Clear slots</button>
            <span style={{ flexBasis: '100%', height: 0 }} />
          </>}
          {sel.size > 0 && <>
            <span className="page-sub" style={{ marginLeft: 6 }}>Spots</span>
            <button className="btn btn-ghost" style={small} disabled={busy} onClick={() => bumpSpots(-1)} title="One fewer spot on each (never below who's already claimed)">−1</button>
            <button className="btn btn-ghost" style={small} disabled={busy} onClick={() => bumpSpots(1)} title="One more spot on each">+1</button>
            <input type="number" min="1" value={setTo} onChange={e => setSetTo(e.target.value)} placeholder="Set to" style={{ width: 70, padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 6 }} />
            <button className="btn btn-ghost" style={small} disabled={busy || !setTo} onClick={setSpots}>Apply</button>
            <span className="page-sub" style={{ marginLeft: 10 }}>Times</span>
            <input type="time" value={tStart} onChange={e => setTStart(e.target.value)} style={{ padding: '4px 6px', border: '1px solid var(--line)', borderRadius: 6 }} />
            <span>–</span>
            <input type="time" value={tEnd} onChange={e => setTEnd(e.target.value)} style={{ padding: '4px 6px', border: '1px solid var(--line)', borderRadius: 6 }} />
            <button className="btn btn-ghost" style={small} disabled={busy || !tStart || !tEnd} onClick={setTimes}>Apply</button>
            <button className="btn btn-ghost" style={{ ...small, color: 'var(--failed)', marginLeft: 'auto' }} disabled={busy}
              onClick={() => onDeleteMany(selBlocks)}>🗑 Delete {sel.size}</button>
            {showAssign && <>
              <span style={{ flexBasis: '100%', height: 0 }} />
              <span className="page-sub" title={fillMode(scheduleId) === 'assign' ? 'This schedule is set to Managers assign' : 'This schedule is set to Both'}>Assign</span>
              <select value={assignTo} onChange={e => setAssignTo(e.target.value)} style={{ padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 6, minWidth: 200, font: 'inherit', fontSize: 13 }} aria-label="Person to assign">
                <option value="">Select a person…</option>
                {assignPeople.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
              <button className="btn btn-primary" style={small} disabled={busy || !assignTo} onClick={assignMany}>Assign to {sel.size} interval{sel.size !== 1 ? 's' : ''}</button>
              <span className="page-sub" style={{ fontSize: 12 }}>Checks spots, overlaps and the weekly cap on each one.</span>
            </>}
            <button className="btn btn-ghost" style={small} disabled={busy} onClick={() => setSel(new Set())}>Clear</button>
          </>}
          {sel.size === 0 && emptySel.size === 0 && <span className="page-sub">Pick intervals to change, or empty slots to add, in the grid below.</span>}
          {busy && <span className="page-sub">Saving…</span>}
          {bulkErr && <div style={{ flexBasis: '100%', color: 'var(--failed)', fontSize: 12.5 }}>{bulkErr}</div>}
        </div>
      )}

      {/* Own scroll box: the day header and the time column stay put while you scroll. */}
      <div style={{ overflow: 'auto', maxHeight: '68vh', border: '1px solid var(--line)', borderRadius: 8 }}>
      <table style={{ borderCollapse: 'separate', borderSpacing: 3, tableLayout: 'fixed', width: '100%', minWidth: 60 + 7 * 84, userSelect: selecting ? 'none' : undefined }}>
        <thead>
          <tr>
            <th style={{ width: 52, position: 'sticky', top: 0, left: 0, zIndex: 3, background: 'var(--surface)' }} />
            {dayKeys.map(dk => {
              const dayBlocks = blocks.filter(b => b.block_date === dk)
              const n = dayBlocks.length
              const past = today && dk < today
              return (
                <th key={dk} style={{ width: 84, fontSize: 11.5, fontWeight: 600, color: dk === focusDay ? 'var(--accent, #0077B6)' : 'var(--ink-soft)', padding: '6px 0 4px', textAlign: 'center',
                  position: 'sticky', top: 0, zIndex: 2, background: dk === focusDay ? 'var(--canvas)' : 'var(--surface)', borderBottom: '1px solid var(--line)' }}>
                  <div onClick={selecting && !past ? () => toggleMany(dayBlocks, undefined, startKeys.map(sk => emptyKeyFor(dk, sk))) : undefined}
                    title={selecting && !past ? 'Select every interval and empty slot on this day' : undefined}
                    style={{ cursor: selecting && !past ? 'pointer' : 'default', textDecoration: selecting && !past ? 'underline dotted' : 'none' }}>
                    {dayLabel(dk)}
                  </div>
                  {/* Past days are history — the DB refuses to delete them, so no button. */}
                  {!selecting && onDeleteDay && !past && n > 0 && (
                    <button onClick={() => onDeleteDay(dk)}
                      title={`Delete all ${n} interval${n !== 1 ? 's' : ''} on ${dayLabel(dk)}`}
                      aria-label={`Delete all intervals on ${dayLabel(dk)}`}
                      style={{ marginTop: 2, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--failed)', fontSize: 10.5, fontWeight: 600, padding: '1px 4px', lineHeight: 1.3, borderRadius: 4, whiteSpace: 'nowrap' }}>
                      🗑 Day
                    </button>
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {startKeys.map((sk, tIdx) => (
            <tr key={sk}>
              <td onClick={selecting ? () => toggleMany(blocks.filter(b => b.start_time.slice(0, 5) === sk), undefined, dayKeys.map(dk => emptyKeyFor(dk, sk))) : undefined}
                title={selecting ? 'Select this time on every day (intervals and empty slots)' : undefined}
                style={{ fontSize: 11, color: 'var(--ink-soft)', textAlign: 'right', paddingRight: 6, whiteSpace: 'nowrap', cursor: selecting ? 'pointer' : 'default', textDecoration: selecting ? 'underline dotted' : 'none',
                  position: 'sticky', left: 0, zIndex: 1, background: 'var(--surface)' }}>{hourLabel(sk)}</td>
              {dayKeys.map((dk, dIdx) => {
                const b = byCell[dk + '|' + sk]
                const past = today && dk < today
                if (!b) {
                  const canAdd = !selecting && onAdd && !past
                  const canPick = selecting && !past && !!scheduleId
                  const picked = canPick && emptySel.has(dk + '|' + sk)
                  if (picked) {
                    return <td key={dk} onClick={(e) => clickCell(dIdx, tIdx, null, e)}
                      title={`New interval on ${dayLabel(dk)} at ${hourLabel(sk)} · click to unpick`}
                      style={{ height: 34, borderRadius: 5, background: 'rgba(0,119,182,.08)', border: '2px dashed var(--accent, #0077B6)', color: 'var(--accent, #0077B6)', cursor: 'pointer', textAlign: 'center', fontSize: 11, fontWeight: 700, verticalAlign: 'middle' }}>
                      + new
                    </td>
                  }
                  return <td key={dk} onClick={(canAdd || canPick) ? (e) => clickCell(dIdx, tIdx, null, e) : undefined}
                    className={(canAdd || canPick) ? 'sb-empty-cell' : undefined}
                    title={canAdd ? `Add an interval on ${dayLabel(dk)} at ${hourLabel(sk)}` : canPick ? `Pick ${dayLabel(dk)} at ${hourLabel(sk)} to add an interval` : undefined}
                    style={{ height: 34, borderRadius: 5, background: dk === focusDay ? 'var(--needed-bg)' : 'var(--canvas)', opacity: .4, cursor: canAdd ? 'copy' : canPick ? 'pointer' : 'default', textAlign: 'center', fontSize: 14, color: 'var(--ink-soft)' }} />
                }
                const tn = tone(b)
                const isSel = sel.has(b.id)
                const lockedInSelect = selecting && !editable(b)
                return (
                  <td key={dk} onClick={(e) => clickCell(dIdx, tIdx, b, e)}
                    title={`${formatTime(b.start_time)}–${formatTime(b.end_time)}${b.role ? ' · ' + b.role : ''} · ${claimCount(b)}/${b.total_spots} claimed · ${lockedInSelect ? 'past — locked' : selecting ? 'click to select' : 'click to edit'}`}
                    style={{ height: 34, borderRadius: 5, background: tn.bg, border: (isSel ? '2px solid var(--accent, #0077B6)' : '1px solid ' + tn.bd),
                      boxShadow: isSel ? '0 0 0 2px rgba(0,119,182,.25)' : 'none', color: tn.fg, fontSize: 11, fontWeight: 600, textAlign: 'center',
                      cursor: lockedInSelect ? 'not-allowed' : 'pointer', opacity: lockedInSelect ? .5 : 1, verticalAlign: 'middle' }}>
                    {isSel ? '✓ ' : ''}{claimCount(b)}/{b.total_spots}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <style>{`.sb-empty-cell:hover{opacity:1 !important;outline:1px dashed var(--accent,#0077B6);} .sb-empty-cell:hover::after{content:'+';}`}</style>
    </div>
  )
}
function toMins(t) { const [h, m] = (t || '0:0').slice(0, 5).split(':').map(Number); return h * 60 + m }
function addMinsHM(hm, mins) { const t = Math.min(toMins(hm) + mins, 23 * 60 + 59); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` }

function DeleteIntervalsModal({ request, claims, profiles, onClose, onDone }) {
  const { title, subtitle, blockIds, doneMsg } = request
  const [plan, setPlan] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(true)
  const [ack, setAck] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const { data, error } = await supabase.rpc('admin_delete_intervals',
        { p_block_ids: blockIds, p_release_claims: false, p_dry_run: true })
      if (!alive) return
      if (error) setErr(error.message || String(error))
      else setPlan(data)
      setBusy(false)
    })()
    return () => { alive = false }
  }, [blockIds])

  const affected = plan?.claims_that_would_be_removed || 0
  const destructive = affected > 0
  const names = destructive
    ? [...new Set(claims.filter(c => blockIds.includes(c.shift_block_id))
        .map(c => profiles.find(p => p.id === c.profile_id)?.full_name || 'Unknown'))].sort()
    : []

  async function confirmDelete() {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('admin_delete_intervals',
      { p_block_ids: blockIds, p_release_claims: destructive, p_dry_run: false })
    if (error) { setErr(error.message || String(error)); setBusy(false); return }
    onDone(doneMsg)
  }

  return (
    <div className="modal-back open" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 700 }}>{title}</h3>
        <div className="page-sub" style={{ marginBottom: 14 }}>{subtitle}</div>

        {err && <div className="login-err" style={{ marginBottom: 12 }}>{err}</div>}

        {!err && !plan && <div className="page-sub" style={{ marginBottom: 14 }}>Checking what this would remove…</div>}

        {plan && (
          <div style={{
            border: `1px solid ${destructive ? 'var(--danger, #d33)' : 'var(--line)'}`,
            background: destructive ? 'rgba(211,51,51,0.06)' : 'var(--surface)',
            borderRadius: 8, padding: '12px 14px', marginBottom: 14, fontSize: 13.5, lineHeight: 1.5,
          }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>
              {destructive ? '⚠️ This will remove people from intervals' : 'Here’s what will happen'}
            </div>
            <div>{plan.summary}</div>
            <div style={{ marginTop: 6 }}>This cannot be undone.</div>
            {destructive && (
              <>
                <div style={{ marginTop: 8 }}>
                  <span style={{ fontWeight: 600 }}>Losing the spot:</span>{' '}
                  {names.slice(0, 12).join(', ')}{names.length > 12 ? `, +${names.length - 12} more` : ''}
                </div>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 10, cursor: 'pointer', fontWeight: 600 }}>
                  <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} style={{ marginTop: 3 }} />
                  <span>Yes — un-assign those {affected} claimed spot(s). I know those people lose the time.</span>
                </label>
              </>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={busy}>
            {err && !plan ? 'Close' : 'Cancel'}
          </button>
          {plan && (
            <button className="btn btn-primary" style={{ flex: 1, background: 'var(--danger, #d33)' }}
              onClick={confirmDelete} disabled={busy || (destructive && !ack)}>
              {busy ? 'Deleting…' : destructive ? 'Yes, delete anyway' : 'Delete'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------- DELETE A WHOLE SCHEDULE ----------
// Same shape as the interval delete, plus the type-the-name step the DB
// function itself enforces (`p_confirm_title` must match exactly).
function DeleteScheduleModal({ schedule, onClose, onDone }) {
  const [plan, setPlan] = useState(null)
  const [typed, setTyped] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const { data, error } = await supabase.rpc('admin_delete_schedule',
        { p_schedule_id: schedule.id, p_confirm_title: null, p_dry_run: true })
      if (!alive) return
      if (error) setErr(error.message || String(error))
      else setPlan(data)
      setBusy(false)
    })()
    return () => { alive = false }
  }, [schedule.id])

  const matches = !!plan && typed === plan.title

  async function confirmDelete() {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('admin_delete_schedule',
      { p_schedule_id: schedule.id, p_confirm_title: typed, p_dry_run: false })
    if (error) { setErr(error.message || String(error)); setBusy(false); return }
    onDone('Schedule deleted')
  }

  return (
    <div className="modal-back open" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 700 }}>Delete this schedule?</h3>
        <div className="page-sub" style={{ marginBottom: 14 }}>{schedule.title}</div>

        {err && <div className="login-err" style={{ marginBottom: 12 }}>{err}</div>}
        {!err && !plan && <div className="page-sub" style={{ marginBottom: 14 }}>Checking what this would remove…</div>}

        {plan && (
          <>
            <div style={{
              border: '1px solid var(--danger, #d33)', background: 'rgba(211,51,51,0.06)',
              borderRadius: 8, padding: '12px 14px', marginBottom: 14, fontSize: 13.5, lineHeight: 1.5,
            }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>⚠️ This deletes history too</div>
              <div>{plan.summary}</div>
            </div>
            <div className="field">
              <label>Type the schedule name exactly to confirm</label>
              <input value={typed} onChange={e => setTyped(e.target.value)} placeholder={plan.title} autoFocus />
              <div className="hint">{plan.title}</div>
            </div>
          </>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={busy}>
            {err && !plan ? 'Close' : 'Cancel'}
          </button>
          {plan && (
            <button className="btn btn-primary" style={{ flex: 1, background: 'var(--danger, #d33)' }}
              onClick={confirmDelete} disabled={busy || !matches}>
              {busy ? 'Deleting…' : 'Delete schedule'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------- SCHEDULE CREATE/EDIT ----------
function ScheduleModal({ schedule, callTypes, clients, profiles, audience, onClose, onSaved }) {
  const isNew = !schedule.id
  const [title, setTitle] = useState(schedule.title || '')
  const [weekStart, setWeekStart] = useState(schedule.week_start_date || nextWednesdayISO())
  const [status, setStatus] = useState(schedule.status || 'draft')
  const [callTypeId, setCallTypeId] = useState(schedule.call_type_id || (callTypes.filter(c => c.active !== false)[0]?.id || ''))
  const [clientId, setClientId] = useState(schedule.client_id || '')
  // Project (2026-11-04): each schedule can belong to one of its client's projects. Only shown
  // where the database supports it (projects have a client) — otherwise saving works as before.
  const [projectId, setProjectId] = useState(schedule.project_id || '')
  const [projects, setProjects] = useState(null)   // null = not supported here
  useEffect(() => {
    supabase.from('projects').select('id, name, client_id, deleted_at').order('name')
      .then(({ data, error }) => setProjects(error ? null : (data || []).filter(p => !p.deleted_at)))
  }, [])
  const clientProjects = (projects || []).filter(p => p.client_id === clientId)
  // 12/4: people added by an invited pool (via_pool) are shown, not picked by hand — Pools manages them
  const [picked, setPicked] = useState(() => new Set(audience.filter(a => a.schedule_id === schedule.id && !a.via_pool).map(a => a.profile_id)))
  const viaPool = useMemo(() => new Set(audience.filter(a => a.schedule_id === schedule.id && a.via_pool).map(a => a.profile_id)), [audience, schedule.id])
  const [audQ, setAudQ] = useState('')   // filter the audience people list
  // 12/9 (Brittney): pools are added here, on the schedule (only pools set up for schedules show)
  const [poolList, setPoolList] = useState([])
  const [poolOn, setPoolOn] = useState(new Set())
  const [poolWas, setPoolWas] = useState(new Set())
  useEffect(() => {
    supabase.from('pools').select('id, name, uses, archived_at').is('archived_at', null).order('name').then(({ data }) => setPoolList((data || []).filter(p => (p.uses || []).includes('schedules'))))
    if (schedule.id) supabase.from('schedule_pools').select('pool_id').eq('schedule_id', schedule.id).then(({ data }) => { const ids = new Set((data || []).map(r => r.pool_id)); setPoolOn(ids); setPoolWas(new Set(ids)) })
  }, [schedule.id])
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  function togglePerson(id) {
    setPicked(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  }

  async function save() {
    if (!title.trim()) { setErr('Add a title.'); return }
    if (!callTypeId) { setErr('Pick a call type.'); return }
    setSaving(true); setErr('')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      const payload = { title: title.trim(), week_start_date: weekStart, status, call_type_id: callTypeId, client_id: clientId || null,
        ...(projects ? { project_id: clientProjects.some(p => p.id === projectId) ? projectId : null } : {}) }
      let scheduleId = schedule.id
      if (isNew) {
        payload.created_by = user?.id ?? null
        const { data, error } = await supabase.from('schedules').insert(payload).select().single()
        if (error) throw error
        scheduleId = data.id
      } else {
        const { error } = await supabase.from('schedules').update(payload).eq('id', schedule.id)
        if (error) throw error
      }
      // Sync audience: remove the hand-picked rows then add picked (rows added by pools stay — Pools manages them)
      await supabase.from('schedule_audience').delete().eq('schedule_id', scheduleId).is('via_pool', null)
      if (picked.size) {
        const rows = [...picked].map(pid => ({ schedule_id: scheduleId, profile_id: pid, via_pool: null }))
        const { error: ae } = await supabase.from('schedule_audience').upsert(rows, { onConflict: 'schedule_id,profile_id' })
        if (ae) throw ae
      }
      // pools added / taken off on this schedule
      for (const pid of poolOn) if (!poolWas.has(pid)) { const { error: pe } = await supabase.rpc('schedule_pool_set', { p_schedule: scheduleId, p_pool: pid, p_on: true }); if (pe) throw pe }
      for (const pid of poolWas) if (!poolOn.has(pid)) { const { error: pe } = await supabase.rpc('schedule_pool_set', { p_schedule: scheduleId, p_pool: pid, p_on: false }); if (pe) throw pe }
      await supabase.rpc('schedule_pool_resync', { p_schedule: scheduleId })
      onSaved()
    } catch (e) { setErr(e.message); setSaving(false) }
  }

  const activeCallTypes = callTypes.filter(c => c.active !== false)

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal">
        <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>{isNew ? 'New schedule' : 'Edit schedule'}</h3>
        <p className="page-sub" style={{ marginBottom: 18 }}>Set the details, then choose who can see and claim it.</p>
        {err && <div className="login-err" style={{ marginBottom: 14 }}>{err}</div>}

        <div className="field"><label>Title</label>
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Week of July 7" autoFocus /></div>
        <div className="field"><label>Week start date</label>
          <input type="date" value={weekStart} onChange={e => setWeekStart(e.target.value)} /></div>
        <div className="field"><label>Status</label>
          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="draft">Draft (not visible to agents)</option>
            <option value="published">Published (visible per audience + release time)</option>
            <option value="archived">Archived</option>
          </select></div>
        <div className="field"><label>Client</label>
          <select value={clientId} onChange={e => { setClientId(e.target.value); setProjectId('') }}>
            <option value="">— Select client —</option>
            {clients.map(cl => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
          </select>
        </div>
        {projects && clientId && (
          <div className="field"><label>Project</label>
            <select value={projectId} onChange={e => setProjectId(e.target.value)}>
              <option value="">— No specific project —</option>
              {clientProjects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {clientProjects.length === 0 && <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 4 }}>This client has no projects yet — add them on the Clients page.</div>}
          </div>
        )}
        <div className="field"><label>Position</label>
          <select value={callTypeId} onChange={e => setCallTypeId(e.target.value)}>
            {activeCallTypes.length ? activeCallTypes.map(ct => <option key={ct.id} value={ct.id}>{ct.name}</option>)
              : <option value="">No positions — create one first</option>}
          </select>
          <div className="hint">Only people certified for this position (where a certification requires it) can claim.</div>
        </div>

        <div className="field">
          <label>Audience <span style={{ fontWeight: 400 }}>(who can see this schedule)</span></label>
          <input value={audQ} onChange={e => setAudQ(e.target.value)} placeholder="Search people…"
            style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13.5, marginBottom: 6, background: 'var(--surface)', color: 'var(--ink)', outline: 'none', boxSizing: 'border-box' }} />
          <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 8, maxHeight: 220, overflow: 'auto' }}>
            {profiles.filter(p => (p.full_name || '').toLowerCase().includes(audQ.trim().toLowerCase())).map(p => (
              <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 8px', borderRadius: 6, cursor: 'pointer', background: picked.has(p.id) ? 'var(--accent-bg)' : 'transparent' }}>
                <input type="checkbox" checked={picked.has(p.id)} onChange={() => togglePerson(p.id)} />
                <span style={{ fontSize: 13.5, fontWeight: 500 }}>{p.full_name}</span>
              </label>
            ))}
          </div>
          <div className="hint">{picked.size} selected{viaPool.size ? ` · plus ${[...viaPool].filter(id => !picked.has(id)).length} from pools` : ''}. Only these people (plus admins) will see it.</div>
        </div>

        <div className="field">
          <label>Pools <span style={{ fontWeight: 400 }}>(everyone in the pool can see and pick up shifts)</span></label>
          {poolList.length === 0 ? <div className="hint">No pools are set up for schedules yet. Turn on "Schedules" for a pool under Access &amp; Permissions → Pools.</div> : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {poolList.map(p => (
                <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '6px 12px', border: '1px solid var(--line)', borderRadius: 999, fontSize: 13.5, cursor: 'pointer', background: poolOn.has(p.id) ? 'var(--accent-bg)' : 'transparent' }}>
                  <input type="checkbox" checked={poolOn.has(p.id)} onChange={() => setPoolOn(prev => { const n = new Set(prev); n.has(p.id) ? n.delete(p.id) : n.add(p.id); return n })} />{p.name}
                </label>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save schedule'}</button>
        </div>
      </div>
    </div>
  )
}

// ---------- INTERVAL (BLOCK) CREATE/EDIT ----------
function BlockModal({ editBlock, schedules, claims = [], profiles = [], onDelete, onClose, onSaved }) {
  const b = editBlock.block
  const preset = editBlock.preset || {}
  const isNew = !b
  const sched = schedules.find(s => s.id === editBlock.scheduleId)
  const [date, setDate] = useState(b?.block_date || preset.date || sched?.week_start_date || '')
  const [role, setRole] = useState(b?.role || '')
  const [start, setStart] = useState(b?.start_time?.slice(0, 5) || preset.start || '')
  const [end, setEnd] = useState(b?.end_time?.slice(0, 5) || preset.end || '')
  // Who's on this interval — shown so you know before you change or delete it.
  const onIt = b ? claims.filter(c => c.shift_block_id === b.id) : []
  const onItNames = onIt.map(c => profiles.find(p => p.id === c.profile_id)?.full_name || 'Unknown').sort()
  const isPast = b && b.block_date < todayISO()
  const [spots, setSpots] = useState(b?.total_spots || 1)
  const [notes, setNotes] = useState(b?.notes || '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  async function save() {
    if (!date || !start || !end || !spots || spots < 1) { setErr('Fill in date, times, and spots.'); return }
    // End must be after start (HH:MM strings compare correctly). Intervals are
    // same-day, so an end at/before the start is a typo (e.g. 4:00 for 16:00)
    // that would otherwise silently count as 0 hours.
    if (end <= start) { setErr('End time must be after the start time.'); return }
    if (b && parseInt(spots, 10) < onIt.length) { setErr(`${onIt.length} people are already on this interval — spots can't go below ${onIt.length}.`); return }
    setSaving(true); setErr('')
    try {
      const payload = {
        schedule_id: editBlock.scheduleId, block_date: date, start_time: start, end_time: end,
        role: role.trim() || null, total_spots: parseInt(spots, 10), notes: notes.trim() || null,
      }
      if (isNew) {
        const { error } = await supabase.from('shift_blocks').insert(payload); if (error) throw error
      } else {
        const { error } = await supabase.from('shift_blocks').update(payload).eq('id', b.id); if (error) throw error
      }
      onSaved()
    } catch (e) { setErr(e.message); setSaving(false) }
  }

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal">
        <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>{isNew ? 'New interval' : 'Edit interval'}</h3>
        <p className="page-sub" style={{ marginBottom: onIt.length ? 8 : 18 }}>{sched?.title}</p>
        {onIt.length > 0 && (
          <p className="page-sub" style={{ marginBottom: 16, fontSize: 12.5 }}>
            <b>On this interval ({onIt.length}):</b> {onItNames.join(', ')}. Its date and time are locked while people are on it.
          </p>
        )}
        {err && <div className="login-err" style={{ marginBottom: 14 }}>{err}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field"><label>Date</label><input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
          <div className="field"><label>Role <span style={{ fontWeight: 400 }}>(optional)</span></label><input value={role} onChange={e => setRole(e.target.value)} placeholder="e.g. CSR, QA" /></div>
          <div className="field"><label>Start time</label><input type="time" value={start} onChange={e => setStart(e.target.value)} /></div>
          <div className="field"><label>End time</label><input type="time" value={end} onChange={e => setEnd(e.target.value)} /></div>
        </div>
        <div className="field"><label>Total spots available</label><input type="number" min="1" value={spots} onChange={e => setSpots(e.target.value)} style={{ width: 120 }} /></div>
        <div className="field"><label>Notes <span style={{ fontWeight: 400 }}>(optional)</span></label><input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Anything agents should know" /></div>
        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          {!isNew && onDelete && !isPast && (
            <button className="btn btn-ghost" style={{ color: 'var(--failed)', marginRight: 'auto' }} onClick={() => onDelete(b)} disabled={saving}>🗑 Delete</button>
          )}
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save interval'}</button>
        </div>
      </div>
    </div>
  )
}

// ---------- CSV IMPORT ----------
function normalizeDate(raw) {
  if (!raw) return null
  let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  return null
}
function normalizeTime(raw) {
  if (!raw) return null; raw = raw.trim()
  let m = raw.match(/^(\d{1,2}):(\d{2})$/)
  if (m) { const h = +m[1], min = +m[2]; if (h >= 0 && h < 24 && min >= 0 && min < 60) return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`; return null }
  m = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM|am|pm)$/)
  if (m) { let h = +m[1]; const min = +m[2]; const p = m[3].toUpperCase(); if (h < 1 || h > 12 || min < 0 || min > 59) return null; if (p === 'AM') h = h === 12 ? 0 : h; else h = h === 12 ? 12 : h + 12; return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` }
  return null
}
function parseCSVLine(line) {
  const out = []; let cur = ''; let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') q = false; else cur += ch }
    else { if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = '' } else cur += ch }
  }
  out.push(cur); return out.map(s => s.trim())
}

// Parse a whole CSV document into rows of fields. Correctly handles quoted
// fields that contain commas and newlines (e.g. multi-line Notes), which a
// naive line-by-line split would break apart into bogus rows.
function parseCSV(text) {
  const rows = []; let row = []; let cur = ''; let q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], next = text[i + 1]
    if (q) {
      if (ch === '"' && next === '"') { cur += '"'; i++ }
      else if (ch === '"') { q = false }
      else { cur += ch }
    } else {
      if (ch === '"') { q = true }
      else if (ch === ',') { row.push(cur); cur = '' }
      else if (ch === '\r') { /* ignore, handled by \n */ }
      else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = '' }
      else { cur += ch }
    }
  }
  // last field / row (if the file doesn't end in a newline)
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  // trim fields, drop fully-empty rows
  return rows.map(r => r.map(s => s.trim())).filter(r => r.some(f => f !== ''))
}

function ImportModal({ scheduleId, onClose, onDone }) {
  const [rows, setRows] = useState([])
  const [errors, setErrors] = useState([])
  const [fileName, setFileName] = useState('')
  const [saving, setSaving] = useState(false)

  function onFile(e) {
    const file = e.target.files[0]; if (!file) return
    setFileName(file.name)
    const reader = new FileReader()
    reader.onload = ev => parse(ev.target.result)
    reader.readAsText(file)
  }
  function parse(text) {
    const all = parseCSV(text)
    if (all.length < 2) { setErrors(['File looks empty — needs a header row plus data.']); setRows([]); return }
    const header = all[0].map(h => h.toLowerCase())
    const di = header.findIndex(h => h.includes('date'))
    const si = header.findIndex(h => h.includes('start'))
    const ei = header.findIndex(h => h.includes('end'))
    const spi = header.findIndex(h => h.includes('spot'))
    const ri = header.findIndex(h => h.includes('role'))
    const ni = header.findIndex(h => h.includes('note'))
    if (di < 0 || si < 0 || ei < 0 || spi < 0) { setErrors(['Missing required columns: Date, Start Time, End Time, Spots.']); setRows([]); return }
    const good = []; const bad = []
    for (let i = 1; i < all.length; i++) {
      const c = all[i]; const rn = i + 1
      // skip rows with no date at all (blank separator rows)
      if (!(c[di] || '').trim()) continue
      const date = normalizeDate(c[di] || ''), start = normalizeTime(c[si] || ''), end = normalizeTime(c[ei] || ''), spots = parseInt(c[spi], 10)
      const re = []
      if (!date) re.push(`row ${rn}: bad date "${c[di]}"`)
      if (!start) re.push(`row ${rn}: bad start "${c[si]}"`)
      if (!end) re.push(`row ${rn}: bad end "${c[ei]}"`)
      if (!spots || spots < 1) re.push(`row ${rn}: spots must be ≥ 1`)
      if (start && end && end <= start) re.push(`row ${rn}: end "${c[ei]}" must be after start "${c[si]}"`)
      if (re.length) bad.push(...re)
      else good.push({ date, start, end, spots, role: (ri > -1 ? c[ri] : '') || null, notes: (ni > -1 ? c[ni] : '') || null })
    }
    setRows(good); setErrors(bad)
  }
  function template() {
    const csv = 'Date,Start Time,End Time,Spots,Role,Notes\r\n2026-07-08,09:00,12:00,2,CSR,Morning queue'
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob); const a = document.createElement('a')
    a.href = url; a.download = 'interval-import-template.csv'; document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }
  async function doImport() {
    if (!rows.length) return
    setSaving(true)
    const payload = rows.map(r => ({ schedule_id: scheduleId, block_date: r.date, start_time: r.start, end_time: r.end, total_spots: r.spots, role: r.role, notes: r.notes }))
    const { error } = await supabase.from('shift_blocks').insert(payload)
    setSaving(false)
    if (error) { setErrors([`Import failed: ${error.message}`]); return }
    onDone(rows.length)
  }

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal" style={{ width: 560 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>Import intervals from CSV</h3>
        <p className="page-sub" style={{ marginBottom: 16 }}>Columns: Date, Start Time, End Time, Spots, Role, Notes. Date YYYY-MM-DD; time HH:MM or H:MM AM/PM.</p>
        <button className="btn btn-ghost" style={{ marginBottom: 14 }} onClick={template}>↓ Download template</button>
        <div className="field">
          <label>Choose CSV file</label>
          <input type="file" accept=".csv" onChange={onFile} />
          {fileName && <div className="hint">{fileName}</div>}
        </div>
        {errors.length > 0 && <div style={{ background: 'var(--failed-bg)', color: 'var(--failed)', borderRadius: 8, padding: '10px 12px', fontSize: 12, marginBottom: 12, maxHeight: 120, overflow: 'auto' }}>{errors.map((e, i) => <div key={i}>{e}</div>)}</div>}
        {rows.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>{rows.length} interval{rows.length !== 1 ? 's' : ''} ready ({rows.reduce((s, r) => s + r.spots, 0)} spots)</div>
            <div style={{ maxHeight: 200, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 8, fontSize: 12 }}>
              {rows.map((r, i) => (
                <div key={i} style={{ display: 'flex', gap: 10, padding: '6px 10px', borderBottom: '1px solid var(--line-soft)' }}>
                  <span style={{ width: 90 }}>{r.date}</span><span>{formatTime(r.start)}–{formatTime(r.end)}</span>
                  <span>· {r.spots} spot{r.spots !== 1 ? 's' : ''}</span>{r.role && <span>· {r.role}</span>}
                </div>
              ))}
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={doImport} disabled={saving || !rows.length}>{saving ? 'Importing…' : `Import ${rows.length || ''} interval${rows.length !== 1 ? 's' : ''}`}</button>
        </div>
      </div>
    </div>
  )
}

// ---------- COPY DAY / COPY WEEK ----------
function fmtDate(iso) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}
function addDaysISO(iso, days) {
  const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

// Monday that starts the week containing `iso`.
function weekStartISO(iso) {
  const d = new Date(iso + 'T00:00:00')
  const dow = (d.getDay() + 6) % 7 // Mon=0 … Sun=6
  d.setDate(d.getDate() - dow)
  return d.toISOString().slice(0, 10)
}
// Today in Eastern, as YYYY-MM-DD. en-CA formats as ISO, so this is a direct
// read of the ET calendar date — no round-trip through UTC. (The old version
// went through toISOString(), which rolled over to tomorrow after 8pm ET.)
function todayISO() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
}

// ============================================================
// COPY INTERVALS — preview-then-confirm.
//
// 2026-08-14: rewritten after a "Copy the week" click copied EVERY
// interval in the schedule (not the selected week) and, with Replace on,
// bulk-deleted 8 weeks of intervals — wiping people's claims, including
// weeks already in the past.
//
// Now: you pick ONE source week, the copy runs through the
// copy_schedule_week / copy_schedule_day database functions (which cap
// the blast radius to a single week/day and refuse past targets), and
// nothing is written until you have seen an exact preview of what will
// be created and destroyed and confirmed it.
// ============================================================
function CopyModal({ schedule, schedules, blocks, onClose, onDone }) {
  const [mode, setMode] = useState('week') // 'day' | 'week'
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const [plan, setPlan] = useState(null)      // dry-run result from the DB
  const [ack, setAck] = useState(false)       // "yes, remove those claims"

  const myBlocks = blocks.filter(b => b.schedule_id === schedule.id)
  const days = [...new Set(myBlocks.map(b => b.block_date))].sort()
  const weeks = [...new Set(myBlocks.map(b => weekStartISO(b.block_date)))].sort()

  const [srcDay, setSrcDay] = useState(days[0] || '')
  const [tgtDay, setTgtDay] = useState('')
  const [srcWeek, setSrcWeek] = useState(weeks[weeks.length - 1] || '')
  const [tgtScheduleId, setTgtScheduleId] = useState(schedule.id)
  const [tgtWeek, setTgtWeek] = useState('')
  const [replace, setReplace] = useState(false)

  // Any change to the inputs invalidates the preview — you can never
  // confirm a plan that doesn't match what's on screen.
  function change(setter) {
    return v => { setPlan(null); setAck(false); setErr(''); setter(v) }
  }

  const srcCount = mode === 'day'
    ? myBlocks.filter(b => b.block_date === srcDay).length
    : myBlocks.filter(b => weekStartISO(b.block_date) === srcWeek).length

  async function run(dryRun) {
    setErr('')
    setSaving(true)
    try {
      const args = mode === 'day'
        ? {
            p_source_schedule_id: schedule.id, p_source_day: srcDay,
            p_target_schedule_id: schedule.id, p_target_day: tgtDay,
            p_replace: replace, p_release_claims: ack, p_dry_run: dryRun,
          }
        : {
            p_source_schedule_id: schedule.id, p_source_week_start: srcWeek,
            p_target_schedule_id: tgtScheduleId, p_target_week_start: tgtWeek,
            p_replace: replace, p_release_claims: ack, p_dry_run: dryRun,
          }
      const fn = mode === 'day' ? 'copy_schedule_day' : 'copy_schedule_week'
      const { data, error } = await supabase.rpc(fn, args)
      if (error) throw error
      if (dryRun) {
        setPlan(data)
      } else {
        onDone(
          `Created ${data.created} interval(s)` +
          (data.deleted ? `, deleted ${data.deleted}` : '') +
          (data.claims_removed ? `, removed ${data.claims_removed} claimed spot(s)` : '')
        )
      }
    } catch (e) {
      setErr(e.message || String(e))
      setSaving(false)
      return
    }
    setSaving(false)
  }

  const ready = mode === 'day' ? (srcDay && tgtDay) : (srcWeek && tgtWeek)
  const destructive = !!(plan && plan.claims_that_would_be_removed > 0)
  const canConfirm = plan && (!destructive || ack)

  return (
    <div className="modal-back open" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 700 }}>Copy intervals</h3>
        <div className="page-sub" style={{ marginBottom: 14 }}>
          From <b>{schedule.title}</b>. Copies time slots only — claims are never copied, so everything lands open.
          You'll see exactly what will change before anything is saved.
        </div>

        <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', marginBottom: 16 }}>
          {['week', 'day'].map(m => (
            <button key={m} className="btn"
              style={{ flex: 1, borderRadius: 0, background: mode === m ? 'var(--accent)' : 'var(--surface)', color: mode === m ? '#fff' : 'var(--ink-soft)' }}
              onClick={() => { setMode(m); setPlan(null); setAck(false); setErr('') }}>
              {m === 'week' ? 'Copy one week' : 'Copy one day'}
            </button>
          ))}
        </div>

        {err && <div className="login-err" style={{ marginBottom: 12 }}>{err}</div>}

        {mode === 'week' ? (
          weeks.length === 0 ? <div className="page-sub">This schedule has no intervals yet.</div> : (
            <>
              <div className="field">
                <label>Copy the week of (source)</label>
                <select value={srcWeek} onChange={e => change(setSrcWeek)(e.target.value)}>
                  {weeks.map(w => (
                    <option key={w} value={w}>
                      {fmtDate(w)} — {myBlocks.filter(b => weekStartISO(b.block_date) === w).length} interval(s)
                    </option>
                  ))}
                </select>
                <div className="hint">Only this one week is copied — never the whole schedule.</div>
              </div>
              <div className="field">
                <label>Into schedule</label>
                <select value={tgtScheduleId} onChange={e => change(setTgtScheduleId)(e.target.value)}>
                  <option value={schedule.id}>{schedule.title} (same schedule)</option>
                  {schedules.filter(s => s.id !== schedule.id).map(s => (
                    <option key={s.id} value={s.id}>{s.title}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Target week starts (Monday)</label>
                <input type="date" min={todayISO()} value={tgtWeek}
                  onChange={e => change(setTgtWeek)(e.target.value ? weekStartISO(e.target.value) : '')} />
                <div className="hint">
                  {tgtWeek ? `Week of ${fmtDate(tgtWeek)} — ${fmtDate(tgtWeek)} through ${fmtDate(addDaysISO(tgtWeek, 6))}.` : 'Pick any date in the target week; it snaps to that Monday.'}
                  {' '}Past weeks are refused.
                </div>
              </div>
            </>
          )
        ) : (
          days.length === 0 ? <div className="page-sub">This schedule has no intervals yet.</div> : (
            <>
              <div className="field">
                <label>Copy from (source day)</label>
                <select value={srcDay} onChange={e => change(setSrcDay)(e.target.value)}>
                  {days.map(d => <option key={d} value={d}>{fmtDate(d)} — {myBlocks.filter(b => b.block_date === d).length} interval(s)</option>)}
                </select>
              </div>
              <div className="field">
                <label>Copy to (target day)</label>
                <input type="date" min={todayISO()} value={tgtDay} onChange={e => change(setTgtDay)(e.target.value)} />
                <div className="hint">Past days are refused.</div>
              </div>
            </>
          )
        )}

        {ready && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, margin: '4px 0 12px', cursor: 'pointer' }}>
            <input type="checkbox" checked={replace} onChange={e => change(setReplace)(e.target.checked)} />
            Replace what's already there (deletes existing intervals first)
          </label>
        )}

        {plan && (
          <div style={{
            border: `1px solid ${destructive ? 'var(--danger, #d33)' : 'var(--line)'}`,
            background: destructive ? 'rgba(211,51,51,0.06)' : 'var(--surface)',
            borderRadius: 8, padding: '12px 14px', marginBottom: 14, fontSize: 13.5, lineHeight: 1.5,
          }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>
              {destructive ? '⚠️ This will remove people from intervals' : 'Here’s what will happen'}
            </div>
            <div>{plan.summary}</div>
            {destructive && (
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 10, cursor: 'pointer', fontWeight: 600 }}>
                <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} style={{ marginTop: 3 }} />
                <span>Yes — un-assign those {plan.claims_that_would_be_removed} claimed spot(s). I know those people lose the interval.</span>
              </label>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={saving}>Cancel</button>
          {!plan ? (
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => run(true)} disabled={saving || !ready || !srcCount}>
              {saving ? 'Checking…' : 'Preview changes'}
            </button>
          ) : (
            <button className="btn btn-primary" style={{ flex: 1, background: destructive ? 'var(--danger, #d33)' : undefined }}
              onClick={() => run(false)} disabled={saving || !canConfirm}>
              {saving ? 'Saving…' : destructive ? 'Yes, do it' : 'Confirm copy'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
