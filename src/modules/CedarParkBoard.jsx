import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// CEDAR PARK'S NEW BOARD (Becky 12/30): a read-only view of the availability board Macy Loyd built in Claude, so agents don't need a Claude login.
// Claude boards can't be read by our server. A scheduled Claude task copies it through Becky's access about once an hour (cp_board_save).
// Same rules as Macy's board: a zip's own status wins, then its territory's, and nothing set means open. No prices here: hers differ from what agents quote.
// The Request form still uses the Excel sheet until Becky switches it.
// ============================================================
const KEY = { O: 'OPEN', L: 'LIMITED', C: 'CLOSED', E: 'END OF DAY', V: 'OVERBOOKED', N: 'NEED MORE CALLS' }
const TERR = { MAIN: 'Main', SOUTH: 'South', MF: 'Marble Falls' }
const add = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const sun = (d) => new Date(d + 'T12:00:00Z').getUTCDay() === 0

export default function CedarParkBoard({ statusOf, dayLabel, ago, chip, box, inp }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [zip, setZip] = useState('')
  const [job, setJob] = useState('R')
  useEffect(() => {
    const load = () => supabase.rpc('cp_board_get').then(({ data, error }) => { if (error) setErr(error.message); else { setErr(''); setD(data) } })
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 120000)
    return () => clearInterval(t)
  }, [])
  if (err) return <div role="alert" style={{ color: 'var(--failed)' }}>The board didn’t load. Try again in a minute.</div>
  if (!d) return <p className="page-sub">Loading the board…</p>

  const old = Date.now() - new Date(d.checked_at) > 2 * 3600000
  const z = d.zips[zip], full = zip.length === 5
  const look = (day, half, area, terr) => {
    const hit = (a) => d.rules.find(r => r.d === day && r.sl === half + job && r.a.includes(a))
    const r = (area && hit(area)) || hit(terr)
    return { st: statusOf(KEY[r?.s || 'O']), note: r?.n }
  }
  const days = []
  for (let x = d.today; days.length < 7; x = add(x, 1)) if (!sun(x)) days.push(x)
  const cell = (x, k) => <td key={k} style={{ padding: 3 }}><div title={x.note ? `Dispatch note: ${x.note}` : undefined} style={{ background: x.st.bg, color: x.st.fg, borderRadius: 8, padding: '9px 10px', fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap' }}>{x.st.name}</div></td>
  const rows = full && z ? [[zip, zip, z[1]]] : Object.keys(TERR).map(t => [t, null, t])
  return <section style={{ display: 'grid', gap: 16 }}>
    <div role="note" style={{ background: '#FFEFC2', color: '#664600', borderRadius: 12, padding: '14px 18px', fontSize: 14.5, lineHeight: 1.5 }}>
      <b>Cedar Park is still testing this board. Use the Request form to decide if you can book today.</b> The two may not match yet.
    </div>
    <div style={{ ...box, display: 'grid', gap: 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 20 }}>
        <div style={{ display: 'grid', gap: 7 }}>
          <label htmlFor="cpbz" style={{ fontSize: 14.5, fontWeight: 600 }}>Service zip code</label>
          <input id="cpbz" inputMode="numeric" autoComplete="off" value={zip} onChange={e => setZip(e.target.value.replace(/\D/g, '').slice(0, 5))} style={{ ...inp, width: 170, height: 54, fontSize: 25, fontWeight: 600, border: '2px solid #0089A6' }} />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>{[['R', 'Residential'], ['C', 'Commercial']].map(([k, l]) => <button key={k} type="button" aria-pressed={job === k} style={chip(job === k)} onClick={() => setJob(k)}>{l}</button>)}</div>
        <div style={{ marginLeft: 'auto', fontSize: 13.5, color: old ? 'var(--failed)' : 'var(--ink-soft)', fontWeight: old ? 700 : 400 }}>Copied from Cedar Park {ago(d.checked_at)}. Updates about once an hour.</div>
      </div>
      {full && !z ? <div style={{ background: '#33454C', color: '#fff', borderRadius: 12, padding: '18px 20px' }}><b style={{ fontSize: 20 }}>Zip not found</b><div style={{ fontSize: 14.5, marginTop: 4 }}>{zip} isn’t on Cedar Park’s list. It may be out of area.</div></div> : <>
        <div style={{ fontSize: 16, fontWeight: 700 }}>{full ? `${zip}, ${z[0]} (${TERR[z[1]]})` : 'By area. A single zip can be different, so type the zip to check it.'}</div>
        <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse' }}>
          <thead><tr><th /><th />{days.map(x => <th key={x} style={{ fontSize: 13, textAlign: 'left', padding: '4px 6px', whiteSpace: 'nowrap' }}>{x === d.today ? 'Today' : dayLabel(x)}</th>)}</tr></thead>
          <tbody>{rows.flatMap(([k, a, t]) => ['A', 'P'].map(h => <tr key={k + h}>
            <th scope="row" style={{ textAlign: 'left', fontSize: 14, paddingRight: 14, whiteSpace: 'nowrap' }}>{h === 'A' && !full ? TERR[t] : ''}</th><th scope="row" style={{ textAlign: 'left', fontSize: 14, paddingRight: 8 }}>{h}M</th>{days.map(x => cell(look(x, h, a, t), x))}</tr>))}</tbody>
        </table></div>
        {full && ['A', 'P'].map(h => { const x = look(days[0], h, zip, z[1]); return <div key={h} style={{ fontSize: 14.5, lineHeight: 1.5 }}><b>{days[0] === d.today ? 'Today' : dayLabel(days[0])}, {h === 'A' ? 'morning' : 'afternoon'}: {x.st.name}.</b> {x.st.detail}{x.note ? ` Dispatch note: ${x.note}` : ''}</div> })}
      </>}
    </div>
  </section>
}
