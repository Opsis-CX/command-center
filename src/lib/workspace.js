// Workspace = which client the merged Command Center is looking at (Becky's "one platform" mockup, 11/24).
// '' = Opsis CX itself (Command Center pages only). A client id = that client's portal pages open inside
// Command Center (/w/<page>). The list comes from my_portals() → can_view_portal(), so people only ever
// see the workspaces they're allowed to open. The choice is remembered per browser.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// Opsis CX is a workspace too (Brittney 11/27): our own portal tools (QA settings, KB, call flow…) use this client row.
export const OPSIS_CX = '9726e6eb-1364-4dba-8ddb-10c07a408ecb'
const KEY = 'cc_workspace'
const EVT = 'cc-workspace'
let _list = null
let _all = []
let _loading = null

// 12/10 (Brittney): Command Center no longer switches over to a client. Client workspaces open in a pop-up or a
// new tab from the profile menu, so the in-app workspace is always Opsis CX. Any old saved choice is cleared.
try { localStorage.removeItem(KEY) } catch { /* private window */ }
export function getWorkspace() {
  return ''
}
export function setWorkspace() {
  try { localStorage.removeItem(KEY) } catch { /* private window */ }
  window.dispatchEvent(new CustomEvent(EVT, { detail: '' }))
}
// A new client portal (Clients → Add client) shows in the Workspace menu right away, no page refresh.
export function refreshWorkspaces() {
  _list = null; _loading = null
  return loadWorkspaces().then(l => { window.dispatchEvent(new CustomEvent('cc-ws-list')); return l })
}
export function loadWorkspaces() {
  if (_list) return Promise.resolve(_list)
  if (!_loading) {
    _loading = supabase.rpc('my_portals').then(({ data, error }) => {
      _loading = null
      if (error) return []
      _all = data || []
      _list = _all.filter(p => p.client_id !== OPSIS_CX)   // Opsis CX is listed on its own, never as a client
      return _list
    })
  }
  return _loading
}
// { id, list, current, set } — current is the my_portals row for the chosen workspace (or null).
// local = true (12/14): a setup page's own client picker (Business reviews, Wallboard, Supervisor setup). It only changes
// which client that page edits; Command Center itself stays on Opsis CX (the 12/10 rule above).
export function useWorkspace(opts) {
  const local = !!(opts && opts.local)
  const [id, setId] = useState(getWorkspace())
  const [list, setList] = useState(_list)
  useEffect(() => {
    let on = true
    loadWorkspaces().then(l => { if (on) setList(l) })
    const h = (e) => { if (!local) setId(e.detail || '') }
    const r = () => setList(_list)
    window.addEventListener(EVT, h); window.addEventListener('cc-ws-list', r)
    return () => { on = false; window.removeEventListener(EVT, h); window.removeEventListener('cc-ws-list', r) }
  }, [local])
  const current = (list || []).find(p => p.client_id === id) || null
  const cid = current ? id : ''
  // clientId: whose portal tools to open — the picked client, or Opsis CX's own (when this person can open it)
  const opsisOk = _all.some(p => p.client_id === OPSIS_CX)
  return { id: cid, list, current, set: local ? (v) => setId(v || '') : setWorkspace, clientId: cid || (opsisOk ? OPSIS_CX : ''), name: current ? current.name : 'Opsis CX', opsisOk }
}
