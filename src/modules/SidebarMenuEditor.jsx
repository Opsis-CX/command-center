// ============================================================
//  SIDEBAR MENU EDITOR (Brittney 12/1, staging) — Admin settings → Configuration → Sidebar menu
//  Arrange the one-platform sidebar for everyone: move pages and dropdowns up/down or into another group or
//  dropdown, make new groups and dropdowns (sub-menus), rename anything, hide pages. Each kind of change is its
//  own checkbox in Access & Permissions (nav.reorder / nav.rename / nav.groups / nav.hide / nav.reset), the
//  buttons only show for what you're allowed, and nav_layout_save() checks again before saving.
//  Who can SEE a page is still decided by that page's own permission — the menu only decides where it sits.
//  12/8: a page can be made a SUB TAB of another page (it shows under that page in the menu), and any sub tab —
//  under a page or in a dropdown — can be made its own tab again. One level deep: a page that has sub tabs can't
//  itself become a sub tab until its sub tabs are moved out.
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { NAV_CATALOG, NAV_DEFAULT_LAYOUT, useNavLayout } from '../components/Sidebar'

const clone = (x) => JSON.parse(JSON.stringify(x))
const newId = (p) => p + Math.random().toString(36).slice(2, 8)
const TAG = { cc: 'CC', p: 'P', b: 'Both', n: 'New' }
const isDrop = (it) => Array.isArray(it.children) && !NAV_CATALOG[it.id]        // a dropdown (sec-… id)
const hasSubs = (it) => Array.isArray(it.children) && !!NAV_CATALOG[it.id]      // a page with sub tabs

// every page in the app appears exactly once: anything the saved layout doesn't place yet goes to "More"
function normalize(layout) {
  const L = clone(layout && Array.isArray(layout.groups) ? layout : NAV_DEFAULT_LAYOUT)
  L.hidden = L.hidden || []
  const seen = new Set()
  for (const g of L.groups) {
    g.items = (g.items || []).filter(it => {
      if (isDrop(it)) { it.children = it.children.filter(c => NAV_CATALOG[c.id] && !seen.has(c.id) && seen.add(c.id)); return true }
      const keep = NAV_CATALOG[it.id] && !seen.has(it.id) && seen.add(it.id)
      if (keep && Array.isArray(it.children)) {
        it.children = it.children.filter(c => NAV_CATALOG[c.id] && !seen.has(c.id) && seen.add(c.id)).map(c => { delete c.children; return c })
        if (!it.children.length) delete it.children
      }
      return keep
    })
  }
  const rest = Object.keys(NAV_CATALOG).filter(k => !seen.has(k))
  if (rest.length) {
    let more = L.groups.find(g => g.id === 'g-more')
    if (!more) { more = { id: 'g-more', label: 'More', items: [] }; L.groups.push(more) }
    rest.forEach(k => more.items.push({ id: k }))
  }
  return L
}

export default function SidebarMenuEditor() {
  const { isAdmin, level, roles } = useAuth()
  const saved = useNavLayout()
  const owner = level >= 100 || (roles || []).includes('owner')
  const can = useMemo(() => {
    const k = (key) => (usingNewPermissions() ? hasPerm(key) : !!(isAdmin || owner))
    return { reorder: k('nav.reorder'), rename: k('nav.rename'), groups: k('nav.groups'), hide: k('nav.hide'), reset: k('nav.reset') }
  }, [isAdmin, owner])
  const [draft, setDraft] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)   // {ok, text}

  useEffect(() => { if (saved.loaded && !dirty) setDraft(normalize(saved.layout)) }, [saved.loaded, saved.layout]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!draft) return <p className="page-sub">Loading…</p>
  // after any change, a page whose last sub tab left goes back to a plain page
  const tidy = (n) => { for (const g of n.groups) for (const it of g.items) if (hasSubs(it) && !it.children.length) delete it.children }
  const change = (fn) => { setDraft(d => { const n = clone(d); fn(n); tidy(n); return n }); setDirty(true); setMsg(null) }
  const hidden = new Set(draft.hidden)

  // where can things go: every group, and every dropdown
  const targets = draft.groups.flatMap(g => [{ key: g.id, label: g.label || '(no title)' },
    ...g.items.filter(isDrop).map(it => ({ key: it.id, label: `${g.label || '(no title)'} › ${it.label}`, sec: true }))])
  // pages that can take sub tabs: every top-level page (not a dropdown)
  const parentPages = draft.groups.flatMap(g => g.items.filter(it => !isDrop(it)).map(it => ({ key: it.id, label: `${g.label || '(no title)'} › ${it.label || NAV_CATALOG[it.id]?.label}` })))
  const findList = (d, id) => {
    for (const g of d.groups) {
      if (g.id === id) return g.items
      for (const it of g.items) if (it.id === id && isDrop(it)) return it.children
    }
    return null
  }
  const locate = (d, id) => {
    for (const g of d.groups) {
      const i = g.items.findIndex(it => it.id === id)
      if (i >= 0) return { list: g.items, i, parent: g.id }
      for (const it of g.items) if (Array.isArray(it.children)) {
        const j = it.children.findIndex(c => c.id === id)
        if (j >= 0) return { list: it.children, i: j, parent: it.id }
      }
    }
    return null
  }
  const move = (id, dir) => change(d => { const at = locate(d, id); const j = at.i + dir; if (j < 0 || j >= at.list.length) return; const [x] = at.list.splice(at.i, 1); at.list.splice(j, 0, x) })
  const moveTo = (id, target) => change(d => {
    const at = locate(d, id); if (!at || at.parent === target) return
    const x = at.list[at.i]
    // dropdowns live in groups, not inside other dropdowns
    if (Array.isArray(x.children) && !d.groups.some(g => g.id === target)) return
    const dest = findList(d, target); if (!dest) return
    at.list.splice(at.i, 1); dest.push(x)
  })
  const moveGroup = (gi, dir) => change(d => { const j = gi + dir; if (j < 0 || j >= d.groups.length) return; const [g] = d.groups.splice(gi, 1); d.groups.splice(j, 0, g) })
  const rename = (id, label) => change(d => {
    const g = d.groups.find(x => x.id === id); if (g) { g.label = label; return }
    const at = locate(d, id); if (!at) return
    const x = at.list[at.i]
    if (isDrop(x)) x.label = label || 'Menu'
    else if (!label || label === NAV_CATALOG[id]?.label) delete x.label
    else x.label = label
  })
  const toggleHide = (id) => change(d => { d.hidden = d.hidden.includes(id) ? d.hidden.filter(h => h !== id) : [...d.hidden, id] })
  const addGroup = () => change(d => { d.groups.push({ id: newId('g-'), label: 'New group', items: [] }) })
  const addDropdown = (gid) => change(d => { d.groups.find(g => g.id === gid).items.push({ id: newId('sec-'), label: 'New dropdown', ic: '📁', children: [] }) })
  const removeGroup = (gi) => change(d => { if (!d.groups[gi].items.length) d.groups.splice(gi, 1) })
  // 12/8: make a page a sub tab of another page
  const makeSub = (id, parentId) => change(d => {
    const at = locate(d, id); if (!at || id === parentId) return
    const x = at.list[at.i]; if (Array.isArray(x.children)) return
    let parent = null
    for (const g of d.groups) { parent = g.items.find(it => it.id === parentId && !isDrop(it)); if (parent) break }
    if (!parent) return
    at.list.splice(at.i, 1)
    parent.children = [...(parent.children || []), x]
  })
  // 12/8: a sub tab (under a page or in a dropdown) becomes its own tab, right below where it was
  const makeStandalone = (id) => change(d => {
    for (const g of d.groups) {
      const pi = g.items.findIndex(it => Array.isArray(it.children) && it.children.some(c => c.id === id))
      if (pi < 0) continue
      const parent = g.items[pi], ci = parent.children.findIndex(c => c.id === id)
      const [x] = parent.children.splice(ci, 1)
      g.items.splice(pi + 1, 0, x)
      if (hasSubs(parent) && !parent.children.length) delete parent.children
      return
    }
  })
  const removeDropdown = (id) => change(d => { const at = locate(d, id); const sec = at.list[at.i]; at.list.splice(at.i, 1, ...sec.children.map(c => c)) })

  const save = async (layout) => {
    setBusy(true); setMsg(null)
    const body = layout === null ? null : { ...layout, _default: NAV_DEFAULT_LAYOUT }
    const { error } = await supabase.rpc('nav_layout_save', { p_layout: body, p_base: saved.updated_at })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message.replace(/^Not allowed: /, "You don't have permission for: ").replace(/nav\.(\w+)/g, (_, k) => ({ reorder: 'moving things', rename: 'renaming', groups: 'adding/removing groups and dropdowns', hide: 'hiding pages', reset: 'resetting' }[k] || k)) }); return }
    setDirty(false)
    window.dispatchEvent(new Event('cc-nav-layout'))
    setMsg({ ok: true, text: layout === null ? 'Menu reset to the original layout.' : 'Saved. Everyone sees the new menu the next time their page loads.' })
  }

  const renderRow = (it, inSec) => {
    const c = NAV_CATALOG[it.id]
    const isHidden = hidden.has(it.id)
    return (
      <div key={it.id} className={'sme-row' + (isHidden ? ' sme-hidden' : '')} style={inSec ? { marginLeft: 28 } : null}>
        <span className="sme-ic" aria-hidden="true">{c.ic}</span>
        {can.rename
          ? <input className="sme-input" value={it.label ?? c.label} onChange={e => rename(it.id, e.target.value)} aria-label={`Name for ${c.label}`} />
          : <span className="sme-name">{it.label || c.label}</span>}
        {it.label && it.label !== c.label && <small className="sme-orig" title="Original name">{c.label}</small>}
        {c.tag && <span className={'nav-tag nav-tag-' + c.tag}>{TAG[c.tag]}</span>}
        {isHidden && <span className="ov-pill ov-flat">Hidden</span>}
        <span className="sme-tools">
          {can.reorder && <>
            <button type="button" className="sme-btn" onClick={() => move(it.id, -1)} aria-label={`Move ${c.label} up`} title="Move up">↑</button>
            <button type="button" className="sme-btn" onClick={() => move(it.id, 1)} aria-label={`Move ${c.label} down`} title="Move down">↓</button>
            <select className="sme-move" value="" onChange={e => e.target.value && moveTo(it.id, e.target.value)} aria-label={`Move ${c.label} to`}>
              <option value="">Move to…</option>
              {targets.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </>}
          {can.reorder && (inSec
            ? <button type="button" className="sme-btn sme-wide" onClick={() => makeStandalone(it.id)} title="Take it out and make it its own tab">Make its own tab</button>
            : !hasSubs(it) && <select className="sme-move" value="" onChange={e => e.target.value && makeSub(it.id, e.target.value)} aria-label={`Make ${c.label} a sub tab of`}>
                <option value="">Make a sub tab of…</option>
                {parentPages.filter(t => t.key !== it.id).map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>)}
          {/* 12/14 (Brittney): no hiding here — turning a tab off is Tools & plans. Pages hidden before can still be shown. */}
          {can.hide && isHidden && <button type="button" className="sme-btn sme-wide" onClick={() => toggleHide(it.id)}>Show</button>}
        </span>
      </div>
    )
  }
  const renderPage = (it) => hasSubs(it) ? (
    <div key={it.id} className="sme-sec">
      {renderRow(it, false)}
      <div className="page-sub" style={{ margin: '0 0 4px 28px', fontSize: 12 }}>Sub tabs · {it.children.length} (show under {it.label || NAV_CATALOG[it.id].label} in the menu)</div>
      {it.children.map(c => renderRow(c, true))}
    </div>
  ) : renderRow(it, false)

  return (
    <div className="sme">
      <h1 className="page-title">Sidebar menu</h1>
      <p className="page-sub" style={{ maxWidth: 760 }}>
        Arrange the menu on the left for everyone. Move pages up and down or into another group or dropdown, make new
        groups and dropdowns, and rename anything. To turn a tab off, use Admin settings → Tools & plans. Use “Make a sub tab of…” to tuck a page under another page,
        and “Make its own tab” to bring a sub tab back out. People still only see the pages their role allows.
      </p>
      {saved.updated_at && <p className="page-sub" style={{ fontSize: 12.5 }}>Last changed {new Date(saved.updated_at).toLocaleString()}{saved.updated_by ? ` by ${saved.updated_by}` : ''}.</p>}
      {!Object.values(can).some(Boolean) && <div className="ov-banner">You can look at the menu layout here, but your role can't change it.</div>}

      <div className="sme-bar">
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={() => save(draft)}>{busy ? 'Saving…' : 'Save menu'}</button>
        <button className="btn btn-ghost" disabled={!dirty || busy} onClick={() => { setDraft(normalize(saved.layout)); setDirty(false); setMsg(null) }}>Undo my changes</button>
        {can.groups && <button className="btn btn-ghost" onClick={addGroup}>+ Add group</button>}
        {can.reset && saved.layout && <button className="btn btn-ghost" disabled={busy} onClick={() => { if (window.confirm('Put the menu back to the original layout for everyone?')) save(null) }}>Reset to original</button>}
        {dirty && <span className="ov-pill ov-flat">Not saved yet</span>}
      </div>
      {msg && <div className={'ov-banner' + (msg.ok ? '' : ' ov-err')} style={{ margin: '8px 0' }}>{msg.text}</div>}

      {draft.groups.map((g, gi) => (
        <section key={g.id} className="card sme-group" aria-label={g.label || 'Group'}>
          <div className="sme-ghead">
            {can.rename
              ? <input className="sme-input sme-gname" value={g.label} onChange={e => rename(g.id, e.target.value)} placeholder="Group title (leave blank for none)" aria-label="Group title" />
              : <b className="sme-gname">{g.label || '(no title)'}</b>}
            <span className="sme-tools">
              {can.reorder && <>
                <button type="button" className="sme-btn" onClick={() => moveGroup(gi, -1)} aria-label={`Move group ${g.label} up`} title="Move group up">↑</button>
                <button type="button" className="sme-btn" onClick={() => moveGroup(gi, 1)} aria-label={`Move group ${g.label} down`} title="Move group down">↓</button>
              </>}
              {can.groups && <button type="button" className="sme-btn sme-wide" onClick={() => addDropdown(g.id)}>+ Dropdown</button>}
              {can.groups && <button type="button" className="sme-btn sme-wide" disabled={g.items.length > 0} title={g.items.length ? 'Move everything out of this group first' : 'Remove this group'} onClick={() => removeGroup(gi)}>Remove group</button>}
            </span>
          </div>
          {g.items.length === 0 && <p className="page-sub" style={{ margin: '6px 0' }}>Empty. Move pages here with "Move to…".</p>}
          {g.items.map(it => isDrop(it) ? (
            <div key={it.id} className="sme-sec">
              <div className="sme-row sme-sechead">
                <span className="sme-ic" aria-hidden="true">{it.ic || '📁'}</span>
                {can.rename
                  ? <input className="sme-input" value={it.label} onChange={e => rename(it.id, e.target.value)} aria-label="Dropdown name" />
                  : <span className="sme-name">{it.label}</span>}
                <span className="ov-pill ov-flat">Dropdown · {it.children.length}</span>
                <span className="sme-tools">
                  {can.reorder && <>
                    <button type="button" className="sme-btn" onClick={() => move(it.id, -1)} aria-label={`Move ${it.label} up`}>↑</button>
                    <button type="button" className="sme-btn" onClick={() => move(it.id, 1)} aria-label={`Move ${it.label} down`}>↓</button>
                    <select className="sme-move" value="" onChange={e => e.target.value && moveTo(it.id, e.target.value)} aria-label={`Move ${it.label} to`}>
                      <option value="">Move to…</option>
                      {targets.filter(t => !t.sec).map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
                    </select>
                  </>}
                  {can.groups && <button type="button" className="sme-btn sme-wide" onClick={() => removeDropdown(it.id)} title="Remove the dropdown; its pages stay in this group">Remove dropdown</button>}
                </span>
              </div>
              {it.children.length === 0 && <p className="page-sub" style={{ margin: '4px 0 8px 28px' }}>Empty dropdown. Move pages into it with "Move to…".</p>}
              {it.children.map(c => renderRow(c, true))}
            </div>
          ) : renderPage(it))}
        </section>
      ))}
    </div>
  )
}
