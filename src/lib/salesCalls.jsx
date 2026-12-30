// Calling leads from Sales (12/30/2026, Tiffany's direct line).
//  <CallDeal>  a Call button next to a lead's number. Shows only for people who can dial (admins, or anyone with a direct line).
//  logDealCall Calls placed here are logged on the lead automatically when they end. If the person then uses "Log call", the
//              outcome and notes go on that same entry instead of counting the call twice.
import { supabase } from './supabase'
import { useVoice } from './voice'

export const AUTO_CALL = 'Called from Command Center'

export function CallDeal({ deal, which = 'contact' }) {
  const v = useVoice()
  const number = which === 'company' ? deal.company_phone : deal.contact_phone
  if (!v?.canDialNumbers || !number) return null
  const off = v.busy || v.incoming
  const who = which === 'company' ? deal.organization : (deal.contact_person || deal.organization)
  return (
    <button type="button" disabled={off} onClick={() => v.callDeal(deal.id, who, which)} aria-label={`Call ${who || 'this lead'}`}
      style={{ border: 0, borderRadius: 7, background: off ? 'rgba(100,116,139,0.25)' : '#16a34a', color: '#fff', fontSize: 12.5, fontWeight: 700, padding: '4px 11px', cursor: off ? 'default' : 'pointer', fontFamily: 'inherit' }}>
      📞 Call
    </button>
  )
}

export async function logDealCall(row) {
  if (row.kind === 'call' && row.actor_id) {
    const { data } = await supabase.from('deal_activities').select('id').eq('deal_id', row.deal_id).eq('actor_id', row.actor_id)
      .eq('kind', 'call').eq('subject', AUTO_CALL).is('body', null).gte('created_at', new Date(Date.now() - 2 * 3600e3).toISOString())
      .order('created_at', { ascending: false }).limit(1)
    if (data?.[0]) return supabase.from('deal_activities').update({ outcome: row.outcome, body: row.body || 'Outcome added by hand' }).eq('id', data[0].id)
  }
  return supabase.from('deal_activities').insert(row)
}
