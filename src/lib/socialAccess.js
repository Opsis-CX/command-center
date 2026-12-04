// Social page access (2026-12-04): admins + anyone in public.social_users.
// Asks the DB helper can_use_social() once per page load; App route + Sidebar share the result.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

let cachePromise = null
let cacheValue // undefined until first resolve, then boolean

// Returns null while checking, then true/false.
export function useSocialAccess() {
  const [ok, setOk] = useState(cacheValue === undefined ? null : cacheValue)
  useEffect(() => {
    let alive = true
    if (cacheValue !== undefined) { setOk(cacheValue); return }
    if (!cachePromise) {
      cachePromise = supabase.rpc('can_use_social')
        .then(({ data, error }) => { cacheValue = (!error && data === true); return cacheValue })
        .catch(() => { cachePromise = null; return false })
    }
    cachePromise.then((v) => { if (alive) setOk(v) })
    return () => { alive = false }
  }, [])
  return ok
}
