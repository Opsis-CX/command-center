// ============================================================
//  CallFlowBuilder — Phone setup → "Call flow" (2026-11-15). Drag-and-drop designer for an Advanced-engine
//  line: drag blocks from the palette, drag them around the canvas, drag from a block's ● output onto
//  another block to connect them (or pick the target in the side panel). Saved to inbound_lines.cx.flow;
//  "Use this flow" (cx.flow_on) makes cx-voice run it instead of the standard greeting → menu → queue.
//  Blocks: Say · Business hours (open / closed) · Known caller? (known / new) · Menu (keys + speech, optional
//  "understand what callers say") · Queue (queue, skill, priority) · Digital assistant · Voicemail ·
//  Transfer to a number · Hang up.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

const G = '#14302A'
const GT = 'light-dark(#14302A, #9fd6bd)'  // brand green for text/lines: lighter in dark mode
const W = 210
const TYPES = {
  say: { label: 'Say', color: 'light-dark(#0f766e, #1dc9bb)', outs: () => [['next', 'Then']] },
  hours: { label: 'Business hours', color: 'light-dark(#1d4ed8, #7090eb)', outs: () => [['open', 'Open'], ['closed', 'Closed']] },
  caller: { label: 'Known caller?', color: 'light-dark(#7c3aed, #a378ec)', outs: () => [['known', 'Known customer'], ['unknown', 'New caller']] },
  menu: { label: 'Menu', color: 'light-dark(#b45309, #e07524)', outs: n => [...(n.options || []).map((o, k) => [`opt:${k}`, `${o.key} · ${o.label || '…'}`]), ['timeout_next', 'No answer']] },
  queue: { label: 'Queue', color: 'light-dark(#15803d, #20c55e)', outs: () => [] },
  ai: { label: 'Digital assistant', color: 'light-dark(#0369a1, #1f98db)', outs: () => [] },
  voicemail: { label: 'Voicemail', color: 'light-dark(#475569, #b3c1c7)', outs: () => [] },
  transfer: { label: 'Transfer', color: 'light-dark(#be123c, #e96384)', outs: () => [['next', 'If no number']] },
  hangup: { label: 'Hang up', color: 'light-dark(#334155, #b3c1c7)', outs: () => [] },
}
const getOut = (n, port) => (port.startsWith('opt:') ? n.options?.[Number(port.slice(4))]?.next : n[port]) || null
const setOut = (n, port, to) => (port.startsWith('opt:')
  ? { ...n, options: n.options.map((o, k) => (k === Number(port.slice(4)) ? { ...o, next: to } : o)) }
  : { ...n, [port]: to })
const uid = () => 'n' + Math.random().toString(36).slice(2, 8)
const mmss = v => (v == null ? '—' : `${Math.floor(v / 60)}:${String(Math.round(v) % 60).padStart(2, '0')}`)
const menuPrompt = n => n.prompt || (n.options || []).map(o => `For ${o.label || 'option ' + o.key}, press ${o.key}.`).join(' ')

// 12/17 (Becky): new portals — a customer-support starter flow (language, hours, returning callers, AI menu).
function supportTemplate(line) {
  const name = line.brand || line.name || 'Customer Support'
  return {
    start: 'greet',
    nodes: {
      greet: { type: 'say', x: 20, y: 30, text: `Thanks for calling ${name}. This call may be recorded for quality and training.`, next: 'lang' },
      lang: { type: 'menu', x: 270, y: 30, nl: true, prompt: 'For English, press 1. Para español, oprima 2.', options: [
        { key: '1', label: 'English', words: ['english'], next: 'hrs' },
        { key: '2', label: 'Español', words: ['español', 'spanish'], next: 'qes' }], timeout_next: 'hrs' },
      hrs: { type: 'hours', x: 520, y: 20, open: 'who', closed: 'aiq' },
      who: { type: 'caller', x: 770, y: 20, known: 'wb', unknown: 'main' },
      wb: { type: 'say', x: 770, y: 175, text: 'Welcome back! We see you called recently — we will get you right to someone.', next: 'main' },
      main: { type: 'menu', x: 1030, y: 30, nl: true, prompt: 'In a few words, tell me why you are calling. Or, for order status press 1, returns and refunds press 2, billing press 3, or technical support press 4.', options: [
        { key: '1', label: 'Order status', words: ['order', 'tracking', 'delivery', 'where is', 'shipped'], next: 'qord' },
        { key: '2', label: 'Returns & refunds', words: ['return', 'refund', 'exchange', 'damaged'], next: 'qret' },
        { key: '3', label: 'Billing', words: ['bill', 'charge', 'payment', 'charged twice'], next: 'qbil' },
        { key: '4', label: 'Technical support', words: ['not working', 'broken', 'setup', 'help with'], next: 'qtec' }], timeout_next: 'qgen' },
      qord: { type: 'queue', x: 1300, y: 0, label: 'Orders & delivery', queue: 'english', skill: 'english', priority: 0 },
      qret: { type: 'queue', x: 1300, y: 100, label: 'Returns & refunds', queue: 'english', skill: 'english', priority: 2 },
      qbil: { type: 'queue', x: 1300, y: 200, label: 'Billing', queue: 'english', skill: 'english', priority: 1 },
      qtec: { type: 'queue', x: 1300, y: 300, label: 'Technical support', queue: 'english', skill: 'english', priority: 0 },
      qgen: { type: 'queue', x: 1300, y: 400, label: 'General support', queue: 'english', skill: 'english', priority: 0 },
      qes: { type: 'queue', x: 520, y: 330, label: 'Servicio en español', queue: 'spanish', skill: 'spanish', priority: 0 },
      aiq: { type: 'ai', x: 770, y: 330 },
    },
  }
}

// How today's calls move through the flow, from real call data: closed vs open, returning vs new callers,
// and menu choices weighted by how many calls each queue actually got.
const qStat = (st, m) => st?.queues?.[String(m.queue || '').toLowerCase()] || st?.queues?.[String(m.skill || '').toLowerCase()] || st?.queues?.[String(m.label || '').toLowerCase()] || null
function traffic(flow, st) {
  const vol = {}, edge = {}
  if (!flow?.start || !st || !st.total) return { vol, edge }
  const N = flow.nodes, tot = st.total || 1
  const go = (id, n, from, port, depth) => {
    if (from) edge[from + '|' + port] = (edge[from + '|' + port] || 0) + n
    if (!id || !N[id] || depth > 24 || n <= 0) return
    vol[id] = (vol[id] || 0) + n
    const m = N[id], outs = TYPES[m.type].outs(m)
    if (m.type === 'hours') { const cl = Math.min(n, Math.round(n * (st.closed || 0) / tot)); go(m.open, n - cl, id, 'open', depth + 1); if (cl) go(m.closed, cl, id, 'closed', depth + 1) }
    else if (m.type === 'caller') { const k = Math.round(n * (st.known || 0) / tot); go(m.known, k, id, 'known', depth + 1); go(m.unknown, n - k, id, 'unknown', depth + 1) }
    else if (m.type === 'menu') {
      const opts = m.options || []
      const w = opts.map(o => { const t = N[o.next]; if (!t) return null; if (t.type === 'queue') return qStat(st, t)?.calls ?? null; return null })
      const known = w.filter(x => x != null)
      const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1
      // several options pointing at one queue share it; anything unmatched gets an average share
      const tgtCount = {}; opts.forEach(o => { tgtCount[N[o.next]?.queue || o.next] = (tgtCount[N[o.next]?.queue || o.next] || 0) + 1 })
      const ww = opts.map((o, k) => (w[k] != null ? w[k] / (tgtCount[N[o.next]?.queue || o.next] || 1) : avg) * (1 - k * 0.12))
      const sum = ww.reduce((a, b) => a + b, 0) || 1
      let left = n
      opts.forEach((o, k) => { const share = k === opts.length - 1 ? left : Math.round(n * ww[k] / sum); left -= share; go(o.next, share, id, `opt:${k}`, depth + 1) })
    }
    else if (outs.length) go(getOut(m, outs[0][0]), n, id, outs[0][0], depth + 1)
  }
  go(flow.start, st.total, null, null, 0)
  return { vol, edge }
}

function template(line) {
  return {
    start: 'greet',
    nodes: {
      greet: { type: 'say', x: 30, y: 40, text: line.greeting || `Thanks for calling ${line.brand || 'us'}.`, next: 'hrs' },
      hrs: { type: 'hours', x: 290, y: 40, open: 'menu', closed: 'aiq' },
      menu: { type: 'menu', x: 550, y: 40, nl: false, prompt: '', options: [
        { key: '1', label: 'Repair or service', words: ['repair', 'broken', 'spring', 'opener'], next: 'q1' },
        { key: '2', label: 'New door quote', words: ['new door', 'quote', 'install'], next: 'q2' },
        { key: '3', label: 'Billing', words: ['bill', 'invoice', 'payment'], next: 'q3' }], timeout_next: 'q1' },
      q1: { type: 'queue', x: 830, y: 20, label: 'Service', queue: 'service', skill: '', priority: 0 },
      q2: { type: 'queue', x: 830, y: 150, label: 'Sales', queue: 'sales', skill: '', priority: 5 },
      q3: { type: 'queue', x: 830, y: 280, label: 'Billing', queue: 'billing', skill: '', priority: 0 },
      aiq: { type: 'ai', x: 550, y: 330 },
    },
  }
}

export default function CallFlowBuilder({ clientId = null, modern = false }) {
  const args = useCallback(x => (clientId ? { ...x, p_client: clientId } : x), [clientId])
  const [d, setD] = useState(null)
  const [lineId, setLineId] = useState('')
  const [flow, setFlow] = useState(null)
  const [on, setOn] = useState(false)
  const [sel, setSel] = useState(null)
  const [link, setLink] = useState(null)      // { from, port, x, y }
  const [msg, setMsg] = useState(''), [err, setErr] = useState('')
  const canvas = useRef(null), drag = useRef(null)
  const [stats, setStats] = useState(null)
  const [showTraffic, setShowTraffic] = useState(true)
  const [sim, setSim] = useState(null)        // test call: { at, log: [], known, open, voice, done }

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('cx_setup_get', args({}))
    if (error) setErr(error.message); else setD(data)
  }, [args])
  useEffect(() => { load() }, [load])
  // New portals: open the first Advanced line right away and keep today's traffic fresh.
  useEffect(() => { if (modern && d && !lineId) { const f = (d.lines || []).find(l => l.engine === 'conf'); if (f) setLineId(f.id) } }, [modern, d, lineId])
  useEffect(() => {
    if (!modern) return
    let live = true
    const get = () => supabase.rpc('cf_stats', { p_client: clientId }).then(({ data }) => { if (live && data) setStats(data) })
    get(); const t = setInterval(get, 30000)
    return () => { live = false; clearInterval(t) }
  }, [modern, clientId])
  const line = useMemo(() => d?.lines?.find(l => l.id === lineId) || null, [d, lineId])
  useEffect(() => {
    if (!line) return
    setFlow(line.cx?.flow?.nodes ? JSON.parse(JSON.stringify(line.cx.flow)) : template(line))
    setOn(!!line.cx?.flow_on); setSel(null)
  }, [line])

  const nodes = flow?.nodes || {}
  const put = (id, n) => setFlow(f => ({ ...f, nodes: { ...f.nodes, [id]: n } }))
  const pt = e => { const r = canvas.current.getBoundingClientRect(); return { x: e.clientX - r.left + canvas.current.scrollLeft, y: e.clientY - r.top + canvas.current.scrollTop } }

  function onMove(e) {
    if (drag.current) { const p = pt(e); const { id, dx, dy } = drag.current; put(id, { ...nodes[id], x: Math.max(0, p.x - dx), y: Math.max(0, p.y - dy) }) }
    if (link) { const p = pt(e); setLink(l => ({ ...l, x: p.x, y: p.y })) }
  }
  function onUp() { drag.current = null; if (link) setLink(null) }
  function dropOn(id) { if (link && link.from !== id) { put(link.from, setOut(nodes[link.from], link.port, id)); setLink(null) } }
  function addNode(type) {
    const id = uid(), base = { type, x: 40 + Object.keys(nodes).length * 12, y: 380 + Object.keys(nodes).length * 8 }
    const extra = type === 'menu' ? { options: [{ key: '1', label: 'Option 1', words: [] }], prompt: '', nl: false } : type === 'queue' ? { label: 'Queue', queue: '', skill: '', priority: 0 } : type === 'say' ? { text: '' } : {}
    put(id, { ...base, ...extra }); setSel(id)
    if (!flow.start) setFlow(f => ({ ...f, start: id }))
  }
  function remove(id) {
    setFlow(f => {
      const n2 = {}
      for (const [k, v] of Object.entries(f.nodes)) {
        if (k === id) continue
        let w = { ...v }
        for (const [port] of TYPES[v.type].outs(v)) if (getOut(w, port) === id) w = setOut(w, port, null)
        n2[k] = w
      }
      return { start: f.start === id ? Object.keys(n2)[0] || null : f.start, nodes: n2 }
    })
    setSel(null)
  }
  const problems = useMemo(() => {
    const p = []
    if (!flow?.start || !nodes[flow.start]) p.push('Pick a start block.')
    for (const [id, n] of Object.entries(nodes)) {
      const name = `“${TYPES[n.type].label}${n.label ? ' · ' + n.label : ''}”`
      if (n.type === 'menu') (n.options || []).forEach(o => { if (!o.next) p.push(`${name}: option ${o.key} isn’t connected.`) })
      if (n.type === 'hours' && !n.open) p.push(`${name}: “Open” isn’t connected.`)
      if (n.type === 'say' && !n.next) p.push(`${name}: “Then” isn’t connected (callers would go to the line’s default queue).`)
      if (n.type === 'transfer' && String(n.number || '').replace(/\D/g, '').length < 10) p.push(`${name}: add a 10-digit number.`)
      if (id === flow.start) continue
      const reached = Object.values(nodes).some(m => TYPES[m.type].outs(m).some(([port]) => getOut(m, port) === id))
      if (!reached) p.push(`${name} isn’t connected to anything.`)
    }
    return p
  }, [flow, nodes])

  async function save(flowOn) {
    const clean = { start: flow.start, nodes: Object.fromEntries(Object.entries(nodes).map(([k, n]) => [k, n.type === 'menu' ? { ...n, options: (n.options || []).map(o => ({ ...o, key: String(o.key) })) } : n])) }
    const { error } = await supabase.rpc('cx_line_cx_save', args({ p_line: line.id, p_engine: line.engine, p_cx: { ...(line.cx || {}), flow: clean, flow_on: flowOn } }))
    if (error) { setErr(error.message); return }
    setErr(''); setOn(flowOn); setMsg(flowOn ? 'Saved — calls now follow this flow.' : 'Saved.'); setTimeout(() => setMsg(''), 3000); load()
  }

  if (err && !d) return <div style={S.card}><b>Couldn’t load call flows.</b><p style={S.mut}>{err}</p></div>
  if (!d) return <div style={S.card}>Loading…</div>
  const conf = (d.lines || []).filter(l => l.engine === 'conf')
  const n = sel ? nodes[sel] : null
  const port = (id, k) => ({ x: nodes[id].x + W, y: nodes[id].y + 62 + k * 24 + (modern && showTraffic ? 22 : 0) })   // header 28 + summary 22 (+ traffic 22) + row 24
  const tr = modern && showTraffic ? traffic(flow, stats) : { vol: {}, edge: {} }
  const maxEdge = Math.max(1, ...Object.values(tr.edge))

  // ---- test call ----
  const speak = (txt, on) => { try { if (on && window.speechSynthesis) { const u = new SpeechSynthesisUtterance(txt); u.rate = 1.02; window.speechSynthesis.speak(u) } } catch { /* no voice */ } }
  function walk(state, from) {
    let at = from, log = [...state.log], guard = 0
    while (at && nodes[at] && guard++ < 30) {
      const m = nodes[at]
      if (m.type === 'say') { log.push({ k: 'say', t: m.text || '(silence)' }); speak(m.text || '', state.voice); at = m.next; continue }
      if (m.type === 'hours') { log.push({ k: 'sys', t: state.open ? 'Business hours: open' : 'Business hours: closed — the closure message plays' }); at = state.open ? m.open : m.closed; continue }
      if (m.type === 'caller') { log.push({ k: 'sys', t: state.known ? 'Caller recognized as a returning customer' : 'New caller' }); at = state.known ? m.known : m.unknown; continue }
      if (m.type === 'menu') { const p = menuPrompt(m); log.push({ k: 'say', t: p }); speak(p, state.voice); return { ...state, at, log, done: false } }
      if (m.type === 'queue') {
        const q = qStat(stats, m)
        log.push({ k: 'end', t: `Caller joins “${m.label || m.queue || 'Queue'}”${m.skill ? ` (needs ${m.skill})` : ''}${m.priority ? `, priority ${m.priority}` : ''}.` +
          (stats ? ` ${stats.agents_ready ?? 0} agent${stats.agents_ready === 1 ? '' : 's'} ready · ${q?.waiting ?? 0} waiting · expected wait about ${mmss(q?.asa ?? stats.asa ?? 0)}.` : '') })
        return { ...state, at, log, done: true }
      }
      if (m.type === 'ai') { log.push({ k: 'end', t: 'The digital assistant (AI CSR) answers, helps the caller, and sends a summary to the team.' }); return { ...state, at, log, done: true } }
      if (m.type === 'voicemail') { log.push({ k: 'end', t: 'Caller leaves a voicemail — it is transcribed and a callback task is created.' }); return { ...state, at, log, done: true } }
      if (m.type === 'transfer') { log.push({ k: 'end', t: `Call is transferred to ${m.number || '(no number set)'}.` }); return { ...state, at, log, done: true } }
      if (m.type === 'hangup') { log.push({ k: 'end', t: 'Call ends.' }); return { ...state, at, log, done: true } }
      break
    }
    log.push({ k: 'end', t: 'Nothing is connected here — the caller would go to the line’s default queue.' })
    return { ...state, at: null, log, done: true }
  }
  const startSim = (known, open, voice) => { try { window.speechSynthesis?.cancel() } catch { /* */ } setSim(walk({ log: [], known, open, voice }, flow.start)) }
  const pressKey = o => { const s1 = { ...sim, log: [...sim.log, { k: 'you', t: `Caller ${o.key ? 'pressed ' + o.key : 'said nothing'}${o.label ? ' — “' + o.label + '”' : ''}` }] }; setSim(walk(s1, o.next)) }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ ...S.card, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <div>
          <div style={S.h2}>Call flow</div>
          <div style={S.mut}>Design what callers hear and where they go. Only lines on the Advanced engine can use a call flow.</div>
        </div>
        <select value={lineId} onChange={e => setLineId(e.target.value)} style={S.input}>
          <option value="">Pick a line…</option>{conf.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </div>
      {conf.length === 0 && <div style={S.card}><div style={S.mut}>No Advanced-engine lines yet. Switch a line to Advanced in Phone setup → Advanced engine first.</div></div>}
      {line && flow && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 300px', gap: 14, alignItems: 'start' }}>
          <div style={S.card}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              {Object.entries(TYPES).map(([t, v]) => <button key={t} onClick={() => addNode(t)} style={{ ...S.small, borderColor: v.color, color: v.color }}>+ {v.label}</button>)}
              <button onClick={() => { if (window.confirm('Replace this flow with the starter template?')) { setFlow(template(line)); setSel(null) } }} style={S.small}>Start over</button>
              {modern && <button onClick={() => { if (window.confirm('Load the customer-support starter? Nothing changes for callers until you save.')) { setFlow(supportTemplate(line)); setSel(null); setSim(null) } }} style={{ ...S.small, background: G, color: '#fff', borderColor: G }}>★ Customer-support starter</button>}
              {modern && <label style={{ ...S.small, display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={showTraffic} onChange={e => setShowTraffic(e.target.checked)} /> Today’s traffic</label>}
            </div>
            {modern && stats && <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5, margin: '2px 0 8px', color: 'light-dark(#334155, #c6d3d8)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800, color: GT }}><span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--gd, #00728A)', boxShadow: '0 0 0 3px color-mix(in srgb, var(--gd, #00728A) 25%, transparent)' }} />Live</span>
              <span><b>{Number(stats.total || 0).toLocaleString()}</b> calls today</span>
              <span><b>{stats.waiting ?? 0}</b> waiting now</span>
              <span><b>{stats.agents_ready ?? 0}</b> agents ready</span>
              <span>Service level <b>{stats.sl ?? '—'}%</b></span>
              <span>Avg speed of answer <b>{mmss(stats.asa)}</b></span>
              <span>Returning callers <b>{stats.total ? Math.round(100 * (stats.known || 0) / stats.total) : 0}%</b></span>
            </div>}
            <div ref={canvas} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
              style={{ position: 'relative', height: 560, overflow: 'auto', background: 'radial-gradient(light-dark(#e2e8f0, #222c31) 1px, transparent 1px) 0 0 / 18px 18px', borderRadius: 10, border: '1px solid light-dark(#e2e8f0, #2a3439)', touchAction: 'none' }}>
              <svg style={{ position: 'absolute', inset: 0, width: 2000, height: 1400, pointerEvents: 'none' }}>
                <defs><marker id="cfb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#64748b" /></marker></defs>
                {Object.entries(nodes).flatMap(([id, m]) => TYPES[m.type].outs(m).map(([p], k) => {
                  const to = getOut(m, p); if (!to || !nodes[to]) return null
                  const a = port(id, k), b = { x: nodes[to].x, y: nodes[to].y + 16 }, mx = (a.x + b.x) / 2
                  const ev = tr.edge[id + '|' + p], simHot = sim && sim.log.length && (sim.at === to)
                  return <g key={id + p}>
                    <path d={`M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x - 2},${b.y}`} fill="none" stroke={simHot ? 'var(--gd, #00728A)' : ev ? 'light-dark(#0e7490, #5fd0e4)' : '#64748b'} strokeOpacity={ev ? 0.75 : 1} strokeWidth={ev ? 1.6 + 5 * (ev / maxEdge) : 1.6} markerEnd="url(#cfb-arrow)" />
                    {ev > 0 && <text x={mx} y={(a.y + b.y) / 2 - 4} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="light-dark(#0e7490, #7fdcec)" style={{ paintOrder: 'stroke', stroke: 'light-dark(#fff, #0b1418)', strokeWidth: 3 }}>{ev.toLocaleString()}</text>}
                  </g>
                }))}
                {link && (() => { const k = TYPES[nodes[link.from].type].outs(nodes[link.from]).findIndex(([p]) => p === link.port); const a = port(link.from, k); return <path d={`M${a.x},${a.y} L${link.x},${link.y}`} stroke={G} strokeDasharray="4 3" strokeWidth="1.6" fill="none" /> })()}
              </svg>
              {Object.entries(nodes).map(([id, m]) => {
                const T = TYPES[m.type]
                return (
                  <div key={id} onPointerUp={() => dropOn(id)} onClick={() => setSel(id)}
                    style={{ position: 'absolute', left: m.x, top: m.y, width: W, background: 'light-dark(#fff, #161d21)', borderRadius: 10, boxShadow: sim && sim.at === id ? '0 0 0 3px var(--gd, #00728A), 0 0 18px color-mix(in srgb, var(--gd, #00728A) 45%, transparent)' : sel === id ? `0 0 0 2px ${T.color}` : '0 1px 3px rgba(0,0,0,0.15)', border: `1px solid ${link && link.from !== id ? T.color : '#e2e8f0'}`, userSelect: 'none' }}>
                    <div onPointerDown={e => { const p = pt(e); drag.current = { id, dx: p.x - m.x, dy: p.y - m.y }; e.preventDefault() }}
                      style={{ background: T.color, color: '#fff', borderRadius: '9px 9px 0 0', height: 28, boxSizing: 'border-box', padding: '6px 8px', fontSize: 12, fontWeight: 800, cursor: 'grab', display: 'flex', justifyContent: 'space-between' }}>
                      <span>{flow.start === id ? '▶ ' : ''}{T.label}</span><span style={{ opacity: 0.8 }}>⠿</span>
                    </div>
                    <div style={{ height: 22, boxSizing: 'border-box', padding: '4px 8px', fontSize: 11.5, color: 'light-dark(#475569, #b3c1c7)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {m.type === 'say' ? (m.text || '…') : m.type === 'queue' ? `${m.label || m.queue || 'Queue'}${m.skill ? ' · ' + m.skill : ''}` : m.type === 'transfer' ? (m.number || 'No number') : m.type === 'menu' ? (m.nl ? 'Keys + understands speech' : 'Keys + simple words') : ''}
                    </div>
                    {modern && showTraffic && (() => {
                      const v = tr.vol[id] || 0, q = m.type === 'queue' ? qStat(stats, m) : null
                      return <div style={{ height: 22, boxSizing: 'border-box', padding: '3px 8px', fontSize: 11, display: 'flex', gap: 8, alignItems: 'center', background: 'light-dark(#ecfeff, #0d2a30)', color: 'light-dark(#0e7490, #7fdcec)', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden' }}>
                        <span>{v.toLocaleString()} today</span>
                        {q && <span style={{ fontWeight: 600 }}>SL {q.sl ?? '—'}% · ASA {mmss(q.asa)} · {q.waiting || 0} waiting</span>}
                        {!q && stats?.total > 0 && <span style={{ fontWeight: 600 }}>{Math.round(100 * v / stats.total)}% of calls</span>}
                      </div>
                    })()}
                    {T.outs(m).map(([p, l]) => (
                      <div key={p} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, padding: '0 0 0 8px', height: 24, boxSizing: 'border-box' }}>
                        <span style={{ color: getOut(m, p) ? '#0f172a' : '#b45309' }}>{l}</span>
                        <span title="Drag onto another block to connect" onPointerDown={e => { e.stopPropagation(); e.preventDefault(); const q = pt(e); setLink({ from: id, port: p, x: q.x, y: q.y }) }}
                          style={{ width: 14, height: 14, borderRadius: 7, background: getOut(m, p) ? T.color : '#fff', border: `2px solid ${T.color}`, marginRight: -7, cursor: 'crosshair' }} />
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
            <div style={{ ...S.mut, marginTop: 6 }}>Drag a block by its colored bar. Drag from a ● onto another block to connect. Click a block to edit it.</div>
          </div>

          <div style={{ display: 'grid', gap: 14 }}>
            <div style={S.card}>
              {!n && <div style={S.mut}>Click a block to edit it.</div>}
              {n && (
                <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
                  <div style={{ ...S.h3, color: TYPES[n.type].color }}>{TYPES[n.type].label}</div>
                  {n.type === 'say' && <>
                    <label>What callers hear<textarea rows={3} value={n.text || ''} onChange={e => put(sel, { ...n, text: e.target.value })} style={S.field} /></label>
                    <label>…or a recording (MP3 link)<input value={n.audio_url || ''} onChange={e => put(sel, { ...n, audio_url: e.target.value })} style={S.field} /></label>
                  </>}
                  {n.type === 'hours' && <div style={S.mut}>Uses the line’s hours, holidays and storm closures. When closed, the closure message plays first.</div>}
                  {n.type === 'caller' && <div style={S.mut}>“Known” = the number matches a customer, a team member, or someone a CSR talked to recently.</div>}
                  {n.type === 'menu' && <>
                    <label>Prompt (optional)<input value={n.prompt || ''} onChange={e => put(sel, { ...n, prompt: e.target.value })} placeholder="Read automatically from the options" style={S.field} /></label>
                    <label style={{ display: 'flex', gap: 6 }}><input type="checkbox" checked={!!n.nl} onChange={e => put(sel, { ...n, nl: e.target.checked })} /> Understand what callers say (AI)</label>
                    {(n.options || []).map((o, k) => (
                      <div key={k} style={{ border: '1px solid light-dark(#e2e8f0, #2a3439)', borderRadius: 8, padding: 6, display: 'grid', gap: 4 }}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <input value={o.key} onChange={e => put(sel, { ...n, options: n.options.map((x, j) => (j === k ? { ...x, key: e.target.value.replace(/\D/g, '').slice(0, 1) } : x)) })} style={{ ...S.field, width: 36 }} />
                          <input value={o.label} onChange={e => put(sel, { ...n, options: n.options.map((x, j) => (j === k ? { ...x, label: e.target.value } : x)) })} placeholder="Label" style={{ ...S.field, flex: 1 }} />
                          <button style={S.x} onClick={() => put(sel, { ...n, options: n.options.filter((_, j) => j !== k) })}>×</button>
                        </div>
                        <input value={(o.words || []).join(', ')} onChange={e => put(sel, { ...n, options: n.options.map((x, j) => (j === k ? { ...x, words: e.target.value.split(',').map(w => w.trim()).filter(Boolean) } : x)) })} placeholder="Words callers might say (comma separated)" style={S.field} />
                      </div>
                    ))}
                    <button style={S.small} onClick={() => put(sel, { ...n, options: [...(n.options || []), { key: String((n.options || []).length + 1), label: '', words: [] }] })}>+ Option</button>
                  </>}
                  {n.type === 'queue' && <>
                    <label>Name<input value={n.label || ''} onChange={e => put(sel, { ...n, label: e.target.value })} style={S.field} /></label>
                    <label>Queue<input value={n.queue || ''} onChange={e => put(sel, { ...n, queue: e.target.value })} placeholder="service, sales…" style={S.field} /></label>
                    <label>Skill needed (optional)<input value={n.skill || ''} onChange={e => put(sel, { ...n, skill: e.target.value })} placeholder="spanish" style={S.field} /></label>
                    <label>Priority (higher = answered first)<input type="number" value={n.priority || 0} onChange={e => put(sel, { ...n, priority: Number(e.target.value) || 0 })} style={S.field} /></label>
                  </>}
                  {n.type === 'transfer' && <label>Number<input value={n.number || ''} onChange={e => put(sel, { ...n, number: e.target.value })} placeholder="(555) 555-5555" style={S.field} /></label>}
                  {n.type === 'ai' && <div style={S.mut}>Sends the caller to the line’s AI CSR number (voicemail if none is set).</div>}
                  {TYPES[n.type].outs(n).length > 0 && <div style={{ display: 'grid', gap: 4 }}>
                    <div style={S.cap}>Goes to</div>
                    {TYPES[n.type].outs(n).map(([p, l]) => (
                      <label key={p} style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ minWidth: 90 }}>{l}</span>
                        <select value={getOut(n, p) || ''} onChange={e => put(sel, setOut(n, p, e.target.value || null))} style={{ ...S.field, flex: 1 }}>
                          <option value="">— not connected —</option>
                          {Object.entries(nodes).filter(([k]) => k !== sel).map(([k, m]) => <option key={k} value={k}>{TYPES[m.type].label}{m.label ? ' · ' + m.label : m.type === 'say' && m.text ? ' · ' + m.text.slice(0, 24) : ''}</option>)}
                        </select></label>
                    ))}
                  </div>}
                  <div style={{ display: 'flex', gap: 6 }}>
                    {flow.start !== sel && <button style={S.small} onClick={() => setFlow(f => ({ ...f, start: sel }))}>▶ Make this the start</button>}
                    <button style={{ ...S.small, color: 'light-dark(#b91c1c, #e86464)' }} onClick={() => remove(sel)}>Delete block</button>
                  </div>
                </div>
              )}
            </div>
            {modern && <div style={S.card}>
              <div style={S.h3}>Test call</div>
              <div style={S.mut}>Walk through the flow as a caller would — nothing is dialed.</div>
              {!sim ? (
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  {[['New caller, during hours', false, true], ['Returning customer, during hours', true, true], ['Caller after hours', false, false]].map(([l, k, o]) => (
                    <button key={l} style={{ ...S.small, textAlign: 'left' }} onClick={() => startSim(k, o, false)}>▶ {l}</button>
                  ))}
                  <button style={{ ...S.small, textAlign: 'left' }} onClick={() => startSim(false, true, true)}>🔊 New caller, read the prompts aloud</button>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <div style={{ maxHeight: 280, overflow: 'auto', display: 'grid', gap: 5 }}>
                    {sim.log.map((x, i) => (
                      <div key={i} style={{ fontSize: 12.5, padding: '6px 8px', borderRadius: 8, background: x.k === 'say' ? 'light-dark(#f0fdfa, #0f2a26)' : x.k === 'you' ? 'light-dark(#eff6ff, #14243a)' : x.k === 'end' ? 'light-dark(#f0fdf4, #11291b)' : 'light-dark(#f8fafc, #1b2327)', fontWeight: x.k === 'end' ? 700 : 400 }}>
                        {x.k === 'say' ? '🔊 ' : x.k === 'you' ? '☎ ' : x.k === 'end' ? '✓ ' : '• '}{x.t}
                      </div>
                    ))}
                  </div>
                  {!sim.done && nodes[sim.at]?.type === 'menu' && (
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {(nodes[sim.at].options || []).map((o, k) => <button key={k} style={S.small} onClick={() => pressKey(o)}>{o.key} · {o.label || '…'}</button>)}
                      <button style={S.small} onClick={() => pressKey({ key: '', label: '', next: nodes[sim.at].timeout_next })}>Say nothing</button>
                    </div>
                  )}
                  <button style={S.small} onClick={() => { try { window.speechSynthesis?.cancel() } catch { /* */ } setSim(null) }}>{sim.done ? 'Run another test' : 'Stop test'}</button>
                </div>
              )}
            </div>}
            <div style={S.card}>
              <div style={S.h3}>{on ? 'This line follows the flow' : 'Not in use yet'}</div>
              {problems.length > 0
                ? <ul style={{ margin: '6px 0', paddingLeft: 18, fontSize: 12.5, color: 'light-dark(#92400e, #e1712d)' }}>{problems.slice(0, 8).map(p => <li key={p}>{p}</li>)}</ul>
                : <div style={{ ...S.mut, color: 'light-dark(#166534, #29bc61)' }}>Every block is connected.</div>}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                <button style={S.small} onClick={() => save(on)}>Save</button>
                {!on && <button disabled={problems.some(p => /start|isn’t connected\.$|10-digit|Open/.test(p))} style={S.primary} onClick={() => save(true)}>Save & use this flow</button>}
                {on && <button style={S.small} onClick={() => save(false)}>Stop using it</button>}
              </div>
              {msg && <div style={{ color: 'light-dark(#166534, #29bc61)', fontSize: 13, marginTop: 6 }}>{msg}</div>}
              {err && <div style={{ color: 'light-dark(#b91c1c, #e86464)', fontSize: 13, marginTop: 6 }}>{err}</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const S = {
  card: { background: 'light-dark(#fff, #161d21)', border: '1px solid light-dark(#e2e8f0, #2a3439)', borderRadius: 14, padding: 14 },
  h2: { fontSize: 17, fontWeight: 800, color: GT, marginBottom: 4 },
  h3: { fontSize: 15, fontWeight: 800, color: GT, marginBottom: 4 },
  mut: { fontSize: 12.5, color: 'light-dark(#64748b, #9fb4bb)' },
  cap: { fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.6, color: 'light-dark(#64748b, #9fb4bb)' },
  input: { padding: '7px 9px', fontSize: 13, borderRadius: 8, border: '1px solid light-dark(#cbd5e1, #3a464c)' },
  field: { display: 'block', width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: 13, borderRadius: 8, border: '1px solid light-dark(#cbd5e1, #3a464c)', marginTop: 3 },
  primary: { padding: '8px 14px', fontSize: 13, fontWeight: 700, borderRadius: 10, border: 'none', background: G, color: '#fff', cursor: 'pointer' },
  small: { padding: '5px 10px', fontSize: 12, fontWeight: 700, borderRadius: 8, border: '1px solid light-dark(#cbd5e1, #3a464c)', background: 'light-dark(#fff, #161d21)', cursor: 'pointer' },
  x: { border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 16, color: 'light-dark(#64748b, #9fb4bb)' },
}
