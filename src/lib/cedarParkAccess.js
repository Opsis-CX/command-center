// Cedar Park form access (Becky 12/22): the whole team except agents, plus each agent once they pass the Cedar Park certification.
// Asks the database (cp_form_ok), which checks the same rule on every save and lookup.
// Someone who isn't in yet is checked again when they come back to the tab, so passing the quiz opens the page.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

let value = null                    // null while checking
let asking = null
const listeners = new Set()
function ask() {
  if (!asking) asking = supabase.rpc('cp_form_ok').then(({ data, error }) => { value = !error && data === true }, () => { value = false })
    .then(() => { asking = null; listeners.forEach(f => f(value)) })
}
export function useCedarParkAccess() {
  const [ok, setOk] = useState(value)
  useEffect(() => {
    listeners.add(setOk)
    if (value === null) ask(); else setOk(value)
    const again = () => { if (document.visibilityState === 'visible' && value === false) ask() }
    document.addEventListener('visibilitychange', again)
    return () => { listeners.delete(setOk); document.removeEventListener('visibilitychange', again) }
  }, [])
  return ok
}
