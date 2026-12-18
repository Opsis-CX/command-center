// ============================================================
//  ScreenRecordings — every recorded call in one list, with a player (Becky 12/15: "I still can't find the
//  screen recordings"). Before this, a screen recording only played inside Call review, so short calls (under
//  30 seconds, never scored) and calls from test CSR logins had nowhere to show.
//  Data: RPC screen_rec_list(p_client, p_start, p_end, p_brands) — staff or client access, brand lock applied on
//  the server; CSR logins can't call it. Video: 1-hour signed links from the private 'screen-recordings' bucket.
//  Long recordings are saved in parts; the player plays them one after another.
// ============================================================
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

const iso = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10) }
const mmss = s => { s = Math.max(0, Math.round(Number(s) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const when = t => (t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

const S = {
  card: { background: 'var(--surface, light-dark(#fff, #161d21))', border: '1px solid var(--line, light-dark(#e2e8f0, #2a3439))', borderRadius: 12, padding: 16 },
  th: { textAlign: 'left', fontSize: 11.5, fontWeight: 700, color: 'light-dark(#5F6763, #b3c1c7)', padding: '6px 8px', borderBottom: '1px solid light-dark(#e2e8f0, #2a3439)', whiteSpace: 'nowrap' },
  td: { padding: '8px', fontSize: 13, borderBottom: '1px solid light-dark(#f1f5f9, #222c31)', verticalAlign: 'middle' },
  btn: { padding: '6px 12px', borderRadius: 8, border: '1px solid light-dark(#cbd5e1, #3a464b)', background: 'light-dark(#fff, #1b2327)', color: 'inherit', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' },
  inp: { padding: '6px 8px', borderRadius: 8, border: '1px solid light-dark(#cbd5e1, #3a464b)', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: 13 },
  mut: { fontSize: 12.5, color: 'light-dark(#64748b, #9fb4bb)' },
}

export default function ScreenRecordings({ clientId = null, brands = null, start = null, end = null , modern = false }) {
  const today = iso(new Date())
  const [from, setFrom] = useState(start || today)
  const [to, setTo] = useState(end || today)
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [play, setPlay] = useState(null)   // { row, urls, idx }
  const [opening, setOpening] = useState(null)
  const brandKey = (brands || []).join('|')

  useEffect(() => { if (start) setFrom(start); if (end) setTo(end) }, [start, end])
  useEffect(() => {
    let live = true
    setRows(null); setErr('')
    supabase.rpc('screen_rec_list', { p_client: clientId, p_start: from, p_end: to, p_brands: brands && brands.length ? brands : null })
      .then(({ data, error }) => { if (!live) return; if (error) { setErr(error.message); setRows([]) } else setRows(data || []) })
    return () => { live = false }
  }, [clientId, from, to, brandKey]) // eslint-disable-line react-hooks/exhaustive-deps

  async function open(r) {
    setOpening(r.interaction_id); setErr('')
    const { data, error } = await supabase.storage.from('screen-recordings').createSignedUrls(r.paths || [], 3600)
    setOpening(null)
    if (error) { setErr(error.message); return }
    const urls = (data || []).map(x => x.signedUrl).filter(Boolean)
    if (!urls.length) { setErr(r.archived ? 'This recording has moved to the long-term archive.' : 'This recording could not be opened.'); return }
    setPlay({ row: r, urls, idx: 0 })
  }

  return (
    <div style={S.card}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Screen recordings</div>
          <div style={S.mut}>Every call where the CSR's screen was recorded, including short calls that QA doesn't score.</div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="date" style={S.inp} value={from} max={to} onChange={e => setFrom(e.target.value)} aria-label="From" />
          <span style={S.mut}>to</span>
          <input type="date" style={S.inp} value={to} min={from} onChange={e => setTo(e.target.value)} aria-label="To" />
        </div>
      </div>
      {err && <div style={{ color: 'var(--failed, #b91c1c)', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {rows === null ? <p style={S.mut}>Loading…</p> : rows.length === 0 ? <p style={S.mut}>No screen recordings in these dates.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={S.th}>When</th><th style={S.th}>CSR</th><th style={S.th}>Call</th><th style={S.th}>Talk</th><th style={S.th}>Video</th><th style={S.th} /></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.interaction_id}>
                <td style={{ ...S.td, whiteSpace: 'nowrap' }}>{when(r.at)}</td>
                <td style={S.td}>{r.csr || '—'}</td>
                <td style={S.td}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'light-dark(#5F6763, #b3c1c7)', marginRight: 6 }}>{r.dir === 'in' ? 'IN' : 'OUT'}</span>
                  {r.customer || (r.last4 ? `…${r.last4}` : 'Caller')}
                  <div style={S.mut}>{[r.brand, r.location].filter(Boolean).join(' · ')}{r.qa_call_id ? ' · in Call review' : ''}</div>
                </td>
                <td style={S.td}>{mmss(r.talk)}{modern && r.audio ? <div style={S.mut}>🎧 with call audio</div> : null}</td>
                <td style={S.td}>{mmss(r.secs)}{(r.pauses || []).length ? <div style={S.mut}>{r.pauses.length} payment pause{r.pauses.length > 1 ? 's' : ''}</div> : null}</td>
                <td style={{ ...S.td, textAlign: 'right' }}><button style={S.btn} disabled={opening === r.interaction_id} onClick={() => open(r)}>{opening === r.interaction_id ? 'Opening…' : '▶ Watch'}</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {play && <Player play={play} setPlay={setPlay} modern={modern} />}
    </div>
  )
}

function Player({ play, setPlay, modern = false }) {
  const v = useRef(null), au = useRef(null)
  // 12/17 (Becky: "where are the recordings?"): new portals play the call audio in step with the screen video
  const sync = () => { const a = au.current, x = v.current; if (!a || !x) return; if (Math.abs(a.currentTime - x.currentTime) > 0.4) a.currentTime = x.currentTime; if (x.paused) a.pause(); else a.play().catch(() => {}) }
  const { row, urls, idx } = play
  useEffect(() => { const k = e => { if (e.key === 'Escape') setPlay(null) }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [setPlay])
  return (
    <div role="dialog" aria-label="Screen recording" onClick={() => setPlay(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 2000, display: 'grid', placeItems: 'center', padding: 20 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'light-dark(#fff, #161d21)', color: 'inherit', borderRadius: 14, padding: 14, width: 'min(1100px, 100%)', maxHeight: '100%', overflow: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <div>
            <div style={{ fontWeight: 800 }}>{row.csr || 'CSR'} · {row.customer || (row.last4 ? `…${row.last4}` : 'Caller')}</div>
            <div style={S.mut}>{when(row.at)}{urls.length > 1 ? ` · part ${idx + 1} of ${urls.length}` : ''}{(row.pauses || []).length ? ' · the video skips while card details are given' : ''}</div>
          </div>
          <button style={S.btn} onClick={() => setPlay(null)}>Close</button>
        </div>
        <video ref={v} key={urls[idx]} src={urls[idx]} controls autoPlay style={{ width: '100%', borderRadius: 8, background: '#000' }}
          onEnded={() => { if (idx + 1 < urls.length) setPlay({ ...play, idx: idx + 1 }) }}
          onPlay={sync} onPause={sync} onSeeked={sync} onTimeUpdate={sync} />
        {modern && row.audio && <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, fontSize: 13 }}><b>Call audio</b><span style={S.mut}>plays with the video</span><audio ref={au} src={row.audio} preload="auto" style={{ flex: 1 }} controls /></div>}
      </div>
    </div>
  )
}
