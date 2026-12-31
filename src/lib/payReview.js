// Weekly invoice review (Becky 12/31). The database decides (pay_access): mine = this agent has an invoice they can see,
// admin = Becky and Corinne (pay_review_settings.viewers).
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

let value = null, asking = null
const none = { mine: false, admin: false }
const listeners = new Set()
export function refreshPayReview() {
  if (!asking) asking = supabase.rpc('pay_access').then(({ data, error }) => { value = !error && data ? data : none }, () => { value = value || none })
    .then(() => { asking = null; listeners.forEach(f => f(value)) })
  return asking
}
export function usePayReview() {
  const [v, setV] = useState(value)
  useEffect(() => { listeners.add(setV); if (value === null) refreshPayReview(); else setV(value); return () => { listeners.delete(setV) } }, [])
  return v
}
export const cents = (c) => (Number(c || 0) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const d0 = (s) => new Date(s + 'T12:00:00')
export const dayText = (s) => d0(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
export const weekText = (s) => { const a = d0(s), b = d0(s); b.setDate(b.getDate() + 6); const f = { month: 'short', day: 'numeric' }; return `${a.toLocaleDateString('en-US', f)} – ${b.toLocaleDateString('en-US', { ...f, year: 'numeric' })}` }
export const whenText = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'
export const shortWhen = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
