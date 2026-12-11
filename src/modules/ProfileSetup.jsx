import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { hasPerm, usingNewPermissions } from '../lib/permissions'
import { useAuth } from '../lib/auth'
import { loadProfileSetup } from '../lib/profileSetup'

// ============================================================
// PROFILE SETUP (Admin settings → Configuration → Profiles), Brittney 12/7.
// Profiles look the same until something changes here. Server: profile_settings / profile_settings_save(p_cfg, p_parts),
// parts 'sections' | 'fields' | 'gtky' | 'checklist' (checklist + personal touches) | 'directory', each its own box.
// Enforced by profile_page_data (hidden fields), gtky_card (private answers), the profiles guard (who may change what),
// directory_people (the Directory). The stand-alone Get to Know You tab is hidden (not deleted).
// ============================================================

const SECTIONS = [
  ['checklist', 'Complete your profile', 'The checklist new people see on their own profile'],
  ['week', 'My Week', 'Hours, shifts and the week at a glance'],
  ['meetings', 'My Meetings', 'Today’s meetings on their own profile'],
  ['walk', 'Walk reminder', 'The daily “take a walk” nudge'],
  ['performance', 'Performance', 'Scorecard tier (agents)'],
  ['certs', 'Certifications', 'Passed and to-do certifications'],
  ['about', 'About', 'Contact info, team, manager, start date'],
  ['gtky', 'Get to Know Me', 'Favorites, sizes, birthday and fun facts'],
  ['tokens', 'Tokens', 'Token balance and recent activity'],
  ['anniversary', 'Work anniversary', 'Years with the company (in About)'],
  ['side_cards', 'Team spotlight and inspiration', 'The cards down the right side'],
  ['side_help', 'Need help', 'Help links on the right side'],
  ['side_turri', 'Ask Turri', 'The Ask Turri box on the right side'],
]
const FIELDS = [['email', 'Email'], ['phone', 'Phone'], ['pronouns', 'Pronouns'], ['languages', 'Languages'], ['job_title', 'Job title'],
  ['team', 'Team'], ['manager', 'Manager'], ['start_date', 'Start date'], ['timezone', 'Time zone']]
const SEE = [['everyone', 'Everyone'], ['managers', 'Managers and the person'], ['self', 'Only the person']]
const EDIT = [['self', 'The person'], ['managers', 'Managers'], ['both', 'Both']]
const CARD = [['photo', 'Photo'], ['job_title', 'Job title'], ['team', 'Team'], ['languages', 'Languages'], ['status', 'Status'], ['pronouns', 'Pronouns'], ['scorecard', 'Scorecard link (on their card)']]
const PART_LABEL = { sections: 'Profile sections', fields: 'About fields', gtky: 'Get to Know You questions', checklist: 'Checklist and personal touches', directory: 'Directory', availability: 'Availability' }
const box = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const sel = { height: 36, border: '1px solid var(--line)', borderRadius: 8, padding: '0 8px', font: 'inherit', fontSize: 13, background: 'var(--surface)', color: 'var(--ink)', width: '100%' }
const opt = { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: '20px 1fr', gap: 10, alignItems: 'start', cursor: 'pointer' }
const th = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)', textAlign: 'left', padding: '8px 10px', background: 'var(--canvas)' }
const td = { padding: '6px 10px', borderTop: '1px solid var(--line)', fontSize: 13.5, verticalAlign: 'middle' }
const clone = (x) => JSON.parse(JSON.stringify(x))

export default function ProfileSetup() {
  const { isAdmin } = useAuth()
  const can = (k) => usingNewPermissions() ? hasPerm(k) : !!isAdmin
  const parts = { sections: can('profile.setup_sections'), fields: can('profile.setup_fields'), gtky: can('profile.setup_gtky'), checklist: can('profile.setup_checklist'), directory: can('profile.setup_directory'), availability: can('profile.setup_availability'), history: can('profile.setup_history') }
  const [saved, setSaved] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [hist, setHist] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [tags, setTags] = useState([])

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('profile_settings_get')
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(clone(data))
  }, [])
  useEffect(() => { load(); supabase.from('account_tags').select('id, name').is('archived_at', null).order('sort').then(({ data }) => setTags(data || [])) }, [load])

  if (!cfg) return <div className="page-sub" style={{ padding: 24 }}>{msg?.text || 'Loading…'}</div>

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const changed = (part) => part === 'checklist' ? !same(cfg.checklist, saved.checklist) || !same(cfg.touches, saved.touches) : !same(cfg[part], saved[part])
  const dirtyParts = ['sections', 'fields', 'gtky', 'checklist', 'directory', 'availability'].filter(changed)
  const save = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('profile_settings_save', { p_cfg: cfg, p_parts: dirtyParts })
    setBusy(false)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setSaved(data); setCfg(clone(data)); loadProfileSetup(true)
    setMsg({ kind: 'ok', text: 'Saved. People see the change the next time they open a profile.' })
    if (hist) loadHist()
  }
  const loadHist = async () => {
    const { data } = await supabase.from('profile_settings_history').select('*').order('changed_at', { ascending: false }).limit(25)
    setHist(data || [])
  }
  const set = (path, v) => setCfg(c => { const n = clone(c); let o = n; for (let i = 0; i < path.length - 1; i++) { o[path[i]] = o[path[i]] ?? {}; o = o[path[i]] } o[path[path.length - 1]] = v; return n })
  const fs = (on) => ({ border: 0, padding: 0, margin: 0, minWidth: 0, opacity: on ? 1 : .7 })
  const viewOnly = (on, b) => !on && <div className="page-sub" style={{ fontSize: 12.5 }}>View only — you don’t have the “{b}” box.</div>
  const qs = cfg.gtky?.questions || []
  const setQ = (i, k, v) => set(['gtky', 'questions'], qs.map((q, j) => j === i ? { ...q, [k]: v } : q))
  const moveQ = (i, d) => { const a = [...qs]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set(['gtky', 'questions'], a) }
  const addQ = () => set(['gtky', 'questions'], [...qs, { key: 'c_' + Math.random().toString(36).slice(2, 9), label: '', show: true, see: 'everyone' }])
  const removeQ = (i) => { if (window.confirm('Remove this question? Answers people already gave are kept and come back if you add it again.')) set(['gtky', 'questions'], qs.filter((_, j) => j !== i)) }
  const dir = cfg.directory || {}
  const av = cfg.availability || {}

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div><div className="page-sub" style={{ fontSize: 12.5 }}>Admin settings › Configuration</div><h1 style={{ margin: '2px 0 0', fontSize: 24 }}>Profiles</h1></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {parts.history && <button className="btn btn-ghost" onClick={() => hist ? setHist(null) : loadHist()}>{hist ? 'Hide history' : 'History'}</button>}
          {dirtyParts.length > 0 && <button className="btn btn-ghost" onClick={() => setCfg(clone(saved))}>Discard</button>}
          <button className="btn btn-primary" disabled={busy || !dirtyParts.length} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <div style={{ background: 'var(--accent-bg, rgba(0,119,182,.08))', border: '1px solid var(--line)', borderRadius: 10, padding: '11px 15px', fontSize: 13.5, lineHeight: 1.5 }}>
        Everyone’s profile stays the way it looks today until you change something here. The separate <b>Get to Know You</b> tab is hidden from the menu, since the card lives on each profile; people browse everyone in the <a href="/directory">Directory</a> (profile menu).
      </div>
      {msg && <div className="rm-msg" style={{ margin: 0, background: msg.kind === 'ok' ? '#ECFDF5' : '#FEF2F2', color: msg.kind === 'ok' ? '#065F46' : '#991B1B' }}>{msg.text}</div>}
      {hist && (
        <div style={{ ...box, padding: 16, fontSize: 12.5 }} className="page-sub">
          <b style={{ color: 'var(--ink)' }}>Recent changes</b>
          {hist.length === 0 && <div>No changes yet.</div>}
          {hist.map(h => <div key={h.id}>{new Date(h.changed_at).toLocaleString()} · {PART_LABEL[h.part] || h.part} changed</div>)}
        </div>
      )}

      <fieldset disabled={!parts.sections} style={fs(parts.sections)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Profile sections</h2>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Which parts show on a profile. Turning one off hides it on everyone’s profile.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            {SECTIONS.map(([k, name, what]) => (
              <label key={k} style={opt}><input type="checkbox" checked={cfg.sections?.[k] !== false} onChange={e => set(['sections', k], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span><b style={{ fontSize: 13.5 }}>{name}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{what}</span></span></label>
            ))}
          </div>
          {viewOnly(parts.sections, 'Turn profile sections on or off')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.fields} style={fs(parts.fields)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>About fields</h2>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Which fields show in About, who can see them and who fills them in. People always see their own. Changing someone else’s still needs the matching box.</div>
          <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
              <thead><tr><th style={th}>Show</th><th style={th}>Field</th><th style={th}>Who can see it</th><th style={th}>Who fills it in</th><th style={th}>Required</th></tr></thead>
              <tbody>{FIELDS.map(([k, name]) => { const f = cfg.fields?.[k] || {}; return (
                <tr key={k}>
                  <td style={td}><input type="checkbox" aria-label={`Show ${name}`} checked={f.show !== false} onChange={e => set(['fields', k, 'show'], e.target.checked)} style={{ width: 17, height: 17 }} /></td>
                  <td style={td}>{name}</td>
                  <td style={td}><select style={sel} aria-label={`Who can see ${name}`} value={f.see || 'everyone'} onChange={e => set(['fields', k, 'see'], e.target.value)}>{SEE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
                  <td style={td}>{k === 'email' ? <span className="page-sub" style={{ margin: 0 }}>Set by the company</span>
                    : <select style={sel} aria-label={`Who fills in ${name}`} value={f.edit || 'self'} onChange={e => set(['fields', k, 'edit'], e.target.value)}>{EDIT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</td>
                  <td style={td}>{k === 'email' ? null : <input type="checkbox" aria-label={`${name} required`} checked={!!f.req} onChange={e => set(['fields', k, 'req'], e.target.checked)} style={{ width: 17, height: 17 }} />}</td>
                </tr>) })}</tbody>
            </table>
          </div>
          <div className="page-sub" style={{ fontSize: 12.5 }}>Required fields go on the “Complete your profile” checklist. Time zone is changed in Settings.</div>
          {viewOnly(parts.fields, 'Change About fields')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.gtky} style={fs(parts.gtky)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div><h2 style={{ margin: 0, fontSize: 17 }}>Get to Know You card</h2><div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>The questions on everyone’s card. Rename, hide, reorder or add your own.</div></div>
            <button className="btn btn-ghost" onClick={addQ}>+ Add a question</button>
          </div>
          <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 600 }}>
              <thead><tr><th style={th}>Show</th><th style={th}>Question</th><th style={th}>Who can see the answer</th><th style={th}>Order</th><th style={th}></th></tr></thead>
              <tbody>{qs.map((q, i) => (
                <tr key={q.key}>
                  <td style={td}><input type="checkbox" aria-label="Show question" checked={q.show !== false} onChange={e => setQ(i, 'show', e.target.checked)} style={{ width: 17, height: 17 }} /></td>
                  <td style={td}><input style={sel} aria-label="Question" value={q.label} placeholder="Your question" maxLength={60} onChange={e => setQ(i, 'label', e.target.value)} /></td>
                  <td style={td}><select style={sel} aria-label="Who can see the answer" value={q.see || 'everyone'} onChange={e => setQ(i, 'see', e.target.value)}><option value="everyone">Everyone</option><option value="managers">Managers and the person</option></select></td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button className="btn btn-ghost" style={{ padding: '2px 8px' }} aria-label="Move up" onClick={() => moveQ(i, -1)} disabled={i === 0}>↑</button>
                    <button className="btn btn-ghost" style={{ padding: '2px 8px' }} aria-label="Move down" onClick={() => moveQ(i, 1)} disabled={i === qs.length - 1}>↓</button>
                  </td>
                  <td style={td}>{q.key.startsWith('c_') && <button className="btn btn-ghost" style={{ padding: '2px 8px', color: 'var(--failed)' }} onClick={() => removeQ(i)}>Remove</button>}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <label style={{ ...opt, maxWidth: 560 }}><input type="checkbox" checked={cfg.gtky?.birthday_shoutouts !== false} onChange={e => set(['gtky', 'birthday_shoutouts'], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
            <span><b style={{ fontSize: 13.5 }}>Birthday shoutouts</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Show the 🎂 birthday celebration in Chat on people’s birthdays</span></span></label>
          {viewOnly(parts.gtky, 'Change the Get to Know You questions')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.checklist} style={fs(parts.checklist)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>“Complete your profile” checklist</h2>
          <div className="page-sub" style={{ fontSize: 12.5 }}>What new people are asked to finish. Fields marked Required above are always on it.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
            {[['show', 'Show the checklist at all'], ['photo', 'Add a photo'], ['gtky', 'Fill out the Get to Know You card']].map(([k, l]) => (
              <label key={k} style={opt}><input type="checkbox" checked={cfg.checklist?.[k] !== false} onChange={e => set(['checklist', k], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} /><b style={{ fontSize: 13.5 }}>{l}</b></label>
            ))}
          </div>
          <h2 style={{ margin: '8px 0 0', fontSize: 17 }}>Personal touches</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            {[['photo', 'Profile photos', 'People upload their own picture'], ['header_bg', 'Header background', 'People pick a color or image for the top of their profile'], ['status', 'Status', 'An emoji and short status next to their name']].map(([k, n, w]) => (
              <label key={k} style={opt}><input type="checkbox" checked={cfg.touches?.[k] !== false} onChange={e => set(['touches', k], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
                <span><b style={{ fontSize: 13.5 }}>{n}</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>{w}</span></span></label>
            ))}
          </div>
          {viewOnly(parts.checklist, 'Change the checklist and personal touches')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.directory} style={fs(parts.directory)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 420px' }}><h2 style={{ margin: 0, fontSize: 17 }}>Directory</h2><div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>A page in the profile menu where people browse everyone and open their profiles.</div></div>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={dir.on !== false} onChange={e => set(['directory', 'on'], e.target.checked)} style={{ width: 20, height: 20 }} /> {dir.on !== false ? 'On' : 'Off'}
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>Who shows up
              <select style={{ ...sel, height: 40 }} value={dir.who || 'internal'} onChange={e => set(['directory', 'who'], e.target.value)}>
                <option value="internal">Everyone internal (staff and agents)</option><option value="tag_internal">Only people tagged Internal</option><option value="tags">Only the tags I pick</option>
              </select>
            </label>
          </div>
          {dir.who === 'tags' && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {tags.map(t => { const on = (dir.tags || []).includes(t.id); return (
              <label key={t.id} style={{ ...opt, gridTemplateColumns: '18px auto', padding: '6px 10px' }}><input type="checkbox" checked={on} onChange={() => set(['directory', 'tags'], on ? dir.tags.filter(x => x !== t.id) : [...(dir.tags || []), t.id])} /><span>{t.name}</span></label>) })}
          </div>}
          <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-soft)' }}>Shown on each card</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 }}>
            {CARD.map(([k, l]) => (
              <label key={k} style={opt}><input type="checkbox" checked={k === 'pronouns' ? dir.card?.[k] === true : dir.card?.[k] !== false} onChange={e => set(['directory', 'card', k], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} /><b style={{ fontSize: 13.5 }}>{l}</b></label>
            ))}
          </div>
          <div className="page-sub" style={{ fontSize: 12.5 }}>A field only shows here if its “Who can see it” above allows the person looking. Who can open the Directory, filter it and see each tab of a person’s card are boxes in Access &amp; Permissions → Directory (agents don’t get it).</div>
          {viewOnly(parts.directory, 'Change the Directory')}
        </div>
      </fieldset>

      <fieldset disabled={!parts.availability} style={fs(parts.availability)}>
        <div style={{ ...box, padding: 18, display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 420px' }}><h2 style={{ margin: 0, fontSize: 17 }}>Availability</h2><div className="page-sub" style={{ fontSize: 12.5, marginTop: 4 }}>People’s usual weekly hours, on their profile and in the Directory. Everyone starts blank.</div></div>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={av.on !== false} onChange={e => set(['availability', 'on'], e.target.checked)} style={{ width: 20, height: 20 }} /> {av.on !== false ? 'On' : 'Off'}
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>Who fills it in
              <select style={{ ...sel, height: 40 }} value={av.edit || 'self'} onChange={e => set(['availability', 'edit'], e.target.value)}>
                <option value="self">The person</option><option value="managers">Managers</option><option value="both">Both</option>
              </select>
            </label>
            <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600 }}>Who can see it
              <select style={{ ...sel, height: 40 }} value={av.see || 'directory'} onChange={e => set(['availability', 'see'], e.target.value)}>
                <option value="directory">Everyone with the Directory’s Availability box</option><option value="managers">Managers and the person</option>
              </select>
            </label>
          </div>
          <label style={{ ...opt, maxWidth: 560 }}><input type="checkbox" checked={!!av.checklist} onChange={e => set(['availability', 'checklist'], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} /><b style={{ fontSize: 13.5 }}>Put it on the “Complete your profile” checklist</b></label>
          <label style={{ ...opt, maxWidth: 560 }}><input type="checkbox" checked={av.show_now !== false} onChange={e => set(['availability', 'show_now'], e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
            <span><b style={{ fontSize: 13.5 }}>Show “Available now / Back at…” in the Directory</b><br /><span className="page-sub" style={{ fontSize: 12.5 }}>Worked out from their hours and time zone</span></span></label>
          {viewOnly(parts.availability, 'Change availability settings')}
        </div>
      </fieldset>
    </div>
  )
}
