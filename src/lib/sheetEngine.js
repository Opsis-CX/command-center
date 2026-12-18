// ============================================================
// SHEET ENGINE (2026-12-18) — the math behind Team Drive sheets. No React here.
//
// Cells are stored as { "A1": { v: "raw text or =formula", b, i, al, fmt, c, bg } }.
// evaluate(cells) returns get(addr) -> computed value (number | string | boolean | {err}).
// Formulas: + - * / ^ & % = <> < > <= >=, cell refs (A1, $A$1), ranges (A1:B9, A:A, 1:1 not supported),
// and the functions in FN below. Errors: #DIV/0! #REF! #NAME? #VALUE! #N/A #CYCLE! #ERROR!
// shiftFormula() moves relative refs when copying; insertShift() rewrites refs when rows/columns
// are inserted or deleted.
// ============================================================

export const MAX_ROWS = 2000
export const MAX_COLS = 104 // A … CZ

export function colName(i) {
  let s = ''; i += 1
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) }
  return s
}
export function colIndex(name) {
  let n = 0
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}
export const addr = (c, r) => colName(c) + (r + 1)
export function parseAddr(a) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(a || '')
  if (!m) return null
  return { c: colIndex(m[1]), r: parseInt(m[2], 10) - 1 }
}

const ERR = (e) => ({ err: e })
const isErr = (v) => v && typeof v === 'object' && !Array.isArray(v) && 'err' in v

// ---------- literal parsing ----------
// "1,234.50" "$1,200" "45%" "-3" -> number; everything else stays text.
export function parseLiteral(raw) {
  if (raw == null) return null
  const s = String(raw).trim()
  if (s === '') return null
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true'
  const m = /^(-)?\$?(-)?((\d{1,3}(,\d{3})+|\d+)(\.\d+)?|\.\d+)(%)?$/.exec(s)
  if (m) {
    let n = parseFloat(m[3].replace(/,/g, ''))
    if (m[1] || m[2]) n = -n
    if (m[7]) n = n / 100
    return n
  }
  return String(raw)
}

// ---------- tokenizer ----------
function tokenize(src) {
  const out = []; let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) { i++; continue }
    if (ch === '"') {
      let j = i + 1, s = ''
      while (j < src.length) {
        if (src[j] === '"') { if (src[j + 1] === '"') { s += '"'; j += 2; continue } break }
        s += src[j++]
      }
      if (j >= src.length) throw new Error('#ERROR!')
      out.push({ t: 'str', v: s }); i = j + 1; continue
    }
    const num = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))
    if (num && !/^[A-Za-z$]/.test(src[i])) { out.push({ t: 'num', v: parseFloat(num[0]) }); i += num[0].length; continue }
    const ref = /^\$?[A-Za-z]{1,3}\$?\d+(?![A-Za-z0-9_(])/.exec(src.slice(i))
    if (ref) { out.push({ t: 'ref', v: ref[0] }); i += ref[0].length; continue }
    const colRange = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})(?![A-Za-z0-9_(])/.exec(src.slice(i))
    if (colRange) { out.push({ t: 'cols', a: colRange[1], b: colRange[2] }); i += colRange[0].length; continue }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i))
    if (id) {
      const up = id[0].toUpperCase()
      if (up === 'TRUE' || up === 'FALSE') out.push({ t: 'bool', v: up === 'TRUE' })
      else out.push({ t: 'id', v: up })
      i += id[0].length; continue
    }
    const two = src.slice(i, i + 2)
    if (two === '<=' || two === '>=' || two === '<>') { out.push({ t: 'op', v: two }); i += 2; continue }
    if ('+-*/^&=<>%'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue }
    if (ch === '(') { out.push({ t: 'lp' }); i++; continue }
    if (ch === ')') { out.push({ t: 'rp' }); i++; continue }
    if (ch === ',' || ch === ';') { out.push({ t: 'comma' }); i++; continue }
    if (ch === ':') { out.push({ t: 'colon' }); i++; continue }
    throw new Error('#ERROR!')
  }
  return out
}

// ---------- parser -> AST ----------
function parse(src) {
  const tk = tokenize(src); let p = 0
  const peek = () => tk[p]
  const isOp = (...ops) => peek() && peek().t === 'op' && ops.includes(peek().v)
  const expr = () => comparison()
  const comparison = () => {
    let l = concat()
    while (isOp('=', '<>', '<', '>', '<=', '>=')) { const op = tk[p++].v; l = { k: 'bin', op, l, r: concat() } }
    return l
  }
  const concat = () => {
    let l = additive()
    while (isOp('&')) { p++; l = { k: 'bin', op: '&', l, r: additive() } }
    return l
  }
  const additive = () => {
    let l = mult()
    while (isOp('+', '-')) { const op = tk[p++].v; l = { k: 'bin', op, l, r: mult() } }
    return l
  }
  const mult = () => {
    let l = power()
    while (isOp('*', '/')) { const op = tk[p++].v; l = { k: 'bin', op, l, r: power() } }
    return l
  }
  const power = () => {
    let l = unary()
    while (isOp('^')) { p++; l = { k: 'bin', op: '^', l, r: unary() } }
    return l
  }
  const unary = () => {
    if (isOp('-')) { p++; return { k: 'neg', x: unary() } }
    if (isOp('+')) { p++; return unary() }
    return postfix()
  }
  const postfix = () => {
    let x = primary()
    while (isOp('%')) { p++; x = { k: 'pct', x } }
    return x
  }
  const primary = () => {
    const t = tk[p++]
    if (!t) throw new Error('#ERROR!')
    if (t.t === 'num') return { k: 'num', v: t.v }
    if (t.t === 'str') return { k: 'str', v: t.v }
    if (t.t === 'bool') return { k: 'bool', v: t.v }
    if (t.t === 'cols') return { k: 'range', a: { c: colIndex(t.a), r: 0 }, b: { c: colIndex(t.b), r: MAX_ROWS - 1 } }
    if (t.t === 'ref') {
      const a = parseAddr(t.v)
      if (peek() && peek().t === 'colon') {
        p++
        const t2 = tk[p++]
        if (!t2 || t2.t !== 'ref') throw new Error('#ERROR!')
        return { k: 'range', a, b: parseAddr(t2.v) }
      }
      return { k: 'ref', a }
    }
    if (t.t === 'id') {
      if (!peek() || peek().t !== 'lp') return { k: 'name', v: t.v }
      p++
      const args = []
      if (peek() && peek().t === 'rp') { p++; return { k: 'fn', name: t.v, args } }
      while (true) {
        args.push(expr())
        const n = tk[p++]
        if (!n) throw new Error('#ERROR!')
        if (n.t === 'rp') break
        if (n.t !== 'comma') throw new Error('#ERROR!')
      }
      return { k: 'fn', name: t.v, args }
    }
    if (t.t === 'lp') {
      const x = expr()
      if (!tk[p] || tk[p].t !== 'rp') throw new Error('#ERROR!')
      p++
      return x
    }
    throw new Error('#ERROR!')
  }
  const ast = expr()
  if (p < tk.length) throw new Error('#ERROR!')
  return ast
}

// ---------- coercion ----------
function toNum(v) {
  if (isErr(v)) return v
  if (v == null || v === '') return 0
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = parseLiteral(v)
  return typeof n === 'number' ? n : ERR('#VALUE!')
}
function toStr(v) {
  if (v == null) return ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (typeof v === 'number') return String(+v.toPrecision(15))
  return String(v)
}
function toBool(v) {
  if (isErr(v)) return v
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (v == null || v === '') return false
  if (/^true$/i.test(v)) return true
  if (/^false$/i.test(v)) return false
  return ERR('#VALUE!')
}
const flat = (args) => args.flatMap(a => Array.isArray(a) ? a.flat(Infinity) : [a])
function nums(args, { fromRangeOnlyNumbers = true } = {}) {
  // Like spreadsheets: numbers inside ranges count, text inside ranges is skipped; typed-in args are coerced.
  const out = []
  for (const a of args) {
    if (Array.isArray(a)) { for (const v of a.flat(Infinity)) { if (isErr(v)) return v; if (typeof v === 'number') out.push(v); else if (!fromRangeOnlyNumbers) { const n = toNum(v); if (!isErr(n)) out.push(n) } } }
    else { const n = toNum(a); if (isErr(n)) return n; out.push(n) }
  }
  return out
}
function compare(a, b) {
  // numbers < text < booleans, text case-insensitive
  const rank = (v) => typeof v === 'number' || v == null ? 0 : typeof v === 'string' ? 1 : 2
  const av = a == null ? (typeof b === 'string' ? '' : 0) : a
  const bv = b == null ? (typeof a === 'string' ? '' : 0) : b
  const ra = rank(av), rb = rank(bv)
  if (ra !== rb) return ra - rb
  if (typeof av === 'string') { const x = av.toLowerCase(), y = bv.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0 }
  return av < bv ? -1 : av > bv ? 1 : 0
}
// criteria for SUMIF/COUNTIF: ">5", "<>x", "=abc", "abc", 5, "a*" wildcard
function matcher(crit) {
  if (typeof crit === 'number' || typeof crit === 'boolean') return (v) => v === crit || (typeof v === 'string' && parseLiteral(v) === crit)
  const s = toStr(crit)
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(s)
  const op = m[1] || '=', rhsRaw = m[2]
  const rhs = parseLiteral(rhsRaw)
  if (typeof rhs === 'number') {
    return (v) => {
      const n = typeof v === 'number' ? v : (typeof v === 'string' ? parseLiteral(v) : null)
      if (typeof n !== 'number') return op === '<>'
      return op === '=' ? n === rhs : op === '<>' ? n !== rhs : op === '<' ? n < rhs : op === '>' ? n > rhs : op === '<=' ? n <= rhs : n >= rhs
    }
  }
  const re = new RegExp('^' + String(rhsRaw).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i')
  return (v) => {
    const hit = re.test(toStr(v))
    return op === '<>' ? !hit : op === '=' ? hit : false
  }
}
const rangeCells = (a) => Array.isArray(a) ? a.flat(Infinity) : [a]

function excelSerial(d) { return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000 }

const FN = {
  SUM: (a) => { const n = nums(a); return isErr(n) ? n : n.reduce((s, x) => s + x, 0) },
  AVERAGE: (a) => { const n = nums(a); return isErr(n) ? n : n.length ? n.reduce((s, x) => s + x, 0) / n.length : ERR('#DIV/0!') },
  MIN: (a) => { const n = nums(a); return isErr(n) ? n : n.length ? Math.min(...n) : 0 },
  MAX: (a) => { const n = nums(a); return isErr(n) ? n : n.length ? Math.max(...n) : 0 },
  COUNT: (a) => flat(a).filter(v => typeof v === 'number').length,
  COUNTA: (a) => flat(a).filter(v => v != null && v !== '').length,
  COUNTBLANK: (a) => flat(a).filter(v => v == null || v === '').length,
  MEDIAN: (a) => { const n = nums(a); if (isErr(n)) return n; if (!n.length) return ERR('#NUM!'); const s = [...n].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 },
  PRODUCT: (a) => { const n = nums(a); return isErr(n) ? n : n.reduce((s, x) => s * x, 1) },
  ROUND: ([x, d]) => { const n = toNum(x), k = d === undefined ? 0 : toNum(d); if (isErr(n)) return n; if (isErr(k)) return k; const f = 10 ** k; return Math.round((n + Number.EPSILON * Math.sign(n)) * f) / f },
  ROUNDUP: ([x, d]) => { const n = toNum(x), k = d === undefined ? 0 : toNum(d); if (isErr(n)) return n; const f = 10 ** k; return Math.sign(n) * Math.ceil(Math.abs(n) * f - 1e-9) / f },
  ROUNDDOWN: ([x, d]) => { const n = toNum(x), k = d === undefined ? 0 : toNum(d); if (isErr(n)) return n; const f = 10 ** k; return Math.sign(n) * Math.floor(Math.abs(n) * f + 1e-9) / f },
  ABS: ([x]) => { const n = toNum(x); return isErr(n) ? n : Math.abs(n) },
  SQRT: ([x]) => { const n = toNum(x); return isErr(n) ? n : n < 0 ? ERR('#NUM!') : Math.sqrt(n) },
  POWER: ([x, y]) => { const a = toNum(x), b = toNum(y); return isErr(a) ? a : isErr(b) ? b : a ** b },
  MOD: ([x, y]) => { const a = toNum(x), b = toNum(y); if (isErr(a)) return a; if (isErr(b)) return b; if (b === 0) return ERR('#DIV/0!'); return a - b * Math.floor(a / b) },
  INT: ([x]) => { const n = toNum(x); return isErr(n) ? n : Math.floor(n) },
  IF: ([c, t, f]) => { const b = toBool(c); if (isErr(b)) return b; return b ? (t === undefined ? true : t) : (f === undefined ? false : f) },
  IFERROR: ([v, alt]) => isErr(v) ? (alt === undefined ? '' : alt) : v,
  AND: (a) => { const v = flat(a).map(toBool); const e = v.find(isErr); return e || v.every(Boolean) },
  OR: (a) => { const v = flat(a).map(toBool); const e = v.find(isErr); return e || v.some(Boolean) },
  NOT: ([x]) => { const b = toBool(x); return isErr(b) ? b : !b },
  CONCAT: (a) => { const v = flat(a); const e = v.find(isErr); return e || v.map(toStr).join('') },
  CONCATENATE: (a) => FN.CONCAT(a),
  TEXTJOIN: ([sep, skip, ...rest]) => { const v = flat(rest); const e = v.find(isErr); if (e) return e; return v.filter(x => !(toBool(skip) === true && (x == null || x === ''))).map(toStr).join(toStr(sep)) },
  LEN: ([x]) => isErr(x) ? x : toStr(x).length,
  UPPER: ([x]) => isErr(x) ? x : toStr(x).toUpperCase(),
  LOWER: ([x]) => isErr(x) ? x : toStr(x).toLowerCase(),
  TRIM: ([x]) => isErr(x) ? x : toStr(x).trim().replace(/\s+/g, ' '),
  LEFT: ([x, n]) => isErr(x) ? x : toStr(x).slice(0, n === undefined ? 1 : toNum(n)),
  RIGHT: ([x, n]) => { if (isErr(x)) return x; const k = n === undefined ? 1 : toNum(n); return k <= 0 ? '' : toStr(x).slice(-k) },
  MID: ([x, s, n]) => isErr(x) ? x : toStr(x).substr(toNum(s) - 1, toNum(n)),
  TODAY: () => excelSerial(new Date()),
  NOW: () => { const d = new Date(); return excelSerial(d) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400 },
  SUMIF: ([range, crit, sumRange]) => {
    const r = rangeCells(range), s = sumRange === undefined ? r : rangeCells(sumRange), m = matcher(crit)
    let t = 0; r.forEach((v, i) => { if (m(v) && typeof s[i] === 'number') t += s[i] }); return t
  },
  COUNTIF: ([range, crit]) => { const m = matcher(crit); return rangeCells(range).filter(v => m(v)).length },
  AVERAGEIF: ([range, crit, avgRange]) => {
    const r = rangeCells(range), s = avgRange === undefined ? r : rangeCells(avgRange), m = matcher(crit)
    const hits = []; r.forEach((v, i) => { if (m(v) && typeof s[i] === 'number') hits.push(s[i]) })
    return hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : ERR('#DIV/0!')
  },
  VLOOKUP: ([key, table, col, approx]) => {
    if (!Array.isArray(table)) return ERR('#VALUE!')
    const c = toNum(col); if (isErr(c)) return c
    if (c < 1 || c > (table[0] || []).length) return ERR('#REF!')
    const exact = approx !== undefined && toBool(approx) === false
    if (exact || approx === undefined) {
      // default here is exact match (safer for business sheets than Excel's approximate default)
      const row = table.find(rw => compare(rw[0], key) === 0)
      return row ? (row[c - 1] ?? null) : ERR('#N/A')
    }
    let best = null
    for (const rw of table) { if (compare(rw[0], key) <= 0) best = rw; else break }
    return best ? (best[c - 1] ?? null) : ERR('#N/A')
  },
}
export const FUNCTION_NAMES = Object.keys(FN).sort()

// ---------- evaluation ----------
// cells: { A1: {v}, ... }. Returns get(addr) with memo + cycle detection.
export function evaluate(cells) {
  const memo = new Map()
  const visiting = new Set()
  const astCache = new Map()

  const getAt = (c, r) => {
    if (c < 0 || r < 0 || c >= MAX_COLS || r >= MAX_ROWS) return ERR('#REF!')
    return get(addr(c, r))
  }
  function get(a) {
    if (memo.has(a)) return memo.get(a)
    const cell = cells[a]
    const raw = cell?.v
    if (raw == null || raw === '') return null
    if (typeof raw !== 'string' || raw[0] !== '=') {
      const v = parseLiteral(raw)
      memo.set(a, v); return v
    }
    if (visiting.has(a)) return ERR('#CYCLE!')
    visiting.add(a)
    let v
    try {
      let ast = astCache.get(raw)
      if (!ast) { ast = parse(raw.slice(1)); astCache.set(raw, ast) }
      v = ev(ast)
      if (Array.isArray(v)) v = v.flat(Infinity)[0] ?? null // a bare range shows its first cell
      if (typeof v === 'number' && !isFinite(v)) v = ERR('#NUM!')
    } catch (e) {
      v = ERR(e && /^#/.test(e.message) ? e.message : '#ERROR!')
    }
    visiting.delete(a)
    memo.set(a, v)
    return v
  }
  function rangeVals(a, b) {
    const c1 = Math.min(a.c, b.c), c2 = Math.max(a.c, b.c), r1 = Math.min(a.r, b.r)
    let r2 = Math.max(a.r, b.r)
    if (r2 - r1 > MAX_ROWS) r2 = r1 + MAX_ROWS
    // whole-column ranges: stop at the last row that has anything
    if (r2 === MAX_ROWS - 1) { let last = -1; for (const k of Object.keys(cells)) { const p = parseAddr(k); if (p && p.c >= c1 && p.c <= c2 && p.r > last) last = p.r } r2 = Math.max(last, r1) }
    const rows = []
    for (let r = r1; r <= r2; r++) { const row = []; for (let c = c1; c <= c2; c++) row.push(getAt(c, r)); rows.push(row) }
    return rows
  }
  function ev(n) {
    switch (n.k) {
      case 'num': case 'str': case 'bool': return n.v
      case 'ref': return n.a ? getAt(n.a.c, n.a.r) : ERR('#REF!')
      case 'range': return (n.a && n.b) ? rangeVals(n.a, n.b) : ERR('#REF!')
      case 'name': return ERR(n.v === 'REF' ? '#REF!' : '#NAME?')
      case 'neg': { const x = toNum(ev(n.x)); return isErr(x) ? x : -x }
      case 'pct': { const x = toNum(ev(n.x)); return isErr(x) ? x : x / 100 }
      case 'fn': {
        const f = FN[n.name]
        if (!f) return ERR('#NAME?')
        if (n.name === 'IF') { // lazy branches
          const b = toBool(scalar(ev(n.args[0]))); if (isErr(b)) return b
          const pick = b ? n.args[1] : n.args[2]
          return pick === undefined ? b : scalar(ev(pick))
        }
        if (n.name === 'IFERROR') { const v = scalar(ev(n.args[0])); return isErr(v) ? (n.args[1] ? scalar(ev(n.args[1])) : '') : v }
        const args = n.args.map(ev)
        const keepsRanges = ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'COUNTBLANK', 'MEDIAN', 'PRODUCT', 'AND', 'OR', 'CONCAT', 'CONCATENATE', 'TEXTJOIN', 'SUMIF', 'COUNTIF', 'AVERAGEIF', 'VLOOKUP']
        const ready = keepsRanges.includes(n.name) ? args : args.map(scalar)
        if (!['IFERROR', 'COUNT', 'COUNTA', 'COUNTBLANK'].includes(n.name)) { const e = ready.find(isErr); if (e) return e }
        return f(ready)
      }
      case 'bin': {
        const l = scalar(ev(n.l)), r = scalar(ev(n.r))
        if (isErr(l)) return l
        if (isErr(r)) return r
        if (n.op === '&') return toStr(l) + toStr(r)
        if (['=', '<>', '<', '>', '<=', '>='].includes(n.op)) {
          const c = compare(l, r)
          return n.op === '=' ? c === 0 : n.op === '<>' ? c !== 0 : n.op === '<' ? c < 0 : n.op === '>' ? c > 0 : n.op === '<=' ? c <= 0 : c >= 0
        }
        const a = toNum(l), b = toNum(r)
        if (isErr(a)) return a
        if (isErr(b)) return b
        if (n.op === '+') return a + b
        if (n.op === '-') return a - b
        if (n.op === '*') return a * b
        if (n.op === '/') return b === 0 ? ERR('#DIV/0!') : a / b
        if (n.op === '^') return a ** b
        return ERR('#ERROR!')
      }
      default: return ERR('#ERROR!')
    }
  }
  const scalar = (v) => Array.isArray(v) ? (v.flat(Infinity)[0] ?? null) : v
  return get
}

// ---------- display ----------
export function display(v, fmt) {
  if (v == null) return ''
  if (isErr(v)) return v.err
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (typeof v === 'number') {
    switch (fmt) {
      case 'num': return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      case 'int': return Math.round(v).toLocaleString('en-US')
      case 'cur': return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      case 'pct': return (v * 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%'
      case 'date': { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400000)); return isNaN(d) ? String(v) : d.toLocaleDateString('en-US', { timeZone: 'UTC' }) }
      default: return String(+v.toPrecision(12))
    }
  }
  return String(v)
}
export const isError = isErr

// ---------- moving refs ----------
// Rewrites refs in a formula with fn({c, r, absC, absR}) -> {c, r} | null (null = #REF!). Skips text in quotes.
function rewriteRefs(formula, fn) {
  if (typeof formula !== 'string' || formula[0] !== '=') return formula
  let out = '', i = 0
  const s = formula
  while (i < s.length) {
    if (s[i] === '"') { const j = s.indexOf('"', i + 1); const end = j < 0 ? s.length : j + 1; out += s.slice(i, end); i = end; continue }
    const prev = i > 0 ? s[i - 1] : ''
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/.exec(s.slice(i))
    if (m && !/[A-Za-z0-9_.]/.test(prev)) {
      const res = fn({ c: colIndex(m[2]), r: parseInt(m[4], 10) - 1, absC: !!m[1], absR: !!m[3] })
      if (!res || res.c < 0 || res.r < 0 || res.c >= MAX_COLS || res.r >= MAX_ROWS) out += '#REF!'
      else out += (m[1]) + colName(res.c) + (m[3]) + (res.r + 1)
      i += m[0].length; continue
    }
    out += s[i++]
  }
  return out
}
// Copy/paste: move relative refs by (dc, dr).
export const shiftFormula = (f, dc, dr) => rewriteRefs(f, (x) => ({ c: x.absC ? x.c : x.c + dc, r: x.absR ? x.r : x.r + dr }))
// Insert (n>0) or delete (n<0) rows/cols at index `at`. Refs into deleted cells become #REF!.
export function insertShift(f, axis, at, n) {
  return rewriteRefs(f, (x) => {
    const k = axis === 'row' ? 'r' : 'c'
    const v = x[k]
    if (n < 0 && v >= at && v < at - n) return null
    const nv = v >= at ? v + n : v
    return { ...x, [k]: nv }
  })
}
// Move whole cell map for an insert/delete, rewriting every formula.
export function shiftCells(cells, axis, at, n) {
  const out = {}
  for (const [k, cell] of Object.entries(cells)) {
    const p = parseAddr(k); if (!p) continue
    const v = axis === 'row' ? p.r : p.c
    if (n < 0 && v >= at && v < at - n) continue
    const np = { ...p }
    if (v >= at) { if (axis === 'row') np.r += n; else np.c += n }
    const nc = { ...cell }
    if (typeof nc.v === 'string' && nc.v[0] === '=') nc.v = insertShift(nc.v, axis, at, n)
    out[addr(np.c, np.r)] = nc
  }
  return out
}

// ---------- CSV ----------
export function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false
  const t = String(text || '').replace(/^\uFEFF/, '')
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}
export function toCSV(grid) {
  return grid.map(r => r.map(v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }).join(',')).join('\r\n')
}
