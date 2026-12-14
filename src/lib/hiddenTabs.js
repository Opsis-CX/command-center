// ============================================================
// Tabs that are off or hidden (Brittney 12/7): a tab turned off in Tools & plans (Opsis CX) or hidden in the
// Sidebar menu takes its boxes (perm_catalog.tab_path) and its Configuration page with it. Nothing checked is
// lost — the boxes come back exactly as they were when the tab is visible again.
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { OPSIS_CX } from './workspace'
import { NAV_CATALOG } from '../components/Sidebar'

let _cache = null
export async function loadHiddenTabs(force) {
  if (_cache && !force) return _cache
  const [nav, tabs] = await Promise.all([
    supabase.from('nav_layouts').select('layout').eq('id', 'default').maybeSingle(),
    supabase.rpc('workspace_tabs_get', { p_ws: OPSIS_CX }),
  ])
  const paths = new Set([...(nav.data?.layout?.hidden || []), ...((tabs.data && tabs.data.off) || [])])
  _cache = { paths, label: (p) => NAV_CATALOG[p]?.label || p }
  return _cache
}

export function useHiddenTabs() {
  const [h, setH] = useState(_cache)
  useEffect(() => {
    let on = true
    loadHiddenTabs(true).then(v => { if (on) setH(v) }).catch(() => {})
    return () => { on = false }
  }, [])
  return h
}

// Boxes whose tab is off or hidden are left out; returns { visible, hiddenTabs: [labels] }.
export function splitCatalog(catalog, hidden) {
  if (!hidden) return { visible: catalog, hiddenTabs: [] }
  const out = new Set()
  const visible = catalog.filter(c => { if (c.tab_path && hidden.paths.has(c.tab_path)) { out.add(c.tab_path); return false } return true })
  return { visible, hiddenTabs: [...hidden.paths].map(hidden.label) }
}
