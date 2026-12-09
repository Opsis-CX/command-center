import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'

// ============================================================
// POP CALCULATOR (Becky 12/9) — on the Tokens page for everyone but agents.
//   "🧮 Calculator" opens a small floating calculator you can drag around.
//   "Pop out" moves it into its own little window (same calculator, same
//   numbers) so it can sit beside Command Center. Closing that window brings
//   it back. Also shows the result in dollars (10 tokens = $1).
//   No eval(): a plain left-to-right calculator.
// ============================================================

const RATE = 10
const fmt = (n) => {
  if (!isFinite(n)) return 'Error'
  const r = Math.round(n * 1e10) / 1e10
  const s = String(r)
  return s.length > 14 ? r.toPrecision(10).replace(/\.?0+$/, '') : s
}
const apply = (a, op, b) => op === '+' ? a + b : op === '−' ? a - b : op === '×' ? a * b : op === '÷' ? (b === 0 ? NaN : a / b) : b

function useCalc() {
  const [disp, setDisp] = useState('0')
  const [acc, setAcc] = useState(null)      // stored left side
  const [op, setOp] = useState(null)        // pending operator
  const [fresh, setFresh] = useState(true)  // next digit starts a new number
  const [line, setLine] = useState('')      // little history line above the number

  const press = useCallback((k) => {
    if (disp === 'Error' && k !== 'C') { setDisp('0'); setAcc(null); setOp(null); setFresh(true); setLine('') }
    if (/^[0-9]$/.test(k)) {
      setDisp(d => (fresh || d === '0' || d === 'Error') ? k : (d.replace('-', '').replace('.', '').length >= 14 ? d : d + k)); setFresh(false); return
    }
    if (k === '.') { setDisp(d => (fresh || d === 'Error') ? '0.' : (d.includes('.') ? d : d + '.')); setFresh(false); return }
    if (k === 'C') { setDisp('0'); setAcc(null); setOp(null); setFresh(true); setLine(''); return }
    if (k === '⌫') { if (!fresh) setDisp(d => (d.length <= 1 || (d.length === 2 && d.startsWith('-'))) ? '0' : d.slice(0, -1)); return }
    if (k === '±') { setDisp(d => d === '0' ? d : (d.startsWith('-') ? d.slice(1) : '-' + d)); return }
    if (k === '%') { setDisp(d => fmt(acc != null && op ? acc * parseFloat(d) / 100 : parseFloat(d) / 100)); setFresh(true); return }
    const cur = parseFloat(disp)
    if (['+', '−', '×', '÷'].includes(k)) {
      let left = cur
      if (acc != null && op && !fresh) { left = apply(acc, op, cur); setDisp(fmt(left)) }
      else if (acc != null && op && fresh) left = acc
      setAcc(left); setOp(k); setFresh(true); setLine(`${fmt(left)} ${k}`); return
    }
    if (k === '=') {
      if (acc == null || !op) return
      const r = apply(acc, op, cur)
      setLine(`${fmt(acc)} ${op} ${fmt(cur)} =`); setDisp(fmt(r)); setAcc(null); setOp(null); setFresh(true)
    }
  }, [disp, acc, op, fresh])

  return { disp, line, press }
}

const KEYS = [['C', '±', '%', '÷'], ['7', '8', '9', '×'], ['4', '5', '6', '−'], ['1', '2', '3', '+'], ['0', '.', '⌫', '=']]
const KEYMAP = { '/': '÷', '*': '×', x: '×', '-': '−', '+': '+', Enter: '=', '=': '=', Backspace: '⌫', Escape: 'C', Delete: 'C', '%': '%', '.': '.', ',': '.' }

function CalcBody({ calc, popped, onPop, onClose, onDragStart }) {
  const n = parseFloat(calc.disp)
  const btn = (k) => {
    const isOp = ['÷', '×', '−', '+', '='].includes(k)
    const isFn = ['C', '±', '%', '⌫'].includes(k)
    return (
      <button key={k} type="button" onClick={() => calc.press(k)}
        style={{ height: 46, border: 0, borderRadius: 10, fontSize: 18, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          background: isOp ? '#015974' : isFn ? '#DDEBEF' : '#F3F7F8', color: isOp ? '#fff' : '#0F2A33' }}>{k}</button>
    )
  }
  return (
    <div style={{ width: popped ? '100%' : 260, boxSizing: 'border-box', background: '#fff', borderRadius: popped ? 0 : 14, boxShadow: popped ? 'none' : '0 12px 36px rgba(0,0,0,.22)', border: popped ? 0 : '1px solid #D5E3E8', fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif', color: '#0F2A33', overflow: 'hidden' }}>
      <div onMouseDown={popped ? undefined : onDragStart}
        style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', background: '#015974', color: '#fff', cursor: popped ? 'default' : 'move', userSelect: 'none' }}>
        <span style={{ fontWeight: 700, fontSize: 13.5, flex: 1 }}>🧮 Calculator</span>
        <button type="button" onClick={onPop} title={popped ? 'Put it back in Command Center' : 'Open in its own window'}
          style={{ border: '1px solid rgba(255,255,255,.5)', background: 'transparent', color: '#fff', borderRadius: 6, fontSize: 12, padding: '2px 8px', cursor: 'pointer', fontFamily: 'inherit' }}>{popped ? 'Pop in' : 'Pop out'}</button>
        {!popped && <button type="button" onClick={onClose} title="Close" aria-label="Close calculator"
          style={{ border: 0, background: 'transparent', color: '#fff', fontSize: 18, lineHeight: 1, cursor: 'pointer', padding: '0 2px' }}>×</button>}
      </div>
      <div style={{ padding: 12 }}>
        <div style={{ background: '#F3F7F8', borderRadius: 10, padding: '8px 12px', textAlign: 'right', marginBottom: 10 }}>
          <div style={{ fontSize: 12, color: '#5B7680', minHeight: 16 }}>{calc.line}</div>
          <div style={{ fontSize: 28, fontWeight: 700, wordBreak: 'break-all' }}>{calc.disp}</div>
          <div style={{ fontSize: 12, color: '#5B7680' }} title="10 tokens = $1">
            {isFinite(n) ? `${fmt(n)} tokens = $${(n / RATE).toFixed(2)}` : ''}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
          {KEYS.flat().map(btn)}
        </div>
      </div>
    </div>
  )
}

export default function PopCalculator() {
  const calc = useCalc()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(() => ({ x: Math.max(16, window.innerWidth - 300), y: 120 }))
  const [win, setWin] = useState(null)        // the pop-out window, when popped
  const drag = useRef(null)

  // Typing works while the calculator is open (in the page or in its own window),
  // but never steals keys from a text box.
  useEffect(() => {
    if (!open && !win) return
    const target = win || window
    const onKey = (e) => {
      const t = e.target
      if (!win && t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const k = /^[0-9]$/.test(e.key) ? e.key : KEYMAP[e.key]
      if (!k) return
      e.preventDefault(); calc.press(k)
    }
    target.addEventListener('keydown', onKey)
    return () => target.removeEventListener('keydown', onKey)
  }, [open, win, calc])

  // Dragging the floating panel by its title bar.
  const onDragStart = (e) => {
    if (e.target.closest('button')) return
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }
    const move = (ev) => {
      if (!drag.current) return
      setPos({ x: Math.min(Math.max(0, ev.clientX - drag.current.dx), window.innerWidth - 120), y: Math.min(Math.max(0, ev.clientY - drag.current.dy), window.innerHeight - 60) })
    }
    const up = () => { drag.current = null; window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }

  const popOut = () => {
    const w = window.open('', 'cc-calculator', 'width=290,height=440,resizable=yes')
    if (!w) return // popup blocked — stays in the page
    w.document.title = 'Calculator · Command Center'
    w.document.body.style.margin = '0'
    w.document.body.innerHTML = ''
    w.addEventListener('beforeunload', () => { setWin(null); setOpen(true) })
    setWin(w); setOpen(false)
  }
  const popIn = () => { if (win) { try { win.close() } catch { /* ignore */ } } setWin(null); setOpen(true) }
  useEffect(() => () => { if (win) { try { win.close() } catch { /* ignore */ } } }, [win])

  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => (win ? win.focus() : setOpen(o => !o))} title="Open a calculator (10 tokens = $1)">
        🧮 Calculator
      </button>
      {open && !win && createPortal(
        <div style={{ position: 'fixed', left: pos.x, top: pos.y, zIndex: 9000 }}>
          <CalcBody calc={calc} popped={false} onPop={popOut} onClose={() => setOpen(false)} onDragStart={onDragStart} />
        </div>, document.body)}
      {win && createPortal(<CalcBody calc={calc} popped onPop={popIn} />, win.document.body)}
    </>
  )
}
