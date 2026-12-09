import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'

// ============================================================
// INACTIVE & BANNED automations (Admin settings › Configuration), Brittney 12/9.
// Every automation tied to the INACTIVE and BANNED tags can be turned on/off here (and the idle days changed).
// Server: account_automation_settings (cfg) read by acct_auto(key) inside enforce_profile_active_state,
// sync_inactive_tag, inactive_tag_deactivates, block_banned_reactivation, taggables_restricted_guard,
// auto_inactivate_idle (cron 9:40 UTC). Saves via account_automation_save (history kept).
// Boxes: accounts.setup / accounts.setup_edit / accounts.setup_history.
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, display: 'grid', gap: 4 }
const GROUPS = [
  { title: 'When someone is made inactive', sub: 'Turning off "Active" on their profile, or adding the INACTIVE tag.', items: [
    ['inactive_tag_sync', 'Keep the INACTIVE tag and the Active switch in step', 'Adding the INACTIVE tag makes them inactive. Making them inactive adds the tag, and making them active again removes it.'],
    ['inactive_release', 'Release their upcoming intervals', 'Every interval they picked up that hasn’t ended yet opens back up for the team.'],
    ['inactive_notify', 'Tell the schedule’s people when an interval opens up', 'Sends a notification to everyone on that schedule. Needs "Release their upcoming intervals".'],
    ['inactive_cancel_trades', 'Cancel their open trade offers', 'Anything they posted on the Trade board is taken down.'],
    ['inactive_lock_login', 'Sign them out and block logins', 'They’re signed out everywhere and can’t log back in until they’re made active again.'],
    ['inactive_remove_pools', 'Take them out of every pool', 'They lose what the pools gave them (schedules, chats, KB folders). Pool history shows the removal.'],
    ['reactivate_restore_pools', 'Put them back in those pools if they’re made active again', 'Only the pools this automation took them out of.'],
  ] },
  { title: 'When someone gets the BANNED tag', items: [
    ['banned_remove_pools', 'Take them out of every pool', 'Pool history shows the removal.'],
    ['banned_makes_inactive', 'Also make them inactive', 'Then everything under "made inactive" above happens too. Off = banning only blocks them from being made active again.'],
    ['banned_block_reactivate', 'Block them from being made active again', 'Someone has to remove the BANNED tag first.'],
  ] },
  { title: 'Tags and idle agents', items: [
    ['reason_required', 'Require a reason when adding INACTIVE or BANNED', 'Reasons are saved to the tag history.'],
    ['idle_on', 'Make agents inactive after a stretch with no service', 'Runs every morning. Skips anyone with a shift in the next 14 days and test accounts.'],
  ] },
]

export default function AccountAutomations() {
  const { isAdmin } = useAuth()
  const canEdit = usingNewPermissions() ? hasPerm('accounts.setup_edit') : !!isAdmin
  const canHist = canEdit || (usingNewPermissions() ? hasPerm('accounts.setup_history') : !!isAdmin)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState([])
  const [names, setNames] = useState({})
  const [msg, setMsg] = useState(null)
  const [days, setDays] = useState(28)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('account_automation_settings').select('cfg').maybeSingle()
    if (error) return setMsg({ err: true, text: error.message })
    setCfg(data?.cfg || {}); setDays(Number(data?.cfg?.idle_days) || 28)
    if (canHist) {
      const { data: h } = await supabase.from('account_automation_history').select('*').order('changed_at', { ascending: false }).limit(10)
      setHist(h || [])
      const ids = [...new Set((h || []).map((x) => x.changed_by).filter(Boolean))]
      if (ids.length) { const { data: p } = await supabase.from('profiles').select('id, full_name').in('id', ids); setNames(Object.fromEntries((p || []).map((x) => [x.id, x.full_name]))) }
    }
  }, [canHist])
  useEffect(() => { load() }, [load])

  async function save(part) {
    setMsg(null)
    const { error } = await supabase.rpc('account_automation_save', { p_cfg: part })
    if (error) return setMsg({ err: true, text: error.message })
    setMsg({ text: 'Saved.' }); load()
  }
  if (!cfg) return <div className="page-sub">{msg?.text || 'Loading…'}</div>
  const on = (k) => cfg[k] !== false

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 900 }}>
      <div>
        <h1 className="page-title" style={{ margin: 0 }}>Inactive &amp; banned</h1>
        <p className="page-sub" style={{ margin: '4px 0 0' }}>What happens automatically when someone is made inactive or banned. Each switch takes effect right away for the next person; it doesn’t undo anything already done.</p>
      </div>
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.err ? 'var(--failed)' : 'var(--passed)' }}>{msg.text}</div>}
      {GROUPS.map((g) => (
        <div key={g.title} style={box}>
          <b style={{ fontSize: 15 }}>{g.title}</b>
          {g.sub && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginBottom: 4 }}>{g.sub}</div>}
          {g.items.map(([k, label, help]) => (
            <React.Fragment key={k}>
            <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '10px 0', borderTop: '1px solid var(--line)', cursor: canEdit ? 'pointer' : 'default',
              opacity: (k === 'inactive_notify' && !on('inactive_release')) || (k === 'reactivate_restore_pools' && !on('inactive_remove_pools')) ? 0.55 : 1 }}>
              <input type="checkbox" checked={on(k)} disabled={!canEdit} onChange={(e) => save({ [k]: e.target.checked })} style={{ width: 18, height: 18, marginTop: 2 }} />
              <span style={{ flex: 1 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{label}</span>
                <span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-soft)', lineHeight: 1.45 }}>{help}</span>
              </span>
            </label>
                {k === 'idle_on' && on('idle_on') && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '-4px 0 8px 30px', fontSize: 13.5, flexWrap: 'wrap' }}>
                    After
                    <input type="number" min={7} max={365} value={days} disabled={!canEdit} onChange={(e) => setDays(e.target.value)} aria-label="Days with no service"
                      style={{ width: 80, height: 34, border: '1px solid var(--line)', borderRadius: 8, padding: '0 8px', font: 'inherit', background: 'var(--surface)', color: 'var(--ink)' }} />
                    days in a row with no service
                    {canEdit && Number(days) !== Number(cfg.idle_days || 28) && <button type="button" className="btn btn-primary" style={{ fontSize: 12.5 }} onClick={() => save({ idle_days: Number(days) })}>Save</button>}
                  </div>
                )}
            </React.Fragment>
          ))}
        </div>
      ))}
      {canHist && hist.length > 0 && (
        <div style={box}>
          <b style={{ fontSize: 15 }}>History</b>
          {hist.map((h) => <div key={h.id} style={{ fontSize: 13, color: 'var(--ink-soft)', padding: '4px 0' }}>{new Date(h.changed_at).toLocaleString()} · {names[h.changed_by] || 'Someone'}</div>)}
        </div>
      )}
    </div>
  )
}
