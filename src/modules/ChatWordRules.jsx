import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// CHAT WORD RULES (Admin settings → Configuration → Chat word rules), Becky 12/9.
//   Words or phrases that don't post in team channels. When someone types one,
//   the message is held back (nothing posts), they're told why, and they get
//   buttons to send it to the Help Center or a support chat instead.
//   Only channels with an active agent in them (12/23) — staff-only channels, DMs and support chats are never checked.
//   Server: chat_word_rules / chat_word_rules_get / chat_word_rules_save,
//   enforced by trigger chat_word_rule_check on messages (so it can't be skipped).
// ============================================================

const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 16 }
const inp = { height: 38, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--surface)', color: 'var(--ink)', boxSizing: 'border-box' }
const lbl = { fontSize: 12, fontWeight: 600, color: 'var(--ink-soft)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }

// Hover ⓘ that sits beside the label (never covers it).
function Tip({ text }) {
  return <span title={text} aria-label={text} style={{ cursor: 'help', color: 'var(--ink-soft)', fontSize: 12 }}>ⓘ</span>
}

const BLANK = { phrase: '', match_mode: 'starts', applies_to: 'agents', send_to: 'both', message: '', enabled: true }

export default function ChatWordRules() {
  const [data, setData] = useState(null)
  const [rules, setRules] = useState([])
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [test, setTest] = useState('')

  const load = useCallback(async () => {
    const { data: d, error } = await supabase.rpc('chat_word_rules_get')
    if (error) return setMsg({ kind: 'err', text: /function .* does not exist|Could not find the function/i.test(error.message) ? 'Chat word rules aren’t set up in the database yet.' : error.message })
    setData(d); setRules((d.rules || []).map(r => ({ ...r, message: r.message || '' })))
  }, [])
  useEffect(() => { load() }, [load])

  if (!data) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>
  const canEdit = !!data.can_edit
  const dirty = JSON.stringify(rules.map(strip)) !== JSON.stringify((data.rules || []).map(r => strip({ ...r, message: r.message || '' })))
  const set = (i, patch) => setRules(rs => rs.map((r, j) => j === i ? { ...r, ...patch } : r))

  const save = async () => {
    setBusy(true); setMsg(null)
    const { data: d, error } = await supabase.rpc('chat_word_rules_save', { p_rules: rules.map(strip) })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setData(d); setRules((d.rules || []).map(r => ({ ...r, message: r.message || '' })))
    setMsg({ kind: 'ok', text: 'Saved. It works right away for everyone.' })
  }

  // Same matching the server uses, so admins can try a sentence before saving.
  const hits = test.trim() ? rules.filter(r => r.enabled && r.phrase.trim() && matches(test, r)) : []

  return (
    <div style={{ maxWidth: 920 }}>
      <h1 className="page-title">💬 Chat word rules</h1>
      <p className="page-sub" style={{ marginBottom: 16 }}>
        Words that shouldn’t be posted in channels that agents are in. If someone types one, the message doesn’t post. They see why,
        and they can send it to the Help Center or a support chat instead. Staff-only channels, direct messages and support chats are never checked.
      </p>
      {msg && <div style={{ ...box, padding: '10px 14px', marginBottom: 14, color: msg.kind === 'err' ? 'var(--failed)' : 'var(--passed, #15803D)' }}>{msg.text}</div>}

      <div style={{ display: 'grid', gap: 12 }}>
        {rules.length === 0 && <div style={{ ...box, color: 'var(--ink-soft)' }}>No rules yet. Everything posts as normal.</div>}
        {rules.map((r, i) => (
          <div key={r.id || 'new' + i} style={{ ...box, opacity: r.enabled ? 1 : 0.6 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(160px, 1.2fr) 1fr 1fr 1fr auto', gap: 10, alignItems: 'end' }}>
              <div>
                <div style={lbl}>Word or phrase <Tip text="The word that stops a message. Not case-sensitive." /></div>
                <input style={{ ...inp, width: '100%' }} value={r.phrase} disabled={!canEdit} placeholder="e.g. interval" onChange={e => set(i, { phrase: e.target.value })} />
              </div>
              <div>
                <div style={lbl}>Matches <Tip text="“Word and longer forms”: interval also catches intervals. “Exact word only”: interval doesn’t catch intervals." /></div>
                <select style={{ ...inp, width: '100%' }} value={r.match_mode} disabled={!canEdit} onChange={e => set(i, { match_mode: e.target.value })}>
                  <option value="starts">Word and longer forms</option>
                  <option value="exact">Exact word only</option>
                </select>
              </div>
              <div>
                <div style={lbl}>Who it applies to <Tip text="“Agents only”: agents and anyone who isn’t on the Opsis CX staff list. “Everyone”: every person, admins included. Either way, only in channels that agents are in." /></div>
                <select style={{ ...inp, width: '100%' }} value={r.applies_to} disabled={!canEdit} onChange={e => set(i, { applies_to: e.target.value })}>
                  <option value="agents">Agents only</option>
                  <option value="everyone">Everyone</option>
                </select>
              </div>
              <div>
                <div style={lbl}>Send them to <Tip text="The buttons the person sees so they can ask in the right place." /></div>
                <select style={{ ...inp, width: '100%' }} value={r.send_to} disabled={!canEdit} onChange={e => set(i, { send_to: e.target.value })}>
                  <option value="both">Help Center or support chat</option>
                  <option value="help">Help Center</option>
                  <option value="support">Support chat</option>
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', height: 38 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked={r.enabled} disabled={!canEdit} onChange={e => set(i, { enabled: e.target.checked })} /> On
                </label>
                {canEdit && <button className="btn btn-ghost" title="Remove this rule" onClick={() => setRules(rs => rs.filter((_, j) => j !== i))}>Remove</button>}
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <div style={lbl}>What they’re told <Tip text="Shown to the person when their message doesn’t post. Leave blank for a standard message." /></div>
              <textarea rows={2} style={{ ...inp, width: '100%', height: 'auto', padding: 8, resize: 'vertical' }} disabled={!canEdit} value={r.message}
                placeholder={`Messages about “${r.phrase || 'this'}” don’t go in team channels. Please ask the Opsis CX Support team instead.`}
                onChange={e => set(i, { message: e.target.value })} />
            </div>
          </div>
        ))}
      </div>

      {canEdit && (
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button className="btn btn-ghost" onClick={() => setRules(rs => [...rs, { ...BLANK }])}>+ Add a word</button>
          <button className="btn btn-primary" style={{ marginLeft: 'auto' }} disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      )}

      <div style={{ ...box, marginTop: 22 }}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Try a message <Tip text="Type a sentence to see whether it would post. Uses the rules above, including unsaved changes." /></div>
        <input style={{ ...inp, width: '100%' }} value={test} placeholder="Can someone swap my interval Friday?" onChange={e => setTest(e.target.value)} />
        {test.trim() && <div style={{ fontSize: 13, marginTop: 8, color: hits.length ? 'var(--failed)' : 'var(--ink-soft)' }}>
          {hits.length ? `Wouldn’t post in a channel with agents: matches “${hits[0].phrase}”` : 'Would post.'}
        </div>}
      </div>

      <div style={{ ...box, marginTop: 14 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Recently stopped <Tip text="The last 50 messages that didn’t post because of a rule: who, which channel, and the word." /></div>
        {(data.recent || []).length === 0 ? <div className="page-sub" style={{ fontSize: 13 }}>Nothing stopped yet.</div> : (
          <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)' }}><th style={{ padding: 6 }}>When</th><th style={{ padding: 6 }}>Who</th><th style={{ padding: 6 }}>Channel</th><th style={{ padding: 6 }}>Word</th><th style={{ padding: 6 }}>Message</th></tr></thead>
            <tbody>
              {data.recent.map((b, k) => (
                <tr key={k} style={{ borderTop: '1px solid var(--line-soft, var(--line))' }}>
                  <td style={{ padding: 6, whiteSpace: 'nowrap' }}>{new Date(b.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                  <td style={{ padding: 6 }}>{b.who || '—'}</td>
                  <td style={{ padding: 6 }}>{b.channel ? '#' + b.channel : '—'}</td>
                  <td style={{ padding: 6 }}>{b.phrase}</td>
                  <td style={{ padding: 6, color: 'var(--ink-soft)' }}>{b.excerpt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function strip(r) {
  return { id: r.id || null, phrase: (r.phrase || '').trim(), match_mode: r.match_mode, applies_to: r.applies_to, send_to: r.send_to, message: (r.message || '').trim(), enabled: !!r.enabled }
}
function matches(text, r) {
  const esc = r.phrase.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp('(^|[^a-z0-9_])' + esc + (r.match_mode === 'exact' ? '(?![a-z0-9_])' : ''), 'i').test(text)
}
