// ============================================================
//  WALLBOARD SETUP (Brittney 12/3, STAGING)
//  Admin settings → Configuration → Wallboard. Per workspace (Opsis CX or a client picked in Workspace).
//  Every setting starts at how the Wallboard works today, and nothing changes for a workspace until someone saves —
//  so GarageCo's Wallboard looks exactly the same unless a change is saved for GarageCo. The Supervisor page isn't affected.
//  Permission: wallboard.setup (its own checkbox, unchecked for every role; Owners can always).
//  Data: wallboard_setup_get / wallboard_cfg_save; the Wallboard reads the same settings (wallboard_cfg_get).
// ============================================================
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useWorkspace, OPSIS_CX } from '../lib/workspace'
import { hasPerm, isAccessOwner, usingNewPermissions, opsPerm } from '../lib/permissions'
import { TILES, BOARDS_LIST, TILE_LOW, TILE_TIME } from './SupervisorWallboard'

const SECTIONS = [['live', 'Live service & calls', 'Service level, speed of answer, abandon rate, callers waiting, calls in progress', true],
  ['tiles', 'Tiles', 'The numbers below', true], ['leaders', 'Leaderboard', 'Top agents from reviewed calls', true],
  ['agents', 'Agent table', 'Every agent, their status and numbers (read-only here; actions stay on the Supervisor page)', false],
  ['activity', 'Phone lines & latest calls', 'Calls by line and the most recent calls', false]]
const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]
const COLS = [['state', 'Status'], ['calls_in', 'In'], ['calls_out', 'Out'], ['handled', 'Handled'], ['intent', 'Intent'], ['booked', 'Booked'], ['intent_rate', 'Intent rate'],
  ['book_decision', 'Book / decision'], ['book_all', 'Book / all'], ['avg_talk', 'Avg talk'], ['avg_acw', 'Avg ACW'], ['logged_secs', 'Logged in']]

function todays() {
  return {
    name: '', default_range: 'today', refresh: 20, refresh_tv: 10, tv: true, links: false, monitor: false, personal: true,
    sections: SECTIONS.map(s => ({ key: s[0], on: s[3] })),
    tiles: TILES.map(t => ({ key: t[0], on: true, label: '', warn: '', bad: '' })),
    custom_keys: [],
    leaders: { boards: Object.fromEntries(BOARDS_LIST.map(b => [b[0], true])), top: 3, min: 10, names: 'short' },
    cols: Object.fromEntries(COLS.map(c => [c[0], true])),
    wrap_secs: '', notready_secs: '',
  }
}
function merge(saved) {
  const d = todays()
  if (!saved) return d
  const list = (def, got) => {
    const out = (Array.isArray(got) ? got : []).filter(x => x && def.some(y => y.key === x.key)).map(x => ({ ...def.find(y => y.key === x.key), ...x }))
    def.forEach(y => { if (!out.some(x => x.key === y.key)) out.push(y) })
    return out
  }
  return {
    ...d, ...saved,
    sections: list(d.sections, saved.sections), tiles: list(d.tiles, saved.tiles),
    leaders: { ...d.leaders, ...(saved.leaders || {}), boards: { ...d.leaders.boards, ...((saved.leaders || {}).boards || {}) } },
    cols: { ...d.cols, ...(saved.cols || {}) }, custom_keys: Array.isArray(saved.custom_keys) ? saved.custom_keys : [],
  }
}

const FS = { border: 0, padding: 0, margin: 0, minWidth: 0 }
const PART_OF = { name: 'basics', default_range: 'basics', refresh: 'basics', refresh_tv: 'basics', tv: 'basics', personal: 'basics', links: 'switches', monitor: 'switches', sections: 'sections', custom_keys: 'custom', leaders: 'leaders', cols: 'agents', wrap_secs: 'agents', notready_secs: 'agents' }
const input = { height: 40, border: '1px solid var(--line)', borderRadius: 8, padding: '0 10px', font: 'inherit', fontSize: 14, background: 'var(--card)', color: 'var(--ink)' }
const lab = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }
const card = { padding: 18, margin: 0 }
const h2 = { margin: '0 0 2px', fontSize: 17, fontWeight: 800 }
const sub = { margin: '0 0 10px', fontSize: 13 }
const chk = { display: 'flex', gap: 8, alignItems: 'center', minHeight: 32, fontSize: 14 }
const th = { padding: '10px 8px', borderBottom: '1px solid var(--line)', whiteSpace: 'nowrap', textAlign: 'left' }
const td = { padding: '8px', borderBottom: '1px solid var(--line)', verticalAlign: 'middle' }

function Switch({ on, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ width: 46, height: 26, borderRadius: 999, border: 0, padding: 3, cursor: 'pointer', flex: '0 0 auto', background: on ? 'var(--accent)' : 'var(--line)' }}>
      <span style={{ display: 'block', width: 20, height: 20, borderRadius: 999, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transform: on ? 'translateX(20px)' : 'none', transition: 'transform .15s' }} />
    </button>
  )
}
function Mover({ i, n, onMove, name }) {
  return <span style={{ whiteSpace: 'nowrap' }}>
    <button type="button" className="btn btn-ghost" style={{ width: 40, height: 40, padding: 0 }} disabled={i === 0} onClick={() => onMove(i, -1)} aria-label={'Move ' + name + ' up'}>↑</button>{' '}
    <button type="button" className="btn btn-ghost" style={{ width: 40, height: 40, padding: 0 }} disabled={i === n - 1} onClick={() => onMove(i, 1)} aria-label={'Move ' + name + ' down'}>↓</button>
  </span>
}

export default function WallboardSetup() {
  const { id, list, set, name } = useWorkspace({ local: true })
  const ws = id || OPSIS_CX
  const wsName = id ? name : 'Opsis CX'
  const canSetup = !usingNewPermissions() || isAccessOwner() || hasPerm('wallboard.setup')
  const [info, setInfo] = useState(undefined)
  const [draft, setDraft] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [tick, setTick] = useState(0)
  const [parts, setParts] = useState(() => new Set())
  const can = { basics: opsPerm('wallboard.setup_basics'), switches: opsPerm('wallboard.setup_switches'), sections: opsPerm('wallboard.setup_sections'), tiles: opsPerm('wallboard.setup_tiles'),
    alerts: opsPerm('wallboard.setup_alerts'), custom: opsPerm('wallboard.setup_custom'), leaders: opsPerm('wallboard.setup_leaders'), agents: opsPerm('wallboard.setup_agents'),
    reset: opsPerm('wallboard.setup_reset'), history: opsPerm('wallboard.setup_history') }

  useEffect(() => {
    let live = true
    setInfo(undefined); setDraft(null)
    supabase.rpc('wallboard_setup_get', { p_ws: ws }).then(({ data, error }) => {
      if (!live) return
      if (error) { setMsg({ kind: 'err', text: error.message }); setInfo(null); return }
      setInfo(data); setDraft(merge(data?.cfg || null)); setDirty(false); setParts(new Set())
    })
    return () => { live = false }
  }, [ws, tick])

  if (!canSetup) return <div className="page"><div className="card" style={{ padding: 18 }}>You don't have permission to set up the Wallboard. An administrator can check "Set up the Wallboard" for your role in Access &amp; permissions.</div></div>
  if (info === undefined) return <div className="page"><p className="page-sub">Loading Wallboard setup…</p></div>
  if (!draft) return <div className="page"><div className="card" style={{ padding: 18, color: '#8A2A1B' }}>{msg?.text || 'Couldn’t load Wallboard setup.'}</div></div>

  const saved = info?.cfg || null
  const upd = (patch, part) => { setDraft(d => ({ ...d, ...patch })); setDirty(true); setParts(p => new Set([...p, ...(part ? [part] : Object.keys(patch).map(k => PART_OF[k]).filter(Boolean))])) }
  const updList = (key, k, patch, part) => upd({ [key]: draft[key].map(x => (x.key === k ? { ...x, ...patch } : x)) }, part)
  const move = (key) => (i, dlt) => { const a = draft[key].slice(), j = i + dlt; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; upd({ [key]: a }, key === 'tiles' ? 'tiles' : undefined) }
  const setL = (patch) => upd({ leaders: { ...draft.leaders, ...patch } })

  async function save(reset) {
    if (reset && !window.confirm(`Go back to today's Wallboard for ${wsName}? This removes every saved Wallboard setting for this workspace.`)) return
    setBusy(true); setMsg(null)
    const cfg = { ...draft, refresh: Number(draft.refresh) || 20, refresh_tv: Number(draft.refresh_tv) || 10,
      leaders: { ...draft.leaders, top: Number(draft.leaders.top) || 3, min: Number(draft.leaders.min) || 10 } }
    const { error } = await supabase.rpc('wallboard_cfg_save', { p_ws: ws, p_cfg: reset ? null : cfg, p_parts: reset ? null : [...parts] })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setMsg({ kind: 'ok', text: reset ? `Back to today's Wallboard for ${wsName}.` : `Saved for ${wsName}. Open Wallboards pick it up the next time they load.` })
    setTick(t => t + 1)
  }

  return (
    <div className="page" style={{ maxWidth: 1300 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, marginBottom: 14 }}>
        <div>
          <h1 className="page-title" style={{ margin: '0 0 2px' }}>Wallboard</h1>
          <p className="page-sub" style={{ margin: 0 }}>What the Wallboard shows for everyone in the workspace you pick, on screen and on the office TV.</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 13, color: 'var(--ink-soft)', display: 'flex', alignItems: 'center', gap: 6 }}>Workspace
            <select style={{ ...input, height: 44 }} value={id || ''} onChange={e => { if (dirty && !window.confirm('You have changes that are not saved. Leave them?')) return; set(e.target.value) }}>
              <option value="">Opsis CX</option>
              {(list || []).map(p => <option key={p.client_id} value={p.client_id}>{p.name}</option>)}
            </select>
          </label>
          <a className="btn btn-ghost" href={id ? `/opsis-qa?client=${id}#v=wallboard` : "/w/wallboard"} target="_blank" rel="noreferrer" style={{ height: 44, display: 'inline-flex', alignItems: 'center' }}>Preview</a>
          <button type="button" className="btn btn-ghost" disabled={!dirty || busy} onClick={() => { setDraft(merge(saved)); setDirty(false); setParts(new Set()) }}>Discard</button>
          <button type="button" className="btn btn-primary" disabled={!dirty || busy} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      <div className="card" style={{ padding: '12px 16px', marginBottom: 14, background: '#FFF7E6', borderColor: '#F1D9A6', color: '#5C3D00', fontSize: 13.5 }}>
        <b>Nothing changes until you save.</b> Every setting starts at how the Wallboard works today{saved ? '' : `, and ${wsName} has no saved settings yet`}.
        {' '}{wsName}'s Wallboard looks exactly the same unless someone saves a change for {wsName} here. The Supervisor page isn't affected.
        {saved && can.reset && <> <button type="button" className="btn btn-ghost" style={{ marginLeft: 8, minHeight: 32 }} onClick={() => save(true)} disabled={busy}>Back to today's layout</button></>}
      </div>
      {msg && <div className="card" role="status" style={{ padding: '10px 14px', marginBottom: 14, fontWeight: 600, color: msg.kind === 'err' ? '#8A2A1B' : '#14623F' }}>{msg.text}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: 16, alignItems: 'start' }}>
        <section className="card" style={card}>
          <h2 style={h2}>Basics</h2>
          <p className="page-sub" style={sub}>How it opens and refreshes.</p>
          <fieldset disabled={!can.basics} style={FS}><div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <label style={lab}>Page name<input style={input} value={draft.name} placeholder="Wallboard" onChange={e => upd({ name: e.target.value })} /></label>
            <label style={lab}>Opens on<select style={input} value={draft.default_range} onChange={e => upd({ default_range: e.target.value })}>{RANGES.map(r => <option key={r[0]} value={r[0]}>{r[1]}</option>)}</select></label>
            <label style={lab}>Refresh on screen every<select style={input} value={draft.refresh} onChange={e => upd({ refresh: Number(e.target.value) })}>{[10, 20, 30, 60, 120].map(v => <option key={v} value={v}>{v < 60 ? v + ' seconds' : v / 60 + ' minute' + (v > 60 ? 's' : '')}</option>)}</select></label>
            <label style={lab}>Refresh in TV mode every<select style={input} value={draft.refresh_tv} onChange={e => upd({ refresh_tv: Number(e.target.value) })}>{[10, 20, 30, 60].map(v => <option key={v} value={v}>{v < 60 ? v + ' seconds' : '1 minute'}</option>)}</select></label>
          </div></fieldset>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', marginTop: 12 }}>
            <label style={chk}><input type="checkbox" disabled={!can.basics} checked={draft.tv !== false} onChange={e => upd({ tv: e.target.checked })} />TV mode button</label>
            <label style={chk}><input type="checkbox" disabled={!can.switches} checked={!!draft.links} onChange={e => upd({ links: e.target.checked })} />Shareable TV links (no login)</label>
            <label style={chk}><input type="checkbox" disabled={!can.switches} checked={!!draft.monitor} onChange={e => upd({ monitor: e.target.checked })} />Listen / Whisper / Barge on live calls</label>
            <label style={chk}><input type="checkbox" disabled={!can.basics} checked={draft.personal !== false} onChange={e => upd({ personal: e.target.checked })} />People can hide tiles for themselves</label>
          </div>
          <p className="page-sub" style={{ margin: '6px 0 0', fontSize: 12 }}>TV links and Listen / Whisper / Barge show once a line or campaign is on the Advanced engine.</p>
        </section>

        <section className="card" style={card}><fieldset disabled={!can.sections} style={FS}>{!can.sections && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>Sections</h2>
          <p className="page-sub" style={sub}>Turn parts of the Wallboard on or off and change their order. Tiles and Leaderboard sit side by side when they're next to each other.</p>
          {draft.sections.map((s, i) => {
            const d = SECTIONS.find(x => x[0] === s.key)
            return (
              <div key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 0', borderTop: '1px solid var(--line)' }}>
                <Switch on={s.on !== false} onChange={v => updList('sections', s.key, { on: v })} label={(s.on !== false ? 'Hide ' : 'Show ') + d[1]} />
                <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 14 }}>{d[1]}</b><div className="page-sub" style={{ margin: 0, fontSize: 12.5 }}>{d[2]}</div></div>
                <Mover i={i} n={draft.sections.length} onMove={move('sections')} name={d[1]} />
              </div>
            )
          })}
        </fieldset></section>
      </div>

      <section className="card" style={{ ...card, marginTop: 16 }}>
        <h2 style={h2}>Tiles</h2>
        <p className="page-sub" style={sub}>Turn each on or off, rename it, and set when it turns orange or red (leave blank for no color). Order follows the list. Times can be typed as m:ss.</p>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 900, borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr style={{ color: 'var(--ink-soft)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '.05em' }}>
              <th style={th}>Show</th><th style={th}>Tile</th><th style={th}>Group</th><th style={th}>Name on the board</th>
              <th style={{ ...th, color: '#7A4B00' }}>Orange at</th><th style={{ ...th, color: '#8A2A1B' }}>Red at</th><th style={th}>Move</th>
            </tr></thead>
            <tbody>
              {draft.tiles.map((t, i) => {
                const d = TILES.find(x => x[0] === t.key), low = TILE_LOW.includes(t.key), time = TILE_TIME.includes(t.key)
                return (
                  <tr key={t.key} style={{ opacity: t.on !== false ? 1 : .65 }}>
                    <td style={td}><Switch on={t.on !== false} disabled={!can.tiles} onChange={v => updList('tiles', t.key, { on: v }, 'tiles')} label={(t.on !== false ? 'Hide ' : 'Show ') + d[1]} /></td>
                    <td style={td}><b>{d[1]}</b>{d[4] && <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{d[4]}</div>}</td>
                    <td style={{ ...td, color: 'var(--ink-soft)' }}>{d[2]}</td>
                    <td style={td}><input aria-label={'Name for ' + d[1]} style={{ ...input, width: 180 }} value={t.label} placeholder={d[1]} disabled={!can.tiles} onChange={e => updList('tiles', t.key, { label: e.target.value }, 'tiles')} /></td>
                    <td style={td}><input aria-label={d[1] + ' orange at'} style={{ ...input, width: 80 }} value={t.warn} placeholder={time ? 'm:ss' : ''} disabled={!can.alerts} onChange={e => updList('tiles', t.key, { warn: e.target.value }, 'alerts')} /> <span style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{low ? 'or below' : 'or above'}</span></td>
                    <td style={td}><input aria-label={d[1] + ' red at'} style={{ ...input, width: 80 }} value={t.bad} placeholder={time ? 'm:ss' : ''} disabled={!can.alerts} onChange={e => updList('tiles', t.key, { bad: e.target.value }, 'alerts')} /> <span style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{low ? 'or below' : 'or above'}</span></td>
                    <td style={td}><fieldset disabled={!can.tiles} style={FS}><Mover i={i} n={draft.tiles.length} onMove={move('tiles')} name={d[1]} /></fieldset></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: 12, fontSize: 13, fontWeight: 700 }}>Your own numbers</div>
        {(info?.custom || []).length === 0
          ? <p className="page-sub" style={{ margin: '4px 0 0', fontSize: 12.5 }}>None yet for {wsName}. Add one in Admin settings → Client dashboard → "+ Add a number" (built from what the AI tags on calls), then turn it on here.</p>
          : <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', marginTop: 6 }}>
            {info.custom.map(c => (
              <label key={c.key} style={chk}><input type="checkbox" disabled={!can.custom} checked={draft.custom_keys.includes(c.key)}
                onChange={e => upd({ custom_keys: e.target.checked ? [...draft.custom_keys, c.key] : draft.custom_keys.filter(k => k !== c.key) })} />{c.label}</label>
            ))}
          </div>}
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: 16, alignItems: 'start', marginTop: 16 }}>
        <section className="card" style={card}><fieldset disabled={!can.leaders} style={FS}>{!can.leaders && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>Leaderboard</h2>
          <p className="page-sub" style={sub}>Which boards show and how people are ranked.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px' }}>
            {BOARDS_LIST.map(b => <label key={b[0]} style={chk}><input type="checkbox" checked={draft.leaders.boards[b[0]] !== false} onChange={e => setL({ boards: { ...draft.leaders.boards, [b[0]]: e.target.checked } })} />{b[1]}</label>)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, marginTop: 12 }}>
            <label style={lab}>Show the top<select style={input} value={draft.leaders.top} onChange={e => setL({ top: Number(e.target.value) })}>{[3, 5, 10].map(v => <option key={v} value={v}>{v}</option>)}</select></label>
            <label style={lab}>Minimum calls<input style={input} type="number" min="1" value={draft.leaders.min} onChange={e => setL({ min: e.target.value })} /></label>
            <label style={lab}>Names as<select style={input} value={draft.leaders.names} onChange={e => setL({ names: e.target.value })}><option value="short">First L.</option><option value="first">First name</option><option value="full">Full name</option></select></label>
          </div>
          <p className="page-sub" style={{ margin: '6px 0 0', fontSize: 12 }}>Minimum calls applies to Best booking rate and Top QA score.</p>
        </fieldset></section>

        <section className="card" style={card}><fieldset disabled={!can.agents} style={FS}>{!can.agents && <div className="page-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>You can see this but don't have the box to change it.</div>}
          <h2 style={h2}>Agent table &amp; alerts</h2>
          <p className="page-sub" style={sub}>For the Agent table section (turn it on in Sections).</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px' }}>
            {COLS.map(([k, l]) => <label key={k} style={chk}><input type="checkbox" checked={draft.cols[k] !== false} onChange={e => upd({ cols: { ...draft.cols, [k]: e.target.checked } })} />{l}</label>)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, marginTop: 12 }}>
            <label style={lab}>Wrap-up turns red after (seconds)<input style={input} type="number" min="1" value={draft.wrap_secs} placeholder="Location's setting (60)" onChange={e => upd({ wrap_secs: e.target.value })} /></label>
            <label style={lab}>Not ready turns red after (seconds)<input style={input} type="number" min="1" value={draft.notready_secs} placeholder="Off" onChange={e => upd({ notready_secs: e.target.value })} /></label>
          </div>
        </fieldset></section>
      </div>

      {can.history && <section className="card" style={{ ...card, marginTop: 16 }}>
        <h2 style={{ ...h2, fontSize: 15 }}>Change history · {wsName}</h2>
        {(info?.history || []).length === 0 ? <p className="page-sub" style={{ margin: 0, fontSize: 13 }}>No changes yet. Every save is logged here with who made it.</p>
          : info.history.map((h, i) => <div key={i} style={{ fontSize: 13, padding: '6px 0', borderTop: i ? '1px solid var(--line)' : 0 }}><b>{h.by}</b> · {h.action === 'save' ? 'saved settings' : h.action} · {new Date(h.at).toLocaleString()}</div>)}
      </section>}
    </div>
  )
}
