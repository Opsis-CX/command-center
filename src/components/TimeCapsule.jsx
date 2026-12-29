import React, { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

// ============================================================
// TEAM TIME CAPSULE (12/29/2026) — Bre's 10 questions, written as a letter and sealed until opening day.
//   • Until my_year_settings.capsule_opens_on, only the writer can read a letter (admins included). The database enforces it.
//   • A writer can reopen their own letter until that day. On that day everyone on My 2027 can read them all.
// ============================================================

const QS = [
  { k: 'who', q: 'What is your name, and what is your role at Opsis CX today?', s: 'Today I am' },
  { k: 'words', q: 'Describe Opsis CX right now in three words.', s: 'Opsis CX in three words', three: true },
  { k: 'proud', q: 'What is one thing you are proud you helped build, improve, or figure out this year?', h: 'Think of a process you made easier, a teammate you supported, or a small win that mattered.', s: 'I’m proud of' },
  { k: 'moment', q: 'What is one moment from this year you hope we still remember next December?', h: 'A team win, a funny chat message, or a day when everyone pulled together.', s: 'A moment to remember' },
  { k: 'keep', q: 'What is one thing we do well as a team that you hope we keep doing as we grow?', s: 'Let’s keep doing this' },
  { k: 'easier', q: 'What is one thing that feels harder than it should today that you hope is easier a year from now?', s: 'I hope this gets easier' },
  { k: 'predict', q: 'What is your prediction for Opsis CX by December 2027?', h: 'Pick something specific we can look back on and see if you called it.', s: 'My prediction' },
  { k: 'growth', q: 'What is one thing you hope to be able to say about your own growth when we reopen this?', s: 'How I hope I’ve grown' },
  { k: 'dear', q: 'Finish this sentence. Dear future Opsis CX team, I hope you remember...', s: 'Dear future Opsis CX team, I hope you remember' },
  { k: 'bonus', q: 'What would you put inside if this were a real time capsule?', h: 'A photo, a team quote, a screenshot with sensitive details removed, or even the phrase everyone says on team calls.', s: 'Tucked inside', bonus: true },
]
const has = (v) => Array.isArray(v) ? v.some(x => x?.trim()) : !!v?.trim()
const show = (v) => Array.isArray(v) ? v.map(x => x?.trim()).filter(Boolean).join(', ') : v?.trim()
const parse = (d) => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x) }
const nice = (d) => parse(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
const daysTo = (d) => { const n = new Date(); return Math.max(0, Math.round((parse(d) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000)) }

const CSS = `
@font-face{font-family:'MY Script';src:url(/fonts/kaushan-script-latin-400-normal.woff2) format('woff2');font-display:swap}
@font-face{font-family:'MY Hand';src:url(/fonts/caveat-latin-700-normal.woff2) format('woff2');font-weight:700;font-display:swap}
.tc{position:relative;border-radius:18px;overflow:hidden;background:#0c1836;color:#fff;isolation:isolate;min-height:400px;display:flex;align-items:center}
.tc>svg{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
.tc-copy{padding:34px 0 34px 34px;width:52%;box-sizing:border-box}
.tc h2{font-family:'MY Script',cursive;font-weight:400;font-size:clamp(40px,6vw,62px);line-height:1.02;margin:0;color:#ffe3a3}
.tc p{font-size:16px;line-height:1.5;margin:14px 0 0;color:#e3eaf8;max-width:30em}
.tc-days{display:flex;align-items:center;gap:12px;margin:20px 0 22px;font-size:15px;line-height:1.35;color:#e3eaf8}
.tc-days b{font-size:54px;line-height:1;font-weight:700;letter-spacing:-.03em;color:#fff;font-variant-numeric:tabular-nums}
.tc-btns{display:flex;gap:10px;flex-wrap:wrap}
.tc-b{border:0;border-radius:10px;padding:12px 20px;font:700 15px var(--font-body);cursor:pointer;background:#ffc247;color:#2c2005}
.tc-b:hover{filter:brightness(1.06)}
.tc-b:disabled{opacity:.5;cursor:default}
.tc-b.q{background:transparent;color:inherit;box-shadow:inset 0 0 0 1.5px currentColor}
.tc-b:focus-visible,.tc-env:focus-visible{outline:3px solid #00a7b5;outline-offset:3px}
.tc-star{animation:tcTw 4s ease-in-out infinite}
.tc-glow{animation:tcGl 5s ease-in-out infinite}
@keyframes tcTw{50%{opacity:.25}}
@keyframes tcGl{50%{opacity:.65}}
.tc-paper{position:relative;background:#fffaf0;color:#22384a;border-radius:6px;box-sizing:border-box;width:680px;max-width:100%;max-height:92vh;overflow:auto;padding:30px 44px 26px;box-shadow:0 24px 70px rgba(0,0,0,.45)}
.tc-top{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:13.5px;color:#5d6b74}
.tc-x{border:0;background:none;font:600 14px var(--font-body);color:#22384a;cursor:pointer;padding:8px;margin-right:-8px;text-decoration:underline;text-underline-offset:3px}
.tc-bar{height:4px;border-radius:4px;background:#ecdfc6;margin:10px 0 26px;overflow:hidden}
.tc-bar i{display:block;height:100%;background:#d9912b;transition:width .35s}
.tc-q{font-family:'MY Hand',cursive;font-weight:700;font-size:36px;line-height:1.08;margin:0;text-wrap:balance}
.tc-h{font-size:15px;line-height:1.5;color:#55646e;margin:10px 0 0}
.tc-in{width:100%;box-sizing:border-box;border:0;background:transparent;color:#16324a;font:500 18px/34px var(--font-body);margin-top:18px;padding:0 4px;resize:vertical;min-height:170px;background-image:repeating-linear-gradient(transparent 0 32.500px,#dccfb4 32.500px 34px);background-attachment:local}
.tc-in:focus{outline:2px solid #d9912b;outline-offset:6px;border-radius:2px}
.tc-three{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:28px 0 60px}
.tc-three input{min-width:0;border:0;border-bottom:2px solid #cdbd9b;background:transparent;font:700 32px 'MY Hand',cursive;color:#16324a;padding:6px 2px;text-align:center}
.tc-three input:focus{outline:0;border-color:#b86e10;box-shadow:0 2px 0 #b86e10}
.tc-foot{display:flex;gap:10px;justify-content:space-between;align-items:center;margin-top:22px;flex-wrap:wrap}
.tc-err{background:#fde4df;color:#8a2116;border-radius:8px;padding:10px 14px;font-size:14px;margin:0 0 16px}
.tc-l{border:0;background:none;display:block;width:100%;text-align:left;padding:12px 0;color:inherit;font:inherit}
button.tc-l{cursor:pointer}
button.tc-l:hover .tc-ls{text-decoration:underline}
.tc-ls{display:block;font-family:'MY Hand',cursive;font-weight:700;font-size:25px;line-height:1.1;color:#9a5b16}
.tc-lt{display:block;font-size:16.500px;line-height:1.55;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere}
.tc-pic{display:block;max-width:260px;max-height:260px;margin:16px 0 0;border:9px solid #fff;border-bottom-width:28px;box-shadow:0 5px 16px rgba(0,0,0,.25);transform:rotate(-2deg)}
.tc-seal{position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px;background:rgba(8,16,38,.96);color:#fff;text-align:center;padding:20px}
.tc-seal h3{font-family:'MY Script',cursive;font-weight:400;font-size:clamp(38px,7vw,60px);line-height:1.1;margin:0;color:#ffe3a3;animation:tcUp .6s 2s both}
.tc-seal p{margin:10px 0 24px;font-size:17px}
.tc-seal .r{animation:tcUp .6s 2.200s both}
.tc-seal svg{width:min(340px,80vw);height:auto;overflow:visible}
.tc-letter{animation:tcIn .8s .15s cubic-bezier(.4,0,.2,1) both}
.tc-flap{transform-box:fill-box;transform-origin:50% 0;animation:tcFl .5s .95s ease-in both}
.tc-wax{transform-box:fill-box;transform-origin:50% 50%;animation:tcWx .45s 1.450s cubic-bezier(.3,1.5,.5,1) both}
@keyframes tcIn{from{transform:translateY(-130px)}}
@keyframes tcFl{from{transform:scaleY(-1)}}
@keyframes tcWx{from{transform:scale(2.6);opacity:0}}
@keyframes tcUp{from{transform:translateY(14px);opacity:0}}
.tc-envs{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:14px;margin-top:16px}
.tc-env{position:relative;border:0;cursor:pointer;height:118px;border-radius:6px;background:linear-gradient(#f6e6c6,#ecd6ab);color:#3a2a10;font:700 25px/1.05 'MY Hand',cursive;padding:52px 12px 8px;box-shadow:0 6px 16px rgba(0,0,0,.18);overflow:hidden}
.tc-env::before{content:'';position:absolute;inset:0 0 auto;height:52px;background:#dcc08a;clip-path:polygon(0 0,100% 0,50% 100%)}
.tc-env:hover{transform:translateY(-3px)}
@media (max-width:760px){.tc{display:block;padding-top:250px}.tc>svg{height:300px;bottom:auto}.tc-copy{width:auto;padding:24px 20px 26px;background:#0c1836}.tc-paper{padding:20px 20px 18px}.tc-q{font-size:30px}.tc-three{grid-template-columns:1fr;gap:10px;margin:18px 0 20px}}
@media (prefers-reduced-motion:reduce){.tc *,.tc-seal *{animation:none!important}.tc-env:hover{transform:none}}
`

const STARS = [[40, 50], [120, 28], [300, 34], [470, 40], [560, 74], [640, 30], [715, 96], [800, 44], [885, 80], [960, 36], [520, 150], [930, 170], [600, 190]]
const SLOTS = [[-34, 104, -14], [22, 108, 10], [-8, 88, -4], [-38, 70, 12], [30, 74, -12], [-4, 54, 6], [-34, 36, -8], [28, 40, 14], [0, 20, -10], [-30, 4, 8], [26, 6, -6], [0, -12, 4]]
const Env = ({ x, y, r }) => <g transform={`translate(${x} ${y}) rotate(${r})`}><rect x="-24" y="-15" width="48" height="30" rx="2" fill="#fff3d6" stroke="#c9a764" strokeWidth="1" /><path d="M-24-15L0 4L24-15" fill="#f3dcaa" stroke="#c9a764" strokeWidth="1" /><circle cy="4" r="4.500" fill="#c0392b" /></g>

function Night({ sealed, open }) {
  const phone = typeof window !== 'undefined' && window.innerWidth <= 760
  return (
    <svg viewBox={phone ? '500 14 500 410' : '0 0 1000 400'} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="tcSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0c1836" /><stop offset=".6" stopColor="#27407c" /><stop offset="1" stopColor="#8a6a9a" /></linearGradient>
        <radialGradient id="tcGlow"><stop offset="0" stopColor="#ffd98a" stopOpacity=".85" /><stop offset="1" stopColor="#ffd98a" stopOpacity="0" /></radialGradient>
        <linearGradient id="tcBrass" x1="0" x2="1"><stop offset="0" stopColor="#8d5f1c" /><stop offset=".3" stopColor="#ffdf94" /><stop offset=".6" stopColor="#d69a3a" /><stop offset="1" stopColor="#7a4e14" /></linearGradient>
        <linearGradient id="tcGlass" x1="0" x2="1"><stop offset="0" stopColor="#dff6ff" stopOpacity=".5" /><stop offset=".25" stopColor="#dff6ff" stopOpacity=".1" /><stop offset=".8" stopColor="#dff6ff" stopOpacity=".08" /><stop offset="1" stopColor="#dff6ff" stopOpacity=".42" /></linearGradient>
      </defs>
      <rect width="1000" height="400" fill="url(#tcSky)" />
      {STARS.map(([x, y], i) => <circle key={i} className="tc-star" style={{ animationDelay: `${(i * 0.7) % 4}s` }} cx={x} cy={y} r={i % 3 ? 1.700 : 2.800} fill="#fff" />)}
      <path d="M0 330Q260 270 520 318T1000 290V400H0Z" fill="#1a2750" />
      <circle className="tc-glow" cx="750" cy="190" r="210" fill="url(#tcGlow)" />
      <g transform="translate(750 182) rotate(7)">
        <rect x="-70" y="-100" width="140" height="240" rx="26" fill="#ffcf7a" opacity=".2" />
        {SLOTS.slice(0, Math.min(sealed, SLOTS.length)).map(([x, y, r], i) => <Env key={i} x={x} y={y} r={r} />)}
        <rect x="-70" y="-100" width="140" height="240" rx="26" fill="url(#tcGlass)" stroke="#e6f7ff" strokeOpacity=".6" strokeWidth="2" />
        <rect x="-55" y="-78" width="9" height="180" rx="4.500" fill="#fff" opacity=".4" />
        <g transform={open ? 'translate(58 -58) rotate(38)' : undefined}><rect x="-80" y="-124" width="160" height="38" rx="9" fill="url(#tcBrass)" /><rect x="-50" y="-142" width="100" height="22" rx="9" fill="url(#tcBrass)" /><path d="M-80-96h160" stroke="#7a4e14" strokeWidth="2" opacity=".6" /></g>
        <rect x="-80" y="118" width="160" height="40" rx="9" fill="url(#tcBrass)" />
        <g transform="translate(0 137)"><rect x="-34" y="-12" width="68" height="24" rx="4" fill="#5c3a0d" /><text textAnchor="middle" y="6.500" fontSize="17" fontWeight="700" fill="#ffe3a3" fontFamily="inherit">2027</text></g>
      </g>
      <path d="M0 372Q230 318 500 350Q640 366 690 346Q760 330 830 346Q900 364 1000 338V400H0Z" fill="#0b1228" />
    </svg>
  )
}

function Letter({ answers, photo, onPick }) {
  return <>{QS.map((q, i) => {
    const v = show(answers[q.k]), pic = q.bonus && photo
    if (!onPick && !v && !pic) return null
    const body = <><span className="tc-ls">{q.s}</span>{(v || !pic) && <span className="tc-lt" style={v ? undefined : { color: '#7b6a4c' }}>{v || 'Left blank. Click to add something.'}</span>}{pic && <img className="tc-pic" src={photo} alt="Photo tucked into the letter" />}</>
    return onPick ? <button key={q.k} type="button" className="tc-l" onClick={() => onPick(i)}>{body}</button> : <div key={q.k} className="tc-l">{body}</div>
  })}</>
}

function Sheet({ label, onClose, children }) {
  const box = useRef(null), close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const was = document.activeElement
    if (!box.current?.contains(document.activeElement)) box.current?.focus()
    const f = (e) => e.key === 'Escape' && close.current()
    window.addEventListener('keydown', f)
    return () => { window.removeEventListener('keydown', f); was?.focus?.() }
  }, [])
  return <div className="modal-back open"><div ref={box} tabIndex={-1} className="tc-paper" style={{ outline: 0 }} role="dialog" aria-modal="true" aria-label={label}>{children}</div></div>
}

const signed = async (path) => path ? (await supabase.storage.from('time-capsule').createSignedUrl(path, 21600)).data?.signedUrl : null

export default function TimeCapsule({ userId, shrink }) {
  const [info, setInfo] = useState(null), [mine, setMine] = useState(null), [photo, setPhoto] = useState(null)
  const [step, setStep] = useState(null)      // null = closed, 0-9 = a question, 10 = read it over
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const [done, setDone] = useState(false), [letters, setLetters] = useState([]), [reading, setReading] = useState(null)
  const timer = useRef(null), dirty = useRef(null), pick = useRef(null)

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([supabase.rpc('capsule_info'), supabase.from('capsule_letters').select('*').eq('profile_id', userId).maybeSingle()])
    if (a.error || b.error || !a.data) { setFailed(true); return }
    setFailed(false); setInfo(a.data); setMine(b.data || { answers: {} }); setPhoto(await signed(b.data?.photo_path))
    if (a.data.open) { const { data, error } = await supabase.rpc('capsule_open_letters'); if (error) setFailed(true); else setLetters(data || []) }
  }, [userId])
  useEffect(() => { load() }, [load])

  const put = async (patch) => {
    const { error } = await supabase.from('capsule_letters').upsert({ profile_id: userId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' })
    setMsg(error ? 'That didn’t save. Please check your connection and try again.' : '')
    return !error
  }
  const flush = async () => {
    clearTimeout(timer.current)
    const a = dirty.current
    if (!a) return true
    const ok = await put({ answers: a })
    if (ok && dirty.current === a) dirty.current = null
    return ok
  }
  const flushRef = useRef(flush); flushRef.current = flush
  useEffect(() => () => { flushRef.current() }, [])   // leaving the page keeps the last words typed
  const write = (k, v) => {
    const answers = { ...mine.answers, [k]: v }
    dirty.current = answers; setMine(m => ({ ...m, answers }))
    clearTimeout(timer.current); timer.current = setTimeout(() => flushRef.current(), 900)
  }
  const go = (n) => { flush(); setStep(n) }
  const close = async () => { if (await flush()) setStep(null) }
  const start = async () => {
    setMsg('')
    if (mine.sealed_at) { if (!await put({ sealed_at: null })) return; setMine(m => ({ ...m, sealed_at: null })); setInfo(i => ({ ...i, sealed: Math.max(0, i.sealed - 1) })); setStep(QS.length); return }
    const first = QS.findIndex(q => !has(mine.answers[q.k]))
    setStep(first < 0 ? QS.length : first)
  }
  const seal = async () => {
    setBusy(true)
    const at = new Date().toISOString()
    if (await flush() && await put({ sealed_at: at })) { setMine(m => ({ ...m, sealed_at: at })); setInfo(i => ({ ...i, sealed: i.sealed + 1 })); setStep(null); setDone(true) }
    setBusy(false)
  }
  const drop = (p) => p && supabase.storage.from('time-capsule').remove([p])
  const addPhoto = async (f) => {
    setBusy(true); setMsg('')
    try {
      const blob = await shrink(f), path = `${userId}/${crypto.randomUUID()}.jpg`, old = mine.photo_path
      const { error } = await supabase.storage.from('time-capsule').upload(path, blob, { contentType: 'image/jpeg' })
      if (error) setMsg('That photo didn’t upload. Please try again.')
      else if (await put({ photo_path: path })) { drop(old); setMine(m => ({ ...m, photo_path: path })); setPhoto(await signed(path)) }
      else drop(path)
    } catch { setMsg('That photo couldn’t be read. Please try a JPG or PNG.') }
    setBusy(false)
  }
  const dropPhoto = async () => { const old = mine.photo_path; if (await put({ photo_path: null })) { drop(old); setMine(m => ({ ...m, photo_path: null })); setPhoto(null) } }

  if (failed && !info) return <section className="card"><p style={{ margin: 0 }}>The time capsule didn’t load. <button type="button" className="btn btn-ghost" onClick={load}>Try again</button></p></section>
  if (!info || !mine) return null
  const begun = Object.values(mine.answers).some(has) || mine.photo_path
  const n = daysTo(info.opens_on), on = nice(info.opens_on), q = step !== null && QS[step]
  const words = q?.three ? [0, 1, 2].map(i => (mine.answers.words || [])[i] || '') : []
  const inside = info.sealed === 0 ? 'No letters inside yet. Yours could be the first.' : `${info.sealed} ${info.sealed === 1 ? 'letter is' : 'letters are'} sealed inside.`

  return (
    <div><style>{CSS}</style>
      <section className="tc" aria-label="Team time capsule"><Night sealed={info.sealed} open={info.open} />
        <div className="tc-copy">
          <h2>Dear future us</h2>
          {info.open ? <p>It’s time. {info.sealed ? `Our time capsule is open, with ${info.sealed} ${info.sealed === 1 ? 'letter' : 'letters'} inside.` : 'The capsule is open, and no letters were sealed inside.'}</p> : <>
            <p>{mine.sealed_at ? 'Your letter is sealed. We’ll open them all together.' : 'Write a letter to the team we’ll be next December. Seal it, and no one can read it until we open them together.'}</p>
            <div className="tc-days"><b>{n}</b><span>{n === 1 ? 'day' : 'days'} until we open it on {on}<br />{inside}</span></div>
            {msg && step === null && <div className="tc-err" role="alert">{msg}</div>}
            <div className="tc-btns"><button type="button" className={'tc-b' + (mine.sealed_at ? ' q' : '')} onClick={start}>{mine.sealed_at ? 'Break the seal and edit mine' : begun ? 'Finish my letter' : 'Write my letter'}</button></div></>}
        </div>
      </section>

      {info.open && letters.length > 0 && <div className="tc-envs">{letters.map(l => <button key={l.id} type="button" className="tc-env" onClick={async () => { setReading(l); if (l.photo_path) { const url = await signed(l.photo_path); setReading(r => r?.id === l.id ? { ...r, url } : r) } }}>{l.name}</button>)}</div>}
      {reading && <Sheet label={`${reading.name}’s letter`} onClose={() => setReading(null)}>
        <div className="tc-top"><span>Sealed {new Date(reading.sealed_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</span><button type="button" className="tc-x" onClick={() => setReading(null)}>Close</button></div>
        <h3 className="tc-q" style={{ margin: '6px 0 10px' }}>From {reading.name}</h3>
        <Letter answers={reading.answers} photo={reading.url} />
      </Sheet>}

      {step !== null && <Sheet label="My time capsule letter" onClose={close}>
        <div className="tc-top"><span>{q ? (q.bonus ? 'Optional bonus' : `Question ${step + 1} of ${QS.length}`) : 'Read it over'}</span><button type="button" className="tc-x" onClick={close}>Save and close</button></div>
        <div className="tc-bar" aria-hidden="true"><i style={{ width: `${(step / QS.length) * 100}%` }} /></div>
        {msg && <div className="tc-err" role="alert">{msg}</div>}
        {q ? <form key={q.k} onSubmit={e => { e.preventDefault(); go(step + 1) }}>
          <h3 className="tc-q" id="tc-q">{q.q}</h3>
          {q.h && <p className="tc-h" id="tc-h">{q.h}</p>}
          {q.three
            ? <div className="tc-three">{words.map((w, i) => <input key={i} autoFocus={i === 0} maxLength={30} value={w} aria-label={`Word ${i + 1}`} onChange={e => write('words', words.map((x, j) => j === i ? e.target.value : x))} />)}</div>
            : <textarea className="tc-in" autoFocus rows={5} maxLength={1500} value={mine.answers[q.k] || ''} aria-labelledby="tc-q" aria-describedby={q.h ? 'tc-h' : undefined} onChange={e => write(q.k, e.target.value)} />}
          {q.bonus && <>
            {photo && <img className="tc-pic" src={photo} alt="Your photo" />}
            <div className="tc-btns" style={{ marginTop: 16 }}><button type="button" className="tc-b q" disabled={busy} onClick={() => pick.current?.click()}>{busy ? 'Adding…' : mine.photo_path ? 'Change photo' : 'Add a photo'}</button>{mine.photo_path && <button type="button" className="tc-x" onClick={dropPhoto}>Remove photo</button>}</div>
            <input ref={pick} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files[0]; e.target.value = ''; if (f) addPhoto(f) }} />
          </>}
          <div className="tc-foot">{step > 0 ? <button type="button" className="tc-b q" onClick={() => go(step - 1)}>Back</button> : <span />}<button className="tc-b" disabled={busy}>{q.bonus ? 'Read it over' : has(mine.answers[q.k]) ? 'Next' : 'Skip for now'}</button></div>
        </form> : <>
          <h3 className="tc-q">Dear future us,</h3>
          <Letter answers={mine.answers} photo={photo} onPick={go} />
          <p className="tc-h">On {on}, everyone with My 2027 can read this with your name on it. Until then, only you can open it.</p>
          <div className="tc-foot"><button type="button" className="tc-b q" onClick={() => go(QS.length - 1)}>Back</button><button type="button" className="tc-b" disabled={busy || !begun} onClick={seal}>{busy ? 'Sealing…' : 'Seal my letter'}</button></div>
        </>}
      </Sheet>}

      {done && <div className="tc-seal" role="dialog" aria-modal="true" aria-label="Your letter is sealed" onKeyDown={e => e.key === 'Escape' && setDone(false)}>
        <svg viewBox="0 0 340 220" aria-hidden="true">
          <rect width="340" height="220" rx="8" fill="#d9bd86" />
          <g className="tc-letter"><rect x="22" y="14" width="296" height="180" rx="3" fill="#fffaf0" />{[44, 66, 88, 110].map(y => <path key={y} d={`M46 ${y}h${y === 110 ? 150 : 248}`} stroke="#cdbd9b" strokeWidth="4" strokeLinecap="round" />)}</g>
          <path d="M0 8L170 128L340 8V212Q340 220 332 220H8Q0 220 0 212Z" fill="#f3e0ba" /><path d="M4 218L140 106M336 218L200 106" stroke="#cfae72" strokeWidth="2" />
          <path className="tc-flap" d="M0 4Q0 0 8 0H332Q340 0 340 4L170 134Z" fill="#ead09c" stroke="#cfae72" strokeWidth="2" />
          <g className="tc-wax"><path d="M170 90q14-4 22 7q14 3 13 17q8 11-2 21q-3 14-17 13q-11 9-21 0q-15 2-18-12q-11-9-4-21q-1-14 12-17q6-9 15-8Z" fill="#b5281f" /><circle cx="170" cy="120" r="19" fill="none" stroke="#e8695c" strokeWidth="2.500" /><text x="170" y="126" textAnchor="middle" fontSize="16" fontWeight="700" fill="#ffd9d2">2027</text></g>
        </svg>
        <div><h3>Sealed. See you in December.</h3><div className="r"><p>We open it together on {on}.</p><button type="button" className="tc-b" autoFocus onClick={() => setDone(false)}>Done</button></div></div>
      </div>}
    </div>
  )
}
