import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { hasPerm, usingNewPermissions } from './permissions'

// ============================================================
// Profile setup (Admin settings › Configuration › Profiles), Brittney 12/7.
// One shared copy of profile_settings for every screen (Profile, Directory, Get to Know You card).
// The server enforces the rules too (profile_page_data strips hidden fields, gtky_card strips private answers,
// the profiles guard checks who may change what); this only decides what to show.
// ============================================================

export const BUILTIN_QUESTIONS = [
  ['birthday', 'Birthday', '🎂'], ['tshirt_size', 'T-shirt size', '👕'], ['hoodie_size', 'Hoodie size', '🧥'],
  ['favorite_colors', 'Favorite color(s)', '🎨'], ['favorite_drinks', 'Favorite drink(s)', '🥤'], ['favorite_food', 'Favorite food', '🍽️'],
  ['favorite_restaurant', 'Favorite restaurant', '📍'], ['favorite_ice_cream', 'Favorite ice cream', '🍦'], ['favorite_candy', 'Favorite candy', '🍬'],
  ['favorite_snack', 'Favorite snack', '🍿'], ['favorite_scent', 'Favorite scent', '🕯️'], ['coffee_order', 'Coffee / drink order', '☕'],
  ['hobbies', 'Hobbies & interests', '🎯'], ['allergies_dietary', 'Allergies / dietary', '⚠️'], ['fun_fact', 'Fun fact', '✨'],
]
export const QUESTION_ICON = Object.fromEntries(BUILTIN_QUESTIONS.map(([k, , ic]) => [k, ic]))
const DEFAULT_QUESTIONS = BUILTIN_QUESTIONS.map(([key, label]) => ({ key, label, show: true, see: 'everyone' }))

let cache = null
let pending = null
const listeners = new Set()
export function loadProfileSetup(force = false) {
  if (cache && !force) return Promise.resolve(cache)
  if (!pending || force) {
    pending = supabase.from('profile_settings').select('*').eq('id', true).maybeSingle().then(({ data }) => {
      cache = data || {}; pending = null; listeners.forEach(fn => fn(cache)); return cache
    })
  }
  return pending
}

export function useProfileSetup() {
  const [s, setS] = useState(cache)
  useEffect(() => {
    listeners.add(setS); if (!cache) loadProfileSetup()
    return () => listeners.delete(setS)
  }, [])
  const st = s || {}
  const sec = st.sections || {}, fields = st.fields || {}, touches = st.touches || {}, checklist = st.checklist || {}
  return {
    loaded: !!s,
    section: (k) => sec[k] !== false,
    field: (k) => ({ show: fields[k]?.show !== false, see: fields[k]?.see || 'everyone', edit: fields[k]?.edit || (['job_title', 'team', 'manager', 'start_date'].includes(k) ? 'managers' : 'self'), req: !!fields[k]?.req }),
    touch: (k) => touches[k] !== false,
    checklist: { show: checklist.show !== false, photo: checklist.photo !== false, gtky: checklist.gtky !== false },
    questions: (st.gtky?.questions || DEFAULT_QUESTIONS),
    directory: st.directory || { on: true },
    availability: { on: st.availability?.on !== false, edit: st.availability?.edit || 'self', see: st.availability?.see || 'directory', checklist: !!st.availability?.checklist, show_now: st.availability?.show_now !== false },
  }
}

// a Profile box: new permission system = the box; everyone else = today's rule (passed in)
export const profBox = (k, old) => usingNewPermissions() ? hasPerm(k) : old
