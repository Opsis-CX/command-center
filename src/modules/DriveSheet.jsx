import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { evaluate, display, isError, addr, parseAddr, colName, shiftFormula, shiftCells, parseCSV, toCSV, MAX_ROWS, MAX_COLS, FUNCTION_NAMES } from '../lib/sheetEngine'
import DriveComments from './DriveComments'

// ============================================================
// TEAM DRIVE SHEETS (2026-12-18) — spreadsheet editor for Team Drive.
// Data: drive_items.sheet_data = { tabs: [{id,name,rows,cols,colW,freeze}], cells: {tabId: {A1: {v,b,i,al,fmt,c,bg}}} }
// Saving: only changed cells go to drive_sheet_save(), which merges them on the server, so two people
// editing different cells never overwrite each other. Other people's edits show up every few seconds.
// Viewers and commenters can select and copy; commenters can comment on a cell.
// ============================================================

const ROW_H = 28
const HEAD_H = 28
const NUM_W = 48
const DEF_W = 110
const COLORS = ['#0d1518', '#c0392b', '#d97706', '#1f8a53', '#0077b6', '#7c3aed', '#db2777', '#ffffff']
const FILLS = ['', '#fff3a3', '#c6f6d5', '#bee3f8', '#fed7d7', '#e9d8fd', '#eef2f3', '#0d1518']
const newTab = (n) => ({ id: 't' + Math.random().toString(36).slice(2, 9), name: 'Sheet' + n, rows: 100, cols: 26, colW: {}, freeze: 0 })

const css = `
.ds{position:fixed;inset:0;z-index:1000;background:var(--canvas);display:flex;flex-direction:column;color:var(--ink)}
.ds-top{display:flex;align-items:center;gap:10px;padding:10px 18px;background:var(--surface);border-bottom:1px solid var(--line);flex-wrap:wrap}
.ds-tools{display:flex;align-items:center;gap:4px;padding:6px 14px;background:var(--surface);border-bottom:1px solid var(--line);flex-wrap:wrap}
.ds-tb{border:1px solid transparent;background:transparent;border-radius:6px;min-width:30px;height:30px;padding:0 7px;font-size:13px;cursor:pointer;color:var(--ink);display:inline-flex;align-items:center;justify-content:center;gap:4px;font-family:inherit}
.ds-tb:hover{background:var(--line-soft)}
.ds-tb.on{background:var(--accent-bg);color:var(--accent);border-color:var(--accent-bg)}
.ds-tb:disabled{opacity:.4;cursor:default}
.ds-sep{width:1px;height:20px;background:var(--line);margin:0 4px}
.ds-fbar{display:flex;align-items:center;gap:8px;padding:6px 14px;background:var(--surface);border-bottom:1px solid var(--line)}
.ds-fbar .ref{width:70px;font-size:12.5px;font-weight:600;color:var(--ink-soft);text-align:center;border-right:1px solid var(--line)}
.ds-fbar input{flex:1;border:0;outline:0;font-size:13.5px;font-family:ui-monospace,Menlo,Consolas,monospace;background:transparent;color:var(--ink)}
.ds-grid{flex:1;overflow:auto;position:relative;background:var(--surface);outline:none}
.ds-c{position:absolute;box-sizing:border-box;border-right:1px solid #e3e8ea;border-bottom:1px solid #e3e8ea;padding:0 6px;font-size:13px;line-height:${ROW_H - 1}px;white-space:nowrap;overflow:hidden;text-overflow:clip;cursor:cell;user-select:none}
.ds-h{position:absolute;box-sizing:border-box;background:#f3f6f7;border-right:1px solid #d6dde0;border-bottom:1px solid #d6dde0;font-size:11.5px;font-weight:600;color:#4d6670;display:flex;align-items:center;justify-content:center;user-select:none}
.ds-h.on{background:#dcebf5;color:var(--accent)}
.ds-rs{position:absolute;top:0;right:-3px;width:6px;height:100%;cursor:col-resize;z-index:2}
.ds-sel{position:absolute;border:2px solid var(--accent);background:rgba(0,119,182,.07);pointer-events:none;z-index:4;box-sizing:border-box}
.ds-act{position:absolute;border:2px solid var(--accent);pointer-events:none;z-index:5;box-sizing:border-box}
.ds-edit{position:absolute;z-index:6;border:2px solid var(--accent);box-sizing:border-box;font-size:13px;padding:0 5px;outline:none;box-shadow:0 2px 10px rgba(0,0,0,.15);background:#fff;color:#0d1518;font-family:inherit}
.ds-tabs{display:flex;align-items:center;gap:2px;padding:4px 10px;background:#f3f6f7;border-top:1px solid var(--line);overflow-x:auto}
.ds-tab{border:0;background:transparent;padding:7px 14px;border-radius:6px 6px 0 0;font-size:13px;cursor:pointer;color:var(--ink-soft);font-family:inherit;white-space:nowrap}
.ds-tab.on{background:var(--surface);color:var(--accent);font-weight:600;box-shadow:0 -2px 0 var(--accent) inset}
.ds-pop{position:absolute;z-index:1100;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:8px}
.ds-pop .sw{width:22px;height:22px;border-radius:5px;border:1px solid var(--line);cursor:pointer;padding:0}
.ds-menu button{display:block;width:100%;border:0;background:transparent;text-align:left;padding:7px 12px;border-radius:6px;font-size:13px;cursor:pointer;color:var(--ink);font-family:inherit;white-space:nowrap}
.ds-menu button:hover{background:var(--line-soft)}
.ds-note{position:absolute;top:0;right:0;width:0;height:0;border-top:7px solid #f5b301;border-left:7px solid transparent}
.ds-side{width:330px;flex:none;border-left:1px solid var(--line);background:var(--surface);overflow:auto;padding:14px}
`

function Pop({ children, onClose, style }) {
  useEffect(() => {
    const h = (e) => { if (!e.target.closest('.ds-pop') && !e.target.closest('[data-pop-btn]')) onClose() }
    setTimeout(() => document.addEventListener('mousedown', h), 0)
    return () => document.removeEventListener('mousedown', h)
  }, [onClose])
  return <div className="ds-pop" style={style}>{children}</div>
}

export default function DriveSheet({ item, access, canManage, me, people, peopleById, onClose, onRenamed, toast }) {
  const canEdit = access === 'edit'
  const canComment = access === 'edit' || access === 'comment'
  const init = useMemo(() => {
    const d = item.sheet_data && item.sheet_data.tabs?.length ? item.sheet_data : { tabs: [newTab(1)], cells: {} }
    return { tabs: d.tabs, cells: d.cells || {} }
  }, [item.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const [tabs, setTabs] = useState(init.tabs)
  const [cells, setCells] = useState(init.cells)       // { tabId: { A1: cell } }
  const [tabId, setTabId] = useState(init.tabs[0].id)
  const [act, setAct] = useState({ c: 0, r: 0 })
  const [anc, setAnc] = useState({ c: 0, r: 0 })
  const [editing, setEditing] = useState(null)          // string while editing the active cell
  const [editSrc, setEditSrc] = useState('cell')        // 'cell' | 'bar'
  const [name, setName] = useState(item.name)
  const [status, setStatus] = useState('Saved')
  const [pop, setPop] = useState(null)                  // 'color' | 'fill' | 'insert' | 'more'
  const [renaming, setRenaming] = useState(null)
  const [confirmDel, setConfirmDel] = useState(null)
  const [showComments, setShowComments] = useState(false)
  const [openComments, setOpenComments] = useState([])
  const [scroll, setScroll] = useState({ top: 0, h: 800, left: 0, w: 1200 })
  const [hist, setHist] = useState({ undo: [], redo: [] })

  const gridRef = useRef(null)
  const editRef = useRef(null)
  const pending = useRef({})        // { tabId: { A1: cell|null } }
  const tabsDirty = useRef(false)
  const saveTimer = useRef(null)
  const saving = useRef(false)
  const dragging = useRef(false)
  const clip = useRef(null)          // { tsv, origin:{c,r}, rows: [[cell]] }
  const resize = useRef(null)
  const live = useRef({ tabs, cells }); live.current = { tabs, cells }

  const tab = tabs.find(t => t.id === tabId) || tabs[0]
  const tcells = cells[tab.id] || {}
  const get = useMemo(() => evaluate(tcells), [tcells])
  const colW = (c) => tab.colW?.[c] || DEF_W
  const colX = useMemo(() => { const xs = [0]; for (let c = 0; c < tab.cols; c++) xs.push(xs[c] + (tab.colW?.[c] || DEF_W)); return xs }, [tab.cols, tab.colW])
  const totalW = colX[tab.cols]
  const sel = { c1: Math.min(act.c, anc.c), c2: Math.max(act.c, anc.c), r1: Math.min(act.r, anc.r), r2: Math.max(act.r, anc.r) }
  const freeze = tab.freeze || 0
  const commentCells = useMemo(() => {
    const s = new Set()
    for (const c of openComments) { const m = /^(.*)!([A-Z]+\d+)$/.exec(c.anchor || ''); if (m && m[1] === tab.name) s.add(m[2]) }
    return s
  }, [openComments, tab.name])

  // ---------- saving ----------
  const flush = useCallback(async () => {
    if (saving.current) { clearTimeout(saveTimer.current); saveTimer.current = setTimeout(flush, 400); return }
    const p = pending.current, sendTabs = tabsDirty.current
    if (!Object.keys(p).length && !sendTabs) return
    pending.current = {}; tabsDirty.current = false
    saving.current = true; setStatus('Saving…')
    const { error } = await supabase.rpc('drive_sheet_save', { p_item: item.id, p_tabs: sendTabs ? live.current.tabs : null, p_cells: p })
    saving.current = false
    if (error) {
      // put it back so nothing is lost; try again shortly
      for (const [t, m] of Object.entries(p)) pending.current[t] = { ...m, ...(pending.current[t] || {}) }
      if (sendTabs) tabsDirty.current = true
      setStatus('Couldn’t save — retrying… (' + error.message + ')')
      saveTimer.current = setTimeout(flush, 4000)
      return
    }
    setStatus(Object.keys(pending.current).length ? 'Saving…' : 'Saved')
  }, [item.id])
  const queueSave = useCallback(() => { setStatus('Editing…'); clearTimeout(saveTimer.current); saveTimer.current = setTimeout(flush, 700) }, [flush])
  useEffect(() => () => { clearTimeout(saveTimer.current); flush() }, [flush])
  useEffect(() => {
    const h = (e) => { if (Object.keys(pending.current).length || tabsDirty.current) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h)
  }, [])

  // ---------- pull in other people's edits ----------
  useEffect(() => {
    const t = setInterval(async () => {
      if (saving.current || Object.keys(pending.current).length || tabsDirty.current || document.hidden) return
      const { data } = await supabase.from('drive_items').select('sheet_data,name').eq('id', item.id).maybeSingle()
      if (!data?.sheet_data || saving.current || Object.keys(pending.current).length || tabsDirty.current) return
      const sd = data.sheet_data
      if (JSON.stringify(sd.cells) !== JSON.stringify(live.current.cells)) setCells(sd.cells || {})
      if (sd.tabs?.length && JSON.stringify(sd.tabs) !== JSON.stringify(live.current.tabs)) {
        setTabs(sd.tabs); if (!sd.tabs.some(x => x.id === tabId)) setTabId(sd.tabs[0].id)
      }
    }, 5000)
    return () => clearInterval(t)
  }, [item.id, tabId])

  // ---------- change helpers (all edits go through here → undo + save) ----------
  const applyCells = useCallback((tid, changes, { record = true } = {}) => {
    // changes: { A1: cell|null }
    const before = {}
    const cur = live.current.cells[tid] || {}
    for (const k of Object.keys(changes)) before[k] = cur[k] || null
    setCells(all => {
      const next = { ...(all[tid] || {}) }
      for (const [k, v] of Object.entries(changes)) { if (v == null || (v.v == null || v.v === '') && !v.b && !v.i && !v.bg && !v.c && !v.al && !v.fmt) delete next[k]; else next[k] = v }
      return { ...all, [tid]: next }
    })
    const pm = pending.current[tid] || (pending.current[tid] = {})
    for (const [k, v] of Object.entries(changes)) pm[k] = v == null || ((v.v == null || v.v === '') && !v.b && !v.i && !v.bg && !v.c && !v.al && !v.fmt) ? null : v
    if (record) setHist(h => ({ undo: [...h.undo.slice(-99), { tid, before, after: changes }], redo: [] }))
    queueSave()
  }, [queueSave])
  const replaceTabCells = (tid, nextCells) => {
    const cur = live.current.cells[tid] || {}
    const ch = {}
    for (const k of new Set([...Object.keys(cur), ...Object.keys(nextCells)])) if (JSON.stringify(cur[k]) !== JSON.stringify(nextCells[k])) ch[k] = nextCells[k] || null
    if (Object.keys(ch).length) applyCells(tid, ch)
  }
  const updateTab = (patch) => {
    setTabs(ts => ts.map(t => t.id === tab.id ? { ...t, ...patch } : t))
    tabsDirty.current = true; queueSave()
  }
  const undo = () => setHist(h => {
    const e = h.undo[h.undo.length - 1]; if (!e) return h
    applyCells(e.tid, e.before, { record: false }); setTabId(e.tid)
    return { undo: h.undo.slice(0, -1), redo: [...h.redo, e] }
  })
  const redo = () => setHist(h => {
    const e = h.redo[h.redo.length - 1]; if (!e) return h
    applyCells(e.tid, e.after, { record: false }); setTabId(e.tid)
    return { undo: [...h.undo, e], redo: h.redo.slice(0, -1) }
  })

  const forSel = (fn) => {
    const ch = {}
    for (let r = sel.r1; r <= sel.r2; r++) for (let c = sel.c1; c <= sel.c2; c++) { const k = addr(c, r); ch[k] = fn(tcells[k] || {}, k) }
    applyCells(tab.id, ch)
  }
  const setFmt = (patch) => { if (!canEdit) return; forSel(cell => { const n = { ...cell, ...patch }; for (const k of Object.keys(patch)) if (patch[k] == null || patch[k] === false || patch[k] === '') delete n[k]; return n }) }
  const activeCell = tcells[addr(act.c, act.r)] || {}

  // ---------- editing ----------
  const startEdit = (initial, src = 'cell') => {
    if (!canEdit) return
    setEditSrc(src)
    setEditing(initial != null ? initial : (activeCell.v ?? ''))
  }
  const commit = (move) => {
    if (editing == null) return
    const k = addr(act.c, act.r)
    const old = tcells[k] || {}
    let v = editing
    if (typeof v === 'string' && v.startsWith('=')) v = '=' + v.slice(1).replace(/([a-z]+\$?\d+)/gi, (m) => m.toUpperCase())
    if ((old.v ?? '') !== v) applyCells(tab.id, { [k]: { ...old, v } })
    setEditing(null)
    if (move) moveAct(move[0], move[1])
    gridRef.current?.focus()
  }
  const moveAct = (dc, dr, extend = false) => {
    const nc = Math.max(0, Math.min(tab.cols - 1, act.c + dc)), nr = Math.max(0, Math.min(tab.rows - 1, act.r + dr))
    setAct({ c: nc, r: nr }); if (!extend) setAnc({ c: nc, r: nr })
    ensureVisible(nc, nr)
  }
  const ensureVisible = (c, r) => {
    const g = gridRef.current; if (!g) return
    const top = HEAD_H + r * ROW_H, frozenH = freeze * ROW_H
    if (top - frozenH < g.scrollTop + HEAD_H && r >= freeze) g.scrollTop = top - HEAD_H - frozenH
    else if (top + ROW_H > g.scrollTop + g.clientHeight) g.scrollTop = top + ROW_H - g.clientHeight
    const left = NUM_W + colX[c], right = left + colW(c)
    if (left < g.scrollLeft + NUM_W) g.scrollLeft = left - NUM_W
    else if (right > g.scrollLeft + g.clientWidth) g.scrollLeft = right - g.clientWidth
  }
  const formulaInsertPoint = editing != null && typeof editing === 'string' && editing.startsWith('=') && /[=(,+\-*/^&<>:]\s*$/.test(editing)

  // ---------- keyboard ----------
  const onKey = (e) => {
    if (editing != null) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (canEdit) (e.shiftKey ? redo() : undo()); return }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); if (canEdit) redo(); return }
    if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); setFmt({ b: !activeCell.b }); return }
    if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); setFmt({ i: !activeCell.i }); return }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setAnc({ c: 0, r: 0 }); setAct({ c: tab.cols - 1, r: tab.rows - 1 }); return }
    const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
    if (arrows[e.key]) { e.preventDefault(); moveAct(...arrows[e.key], e.shiftKey); return }
    if (e.key === 'Tab') { e.preventDefault(); moveAct(e.shiftKey ? -1 : 1, 0); return }
    if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) moveAct(0, -1); else startEdit(); return }
    if (e.key === 'F2') { e.preventDefault(); startEdit(); return }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (canEdit) forSel(cell => { const n = { ...cell }; delete n.v; return n }); return }
    if (e.key.length === 1 && !mod && !e.altKey) { e.preventDefault(); startEdit(e.key) }
  }

  // ---------- copy / paste ----------
  useEffect(() => {
    const g = gridRef.current; if (!g) return
    const onCopy = (e) => {
      if (editing != null || !g.contains(document.activeElement)) return
      const rows = []
      const tsvRows = []
      for (let r = sel.r1; r <= sel.r2; r++) {
        const row = [], tr = []
        for (let c = sel.c1; c <= sel.c2; c++) { const k = addr(c, r); row.push(tcells[k] ? { ...tcells[k] } : null); tr.push(display(get(k), tcells[k]?.fmt)) }
        rows.push(row); tsvRows.push(tr.join('\t'))
      }
      const tsv = tsvRows.join('\n')
      clip.current = { tsv, origin: { c: sel.c1, r: sel.r1 }, rows }
      e.clipboardData.setData('text/plain', tsv); e.preventDefault()
    }
    const onCut = (e) => { if (!canEdit) return; onCopy(e); if (clip.current) forSel(() => null) }
    const onPaste = (e) => {
      if (!canEdit || editing != null || !g.contains(document.activeElement)) return
      const text = e.clipboardData.getData('text/plain'); if (text == null) return
      e.preventDefault()
      const ch = {}
      if (clip.current && clip.current.tsv === text) {
        const { origin, rows } = clip.current
        rows.forEach((row, ri) => row.forEach((cell, ci) => {
          const c = act.c + ci, r = act.r + ri; if (c >= tab.cols || r >= tab.rows) return
          if (!cell) { ch[addr(c, r)] = null; return }
          const n = { ...cell }
          if (typeof n.v === 'string' && n.v[0] === '=') n.v = shiftFormula(n.v, act.c - origin.c, act.r - origin.r)
          ch[addr(c, r)] = n
        }))
      } else {
        const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
        lines.forEach((line, ri) => line.split('\t').forEach((v, ci) => {
          const c = act.c + ci, r = act.r + ri; if (c >= MAX_COLS || r >= MAX_ROWS) return
          const k = addr(c, r); ch[k] = { ...(tcells[k] || {}), v }
        }))
        const needR = act.r + lines.length, needC = act.c + Math.max(...lines.map(l => l.split('\t').length))
        if (needR > tab.rows || needC > tab.cols) updateTab({ rows: Math.min(MAX_ROWS, Math.max(tab.rows, needR + 20)), cols: Math.min(MAX_COLS, Math.max(tab.cols, needC)) })
      }
      applyCells(tab.id, ch)
    }
    document.addEventListener('copy', onCopy); document.addEventListener('cut', onCut); document.addEventListener('paste', onPaste)
    return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCut); document.removeEventListener('paste', onPaste) }
  })

  // ---------- mouse ----------
  const cellAt = (e) => {
    const g = gridRef.current, rect = g.getBoundingClientRect()
    const x = e.clientX - rect.left + g.scrollLeft - NUM_W, yView = e.clientY - rect.top - HEAD_H
    if (x < 0 || yView < 0) return null
    const y = yView < freeze * ROW_H ? yView : yView + g.scrollTop
    const r = Math.floor(y / ROW_H)
    let c = 0; while (c < tab.cols - 1 && colX[c + 1] <= x) c++
    return { c, r: Math.min(r, tab.rows - 1) }
  }
  const onMouseDown = (e) => {
    if (e.button !== 0) return
    const p = cellAt(e); if (!p) return
    if (formulaInsertPoint) { e.preventDefault(); setEditing(v => v + addr(p.c, p.r)); setTimeout(() => editRef.current?.focus(), 0); return }
    if (editing != null) commit()
    if (e.shiftKey) setAct(p); else { setAct(p); setAnc(p) }
    dragging.current = true
  }
  const onMouseMove = (e) => { if (dragging.current) { const p = cellAt(e); if (p) setAct(p) } }
  useEffect(() => {
    const up = () => { dragging.current = false; if (resize.current) { const { c, w } = resize.current; resize.current = null; updateTab({ colW: { ...(tab.colW || {}), [c]: w } }) } }
    const mv = (e) => { if (resize.current) { const w = Math.max(40, resize.current.w0 + e.clientX - resize.current.x0); resize.current.w = w; setTabs(ts => ts.map(t => t.id === tab.id ? { ...t, colW: { ...(t.colW || {}), [resize.current.c]: w } } : t)) } }
    window.addEventListener('mouseup', up); window.addEventListener('mousemove', mv)
    return () => { window.removeEventListener('mouseup', up); window.removeEventListener('mousemove', mv) }
  })
  const onScroll = () => { const g = gridRef.current; setScroll({ top: g.scrollTop, h: g.clientHeight, left: g.scrollLeft, w: g.clientWidth }) }
  useEffect(() => { onScroll(); const h = () => onScroll(); window.addEventListener('resize', h); return () => window.removeEventListener('resize', h) }, []) // eslint-disable-line
  // focus the cell editor right away so fast typing never loses a key
  useLayoutEffect(() => { if (editing != null && editSrc === 'cell') { const el = editRef.current; if (el && document.activeElement !== el) { el.focus(); const n = el.value.length; el.setSelectionRange(n, n) } } }, [editing != null, editSrc]) // eslint-disable-line

  // ---------- structure ----------
  const insertRows = (at, n = 1) => { replaceTabCells(tab.id, shiftCells(tcells, 'row', at, n)); updateTab({ rows: Math.min(MAX_ROWS, tab.rows + n) }) }
  const deleteRows = () => { const n = sel.r2 - sel.r1 + 1; replaceTabCells(tab.id, shiftCells(tcells, 'row', sel.r1, -n)); updateTab({ rows: Math.max(1, tab.rows - n) }); setAct({ c: act.c, r: sel.r1 }); setAnc({ c: act.c, r: sel.r1 }) }
  const insertCols = (at, n = 1) => {
    if (tab.cols + n > MAX_COLS) return toast && toast('That’s the most columns a sheet can have.')
    replaceTabCells(tab.id, shiftCells(tcells, 'col', at, n))
    const w = {}; for (const [k, v] of Object.entries(tab.colW || {})) w[+k >= at ? +k + n : k] = v
    updateTab({ cols: tab.cols + n, colW: w })
  }
  const deleteCols = () => {
    const n = sel.c2 - sel.c1 + 1
    replaceTabCells(tab.id, shiftCells(tcells, 'col', sel.c1, -n))
    const w = {}; for (const [k, v] of Object.entries(tab.colW || {})) { if (+k < sel.c1) w[k] = v; else if (+k > sel.c2) w[+k - n] = v }
    updateTab({ cols: Math.max(1, tab.cols - n), colW: w }); setAct({ c: sel.c1, r: act.r }); setAnc({ c: sel.c1, r: act.r })
  }
  const sortBy = (dir) => {
    // sorts rows below the frozen header by the active column; formulas keep their text
    const start = Math.max(freeze, 0)
    let last = start - 1
    for (const k of Object.keys(tcells)) { const p = parseAddr(k); if (p && p.r > last) last = p.r }
    if (last <= start) return
    const rows = []
    for (let r = start; r <= last; r++) { const row = {}; for (let c = 0; c < tab.cols; c++) { const k = addr(c, r); if (tcells[k]) row[c] = tcells[k] } rows.push({ row, key: get(addr(act.c, r)) }) }
    rows.sort((a, b) => {
      const x = a.key, y = b.key
      const ex = x == null || x === '', ey = y == null || y === ''
      if (ex && ey) return 0; if (ex) return 1; if (ey) return -1
      if (typeof x === 'number' && typeof y === 'number') return dir * (x - y)
      return dir * String(display(x)).localeCompare(String(display(y)), undefined, { numeric: true, sensitivity: 'base' })
    })
    const next = {}
    for (const [k, v] of Object.entries(tcells)) { const p = parseAddr(k); if (p && p.r < start) next[k] = v }
    rows.forEach((x, i) => { for (const [c, v] of Object.entries(x.row)) next[addr(+c, start + i)] = v })
    replaceTabCells(tab.id, next)
  }
  const addTab = () => { const t = newTab(tabs.length + 1); while (tabs.some(x => x.name === t.name)) t.name += '+'; setTabs(ts => [...ts, t]); setTabId(t.id); tabsDirty.current = true; queueSave(); setAct({ c: 0, r: 0 }); setAnc({ c: 0, r: 0 }) }
  const renameTab = (id, nm) => { const v = nm.trim().slice(0, 60); if (!v) return; setTabs(ts => ts.map(t => t.id === id ? { ...t, name: v } : t)); tabsDirty.current = true; queueSave() }
  const deleteTab = (id) => {
    if (tabs.length === 1) return
    const rest = tabs.filter(t => t.id !== id)
    setTabs(rest); setCells(c => { const n = { ...c }; delete n[id]; return n }); delete pending.current[id]
    setTabId(rest[0].id); tabsDirty.current = true; queueSave(); setConfirmDel(null)
    setHist(h => ({ undo: h.undo.filter(e => e.tid !== id), redo: h.redo.filter(e => e.tid !== id) }))
  }

  // ---------- CSV ----------
  const importCSV = (file) => {
    const rd = new FileReader()
    rd.onload = () => {
      const grid = parseCSV(rd.result).slice(0, MAX_ROWS)
      const t = newTab(tabs.length + 1); t.name = (file.name.replace(/\.(csv|txt)$/i, '') || t.name).slice(0, 60)
      const width = Math.min(MAX_COLS, Math.max(1, ...grid.map(r => r.length)))
      t.rows = Math.min(MAX_ROWS, Math.max(100, grid.length + 20)); t.cols = Math.max(26, width); t.freeze = 1
      const ch = {}
      grid.forEach((row, r) => row.slice(0, MAX_COLS).forEach((v, c) => { if (v !== '') ch[addr(c, r)] = r === 0 ? { v, b: true } : { v } }))
      setTabs(ts => [...ts, t]); tabsDirty.current = true; setTabId(t.id)
      applyCells(t.id, ch, { record: false })
      toast && toast(`Imported ${grid.length} rows into “${t.name}”.`)
    }
    rd.readAsText(file)
  }
  const exportCSV = () => {
    let lr = -1, lc = -1
    for (const k of Object.keys(tcells)) { const p = parseAddr(k); if (p) { lr = Math.max(lr, p.r); lc = Math.max(lc, p.c) } }
    const grid = []
    for (let r = 0; r <= lr; r++) { const row = []; for (let c = 0; c <= lc; c++) { const k = addr(c, r), v = get(k); row.push(isError(v) ? v.err : typeof v === 'number' ? v : display(v, null)) } grid.push(row) }
    const blob = new Blob(['\uFEFF' + toCSV(grid)], { type: 'text/csv' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${name} - ${tab.name}.csv`.replace(/[\\/:*?"<>|]+/g, '-'); a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  const csvRef = useRef(null)

  // ---------- rename sheet ----------
  const nameTimer = useRef(null)
  const onName = (v) => {
    setName(v); clearTimeout(nameTimer.current)
    if (!v.trim()) return
    nameTimer.current = setTimeout(async () => { const { data, error } = await supabase.from('drive_items').update({ name: v.trim() }).eq('id', item.id).select().single(); if (error) toast && toast(error.message); else onRenamed && onRenamed(data) }, 700)
  }

  // ---------- render ----------
  const firstRow = Math.max(freeze, Math.floor(scroll.top / ROW_H) - 5)
  const lastRow = Math.min(tab.rows - 1, Math.ceil((scroll.top + scroll.h) / ROW_H) + 5)
  let firstCol = 0; while (firstCol < tab.cols - 1 && colX[firstCol + 1] < scroll.left - 200) firstCol++
  let lastCol = firstCol; while (lastCol < tab.cols - 1 && colX[lastCol] < scroll.left + scroll.w + 200) lastCol++
  const vis = []
  for (let c = firstCol; c <= lastCol; c++) vis.push(c)
  const visRows = []
  for (let r = firstRow; r <= lastRow; r++) visRows.push(r)
  const frozenRows = []
  for (let r = 0; r < Math.min(freeze, tab.rows); r++) frozenRows.push(r)

  const cellStyle = (c, r, cell, v) => {
    const s = { left: NUM_W + colX[c], top: HEAD_H + r * ROW_H, width: colW(c), height: ROW_H }
    if (cell) {
      if (cell.b) s.fontWeight = 700
      if (cell.i) s.fontStyle = 'italic'
      if (cell.c) s.color = cell.c
      if (cell.bg) s.background = cell.bg
    }
    const al = cell?.al || (typeof v === 'number' ? 'right' : isError(v) ? 'center' : typeof v === 'boolean' ? 'center' : 'left')
    s.textAlign = al
    if (isError(v)) s.color = '#c0392b'
    if (!s.background) s.background = '#fff'
    return s
  }
  const renderCell = (c, r, frozen) => {
    const k = addr(c, r), cell = tcells[k], v = cell ? get(k) : null
    const st = cellStyle(c, r, cell, v)
    if (frozen) { st.top = HEAD_H + r * ROW_H + scroll.top; st.zIndex = 3; st.borderBottom = r === freeze - 1 ? '2px solid #9fb3ba' : st.borderBottom }
    return <div key={k} className="ds-c" style={st} title={isError(v) ? errHelp(v.err) : undefined}>{cell ? display(v, cell.fmt) : ''}{commentCells.has(k) && <span className="ds-note" />}</div>
  }
  const selBox = { left: NUM_W + colX[sel.c1], top: HEAD_H + sel.r1 * ROW_H, width: colX[sel.c2 + 1] - colX[sel.c1], height: (sel.r2 - sel.r1 + 1) * ROW_H }
  const actBox = { left: NUM_W + colX[act.c], top: HEAD_H + act.r * ROW_H, width: colW(act.c), height: ROW_H }
  if (act.r < freeze) actBox.top += scroll.top
  if (sel.r2 < freeze) selBox.top += scroll.top
  const multi = sel.c1 !== sel.c2 || sel.r1 !== sel.r2
  const stats = useMemo(() => {
    if (!multi) return null
    let sum = 0, cnt = 0, nums = 0
    for (let r = sel.r1; r <= Math.min(sel.r2, sel.r1 + 5000); r++) for (let c = sel.c1; c <= sel.c2; c++) { const v = tcells[addr(c, r)] ? get(addr(c, r)) : null; if (v != null && v !== '') cnt++; if (typeof v === 'number') { sum += v; nums++ } }
    return { sum, cnt, avg: nums ? sum / nums : null, nums }
  }, [multi, sel.c1, sel.c2, sel.r1, sel.r2, get, tcells])

  const hint = editing != null && /^=([A-Z]*)$/i.exec(editing)
  const fnHints = hint ? FUNCTION_NAMES.filter(f => f.startsWith(hint[1].toUpperCase())).slice(0, 8) : []

  return (
    <div className="ds" role="dialog" aria-label={'Sheet: ' + name}>
      <style>{css}</style>
      <div className="ds-top">
        <button className="td-btn" onClick={() => { flush(); onClose() }}>← Back to Team Drive</button>
        <input className="td-input" style={{ maxWidth: 420, fontWeight: 600 }} value={name} disabled={!canEdit} aria-label="Sheet name" onChange={(e) => onName(e.target.value)} />
        <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{canEdit ? status : access === 'comment' ? 'Can comment' : 'View only'}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button className="td-btn" onClick={exportCSV} title="Download this tab as a CSV file (opens in Excel or Google Sheets)">Download CSV</button>
          <button className={'td-btn' + (showComments ? ' pri' : '')} onClick={() => setShowComments(v => !v)}>Comments{openComments.length ? ` (${openComments.length})` : ''}</button>
        </div>
      </div>

      {canEdit && (
        <div className="ds-tools" role="toolbar" aria-label="Formatting">
          <button className="ds-tb" title="Undo (Ctrl+Z)" disabled={!hist.undo.length} onClick={undo}>↶</button>
          <button className="ds-tb" title="Redo (Ctrl+Y)" disabled={!hist.redo.length} onClick={redo}>↷</button>
          <span className="ds-sep" />
          <select className="td-input" style={{ width: 128, padding: '4px 6px', fontSize: 12.5 }} aria-label="Number format" value={activeCell.fmt || ''} onChange={(e) => setFmt({ fmt: e.target.value || null })}>
            <option value="">Automatic</option><option value="num">Number 1,234.00</option><option value="int">Whole 1,234</option>
            <option value="cur">Currency $</option><option value="pct">Percent %</option><option value="date">Date</option>
          </select>
          <span className="ds-sep" />
          <button className={'ds-tb' + (activeCell.b ? ' on' : '')} title="Bold (Ctrl+B)" onClick={() => setFmt({ b: !activeCell.b })}><b>B</b></button>
          <button className={'ds-tb' + (activeCell.i ? ' on' : '')} title="Italic (Ctrl+I)" onClick={() => setFmt({ i: !activeCell.i })}><i>I</i></button>
          <span style={{ position: 'relative' }}>
            <button className="ds-tb" data-pop-btn title="Text color" onClick={() => setPop(p => p === 'color' ? null : 'color')}><span style={{ borderBottom: `3px solid ${activeCell.c || '#0d1518'}`, fontWeight: 700, lineHeight: 1 }}>A</span></button>
            {pop === 'color' && <Pop onClose={() => setPop(null)} style={{ top: 34, left: 0, display: 'flex', gap: 5 }}>{COLORS.map(col => <button key={col} className="sw" style={{ background: col }} aria-label={'Color ' + col} onClick={() => { setFmt({ c: col === '#0d1518' ? null : col }); setPop(null) }} />)}</Pop>}
          </span>
          <span style={{ position: 'relative' }}>
            <button className="ds-tb" data-pop-btn title="Fill color" onClick={() => setPop(p => p === 'fill' ? null : 'fill')}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m19 11-8-8-8.5 8.5a2 2 0 0 0 0 2.8l5.2 5.2a2 2 0 0 0 2.8 0L19 11z" /><path d="M20 15s2 2.3 2 3.5a2 2 0 1 1-4 0c0-1.2 2-3.5 2-3.5z" fill={activeCell.bg || 'none'} /></svg></button>
            {pop === 'fill' && <Pop onClose={() => setPop(null)} style={{ top: 34, left: 0, display: 'flex', gap: 5 }}>{FILLS.map(col => <button key={col || 'none'} className="sw" style={{ background: col || '#fff', position: 'relative' }} aria-label={col ? 'Fill ' + col : 'No fill'} onClick={() => { setFmt({ bg: col || null }); setPop(null) }}>{!col && <span style={{ color: '#c0392b', fontSize: 14, lineHeight: '20px' }}>⁄</span>}</button>)}</Pop>}
          </span>
          <span className="ds-sep" />
          {[['left', 'M4 6h16M4 12h10M4 18h14', 'Align left'], ['center', 'M4 6h16M7 12h10M5 18h14', 'Center'], ['right', 'M4 6h16M10 12h10M6 18h14', 'Align right']].map(([al, d, t]) => (
            <button key={al} className={'ds-tb' + (activeCell.al === al ? ' on' : '')} title={t} onClick={() => setFmt({ al: activeCell.al === al ? null : al })}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d={d} /></svg></button>
          ))}
          <span className="ds-sep" />
          <span style={{ position: 'relative' }}>
            <button className="ds-tb" data-pop-btn onClick={() => setPop(p => p === 'insert' ? null : 'insert')}>Rows &amp; columns ▾</button>
            {pop === 'insert' && (
              <Pop onClose={() => setPop(null)} style={{ top: 34, left: 0, minWidth: 210 }}>
                <div className="ds-menu" onClick={() => setPop(null)}>
                  <button onClick={() => insertRows(sel.r1)}>Insert row above</button>
                  <button onClick={() => insertRows(sel.r2 + 1)}>Insert row below</button>
                  <button onClick={() => insertCols(sel.c1)}>Insert column left</button>
                  <button onClick={() => insertCols(sel.c2 + 1)}>Insert column right</button>
                  <button onClick={deleteRows}>Delete {sel.r2 > sel.r1 ? `rows ${sel.r1 + 1}–${sel.r2 + 1}` : `row ${sel.r1 + 1}`}</button>
                  <button onClick={deleteCols}>Delete {sel.c2 > sel.c1 ? `columns ${colName(sel.c1)}–${colName(sel.c2)}` : `column ${colName(sel.c1)}`}</button>
                  <button onClick={() => updateTab({ rows: Math.min(MAX_ROWS, tab.rows + 100) })}>Add 100 more rows</button>
                </div>
              </Pop>
            )}
          </span>
          <button className="ds-tb" title={`Sort rows by column ${colName(act.c)}, A→Z (keeps frozen header rows in place)`} onClick={() => sortBy(1)}>Sort A→Z</button>
          <button className="ds-tb" title={`Sort rows by column ${colName(act.c)}, Z→A`} onClick={() => sortBy(-1)}>Z→A</button>
          <button className={'ds-tb' + (freeze ? ' on' : '')} title="Keep the top row in view while scrolling" onClick={() => updateTab({ freeze: freeze ? 0 : 1 })}>Freeze top row</button>
          <span className="ds-sep" />
          <button className="ds-tb" title="Bring in a CSV file as a new tab" onClick={() => csvRef.current?.click()}>Import CSV</button>
          <input ref={csvRef} type="file" accept=".csv,text/csv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importCSV(f) }} />
        </div>
      )}

      <div className="ds-fbar">
        <span className="ref">{multi ? `${addr(sel.c1, sel.r1)}:${addr(sel.c2, sel.r2)}` : addr(act.c, act.r)}</span>
        <span style={{ fontStyle: 'italic', color: 'var(--ink-soft)', fontSize: 13 }}>fx</span>
        <input aria-label="Cell contents" readOnly={!canEdit}
          value={editing != null ? editing : (activeCell.v ?? '')}
          onFocus={() => { if (canEdit && editing == null) startEdit(undefined, 'bar') }}
          onChange={(e) => { setEditSrc('bar'); setEditing(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit([0, 1]) } else if (e.key === 'Escape') { setEditing(null); gridRef.current?.focus() } else if (e.key === 'Tab') { e.preventDefault(); commit([1, 0]) } }}
          placeholder={canEdit ? 'Type a value, or = to start a formula (e.g. =SUM(B2:B10))' : ''} />
        {stats && <span style={{ fontSize: 12, color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>{stats.nums ? `Sum ${display(stats.sum)} · Avg ${display(+stats.avg.toFixed(4))} · ` : ''}Count {stats.cnt}</span>}
      </div>

      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div ref={gridRef} className="ds-grid" tabIndex={0} onKeyDown={onKey} onScroll={onScroll} onMouseDown={onMouseDown} onMouseMove={onMouseMove}
          onDoubleClick={(e) => { const p = cellAt(e); if (p && canEdit) { setAct(p); setAnc(p); startEdit() } }} aria-label="Sheet grid">
          <div style={{ position: 'relative', width: NUM_W + totalW, height: HEAD_H + tab.rows * ROW_H }}>
            {/* column headers (stick to top) */}
            <div className="ds-h" style={{ left: scroll.left, top: scroll.top, width: NUM_W, height: HEAD_H, zIndex: 9 }} />
            {vis.map(c => (
              <div key={'h' + c} className={'ds-h' + (c >= sel.c1 && c <= sel.c2 ? ' on' : '')} style={{ left: NUM_W + colX[c], top: scroll.top, width: colW(c), height: HEAD_H, zIndex: 8 }}
                onMouseDown={(e) => { e.stopPropagation(); if (editing != null) commit(); setAnc({ c, r: 0 }); setAct({ c, r: tab.rows - 1 }) }}>
                {colName(c)}
                {canEdit && <span className="ds-rs" onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); resize.current = { c, x0: e.clientX, w0: colW(c), w: colW(c) } }} />}
              </div>
            ))}
            {/* row numbers (stick to left) */}
            {[...frozenRows, ...visRows].map(r => (
              <div key={'n' + r} className={'ds-h' + (r >= sel.r1 && r <= sel.r2 ? ' on' : '')} style={{ left: scroll.left, top: HEAD_H + r * ROW_H + (r < freeze ? scroll.top : 0), width: NUM_W, height: ROW_H, zIndex: r < freeze ? 8 : 7 }}
                onMouseDown={(e) => { e.stopPropagation(); if (editing != null) commit(); setAnc({ c: 0, r }); setAct({ c: tab.cols - 1, r }) }}>{r + 1}</div>
            ))}
            {visRows.map(r => vis.map(c => renderCell(c, r, false)))}
            {frozenRows.map(r => vis.map(c => renderCell(c, r, true)))}
            {multi && <div className="ds-sel" style={{ ...selBox, zIndex: sel.r2 < freeze ? 6 : 4 }} />}
            <div className="ds-act" style={{ ...actBox, zIndex: act.r < freeze ? 7 : 5 }} />
            {editing != null && editSrc === 'cell' && (
              <>
                <input ref={editRef} className="ds-edit" aria-label={'Edit ' + addr(act.c, act.r)}
                  style={{ left: actBox.left, top: actBox.top, minWidth: colW(act.c), width: Math.max(colW(act.c), Math.min(520, String(editing).length * 8 + 24)), height: ROW_H, fontWeight: activeCell.b ? 700 : 400 }}
                  value={editing} onChange={(e) => setEditing(e.target.value)} onMouseDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commit(e.shiftKey ? [0, -1] : [0, 1]) }
                    else if (e.key === 'Tab') { e.preventDefault(); commit(e.shiftKey ? [-1, 0] : [1, 0]) }
                    else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); gridRef.current?.focus() }
                  }} />
                {fnHints.length > 0 && (
                  <div className="ds-pop" style={{ left: actBox.left, top: actBox.top + ROW_H + 2, padding: 4 }}>
                    <div className="ds-menu">{fnHints.map(f => <button key={f} onMouseDown={(e) => { e.preventDefault(); setEditing('=' + f + '('); editRef.current?.focus() }}>{f}</button>)}</div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        {showComments && (
          <aside className="ds-side" aria-label="Comments">
            <div style={{ fontWeight: 700, marginBottom: 10, display: 'flex', justifyContent: 'space-between' }}>Comments <button className="td-btn" style={{ padding: '2px 8px' }} onClick={() => setShowComments(false)} aria-label="Close comments">✕</button></div>
            <DriveComments itemId={item.id} me={me} canComment={canComment} canManage={canManage} peopleById={peopleById} toast={toast}
              getAnchor={() => `${tab.name}!${addr(act.c, act.r)}`} anchorLabel={'cell ' + addr(act.c, act.r)} onCount={setOpenComments}
              onJump={(a) => { const m = /^(.*)!([A-Z]+\d+)$/.exec(a); if (!m) return; const t = tabs.find(x => x.name === m[1]); const p = parseAddr(m[2]); if (t && p) { setTabId(t.id); setAct(p); setAnc(p); setTimeout(() => ensureVisible(p.c, p.r), 50) } }} />
          </aside>
        )}
        {!showComments && <div style={{ display: 'none' }}><DriveComments itemId={item.id} me={me} canComment={false} canManage={false} peopleById={peopleById} onCount={setOpenComments} /></div>}
      </div>

      <div className="ds-tabs">
        {tabs.map(t => renaming === t.id ? (
          <input key={t.id} className="td-input" autoFocus defaultValue={t.name} style={{ width: 140, padding: '5px 8px', fontSize: 13 }} aria-label="Tab name"
            onBlur={(e) => { renameTab(t.id, e.target.value); setRenaming(null) }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null) }} />
        ) : (
          <button key={t.id} className={'ds-tab' + (t.id === tab.id ? ' on' : '')} onClick={() => { if (editing != null) commit(); setTabId(t.id); setAct({ c: 0, r: 0 }); setAnc({ c: 0, r: 0 }) }}
            onDoubleClick={() => canEdit && setRenaming(t.id)} title={canEdit ? 'Double-click to rename' : undefined}>{t.name}</button>
        ))}
        {canEdit && <button className="ds-tab" title="Add a tab" onClick={addTab} aria-label="Add a tab">＋</button>}
        {canEdit && tabs.length > 1 && (confirmDel === tab.id
          ? <span style={{ fontSize: 12.5, marginLeft: 8 }}>Delete “{tab.name}”? <button className="td-btn danger" style={{ padding: '3px 8px' }} onClick={() => deleteTab(tab.id)}>Delete tab</button> <button className="td-btn" style={{ padding: '3px 8px' }} onClick={() => setConfirmDel(null)}>Keep</button></span>
          : <button className="ds-tab" style={{ marginLeft: 'auto', color: 'var(--failed)' }} onClick={() => setConfirmDel(tab.id)}>Delete this tab</button>)}
      </div>
    </div>
  )
}

function errHelp(e) {
  return ({
    '#DIV/0!': 'Dividing by zero or by an empty cell.',
    '#REF!': 'Points to a cell that was deleted or is off the sheet.',
    '#NAME?': 'Unknown function name. Check the spelling.',
    '#VALUE!': 'Text was used where a number was expected.',
    '#N/A': 'No match found.',
    '#CYCLE!': 'This formula refers back to itself.',
    '#NUM!': 'The number is too big or not valid.',
    '#ERROR!': 'The formula isn’t written correctly — check brackets and commas.',
  })[e] || e
}
