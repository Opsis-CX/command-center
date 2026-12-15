/* Opsis brand web chat widget (12/14, Becky). One line on a brand's site:
   <script src="https://app.opsiscx.com/chat/brand-chat.js" data-site="cheney-salina" async></script>
   The AI answers as the brand and books on the schedule; a person can take over from Command Center → Web Chat. */
(function () {
  if (window.__opsisBrandChat) return; window.__opsisBrandChat = true
  var me = document.currentScript || document.querySelector('script[data-site][src*="brand-chat.js"]')
  var SITE = me && me.getAttribute('data-site'); if (!SITE) return
  var API = 'https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/brand-chat'
  var KEY = 'opsisChat:' + SITE
  var st = { conv: null, token: null, after: 0, status: 'bot', open: false, busy: false, timer: null, color: '#14302A', name: '' }
  try { var saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (saved) { st.conv = saved.c; st.token = saved.t } } catch (e) {}
  function api(body) { body.site = SITE; return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) { return r.json() }) }
  function el(t, css, html) { var e = document.createElement(t); if (css) e.style.cssText = css; if (html != null) e.innerHTML = html; return e }
  function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
  var root = el('div', 'position:fixed;right:18px;bottom:18px;z-index:2147483000;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif')
  var btn = el('button', 'border:0;border-radius:999px;padding:13px 18px;color:#fff;font-weight:700;font-size:15px;box-shadow:0 8px 24px rgba(0,0,0,.25);cursor:pointer', '💬 Chat with us')
  var panel = el('div', 'display:none;width:340px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 90px);background:#fff;border-radius:16px;box-shadow:0 14px 40px rgba(0,0,0,.28);overflow:hidden;flex-direction:column;margin-bottom:10px')
  var head = el('div', 'color:#fff;padding:12px 14px;display:flex;justify-content:space-between;align-items:center')
  var title = el('div', '', '<div style="font-weight:700;font-size:15px">Chat</div><div style="font-size:12px;opacity:.9">We usually reply right away</div>')
  var x = el('button', 'background:none;border:0;color:#fff;font-size:22px;cursor:pointer;line-height:1', '×'); x.setAttribute('aria-label', 'Close chat')
  head.appendChild(title); head.appendChild(x)
  var list = el('div', 'flex:1;overflow-y:auto;padding:12px;background:#FAF9F6;display:flex;flex-direction:column;gap:8px;font-size:14px;line-height:1.4')
  var form = el('form', 'display:flex;gap:6px;padding:10px;border-top:1px solid #eee;background:#fff')
  var input = el('input', 'flex:1;border:1px solid #ccc;border-radius:10px;padding:10px;font-size:14px;outline:none'); input.placeholder = 'Type a message…'; input.setAttribute('aria-label', 'Message')
  var send = el('button', 'border:0;border-radius:10px;padding:0 14px;color:#fff;font-weight:700;cursor:pointer', 'Send')
  var person = el('button', 'border:0;background:none;font-size:12px;color:#666;text-decoration:underline;cursor:pointer;padding:4px 12px 8px;text-align:left', 'Talk to a person')
  form.appendChild(input); form.appendChild(send)
  panel.appendChild(head); panel.appendChild(list); panel.appendChild(form); panel.appendChild(person)
  root.appendChild(panel); root.appendChild(btn)
  function paint() { btn.style.background = st.color; head.style.background = st.color; send.style.background = st.color }
  function add(m) {
    if (!m || m.seq <= st.after) return; st.after = m.seq
    var mine = m.role === 'visitor', sys = m.role === 'system'
    var b = el('div', sys ? 'align-self:center;color:#777;font-size:12px;text-align:center' :
      'max-width:82%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;' + (mine ? 'align-self:flex-end;color:#fff;background:' + st.color : 'align-self:flex-start;background:#fff;border:1px solid #e6e6e6'), esc(m.body))
    list.appendChild(b); list.scrollTop = list.scrollHeight
  }
  function typing(on) { var t = list.querySelector('[data-typing]'); if (on && !t) { t = el('div', 'align-self:flex-start;color:#888;font-size:12px', 'typing…'); t.setAttribute('data-typing', '1'); list.appendChild(t); list.scrollTop = list.scrollHeight } else if (!on && t) t.remove() }
  function poll() {
    if (!st.conv) return
    api({ action: 'poll', conversationId: st.conv, token: st.token, after: st.after }).then(function (r) {
      if (r && r.messages) r.messages.forEach(add); if (r && r.status) st.status = r.status
    }).catch(function () {})
  }
  function startPolling() { clearInterval(st.timer); st.timer = setInterval(function () { if (st.open && st.status !== 'bot') poll() }, 4000) }
  function start() {
    if (st.conv) { poll(); return Promise.resolve() }
    return api({ action: 'start', page: location.href }).then(function (r) {
      if (!r || !r.ok) throw new Error('start')
      st.conv = r.conversationId; st.token = r.token; st.status = r.status
      try { sessionStorage.setItem(KEY, JSON.stringify({ c: st.conv, t: st.token })) } catch (e) {}
      ;(r.messages || []).forEach(add)
    })
  }
  btn.onclick = function () { st.open = !st.open; panel.style.display = st.open ? 'flex' : 'none'; if (st.open) { start().catch(function () { add({ seq: 1e9, role: 'system', body: 'Chat is not available right now. Please call us.' }) }); input.focus() } }
  x.onclick = function () { st.open = false; panel.style.display = 'none' }
  person.onclick = function () { if (!st.conv) return; api({ action: 'escalate', conversationId: st.conv, token: st.token }).then(function (r) { (r.messages || []).forEach(add); st.status = 'waiting' }) }
  form.onsubmit = function (e) {
    e.preventDefault(); var t = input.value.trim(); if (!t || st.busy || !st.conv) return
    st.busy = true; input.value = ''; add({ seq: st.after + 0.5, role: 'visitor', body: t }); typing(st.status === 'bot')
    api({ action: 'send', conversationId: st.conv, token: st.token, body: t }).then(function (r) {
      typing(false); (r.messages || []).forEach(function (m) { if (m.role !== 'visitor') add(m); else st.after = Math.max(st.after, m.seq) }); if (r.status) st.status = r.status
    }).catch(function () { typing(false); add({ seq: st.after + 0.6, role: 'system', body: 'That didn’t send. Try again.' }) }).then(function () { st.busy = false })
  }
  api({ action: 'config' }).then(function (c) { if (c && c.ok) { st.color = c.color || st.color; st.name = c.name; title.innerHTML = '<div style="font-weight:700;font-size:15px">' + esc(c.name) + '</div><div style="font-size:12px;opacity:.9">' + (c.live ? '● A person is available' : 'We usually reply right away') + '</div>'; paint(); document.body.appendChild(root) } }).catch(function () {})
  paint(); startPolling()
})()
