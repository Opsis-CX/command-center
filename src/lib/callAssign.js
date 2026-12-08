import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// Is this person on a dialer campaign / an inbound line? (Brittney 12/8)
// My phone and the Dialer only show for people who are on one — unless they have the box
// "phone.anytime" (See My phone and the Dialer without being on a line or campaign).
let cache = null, pending = null
export function useCallAssignments(userId) {
  const [st, setSt] = useState(cache && cache.uid === userId ? cache : { uid: userId, onCampaign: false, inQueue: false, loaded: false })
  useEffect(() => {
    if (!userId) return
    if (cache && cache.uid === userId) { setSt(cache); return }
    let on = true
    if (!pending || pending.uid !== userId) {
      const p = Promise.all([
        supabase.from('dial_campaign_agents').select('campaign_id').eq('profile_id', userId).limit(1),
        supabase.from('inbound_queue_members').select('line_id').eq('profile_id', userId).limit(1).then(r => r, () => ({ data: [] })),
      ]).then(([a, b]) => (cache = { uid: userId, onCampaign: !!(a.data && a.data.length), inQueue: !!(b.data && b.data.length), loaded: true }))
      pending = { uid: userId, p }
    }
    pending.p.then(v => { if (on) setSt(v) })
    return () => { on = false }
  }, [userId])
  return st
}
