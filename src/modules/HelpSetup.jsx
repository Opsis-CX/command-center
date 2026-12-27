import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// HELP CENTER SETUP (Admin settings → Configuration → Help Center), Brittney 12/7.
// The Help Center is unchanged; these settings start as today's behavior. Server: help_settings /
// help_settings_save(p_cfg, p_parts) — parts 'opening' + 'closing' (box help.setup_rules), 'categories' (help.setup_categories),
// 'sla' (help.setup_sla). Enforced by the help_tickets / help_ticket_messages guards, _help_auto_assign,
// help_alert_recipients and the hourly help_auto_close job. Who can do what = the Help Center boxes.
// ============================================================

const PART_LABEL = { opening: 'Opening tickets', categories: 'Categories', sla: 'Response targets', closing: 'Closing tickets' }
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']]
const TZS = [['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Los_Angeles', 'Pacific']]
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const sel = { height: 36, border: '1px solid var(--line)', borderRadius: 8, padding: '0 8px', font: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', width: '100%' }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const fld = { display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }
const th = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)', textAlign: 'left', padding: '8px 10px', background: 'var(--canvas)' }
const td = { padding: '6px 10px', borderTop: '1px solid var(--line)', fontSize: 13.5, verticalAlign: 'top' }
const clone = (x) => JSON.parse(JSON.stringify(x))
const hourLabel = (h) => new Date(2000, 0, 1, h).toLocaleTimeString('en-US', { hour: 'numeric' })

export default function HelpSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const parts = { rules: can('help.setup_rules'), categories: can('help.setup_categories'), sla: can('help.setup_sla'), history: can('help.setup_history') }
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [pools, setPools] = useState([])
  const [people, setPeople] = useState([])

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('help_settings_get')
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(clone(data))
  }, [])
  useEffect(() => {
    load()
    supabase.from('pools').select('id, name').is('archived_at', null).order('name').then(({ data }) => setPools(data || []))
    supabase.from('profiles').select('id, full_name, role').eq('is_active', true).is('client_id', null).order('full_name')
      .then(({ data }) => setPeople((data || []).filter(p => !['agent', 'client', 'csr'].includes(String(p.role || '').toLowerCase()))))
  }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const dirtyParts = ['opening', 'categories', 'sla', 'closing'].filter(k => JSON.stringify(cfg[k]) !== JSON.stringify(saved[k]))
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('help_settings_save', { p_cfg: cfg, p_parts: dirtyParts })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(clone(data))
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open the Help Center.' })
    if (hist) loadHist()
  }
  const loadHist = async () => {
    const { data } = await supabase.from('help_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const set = (path, v) => setCfg(c => { const n = clone(c); let o = n; for (let i = 0; i < path.length - 1; i++) { o[path[i]] = o[path[i]] ?? {}; o = o[path[i]] } o[path[path.length - 1]] = v; return n })
  const fs = (on) => ({ border: 0, padding: 0, margin: 0, minWidth: 0, opacity: on ? 1 : .7 })
  const viewOnly = (on, b) => !on && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “{b}” box.</div>
  const op = cfg.opening || {}, sla = cfg.sla || {}, cl = cfg.closing || {}
  const cats = cfg.categories || []
  const setCat = (i, patch) => set(['categories'], cats.map((c, j) => j === i ? { ...c, ...patch } : c))
  const addCat = () => set(['categories'], [...cats, { key: 'c_' + Math.random().toString(36).slice(2, 8), label: '', icon: '📌', on: true, assign: { mode: 'none' }, alert: { mode: 'queue' } }])

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Help Center</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {parts.history && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirtyParts.length > 0 && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          <button className="btn btn-primary" disabled={busy || !dirtyParts.length} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        The Help Center itself stays exactly as it is. Who can open, work, assign and resolve tickets is set by the Help Center boxes in Access &amp; Permissions.
      </div>
      {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}
      {hist && (
        <div style={{ ...box, padding: 16, fontSize: 12.5 }} className="page-sub">
          <b style={{ color: 'var(--ink)' }}>Recent changes</b>
          {hist.length === 0 && <div>No changes yet.</div>}
          {hist.map(h => <div key={h.id}>{new Date(h.changed_at).toLocaleString()} · {PART_LABEL[h.part] || h.part} changed</div>)}
        </div>
      )}

      <fieldset disabled={!parts.rules} style={fs(parts.rules)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 420px' }}><h2 style={{ margin: 0, fontSize: 17 }}>Opening tickets</h2><div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>Turning this off stops new tickets. Open tickets can still be worked and replied to.</div></div>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={op.open_on !== false} onChange={e => set(['opening', 'open_on'], e.target.checked)} style={{ width: 20, height: 20 }} /> {op.open_on !== false ? 'On' : 'Off'}
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            <label style={opt}><input type="checkbox" checked={op.email_on !== false} onChange={e => set(['opening', 'email_on'], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span><b style={{ fontSize: 13.5 }}>Tickets from email</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Emails to the support address become tickets</span></span></label>
            <label style={opt}><input type="checkbox" checked={op.reopen !== false} onChange={e => set(['opening', 'reopen'], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span><b style={{ fontSize: 13.5 }}>Requesters can reopen</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Replying to a resolved ticket reopens it</span></span></label>
          </div>
          <label style={{ ...fld, maxWidth: 640 }}>Message at the top for people opening tickets
            <textarea rows={2} value={op.intro || ''} maxLength={300} onChange={e => set(['opening', 'intro'], e.target.value)} placeholder="Leave blank for today’s message" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 8, font: 'inherit', fontSize: 14, fontWeight: 400, resize: 'vertical' }} />
          </label>
          {viewOnly(parts.rules, 'Change opening and closing rules')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.categories} style={fs(parts.categories)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div><h2 style={{ margin: 0, fontSize: 17 }}>Categories</h2><div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>What people pick when they open a ticket, and who it goes to. Turned-off categories keep their old tickets.</div></div>
            <button className="btn btn-ghost" onClick={addCat}>+ Add a category</button>
          </div>
          <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
              <thead><tr><th style={th}>On</th><th style={th}>Icon</th><th style={th}>Name</th><th style={th}>Assign new tickets to</th><th style={th}>Who gets the alert</th></tr></thead>
              <tbody>{cats.map((c, i) => (
                <tr key={c.key}>
                  <td style={td}><input type="checkbox" aria-label={`${c.label} on`} checked={c.on !== false} onChange={e => setCat(i, { on: e.target.checked })} style={{ width: 17, height: 17 }} /></td>
                  <td style={{ ...td, width: 70 }}><input style={sel} aria-label="Icon" value={c.icon || ''} maxLength={4} onChange={e => setCat(i, { icon: e.target.value })} /></td>
                  <td style={td}><input style={sel} aria-label="Name" value={c.label || ''} maxLength={40} placeholder="Category name" onChange={e => setCat(i, { label: e.target.value })} /></td>
                  <td style={td}>
                    <select style={sel} aria-label="Assign to" value={c.assign?.mode || 'none'} onChange={e => setCat(i, { assign: { mode: e.target.value } })}>
                      <option value="none">Nobody (stays unassigned)</option><option value="person">A person</option><option value="pool">Round robin in a pool</option>
                    </select>
                    {c.assign?.mode === 'person' && <select style={{ ...sel, marginTop: 6 }} aria-label="Person" value={c.assign?.id || ''} onChange={e => setCat(i, { assign: { mode: 'person', id: e.target.value } })}>
                      <option value="">Pick a person…</option>{people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>}
                    {c.assign?.mode === 'pool' && <select style={{ ...sel, marginTop: 6 }} aria-label="Pool" value={c.assign?.id || ''} onChange={e => setCat(i, { assign: { mode: 'pool', id: e.target.value } })}>
                      <option value="">Pick a pool…</option>{pools.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
                  </td>
                  <td style={td}>
                    <select style={sel} aria-label="Who gets the alert" value={c.alert?.mode || 'queue'} onChange={e => setCat(i, { alert: { mode: e.target.value } })}>
                      <option value="queue">Everyone with “Get new-ticket alerts”</option><option value="assignee">Only the assignee</option><option value="pool">A pool</option><option value="people">People I pick</option>
                    </select>
                    {c.alert?.mode === 'pool' && <select style={{ ...sel, marginTop: 6 }} aria-label="Alert pool" value={c.alert?.id || ''} onChange={e => setCat(i, { alert: { mode: 'pool', id: e.target.value } })}>
                      <option value="">Pick a pool…</option>{pools.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
                    {c.alert?.mode === 'people' && <select multiple style={{ ...sel, marginTop: 6, height: 96 }} aria-label="Alert people" value={c.alert?.ids || []}
                      onChange={e => setCat(i, { alert: { mode: 'people', ids: Array.from(e.target.selectedOptions).map(o => o.value) } })}>
                      {people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>}
                  </td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Round robin gives a new ticket to the pool member with the fewest open tickets. “Only the assignee” alerts the queue when a ticket has no one yet.</div>
          {viewOnly(parts.categories, 'Change categories and routing')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.sla} style={fs(parts.sla)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Response targets</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <label style={fld}>First response within
              <select style={{ ...sel, height: 40 }} value={sla.fr_min ?? 240} onChange={e => set(['sla', 'fr_min'], Number(e.target.value))}>
                {[[30, '30 business minutes'], [60, '1 business hour'], [120, '2 business hours'], [240, '4 business hours'], [480, '8 business hours']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select></label>
            <label style={fld}>Resolved within
              <select style={{ ...sel, height: 40 }} value={sla.res_hours ?? 24} onChange={e => set(['sla', 'res_hours'], Number(e.target.value))}>
                {[8, 24, 48, 72, 120].map(v => <option key={v} value={v}>{v} business hours</option>)}
              </select></label>
            <label style={fld}>Business hours start
              <select style={{ ...sel, height: 40 }} value={sla.start_hour ?? 9} onChange={e => set(['sla', 'start_hour'], Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></label>
            <label style={fld}>Business hours end
              <select style={{ ...sel, height: 40 }} value={sla.end_hour ?? 18} onChange={e => set(['sla', 'end_hour'], Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => h + 1).map(h => <option key={h} value={h}>{h === 24 ? 'Midnight' : hourLabel(h)}</option>)}</select></label>
            <label style={fld}>Time zone
              <select style={{ ...sel, height: 40 }} value={sla.tz || 'America/New_York'} onChange={e => set(['sla', 'tz'], e.target.value)}>
                {TZS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Business days</span>
            {DAYS.map(([d, l]) => { const on = (sla.days || [1, 2, 3, 4, 5]).includes(d); return (
              <label key={d} style={{ ...opt, gridTemplateColumns: '18px auto', padding: '6px 10px' }}>
                <input type="checkbox" checked={on} onChange={() => set(['sla', 'days'], on ? (sla.days || [1, 2, 3, 4, 5]).filter(x => x !== d) : [...(sla.days || [1, 2, 3, 4, 5]), d])} /><span>{l}</span></label>) })}
          </div>
          <label style={{ ...opt, maxWidth: 560 }}><input type="checkbox" checked={sla.show_requester !== false} onChange={e => set(['sla', 'show_requester'], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
            <span><b style={{ fontSize: 13.5 }}>Show target timers to the person who opened the ticket</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Off = only the support team sees the FR / Res badges</span></span></label>
          {viewOnly(parts.sla, 'Change response targets')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.rules} style={fs(parts.rules)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Closing tickets</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <label style={fld}>Close resolved tickets automatically
              <select style={{ ...sel, height: 40 }} value={cl.auto_close_days ?? ''} onChange={e => set(['closing', 'auto_close_days'], e.target.value === '' ? null : Number(e.target.value))}>
                <option value="">Never</option><option value="3">After 3 days</option><option value="7">After 7 days</option><option value="14">After 14 days</option>
              </select></label>
            <label style={fld}>Tell the requester when the status changes
              <select style={{ ...sel, height: 40 }} value={cl.notify_status || 'all'} onChange={e => set(['closing', 'notify_status'], e.target.value)}>
                <option value="all">Yes</option><option value="resolved">Only when it’s resolved</option><option value="none">No</option>
              </select></label>
          </div>
          {viewOnly(parts.rules, 'Change opening and closing rules')}
        </div>
      </fieldset>
    </div>
  )
}
