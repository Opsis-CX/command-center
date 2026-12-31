import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import QuarterGoals from './QuarterGoals'

// ============================================================
// TEAM GOALS (Becky, 12/28/2026) — one page for every goal in the 2027 plan.
//   • Each owner reports last week's numbers by Tuesday noon ET. Corinne opens this page to run the 1 PM sync.
//   • Goals with an auto_key are filled in by public.team_goals_autofill() (cron, Monday and Tuesday mornings).
//   • A missed goal needs what's changing and the date it will be fixed (checked in team_goal_save).
//   • Two misses in a row: meet with Corinne. Three: a plan goes to Becky. (From the plan.)
// ============================================================

const FIRST_SCORED_WEEK = '2027-01-04'   // goals start January 4; earlier weeks are practice
const FIRST_WEEK = '2026-12-21'
const HISTORY_WEEKS = 8

const pad = (n) => String(n).padStart(2, '0')
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const etNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d) }
const lastFinishedWeek = () => { const n = etNow(); n.setDate(n.getDate() - ((n.getDay() + 6) % 7) - 7); return iso(n) }
const short = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
// Monthly goals are reported at the first sync of the month (that sync is the Tuesday 8 days after the week's Monday).
const isMonthlyWeek = (week) => Number(addDays(week, 8).slice(8)) <= 7
const fmt = (g, v) => v == null ? '' : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}${g.unit || ''}`

const LOOK = {
  hit: ['Hit', 'var(--passed)', 'var(--passed-bg)'],
  missed: ['Missed', 'var(--failed)', 'var(--failed-bg)'],
  na: ['Nothing to report', 'var(--ink-soft)', 'var(--needed-bg)'],
  progress: ['In progress', 'var(--accent)', 'var(--accent-bg)'],
  open: ['Not reported', 'var(--ink-soft)', 'transparent'],
}
function Pill({ status }) {
  const [text, color, bg] = LOOK[status] || LOOK.open
  return <span style={{ fontSize: 11.5, fontWeight: 700, color, background: bg, border: status === 'open' ? '1px dashed var(--line)' : '1px solid transparent', borderRadius: 999, padding: '2px 10px', whiteSpace: 'nowrap' }}>{text}</span>
}

const field = { border: '1px solid var(--line)', borderRadius: 8, padding: '7px 9px', fontSize: 13, fontFamily: 'inherit', background: 'var(--canvas)', color: 'var(--ink)' }
const lbl = { fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)', display: 'block', marginBottom: 4 }

// Two views (12/31/2026): quarterly goals for each person, and the weekly numbers for the Tuesday sync. ?view=weekly opens the second.
export default function TeamGoals() {
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).get('view') === 'weekly' ? 'weekly' : 'quarterly')
  const go = (v) => { setView(v); window.history.replaceState(null, '', v === 'weekly' ? '?view=weekly' : window.location.pathname) }
  return (
    <div style={{ maxWidth: 1100 }}>
      <h1 className="page-title">Team Goals</h1>
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--line)', margin: '10px 0 16px' }}>
        {[['quarterly', 'Quarterly goals'], ['weekly', 'Weekly numbers']].map(([k, t]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => go(k)} style={{ border: 0, borderBottom: `3px solid ${view === k ? 'var(--accent)' : 'transparent'}`, background: 'none', color: view === k ? 'var(--ink)' : 'var(--ink-soft)', padding: '9px 14px', fontSize: 14.5, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer', marginBottom: -1 }}>{t}</button>
        ))}
      </div>
      {view === 'weekly' ? <WeeklyNumbers /> : <QuarterGoals onWeekly={() => go('weekly')} />}
    </div>
  )
}

function WeeklyNumbers() {
  const { user, isAdmin } = useAuth()
  const newest = lastFinishedWeek()
  const [week, setWeek] = useState(newest)
  const [goals, setGoals] = useState(null)
  const [entries, setEntries] = useState([])
  const [err, setErr] = useState('')
  const [editing, setEditing] = useState(null)
  const [only, setOnly] = useState('all')   // all | missed | open

  const load = useCallback(async () => {
    setErr('')
    const [g, e] = await Promise.all([
      supabase.from('team_goals').select('*').eq('active', true).order('sort'),
      supabase.from('team_goal_entries').select('*').gte('week_start', addDays(week, -7 * HISTORY_WEEKS)).lte('week_start', week),
    ])
    if (g.error || e.error) { setErr((g.error || e.error).message || 'Could not load the goals.'); setGoals([]); return }
    setGoals(g.data || []); setEntries(e.data || [])
  }, [week])
  useEffect(() => { load() }, [load])

  const entryOf = (id, w = week) => entries.find(x => x.goal_id === id && x.week_start === w)
  const due = (g) => !g.paused && (g.cadence === 'weekly' || isMonthlyWeek(week))
  const statusOf = (g) => entryOf(g.id)?.status || 'open'
  // Weeks missed in a row, counting only weeks that count
  const streak = (g) => {
    if (g.cadence !== 'weekly') return 0
    let n = 0
    for (let w = week; w >= FIRST_SCORED_WEEK && entryOf(g.id, w)?.status === 'missed'; w = addDays(w, -7)) n++
    return n
  }
  const needsPlan = (g) => { const e = entryOf(g.id); return e?.status === 'missed' && !e.note }

  const list = goals || []
  const dueNow = list.filter(due).filter(g => g.kind !== 'progress')
  const count = (s) => dueNow.filter(g => statusOf(g) === s).length
  const show = (g) => due(g) && (only === 'all' || (only === 'missed' ? statusOf(g) === 'missed' : statusOf(g) === 'open' || needsPlan(g)))
  const mine = (g) => g.owner_id === user?.id
  const canReport = (g) => (mine(g) || isAdmin) && !g.paused
  const owners = [...new Set(list.map(g => g.owner_name))]
  owners.sort((a, b) => (list.some(g => g.owner_name === b && mine(g)) ? 1 : 0) - (list.some(g => g.owner_name === a && mine(g)) ? 1 : 0))
  const toDo = list.filter(g => mine(g) && due(g) && (statusOf(g) === 'open' || needsPlan(g))).length
  const practice = week < FIRST_SCORED_WEEK
  const company = list.find(g => g.section === 'Company')
  const signed = company ? Number(entryOf(company.id)?.value ?? [...entries].filter(e => e.goal_id === company.id).sort((a, b) => a.week_start < b.week_start ? 1 : -1)[0]?.value ?? 0) : 0

  return (
    <div style={{ maxWidth: 1100 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
        <div style={{ flex: '1 1 380px' }}>
          <p className="page-sub">Report last week by Tuesday at noon ET. We go over it at the 1 PM sync.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="btn btn-ghost" aria-label="Previous week" disabled={week <= FIRST_WEEK} onClick={() => { setEditing(null); setWeek(addDays(week, -7)) }}>‹</button>
          <span style={{ fontSize: 13, fontWeight: 600, minWidth: 130, textAlign: 'center' }}>{short(week)} – {short(addDays(week, 6))}</span>
          <button className="btn btn-ghost" aria-label="Next week" disabled={week >= newest} onClick={() => { setEditing(null); setWeek(addDays(week, 7)) }}>›</button>
        </div>
      </div>

      {err && <div role="alert" style={{ background: 'var(--failed-bg)', color: 'var(--failed)', borderRadius: 8, padding: '9px 12px', fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {practice && goals && <div style={{ background: 'var(--accent-bg)', borderRadius: 8, padding: '9px 12px', fontSize: 13, marginBottom: 12 }}><b>Practice week.</b> Goals start January 4, so nothing here counts yet. The first week that counts is January 4 to 10.</div>}

      {goals === null ? <p className="page-sub">Loading…</p> : list.length === 0 ? (!err && <p className="page-sub">No goals to show.</p>) : (
        <>
          {company && (
            <div className="card" style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 28, fontWeight: 700 }}>{signed} of {company.target}</span>
                <span style={{ fontSize: 14, fontWeight: 600 }}>new clients signed in 2027</span>
                {canReport(company) && <button className="btn btn-ghost" style={{ marginLeft: 'auto', fontSize: 12.5 }} onClick={() => setEditing(editing === company.id ? null : company.id)}>Update</button>}
              </div>
              <div aria-hidden="true" style={{ height: 8, background: 'var(--line-soft)', borderRadius: 8, margin: '10px 0 8px', overflow: 'hidden' }}>
                <div style={{ width: `${Math.min(100, signed * 100 / company.target)}%`, height: '100%', background: 'var(--accent)' }} />
              </div>
              <div className="page-sub" style={{ fontSize: 12.5 }}>{company.target_text}</div>
              {editing === company.id && <Editor goal={company} entry={entryOf(company.id)} week={week} onDone={() => { setEditing(null); load() }} onCancel={() => setEditing(null)} />}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
            {[['all', `All (${dueNow.length})`], ['missed', `Missed (${count('missed')})`], ['open', `Still to report (${dueNow.filter(g => statusOf(g) === 'open' || needsPlan(g)).length})`]].map(([k, t]) => (
              <button key={k} aria-pressed={only === k} onClick={() => setOnly(k)} style={{ border: '1px solid ' + (only === k ? 'var(--accent)' : 'var(--line)'), background: only === k ? 'var(--accent)' : 'var(--surface)', color: only === k ? 'var(--accent-ink)' : 'var(--ink)', borderRadius: 999, padding: '6px 14px', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>{t}</button>
            ))}
            <span style={{ marginLeft: 'auto', fontSize: 13 }}><b style={{ color: 'var(--passed)' }}>{count('hit')} hit</b>{toDo > 0 && <> · <b>You have {toDo} to finish</b></>}</span>
          </div>

          {owners.map(o => {
            const all = list.filter(g => g.owner_name === o && g.section !== 'Company')
            const rows = all.filter(show)
            const paused = all.length > 0 && all.every(g => g.paused)
            if (paused) return only === 'all' ? <div key={o} className="card" style={{ marginBottom: 12 }}><h2 style={{ margin: 0, fontSize: 16 }}>{o}</h2><p className="page-sub" style={{ margin: '4px 0 0' }}>{all.length} goals start when the {o} does.</p></div> : null
            if (!rows.length) return null
            return (
              <section key={o} className="card" style={{ marginBottom: 12 }}>
                <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>{o}{all.some(mine) && <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', marginLeft: 8 }}>Your goals</span>}</h2>
                {[...new Set(rows.map(g => g.section))].map(sec => (
                  <div key={sec}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-soft)', margin: '10px 0 2px' }}>{sec}</div>
                    {rows.filter(g => g.section === sec).map(g => {
                      const e = entryOf(g.id), before = entryOf(g.id, addDays(week, -7)), s = streak(g), openEd = editing === g.id
                      return (
                        <div key={g.id} style={{ borderTop: '1px solid var(--line-soft)', padding: '10px 0' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                              <div style={{ fontSize: 14, fontWeight: 600 }}>{g.name}</div>
                              <div className="page-sub" style={{ fontSize: 12.5 }}>Goal: {g.target_text}{g.cadence === 'monthly' ? ' · Reported monthly' : ''}</div>
                            </div>
                            <div style={{ minWidth: 96, textAlign: 'right' }}>
                              <div style={{ fontSize: 17, fontWeight: 700 }}>{fmt(g, e?.value)}</div>
                              {before?.value != null && <div className="page-sub" style={{ fontSize: 11.5 }}>{fmt(g, before.value)} the week before</div>}
                            </div>
                            <Pill status={statusOf(g)} />
                            {canReport(g) ? <button className={'btn ' + ((!e || needsPlan(g)) && mine(g) ? 'btn-primary' : 'btn-ghost')} style={{ fontSize: 12.5, minWidth: 92 }} onClick={() => setEditing(openEd ? null : g.id)} aria-expanded={openEd}>{!e ? 'Report' : needsPlan(g) ? 'Add the fix' : 'Edit'}</button> : <span style={{ minWidth: 92 }} />}
                          </div>
                          {e?.source === 'auto' && <div className="page-sub" style={{ fontSize: 11.5, marginTop: 3 }}>Filled in by Command Center. {g.auto_note}.</div>}
                          {e?.note && <div style={{ fontSize: 13, marginTop: 6, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.status === 'missed' ? <b>What’s changing: </b> : <b>Note: </b>}{e.note}{e.fix_date && <> <b>Fixed by {short(e.fix_date)}.</b></>}</div>}
                          {s >= 2 && <div style={{ fontSize: 13, fontWeight: 600, marginTop: 6, color: 'var(--failed)' }}>{s === 2 ? 'Missed two weeks in a row: meet with Corinne within two business days.' : `Missed ${s} weeks in a row: bring a plan to Becky.`}</div>}
                          {openEd && <Editor goal={g} entry={e} week={week} onDone={() => { setEditing(null); load() }} onCancel={() => setEditing(null)} />}
                        </div>
                      )
                    })}
                  </div>
                ))}
              </section>
            )
          })}
          {only !== 'all' && !list.some(g => g.section !== 'Company' && show(g)) && <p className="page-sub">{only === 'missed' ? 'No missed goals this week.' : 'Everything is reported.'}</p>}
        </>
      )}
    </div>
  )
}

function Editor({ goal: g, entry, week, onDone, onCancel }) {
  const auto = entry?.source === 'auto'
  const [value, setValue] = useState(entry?.value ?? '')
  const [pick, setPick] = useState(entry?.status && entry.status !== 'progress' ? entry.status : '')
  const [note, setNote] = useState(entry?.note || '')
  const [fix, setFix] = useState(entry?.fix_date || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const v = value === '' ? null : Number(value)
  const na = pick === 'na' && !auto
  const missed = auto ? entry.status === 'missed'
    : g.kind === 'yesno' ? pick === 'missed'
    : g.kind === 'number' && !na && v != null && !Number.isNaN(v) && !(g.op === 'gte' ? v >= g.target : g.op === 'lte' ? v <= g.target : v < g.target)

  async function save() {
    setErr('')
    if (!auto && !na && g.kind === 'yesno' && !pick) return setErr('Choose Hit, Missed or Nothing to report.')
    if (!auto && !na && g.kind !== 'yesno' && (v == null || Number.isNaN(v))) return setErr('Enter a number.')
    if (missed && (!note.trim() || !fix)) return setErr('Add what you’re changing and the date it will be fixed.')
    setBusy(true)
    const { error } = await supabase.rpc('team_goal_save', { p_goal: g.id, p_week: week, p_value: auto || na || g.kind === 'yesno' ? null : v, p_status: na ? 'na' : g.kind === 'yesno' ? pick : null, p_note: note.trim() || null, p_fix: missed ? fix : null })
    setBusy(false)
    if (error) return setErr(error.message || 'Could not save. Try again.')
    onDone()
  }
  const choice = (k, t) => <button key={k} type="button" aria-pressed={pick === k} onClick={() => setPick(pick === k ? '' : k)} style={{ ...field, cursor: 'pointer', fontWeight: 600, background: pick === k ? 'var(--accent)' : 'var(--canvas)', color: pick === k ? 'var(--accent-ink)' : 'var(--ink)' }}>{t}</button>

  return (
    <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginTop: 10, display: 'grid', gap: 10 }}>
      {!auto && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {g.kind === 'yesno' ? [choice('hit', 'Hit'), choice('missed', 'Missed')] : !na && (
            <div><label style={lbl} htmlFor={'v' + g.id}>Number{g.unit.trim() ? ` (${g.unit.trim()})` : ''}</label>
              <input id={'v' + g.id} type="number" min="0" step="any" inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} style={{ ...field, width: 120, background: 'var(--surface)' }} /></div>
          )}
          {g.section !== 'Company' && choice('na', 'Nothing to report')}
        </div>
      )}
      <div><label style={lbl} htmlFor={'n' + g.id}>{missed ? 'What are you changing?' : 'Note (optional)'}</label>
        <textarea id={'n' + g.id} value={note} onChange={e => setNote(e.target.value)} style={{ ...field, width: '100%', minHeight: 54, resize: 'vertical', background: 'var(--surface)' }} /></div>
      {missed && <div><label style={lbl} htmlFor={'d' + g.id}>Fixed by</label>
        <input id={'d' + g.id} type="date" value={fix} min={iso(etNow())} onChange={e => setFix(e.target.value)} style={{ ...field, background: 'var(--surface)' }} /></div>}
      {err && <div role="alert" style={{ color: 'var(--failed)', fontSize: 13 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  )
}
