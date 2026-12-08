// Turri requests tab (Brittney 12/8): only Turri's approvers (turri_settings.approver_ids —
// Brittney, Becky, Corinne) see it in the sidebar. The database decides (is_turri_approver).
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

let cached = null // null = not checked yet
export function useTurriApprover() {
  const [ok, setOk] = useState(cached)
  useEffect(() => {
    if (cached !== null) return
    let on = true
    supabase.rpc('is_turri_approver').then(({ data, error }) => {
      cached = !error && data === true
      if (on) setOk(cached)
    })
    return () => { on = false }
  }, [])
  return ok
}
