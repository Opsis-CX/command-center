// Team Drive access (2026-12-18): staff only — no agents, no clients.
// Asks the DB helper is_staff() once per page load; App route + Sidebar share the result.
// The database enforces the same rule on every Team Drive table and file (drive_access()).
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

let cachePromise = null
let cacheValue // undefined until first resolve, then boolean

// Returns null while checking, then true/false.
export function useDriveAccess() {
  const [ok, setOk] = useState(cacheValue === undefined ? null : cacheValue)
  useEffect(() => {
    let alive = true
    if (cacheValue !== undefined) { setOk(cacheValue); return }
    if (!cachePromise) {
      cachePromise = supabase.rpc('is_staff')
        .then(({ data, error }) => { cacheValue = (!error && data === true); return cacheValue })
        .catch(() => { cachePromise = null; return false })
    }
    cachePromise.then((v) => { if (alive) setOk(v) })
    return () => { alive = false }
  }, [])
  return ok
}
