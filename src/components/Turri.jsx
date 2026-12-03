// ============================================================
//  TURRI 🪼 — Command Center's own AI assistant (staging, 12/3)
//  A header button opens Turri in a side panel from any page.
//  - Answers come from the `turri` edge function. She looks things up AS the signed-in
//    person, so she only ever sees what they can see. Read-only; her one action is filing
//    a Help Center ticket after the person agrees.
//  - Conversations are saved per person (turri_conversations / turri_messages, own rows only).
//  - Who gets the button: the function's "status" check (admins set on/off, agents yes/no
//    on Admin settings → Turri). Client and CSR logins never reach this shell.
//  Other code can open Turri with: window.dispatchEvent(new CustomEvent('cc:open-turri', { detail: { ask: 'question' } }))
// ============================================================
import { useEffect, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

const SUGGESTIONS = [
  "What's on my plate this week?",
  'How many LSA leads did each brand book this week?',
  'Which tasks are overdue?',
  'Who is scheduled tomorrow?',
  'How do I release an interval?',
]

// ---- tiny, safe markdown → HTML (bold, italics, code, lists, tables, headings, links) ----
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function inline(s) {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
}
export function mdToHtml(md) {
  const lines = esc(String(md || '')).split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const l = lines[i]
    if (/^```/.test(l)) {
      const buf = []; i++
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++])
      i++; out.push(`<pre><code>${buf.join('\n')}</code></pre>`); continue
    }
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()))
      const head = cells(l); i += 2
      const rows = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]))
      out.push(`<div class="tu-tbl"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (/^\s*[-*•]\s+/.test(l)) {
      const items = []
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(inline(lines[i++].replace(/^\s*[-*•]\s+/, '')))
      out.push(`<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`); continue
    }
    if (/^\s*\d+[.)]\s+/.test(l)) {
      const items = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(inline(lines[i++].replace(/^\s*\d+[.)]\s+/, '')))
      out.push(`<ol>${items.map((x) => `<li>${x}</li>`).join('')}</ol>`); continue
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/)
    if (h) { out.push(`<div class="tu-h">${inline(h[2])}</div>`); i++; continue }
    if (!l.trim()) { i++; continue }
    const para = []
    while (i < lines.length && lines[i].trim() && !/^(```|\s*[-*•]\s+|\s*\d+[.)]\s+|#{1,4}\s|\s*\|)/.test(lines[i])) para.push(inline(lines[i++]))
    if (para.length) out.push(`<p>${para.join('<br/>')}</p>`)
    else { out.push(`<p>${inline(l)}</p>`); i++ }
  }
  return DOMPurify.sanitize(out.join(''), { ADD_ATTR: ['target'] })
}

const CSS = `
.tu-btn{font-size:19px;line-height:1}
.tu-shade{position:fixed;inset:0;background:rgba(10,20,24,.28);z-index:9990}
.tu-panel{position:fixed;top:0;right:0;bottom:0;width:min(560px,100vw);background:var(--surface);border-left:1px solid var(--line);box-shadow:-12px 0 40px rgba(0,0,0,.18);z-index:9991;display:flex;flex-direction:column}
.tu-head{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--line)}
.tu-ava{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-size:19px;background:color-mix(in srgb,var(--accent) 14%,transparent)}
.tu-title{font-weight:700;font-size:15px;color:var(--ink)}
.tu-sub{font-size:12px;color:var(--ink-soft)}
.tu-hbtn{border:1px solid var(--line);background:var(--canvas);color:var(--ink-soft);border-radius:8px;padding:6px 10px;font-size:12.5px;font-weight:600;cursor:pointer}
.tu-x{border:0;background:transparent;color:var(--ink-soft);font-size:22px;cursor:pointer;padding:0 4px;line-height:1}
.tu-body{flex:1;overflow-y:auto;padding:16px 16px 8px}
.tu-hist{border-bottom:1px solid var(--line);max-height:42%;overflow-y:auto;background:var(--canvas)}
.tu-hrow{display:flex;align-items:center;gap:8px;padding:9px 14px;border-bottom:1px solid var(--line-soft);cursor:pointer;font-size:13px;color:var(--ink)}
.tu-hrow:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.tu-hrow.on{font-weight:700}
.tu-hrow span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tu-hrow small{color:var(--ink-soft);font-size:11px}
.tu-hdel{border:0;background:transparent;color:var(--ink-soft);cursor:pointer;font-size:14px;opacity:.6}
.tu-hdel:hover{opacity:1}
.tu-msg{display:flex;margin-bottom:12px}
.tu-msg.me{justify-content:flex-end}
.tu-bub{max-width:88%;padding:10px 13px;border-radius:14px;font-size:14px;line-height:1.5;word-break:break-word}
.tu-msg.me .tu-bub{background:var(--accent);color:var(--accent-ink);white-space:pre-wrap;border-bottom-right-radius:4px}
.tu-msg.bot .tu-bub{background:var(--canvas);color:var(--ink);border:1px solid var(--line);border-bottom-left-radius:4px}
.tu-bub p{margin:0 0 8px}.tu-bub p:last-child{margin-bottom:0}
.tu-bub ul,.tu-bub ol{margin:4px 0 8px;padding-left:20px}.tu-bub li{margin:2px 0}
.tu-bub code{font-size:12.5px;background:color-mix(in srgb,var(--ink) 8%,transparent);padding:1px 4px;border-radius:4px}
.tu-bub pre{overflow-x:auto;background:color-mix(in srgb,var(--ink) 6%,transparent);padding:8px;border-radius:8px}
.tu-bub a{color:var(--accent)}
.tu-h{font-weight:700;margin:6px 0 4px}
.tu-tbl{overflow-x:auto;margin:6px 0 8px}
.tu-tbl table{border-collapse:collapse;font-size:12.5px;width:100%}
.tu-tbl th,.tu-tbl td{border:1px solid var(--line);padding:5px 8px;text-align:left;white-space:nowrap}
.tu-tbl th{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.tu-meta{display:flex;align-items:center;gap:6px;margin-top:4px;font-size:11.5px;color:var(--ink-soft)}
.tu-fb{border:0;background:transparent;cursor:pointer;font-size:13px;opacity:.45;padding:2px}
.tu-fb:hover,.tu-fb.on{opacity:1}
.tu-hi{font-size:14px;color:var(--ink);margin:6px 0 14px;line-height:1.5}
.tu-sug{display:block;width:100%;text-align:left;margin:6px 0;padding:9px 12px;background:var(--surface);border:1px solid var(--line);border-radius:10px;font-size:13px;color:var(--ink);cursor:pointer}
.tu-sug:hover{border-color:var(--accent)}
.tu-think{font-size:13px;color:var(--ink-soft);padding:2px 2px 10px}
.tu-think i{display:inline-block;animation:tu-b 1.2s infinite}
@keyframes tu-b{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
.tu-comp{border-top:1px solid var(--line);padding:10px 12px}
.tu-row{display:flex;gap:8px;align-items:flex-end}
.tu-ta{flex:1;resize:none;border:1px solid var(--line);border-radius:10px;padding:10px 12px;font-size:14px;font-family:inherit;max-height:140px;outline:none;background:var(--surface);color:var(--ink)}
.tu-ta:focus{border-color:var(--accent)}
.tu-send{background:var(--accent);color:var(--accent-ink);border:0;border-radius:10px;padding:10px 14px;font-size:14px;font-weight:700;cursor:pointer}
.tu-send:disabled{opacity:.45;cursor:default}
.tu-foot{font-size:11px;color:var(--ink-soft);margin-top:6px;text-align:center}
`

function ago(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function Turri() {
  const { session } = useAuth() || {}
  const uid = session?.user?.id
  const [allowed, setAllowed] = useState(false)
  const [open, setOpen] = useState(false)
  const [showHist, setShowHist] = useState(false)
  const [convos, setConvos] = useState([])
  const [convId, setConvId] = useState(null)
  const [msgs, setMsgs] = useState([]) // { id?, role, content, feedback? }
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const scroller = useRef(null)
  const ta = useRef(null)

  // Is Turri on for me? (the function decides: on/off, agents yes/no)
  useEffect(() => {
    if (!uid) return
    let live = true
    supabase.functions.invoke('turri', { body: { action: 'status' } })
      .then(({ data }) => { if (live) setAllowed(!!data?.ok) })
      .catch(() => { if (live) setAllowed(false) })
    return () => { live = false }
  }, [uid])

  // Open from anywhere: window.dispatchEvent(new CustomEvent('cc:open-turri', { detail: { ask } }))
  useEffect(() => {
    const h = (e) => { setOpen(true); const q = e?.detail?.ask; if (q) setTimeout(() => send(q), 50) }
    window.addEventListener('cc:open-turri', h)
    return () => window.removeEventListener('cc:open-turri', h)
  })

  useEffect(() => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight }, [msgs, busy, open])
  useEffect(() => { if (open) { loadConvos(); setTimeout(() => ta.current?.focus(), 60) } }, [open])

  async function loadConvos() {
    const { data } = await supabase.from('turri_conversations').select('id, title, updated_at')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(40)
    setConvos(data || [])
  }
  async function openConvo(id) {
    setConvId(id); setShowHist(false)
    const { data } = await supabase.from('turri_messages').select('id, role, content, feedback')
      .eq('conversation_id', id).order('created_at').limit(200)
    setMsgs(data || [])
  }
  async function removeConvo(id, e) {
    e.stopPropagation()
    await supabase.from('turri_conversations').update({ deleted_at: new Date().toISOString() }).eq('id', id)
    if (id === convId) newChat()
    loadConvos()
  }
  function newChat() { setConvId(null); setMsgs([]); setShowHist(false); setTimeout(() => ta.current?.focus(), 30) }

  async function send(text) {
    const q = String(text ?? input).trim()
    if (!q || busy) return
    setInput('')
    setMsgs((m) => [...m, { role: 'user', content: q }])
    setBusy(true)
    let reply, mid
    try {
      const { data, error } = await supabase.functions.invoke('turri', { body: { message: q, conversation_id: convId } })
      if (data?.conversation_id) setConvId(data.conversation_id)
      reply = data?.reply; mid = data?.message_id
      if (!reply) {
        let m = data?.error
        if (!m && error?.context?.json) { try { m = (await error.context.json())?.error } catch { /* ignore */ } }
        reply = m || "Sorry, I couldn't answer just now. Please try again."
      }
    } catch {
      reply = "Sorry, I couldn't reach Turri. Please try again in a moment."
    }
    setMsgs((m) => [...m, { id: mid, role: 'assistant', content: reply }])
    setBusy(false)
    loadConvos()
  }

  async function rate(i, v) {
    const m = msgs[i]
    if (!m?.id) return
    const next = m.feedback === v ? null : v
    setMsgs((all) => all.map((x, j) => (j === i ? { ...x, feedback: next } : x)))
    await supabase.from('turri_messages').update({ feedback: next }).eq('id', m.id)
  }

  if (!allowed) return null
  const first = (session?.user?.user_metadata?.full_name || '').split(' ')[0]

  return (
    <>
      <style>{CSS}</style>
      <button type="button" className="hd-icon-btn tu-btn" onClick={() => setOpen((o) => !o)} title="Ask Turri" aria-label="Ask Turri">🪼</button>
      {open && (
        <>
          <div className="tu-shade" onClick={() => setOpen(false)} />
          <aside className="tu-panel" role="dialog" aria-label="Turri">
            <div className="tu-head">
              <div className="tu-ava">🪼</div>
              <div style={{ flex: 1 }}>
                <div className="tu-title">Turri</div>
                <div className="tu-sub">Your Command Center assistant</div>
              </div>
              <button className="tu-hbtn" onClick={() => setShowHist((s) => !s)}>{showHist ? 'Hide history' : 'History'}</button>
              <button className="tu-hbtn" onClick={newChat}>+ New</button>
              <button className="tu-x" onClick={() => setOpen(false)} aria-label="Close">×</button>
            </div>
            {showHist && (
              <div className="tu-hist">
                {!convos.length && <div style={{ padding: 14, fontSize: 13, color: 'var(--ink-soft)' }}>No past conversations yet.</div>}
                {convos.map((c) => (
                  <div key={c.id} className={'tu-hrow' + (c.id === convId ? ' on' : '')} onClick={() => openConvo(c.id)}>
                    <span>{c.title}</span><small>{ago(c.updated_at)}</small>
                    <button className="tu-hdel" title="Remove" onClick={(e) => removeConvo(c.id, e)}>🗑</button>
                  </div>
                ))}
              </div>
            )}
            <div className="tu-body" ref={scroller}>
              {!msgs.length && (
                <div>
                  <div className="tu-hi">
                    Hi{first ? ` ${first}` : ''}! I'm Turri 🪼. I know Command Center: schedules, tasks, LSA leads, Call QA, sales,
                    hiring, chat and the Knowledge Base. I only see what you can see, and I can't change anything.
                  </div>
                  {SUGGESTIONS.map((s) => <button key={s} className="tu-sug" onClick={() => send(s)}>{s}</button>)}
                </div>
              )}
              {msgs.map((m, i) => (
                <div key={m.id || i} className={'tu-msg ' + (m.role === 'user' ? 'me' : 'bot')}>
                  {m.role === 'user'
                    ? <div className="tu-bub">{m.content}</div>
                    : <div>
                        <div className="tu-bub" dangerouslySetInnerHTML={{ __html: mdToHtml(m.content) }} />
                        {m.id && (
                          <div className="tu-meta">
                            <button className={'tu-fb' + (m.feedback === 1 ? ' on' : '')} title="Good answer" onClick={() => rate(i, 1)}>👍</button>
                            <button className={'tu-fb' + (m.feedback === -1 ? ' on' : '')} title="Not right" onClick={() => rate(i, -1)}>👎</button>
                          </div>
                        )}
                      </div>}
                </div>
              ))}
              {busy && <div className="tu-think">Turri is looking that up <i>🪼</i></div>}
            </div>
            <div className="tu-comp">
              <div className="tu-row">
                <textarea ref={ta} className="tu-ta" rows={1} value={input} placeholder="Ask Turri anything about Command Center…"
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
                <button className="tu-send" disabled={busy || !input.trim()} onClick={() => send()}>Send</button>
              </div>
              <div className="tu-foot">Turri only sees what you can see · read-only · 👍/👎 helps her get better</div>
            </div>
          </aside>
        </>
      )}
    </>
  )
}
