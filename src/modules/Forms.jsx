import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/permissions'

// ============================================================
// POLLS, SURVEYS & FORMS (2026-12-03)
//
// One builder for three kinds: a poll (usually one question, live results),
// a survey (several questions, often anonymous) and a form (named answers
// people submit, e.g. the team cookbook). Everything is editable and any one
// can be duplicated or saved as a template for the next situation.
//
// Routes:  /forms            → inbox (to answer) + manage list + templates
//          /forms/new?kind=  → builder for a new one (?template=<key|id>)
//          /forms/:id        → answer page
//          /forms/:id/edit   → builder
//          /forms/:id/results→ results (summary or recipe-style gallery)
//          /f/:token         → public link, no login (rendered outside the app shell)
//
// Security lives in the database (forms_polls_surveys_v1):
//  • only staff can create; only the creator, listed co-editors and admins manage
//  • answers are written ONLY by form_submit / form_public_submit
//  • anonymous answers are stored with no profile and only the day, never the time
// ============================================================

const TYPES = [
  ['single', 'Multiple choice'], ['multi', 'Checkboxes'], ['dropdown', 'Dropdown'], ['yesno', 'Yes / No'],
  ['rating', 'Rating 1–5'], ['nps', '0–10 score'], ['short', 'Short answer'], ['long', 'Paragraph'],
  ['list', 'List (one item per line)'], ['photo', 'Photo upload'], ['date', 'Date'], ['number', 'Number'],
]
const TYPE_LABEL = Object.fromEntries(TYPES)
const CHOICE_TYPES = ['single', 'multi', 'dropdown']
const KIND_LABEL = { poll: 'Poll', survey: 'Survey', form: 'Form' }
const ROLE_OPTS = [['agent', 'Agents'], ['asc', 'ASC'], ['support', 'Support'], ['certification', 'Certification'], ['quality', 'Quality'], ['marketing', 'Marketing'], ['sales', 'Sales'], ['admin', 'Admin']]

const qid = () => 'q' + Math.random().toString(36).slice(2, 9)
const Q = (type, text, extra = {}) => ({ id: qid(), type, text, required: false, options: CHOICE_TYPES.includes(type) ? ['Choice 1', 'Choice 2'] : [], ...extra })

// Built-in starting points. Each opens in the builder fully editable.
const TEMPLATES = [
  { key: 'cookbook', kind: 'form', name: 'Team cookbook', desc: 'Recipes with photo, ingredients and steps — exports as a cookbook PDF',
    build: () => ({ title: 'Opsis CX Team Cookbook', intro: 'Share a favorite recipe! Add a photo if you have one — every recipe will be credited to you in the cookbook.',
      anonymous: false, allow_edit: true, results_view: 'gallery', audience: { everyone: true }, questions: [
        Q('short', 'Recipe name', { required: true }),
        Q('single', 'Category', { required: true, options: ['Appetizer', 'Main dish', 'Side', 'Dessert', 'Drink', 'Breakfast', 'Other'] }),
        Q('short', 'Servings'), Q('short', 'Prep + cook time'),
        Q('list', 'Ingredients', { required: true, help: 'One ingredient per line, e.g. “2 cups flour”' }),
        Q('list', 'Steps', { required: true, help: 'One step per line, in order' }),
        Q('photo', 'Photo of the dish'),
        Q('long', 'The story behind it', { help: 'Who taught you, when you make it, why you love it' }),
      ] }) },
  { key: 'poll', kind: 'poll', name: 'Quick team poll', desc: 'One question, live results',
    build: () => ({ title: 'Quick poll', show_results: true, questions: [Q('single', 'Your question here', { required: true, options: ['Option A', 'Option B', 'Option C'] })] }) },
  { key: 'pulse', kind: 'survey', name: 'Monthly agent pulse', desc: 'Anonymous check-in on intervals, support and coaching',
    build: () => ({ title: 'Agent pulse', intro: 'Two minutes, no names attached. Your answers can’t be traced back to you.', anonymous: true, audience: { roles: ['agent'] }, questions: [
      Q('single', 'Do your intervals fit your life right now?', { required: true, options: ['Yes', 'Mostly', 'No'] }),
      Q('rating', 'How supported do you feel by the Opsis CX Support team?', { required: true }),
      Q('nps', 'How likely are you to recommend working at Opsis CX to a friend?'),
      Q('long', 'What would make coaching more useful?'),
    ] }) },
  { key: 'training', kind: 'survey', name: 'Training feedback', desc: 'After a course, certification or session',
    build: () => ({ title: 'Training feedback', questions: [
      Q('short', 'Which training was this?', { required: true }),
      Q('rating', 'How useful was it?', { required: true }),
      Q('yesno', 'Do you feel ready to use it on calls?', { required: true }),
      Q('long', 'What should we add or change?'),
    ] }) },
  { key: 'interval', kind: 'poll', name: 'Interval preference', desc: 'Let agents pick the blocks they want',
    build: () => ({ title: 'Interval preference', show_results: true, audience: { roles: ['agent'] }, questions: [Q('multi', 'Which interval blocks do you want?', { required: true, options: ['Mornings', 'Afternoons', 'Evenings', 'Weekends'] })] }) },
  { key: 'rsvp', kind: 'form', name: 'Event RSVP', desc: 'Who’s coming, guests, food needs',
    build: () => ({ title: 'Event RSVP', allow_edit: true, questions: [
      Q('yesno', 'Will you be there?', { required: true }),
      Q('number', 'How many guests are you bringing?'),
      Q('short', 'Any food needs we should plan for?'),
    ] }) },
]

// ---------- small shared bits ----------
const Info = ({ text }) => (
  <span title={text} aria-label={text} tabIndex={0}
    style={{ display: 'inline-grid', placeItems: 'center', width: 15, height: 15, borderRadius: '50%', border: '1px solid var(--sidebar-soft, #7f9299)', fontSize: 10, fontWeight: 400, marginLeft: 5, cursor: 'help', verticalAlign: 'middle', color: 'var(--ink-soft)' }}>i</span>
)
const box = { width: '100%', boxSizing: 'border-box', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--ink)', fontSize: 14 }
const lbl = { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-soft)', marginBottom: 4 }
const Badge = ({ status }) => {
  const m = { live: ['#e7f5ec', '#1f6b42', 'Live'], scheduled: ['#e5f1f8', '#0b5a87', 'Scheduled'], draft: ['#eef2f3', '#3e5a63', 'Draft'], closed: ['#eef2f3', '#3e5a63', 'Closed'], template: ['#fff4e0', '#8a5300', 'Template'] }[status] || ['#eef2f3', '#3e5a63', status]
  return <span style={{ background: m[0], color: m[1], padding: '3px 10px', borderRadius: 12, fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap' }}>{m[2]}</span>
}
const fmtDate = (d) => d ? new Date(d).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
const toLocalInput = (d) => { if (!d) return ''; const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16) }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

function useIsManager() {
  const { appRole, isAdmin } = useAuth()
  return isAdmin || can(appRole, 'forms.manage')
}

// Is this question visible given the answers so far? (simple "only show if Qx = value")
function visible(q, answers) {
  const c = q.show_if
  if (!c || !c.q) return true
  const v = answers[c.q]
  return Array.isArray(v) ? v.includes(c.equals) : v === c.equals
}

// ============================================================
// HOME — inbox + manage + templates
// ============================================================
export function FormsHome() {
  const { user } = useAuth()
  const isMgr = useIsManager()
  const nav = useNavigate()
  const [mine, setMine] = useState(null)
  const [managed, setManaged] = useState(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!user?.id) return
    let on = true
    supabase.from('form_recipients').select('form_id, responded, sent_at, forms(id, kind, title, status, closes_at, anonymous)')
      .eq('profile_id', user.id).order('sent_at', { ascending: false })
      .then(({ data, error }) => { if (!on) return; if (error) setErr(error.message); setMine((data || []).filter((r) => r.forms && r.forms.status !== 'draft')) })
    if (isMgr) {
      supabase.from('forms').select('id, kind, title, status, is_template, anonymous, created_by, updated_at, opens_at, closes_at, form_recipients(count), form_responses(count)')
        .order('updated_at', { ascending: false })
        .then(({ data, error }) => { if (!on) return; if (error) setErr(error.message); setManaged(data || []) })
    }
    return () => { on = false }
  }, [user?.id, isMgr])

  const todo = (mine || []).filter((r) => !r.responded && r.forms.status === 'live')
  const done = (mine || []).filter((r) => r.responded || r.forms.status !== 'live')
  const myTemplates = (managed || []).filter((f) => f.is_template)
  const list = (managed || []).filter((f) => !f.is_template)

  async function duplicate(id) {
    const { data: f, error } = await supabase.from('forms').select('*').eq('id', id).single()
    if (error) { setErr(error.message); return }
    const copy = { kind: f.kind, title: (f.is_template ? f.title : f.title + ' (copy)'), intro: f.intro, questions: f.questions, audience: f.audience,
      anonymous: f.anonymous, public_link: f.public_link, show_results: f.show_results, allow_edit: f.allow_edit, results_view: f.results_view, chat_channel_id: f.chat_channel_id }
    const { data, error: e2 } = await supabase.from('forms').insert(copy).select('id').single()
    if (e2) { setErr(e2.message); return }
    nav(`/forms/${data.id}/edit`)
  }

  return (
    <div className="page" style={{ maxWidth: 1120 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 18 }}>
        <div>
          <h1 className="page-title">Polls & Surveys</h1>
          <p className="page-sub">{isMgr ? 'Build once, reuse anywhere — duplicate any poll, survey or form and change it for the next situation.' : 'Polls, surveys and forms sent to you.'}</p>
        </div>
        {isMgr && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-ghost" onClick={() => nav('/forms/new?kind=poll')}>+ New poll</button>
            <button className="btn btn-ghost" onClick={() => nav('/forms/new?kind=form')}>+ New form</button>
            <button className="btn btn-cta" onClick={() => nav('/forms/new?kind=survey')}>+ New survey</button>
          </div>
        )}
      </div>
      {err && <div className="card" style={{ borderColor: 'var(--failed)', color: 'var(--failed)', marginBottom: 14 }}>{err}</div>}

      <section className="card" style={{ marginBottom: 18 }}>
        <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>Waiting for your answer <Info text="Live polls, surveys and forms sent to you that you haven't answered yet" /></h2>
        {mine === null ? <p className="page-sub">Loading…</p>
          : todo.length === 0 ? <p className="page-sub" style={{ margin: 0 }}>You’re all caught up.</p>
            : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
              {todo.map((r) => (
                <button key={r.form_id} onClick={() => nav(`/forms/${r.form_id}`)} style={{ textAlign: 'left', background: 'var(--accent-bg)', border: '1px solid var(--line)', borderRadius: 10, padding: 12, cursor: 'pointer', color: 'var(--ink)' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '.05em' }}>{KIND_LABEL[r.forms.kind]}{r.forms.closes_at ? ' · closes ' + fmtDate(r.forms.closes_at) : ''}</div>
                  <div style={{ fontWeight: 600, marginTop: 3 }}>{r.forms.title}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--accent)', marginTop: 6, fontWeight: 600 }}>Answer now →</div>
                </button>))}
            </div>}
        {done.length > 0 && (
          <details style={{ marginTop: 12 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--ink-soft)' }}>Answered or closed ({done.length})</summary>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13.5 }}>
              {done.map((r) => <li key={r.form_id}><a href={`/forms/${r.form_id}`} onClick={(e) => { e.preventDefault(); nav(`/forms/${r.form_id}`) }} style={{ color: 'var(--accent)' }}>{r.forms.title}</a> {r.responded ? '— answered' : '— closed'}</li>)}
            </ul>
          </details>
        )}
      </section>

      {isMgr && <>
        <section className="card" style={{ marginBottom: 18 }}>
          <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>Start from a template</h2>
          <p className="page-sub" style={{ margin: '0 0 12px' }}>Each one opens in the builder fully editable — change any question, answer, audience or date.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
            {TEMPLATES.map((t) => (
              <button key={t.key} onClick={() => nav(`/forms/new?template=${t.key}`)} style={{ textAlign: 'left', background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 10, padding: 12, cursor: 'pointer', color: 'var(--ink)', minHeight: 44 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '.05em' }}>{KIND_LABEL[t.kind]}</div>
                <div style={{ fontWeight: 600, fontSize: 14, margin: '3px 0' }}>{t.name}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{t.desc}</div>
              </button>))}
            {myTemplates.map((t) => (
              <button key={t.id} onClick={() => duplicate(t.id)} style={{ textAlign: 'left', background: 'var(--canvas)', border: '1px dashed var(--accent)', borderRadius: 10, padding: 12, cursor: 'pointer', color: 'var(--ink)', minHeight: 44 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#8a5300', textTransform: 'uppercase', letterSpacing: '.05em' }}>Saved template · {KIND_LABEL[t.kind]}</div>
                <div style={{ fontWeight: 600, fontSize: 14, margin: '3px 0' }}>{t.title}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Makes an editable copy</div>
              </button>))}
          </div>
        </section>

        <section className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, minWidth: 760 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--ink-soft)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '.04em' }}>
                <th style={{ padding: '12px 16px' }}>Name</th><th style={{ padding: 12 }}>Type</th><th style={{ padding: 12 }}>Status</th>
                <th style={{ padding: 12 }}>Response rate <Info text="Answers received ÷ people it was sent to. Public-link answers count as answers but not as people sent to." /></th>
                <th style={{ padding: 12 }}>Last edited</th><th style={{ padding: '12px 16px' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {managed === null && <tr><td colSpan={6} style={{ padding: 16 }} className="page-sub">Loading…</td></tr>}
              {managed && list.length === 0 && <tr><td colSpan={6} style={{ padding: 16 }} className="page-sub">Nothing yet — start from a template above.</td></tr>}
              {list.map((f) => {
                const sent = f.form_recipients?.[0]?.count || 0, got = f.form_responses?.[0]?.count || 0
                return (
                  <tr key={f.id} style={{ borderTop: '1px solid var(--line-soft)' }}>
                    <td style={{ padding: '12px 16px', fontWeight: 600 }}>{f.title}{f.anonymous && <div style={{ fontWeight: 400, fontSize: 12, color: 'var(--ink-soft)' }}>Anonymous</div>}</td>
                    <td style={{ padding: 12 }}>{KIND_LABEL[f.kind]}</td>
                    <td style={{ padding: 12 }}><Badge status={f.status} />{f.status === 'scheduled' && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 3 }}>{fmtDate(f.opens_at)}</div>}</td>
                    <td style={{ padding: 12 }}>{sent ? `${Math.round(got / sent * 100)}% (${got}/${sent})` : got ? `${got} answers` : '—'}</td>
                    <td style={{ padding: 12, color: 'var(--ink-soft)' }}>{fmtDate(f.updated_at)}</td>
                    <td style={{ padding: '8px 16px', whiteSpace: 'nowrap' }}>
                      {[['Edit', () => nav(`/forms/${f.id}/edit`)], ['Results', () => nav(`/forms/${f.id}/results`)], ['Duplicate', () => duplicate(f.id)]].map(([l, fn]) =>
                        <button key={l} onClick={fn} style={{ border: 0, background: 'none', color: 'var(--accent)', fontWeight: 600, padding: '8px 6px', cursor: 'pointer' }}>{l}</button>)}
                    </td>
                  </tr>)
              })}
            </tbody>
          </table>
        </section>
      </>}
    </div>
  )
}

// ============================================================
// BUILDER
// ============================================================
function QuestionEditor({ q, idx, total, all, onChange, onMove, onDelete, onDuplicate, open, onOpen }) {
  const set = (patch) => onChange({ ...q, ...patch })
  const earlier = all.slice(0, idx).filter((x) => CHOICE_TYPES.includes(x.type) || x.type === 'yesno')
  const condQ = earlier.find((x) => x.id === q.show_if?.q)
  const condOpts = condQ ? (condQ.type === 'yesno' ? ['Yes', 'No'] : condQ.options) : []
  return (
    <div className="card" style={{ padding: '14px 16px', border: open ? '2px solid var(--accent)' : undefined }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button onClick={onOpen} style={{ flex: 1, display: 'flex', justifyContent: 'space-between', gap: 10, border: 0, background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', color: 'var(--ink)', minHeight: 32, alignItems: 'center' }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{idx + 1}. {q.text || 'Untitled question'}{q.required && <span style={{ color: 'var(--failed)' }}> *</span>}</span>
          <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600, whiteSpace: 'nowrap' }}>{TYPE_LABEL[q.type]}</span>
        </button>
        <button aria-label="Move up" disabled={idx === 0} onClick={() => onMove(-1)} className="btn btn-ghost" style={{ padding: '4px 9px' }}>↑</button>
        <button aria-label="Move down" disabled={idx === total - 1} onClick={() => onMove(1)} className="btn btn-ghost" style={{ padding: '4px 9px' }}>↓</button>
      </div>
      {open && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label><span style={lbl}>Question</span><input style={box} value={q.text} onChange={(e) => set({ text: e.target.value })} /></label>
          <label><span style={lbl}>Helper text (optional)</span><input style={box} value={q.help || ''} onChange={(e) => set({ help: e.target.value })} placeholder="Shown under the question" /></label>
          <div>
            <span style={lbl}>Answer type</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {TYPES.map(([k, l]) => (
                <button key={k} onClick={() => set({ type: k, options: CHOICE_TYPES.includes(k) ? (q.options?.length ? q.options : ['Choice 1', 'Choice 2']) : q.options })}
                  style={{ minHeight: 34, padding: '0 12px', borderRadius: 17, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', ...(k === q.type ? { background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' } : { background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--line)' }) }}>{l}</button>))}
            </div>
          </div>
          {CHOICE_TYPES.includes(q.type) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={lbl}>Choices</span>
              {q.options.map((o, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ width: 14, height: 14, border: '2px solid var(--sidebar-soft)', borderRadius: q.type === 'multi' ? 3 : '50%', flex: 'none' }} />
                  <input style={{ ...box, flex: 1 }} aria-label={`Choice ${i + 1}`} value={o} onChange={(e) => { const opts = [...q.options]; opts[i] = e.target.value; set({ options: opts }) }} />
                  <button aria-label="Remove choice" onClick={() => set({ options: q.options.filter((_, j) => j !== i) })} disabled={q.options.length <= 1} style={{ border: 0, background: 'none', color: 'var(--failed)', fontSize: 20, width: 36, height: 36, cursor: 'pointer' }}>×</button>
                </div>))}
              <button onClick={() => set({ options: [...q.options, `Choice ${q.options.length + 1}`] })} style={{ alignSelf: 'flex-start', border: '1px dashed var(--accent)', background: 'var(--surface)', color: 'var(--accent)', borderRadius: 8, padding: '7px 12px', fontWeight: 600, cursor: 'pointer' }}>+ Add choice</button>
            </div>)}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 13, borderTop: '1px solid var(--line-soft)', paddingTop: 10, alignItems: 'center' }}>
            <label><input type="checkbox" checked={!!q.required} onChange={(e) => set({ required: e.target.checked })} /> Required</label>
            {CHOICE_TYPES.includes(q.type) && <label><input type="checkbox" checked={!!q.allow_other} onChange={(e) => set({ allow_other: e.target.checked })} /> Add an “Other” box</label>}
            {earlier.length > 0 && (
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                Only show if
                <select style={{ ...box, width: 'auto', padding: '5px 8px' }} value={q.show_if?.q || ''} onChange={(e) => set({ show_if: e.target.value ? { q: e.target.value, equals: '' } : null })}>
                  <option value="">(always show)</option>
                  {earlier.map((x) => <option key={x.id} value={x.id}>Q{all.indexOf(x) + 1}. {x.text.slice(0, 40)}</option>)}
                </select>
                {condQ && <>= <select style={{ ...box, width: 'auto', padding: '5px 8px' }} value={q.show_if.equals} onChange={(e) => set({ show_if: { ...q.show_if, equals: e.target.value } })}>
                  <option value="">pick…</option>{condOpts.map((o) => <option key={o} value={o}>{o}</option>)}</select></>}
              </span>)}
            <span style={{ flex: 1 }} />
            <button onClick={onDuplicate} style={{ border: 0, background: 'none', color: 'var(--accent)', fontWeight: 600, cursor: 'pointer' }}>Duplicate</button>
            <button onClick={onDelete} style={{ border: 0, background: 'none', color: 'var(--failed)', fontWeight: 600, cursor: 'pointer' }}>Delete</button>
          </div>
        </div>)}
    </div>
  )
}

function PeoplePicker({ people, value, onChange, placeholder }) {
  const [q, setQ] = useState('')
  const chosen = people.filter((p) => value.includes(p.id))
  const matches = q.trim() ? people.filter((p) => !value.includes(p.id) && (p.full_name || '').toLowerCase().includes(q.toLowerCase())).slice(0, 8) : []
  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: chosen.length ? 6 : 0 }}>
        {chosen.map((p) => <span key={p.id} style={{ background: 'var(--accent-bg)', borderRadius: 12, padding: '3px 4px 3px 10px', fontSize: 12.5 }}>{p.full_name}
          <button aria-label={`Remove ${p.full_name}`} onClick={() => onChange(value.filter((x) => x !== p.id))} style={{ border: 0, background: 'none', cursor: 'pointer', color: 'var(--ink-soft)' }}>×</button></span>)}
      </div>
      <input style={box} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder || 'Type a name…'} />
      {matches.length > 0 && <div style={{ border: '1px solid var(--line)', borderRadius: 8, marginTop: 4, maxHeight: 200, overflowY: 'auto', background: 'var(--surface)' }}>
        {matches.map((p) => <button key={p.id} onClick={() => { onChange([...value, p.id]); setQ('') }} style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, background: 'none', padding: '8px 10px', cursor: 'pointer', color: 'var(--ink)' }}>{p.full_name} <span style={{ color: 'var(--ink-soft)', fontSize: 12 }}>{p.role}</span></button>)}
      </div>}
    </div>
  )
}

export function FormBuilder() {
  const { id } = useParams()
  const nav = useNavigate()
  const { user } = useAuth()
  const isMgr = useIsManager()
  const [f, setF] = useState(null)
  const [open, setOpen] = useState(0)
  const [people, setPeople] = useState([])
  const [tags, setTags] = useState([])
  const [channels, setChannels] = useState([])
  const [respCount, setRespCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null) // {ok, text}
  const [dirty, setDirty] = useState(false)
  const isNew = !id

  useEffect(() => {
    let on = true
    if (isNew) {
      const sp = new URLSearchParams(window.location.search)
      const t = TEMPLATES.find((x) => x.key === sp.get('template'))
      const kind = t?.kind || sp.get('kind') || 'survey'
      const base = { kind, title: kind === 'poll' ? 'New poll' : kind === 'form' ? 'New form' : 'New survey', intro: '', questions: [Q('single', kind === 'poll' ? 'Your question here' : 'First question', { required: true })],
        audience: {}, anonymous: false, public_link: false, show_results: kind === 'poll', allow_edit: false, results_view: 'summary', chat_channel_id: null, opens_at: null, closes_at: null, editors: [], status: 'draft' }
      setF({ ...base, ...(t ? t.build() : {}), kind })
      setDirty(true)
    } else {
      supabase.from('forms').select('*').eq('id', id).single().then(({ data, error }) => { if (!on) return; if (error) setMsg({ text: error.message }); else setF(data) })
      supabase.from('form_responses').select('id', { count: 'exact', head: true }).eq('form_id', id).then(({ count }) => on && setRespCount(count || 0))
    }
    supabase.from('profiles').select('id, full_name, role').eq('is_active', true).neq('role', 'client').order('full_name').then(({ data }) => on && setPeople((data || []).filter((p) => p.full_name)))
    supabase.from('tags').select('id, name, namespace').order('name').then(({ data }) => on && setTags(data || []))
    if (user?.id) supabase.from('channel_members').select('channel_id, channels(id, name, is_dm)').eq('profile_id', user.id)
      .then(({ data }) => on && setChannels((data || []).map((r) => r.channels).filter((c) => c && !c.is_dm).sort((a, b) => (a.name || '').localeCompare(b.name || ''))))
    return () => { on = false }
  }, [id, isNew, user?.id])

  const upd = (patch) => { setF((p) => ({ ...p, ...patch })); setDirty(true) }
  const aud = f?.audience || {}
  const setAud = (patch) => upd({ audience: { ...aud, ...patch } })
  const setQs = (qs) => upd({ questions: qs })

  const payload = () => ({ kind: f.kind, title: f.title.trim() || 'Untitled', intro: f.intro || null, questions: f.questions, audience: f.audience,
    anonymous: f.anonymous, public_link: f.public_link, show_results: f.show_results, allow_edit: f.anonymous ? false : f.allow_edit, results_view: f.results_view,
    chat_channel_id: f.chat_channel_id || null, opens_at: f.opens_at || null, closes_at: f.closes_at || null, editors: f.editors || [] })

  async function save(extra = {}) {
    setBusy(true); setMsg(null)
    try {
      if (isNew) {
        const { data, error } = await supabase.from('forms').insert({ ...payload(), ...extra }).select('*').single()
        if (error) throw error
        setDirty(false)
        nav(`/forms/${data.id}/edit`, { replace: true })
        return data
      }
      const { data, error } = await supabase.from('forms').update({ ...payload(), ...extra }).eq('id', id).select('*').single()
      if (error) throw error
      setF(data); setDirty(false)
      return data
    } catch (e) { setMsg({ text: e.message || String(e) }); return null } finally { setBusy(false) }
  }

  async function send() {
    const a = f.audience || {}
    const hasAud = a.everyone || a.roles?.length || a.tag_ids?.length || a.profile_ids?.length
    if (!hasAud && !f.public_link) { setMsg({ text: 'Pick who gets it first (or turn on the public link).' }); return }
    const saved = await save()
    if (!saved) return
    setBusy(true)
    const { data, error } = await supabase.rpc('form_send', { p_form: saved.id })
    if (error) { setBusy(false); setMsg({ text: error.message }); return }
    // Post to a Chat channel the first time it goes live (sent as you; you must be in the channel).
    if (!data.scheduled && saved.chat_channel_id && !saved.sent_at) {
      const link = `${window.location.origin}/forms/${saved.id}`
      const body = `<p><strong>${esc(KIND_LABEL[saved.kind])}: ${esc(saved.title)}</strong></p>${saved.intro ? `<p>${esc(saved.intro)}</p>` : ''}<p><a href="${link}">Answer here →</a></p>`
      const { error: ce } = await supabase.from('messages').insert({ channel_id: saved.chat_channel_id, sender_id: user.id, body, requires_ack: false, is_here: false })
      if (ce) setMsg({ text: 'Sent, but the Chat post failed: ' + ce.message })
    }
    const { data: fresh } = await supabase.from('forms').select('*').eq('id', saved.id).single()
    if (fresh) setF(fresh)
    setBusy(false)
    setMsg((m) => m || { ok: true, text: data.scheduled ? `Scheduled — it goes out ${fmtDate(data.opens_at)}.` : `Sent to ${data.sent} ${data.sent === 1 ? 'person' : 'people'}${f.status === 'live' ? ' newly added to the audience' : ''}.` })
  }

  async function saveAsTemplate() {
    const { error } = await supabase.from('forms').insert({ ...payload(), is_template: true, opens_at: null, closes_at: null })
    setMsg(error ? { text: error.message } : { ok: true, text: 'Saved as a template — it now shows under “Start from a template”.' })
  }
  async function closeNow() {
    if (!window.confirm('Close it now? People won’t be able to answer anymore.')) return
    const d = await save({ status: 'closed', closes_at: new Date().toISOString() })
    if (d) setMsg({ ok: true, text: 'Closed.' })
  }
  async function reopen() { const d = await save({ status: 'live', closes_at: null }); if (d) setMsg({ ok: true, text: 'Reopened.' }) }
  async function remove() {
    if (!window.confirm(`Delete “${f.title}”${respCount ? ` and its ${respCount} answers` : ''}? This can’t be undone.`)) return
    const { error } = await supabase.from('forms').delete().eq('id', id)
    if (error) setMsg({ text: error.message }); else nav('/forms')
  }

  if (!isMgr) return <div className="page"><h1 className="page-title">No access</h1><p className="page-sub">Only the Opsis CX team can build polls and surveys.</p></div>
  if (!f) return <div className="page"><p className="page-sub">{msg?.text || 'Loading…'}</p></div>

  const publicUrl = f.public_token ? `${window.location.origin}/f/${f.public_token}` : ''
  const choiceTagGroups = tags.reduce((acc, t) => { (acc[t.namespace || 'other'] ||= []).push(t); return acc }, {})

  return (
    <div className="page" style={{ maxWidth: 1180 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn btn-ghost" onClick={() => nav('/forms')}>← All</button>
          <h1 className="page-title" style={{ fontSize: 22 }}>{isNew ? 'New ' + KIND_LABEL[f.kind].toLowerCase() : 'Edit ' + KIND_LABEL[f.kind].toLowerCase()}</h1>
          {!isNew && <Badge status={f.is_template ? 'template' : f.status} />}
          {dirty && <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>Unsaved changes</span>}
        </div>
        {!isNew && <button className="btn btn-ghost" onClick={() => nav(`/forms/${id}/results`)}>Results ({respCount})</button>}
      </div>
      {msg && <div className="card" style={{ marginBottom: 14, padding: '10px 14px', borderColor: msg.ok ? 'var(--passed)' : 'var(--failed)', color: msg.ok ? 'var(--passed)' : 'var(--failed)', fontWeight: 600 }}>{msg.text}</div>}
      {respCount > 0 && <div className="card" style={{ marginBottom: 14, padding: '10px 14px', background: 'var(--accent-bg)', fontSize: 13.5 }}>{respCount} answers are already in. Rewording is fine; renaming or removing choices means older answers won’t match the new choices in Results.</div>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        <div style={{ flex: '3 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              {Object.entries(KIND_LABEL).map(([k, l]) => <button key={k} onClick={() => upd({ kind: k })} className={'btn ' + (f.kind === k ? 'btn-primary' : 'btn-ghost')} style={{ padding: '6px 14px' }}>{l}</button>)}
              <Info text="Poll = quick question(s) with live results. Survey = several questions, often anonymous. Form = named submissions people send in, like recipes or RSVPs." />
            </div>
            <label><span style={lbl}>Title</span><input style={{ ...box, fontSize: 17, fontWeight: 600 }} value={f.title} onChange={(e) => upd({ title: e.target.value })} /></label>
            <label><span style={lbl}>Intro shown to people</span><textarea rows={2} style={box} value={f.intro || ''} onChange={(e) => upd({ intro: e.target.value })} /></label>
          </div>
          {f.questions.map((q, i) => (
            <QuestionEditor key={q.id} q={q} idx={i} total={f.questions.length} all={f.questions} open={open === i} onOpen={() => setOpen(open === i ? -1 : i)}
              onChange={(nq) => setQs(f.questions.map((x, j) => (j === i ? nq : x)))}
              onMove={(d) => { const qs = [...f.questions]; const [x] = qs.splice(i, 1); qs.splice(i + d, 0, x); setQs(qs); setOpen(i + d) }}
              onDelete={() => { if (f.questions.length === 1) return; setQs(f.questions.filter((_, j) => j !== i)); setOpen(-1) }}
              onDuplicate={() => { const qs = [...f.questions]; qs.splice(i + 1, 0, { ...q, id: qid(), show_if: q.show_if ? { ...q.show_if } : null }); setQs(qs); setOpen(i + 1) }} />))}
          <button onClick={() => { setQs([...f.questions, Q('single', 'New question')]); setOpen(f.questions.length) }}
            style={{ minHeight: 48, border: '1px dashed var(--accent)', background: 'var(--surface)', color: 'var(--accent)', borderRadius: 12, fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>+ Add question</button>
        </div>

        <aside className="card" style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16, fontSize: 13.5 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Settings</h2>

          <div>
            <span style={lbl}>Who gets it <Info text="Everyone active at Opsis CX, any roles, any People & Tags tags, and/or named people. Client portal logins are never included." /></span>
            <label style={{ display: 'block', marginBottom: 8 }}><input type="checkbox" checked={!!aud.everyone} onChange={(e) => setAud({ everyone: e.target.checked })} /> Everyone at Opsis CX</label>
            {!aud.everyone && <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {ROLE_OPTS.map(([k, l]) => { const on = (aud.roles || []).includes(k); return (
                  <button key={k} onClick={() => setAud({ roles: on ? aud.roles.filter((x) => x !== k) : [...(aud.roles || []), k] })}
                    style={{ padding: '5px 11px', borderRadius: 14, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', ...(on ? { background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' } : { background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--line)' }) }}>{l}</button>) })}
              </div>
              <select style={{ ...box, marginBottom: 6 }} value="" onChange={(e) => e.target.value && setAud({ tag_ids: [...new Set([...(aud.tag_ids || []), e.target.value])] })}>
                <option value="">+ Add a tag…</option>
                {Object.entries(choiceTagGroups).map(([ns, ts]) => <optgroup key={ns} label={ns}>{ts.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}
              </select>
              {(aud.tag_ids || []).length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {aud.tag_ids.map((tid) => <span key={tid} style={{ background: 'var(--accent-bg)', borderRadius: 12, padding: '3px 4px 3px 10px', fontSize: 12.5 }}>{tags.find((t) => t.id === tid)?.name || 'Tag'}
                  <button aria-label="Remove tag" onClick={() => setAud({ tag_ids: aud.tag_ids.filter((x) => x !== tid) })} style={{ border: 0, background: 'none', cursor: 'pointer', color: 'var(--ink-soft)' }}>×</button></span>)}
              </div>}
              <PeoplePicker people={people} value={aud.profile_ids || []} onChange={(v) => setAud({ profile_ids: v })} placeholder="Add specific people…" />
            </>}
          </div>

          <ToggleRow label="Anonymous" info="Answers are saved with no name and only the day — not even admins can see who said what. Anonymous answers can't be changed after sending." checked={f.anonymous} onChange={(v) => upd({ anonymous: v })} />
          {!f.anonymous && <ToggleRow label="Let people change their answer" info="Until it closes, people can reopen it and update what they sent (handy for recipes and RSVPs)." checked={f.allow_edit} onChange={(v) => upd({ allow_edit: v })} />}
          <ToggleRow label="Show results after answering" info="After someone answers, they see the live totals for the choice questions. Written answers and photos are never shown to them." checked={f.show_results} onChange={(v) => upd({ show_results: v })} />
          <ToggleRow label="Public link (no login)" info="Anyone with the link can answer without a Command Center login — useful for family, clients or candidates. Public answers ask for a name unless it's anonymous." checked={f.public_link} onChange={(v) => upd({ public_link: v })} />
          {f.public_link && (isNew ? <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>The link appears after you save.</span>
            : <div style={{ display: 'flex', gap: 6 }}><input readOnly style={{ ...box, fontSize: 12 }} value={publicUrl} onFocus={(e) => e.target.select()} /><button className="btn btn-ghost" onClick={() => navigator.clipboard?.writeText(publicUrl)}>Copy</button></div>)}

          <label><span style={lbl}>Results layout <Info text="Summary = bar charts and averages per question. Gallery = one card per submission with its photo — best for recipes." /></span>
            <select style={box} value={f.results_view} onChange={(e) => upd({ results_view: e.target.value })}><option value="summary">Summary (charts)</option><option value="gallery">Gallery (one card per answer)</option></select></label>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <label><span style={lbl}>Opens <Info text="Leave blank to send as soon as you press Send. A future time schedules it; it goes out within 10 minutes of that time." /></span>
              <input type="datetime-local" style={box} value={toLocalInput(f.opens_at)} onChange={(e) => upd({ opens_at: e.target.value ? new Date(e.target.value).toISOString() : null })} /></label>
            <label><span style={lbl}>Closes <Info text="After this time no more answers are taken. Leave blank to keep it open until you close it." /></span>
              <input type="datetime-local" style={box} value={toLocalInput(f.closes_at)} onChange={(e) => upd({ closes_at: e.target.value ? new Date(e.target.value).toISOString() : null })} /></label>
          </div>

          <label><span style={lbl}>Also post in a Chat channel <Info text="When it first goes out, a post with the link is added to this channel, sent as you. Only channels you're in are listed." /></span>
            <select style={box} value={f.chat_channel_id || ''} onChange={(e) => upd({ chat_channel_id: e.target.value || null })}>
              <option value="">Don’t post</option>{channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
            </select></label>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-soft)' }}>Everyone it’s sent to also gets a bell notification.</p>

          <div><span style={lbl}>Co-editors <Info text="People who can edit this, send it and see its results. You and admins always can." /></span>
            <PeoplePicker people={people.filter((p) => p.role !== 'agent')} value={f.editors || []} onChange={(v) => upd({ editors: v })} placeholder="Add a teammate…" /></div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}>
            <button className="btn btn-ghost" style={{ flex: 1 }} disabled={busy} onClick={() => save().then((d) => d && setMsg({ ok: true, text: 'Saved.' }))}>Save</button>
            <button className="btn btn-ghost" style={{ flex: 1 }} disabled={busy} onClick={saveAsTemplate}>Save as template</button>
            {!f.is_template && f.status !== 'closed' && (
              <button className="btn btn-primary" style={{ flex: '1 1 100%' }} disabled={busy} onClick={send}>
                {busy ? 'Working…' : f.status === 'live' ? 'Save & send to anyone new' : f.opens_at && new Date(f.opens_at) > new Date() ? 'Save & schedule' : 'Save & send now'}</button>)}
            {!isNew && f.status === 'live' && <button className="btn btn-ghost" style={{ flex: 1 }} disabled={busy} onClick={async () => { const { data, error } = await supabase.rpc('form_remind', { p_form: id }); setMsg(error ? { text: error.message } : { ok: true, text: `Reminder sent to ${data.reminded} ${data.reminded === 1 ? 'person' : 'people'}.` }) }}>Remind non-responders</button>}
            {!isNew && f.status === 'live' && <button className="btn btn-ghost" style={{ flex: 1 }} disabled={busy} onClick={closeNow}>Close now</button>}
            {!isNew && f.status === 'closed' && <button className="btn btn-ghost" style={{ flex: 1 }} disabled={busy} onClick={reopen}>Reopen</button>}
            {!isNew && <button onClick={remove} style={{ flex: '1 1 100%', border: 0, background: 'none', color: 'var(--failed)', fontWeight: 600, cursor: 'pointer', padding: 6 }}>Delete</button>}
          </div>
          {!isNew && <a href={`/forms/${id}?preview=1`} onClick={(e) => { e.preventDefault(); nav(`/forms/${id}?preview=1`) }} style={{ color: 'var(--accent)', fontWeight: 600, fontSize: 13 }}>Preview what people see →</a>}
        </aside>
      </div>
    </div>
  )
}

function ToggleRow({ label, info, checked, onChange }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
      <span style={{ fontWeight: 600 }}>{label} <Info text={info} /></span>
      <button role="switch" aria-checked={!!checked} aria-label={label} onClick={() => onChange(!checked)}
        style={{ width: 46, height: 26, borderRadius: 13, border: 0, position: 'relative', padding: 0, cursor: 'pointer', flex: 'none', background: checked ? 'var(--accent)' : '#c3cdd1' }}>
        <span style={{ position: 'absolute', top: 3, left: checked ? 23 : 3, width: 20, height: 20, borderRadius: '50%', background: '#fff', transition: 'left .12s' }} />
      </button>
    </div>
  )
}

// ============================================================
// ANSWERING — shared by signed-in page and public link
// ============================================================
function PhotoInput({ formId, value, onChange, disabled }) {
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!value || preview) return
    supabase.storage.from('form-uploads').createSignedUrl(value, 3600).then(({ data }) => data?.signedUrl && setPreview(data.signedUrl))
  }, [value, preview])
  async function pick(file) {
    if (!file) return
    if (file.size > 10 * 1024 * 1024) { setErr('That photo is over 10 MB — try a smaller one.'); return }
    setBusy(true); setErr('')
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `${formId}/${crypto.randomUUID()}.${ext}`
    const { error } = await supabase.storage.from('form-uploads').upload(path, file, { contentType: file.type })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setPreview(URL.createObjectURL(file)); onChange(path)
  }
  return (
    <div>
      {preview && <img src={preview} alt="Your upload" style={{ display: 'block', maxWidth: 260, maxHeight: 200, borderRadius: 10, marginBottom: 8, objectFit: 'cover' }} />}
      <label className="btn btn-ghost" style={{ display: 'inline-block', cursor: disabled ? 'default' : 'pointer' }}>
        {busy ? 'Uploading…' : value ? 'Change photo' : 'Choose a photo'}
        <input type="file" accept="image/*" disabled={disabled || busy} style={{ display: 'none' }} onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {value && !busy && <button onClick={() => { onChange(null); setPreview(null) }} style={{ marginLeft: 8, border: 0, background: 'none', color: 'var(--failed)', cursor: 'pointer', fontWeight: 600 }}>Remove</button>}
      {err && <div style={{ color: 'var(--failed)', fontSize: 13, marginTop: 4 }}>{err}</div>}
    </div>
  )
}

function AnswerField({ q, value, onChange, formId, disabled }) {
  const pill = (on) => ({ minHeight: 44, padding: '0 14px', borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: disabled ? 'default' : 'pointer', textAlign: 'left',
    ...(on ? { border: '2px solid var(--accent)', background: 'var(--accent-bg)', color: 'var(--ink)' } : { border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)' }) })
  const isOther = (v) => v != null && v !== '' && !q.options?.includes(v)
  switch (q.type) {
    case 'single': case 'yesno': {
      const opts = q.type === 'yesno' ? ['Yes', 'No'] : q.options
      const other = q.allow_other && isOther(value)
      return <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {opts.map((o) => <button key={o} disabled={disabled} onClick={() => onChange(o)} style={pill(value === o)}>{o}</button>)}
        {q.allow_other && <input disabled={disabled} style={box} placeholder="Other…" value={other ? value : ''} onChange={(e) => onChange(e.target.value)} />}
      </div>
    }
    case 'multi': {
      const arr = Array.isArray(value) ? value : []
      const otherVal = arr.find((v) => !q.options.includes(v)) || ''
      return <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {q.options.map((o) => { const on = arr.includes(o); return <button key={o} disabled={disabled} onClick={() => onChange(on ? arr.filter((x) => x !== o) : [...arr, o])} style={pill(on)}>{on ? '☑ ' : '☐ '}{o}</button> })}
        {q.allow_other && <input disabled={disabled} style={box} placeholder="Other…" value={otherVal} onChange={(e) => onChange([...arr.filter((v) => q.options.includes(v)), ...(e.target.value ? [e.target.value] : [])])} />}
      </div>
    }
    case 'dropdown':
      return <select disabled={disabled} style={box} value={value || ''} onChange={(e) => onChange(e.target.value || null)}><option value="">Choose…</option>{q.options.map((o) => <option key={o}>{o}</option>)}</select>
    case 'rating': case 'nps': {
      const ns = q.type === 'nps' ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5]
      return <div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{ns.map((n) => <button key={n} disabled={disabled} onClick={() => onChange(n)} aria-pressed={value === n}
          style={{ width: 44, height: 44, borderRadius: 8, fontWeight: 700, cursor: disabled ? 'default' : 'pointer', ...(value === n ? { background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' } : { background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--line)' }) }}>{n}</button>)}</div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-soft)', marginTop: 4, maxWidth: q.type === 'nps' ? 540 : 250 }}><span>{q.type === 'nps' ? 'Not likely' : 'Low'}</span><span>{q.type === 'nps' ? 'Very likely' : 'High'}</span></div>
      </div>
    }
    case 'long': return <textarea disabled={disabled} rows={4} style={box} value={value || ''} onChange={(e) => onChange(e.target.value)} />
    case 'list': return <textarea disabled={disabled} rows={6} style={box} placeholder="One per line" value={Array.isArray(value) ? value.join('\n') : (value || '')}
      onChange={(e) => onChange(e.target.value.split('\n'))} />
    case 'photo': return <PhotoInput formId={formId} value={value} onChange={onChange} disabled={disabled} />
    case 'date': return <input disabled={disabled} type="date" style={{ ...box, width: 'auto' }} value={value || ''} onChange={(e) => onChange(e.target.value)} />
    case 'number': return <input disabled={disabled} type="number" style={{ ...box, width: 160 }} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
    default: return <input disabled={disabled} style={box} value={value || ''} onChange={(e) => onChange(e.target.value)} />
  }
}

// trim list blanks, drop hidden answers, drop empties
function cleanAnswers(questions, answers) {
  const out = {}
  for (const q of questions) {
    if (!visible(q, answers)) continue
    let v = answers[q.id]
    if (q.type === 'list' && Array.isArray(v)) v = v.map((s) => s.trim()).filter(Boolean)
    if (typeof v === 'string') v = v.trim()
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue
    out[q.id] = v
  }
  return out
}

function FormFill({ form, initial, onSubmit, submitLabel, readOnly, nameField }) {
  const [answers, setAnswers] = useState(initial || {})
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const qs = form.questions || []
  const shown = qs.filter((q) => visible(q, answers))
  async function go() {
    const clean = cleanAnswers(qs, answers)
    const miss = shown.find((q) => q.required && clean[q.id] == null)
    if (miss) { setErr(`Please answer: ${miss.text}`); return }
    if (nameField && !name.trim()) { setErr('Please add your name.'); return }
    setBusy(true); setErr('')
    const e = await onSubmit(clean, name.trim())
    setBusy(false)
    if (e) setErr(e)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {nameField && <div className="card"><label><span style={{ fontWeight: 600 }}>Your name <span style={{ color: 'var(--failed)' }}>*</span></span><input style={{ ...box, marginTop: 8 }} value={name} onChange={(e) => setName(e.target.value)} /></label></div>}
      {shown.map((q, i) => (
        <div key={q.id} className="card">
          <div style={{ fontWeight: 600, fontSize: 15 }}>{i + 1}. {q.text}{q.required && <span style={{ color: 'var(--failed)' }}> *</span>}</div>
          {q.help && <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 3 }}>{q.help}</div>}
          <div style={{ marginTop: 10 }}><AnswerField q={q} formId={form.id} disabled={readOnly} value={answers[q.id]} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} /></div>
        </div>))}
      {err && <div style={{ color: 'var(--failed)', fontWeight: 600 }}>{err}</div>}
      {!readOnly && <button className="btn btn-cta" style={{ alignSelf: 'flex-start', minHeight: 46, padding: '0 26px', fontSize: 15 }} disabled={busy} onClick={go}>{busy ? 'Sending…' : submitLabel}</button>}
    </div>
  )
}

function TallyView({ form, tally }) {
  if (!tally) return null
  return (
    <div className="card">
      <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>Results so far — {tally.responses} {tally.responses === 1 ? 'answer' : 'answers'}</h2>
      {(form.questions || []).filter((q) => tally.counts?.[q.id]).map((q) => {
        const c = tally.counts[q.id]
        const opts = q.type === 'yesno' ? ['Yes', 'No'] : CHOICE_TYPES.includes(q.type) ? [...q.options, ...Object.keys(c).filter((k) => !q.options.includes(k))] : Object.keys(c).sort((a, b) => a - b)
        const tot = Object.values(c).reduce((s, n) => s + n, 0) || 1
        return <div key={q.id} style={{ marginBottom: 14 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>{q.text}</div>
          {opts.map((o) => <Bar key={o} label={o} n={c[o] || 0} tot={tot} />)}
        </div>
      })}
    </div>
  )
}
const Bar = ({ label, n, tot }) => (
  <div style={{ marginBottom: 6 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}><span>{label}</span><span style={{ fontWeight: 600 }}>{Math.round(n / tot * 100)}% · {n}</span></div>
    <div style={{ height: 10, background: 'var(--line-soft)', borderRadius: 5, marginTop: 3 }}><div style={{ height: 10, borderRadius: 5, background: 'var(--accent)', width: `${(n / tot) * 100}%` }} /></div>
  </div>
)

export function FormRespond() {
  const { id } = useParams()
  const nav = useNavigate()
  const { user } = useAuth()
  const [form, setForm] = useState(null)
  const [rec, setRec] = useState(undefined)
  const [mine, setMine] = useState(null)
  const [canManage, setCanManage] = useState(false)
  const [done, setDone] = useState(false)
  const [tally, setTally] = useState(null)
  const [err, setErr] = useState('')
  const [editing, setEditing] = useState(false)
  const preview = new URLSearchParams(window.location.search).get('preview') === '1'

  const load = useCallback(async () => {
    const { data: f, error } = await supabase.from('forms').select('*').eq('id', id).maybeSingle()
    if (error) { setErr(error.message); return }
    if (!f) { setErr('This isn’t available to you, or it was deleted.'); return }
    setForm(f)
    const [{ data: r }, { data: m }, { data: cm }] = await Promise.all([
      supabase.from('form_recipients').select('*').eq('form_id', id).eq('profile_id', user.id).maybeSingle(),
      supabase.from('form_responses').select('answers').eq('form_id', id).eq('profile_id', user.id).maybeSingle(),
      supabase.rpc('form_can_manage', { p_form: id }),
    ])
    setRec(r || null); setMine(m?.answers || null); setCanManage(!!cm)
    if (r?.responded) { const { data: t } = await supabase.rpc('form_tally', { p_form: id }); setTally(t) }
  }, [id, user?.id])
  useEffect(() => { if (user?.id) load() }, [load, user?.id])

  async function submit(answers) {
    const { data, error } = await supabase.rpc('form_submit', { p_form: id, p_answers: answers })
    if (error) return error.message
    if (data?.ok === false) return data.error
    setDone(true); setEditing(false)
    await load()
    return null
  }

  if (err) return <div className="page"><h1 className="page-title">Polls & Surveys</h1><p className="page-sub">{err}</p><button className="btn btn-ghost" onClick={() => nav('/forms')}>← Back</button></div>
  if (!form || rec === undefined) return <div className="page"><p className="page-sub">Loading…</p></div>

  const closed = form.status !== 'live' || (form.closes_at && new Date(form.closes_at) < new Date())
  const answered = rec?.responded
  const canAnswer = !preview && rec && !closed && (!answered || (editing && form.allow_edit && !form.anonymous))

  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
        <button className="btn btn-ghost" onClick={() => nav(-1)}>← Back</button>
        {canManage && <><button className="btn btn-ghost" onClick={() => nav(`/forms/${id}/edit`)}>Edit</button><button className="btn btn-ghost" onClick={() => nav(`/forms/${id}/results`)}>Results</button></>}
      </div>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '.05em' }}>{KIND_LABEL[form.kind]}{form.closes_at && !closed ? ' · closes ' + fmtDate(form.closes_at) : ''}</div>
      <h1 className="page-title">{form.title}</h1>
      {form.intro && <p className="page-sub" style={{ whiteSpace: 'pre-line' }}>{form.intro}</p>}
      {form.anonymous && <p style={{ fontSize: 13, color: 'var(--passed)', fontWeight: 600 }}>Anonymous — your answers are saved without your name and can’t be traced back to you.</p>}
      {preview && <div className="card" style={{ margin: '12px 0', background: 'var(--accent-bg)', fontSize: 13.5 }}>Preview — this is what people see. Answers can’t be sent from here.</div>}

      <div style={{ marginTop: 16 }}>
        {(done || answered) && !editing ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="card" style={{ borderLeft: '3px solid var(--passed)' }}>
              <div style={{ fontWeight: 700 }}>Thank you — your answer is in.</div>
              {form.allow_edit && !form.anonymous && !closed && <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={() => setEditing(true)}>Change my answer</button>}
            </div>
            {tally && <TallyView form={form} tally={tally} />}
          </div>
        ) : !rec && !preview ? (
          <p className="page-sub">This wasn’t sent to you.</p>
        ) : closed && !preview ? (
          <p className="page-sub">This is closed and no longer taking answers.</p>
        ) : (
          <FormFill form={form} initial={editing ? mine : undefined} readOnly={!canAnswer} onSubmit={submit} submitLabel={editing ? 'Save changes' : 'Send'} />
        )}
      </div>
    </div>
  )
}

// Public link (outside the app shell — no sidebar, no login)
export function PublicForm() {
  const { token } = useParams()
  const [form, setForm] = useState(undefined)
  const [done, setDone] = useState(false)
  useEffect(() => { supabase.rpc('form_public_get', { p_token: token }).then(({ data }) => setForm(data || null)) }, [token])
  async function submit(answers, name) {
    const { data, error } = await supabase.rpc('form_public_submit', { p_token: token, p_answers: answers, p_name: name || null })
    if (error) return error.message
    if (data?.ok === false) return data.error
    setDone(true); return null
  }
  return (
    <div style={{ minHeight: '100vh', background: 'var(--canvas)', padding: '28px 16px' }}>
      <div style={{ maxWidth: 720, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
          <div style={{ width: 30, height: 30, borderRadius: 8, background: 'linear-gradient(135deg, var(--cyan), var(--blue))', display: 'grid', placeItems: 'center', fontWeight: 700, color: '#000' }}>O</div>
          <div style={{ fontWeight: 600 }}>Opsis CX</div>
        </div>
        {form === undefined ? <p className="page-sub">Loading…</p>
          : form === null ? <div className="card"><h1 className="page-title" style={{ fontSize: 20 }}>This link is closed</h1><p className="page-sub">It may have ended or been turned off.</p></div>
            : done ? <div className="card" style={{ borderLeft: '3px solid var(--passed)' }}><div style={{ fontWeight: 700, fontSize: 17 }}>Thank you — your answer is in.</div></div>
              : <>
                <h1 className="page-title">{form.title}</h1>
                {form.intro && <p className="page-sub" style={{ whiteSpace: 'pre-line', marginBottom: 16 }}>{form.intro}</p>}
                {form.anonymous && <p style={{ fontSize: 13, color: 'var(--passed)', fontWeight: 600 }}>Anonymous — no name is saved with your answers.</p>}
                <FormFill form={form} nameField={!form.anonymous} onSubmit={submit} submitLabel="Send" />
              </>}
      </div>
    </div>
  )
}

// ============================================================
// RESULTS
// ============================================================
function fmtAnswer(q, v) {
  if (v == null) return ''
  if (Array.isArray(v)) return v.join(q.type === 'list' ? '\n' : ', ')
  return String(v)
}

function useSignedUrls(paths) {
  const [urls, setUrls] = useState({})
  const key = paths.join('|')
  useEffect(() => {
    if (!paths.length) return
    supabase.storage.from('form-uploads').createSignedUrls(paths, 3600).then(({ data }) => {
      const m = {}; (data || []).forEach((d) => { if (d.signedUrl) m[d.path] = d.signedUrl }); setUrls(m)
    })
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return urls
}

async function blobToDataUrl(url) {
  const b = await (await fetch(url)).blob()
  // downscale big photos so the PDF stays a sane size
  const img = await createImageBitmap(b)
  const scale = Math.min(1, 1200 / Math.max(img.width, img.height))
  const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.85)
}

async function downloadBookPdf(form, responses, urls) {
  const [pm, fonts] = await Promise.all([import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')])
  const pdfMake = pm.default || pm
  const fv = fonts.default || fonts
  const vfs = (fv && fv.pdfMake && fv.pdfMake.vfs) || (fv && fv.vfs) || fv
  if (typeof pdfMake.addVirtualFileSystem === 'function') pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs
  const qs = form.questions || []
  const titleQ = qs.find((q) => q.type === 'short')
  const catQ = qs.find((q) => q.type === 'single' || q.type === 'dropdown')
  const photoQ = qs.find((q) => q.type === 'photo')
  const sorted = [...responses].sort((a, b) => String(a.answers[catQ?.id] || '').localeCompare(String(b.answers[catQ?.id] || '')) || String(a.answers[titleQ?.id] || '').localeCompare(String(b.answers[titleQ?.id] || '')))
  const content = [
    { text: form.title, style: 'cover', margin: [0, 200, 0, 10] },
    { text: `${sorted.length} ${sorted.length === 1 ? 'entry' : 'entries'} · ${new Date().toLocaleDateString([], { month: 'long', year: 'numeric' })}`, alignment: 'center', color: '#3e5a63' },
    { text: 'Contents', style: 'h2', pageBreak: 'before' },
    { toc: { title: { text: '' } } },
  ]
  for (const r of sorted) {
    const a = r.answers || {}
    const title = (titleQ && a[titleQ.id]) || 'Untitled'
    content.push({ text: String(title), style: 'h1', pageBreak: 'before', tocItem: true })
    const by = [r.respondent_name && `From ${r.respondent_name}`, catQ && a[catQ.id]].filter(Boolean).join(' · ')
    if (by) content.push({ text: by, color: '#0077B6', bold: true, margin: [0, 0, 0, 10] })
    const p = photoQ && a[photoQ.id] && urls[a[photoQ.id]]
    if (p) { try { content.push({ image: await blobToDataUrl(p), fit: [480, 300], alignment: 'center', margin: [0, 0, 0, 12] }) } catch { /* skip unreadable photo */ } }
    for (const q of qs) {
      if (q === titleQ || q === catQ || q === photoQ || a[q.id] == null) continue
      if (q.type === 'photo') continue
      content.push({ text: q.text, style: 'h3' })
      if (q.type === 'list' && Array.isArray(a[q.id])) {
        const isSteps = /step|instruction|direction|method/i.test(q.text)
        content.push(isSteps ? { ol: a[q.id], margin: [0, 0, 0, 8] } : { ul: a[q.id], margin: [0, 0, 0, 8] })
      } else content.push({ text: fmtAnswer(q, a[q.id]), margin: [0, 0, 0, 8] })
    }
  }
  const doc = { content, pageMargins: [56, 56, 56, 56], defaultStyle: { fontSize: 11, lineHeight: 1.25 },
    styles: { cover: { fontSize: 32, bold: true, alignment: 'center' }, h1: { fontSize: 22, bold: true, margin: [0, 0, 0, 4] }, h2: { fontSize: 18, bold: true, margin: [0, 0, 0, 10] }, h3: { fontSize: 12.5, bold: true, color: '#245866', margin: [0, 6, 0, 3] } },
    footer: (cur) => (cur > 1 ? { text: String(cur), alignment: 'center', fontSize: 9, color: '#7f9299' } : null) }
  const name = (form.title || 'export').replace(/[^\w\- ]+/g, '').trim() + '.pdf'
  await new Promise((resolve, reject) => { try { pdfMake.createPdf(doc).download(name, resolve) } catch (e) { reject(e) } })
}

export function FormResults() {
  const { id } = useParams()
  const nav = useNavigate()
  const [form, setForm] = useState(null)
  const [responses, setResponses] = useState(null)
  const [recips, setRecips] = useState([])
  const [view, setView] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [openCard, setOpenCard] = useState(null)

  const load = useCallback(async () => {
    const [{ data: f, error }, { data: rs, error: e2 }, { data: rc }] = await Promise.all([
      supabase.from('forms').select('*').eq('id', id).single(),
      supabase.from('form_responses').select('*').eq('form_id', id).order('submitted_at', { ascending: false }),
      supabase.from('form_recipients').select('profile_id, responded, profiles(full_name)').eq('form_id', id),
    ])
    if (error || e2) { setErr((error || e2).message); return }
    setForm(f); setResponses(rs || []); setRecips(rc || []); setView((v) => v || f.results_view)
  }, [id])
  useEffect(() => { load() }, [load])

  const qs = form?.questions || []
  const photoPaths = useMemo(() => (responses || []).flatMap((r) => qs.filter((q) => q.type === 'photo').map((q) => r.answers?.[q.id]).filter(Boolean)), [responses, qs])
  const urls = useSignedUrls(photoPaths)

  if (err) return <div className="page"><p className="page-sub">{err}</p></div>
  if (!form || !responses) return <div className="page"><p className="page-sub">Loading…</p></div>

  const sent = recips.length, got = responses.length, answeredRecips = recips.filter((r) => r.responded).length
  const titleQ = qs.find((q) => q.type === 'short')
  const photoQ = qs.find((q) => q.type === 'photo')
  const catQ = qs.find((q) => q.type === 'single' || q.type === 'dropdown')

  function exportCsv() {
    const head = ['Submitted', ...(form.anonymous ? [] : ['Name']), ...qs.map((q) => q.text)]
    const rows = responses.map((r) => [new Date(r.submitted_at).toLocaleString(), ...(form.anonymous ? [] : [r.respondent_name || '']), ...qs.map((q) => fmtAnswer(q, r.answers?.[q.id]).replace(/\n/g, '; '))])
    const csv = [head, ...rows].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = (form.title || 'results') + '.csv'; a.click()
  }
  async function pdf() {
    setBusy('pdf')
    try { await downloadBookPdf(form, responses, urls) } catch (e) { setErr('PDF failed: ' + (e.message || e)) } finally { setBusy('') }
  }
  async function del(rid) {
    if (!window.confirm('Delete this answer? This can’t be undone.')) return
    const { error } = await supabase.from('form_responses').delete().eq('id', rid)
    if (error) setErr(error.message); else load()
  }

  const kpis = [
    { label: 'Answers', value: got, def: 'Total submissions received, including any from the public link' },
    ...(sent ? [{ label: 'Response rate', value: `${Math.round(answeredRecips / sent * 100)}%`, def: `People who answered ÷ people it was sent to (${answeredRecips} of ${sent})` }] : []),
    ...(sent ? [{ label: 'Still waiting on', value: sent - answeredRecips, def: 'People it was sent to who haven’t answered yet' }] : []),
  ]

  return (
    <div className="page" style={{ maxWidth: 1120 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
        <button className="btn btn-ghost" onClick={() => nav('/forms')}>← All</button>
        <button className="btn btn-ghost" onClick={() => nav(`/forms/${id}/edit`)}>Edit</button>
        <Badge status={form.status} />
      </div>
      <h1 className="page-title">{form.title} — results</h1>
      <p className="page-sub">{form.anonymous ? 'Anonymous — no names are stored with these answers.' : 'Named answers.'}</p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, margin: '16px 0' }}>
        {kpis.map((k) => <div key={k.label} className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', fontWeight: 600 }}>{k.label} <Info text={k.def} /></div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{k.value}</div></div>)}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        {[['summary', 'Summary'], ['gallery', 'Gallery'], ['table', 'Every answer']].map(([k, l]) =>
          <button key={k} className={'btn ' + (view === k ? 'btn-primary' : 'btn-ghost')} onClick={() => setView(k)}>{l}</button>)}
        <span style={{ flex: 1 }} />
        <button className="btn btn-ghost" onClick={exportCsv} disabled={!got}>Export CSV</button>
        <button className="btn btn-ghost" onClick={pdf} disabled={!got || !!busy} title="One page per answer with photos — a cookbook for recipe forms">{busy === 'pdf' ? 'Building PDF…' : 'Download as book (PDF)'}</button>
      </div>

      {got === 0 && <div className="card"><p className="page-sub" style={{ margin: 0 }}>No answers yet.</p></div>}

      {got > 0 && view === 'summary' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {qs.map((q, i) => <SummaryCard key={q.id} q={q} n={i + 1} responses={responses} urls={urls} anonymous={form.anonymous} />)}
        </div>)}

      {got > 0 && view === 'gallery' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 14 }}>
          {responses.map((r) => {
            const a = r.answers || {}
            const img = photoQ && urls[a[photoQ.id]]
            return (
              <button key={r.id} onClick={() => setOpenCard(r)} className="card" style={{ padding: 0, overflow: 'hidden', textAlign: 'left', cursor: 'pointer', color: 'var(--ink)' }}>
                {img ? <img src={img} alt="" style={{ width: '100%', height: 170, objectFit: 'cover', display: 'block' }} />
                  : <div style={{ height: 70, background: 'var(--accent-bg)' }} />}
                <div style={{ padding: '12px 14px' }}>
                  {catQ && a[catQ.id] && <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '.05em' }}>{fmtAnswer(catQ, a[catQ.id])}</div>}
                  <div style={{ fontWeight: 700, fontSize: 15, margin: '3px 0' }}>{(titleQ && a[titleQ.id]) || 'Answer'}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{r.respondent_name || (form.anonymous ? 'Anonymous' : 'Public link')} · {new Date(r.submitted_at).toLocaleDateString()}</div>
                </div>
              </button>)
          })}
        </div>)}

      {got > 0 && view === 'table' && (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 13, minWidth: 700, width: '100%' }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink-soft)' }}>
              <th style={{ padding: 10 }}>Submitted</th>{!form.anonymous && <th style={{ padding: 10 }}>Name</th>}
              {qs.map((q) => <th key={q.id} style={{ padding: 10, minWidth: 140 }}>{q.text}</th>)}<th /></tr></thead>
            <tbody>{responses.map((r) => <tr key={r.id} style={{ borderTop: '1px solid var(--line-soft)', verticalAlign: 'top' }}>
              <td style={{ padding: 10, whiteSpace: 'nowrap' }}>{form.anonymous ? new Date(r.submitted_at).toLocaleDateString() : fmtDate(r.submitted_at)}</td>
              {!form.anonymous && <td style={{ padding: 10 }}>{r.respondent_name}</td>}
              {qs.map((q) => <td key={q.id} style={{ padding: 10, whiteSpace: 'pre-line' }}>{q.type === 'photo' && urls[r.answers?.[q.id]] ? <img src={urls[r.answers[q.id]]} alt="" style={{ width: 70, height: 50, objectFit: 'cover', borderRadius: 6 }} /> : fmtAnswer(q, r.answers?.[q.id])}</td>)}
              <td style={{ padding: 10 }}><button onClick={() => del(r.id)} style={{ border: 0, background: 'none', color: 'var(--failed)', cursor: 'pointer', fontWeight: 600 }}>Delete</button></td>
            </tr>)}</tbody>
          </table>
        </div>)}

      {!form.anonymous && sent > answeredRecips && (
        <details className="card" style={{ marginTop: 16 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Who hasn’t answered ({sent - answeredRecips})</summary>
          <p style={{ fontSize: 13.5, margin: '8px 0 0' }}>{recips.filter((r) => !r.responded).map((r) => r.profiles?.full_name).filter(Boolean).sort().join(', ')}</p>
        </details>)}

      {openCard && (
        <div className="modal-back" onClick={() => setOpenCard(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'grid', placeItems: 'center', zIndex: 50, padding: 16 }}>
          <div className="card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640, width: '100%', maxHeight: '88vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>{(titleQ && openCard.answers?.[titleQ.id]) || 'Answer'}</h2>
              <button aria-label="Close" onClick={() => setOpenCard(null)} style={{ border: 0, background: 'none', fontSize: 24, cursor: 'pointer', color: 'var(--ink-soft)' }}>×</button>
            </div>
            <div style={{ fontSize: 13, color: 'var(--accent)', fontWeight: 600, marginBottom: 10 }}>{openCard.respondent_name || (form.anonymous ? 'Anonymous' : 'Public link')}</div>
            {qs.filter((q) => q !== titleQ && openCard.answers?.[q.id] != null).map((q) => (
              <div key={q.id} style={{ marginBottom: 12 }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink-soft)' }}>{q.text}</div>
                {q.type === 'photo' ? (urls[openCard.answers[q.id]] && <img src={urls[openCard.answers[q.id]]} alt="" style={{ maxWidth: '100%', borderRadius: 10, marginTop: 4 }} />)
                  : q.type === 'list' && Array.isArray(openCard.answers[q.id])
                    ? (/step|instruction|direction|method/i.test(q.text) ? <ol style={{ margin: '4px 0', paddingLeft: 20 }}>{openCard.answers[q.id].map((x, i) => <li key={i}>{x}</li>)}</ol> : <ul style={{ margin: '4px 0', paddingLeft: 20 }}>{openCard.answers[q.id].map((x, i) => <li key={i}>{x}</li>)}</ul>)
                    : <div style={{ whiteSpace: 'pre-line', marginTop: 2 }}>{fmtAnswer(q, openCard.answers[q.id])}</div>}
              </div>))}
            <button onClick={() => { const r = openCard; setOpenCard(null); del(r.id) }} style={{ border: 0, background: 'none', color: 'var(--failed)', cursor: 'pointer', fontWeight: 600, padding: 0 }}>Delete this answer</button>
          </div>
        </div>)}
    </div>
  )
}

function SummaryCard({ q, n, responses, urls, anonymous }) {
  const vals = responses.map((r) => ({ v: r.answers?.[q.id], who: r.respondent_name })).filter((x) => x.v != null && x.v !== '')
  let body
  if (CHOICE_TYPES.includes(q.type) || q.type === 'yesno') {
    const counts = {}; vals.forEach(({ v }) => (Array.isArray(v) ? v : [v]).forEach((x) => { counts[x] = (counts[x] || 0) + 1 }))
    const opts = q.type === 'yesno' ? ['Yes', 'No'] : [...q.options, ...Object.keys(counts).filter((k) => !q.options.includes(k))]
    const tot = q.type === 'multi' ? vals.length || 1 : Object.values(counts).reduce((s, x) => s + x, 0) || 1
    body = opts.map((o) => <Bar key={o} label={o} n={counts[o] || 0} tot={tot} />)
  } else if (q.type === 'rating' || q.type === 'nps' || q.type === 'number') {
    const nums = vals.map(({ v }) => Number(v)).filter((x) => !isNaN(x))
    const avg = nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : 0
    let extra = null
    if (q.type === 'nps' && nums.length) {
      const pro = nums.filter((x) => x >= 9).length, det = nums.filter((x) => x <= 6).length
      const score = Math.round((pro - det) / nums.length * 100)
      extra = <div style={{ marginTop: 6 }}>Recommend score: <b>{score > 0 ? '+' : ''}{score}</b> <Info text="% who answered 9–10 minus % who answered 0–6. Ranges from −100 to +100." /></div>
    }
    const scale = q.type === 'rating' ? [1, 2, 3, 4, 5] : q.type === 'nps' ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : null
    body = <>
      <div style={{ fontSize: 24, fontWeight: 700 }}>{avg.toFixed(1)}{q.type === 'rating' ? ' / 5' : q.type === 'nps' ? ' / 10' : ''} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-soft)' }}>average <Info text={`Average of all ${nums.length} answers to this question`} /></span></div>
      {extra}
      {scale && <div style={{ marginTop: 8 }}>{scale.map((s) => <Bar key={s} label={String(s)} n={nums.filter((x) => x === s).length} tot={nums.length || 1} />)}</div>}
    </>
  } else if (q.type === 'photo') {
    body = <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{vals.map(({ v }, i) => urls[v] && <img key={i} src={urls[v]} alt="" style={{ width: 120, height: 90, objectFit: 'cover', borderRadius: 8 }} />)}</div>
  } else {
    body = <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 360, overflowY: 'auto' }}>
      {vals.map(({ v, who }, i) => <div key={i} style={{ padding: '9px 12px', background: 'var(--canvas)', borderRadius: 8, fontSize: 13.5, whiteSpace: 'pre-line' }}>
        {Array.isArray(v) ? v.join('\n') : String(v)}{!anonymous && who && <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 3 }}>— {who}</div>}</div>)}
    </div>
  }
  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 15 }}>Q{n}. {q.text}</h2>
        <span style={{ fontSize: 12.5, color: 'var(--ink-soft)', whiteSpace: 'nowrap' }}>{vals.length} {vals.length === 1 ? 'answer' : 'answers'} · {TYPE_LABEL[q.type]}</span>
      </div>
      {vals.length ? body : <p className="page-sub" style={{ margin: 0 }}>No answers to this one yet.</p>}
    </div>
  )
}

export default FormsHome
