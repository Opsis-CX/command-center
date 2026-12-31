// Agent coaching hub access (Becky 12/30). The database decides (ah_access): mine = the hub is on for this agent,
// staff = coaches and owners, practice = AI practice/redo calls are turned on. Opsis CX only; GarageCo's portal has its own.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

let value = null, asking = null
const listeners = new Set()
export function refreshAgentHub() {
  if (!asking) asking = supabase.rpc('ah_access').then(({ data, error }) => { value = !error && data ? data : { mine: false, staff: false, practice: false, open: 0 } }, () => { value = value || { mine: false, staff: false, practice: false, open: 0 } })
    .then(() => { asking = null; listeners.forEach(f => f(value)) })
  return asking
}
export function useAgentHub() {
  const [v, setV] = useState(value)
  useEffect(() => { listeners.add(setV); if (value === null) refreshAgentHub(); else setV(value); return () => { listeners.delete(setV) } }, [])
  return v
}
