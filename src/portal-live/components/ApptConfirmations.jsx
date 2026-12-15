// ============================================================
//  ApptConfirmations — 12/14 (Becky). Portal → Confirmations.
//  Tomorrow's Acumatica appointments (through Switchboard, loaded each afternoon) for locations that have
//  confirmations on. Mode per location: Off · List only (no calls) · AI calls (Opsis turns this on).
//  Until Acumatica can be written to, dispatchers tick "Marked in Acumatica" after confirming / rescheduling there.
//  Data: appt_confirm_list / appt_confirm_mark / appt_confirm_mode_set. First location: Cheney Door · Salina.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const STATUS = {
  listed: ['To confirm', '#EEF2F4', '#445'], skipped: ['Skipped', '#F1EEE8', '#6B6A63'], calling: ['Calling…', '#E1ECFB', '#1D4E9A'],
  confirmed: ['Confirmed', '#E3F2E9', '#1F5A41'], change: ['Wants a change', '#FBE7DC', '#A8441A'], voicemail: ['Voicemail left', '#FFF2D6', '#8A5A00'],
  no_answer: ['Not reached', '#EEF2F4', '#445'], wrong_number: ['Wrong number', '#FBE7DC', '#A8441A'],
}
const fmtPhone = v => { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (v || '') }
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const todayCT = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())
const win = (a, b, tz) => { if (!a) return ''; const f = d => new Date(d).toLocaleTimeString('en-US', { timeZone: tz || 'America/Chicago', hour: 'numeric', minute: '2-digit' }).replace(':00', ''); return b ? `${f(a)} – ${f(b)}` : f(a) }

export default function ApptConfirmations({ clientId, brands }) {
  const [day, setDay] = useState(addDays(todayCT(), 1))
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('appt_confirm_list', { p_client: clientId, p_date: day, p_brands: brands && brands.length ? brands : null })
    if (error) setErr(error.message); else { setD(data); setErr('') }
  }, [clientId, day, brands])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])

  async function mark(r) {
    setBusy(r.id)
    const { error } = await supabase.rpc('appt_confirm_mark', { p_id: r.id, p_marked: !r.marked })
    setBusy(''); if (error) setErr(error.message); else load()
  }
  async function mode(s, m) {
    setBusy('mode')
    const { error } = await supabase.rpc('appt_confirm_mode_set', { p_client: clientId, p_brand: s.brand, p_location: s.location, p_mode: m })
    setBusy(''); if (error) setErr(error.message); else load()
  }

  if (err && !d) return <div style={S.card}><b>Couldn’t load confirmations.</b><p style={S.mut}>{err}</p></div>
  if (!d) return <div style={S.card}>Loading…</div>
  const rows = d.rows || [], sets = d.settings || []
  const count = k => rows.filter(r => r.status === k).length
  const groups = {}; rows.forEach(r => { const k = `${r.brand} · ${r.location}`; (groups[k] = groups[k] || []).push(r) })

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={S.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>Appointment confirmations</div>
            <div style={S.mut}>Tomorrow’s appointments from Acumatica, loaded each afternoon. Ones already confirmed in Acumatica, with no phone, or of a skipped job type are left out.</div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button style={S.btnSm} onClick={() => setDay(addDays(day, -1))} aria-label="Day before">‹</button>
            <input type="date" value={day} onChange={e => e.target.value && setDay(e.target.value)} style={S.input} />
            <button style={S.btnSm} onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
          {['listed', 'confirmed', 'change', 'voicemail', 'no_answer', 'skipped'].map(k => <span key={k} style={{ ...S.pill, background: STATUS[k][1], color: STATUS[k][2] }}>{count(k)} {STATUS[k][0].toLowerCase()}</span>)}
        </div>
        {sets.length > 0 && (
          <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
            {sets.map(s => (
              <div key={s.brand + s.location} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                <b style={{ minWidth: 160 }}>{s.brand} · {s.location}</b>
                <div style={S.seg} role="group" aria-label={`Confirmations for ${s.brand} ${s.location}`}>
                  {[['off', 'Off'], ['list', 'List only'], ['calls', 'AI calls']].map(([k, l]) => (
                    <button key={k} disabled={busy === 'mode' || k === 'calls'} title={k === 'calls' ? 'AI calls are being built next. List only for now.' : undefined} aria-pressed={s.mode === k} onClick={() => s.mode !== k && mode(s, k)} style={{ ...S.segBtn, ...(s.mode === k ? { background: '#14302A', color: '#fff' } : {}) }}>{l}</button>
                  ))}
                </div>
                <span style={S.mut}>{s.mode === 'calls' ? `AI calls ${String(s.call_start).slice(0, 5)}–${String(s.call_end).slice(0, 5)} the day before` : s.mode === 'list' ? 'List only: nobody is called' : 'Off'}</span>
              </div>
            ))}
          </div>
        )}
        {err && <div style={{ ...S.mut, color: '#A8441A' }}>{err}</div>}
      </div>

      {rows.length === 0 ? <div style={S.card}><span style={S.mut}>No appointments loaded for this day yet. Tomorrow’s list loads each afternoon.</span></div> : Object.keys(groups).map(g => (
        <div key={g} style={S.card}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>{g} · {groups[g].length} appointments</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={S.tbl}>
              <thead><tr>{['Time', 'Customer', 'Job', 'Tech', 'Result', 'Marked in Acumatica'].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
              <tbody>{groups[g].map(r => {
                const st = STATUS[r.status] || STATUS.listed
                return (
                  <tr key={r.id} style={r.status === 'skipped' ? { opacity: 0.6 } : null}>
                    <td style={{ ...S.td, whiteSpace: 'nowrap' }}>{win(r.starts_at, r.ends_at)}</td>
                    <td style={S.td}><b>{r.customer_name}</b><div style={S.mut}>{fmtPhone(r.phone) || 'no phone'}{r.address ? ` · ${r.address}` : ''}</div></td>
                    <td style={S.td}>{r.job_group}<div style={S.mut}>{r.service_order_nbr}{r.job_desc ? ` · ${String(r.job_desc).slice(0, 90)}` : ''}</div></td>
                    <td style={S.td}>{r.tech || ''}</td>
                    <td style={S.td}><span style={{ ...S.pill, background: st[1], color: st[2] }}>{st[0]}</span>{r.skip_reason && <div style={S.mut}>{r.skip_reason}</div>}{r.note && <div style={S.mut}>“{r.note}”</div>}</td>
                    <td style={S.td}>{['confirmed', 'change'].includes(r.status) || r.marked
                      ? <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 13 }}><input type="checkbox" checked={!!r.marked} disabled={busy === r.id} onChange={() => mark(r)} /> {r.marked ? 'Done' : r.status === 'change' ? 'rescheduled' : 'mark confirmed'}</label>
                      : <span style={S.mut}>—</span>}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  )
}

const S = {
  card: { background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#E4E0D6, #2a3439)', borderRadius: 14, padding: '16px 18px' },
  mut: { fontSize: 12.5, color: 'light-dark(#6B6A63, #9fb4bb)', marginTop: 4, lineHeight: 1.45 },
  pill: { display: 'inline-block', fontSize: 11.5, fontWeight: 700, borderRadius: 999, padding: '3px 9px' },
  seg: { display: 'flex', border: '1px solid light-dark(#CFCAB9, #3a464c)', borderRadius: 9, overflow: 'hidden' },
  segBtn: { padding: '6px 12px', fontSize: 12.5, fontWeight: 600, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit' },
  btnSm: { padding: '0 10px', minHeight: 34, fontSize: 14, fontWeight: 700, borderRadius: 8, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', cursor: 'pointer' },
  input: { padding: '6px 8px', minHeight: 34, fontSize: 13.5, borderRadius: 8, border: '1px solid light-dark(#CFCAB9, #3a464c)', background: 'light-dark(#fff, #161d21)', color: 'inherit', fontFamily: 'inherit' },
  tbl: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'left', fontSize: 11.5, fontWeight: 700, color: 'light-dark(#6B6A63, #9fb4bb)', padding: '7px 8px', borderBottom: '1px solid light-dark(#E4E0D6, #2a3439)', whiteSpace: 'nowrap' },
  td: { padding: 8, borderBottom: '1px solid light-dark(#F0EDE5, #2a3439)', verticalAlign: 'top' },
}
