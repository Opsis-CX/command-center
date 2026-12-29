import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Board, COLORS, Habits, PRESETS, useMyYear, withUrls } from '../components/MyYear'
import { SCENES, Scene } from '../components/MyYearScenes'

const field = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', fontSize: 14, fontFamily: 'inherit', background: 'var(--canvas)', color: 'var(--ink)' }
const lbl = { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)', marginBottom: 4 }
const h2 = { margin: 0, fontSize: 18 }
const soft = { margin: '4px 0 14px', fontSize: 13.5, color: 'var(--ink-soft)', lineHeight: 1.5 }
const AUD = { preview: 'Only Becky (preview)', team: 'The internal team', everyone: 'The team and all agents' }

// Phone photos are large: shrink to 1400px before uploading.
async function shrink(file) {
  const img = await createImageBitmap(file)
  const k = Math.min(1, 1400 / Math.max(img.width, img.height))
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height)
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('unreadable')), 'image/jpeg', 0.86))
}

export default function MyYearPage() {
  const { user, isAdmin } = useAuth()
  const navigate = useNavigate()
  const my = useMyYear(user?.id)
  const { loading, info, board, tiles, habits, err, setS, reload } = my
  const [msg, setMsg] = useState('')
  const [words, setWords] = useState(null)        // {word, statement} while editing
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [custom, setCustom] = useState({ name: '', target: '', unit: '' })
  const [team, setTeam] = useState([]), [week, setWeek] = useState(null)
  const [aud, setAud] = useState(null)
  const pick = useRef(null)
  const [edit, setEdit] = useState(null), [arranging, setArranging] = useState(false), [area, setArea] = useState('')

  const loadTeam = useCallback(async () => {
    const [a, b] = await Promise.all([supabase.rpc('my_year_shared'), supabase.rpc('my_year_team_week')])
    setTeam(await Promise.all((a.data || []).map(async p => ({ ...p, tiles: await withUrls(p.tiles) }))))
    setWeek(b.data || null)
  }, [])
  useEffect(() => { if (info?.on) loadTeam() }, [info?.on, loadTeam])

  if (loading) return <p className="page-sub">Loading…</p>
  if (!info?.on) return <div className="card"><p style={{ margin: 0 }}>{err ? 'My 2027 couldn’t load. Please refresh the page.' : 'My 2027 isn’t open yet.'}</p></div>

  const run = async (p, failText) => { setMsg(''); const { error } = await p; if (error) setMsg(failText || 'That didn’t save. Please try again.'); return !error }
  const saveBoard = async (patch) => {
    if (await run(supabase.from('vision_boards').upsert({ profile_id: user.id, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' }))) {
      setS(x => ({ ...x, board: { show_daily: true, shared: false, ...x.board, ...patch } })); return true
    }
  }
  const addText = async (e) => {
    e.preventDefault(); if (!text.trim() || busy) return
    setBusy(true)
    if (await run(supabase.from('vision_tiles').insert({ body: text.trim(), area: area.trim() || null }))) { setText(''); await reload() }
    setBusy(false)
  }
  const addPics = async (files) => {
    setBusy(true); setMsg('')
    for (const f of files) {
      let blob
      try { blob = await shrink(f) } catch { setMsg(`${f.name} couldn’t be read. Please try a JPG or PNG.`); continue }
      const path = `${user.id}/${crypto.randomUUID()}.jpg`
      if (!await run(supabase.storage.from('vision-boards').upload(path, blob, { contentType: 'image/jpeg' }), `${f.name} didn’t upload. Please try again.`)) continue
      if (!await run(supabase.from('vision_tiles').insert({ image_path: path, area: area.trim() || null }))) await supabase.storage.from('vision-boards').remove([path])
    }
    await reload(); setBusy(false)
  }
  const saveTile = async () => {
    const { id, body, area, look, color: c, done } = edit
    const patch = { body: (body || '').trim() || null, area: (area || '').trim() || null, look, color: c, done }
    if (!patch.body && !edit.image_path) { setMsg('Please add a few words, or remove this one.'); return }
    if (await run(supabase.from('vision_tiles').update(patch).eq('id', id))) { setS(x => ({ ...x, tiles: x.tiles.map(y => y.id === id ? { ...y, ...patch } : y) })); setEdit(null) }
  }
  const remove = async (t) => {
    if (!window.confirm('Remove this from your board?')) return
    if (await run(supabase.from('vision_tiles').delete().eq('id', t.id))) {
      if (t.image_path) supabase.storage.from('vision-boards').remove([t.image_path])
      setS(x => ({ ...x, tiles: x.tiles.filter(y => y.id !== t.id) })); setEdit(null)
    }
  }
  const addHabit = async (h) => { if (await run(supabase.from('my_habits').insert(h))) { await reload(); return true } }
  const dropHabit = async (h) => { if (await run(supabase.from('my_habits').update({ active: false }).eq('id', h.id))) setS(x => ({ ...x, habits: x.habits.filter(y => y.id !== h.id) })) }
  const left = PRESETS.filter(p => !habits.some(h => h.name === p.name))
  const editing = words || (!board?.word && !board?.statement ? { word: '', statement: '' } : null)
  const links = [
    info.recipe && ['🥗', 'Healthy recipe book', info.recipe.status === 'live' ? 'Share a recipe you love. Everyone’s go into one book.' : 'This is a draft only you can see. Send it when you’re ready to collect recipes.', info.recipe.status === 'live' ? 'Add a recipe' : 'Review the draft', `/forms/${info.recipe.id}${info.recipe.status === 'live' ? '' : '/edit'}`],
    info.capsule && ['⏳', 'Team time capsule', 'Write it now. We open it together at the end of 2027.', 'Open', `/forms/${info.capsule.id}${info.capsule.status === 'live' ? '' : '/edit'}`],
  ].filter(Boolean)

  return (
    <div style={{ maxWidth: 1040, display: 'grid', gap: 16 }}>
      {isAdmin && <div className="card" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px' }}>
        <label htmlFor="my-aud" style={{ fontSize: 13.5, fontWeight: 600 }}>Who has this page</label>
        <select id="my-aud" value={aud || info.audience} onChange={e => setAud(e.target.value)} style={{ ...field, width: 'auto' }}>{Object.entries(AUD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {aud && aud !== info.audience && <>
          <button className="btn btn-primary" onClick={async () => { if (await run(supabase.rpc('my_year_set_audience', { p_audience: aud }))) { setAud(null); reload() } }}>Save</button>
          <button className="btn btn-ghost" onClick={() => setAud(null)}>Cancel</button>
          <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>No message goes out. They’ll see it the next time they open the app.</span></>}
      </div>}
      {(msg || err) && <div className="login-err" role="alert">{msg || 'Some of this page didn’t load. Please refresh.'}</div>}

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div><h2 style={h2}>My vision board</h2><p style={soft}>{arranging ? 'Click anything on your board to change its words, section or picture.' : board?.shared ? 'Shared with the team.' : 'Only you can see this, unless you share it.'}</p></div>
          {!editing && <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}><button className="btn btn-ghost" onClick={() => setWords({ word: board?.word || '', statement: board?.statement || '' })}>Edit my words</button>{tiles.length > 0 && <button className={'btn ' + (arranging ? 'btn-primary' : 'btn-ghost')} onClick={() => setArranging(a => !a)}>{arranging ? 'Done' : 'Edit my board'}</button>}</span>}
        </div>
        {editing ? (
          <form onSubmit={async e => { e.preventDefault(); const w = words || editing; if (await saveBoard({ word: w.word.trim() || null, statement: w.statement.trim() || null })) setWords(null) }} style={{ display: 'grid', gap: 12, maxWidth: 620, marginBottom: 18 }}>
            <div><label style={lbl} htmlFor="my-word">My word for 2027</label><input id="my-word" style={field} maxLength={40} value={editing.word} onChange={e => setWords({ ...editing, word: e.target.value })} placeholder="Grow, Peace, Finish…" /></div>
            <div><label style={lbl} htmlFor="my-say">What I’m speaking into existence</label><textarea id="my-say" rows={7} style={field} maxLength={1500} value={editing.statement} onChange={e => setWords({ ...editing, statement: e.target.value })} /></div>
            <div style={{ display: 'flex', gap: 8 }}><button className="btn btn-primary" disabled={!editing.word.trim() && !editing.statement.trim() && !board?.word && !board?.statement}>Save</button>{(board?.word || board?.statement) && <button type="button" className="btn btn-ghost" onClick={() => setWords(null)}>Cancel</button>}</div>
          </form>
        ) : null}
        {(board?.word || board?.statement || tiles.length > 0) && <Board word={board?.word} statement={board?.statement} tiles={tiles} onTile={arranging ? (t) => setEdit({ look: 'auto', ...tiles.find(x => x.id === t.id) }) : undefined} />}
        {(arranging || !tiles.length) && <form onSubmit={addText} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 16 }}>
          <input style={{ ...field, flex: '2 1 220px', width: 'auto' }} maxLength={160} value={text} onChange={e => setText(e.target.value)} placeholder="Add a goal, a dream or a verse" aria-label="Words for a new tile" />
          <input style={{ ...field, flex: '1 1 150px', width: 'auto' }} maxLength={40} list="my-areas" value={area} onChange={e => setArea(e.target.value)} placeholder="Section (optional)" aria-label="Section" />
          <datalist id="my-areas">{[...new Set([...tiles.map(t => t.area).filter(Boolean), 'Faith', 'Work', 'Family', 'Health', 'Money', 'Fun'])].map(a => <option key={a} value={a} />)}</datalist>
          <button className="btn btn-primary" disabled={!text.trim() || busy}>Add words</button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => pick.current?.click()}>{busy ? 'Adding…' : 'Add pictures'}</button>
          <input ref={pick} type="file" accept="image/*" multiple hidden onChange={e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addPics(f) }} />
        </form>}
        {edit && <div className="modal-back open" onClick={e => e.target === e.currentTarget && setEdit(null)}><div className="modal" role="dialog" aria-modal="true" aria-label="Edit this tile" style={{ width: 560, display: 'grid', gap: 14 }}>
          {msg && <div className="login-err" role="alert">{msg}</div>}
          <div><label style={lbl} htmlFor="t-body">Words</label><textarea id="t-body" rows={2} maxLength={160} style={field} value={edit.body || ''} onChange={e => setEdit({ ...edit, body: e.target.value })} /></div>
          <div><label style={lbl} htmlFor="t-area">Section</label><input id="t-area" list="my-areas" maxLength={40} style={field} value={edit.area || ''} onChange={e => setEdit({ ...edit, area: e.target.value })} /></div>
          {!edit.image_path && <div><span style={lbl}>Look</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{[['auto', 'Pick for me'], ['note', 'Sticky note']].map(([k, n]) => <button key={k} type="button" className={'my-chk' + (edit.look === k ? ' on' : '')} aria-pressed={edit.look === k} onClick={() => setEdit({ ...edit, look: k })}>{n}</button>)}
              {Object.entries(COLORS).map(([k, [bg]]) => { const on = edit.look === 'color' && edit.color === k; return <button key={k} type="button" aria-label={`${k} background`} aria-pressed={on} onClick={() => setEdit({ ...edit, look: 'color', color: k })} style={{ width: 34, height: 34, borderRadius: '50%', background: bg, cursor: 'pointer', border: '2px solid var(--surface)', boxShadow: on ? '0 0 0 3px var(--accent)' : '0 0 0 1px var(--line)' }} /> })}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(82px,1fr))', gap: 8, marginTop: 10 }}>{SCENES.map(([k, n]) => { const on = edit.look === 'scene:' + k; return <button key={k} type="button" aria-label={n} title={n} aria-pressed={on} onClick={() => setEdit({ ...edit, look: 'scene:' + k })} style={{ position: 'relative', height: 58, borderRadius: 8, overflow: 'hidden', border: 0, padding: 0, cursor: 'pointer', boxShadow: on ? '0 0 0 3px var(--accent)' : 'none' }}><Scene name={k} /></button> })}</div>
          </div>}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={!!edit.done} onChange={e => setEdit({ ...edit, done: e.target.checked })} /> It happened!</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="btn btn-primary" onClick={saveTile}>Save</button><button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button><button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => remove(edit)}>Remove</button></div>
        </div></div>}
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginTop: 16, fontSize: 13.5 }}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={board?.show_daily !== false} onChange={e => saveBoard({ show_daily: e.target.checked })} /> Show it to me once a day when I log in</label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!board?.shared} onChange={e => saveBoard({ shared: e.target.checked })} /> Share my board with the team</label>
        </div>
      </section>

      <section className="card">
        <h2 style={h2}>My daily habits</h2>
        <p style={soft}>Pick what matters to you. Nobody else can see yours, and you can skip this part. Once three or more people join in, the team sees one total with no names.</p>
        <Habits my={my} userId={user.id} week onRemove={dropHabit} />
        {left.length > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: habits.length ? 14 : 0 }}>
          {left.map(p => <button key={p.name} type="button" className="my-chk" onClick={() => addHabit(p)}><span aria-hidden="true">{p.icon}</span> {p.name}</button>)}
        </div>}
        <form onSubmit={async e => { e.preventDefault(); const t = Number(custom.target); if (custom.name.trim() && await addHabit({ name: custom.name.trim(), target: t > 0 ? t : null, unit: custom.unit.trim() || null })) setCustom({ name: '', target: '', unit: '' }) }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          <input style={{ ...field, flex: '2 1 180px', width: 'auto' }} maxLength={60} placeholder="Add my own, or set my own goal" aria-label="Habit name" value={custom.name} onChange={e => setCustom({ ...custom, name: e.target.value })} />
          <input style={{ ...field, flex: '0 1 130px', width: 'auto' }} type="number" min="1" max="100000" placeholder="Goal (optional)" aria-label="Daily goal, optional" value={custom.target} onChange={e => setCustom({ ...custom, target: e.target.value })} />
          <input style={{ ...field, flex: '0 1 130px', width: 'auto' }} maxLength={20} placeholder="steps, minutes…" aria-label="Unit" value={custom.unit} onChange={e => setCustom({ ...custom, unit: e.target.value })} />
          <button className="btn btn-ghost" disabled={!custom.name.trim()}>Add</button>
        </form>
        {week && <p style={{ ...soft, margin: '16px 0 0' }}>In the last 7 days, {week.people} of us checked off {Number(week.done).toLocaleString('en-US')} healthy habits together.</p>}
      </section>

      {links.map(([icon, title, sub, btn, to]) => <section key={title} className="card" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <span aria-hidden="true" style={{ fontSize: 28 }}>{icon}</span>
        <div style={{ flex: '1 1 240px' }}><h2 style={h2}>{title}</h2><p style={{ ...soft, margin: '4px 0 0' }}>{sub}</p></div>
        <button className="btn btn-ghost" onClick={() => navigate(to)}>{btn}</button>
      </section>)}

      {team.map(p => <section key={p.id} className="card"><h2 style={{ ...h2, marginBottom: 12 }}>{p.name}’s board</h2><Board word={p.word} statement={p.statement} tiles={p.tiles} /></section>)}
    </div>
  )
}
