// ============================================================
//  RecordedCalls — "Calls with recordings" card at the top of AI QA on new portals (Becky 12/17:
//  "Shouldn't there be some call recordings in Call Reviews? Even if just the top 5?").
//  Each row opens the call review (data-call is handled by the portal's own click handler).
//  Data: ov_recorded_calls(client, limit).
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const ACC = 'var(--gd, #00728A)'
const MUT = 'light-dark(#5b6b73, #9fb4bb)'
const LINE = 'light-dark(#e5eaee, #263238)'
const mmss = s => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)

export default function RecordedCalls({ clientId }) {
  const [d, setD] = useState(null)
  const [all, setAll] = useState(false)
  useEffect(() => { supabase.rpc('ov_recorded_calls', { p_client: clientId, p_limit: all ? 60 : 5 }).then(({ data }) => setD(data || null)) }, [clientId, all])
  if (!d || !(d.rows || []).length) return null
  return (
    <div className="oq-card" style={{ padding: '16px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 99, background: ACC, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 14 }}>▶</span>
        <div style={{ flex: 1 }}>
          <h2 className="ttl" style={{ margin: 0 }}>Calls with recordings</h2>
          <p className="sub" style={{ margin: 0 }}>Listen to the call, read the transcript and see how it was scored. {d.total} recorded calls{all ? '' : ' · newest 5'}.</p>
        </div>
        <button className="sel" onClick={() => setAll(a => !a)}>{all ? 'Show 5' : `See all ${d.total}`}</button>
      </div>
      <div style={{ marginTop: 8 }}>
        {d.rows.map(r => (
          <button key={r.review_id} data-call={r.review_id} className="click"
            style={{ all: 'unset', boxSizing: 'border-box', cursor: 'pointer', width: '100%', display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr) auto auto', gap: 12, alignItems: 'center', padding: '10px 0', borderTop: `1px solid ${LINE}` }}>
            <span style={{ fontSize: 12.5, color: MUT }}>{new Date(r.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            <span style={{ minWidth: 0 }}><b>{r.agent || 'Agent'}</b> · {r.customer || 'Caller'}{r.screen ? <span style={{ fontSize: 12, color: MUT }}> · 🖥 screen recording too</span> : null}
              <div style={{ fontSize: 12.5, color: MUT, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.summary}</div></span>
            <span className="pill" style={{ background: 'light-dark(#EEF2F4, #1a2327)' }}>{r.score != null ? `${r.score}%` : '—'}</span>
            <span style={{ fontSize: 13, color: ACC, fontWeight: 700, whiteSpace: 'nowrap' }}>▶ {mmss(r.secs)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
