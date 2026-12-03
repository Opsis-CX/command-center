// ============================================================
//  PERSON ACCESS (Brittney 12/3, STAGING) — Access & Permissions → People → one person.
//  • Start from a role: they get the role's boxes; check / uncheck any box just for them (access_overrides add/remove).
//    The role itself never changes, and nobody else on that role is affected. "Reset to the role" clears their changes.
//  • Set by hand (no role): every box is theirs (access_overrides 'add'); access_person_to_hand converts today's boxes.
//  • Access name: optional, shows under their name instead of the role name (access_person_settings).
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

const BLUE = '#1F5FAE', GREEN = '#14623F', RED = '#8A2A1B'

export default function PersonAccess({ person, mine, myAdj, roleById, permsOf, catalog, canAdjust, canAssign, isSelf, onChanged, onAddRole }) {
  const first = (person.full_name || '').split(' ')[0] || 'them'
  const ownerHere = mine.some(a => roleById[a.role_id]?.is_owner)
  const hand = mine.length === 0
  const roleNames = [...new Set(mine.map(a => roleById[a.role_id]?.name).filter(Boolean))]
  const base = useMemo(() => {
    const s = new Set()
    mine.forEach(a => { const r = roleById[a.role_id]; if (!r) return; (r.is_owner ? catalog.map(c => c.key) : permsOf(r.id)).forEach(k => s.add(k)) })
    return s
  }, [mine, roleById, permsOf, catalog])
  const adj = useMemo(() => Object.fromEntries(myAdj.map(o => [o.perm_key, o])), [myAdj])
  const saved = (k) => (adj[k]?.effect === 'remove' ? false : adj[k]?.effect === 'add' ? true : base.has(k))
  const [draft, setDraft] = useState({})          // key → true/false (only changed boxes)
  const [q, setQ] = useState('')
  const [label, setLabel] = useState('')
  const [labelSaved, setLabelSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [handAsk, setHandAsk] = useState(false)

  useEffect(() => {
    setDraft({}); setMsg(null); setHandAsk(false)
    supabase.from('access_person_settings').select('access_label').eq('profile_id', person.id).maybeSingle()
      .then(({ data }) => { setLabel(data?.access_label || ''); setLabelSaved(data?.access_label || '') })
  }, [person.id])

  const isOn = (k) => (k in draft ? draft[k] : saved(k))
  const kindOf = (k) => {
    const on = isOn(k)
    if (ownerHere) return 'role'
    if (hand) return on ? 'hand' : 'none'
    if (on && !base.has(k)) return 'added'
    if (!on && base.has(k)) return 'removed'
    return on ? 'role' : 'none'
  }
  const flip = (k) => setDraft(d => { const n = { ...d }; const want = !isOn(k); if (want === saved(k)) delete n[k]; else n[k] = want; return n })
  const changedForThem = catalog.filter(c => !hand && (saved(c.key) !== base.has(c.key)))
  const nAdded = changedForThem.filter(c => saved(c.key)).length, nRemoved = changedForThem.length - nAdded
  const dirty = Object.keys(draft).length > 0
  const editable = canAdjust && !ownerHere && !isSelf

  const groups = useMemo(() => {
    const t = q.trim().toLowerCase(), out = []
    catalog.forEach(c => {
      if (t && !(`${c.label} ${c.module_label} ${c.module_group}`.toLowerCase().includes(t))) return
      const g = `${c.module_group || 'Other'} · ${c.module_label}`
      let e = out.find(x => x.name === g); if (!e) { e = { name: g, rows: [] }; out.push(e) }
      e.rows.push(c)
    })
    return out
  }, [catalog, q])

  async function save() {
    setBusy(true); setMsg(null)
    try {
      for (const [k, want] of Object.entries(draft)) {
        const b = !hand && base.has(k)
        const cur = adj[k]
        if (want === b) { if (cur) { const { error } = await supabase.from('access_overrides').delete().eq('id', cur.id); if (error) throw error } continue }
        const row = { profile_id: person.id, perm_key: k, effect: want ? 'add' : 'remove', scope_type: 'all', client_ids: [], project_ids: [] }
        const { error } = await supabase.from('access_overrides').upsert(row, { onConflict: 'profile_id,perm_key' })
        if (error) throw error
      }
      setDraft({}); setMsg({ kind: 'ok', text: `Saved ${first}'s boxes.${hand ? '' : ' Nobody else on their role changed.'}` }); onChanged && onChanged()
    } catch (e) { setMsg({ kind: 'err', text: e.message || String(e) }) }
    setBusy(false)
  }
  async function resetToRole() {
    if (!window.confirm(`Undo every change made just for ${first}? They'll get exactly what their role gives.`)) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('access_overrides').delete().eq('profile_id', person.id)
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setDraft({}); setMsg({ kind: 'ok', text: `${first} now gets exactly what their role gives.` }); onChanged && onChanged()
  }
  async function toHand() {
    if (!handAsk) { setHandAsk(true); return }
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('access_person_to_hand', { p_profile: person.id, p_label: label || null })
    setBusy(false); setHandAsk(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: `${first}'s access is now set by hand. They kept all ${data?.boxes ?? 'their'} boxes.` }); onChanged && onChanged()
  }
  async function saveLabel() {
    setBusy(true); setMsg(null)
    const v = label.trim()
    const { error } = v
      ? await supabase.from('access_person_settings').upsert({ profile_id: person.id, access_label: v, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' })
      : await supabase.from('access_person_settings').delete().eq('profile_id', person.id)
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setLabelSaved(v); setMsg({ kind: 'ok', text: v ? `${first}'s access name is “${v}”.` : `${first}'s access name now follows their role.` })
  }

  const card = (on) => ({ display: 'flex', flexDirection: 'column', gap: 4, textAlign: 'left', padding: '12px 14px', borderRadius: 10, minHeight: 44, cursor: editable ? 'pointer' : 'default',
    background: on ? 'color-mix(in srgb, var(--accent) 9%, var(--card))' : 'var(--card)', border: `2px solid ${on ? 'var(--accent)' : 'var(--line)'}`, color: 'var(--ink)', font: 'inherit' })
  const shownAs = labelSaved || (hand ? 'Custom access' : roleNames.join(' & ') || 'No access yet')

  return (
    <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
        <div style={{ fontWeight: 800, fontSize: 16 }}>{first}'s access</div>
        <div className="page-sub" style={{ fontSize: 12.5, margin: 0 }}>Shows under their name as <b>{shownAs}</b></div>
      </div>
      {msg && <div className={'rm-msg ' + msg.kind} style={{ marginTop: 8 }}>{msg.text}</div>}

      {ownerHere ? <p className="page-sub" style={{ fontSize: 13 }}>Owners always have every box. Take the Owner role off to set their boxes.</p> : (<>
        <div role="radiogroup" aria-label="How their access is set" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10, marginTop: 12 }}>
          <button type="button" role="radio" aria-checked={!hand} disabled={!editable} style={card(!hand)} onClick={() => { if (hand) onAddRole && onAddRole() }}>
            <b style={{ fontSize: 14 }}>Start from a role</b>
            <span className="page-sub" style={{ fontSize: 12.5, margin: 0 }}>{hand ? 'Give them a role above. Boxes you picked for them stay as extras until you reset.' : `They get ${roleNames.join(' & ')}'s boxes. Check or uncheck any box just for ${first}; the role doesn't change.`}</span>
          </button>
          <button type="button" role="radio" aria-checked={hand} disabled={!editable || (!hand && !canAssign)} style={card(hand)} onClick={() => { if (!hand) toHand() }}>
            <b style={{ fontSize: 14 }}>{handAsk ? 'Click again to switch' : 'Set by hand (no role)'}</b>
            <span className="page-sub" style={{ fontSize: 12.5, margin: 0 }}>{handAsk ? `Their role comes off and every box they have today becomes their own. Nothing they can do changes.` : 'Pick every box yourself and give their access its own name.'}</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end', marginTop: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, flex: '1 1 240px' }}>Access name <span className="page-sub" style={{ fontWeight: 500, margin: 0, fontSize: 12 }}>Optional. Shows under their name{hand ? '' : ' instead of the role name'}.</span>
            <input value={label} maxLength={60} disabled={!canAssign} placeholder={hand ? 'e.g. Lead QA' : roleNames.join(' & ')} onChange={e => setLabel(e.target.value)}
              style={{ height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--card)', color: 'var(--ink)' }} /></label>
          {canAssign && label.trim() !== labelSaved && <button className="btn btn-ghost" disabled={busy} onClick={saveLabel} style={{ minHeight: 40 }}>Save name</button>}
        </div>

        {!hand && changedForThem.length > 0 && (
          <div style={{ marginTop: 12, background: 'color-mix(in srgb, var(--accent) 7%, var(--card))', border: '1px solid var(--line)', borderRadius: 10, padding: '10px 14px', fontSize: 13.5, display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center' }}>
            <b>{changedForThem.length} change{changedForThem.length === 1 ? '' : 's'} just for {first}</b>
            {nAdded > 0 && <span style={{ color: GREEN, fontWeight: 600 }}>{nAdded} added</span>}
            {nRemoved > 0 && <span style={{ color: RED, fontWeight: 600 }}>{nRemoved} removed</span>}
            <span className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>· Everyone else with {roleNames.join(' & ')} is unchanged.</span>
            {editable && <button className="btn btn-ghost" disabled={busy} style={{ marginLeft: 'auto', minHeight: 36 }} onClick={resetToRole}>Reset to the role</button>}
          </div>
        )}
      </>)}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', alignItems: 'center', margin: '16px 0 8px', fontSize: 12.5 }}>
        <b style={{ fontSize: 14 }}>{first}'s boxes</b>
        {!hand && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Box kind="role" on /> From {roleNames.join(' & ') || 'the role'}</span>}
        {!hand && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Box kind="added" on /> Added just for them</span>}
        {!hand && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Box kind="removed" /> Removed just for them</span>}
        <input placeholder="Find a box…" aria-label="Find a box" value={q} onChange={e => setQ(e.target.value)}
          style={{ marginLeft: 'auto', height: 38, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 13.5, width: 220, background: 'var(--card)', color: 'var(--ink)' }} />
      </div>
      {!editable && !ownerHere && <p className="page-sub" style={{ fontSize: 12.5, margin: '0 0 8px' }}>{isSelf ? "You can't change your own boxes." : "You can see these but don't have the authority to change them."}</p>}

      <div style={{ border: '1px solid var(--line)', borderRadius: 10, maxHeight: 560, overflow: 'auto' }}>
        {groups.map(g => (
          <div key={g.name}>
            <div style={{ position: 'sticky', top: 0, padding: '8px 12px', background: 'var(--canvas, var(--bg))', borderBottom: '1px solid var(--line)', fontSize: 11.5, fontWeight: 800, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--ink-soft)', zIndex: 1 }}>{g.name}</div>
            {g.rows.map(c => {
              const kind = kindOf(c.key), on = isOn(c.key), changed = c.key in draft
              return (
                <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderBottom: '1px solid var(--line)', background: changed ? 'color-mix(in srgb, #F5B942 10%, transparent)' : undefined }}>
                  <button type="button" role="checkbox" aria-checked={on} aria-label={c.label} disabled={!editable} onClick={() => flip(c.key)}
                    style={{ all: 'unset', cursor: editable ? 'pointer' : 'default', display: 'inline-flex', padding: 4 }}><Box kind={kind} on={on} /></button>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}>{c.label}</span>
                  <span style={{ fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', color: kind === 'added' ? GREEN : kind === 'removed' ? RED : 'var(--ink-soft)' }}>
                    {kind === 'added' ? `Added for ${first}` : kind === 'removed' ? `Removed for ${first}` : ''}
                  </span>
                </div>
              )
            })}
          </div>
        ))}
        {groups.length === 0 && <div className="page-sub" style={{ padding: 14, fontSize: 13 }}>No boxes match “{q}”.</div>}
      </div>

      {editable && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : dirty ? `Save ${Object.keys(draft).length} change${Object.keys(draft).length === 1 ? '' : 's'}` : 'Save'}</button>
          {dirty && <button className="btn btn-ghost" onClick={() => setDraft({})}>Discard</button>}
        </div>
      )}
    </div>
  )
}

function Box({ kind, on }) {
  const fill = kind === 'added' ? GREEN : (kind === 'role' || kind === 'hand') && on ? BLUE : 'transparent'
  const border = kind === 'added' ? GREEN : kind === 'removed' ? RED : on ? BLUE : '#9AA6B6'
  return (
    <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: 5, border: `2px solid ${border}`, background: fill, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', flex: '0 0 auto' }}>
      {on && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4"><path d="M5 12l5 5L20 7" /></svg>}
      {kind === 'removed' && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={RED} strokeWidth="4"><path d="M6 12h12" /></svg>}
    </span>
  )
}
