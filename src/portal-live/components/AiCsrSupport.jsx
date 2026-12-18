// ============================================================
//  AiCsrSupport — the AI CSR page for new (customer support) portals, Becky 12/17.
//  GarageCo keeps its own AI CSR page (brands, locations, booking). This one shows what the AI answered after
//  hours: how many calls, resolved by the AI vs ticket for the team vs sent to an agent, why people called, and
//  every call with its summary, next step and transcript. Data: aicsr_support(client, days).
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const ACC = 'var(--gd, #00728A)'
const INK = 'light-dark(#0f172a, #e8eef0)'
const MUT = 'light-dark(#5b6b73, #9fb4bb)'
const LINE = 'light-dark(#e5eaee, #263238)'
const CARD = 'light-dark(#fff, #12191c)'
const SOFT = 'light-dark(#f5f7f9, #1a2327)'
const RED = 'light-dark(#b42318, #ff9b8f)'
const OUT = { resolved: ['Resolved by AI', 'color-mix(in srgb, var(--gd, #00728A) 14%, transparent)', 'var(--gd, #00728A)'], ticket: ['Ticket for the team', 'light-dark(#FFF4DE, #2b2210)', 'light-dark(#8A5A00, #e5b04a)'], transferred: ['Sent to an agent', 'light-dark(#EEF2FB, #18213a)', 'light-dark(#2B3A67, #9db1f0)'] }
const mmss = s => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`)
const when = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const phone = p => { const d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : '—' }

function Info({ text }) {
  const [on, setOn] = useState(false)
  return <span style={{ position: 'relative', display: 'inline-flex' }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)}>
    <span tabIndex={0} aria-label={text} onFocus={() => setOn(true)} onBlur={() => setOn(false)} style={{ width: 16, height: 16, borderRadius: 99, border: `1px solid ${MUT}`, color: MUT, fontSize: 10.5, fontWeight: 800, display: 'inline-grid', placeItems: 'center', cursor: 'help' }}>i</span>
    {on && <span role="tooltip" style={{ position: 'absolute', top: 'calc(100% + 8px)', left: '50%', transform: 'translateX(-50%)', zIndex: 40, width: 230, background: 'light-dark(#0f172a, #e8eef0)', color: 'light-dark(#fff, #0f172a)', fontSize: 12.5, lineHeight: 1.4, padding: '8px 10px', borderRadius: 8 }}>{text}</span>}
  </span>
}

export default function AiCsrSupport({ clientId }) {
  const [days, setDays] = useState(7)
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)
  const [tab, setTab] = useState('calls')
  const [filter, setFilter] = useState('')
  useEffect(() => { setD(null); supabase.rpc('aicsr_support', { p_client: clientId, p_days: days }).then(({ data, error }) => { if (error) setErr(error.message); else setD(data) }) }, [clientId, days])
  const pct = n => (d?.calls ? Math.round((100 * n) / d.calls) : 0)
  const tiles = d ? [
    ['Calls the AI answered', d.calls, 'Calls the AI CSR answered while the team was closed or busy.'],
    ['Resolved by the AI', `${pct(d.resolved)}%`, 'Calls the AI finished on its own: the customer got their answer and no one needs to call back.'],
    ['Tickets for the team', d.ticket, 'Calls the AI wrote up for the team to finish in the morning (replacements, carrier claims).'],
    ['Sent to an agent', d.transferred, 'Calls the AI transferred to the on-call agent because they needed a person.'],
    ['Avg call length', mmss(d.avg_secs), 'Average length of the AI CSR’s calls.'],
  ] : []
  const list = (d?.list || []).filter(c => !filter || c.outcome === filter)
  const seg = on => ({ border: 0, padding: '7px 14px', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit', background: on ? ACC : 'transparent', color: on ? '#fff' : INK })

  return (
    <div style={{ display: 'grid', gap: 14, color: INK }}>
      <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, padding: 16, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <span aria-hidden="true" style={{ width: 44, height: 44, borderRadius: 99, background: ACC, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 20, fontWeight: 900 }}>✦</span>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 20, fontWeight: 800 }}>Ava · AI CSR</div>
          <div style={{ fontSize: 13.5, color: MUT }}>Answers the support line after hours (8 PM – 7 AM) and when every agent is busy. Resolves simple calls, writes up the rest for the team, and transfers anything urgent.</div>
        </div>
        <div style={{ display: 'inline-flex', border: `1px solid ${LINE}`, borderRadius: 999, overflow: 'hidden' }}>
          {[['calls', 'Calls'], ['settings', 'Settings']].map(([k, l]) => <button key={k} style={seg(tab === k)} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <div style={{ display: 'inline-flex', border: `1px solid ${LINE}`, borderRadius: 999, overflow: 'hidden' }}>
          {[[1, 'Today'], [7, '7 days'], [30, '30 days']].map(([n, l]) => <button key={n} style={seg(days === n)} onClick={() => setDays(n)}>{l}</button>)}
        </div>
      </section>
      {err && <div style={{ color: RED }}>{err}</div>}

      {tab === 'settings' ? (
        <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, padding: 18, display: 'grid', gap: 14 }}>
          {[['Greeting', '“Thanks for calling Customer Support — this is Ava, the virtual assistant. How can I help?”'], ['Voice', 'Ava (warm, natural female voice) · English and Spanish'],
            ['When Ava answers', 'Every night 8 PM – 7 AM, all day on holidays, and any time callers wait more than 2 minutes'],
            ['What Ava can do', 'Order status and tracking, product setup help, gift card balances, return and exchange policy, address changes before shipping'],
            ['When Ava hands off', 'Billing disputes, damaged items, and any caller who asks for a person go to the on-call agent; if no one answers, Ava opens a ticket for the morning team'],
            ['Alerts', 'Every ticket and transfer emails the team with a summary, the caller’s details and the next step']].map(([l, v]) => (
            <div key={l} style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 200px) 1fr', gap: 12, borderBottom: `1px solid ${LINE}`, paddingBottom: 12 }}><b style={{ fontSize: 14 }}>{l}</b><span style={{ fontSize: 14 }}>{v}</span></div>
          ))}
          <div style={{ fontSize: 13, fontWeight: 800, color: RED }}>Awaiting this client’s phone number and policies to complete — the settings above are the demo setup.</div>
        </section>
      ) : !d ? <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, padding: 24, color: MUT }}>Loading…</section> : (<>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          {tiles.map(([l, v, def]) => (
            <div key={l} style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 14, padding: '14px 16px' }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, color: MUT, fontWeight: 600 }}>{l}<Info text={def} /></div>
              <div style={{ fontSize: 32, fontWeight: 300, color: ACC, marginTop: 4 }}>{v}</div>
            </div>
          ))}
        </div>
        <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}><b style={{ fontSize: 15.5 }}>Why customers called the AI</b><Info text="AI CSR calls by the reason the AI filed them under." /></div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {(d.by_cat || []).map(c => <span key={c.k} style={{ background: SOFT, borderRadius: 999, padding: '6px 12px', fontSize: 13.5 }}><b>{c.n}</b> · {c.k}</span>)}
          </div>
        </section>
        <section style={{ background: CARD, border: `1px solid ${LINE}`, borderRadius: 16, overflow: 'hidden' }}>
          <div style={{ padding: '14px 16px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <b style={{ fontSize: 15.5, flex: 1 }}>Calls</b>
            {[['', 'All'], ['resolved', 'Resolved by AI'], ['ticket', 'Tickets'], ['transferred', 'Sent to an agent']].map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)} style={{ border: `1px solid ${filter === k ? ACC : LINE}`, background: filter === k ? ACC : CARD, color: filter === k ? '#fff' : INK, borderRadius: 999, padding: '5px 12px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' }}>{l}</button>
            ))}
          </div>
          {list.map(c => {
            const o = OUT[c.outcome] || OUT.resolved, isOpen = open === c.id
            return (
              <div key={c.id} style={{ borderTop: `1px solid ${LINE}` }}>
                <button onClick={() => setOpen(isOpen ? null : c.id)} style={{ width: '100%', textAlign: 'left', border: 0, background: isOpen ? SOFT : 'transparent', color: INK, padding: '12px 16px', cursor: 'pointer', fontFamily: 'inherit', display: 'grid', gridTemplateColumns: '130px 1fr auto auto', gap: 12, alignItems: 'center' }}>
                  <span style={{ fontSize: 13, color: MUT }}>{when(c.at)}</span>
                  <span style={{ minWidth: 0 }}><b style={{ fontSize: 14 }}>{c.lead?.name || 'Caller'}</b> <span style={{ color: MUT, fontSize: 13 }}>· {c.lead?.category}</span><div style={{ fontSize: 13, color: MUT, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.lead?.summary}</div></span>
                  <span style={{ fontSize: 12.5, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: o[1], color: o[2], whiteSpace: 'nowrap' }}>{o[0]}</span>
                  <span style={{ fontSize: 13, color: MUT }}>{mmss(c.secs)}</span>
                </button>
                {isOpen && (
                  <div style={{ padding: '4px 16px 16px', display: 'grid', gap: 12 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, fontSize: 13.5 }}>
                      <div><div style={{ color: MUT, fontSize: 12 }}>Caller</div>{c.lead?.name || '—'}</div>
                      <div><div style={{ color: MUT, fontSize: 12 }}>Phone</div>{phone(c.phone)}</div>
                      <div><div style={{ color: MUT, fontSize: 12 }}>Reason</div>{c.lead?.issue || '—'}</div>
                      {c.to && <div><div style={{ color: MUT, fontSize: 12 }}>Transferred to</div>{c.to}</div>}
                    </div>
                    <div style={{ background: 'color-mix(in srgb, var(--gd, #00728A) 14%, transparent)', borderRadius: 10, padding: '10px 12px', fontSize: 13.5 }}><b>Next step for the team:</b> {c.lead?.next_step || '—'}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, fontSize: 13.5 }}>
                      <div><b style={{ color: 'var(--gd, #00728A)' }}>Handled well</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{(c.review?.handled_well || []).map((x, n) => <li key={n}>{x}</li>)}</ul></div>
                      <div><b style={{ color: 'light-dark(#8A5A00, #e5b04a)' }}>To fix</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{(c.review?.to_fix || []).length ? c.review.to_fix.map((x, n) => <li key={n}>{x}</li>) : <li>Nothing — a clean call.</li>}</ul></div>
                    </div>
                    <details><summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13.5 }}>Transcript</summary>
                      <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                        {(c.transcript || []).map((t, n) => (
                          <div key={n} style={{ display: 'grid', justifyItems: t.role === 'Ava' ? 'end' : 'start' }}>
                            <div style={{ maxWidth: '75%', padding: '8px 12px', borderRadius: 12, fontSize: 13.5, background: t.role === 'Ava' ? 'light-dark(#e1f3f7, #12323a)' : SOFT }}><b style={{ fontSize: 11, display: 'block', color: MUT }}>{t.role}</b>{t.text}</div>
                          </div>
                        ))}
                      </div>
                    </details>
                  </div>
                )}
              </div>
            )
          })}
          {!list.length && <div style={{ padding: 16, color: MUT, borderTop: `1px solid ${LINE}` }}>No AI CSR calls in this range.</div>}
        </section>
      </>)}
    </div>
  )
}
