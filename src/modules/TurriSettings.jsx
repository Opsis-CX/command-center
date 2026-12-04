// ============================================================
//  Admin settings → Turri (staging, 12/3)
//  Controls for Command Center's own AI assistant:
//  - on/off, whether agents get her, hourly question limit per person
//  - the AI engine: Anthropic directly, or the Vercel AI Gateway (any vendor's model).
//    Switching engines doesn't change Turri's name, memory, knowledge or data access.
//  - house rules (extra instructions she always follows)
//  - which data she may read (turri_sources; columns are fixed on purpose)
//  - recent questions, with 👍/👎 and errors, so you can see what people ask and fix gaps
//  Tables are admin-only by RLS (turri_settings, turri_sources, turri_log).
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useSearchParams } from 'react-router-dom'
import { mdToHtml } from '../components/Turri'
import ServiceAccount from './ServiceAccount'
import TurriPosts from './TurriPosts'

const ENGINES = [
  { provider: 'anthropic', model: 'claude-sonnet-4-6', label: 'Claude Sonnet (Anthropic, direct)' },
  { provider: 'gateway', model: 'anthropic/claude-sonnet-4.6', label: 'Claude Sonnet via Vercel AI Gateway' },
  { provider: 'gateway', model: 'openai/gpt-5', label: 'OpenAI GPT-5 via Vercel AI Gateway' },
  { provider: 'gateway', model: 'google/gemini-2.5-pro', label: 'Google Gemini 2.5 Pro via Vercel AI Gateway' },
]

// Two tabs (12/3, Brittney): everything about Turri in one place, opened from the account menu → Turri settings.
//  - Assistant: what she answers and who can ask
//  - Scheduled posts: posts Turri makes in chat on a schedule (TurriPosts.jsx)
//  - Service account: her name/emoji and recent automated posts (was /service-account)
export default function TurriSettings() {
  const [params, setParams] = useSearchParams()
  const tab = ['account', 'posts'].includes(params.get('tab')) ? params.get('tab') : 'assistant'
  const tabBtn = (k, label) => (
    <button key={k} onClick={() => setParams(k === 'assistant' ? {} : { tab: k }, { replace: true })}
      style={{ padding: '8px 14px', border: 0, borderBottom: `2px solid ${tab === k ? 'var(--accent)' : 'transparent'}`, background: 'transparent', color: tab === k ? 'var(--ink)' : 'var(--ink-soft)', fontWeight: tab === k ? 700 : 500, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>{label}</button>
  )
  return (
    <div style={{ maxWidth: 980 }}>
      <div style={{ marginBottom: 10 }}>
        <h1 className="page-title">🪼 Turri settings</h1>
        <p className="page-sub">Turri is Command Center's own assistant and the account automated posts come from.</p>
      </div>
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--line)', marginBottom: 16 }}>
        {tabBtn('assistant', 'Assistant')}
        {tabBtn('posts', 'Scheduled posts')}
        {tabBtn('account', 'Service account')}
        <a href="/turri-requests" style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: 13.5, fontWeight: 600, color: 'var(--accent)', textDecoration: 'none' }}>Change requests →</a>
      </div>
      {tab === 'account' ? <ServiceAccount /> : tab === 'posts' ? <TurriPosts /> : <AssistantSettings />}
    </div>
  )
}

function AssistantSettings() {
  const [s, setS] = useState(null)
  const [sources, setSources] = useState([])
  const [log, setLog] = useState([])
  const [stats, setStats] = useState(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)
  const [openRow, setOpenRow] = useState(null)
  const [rated, setRated] = useState([])

  useEffect(() => { load() }, [])
  async function load() {
    const since = new Date(Date.now() - 7 * 86400e3).toISOString()
    const [a, b, c, d, e] = await Promise.all([
      supabase.from('turri_settings').select('*').maybeSingle(),
      supabase.from('turri_sources').select('key, kind, label, description, enabled, sort_order').order('sort_order'),
      supabase.from('turri_log').select('id, created_at, profile_id, question, answer, tools_used, model, ms, error, input_tokens, output_tokens, profiles(full_name)').order('created_at', { ascending: false }).limit(50),
      supabase.from('turri_log').select('profile_id, error, input_tokens, output_tokens').gte('created_at', since).limit(5000),
      supabase.from('turri_messages').select('id, created_at, content, feedback, profiles(full_name)').not('feedback', 'is', null).order('created_at', { ascending: false }).limit(30),
    ])
    setRated(e.data || [])
    setS(a.data || null)
    setSources(b.data || [])
    setLog(c.data || [])
    const rows = d.data || []
    setStats({ asks: rows.length, people: new Set(rows.map((r) => r.profile_id)).size, errors: rows.filter((r) => r.error).length,
      tokens: rows.reduce((t, r) => t + (r.input_tokens || 0) + (r.output_tokens || 0), 0) })
  }

  async function save(patch) {
    setSaving(true); setMsg(null)
    const next = { ...s, ...patch }
    const { error } = await supabase.from('turri_settings').update({
      enabled: next.enabled, include_agents: next.include_agents, hourly_limit: Number(next.hourly_limit) || 40,
      provider: next.provider, model: next.model, extra_instructions: next.extra_instructions || '',
    }).eq('id', true)
    setSaving(false)
    if (error) setMsg({ ok: false, text: error.message })
    else { setS(next); setMsg({ ok: true, text: 'Saved. Turri uses this on the next question.' }) }
  }
  async function toggleSource(key, enabled) {
    setSources((all) => all.map((x) => (x.key === key ? { ...x, enabled } : x)))
    const { error } = await supabase.from('turri_sources').update({ enabled, updated_at: new Date().toISOString() }).eq('key', key)
    if (error) { setMsg({ ok: false, text: error.message }); load() }
  }

  if (!s) return <div className="card">Loading Turri…</div>
  const engineKey = `${s.provider}|${s.model}`
  const known = ENGINES.some((e) => `${e.provider}|${e.model}` === engineKey)

  return (
    <div>
      <p className="page-sub" style={{ marginTop: 0, marginBottom: 14 }}>She answers from Command Center's data as the person asking, so everyone only gets answers from what they're allowed to see. Read-only: her one action is filing a Help Center ticket when someone asks.</p>
      {msg && <div className="card" style={{ marginBottom: 12, padding: '10px 14px', color: msg.ok ? 'var(--ink)' : '#b42318' }}>{msg.text}</div>}

      {stats && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          {[['Questions, last 7 days', stats.asks], ['People asking', stats.people], ['Errors', stats.errors], ['Tokens used', stats.tokens.toLocaleString()]].map(([l, v]) => (
            <div key={l} className="card" style={{ flex: '1 1 160px', padding: '12px 16px' }}>
              <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{l}</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{v}</div>
            </div>
          ))}
        </div>
      )}

      <div className="card" style={{ marginBottom: 14 }}>
        <div style={{ fontWeight: 700, marginBottom: 10 }}>Who can use Turri</div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <input type="checkbox" checked={!!s.enabled} onChange={(e) => save({ enabled: e.target.checked })} disabled={saving} />
          Turri is on (admins always keep access, so you can test while she's off for everyone else)
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <input type="checkbox" checked={!!s.include_agents} onChange={(e) => save({ include_agents: e.target.checked })} disabled={saving} />
          Agents can use Turri too (staff always can; client and CSR logins never can)
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          Questions per person per hour
          <input type="number" min={1} max={1000} value={s.hourly_limit} onChange={(e) => setS({ ...s, hourly_limit: e.target.value })}
            onBlur={() => save({})} style={{ width: 80, padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)' }} />
        </label>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>Engine</div>
        <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 10 }}>The AI model underneath Turri. Switching it doesn't change her name, memory, knowledge or what data she can see. Gateway options need an AI Gateway key added to Supabase first (AI_GATEWAY_API_KEY).</div>
        <select value={known ? engineKey : 'custom'} disabled={saving}
          onChange={(e) => { const [provider, model] = e.target.value.split('|'); if (provider !== 'custom') save({ provider, model }) }}
          style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', minWidth: 340 }}>
          {ENGINES.map((e) => <option key={e.label} value={`${e.provider}|${e.model}`}>{e.label}</option>)}
          {!known && <option value="custom">{s.provider}: {s.model}</option>}
        </select>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>House rules</div>
        <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 8 }}>Anything Turri should always know or do, in plain words. For example: "Call GarageCo brands by their short names." or "Weeks start on Monday."</div>
        <textarea value={s.extra_instructions || ''} rows={5} onChange={(e) => setS({ ...s, extra_instructions: e.target.value })}
          style={{ width: '100%', padding: 10, border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)' }} />
        <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={saving} onClick={() => save({})}>{saving ? 'Saving…' : 'Save house rules'}</button>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>What Turri can read</div>
        <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 10 }}>Turn a source off and she stops using it right away. Each person still only gets the rows they're allowed to see, and sensitive columns (phone numbers, passwords, IP addresses, transcripts) are never included.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))', gap: 8 }}>
          {sources.map((x) => (
            <label key={x.key} title={x.description} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13 }}>
              <input type="checkbox" checked={!!x.enabled} onChange={(e) => toggleSource(x.key, e.target.checked)} style={{ marginTop: 2 }} />
              <span><b>{x.label}</b>{x.kind === 'rpc' ? ' (report)' : ''}</span>
            </label>
          ))}
        </div>
      </div>

      {!!rated.length && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Answers people rated</div>
          {rated.map((r) => (
            <details key={r.id} style={{ borderTop: '1px solid var(--line-soft)', padding: '6px 0', fontSize: 13.5 }}>
              <summary style={{ cursor: 'pointer' }}>{r.feedback === 1 ? '👍' : '👎'} {r.profiles?.full_name || '—'} · {new Date(r.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {String(r.content).slice(0, 90)}…</summary>
              <div className="tu-bub" style={{ marginTop: 6, background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }} dangerouslySetInnerHTML={{ __html: mdToHtml(r.content) }} />
            </details>
          ))}
        </div>
      )}

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontWeight: 700, flex: 1 }}>Recent questions</div>
          <button className="btn btn-ghost" onClick={load}>Refresh</button>
        </div>
        {!log.length && <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>No questions yet.</div>}
        {log.map((r) => (
          <div key={r.id} style={{ borderTop: '1px solid var(--line-soft)', padding: '8px 0' }}>
            <div style={{ display: 'flex', gap: 8, cursor: 'pointer', fontSize: 13.5 }} onClick={() => setOpenRow(openRow === r.id ? null : r.id)}>
              <span style={{ color: 'var(--ink-soft)', minWidth: 120 }}>{new Date(r.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              <span style={{ minWidth: 130, fontWeight: 600 }}>{r.profiles?.full_name || '—'}</span>
              <span style={{ flex: 1 }}>{r.question}</span>
              {r.error && <span style={{ color: '#b42318', fontWeight: 600 }}>error</span>}
              <span style={{ color: 'var(--ink-soft)' }}>{Math.round((r.ms || 0) / 100) / 10}s</span>
            </div>
            {openRow === r.id && (
              <div style={{ margin: '8px 0 4px 128px', fontSize: 13 }}>
                <div className="tu-bub" style={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }}
                  dangerouslySetInnerHTML={{ __html: mdToHtml(r.answer || '') }} />
                <div style={{ color: 'var(--ink-soft)', marginTop: 6 }}>
                  Looked up: {(r.tools_used || []).map((t) => `${t.tool}${t.input?.source ? ` (${t.input.source})` : t.input?.report ? ` (${t.input.report})` : ''}${t.ok ? '' : ' ✗'}`).join(', ') || 'nothing'} · {r.model}
                  {r.error && <div style={{ color: '#b42318' }}>{r.error}</div>}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
