import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'
import { NAV_CATALOG } from '../components/Sidebar'

// ============================================================
// TURRI GUIDE setup (Admin settings › Configuration › Turri guide), Brittney 12/9.
// - On/off: sidebar tour on first login, page tours on first visit, "Ask Turri" box on the card.
// - Wording for every stop of the sidebar tour and every page tour: edit, reorder, turn off, add, remove.
//   Sidebar stops point at a tab (people only get stops for tabs their role can open) or a special spot
//   (_welcome, _turri = Turri's button, _profile = the profile menu, _finish). Page steps can point at a
//   CSS selector (optional; blank = the card sits in the middle).
// - Preview a tour for yourself (nothing recorded). Who finished / skipped / hasn't started.
// - Restart it for one person, a role, or everyone.
// Boxes: guide.setup (open) / guide.setup_edit (change + restart) / guide.setup_progress (who's seen it).
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 16 }
const inp = { border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', font: 'inherit', fontSize: 13.5, background: 'var(--surface)', color: 'var(--ink)', boxSizing: 'border-box' }
const SPECIALS = [['_welcome', 'Welcome (first card)'], ['_turri', "Turri's button (top bar)"], ['_profile', 'Profile menu (top right)'], ['_finish', 'Last card']]
const tourName = (t, labels) => (t === 'sidebar' ? 'Sidebar tour' : (labels[t] || t) + ' page')

export default function GuideSetup() {
  const { isAdmin } = useAuth()
  const navigate = useNavigate()
  const canEdit = usingNewPermissions() ? hasPerm('guide.setup_edit') : !!isAdmin
  const canProgress = canEdit || (usingNewPermissions() ? hasPerm('guide.setup_progress') : !!isAdmin)
  const [cfg, setCfg] = useState(null)
  const [steps, setSteps] = useState([])
  const [tour, setTour] = useState('sidebar')
  const [draft, setDraft] = useState([])
  const [removed, setRemoved] = useState([])
  const [dirty, setDirty] = useState(false)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState([])
  const [people, setPeople] = useState([])
  const [roles, setRoles] = useState([])
  const [newPage, setNewPage] = useState('')
  const [who, setWho] = useState('')
  const [role, setRole] = useState('')
  const [showList, setShowList] = useState('')

  const labels = useMemo(() => {
    const m = {}; Object.values(NAV_CATALOG || {}).forEach((n) => { if (n.to && !m[n.to]) m[n.to] = n.label }); m['/'] = m['/'] || 'Home'; return m
  }, [])
  const pages = useMemo(() => Object.entries(labels).sort((a, b) => a[1].localeCompare(b[1])), [labels])

  const load = useCallback(async () => {
    const [s, st] = await Promise.all([
      supabase.from('guide_settings').select('cfg').maybeSingle(),
      supabase.from('guide_steps').select('*').order('tour').order('sort'),
    ])
    if (s.error) return setMsg({ err: true, text: s.error.message })
    setCfg(s.data?.cfg || {}); setSteps(st.data || [])
    if (canProgress) {
      const [pr, pp, rr, aa] = await Promise.all([
        supabase.from('guide_progress').select('profile_id, tour, status, at'),
        supabase.from('profiles').select('id, full_name, role, is_active').eq('is_active', true).not('role', 'in', '(client,csr)').order('full_name'),
        supabase.from('access_roles').select('id, name').order('name'),
        supabase.from('access_assignments').select('profile_id, role_id'),
      ])
      setProgress(pr.data || []); setPeople((pp.data || []).map((p) => ({ ...p, roleIds: (aa.data || []).filter((a) => a.profile_id === p.id).map((a) => a.role_id) }))); setRoles(rr.data || [])
    }
  }, [canProgress])
  useEffect(() => { load() }, [load])
  useEffect(() => { setDraft(steps.filter((s) => s.tour === tour).map((s) => ({ ...s }))); setRemoved([]); setDirty(false) }, [steps, tour])

  const tours = useMemo(() => {
    const t = [...new Set(steps.map((s) => s.tour))].filter((x) => x !== 'sidebar')
    return ['sidebar', ...t.sort((a, b) => (labels[a] || a).localeCompare(labels[b] || b))]
  }, [steps, labels])

  async function saveCfg(k, v) {
    const next = { ...cfg, [k]: v }; setCfg(next)
    const { error } = await supabase.from('guide_settings').update({ cfg: next, updated_at: new Date().toISOString() }).eq('id', true)
    setMsg(error ? { err: true, text: error.message } : { text: 'Saved.' })
    window.dispatchEvent(new Event('cc:guide-reload'))
  }
  const change = (i, k, v) => { setDraft((d) => d.map((s, j) => (j === i ? { ...s, [k]: v } : s))); setDirty(true) }
  const move = (i, dir) => { setDraft((d) => { const n = [...d]; const j = i + dir; if (j < 0 || j >= n.length) return d; [n[i], n[j]] = [n[j], n[i]]; return n }); setDirty(true) }
  const remove = (i) => { setDraft((d) => { const s = d[i]; if (s.id) setRemoved((r) => [...r, s.id]); return d.filter((_, j) => j !== i) }); setDirty(true) }
  const add = () => { setDraft((d) => [...d, { tour, title: '', body: '', target: tour === 'sidebar' ? '' : null, enabled: true }]); setDirty(true) }

  async function saveSteps() {
    if (draft.some((s) => !String(s.title).trim() || !String(s.body).trim())) return setMsg({ err: true, text: 'Every step needs a title and some wording.' })
    if (tour === 'sidebar' && draft.some((s) => !s.target)) return setMsg({ err: true, text: 'Pick what each sidebar stop points at.' })
    setBusy(true); setMsg(null)
    // keep specials where they belong: welcome first, Turri / profile / last card at the end
    const rows = draft.map((s, i) => ({ ...(s.id ? { id: s.id } : {}), tour, title: s.title.trim(), body: s.body.trim(), target: s.target || null, enabled: s.enabled !== false,
      sort: tour === 'sidebar' && s.target === '_welcome' ? 0 : tour === 'sidebar' && ['_turri', '_profile', '_finish'].includes(s.target) ? 900 + i : (i + 1) * 10, updated_at: new Date().toISOString() }))
    let err = null
    if (removed.length) err = (await supabase.from('guide_steps').delete().in('id', removed)).error
    const ins = rows.filter((r) => !r.id), upd = rows.filter((r) => r.id)
    if (!err && upd.length) err = (await supabase.from('guide_steps').upsert(upd)).error
    if (!err && ins.length) err = (await supabase.from('guide_steps').insert(ins)).error
    setBusy(false)
    if (err) return setMsg({ err: true, text: err.message })
    setMsg({ text: 'Saved. People see the new wording the next time the tour runs.' })
    window.dispatchEvent(new Event('cc:guide-reload'))
    load()
  }
  function preview() {
    if (dirty) return setMsg({ err: true, text: 'Save first, then preview.' })
    if (tour !== 'sidebar') navigate(tour)
    setTimeout(() => window.dispatchEvent(new CustomEvent('cc:guide-start', { detail: { tour, preview: true } })), tour === 'sidebar' ? 50 : 900)
  }
  async function restart(scope, ids) {
    const label = scope === 'everyone' ? 'everyone' : scope === 'people' ? people.find((p) => p.id === ids[0])?.full_name : 'everyone on ' + roles.find((r) => r.id === ids[0])?.name
    if (!window.confirm(`Show the Turri guide again for ${label}? They'll get the sidebar tour on their next login and page tours as they open pages.`)) return
    const { data, error } = await supabase.rpc('guide_restart', { p_scope: scope, p_ids: ids || [] })
    setMsg(error ? { err: true, text: error.message } : { text: `Done. Reset ${data || 0} finished tour${data === 1 ? '' : 's'}.` })
    load()
  }

  if (!cfg) return <div className="page-sub">{msg?.text || 'Loading…'}</div>
  const sb = progress.filter((p) => p.tour === 'sidebar')
  const doneIds = new Set(sb.filter((p) => p.status === 'done').map((p) => p.profile_id))
  const skipIds = new Set(sb.filter((p) => p.status === 'skipped').map((p) => p.profile_id))
  const notYet = people.filter((p) => !doneIds.has(p.id) && !skipIds.has(p.id))
  const listFor = (k) => (k === 'done' ? people.filter((p) => doneIds.has(p.id)) : k === 'skipped' ? people.filter((p) => skipIds.has(p.id)) : notYet)
  const Toggle = ({ k, label, sub }) => (
    <label style={{ ...box, display: 'flex', alignItems: 'center', gap: 12, cursor: canEdit ? 'pointer' : 'default' }}>
      <input type="checkbox" checked={cfg[k] !== false} disabled={!canEdit} onChange={(e) => saveCfg(k, e.target.checked)} style={{ width: 18, height: 18 }} />
      <span><b style={{ fontSize: 13.5 }}>{label}</b><span style={{ display: 'block', fontSize: 12, color: 'var(--ink-soft)' }}>{sub}</span></span>
    </label>
  )

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1200 }}>
      <div>
        <h1 className="page-title" style={{ margin: 0 }}>Turri guide</h1>
        <p className="page-sub" style={{ margin: '4px 0 0' }}>Turri walks each person through their menu on their first login, then gives a short tour of a page the first time they open it. People only get stops for tabs their role can open. Anyone can replay it from the profile menu → <b>Show me around</b>.</p>
      </div>
      {msg && <div role="status" style={{ fontSize: 13.5, color: msg.err ? 'var(--failed)' : 'var(--passed)' }}>{msg.text}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        <Toggle k="sidebar_on" label="Sidebar tour on first login" sub="Walks through each tab they can open" />
        <Toggle k="pages_on" label="Page tours on first visit" sub="A short tour the first time they open a page" />
        <Toggle k="ask_on" label='"Ask Turri" box on the tour card' sub="Questions go to the Turri assistant" />
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ ...box, flex: '1 1 240px', maxWidth: 300, display: 'grid', gap: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)', padding: '2px 8px' }}>Tours</div>
          {tours.map((t) => {
            const n = steps.filter((s) => s.tour === t).length
            return (
              <button key={t} type="button" onClick={() => (dirty && !window.confirm('Leave without saving your changes?') ? null : setTour(t))}
                style={{ textAlign: 'left', border: 0, borderRadius: 8, padding: '9px 10px', font: 'inherit', fontSize: 13.5, cursor: 'pointer', background: tour === t ? 'var(--accent-bg)' : 'transparent', color: tour === t ? 'var(--accent)' : 'var(--ink)', fontWeight: tour === t ? 700 : 500 }}>
                {tourName(t, labels)} <span style={{ color: 'var(--ink-soft)', fontWeight: 400 }}>· {n}</span>
              </button>
            )
          })}
          {canEdit && (
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <select style={{ ...inp, flex: 1, minWidth: 0 }} value={newPage} onChange={(e) => setNewPage(e.target.value)} aria-label="Add a page tour">
                <option value="">+ Add a page tour…</option>
                {pages.filter(([to]) => !tours.includes(to)).map(([to, l]) => <option key={to} value={to}>{l}</option>)}
              </select>
              <button type="button" className="btn btn-ghost" disabled={!newPage} onClick={() => { setTour(newPage); setNewPage(''); setTimeout(() => { setDraft([{ tour: newPage, title: labels[newPage] || '', body: '', target: null, enabled: true }]); setDirty(true) }, 0) }}>Add</button>
            </div>
          )}
        </div>

        <div style={{ ...box, flex: '999 1 560px', minWidth: 0, display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 16, flex: 1 }}>{tourName(tour, labels)}</b>
            <button type="button" className="btn btn-ghost" onClick={preview}>Preview it</button>
            {canEdit && <button type="button" className="btn btn-ghost" onClick={add}>+ Add a step</button>}
            {canEdit && <button type="button" className="btn btn-primary" disabled={!dirty || busy} onClick={saveSteps}>{busy ? 'Saving…' : 'Save'}</button>}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>
            {tour === 'sidebar'
              ? 'Tab stops play in each person’s own menu order. A stop for a tab someone can’t open is skipped for them. Write {first} for their first name.'
              : 'Shows the first time someone opens this page. "Points at" is optional: a CSS selector to highlight, or blank to keep the card in the middle.'}
          </div>
          {draft.length === 0 && <div className="page-sub">No steps yet.</div>}
          {draft.map((s, i) => (
            <div key={s.id || 'n' + i} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, display: 'grid', gap: 8, opacity: s.enabled === false ? 0.55 : 1 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--ink-soft)', width: 22 }}>{i + 1}</span>
                <input style={{ ...inp, flex: '1 1 200px', fontWeight: 600 }} value={s.title} disabled={!canEdit} placeholder="Title" aria-label={'Step ' + (i + 1) + ' title'} onChange={(e) => change(i, 'title', e.target.value)} />
                {tour === 'sidebar' ? (
                  <select style={{ ...inp, flex: '1 1 200px' }} value={s.target || ''} disabled={!canEdit} aria-label={'Step ' + (i + 1) + ' points at'} onChange={(e) => change(i, 'target', e.target.value)}>
                    <option value="">Points at…</option>
                    <optgroup label="Special">{SPECIALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
                    <optgroup label="Sidebar tab">{pages.map(([to, l]) => <option key={to} value={to}>{l} ({to})</option>)}</optgroup>
                  </select>
                ) : (
                  <input style={{ ...inp, flex: '1 1 200px' }} value={s.target || ''} disabled={!canEdit} placeholder="Points at (optional CSS selector)" aria-label={'Step ' + (i + 1) + ' points at'} onChange={(e) => change(i, 'target', e.target.value)} />
                )}
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={s.enabled !== false} disabled={!canEdit} onChange={(e) => change(i, 'enabled', e.target.checked)} />Show</label>
                {canEdit && <>
                  <button type="button" className="btn btn-ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} style={{ padding: '4px 8px' }}>↑</button>
                  <button type="button" className="btn btn-ghost" aria-label="Move down" disabled={i === draft.length - 1} onClick={() => move(i, 1)} style={{ padding: '4px 8px' }}>↓</button>
                  <button type="button" className="btn btn-ghost" aria-label="Remove step" onClick={() => remove(i)} style={{ padding: '4px 8px', color: 'var(--failed)' }}>×</button>
                </>}
              </div>
              <textarea style={{ ...inp, width: '100%', minHeight: 60, resize: 'vertical' }} value={s.body} disabled={!canEdit} placeholder="What Turri says" aria-label={'Step ' + (i + 1) + ' wording'} onChange={(e) => change(i, 'body', e.target.value)} />
            </div>
          ))}
        </div>
      </div>

      {canProgress && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
          <div style={{ ...box, display: 'grid', gap: 10 }}>
            <b style={{ fontSize: 14 }}>Who's seen the sidebar tour</b>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {[['done', 'finished', doneIds.size], ['skipped', 'skipped', skipIds.size], ['notyet', 'not yet', notYet.length]].map(([k, l, n]) => (
                <button key={k} type="button" onClick={() => setShowList(showList === k ? '' : k)} aria-expanded={showList === k} className="btn btn-ghost" style={{ fontSize: 13 }}><b>{n}</b>&nbsp;{l}</button>
              ))}
            </div>
            {showList && <div style={{ fontSize: 13, lineHeight: 1.7, maxHeight: 180, overflowY: 'auto' }}>{listFor(showList).map((p) => p.full_name).join(', ') || 'Nobody.'}</div>}
          </div>
          {canEdit && (
            <div style={{ ...box, display: 'grid', gap: 10 }}>
              <b style={{ fontSize: 14 }}>Show it again</b>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <select style={{ ...inp, flex: 1, minWidth: 160 }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person"><option value="">Pick a person…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
                <button type="button" className="btn btn-ghost" disabled={!who} onClick={() => restart('people', [who])}>Restart for them</button>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <select style={{ ...inp, flex: 1, minWidth: 160 }} value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role"><option value="">Pick a role…</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
                <button type="button" className="btn btn-ghost" disabled={!role} onClick={() => restart('roles', [role])}>Restart for the role</button>
              </div>
              <button type="button" className="btn btn-ghost" onClick={() => restart('everyone')} style={{ justifySelf: 'start' }}>Restart for everyone</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
