// Tools & plans (Brittney 12/3, STAGING): which built-in tabs are turned off — or not in the plan — for the workspace
// you're in (the client picked in Workspace, else Opsis CX). Hidden tabs leave the sidebar and their pages show a
// "turned off" note. Data: workspace_tabs_get / workspace_tabs_set (Admin settings → Tools & plans).
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useWorkspace, OPSIS_CX } from './workspace'
import { NAV_CATALOG } from '../components/Sidebar'

// Becky 12/16: new client workspaces start as a bare skeleton (clients.tools_default_off). There, every tab is off
// except the ones turned on in Tools & plans. Existing workspaces keep the old rule (on unless turned off).
function norm(data) {
  const on = data?.on || []
  const off = data?.default_off ? Object.keys(NAV_CATALOG).filter(p => !on.includes(p)) : (data?.off || [])
  return { off, locked: data?.locked || [], changes: data?.changes || [], defaultOff: !!data?.default_off }
}

const cache = new Map()   // workspace id → { off: [], locked: [], changes: [] }
const EVT = 'cc-workspace-tabs'

export async function loadWorkspaceTabs(ws, force) {
  if (!force && cache.has(ws)) return cache.get(ws)
  const { data, error } = await supabase.rpc('workspace_tabs_get', { p_ws: ws })
  const v = error ? { off: [], locked: [], changes: [] } : norm(data)
  cache.set(ws, v)
  return v
}
export function setWorkspaceTabsCache(ws, v) {
  cache.set(ws, norm(v))
  window.dispatchEvent(new CustomEvent(EVT, { detail: ws }))
}

// Is this page (or a page under it, like /scorecard/mine under /scorecard) turned off?
export function offMatch(off, path) {
  if (!path || !off) return null
  return [...off].find(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '?')) || null
}

export function useWorkspaceTabs() {
  const { id } = useWorkspace()
  const ws = id || OPSIS_CX
  const [st, setSt] = useState(() => cache.get(ws) || null)
  useEffect(() => {
    let live = true
    loadWorkspaceTabs(ws).then(v => { if (live) setSt(v) })
    const on = (e) => { if (e.detail === ws) setSt(cache.get(ws)) }
    window.addEventListener(EVT, on)
    return () => { live = false; window.removeEventListener(EVT, on) }
  }, [ws])
  return {
    ws,
    loaded: !!st,
    off: new Set(st?.off || []),
    locked: new Set(st?.locked || []),
    changes: st?.changes || [],
  }
}
