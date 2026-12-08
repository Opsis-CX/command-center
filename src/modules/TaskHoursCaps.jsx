import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// TASK HOURS CAP (Admin settings › Configuration › Task hours cap), Brittney 12/8.
// One weekly default for everyone + per-person overrides; this week's task hours for each person; overtime requests.
// Task hours = task timer + manual task time (meetings don't count). Week = Monday–Sunday, Eastern.
// The database enforces the cap (time_entries triggers) and only owners — or people with "Approve or deny task
// overtime" — can decide overtime. Boxes: taskcap.setup / setup_edit / setup_history / approve / alerts.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }
const sel = { height: 38, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const HOURS = [5, 10, 15, 20, 25, 30, 32, 35, 38, 40, 45, 50]
const fmtH = (m) => (Math.round((m || 0) / 6) / 10).toFixed(1)

export default function TaskHoursCaps() {
  const { isAdmin, level, roles } = useAuth()
  const owner = level >= 100 || (roles || []).includes('owner')
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!(isAdmin || owner)
  const canSee = can('taskcap.setup'), canEdit = can('taskcap.setup_edit')
  const [tab, setTab] = useState(canSee ? 'people' : 'overtime')
  const [cfg, setCfg] = useState(null)
  const [people, setPeople] = useState(null)
  const [reqs, setReqs] = useState(null)
  const [status, setStatus] = useState('pending')
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState(null)

  const loadCfg = useCallback(async () => {
    const { data } = await supabase.from('task_hours_settings').select('cfg').eq('id', true).maybeSingle()
    setCfg({ default_weekly_hours: null, warn_pct: 80, ...(data?.cfg || {}) })
  }, [])
  const loadPeople = useCallback(async () => {
    if (!canSee) return
    const { data, error } = await supabase.rpc('task_hours_people')
    if (error) return setMsg({ err: true, text: error.message })
    setPeople(data || [])
  }, [canSee])
  const loadReqs = useCallback(async () => {
    const { data, error } = await supabase.rpc('task_overtime_list', { p_status: status })
    if (error) return setMsg({ err: true, text: error.message })
    setReqs(data || [])
  }, [status])
  useEffect(() => { loadCfg(); loadPeople() }, [loadCfg, loadPeople])
  useEffect(() => { loadReqs() }, [loadReqs])

  const saveCfg = async (next) => {
    setMsg(null)
    const { error } = await supabase.rpc('task_hours_settings_save', { p_cfg: next })
    if (error) return setMsg({ err: true, text: error.message })
    setCfg(next); setMsg({ text: 'Saved.' }); loadPeople()
  }
  const setPerson = async (p, mode, hours) => {
    setMsg(null)
    const { error } = await supabase.rpc('task_hours_set', { p_profile: p.profile_id, p_mode: mode, p_hours: hours ?? null })
    if (error) return setMsg({ err: true, text: error.message })
    loadPeople()
  }
  const decide = async (r, approve) => {
    const note = window.prompt(`${approve ? 'Approve' : 'Deny'} ${r.hours} h of task overtime for ${r.full_name}?${!approve && r.auto ? ' Their time entry will be cut back to the cap.' : ''}\n\nAdd a note (optional):`, '')
    if (note === null) return
    const { error } = await supabase.rpc('task_overtime_decide', { p_id: r.id, p_approve: approve, p_note: note })
    setMsg(error ? { err: true, text: error.message } : { text: `${approve ? 'Approved' : 'Denied'}. ${r.full_name} was notified.` })
    loadReqs(); loadPeople()
  }

  if (!cfg) return <p className="page-sub" style={{ padding: 24 }}>Loading…</p>
  const dflt = cfg.default_weekly_hours ? Number(cfg.default_weekly_hours) : 0
  const shown = (people || []).filter(p => !q || (p.full_name || '').toLowerCase().includes(q.toLowerCase()))
  const pendingCount = status === 'pending' && reqs ? reqs.length : null

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div>
        <div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div>
        <h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Task hours cap</h1>
      </div>
      <div style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        A weekly limit on task hours (task timer and manual task time; meetings don’t count), Monday to Sunday, Eastern. People see their hours in the task timer and get a heads-up at {cfg.warn_pct || 80}% and 100%.
        At the cap, a new timer won’t start until an owner approves overtime. If a timer runs past the cap, the extra time becomes an overtime request: approved, it stays; denied, that entry is cut back to the cap. Owners aren’t capped.
      </div>
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.err ? '#B42318' : '#1F6B3A' }}>{msg.text}</div>}

      <div style={{ display: 'flex', gap: 6 }}>
        {canSee && <button className={'btn ' + (tab === 'people' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('people')}>Caps</button>}
        <button className={'btn ' + (tab === 'overtime' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('overtime')}>Overtime requests{pendingCount ? ` (${pendingCount})` : ''}</button>
      </div>

      {tab === 'people' && canSee && <>
        <div style={box}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Default for everyone</h2>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <label style={fld}>Weekly task hours cap
              <select style={sel} disabled={!canEdit} value={dflt} onChange={e => saveCfg({ ...cfg, default_weekly_hours: Number(e.target.value) || null })}>
                <option value={0}>No cap</option>
                {[...new Set([...HOURS, dflt].filter(Boolean))].sort((a, b) => a - b).map(h => <option key={h} value={h}>{h} hours a week</option>)}
              </select>
            </label>
            <label style={fld}>Heads-up at
              <select style={sel} disabled={!canEdit} value={cfg.warn_pct || 80} onChange={e => saveCfg({ ...cfg, warn_pct: Number(e.target.value) })}>
                {[50, 75, 80, 90].map(p => <option key={p} value={p}>{p}% of their cap</option>)}
              </select>
            </label>
          </div>
          {!canEdit && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “Change task hours caps” box.</div>}
        </div>

        <div style={box}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 17, flex: 1 }}>Each person</h2>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person…" style={{ ...sel, width: 220 }} />
          </div>
          {people === null ? <div className="page-sub">Loading…</div> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)' }}>
                  <th style={{ padding: '6px 8px' }}>Person</th><th style={{ padding: '6px 8px' }}>Cap</th><th style={{ padding: '6px 8px' }}>This week</th>
                </tr></thead>
                <tbody>
                  {shown.map(p => {
                    const mode = p.owner ? 'owner' : (p.mode || 'default')
                    const used = Number(p.used_min || 0), allow = p.cap != null ? (Number(p.cap) + Number(p.overtime || 0)) * 60 : null
                    const pct = allow ? Math.round(used / allow * 100) : null
                    return (
                      <tr key={p.profile_id} style={{ borderTop: '1px solid var(--line)' }}>
                        <td style={{ padding: '8px' }}>{p.full_name}</td>
                        <td style={{ padding: '8px' }}>
                          {p.owner ? <span className="page-sub">Owner · not capped</span> : (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <select style={sel} disabled={!canEdit} value={mode} onChange={e => {
                                const v = e.target.value
                                if (v === 'custom') setPerson(p, 'custom', p.weekly_hours || dflt || 30); else setPerson(p, v)
                              }}>
                                <option value="default">Default ({dflt ? `${dflt} h` : 'no cap'})</option>
                                <option value="custom">Their own number</option>
                                <option value="none">No cap</option>
                              </select>
                              {mode === 'custom' && <select style={sel} disabled={!canEdit} value={Number(p.weekly_hours)} onChange={e => setPerson(p, 'custom', Number(e.target.value))}>
                                {[...new Set([...HOURS, Number(p.weekly_hours)])].sort((a, b) => a - b).map(h => <option key={h} value={h}>{h} h a week</option>)}
                              </select>}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '8px', color: pct >= 100 ? '#B42318' : pct >= (cfg.warn_pct || 80) ? '#B54708' : undefined }}>
                          {fmtH(used)} h{allow != null ? ` of ${Number(p.cap) + Number(p.overtime || 0)} h (${pct}%)` : ''}{Number(p.overtime) > 0 ? ` · ${p.overtime} h overtime approved` : ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>}

      {tab === 'overtime' && (
        <div style={box}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 17, flex: 1 }}>Overtime requests</h2>
            <select style={sel} value={status} onChange={e => setStatus(e.target.value)}>
              <option value="pending">Waiting for approval</option><option value="approved">Approved</option><option value="denied">Denied</option><option value="all">All</option>
            </select>
          </div>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Only owners, or people with “Approve or deny task overtime”, can decide. Nobody approves their own.</div>
          {reqs === null ? <div className="page-sub">Loading…</div> : reqs.length === 0 ? <div className="page-sub">Nothing here.</div> : reqs.map(r => (
            <div key={r.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 10, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <b>{r.full_name}</b> · {r.hours} h · week of {new Date(r.week_start + 'T12:00:00').toLocaleDateString()}
                <div className="page-sub" style={{ fontSize: 12.5 }}>{r.auto ? 'Timer ran past the cap' : r.reason}{r.status !== 'pending' ? ` · ${r.status} by ${r.decided_by_name || '—'}${r.decision_note ? ` (“${r.decision_note}”)` : ''}` : ''}</div>
              </div>
              {r.can_decide && <>
                <button className="btn btn-primary" onClick={() => decide(r, true)}>Approve</button>
                <button className="btn btn-ghost" onClick={() => decide(r, false)}>Deny</button>
              </>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
