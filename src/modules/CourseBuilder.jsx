import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { usingNewPermissions, hasPerm } from '../lib/permissions'   // 12/4: course boxes
import { RichEditor, RichContent } from '../lib/RichEditor'
import { useAuth } from '../lib/auth'
import { exportCoursePdf } from '../lib/courseExport'

// Blocks live in a JSONB array with no ids of their own. Assign a client-side
// id on load so React can key by identity — otherwise deleting block 0 makes
// block 1 inherit its editor instance, and its content.
let blockSeq = 0
const nextBlockId = () => `b${Date.now().toString(36)}${(blockSeq++).toString(36)}`
const withIds = (blocks) => (blocks || []).map(b => b._id ? b : { ...b, _id: nextBlockId() })
const stripIds = (blocks) => (blocks || []).map(({ _id, ...rest }) => rest)

// Helpers for the file/attachment block.
function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
function fileIcon(mime) {
  const m = mime || ''
  if (m.includes('pdf')) return '📄'
  if (m.includes('sheet') || m.includes('excel') || m.includes('csv')) return '📊'
  if (m.includes('word') || m.includes('document')) return '📝'
  if (m.includes('presentation') || m.includes('powerpoint')) return '📽'
  if (m.startsWith('image/')) return '🖼'
  if (m.startsWith('video/')) return '🎬'
  if (m.includes('zip') || m.includes('compressed')) return '🗜'
  return '📎'
}

// Callout ("insight") tones. Backward-compatible: an existing callout with no
// tone falls back to 'info', which is the original accent styling. Used by both
// the editor and the shared learner renderer so they never drift.
const CALLOUT_TONES = {
  info:    { label: 'Info',      icon: '💡', bg: 'var(--accent-bg)', fg: 'var(--accent)' },
  tip:     { label: 'Tip',       icon: '✅', bg: 'var(--passed-bg)', fg: 'var(--passed)' },
  warning: { label: 'Important', icon: '⚠️', bg: 'var(--failed-bg)', fg: 'var(--failed)' },
}
const calloutTone = (t) => CALLOUT_TONES[t] || CALLOUT_TONES.info

// Detect phone-width viewport; updates on resize.
function useIsMobile(breakpoint = 700) {
  const [mobile, setMobile] = useState(typeof window !== 'undefined' ? window.innerWidth <= breakpoint : false)
  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth <= breakpoint)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [breakpoint])
  return mobile
}

// Tracks whether a scrollable element has been scrolled to (near) its bottom.
// Re-arms whenever `resetKey` changes. If the content doesn't overflow, it
// counts as read immediately. A ResizeObserver re-checks after images and
// video iframes settle, since those change height well after mount.
export function useScrolledToBottom(ref, resetKey, slack = 24) {
  const [atBottom, setAtBottom] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setAtBottom(false)

    // Unlock when the learner reaches the end of the lesson.
    //
    // This gate has been unreliable in production: image-only lessons measure
    // as "nothing to scroll" before their images load, and some browsers /
    // trackpads never land exactly at the bottom (fractional device pixels,
    // rounding on zoomed displays), leaving Next stuck greyed out with no way
    // forward. Being unable to continue a required course is far worse than
    // someone skimming a page, so the gate now fails OPEN:
    //   - reaching the bottom unlocks immediately (the intended path)
    //   - a short dwell also unlocks, so nobody is ever trapped
    const generous = Math.max(slack, 64)
    const check = () => {
      const { scrollTop, scrollHeight, clientHeight } = el
      if (scrollHeight - clientHeight <= generous) { setAtBottom(true); return }
      if (scrollTop + clientHeight >= scrollHeight - generous) setAtBottom(true)
    }

    const t = setTimeout(check, 50)
    el.addEventListener('scroll', check, { passive: true })

    // Re-measure as the content settles (images have no height until loaded).
    const ro = new ResizeObserver(check)
    ro.observe(el)
    Array.from(el.children).forEach(c => ro.observe(c))
    const imgs = Array.from(el.querySelectorAll('img'))
    imgs.forEach(img => {
      if (!img.complete) {
        img.addEventListener('load', check)
        img.addEventListener('error', check)
      }
    })
    const t2 = setTimeout(check, 600)
    const t3 = setTimeout(check, 1800)

    // Failsafe: never leave someone stranded on a lesson they can't advance.
    const failsafe = setTimeout(() => setAtBottom(true), 20000)

    return () => {
      clearTimeout(t); clearTimeout(t2); clearTimeout(t3); clearTimeout(failsafe)
      el.removeEventListener('scroll', check)
      imgs.forEach(img => { img.removeEventListener('load', check); img.removeEventListener('error', check) })
      ro.disconnect()
    }
  }, [ref, resetKey, slack])
  return atBottom
}

// ============ COURSE BUILDER ============
export default function CourseBuilder() {
  const [courses, setCourses] = useState([])
  const [certs, setCerts] = useState([])
  const [settingsCourse, setSettingsCourse] = useState(null)   // course whose settings are open
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [creating, setCreating] = useState(false)
  const { user } = useAuth()
  const [dlMenu, setDlMenu] = useState(null)        // course whose Download menu is open
  const [exporting, setExporting] = useState(null)  // course being prepared for download

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true); setErr('')
    try {
      const [cRes, certRes] = await Promise.all([
        supabase.from('courses').select('*').order('sort_order').order('created_at', { ascending: false }),
        supabase.from('certifications').select('id, name').eq('active', true).order('name'),
      ])
      if (cRes.error) throw cRes.error
      setCourses(cRes.data || [])
      setCerts(certRes.data || [])
    } catch (e) { setErr(e.message) } finally { setLoading(false) }
  }

  // Download a course as a PDF (lessons, or lessons + quiz with the answers marked). Course authors only:
  // the database refuses anyone else, and every download is logged.
  async function downloadCourse(c, withQuiz) {
    setDlMenu(null); setExporting(c.id); setErr('')
    try {
      await exportCoursePdf({ supabase, course: c, certName: certs.find(x => x.id === c.certification_id)?.name || '', withQuiz, generatedBy: user?.email || '' })
    } catch (e) { setErr('Could not download "' + c.title + '": ' + e.message) } finally { setExporting(null) }
  }

  async function deleteCourse(id, title) {
    if (!window.confirm(`Delete the course "${title}"? Its lessons and quiz will be removed. This cannot be undone.`)) return
    try {
      const { error } = await supabase.from('courses').delete().eq('id', id)
      if (error) throw error
      load()
    } catch (e) { setErr(e.message) }
  }

  if (editingId) {
    return <LessonEditor courseId={editingId} onBack={() => { setEditingId(null); load() }} />
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20, marginBottom: 22, flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Course builder</h1>
          <p className="page-sub">Build the lessons and quiz agents complete to earn a certification.</p>
        </div>
        {(!usingNewPermissions() || hasPerm('learning.course_create')) && <button className="btn btn-primary" onClick={() => setCreating(true)}>+ New course</button>}
      </div>

      {err && <div className="card" style={{ borderColor: 'var(--failed)', marginBottom: 16 }}>
        <b style={{ color: 'var(--failed)' }}>Error.</b><p className="page-sub" style={{ marginTop: 6 }}>{err}</p></div>}

      {loading ? <p className="page-sub">Loading…</p> : (
        <div className="cards">
          {courses.length === 0 && <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 20 }}>No courses yet. Create one to start building content.</div></div>}
          {courses.map(c => (
            <div className="card" key={c.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{c.title}</h3>
                <span className="badge" style={{ background: c.status === 'published' ? 'var(--passed-bg)' : 'var(--needed-bg)', color: c.status === 'published' ? 'var(--passed)' : 'var(--needed)' }}>
                  {c.status}
                </span>
              </div>
              {c.description && <p className="page-sub" style={{ marginTop: 5 }}>{c.description}</p>}
              {/* Which certification this course grants — invisible once created
                  before, and impossible to change. */}
              <div className="page-sub" style={{ marginTop: 8, fontSize: 12.5 }}>
                {c.certification_id
                  ? <>Grants: <b style={{ color: 'var(--ink)' }}>{certs.find(x => x.id === c.certification_id)?.name || 'Unknown certification'}</b></>
                  : 'Standalone course — grants no certification'}
                {' · '}{c.course_type === 'typing_test'
                  ? `⌨ Typing test — ${c.typing_min_wpm ?? 35} WPM / ${c.typing_min_accuracy ?? 95}% in ${c.typing_duration_seconds ?? 60}s`
                  : c.quiz_required === false ? 'No quiz (informational)'
                    : `Pass mark ${c.pass_threshold ?? 80}%`}
                {c.course_type === 'timed_quiz' && c.time_limit_seconds ? <> · ⏱ {Math.round(c.time_limit_seconds / 60)} min</> : null}
                {c.sort_order ? <> · Order {c.sort_order}</> : <> · Unsequenced</>}
              </div>
              <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-ghost" onClick={() => setEditingId(c.id)}>Edit content</button>
                <button className="btn btn-ghost" onClick={() => setSettingsCourse(c)}>Settings</button>
                <div style={{ position: 'relative' }}>
                  <button className="btn btn-ghost" disabled={exporting === c.id} aria-haspopup="menu" aria-expanded={dlMenu === c.id}
                    onClick={() => setDlMenu(m => m === c.id ? null : c.id)}>{exporting === c.id ? 'Preparing…' : '⬇ Download'}</button>
                  {dlMenu === c.id && <>
                    <div onClick={() => setDlMenu(null)} style={{ position: 'fixed', inset: 0, zIndex: 19 }} />
                    <div role="menu" style={{ position: 'absolute', top: '100%', left: 0, zIndex: 20, marginTop: 4, minWidth: 270, padding: 6, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 10px 30px rgba(0,0,0,.18)' }}>
                      <button role="menuitem" className="btn btn-ghost" style={{ display: 'block', width: '100%', textAlign: 'left', border: 0 }} onClick={() => downloadCourse(c, false)}>Lessons (PDF)</button>
                      <button role="menuitem" className="btn btn-ghost" style={{ display: 'block', width: '100%', textAlign: 'left', border: 0 }} onClick={() => downloadCourse(c, true)}>Lessons + quiz with answers (PDF)</button>
                      <div className="page-sub" style={{ fontSize: 11.5, padding: '6px 10px 4px' }}>Opens your print window. Choose <b>Save as PDF</b> as the printer.</div>
                    </div>
                  </>}
                </div>
                {(!usingNewPermissions() || hasPerm('learning.course_delete')) && <button className="btn btn-ghost" style={{ color: 'var(--failed)', borderColor: 'var(--failed-bg)' }} onClick={() => deleteCourse(c.id, c.title)}>Delete</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {creating && <CourseModal course={null} certs={certs} onClose={() => setCreating(false)}
        onSaved={(id) => { setCreating(false); load(); setEditingId(id) }} />}

      {settingsCourse && <CourseModal course={settingsCourse} certs={certs}
        onClose={() => setSettingsCourse(null)}
        onSaved={() => { setSettingsCourse(null); load() }} />}
    </div>
  )
}

// One modal for both create and edit. `course` null = creating a new one.
function CourseModal({ course, certs, onClose, onSaved }) {
  const editing = !!course
  const [title, setTitle] = useState(course?.title || '')
  const [description, setDescription] = useState(course?.description || '')
  const [certId, setCertId] = useState(course?.certification_id || '')
  const [courseType, setCourseType] = useState(course?.course_type || 'standard')
  const [passThreshold, setPassThreshold] = useState(course?.pass_threshold ?? 80)
  const [quizRequired, setQuizRequired] = useState(course?.quiz_required ?? true)
  const [sortOrder, setSortOrder] = useState(course?.sort_order ?? 0)
  // Timed test
  const [timeLimitMin, setTimeLimitMin] = useState(
    course?.time_limit_seconds ? String(Math.round(course.time_limit_seconds / 60)) : ''
  )
  // Typing test
  const [typingPassage, setTypingPassage] = useState(course?.typing_passage || '')
  const [typingDuration, setTypingDuration] = useState(course?.typing_duration_seconds ?? 60)
  const [typingMinWpm, setTypingMinWpm] = useState(course?.typing_min_wpm ?? 35)
  const [typingMinAcc, setTypingMinAcc] = useState(course?.typing_min_accuracy ?? 95)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const isTimed = courseType === 'timed_quiz'
  const isTyping = courseType === 'typing_test'

  async function save() {
    if (!title.trim()) { setErr('Give the course a title.'); return }
    if (isTimed && (!timeLimitMin || Number(timeLimitMin) <= 0)) { setErr('Set a time limit (in minutes) for the timed test.'); return }
    if (isTyping && !typingPassage.trim()) { setErr('Add the passage agents will type.'); return }
    setSaving(true); setErr('')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      const fields = {
        title: title.trim(),
        description: description.trim() || null,
        certification_id: certId || null,
        course_type: courseType,
        // Standard courses keep the quiz toggle; timed & typing are always gated.
        quiz_required: courseType === 'standard' ? quizRequired : true,
        pass_threshold: passThreshold,
        sort_order: Number(sortOrder) || 0,
        // Timed test — countdown; cleared when not a timed test.
        time_limit_seconds: isTimed ? Math.round(Number(timeLimitMin) * 60) : null,
      }
      // Typing config — only written for a typing test (left untouched otherwise).
      if (isTyping) {
        fields.typing_passage = typingPassage.trim()
        fields.typing_duration_seconds = Number(typingDuration) || 60
        fields.typing_min_wpm = Number(typingMinWpm) || 0
        fields.typing_min_accuracy = Number(typingMinAcc) || 0
      }
      if (editing) {
        const { error } = await supabase.from('courses')
          .update({ ...fields, updated_at: new Date().toISOString() })
          .eq('id', course.id)
        if (error) throw error
        onSaved(course.id)
      } else {
        const { data, error } = await supabase.from('courses').insert({
          ...fields, status: 'draft', created_by: user?.id ?? null,
        }).select().single()
        if (error) throw error
        onSaved(data.id)
      }
    } catch (e) { setErr(e.message); setSaving(false) }
  }

  const TypeBtn = ({ value, label, sub }) => (
    <button type="button" onClick={() => setCourseType(value)}
      style={{ flex: 1, minWidth: 150, textAlign: 'left', border: '1px solid ' + (courseType === value ? 'var(--accent)' : 'var(--line)'), background: courseType === value ? 'var(--accent-bg)' : 'var(--surface)', borderRadius: 10, padding: '10px 12px', cursor: 'pointer' }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: courseType === value ? 'var(--accent)' : 'var(--ink)' }}>{label}</div>
      <div className="page-sub" style={{ fontSize: 11.5, marginTop: 2 }}>{sub}</div>
    </button>
  )

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal">
        <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>{editing ? 'Course settings' : 'New course'}</h3>
        <p className="page-sub" style={{ marginBottom: 18 }}>Tie it to a certification so passing certifies the agent.</p>
        {err && <div className="login-err" style={{ marginBottom: 14 }}>{err}</div>}

        <div className="field"><label>Course title</label>
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="GarageCo Appointment Setter Course" autoFocus /></div>

        <div className="field"><label>Description <span style={{ fontWeight: 400 }}>(optional)</span></label>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} /></div>

        <div className="field"><label>Grants which certification?</label>
          <select value={certId} onChange={e => setCertId(e.target.value)}>
            <option value="">None (standalone course)</option>
            {certs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>

        <div className="field">
          <label>Course type</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <TypeBtn value="standard" label="Standard course" sub="Lessons + optional quiz" />
            <TypeBtn value="timed_quiz" label="⏱ Timed test" sub="Quiz with a countdown" />
            <TypeBtn value="typing_test" label="⌨ Typing speed test" sub="Measures WPM + accuracy" />
          </div>
        </div>

        {/* Standard-only: whether a quiz is required at all */}
        {courseType === 'standard' && (
          <div className="field">
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
              <input type="checkbox" checked={quizRequired} onChange={e => setQuizRequired(e.target.checked)} style={{ width: 16, height: 16 }} />
              <span>Require a quiz to complete</span>
            </label>
            <div className="hint">Turn this off for informational courses — agents complete them by finishing the lessons, with no quiz to pass.</div>
          </div>
        )}

        {/* Timed test settings */}
        {isTimed && (
          <div className="field">
            <label>Time limit (minutes)</label>
            <input type="number" min="1" step="1" value={timeLimitMin} onChange={e => setTimeLimitMin(e.target.value)} style={{ width: 120 }} placeholder="e.g. 15" />
            <div className="hint">The quiz shows a live countdown and submits automatically when it hits zero. Build the questions under the Quiz &amp; scoring tab, and set “Questions per attempt” there if you want a random subset.</div>
          </div>
        )}

        {/* Typing test settings */}
        {isTyping && (
          <>
            <div className="field">
              <label>Passage to type</label>
              <textarea value={typingPassage} onChange={e => setTypingPassage(e.target.value)} rows={4}
                placeholder="Paste the passage the agent must type, exactly as it should appear." />
              <div className="hint">Agents type this exactly. Accuracy is measured character-for-character against it.</div>
            </div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <div className="field" style={{ flex: '1 1 120px' }}>
                <label>Duration (seconds)</label>
                <input type="number" min="10" value={typingDuration} onChange={e => setTypingDuration(e.target.value)} style={{ width: 100 }} />
              </div>
              <div className="field" style={{ flex: '1 1 120px' }}>
                <label>Min WPM to pass</label>
                <input type="number" min="0" value={typingMinWpm} onChange={e => setTypingMinWpm(e.target.value)} style={{ width: 100 }} />
              </div>
              <div className="field" style={{ flex: '1 1 120px' }}>
                <label>Min accuracy (%)</label>
                <input type="number" min="0" max="100" value={typingMinAcc} onChange={e => setTypingMinAcc(e.target.value)} style={{ width: 100 }} />
              </div>
            </div>
          </>
        )}

        {/* Pass mark — for standard (with quiz) and timed tests */}
        {((courseType === 'standard' && quizRequired) || isTimed) && (
          <div className="field"><label>Pass mark (%)</label>
            <input type="number" min="0" max="100" value={passThreshold} onChange={e => setPassThreshold(+e.target.value)} style={{ width: 100 }} /></div>
        )}

        <div className="field">
          <label>Course order</label>
          <input type="number" min="0" value={sortOrder} onChange={e => setSortOrder(e.target.value)} style={{ width: 100 }} />
          <div className="hint">Agents work through courses in this order — a course stays locked until every lower-numbered course is passed. Use 0 for a standalone course with no prerequisites.</div>
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={save} disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create & build'}</button>
        </div>
      </div>
    </div>
  )
}

// A question is only fit to serve if it has a prompt, at least two options
// with text, and exactly one correct answer marked. Five empty shells reached
// a live quiz on 2026-07-16 and were served to real agents — a question with
// no text and no correct answer is unanswerable, so it fails everyone who
// sees it. Publishing is the last gate before agents are affected.
export function quizProblems(questions) {
  const problems = []
  ;(questions || []).forEach((q, i) => {
    const n = i + 1
    const opts = q.options || []
    const filled = opts.filter(o => (o.label || '').trim())
    const correct = opts.filter(o => o.is_correct)
    if (!(q.prompt || '').trim()) problems.push({ n, id: q.id, msg: `Question ${n} has no text` })
    else if (filled.length < 2) problems.push({ n, id: q.id, msg: `Question ${n} needs at least two answer options` })
    else if (filled.length < opts.length) problems.push({ n, id: q.id, msg: `Question ${n} has a blank answer option` })
    if ((q.prompt || '').trim() && correct.length === 0) problems.push({ n, id: q.id, msg: `Question ${n} has no correct answer marked` })
    if (correct.length > 1) problems.push({ n, id: q.id, msg: `Question ${n} has more than one correct answer` })
  })
  return problems
}

// ============ LESSON EDITOR ============
function LessonEditor({ courseId, onBack }) {
  const [course, setCourse] = useState(null)
  const [lessons, setLessons] = useState([])
  const [activeLesson, setActiveLesson] = useState(null)
  const [tab, setTab] = useState('lessons')
  const [previewing, setPreviewing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [saveMsg, setSaveMsg] = useState('')
  const isMobile = useIsMobile()

  useEffect(() => { load() }, [courseId])

  async function load() {
    setLoading(true); setErr('')
    try {
      const [coRes, leRes] = await Promise.all([
        supabase.from('courses').select('*').eq('id', courseId).single(),
        supabase.from('lessons').select('*').eq('course_id', courseId).order('sort_order'),
      ])
      if (coRes.error) throw coRes.error
      setCourse(coRes.data)
      setLessons(leRes.data || [])
      if ((leRes.data || []).length && !activeLesson) setActiveLesson(leRes.data[0].id)
    } catch (e) { setErr(e.message) } finally { setLoading(false) }
  }

  async function addLesson() {
    try {
      const { data, error } = await supabase.from('lessons').insert({
        course_id: courseId, title: 'New lesson', sort_order: lessons.length,
        content_blocks: [{ type: 'text', html: '' }],
      }).select().single()
      if (error) throw error
      setLessons(l => [...l, data]); setActiveLesson(data.id); setTab('lessons')
    } catch (e) { setErr(e.message) }
  }

  // Delete a lesson and renumber the rest so ordering stays 0..n-1.
  async function deleteLesson(l) {
    if (!window.confirm(`Delete the lesson "${l.title || 'Untitled'}"? This cannot be undone.`)) return
    try {
      const { error } = await supabase.from('lessons').delete().eq('id', l.id)
      if (error) throw error
      const rest = lessons.filter(x => x.id !== l.id)
      await Promise.all(rest.map((x, idx) =>
        x.sort_order === idx ? null : supabase.from('lessons').update({ sort_order: idx }).eq('id', x.id)
      ).filter(Boolean))
      setLessons(rest.map((x, idx) => ({ ...x, sort_order: idx })))
      if (activeLesson === l.id) setActiveLesson(rest[0]?.id || null)
    } catch (e) { setErr(e.message) }
  }

  // Move a lesson up (dir=-1) or down (dir=1) by swapping sort_order with its
  // neighbor. Optimistic: reorder locally first, then persist both rows.
  async function moveLesson(i, dir) {
    const j = i + dir
    if (j < 0 || j >= lessons.length) return
    const a = lessons[i], b = lessons[j]
    const na = { ...a, sort_order: b.sort_order }
    const nb = { ...b, sort_order: a.sort_order }
    const next = lessons.map(x => x.id === a.id ? na : (x.id === b.id ? nb : x))
      .sort((p, q) => p.sort_order - q.sort_order)
    setLessons(next)
    try {
      const res = await Promise.all([
        supabase.from('lessons').update({ sort_order: na.sort_order }).eq('id', a.id),
        supabase.from('lessons').update({ sort_order: nb.sort_order }).eq('id', b.id),
      ])
      const bad = res.find(r => r.error)
      if (bad) throw bad.error
    } catch (e) { setErr(e.message); load() }
  }

  async function saveLesson(lesson) {
    try {
      const { error } = await supabase.from('lessons')
        .update({ title: lesson.title, content_blocks: lesson.content_blocks, updated_at: new Date().toISOString() })
        .eq('id', lesson.id)
      if (error) throw error
      setLessons(ls => ls.map(l => l.id === lesson.id ? lesson : l))
      flash('Lesson saved')
    } catch (e) { setErr(e.message) }
  }

  async function publish() {
    try {
      const next = course.status === 'published' ? 'draft' : 'published'

      // Publishing is what exposes a quiz to agents, so check it here rather
      // than trusting the builder tab to have been visited. Unpublishing is
      // always allowed — that's the safe direction.
      if (next === 'published') {
        const { data: qs } = await supabase.from('quiz_questions')
          .select('id, prompt, sort_order').eq('course_id', courseId).order('sort_order')
        const ids = (qs || []).map(q => q.id)
        let opts = []
        if (ids.length) {
          const { data: o } = await supabase.from('quiz_options')
            .select('question_id, label, is_correct').in('question_id', ids)
          opts = o || []
        }
        const withOpts = (qs || []).map(q => ({ ...q, options: opts.filter(o => o.question_id === q.id) }))
        const problems = quizProblems(withOpts)
        if (problems.length) {
          const list = problems.slice(0, 6).map(p => '• ' + p.msg).join('\n')
          const more = problems.length > 6 ? `\n…and ${problems.length - 6} more.` : ''
          setErr(`This quiz isn't ready to publish:\n${list}${more}\n\nFix these in Quiz & scoring — agents can't answer an incomplete question, so it counts against them.`)
          return
        }
      }

      const { error } = await supabase.from('courses').update({ status: next }).eq('id', courseId)
      if (error) throw error
      setCourse(c => ({ ...c, status: next }))
      setErr('')
      flash(next === 'published' ? 'Published' : 'Unpublished')
    } catch (e) { setErr(e.message) }
  }

  function flash(m) { setSaveMsg(m); setTimeout(() => setSaveMsg(''), 2000) }

  if (loading) return <p className="page-sub">Loading course…</p>

  const lesson = lessons.find(l => l.id === activeLesson)

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
        <div>
          <button className="btn btn-ghost" onClick={onBack} style={{ marginBottom: 8 }}>← All courses</button>
          <h1 className="page-title" style={{ fontSize: 20 }}>{course?.title}</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {saveMsg && <span className="page-sub" style={{ color: 'var(--passed)' }}>{saveMsg}</span>}
          <button className="btn btn-ghost" onClick={() => setPreviewing(true)}>Preview</button>
          <button className="btn btn-cta" onClick={publish}>{course?.status === 'published' ? 'Unpublish' : 'Publish'}</button>
        </div>
      </div>

      {err && <div className="card" style={{ borderColor: 'var(--failed)', marginBottom: 16 }}>
        <b style={{ color: 'var(--failed)' }}>{err.startsWith('This quiz') ? 'Not ready to publish' : 'Error.'}</b>
        <p className="page-sub" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{err}</p></div>}

      {previewing && <CoursePreview course={course} lessons={lessons} onClose={() => setPreviewing(false)} />}

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button className={'btn ' + (tab === 'lessons' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('lessons')}>
          Lessons{course?.course_type === 'typing_test' ? ' (optional)' : ''}
        </button>
        {course?.course_type !== 'typing_test' && (
          <button className={'btn ' + (tab === 'quiz' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('quiz')}>Quiz &amp; scoring</button>
        )}
      </div>

      {course?.course_type === 'typing_test' && (
        <div className="card" style={{ marginBottom: 14, borderColor: 'var(--accent)' }}>
          <b style={{ fontSize: 14 }}>⌨ Typing speed test</b>
          <p className="page-sub" style={{ fontSize: 12.5, margin: '4px 0 0' }}>
            The passage and pass marks ({course.typing_min_wpm ?? 35} WPM / {course.typing_min_accuracy ?? 95}% accuracy,
            {' '}{course.typing_duration_seconds ?? 60}s) are set under <b>Settings</b> on the course card. Lessons here are
            optional instructions shown before the test — a typing test needs no lessons and no quiz questions.
          </p>
        </div>
      )}

      {tab === 'lessons' ? (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '220px 1fr', gap: 16 }}>
          <div className="card" style={{ padding: 12, height: 'fit-content' }}>
            {lessons.map((l, i) => (
              <div key={l.id} className="lesson-row"
                style={{ display: 'flex', alignItems: 'center', gap: 4, background: l.id === activeLesson ? 'var(--accent-bg)' : 'transparent', borderRadius: 8, marginBottom: 2 }}>
                <button onClick={() => setActiveLesson(l.id)}
                  style={{ flex: 1, minWidth: 0, textAlign: 'left', border: 0, background: 'transparent', color: l.id === activeLesson ? 'var(--accent)' : 'var(--ink)', padding: '9px 10px', fontSize: 13.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {i + 1}. {l.title || 'Untitled'}
                </button>
                <button title="Move up" disabled={i === 0} onClick={() => moveLesson(i, -1)}
                  style={{ border: 0, background: 'transparent', color: i === 0 ? 'var(--line)' : 'var(--ink-soft)', cursor: i === 0 ? 'default' : 'pointer', fontSize: 11, padding: '4px 3px', borderRadius: 6, fontFamily: 'inherit' }}>▲</button>
                <button title="Move down" disabled={i === lessons.length - 1} onClick={() => moveLesson(i, 1)}
                  style={{ border: 0, background: 'transparent', color: i === lessons.length - 1 ? 'var(--line)' : 'var(--ink-soft)', cursor: i === lessons.length - 1 ? 'default' : 'pointer', fontSize: 11, padding: '4px 3px', borderRadius: 6, fontFamily: 'inherit' }}>▼</button>
                <button className="lesson-del" title="Delete lesson" onClick={() => deleteLesson(l)}
                  style={{ border: 0, background: 'transparent', color: 'var(--ink-soft)', cursor: 'pointer', fontSize: 13, padding: '4px 8px', borderRadius: 6, fontFamily: 'inherit' }}>✕</button>
              </div>
            ))}
            <button className="btn btn-ghost" style={{ width: '100%', marginTop: 8 }} onClick={addLesson}>+ Add lesson</button>
          </div>
          {lesson ? <LessonBody key={lesson.id} lesson={lesson} onSave={saveLesson} />
            : <div className="card"><div className="page-sub" style={{ textAlign: 'center', padding: 30 }}>Add a lesson to start.</div></div>}
        </div>
      ) : (
        <QuizEditor courseId={courseId} />
      )}
    </div>
  )
}

// ============ LESSON BODY (block editor) ============
// Each text/callout block owns a RichEditor instance. Editing state stays
// local; the parent hears about it only on Save.
function LessonBody({ lesson, onSave }) {
  const [title, setTitle] = useState(lesson.title)
  const [blocks, setBlocks] = useState(() => withIds(lesson.content_blocks))

  // addBlock(type, atIndex): insert a new block. Omit atIndex (or pass null) to
  // append to the end; pass an index to drop it *between* existing blocks.
  function addBlock(type, atIndex) {
    const base = type === 'text' ? { type: 'text', html: '' }
      : type === 'heading' ? { type: 'heading', text: '', level: 2 }
      : type === 'image' ? { type: 'image', url: '' }
      : type === 'video' ? { type: 'video', embed: '' }
      : type === 'file' ? { type: 'file', url: '', name: '', size: 0, mime: '' }
      : type === 'kb' ? { type: 'kb', article_id: '', title: '', note: '' }
      : { type: 'callout', tone: 'info', html: '' }
    const block = { ...base, _id: nextBlockId() }
    setBlocks(bs => {
      if (atIndex == null || atIndex >= bs.length) return [...bs, block]
      const copy = bs.slice()
      copy.splice(Math.max(0, atIndex), 0, block)
      return copy
    })
  }

  // Move a block one slot up (dir -1) or down (dir +1).
  function moveBlock(id, dir) {
    setBlocks(bs => {
      const i = bs.findIndex(b => b._id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= bs.length) return bs
      const copy = bs.slice()
      ;[copy[i], copy[j]] = [copy[j], copy[i]]
      return copy
    })
  }

  const setBlock = (id, patch) => setBlocks(bs => bs.map(b => b._id === id ? { ...b, ...patch } : b))
  const delBlock = (id) => setBlocks(bs => bs.filter(b => b._id !== id))

  function toEmbed(url) {
    const yt = url.match(/(?:youtu\.be\/|v=)([\w-]{11})/); if (yt) return `https://www.youtube.com/embed/${yt[1]}`
    const vm = url.match(/vimeo\.com\/(\d+)/); if (vm) return `https://player.vimeo.com/video/${vm[1]}`
    return url
  }

  async function uploadImage(file, id) {
    try {
      const ext = file.name.split('.').pop()
      const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      const { error: upErr } = await supabase.storage.from('course-media').upload(path, file)
      if (upErr) throw upErr
      const { data } = supabase.storage.from('course-media').getPublicUrl(path)
      setBlock(id, { url: data.publicUrl })
    } catch (e) { alert('Upload failed: ' + e.message) }
  }

  async function uploadFile(file, id) {
    try {
      const safe = file.name.replace(/[^\w.\- ]+/g, '_')
      const path = `files/${Date.now()}-${Math.random().toString(36).slice(2)}-${safe}`
      const { error: upErr } = await supabase.storage.from('course-media').upload(path, file, { contentType: file.type || undefined })
      if (upErr) throw upErr
      const { data } = supabase.storage.from('course-media').getPublicUrl(path)
      setBlock(id, { url: data.publicUrl, name: file.name, size: file.size, mime: file.type || '' })
    } catch (e) { alert('Upload failed: ' + e.message) }
  }

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 10, alignItems: 'center' }}>
        <input value={title} onChange={e => setTitle(e.target.value)}
          style={{ border: 0, fontSize: 17, fontWeight: 600, outline: 'none', flex: 1, fontFamily: 'inherit', color: 'var(--ink)' }} />
        <button className="btn btn-primary"
          onClick={() => onSave({ ...lesson, title, content_blocks: stripIds(blocks) })}>Save lesson</button>
      </div>

      <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--line-soft)', display: 'flex', gap: 3, alignItems: 'center', flexWrap: 'wrap', background: 'light-dark(#fbfcfd, #161d21)' }}>
        <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', fontWeight: 600, marginRight: 4 }}>Add to end:</span>
        <AddBtn onClick={() => addBlock('heading')}>▤ Heading</AddBtn>
        <AddBtn onClick={() => addBlock('text')}>¶ Text</AddBtn>
        <AddBtn onClick={() => addBlock('image')}>🖼 Image</AddBtn>
        <AddBtn onClick={() => addBlock('video')}>▶ Video</AddBtn>
        <AddBtn onClick={() => addBlock('file')}>📎 File</AddBtn>
        <AddBtn onClick={() => addBlock('kb')}>📚 KB article</AddBtn>
        <AddBtn onClick={() => addBlock('callout')}>💡 Insight</AddBtn>
      </div>

      <div style={{ padding: '20px 22px', minHeight: 260 }}>
        {blocks.map((b, i) => (
          <div key={b._id}>
            {/* Insert point ABOVE this block — drop any block type between sections */}
            <InsertBar onAdd={(type) => addBlock(type, i)} />

            <div style={{ position: 'relative', margin: '4px 0' }}>
              <div style={{ position: 'absolute', right: -6, top: 2, zIndex: 2, display: 'flex', gap: 1 }}>
                <IconBtn title="Move up" disabled={i === 0} onClick={() => moveBlock(b._id, -1)}>↑</IconBtn>
                <IconBtn title="Move down" disabled={i === blocks.length - 1} onClick={() => moveBlock(b._id, 1)}>↓</IconBtn>
                <IconBtn title="Delete" onClick={() => delBlock(b._id)}>✕</IconBtn>
              </div>

            {b.type === 'heading' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginRight: 60 }}>
                <select value={b.level || 2} onChange={e => setBlock(b._id, { level: +e.target.value })}
                  style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '4px 6px', fontSize: 12, fontFamily: 'inherit', flex: 'none' }}>
                  <option value={2}>Heading</option>
                  <option value={3}>Subheading</option>
                </select>
                <input value={b.text || ''} onChange={e => setBlock(b._id, { text: e.target.value })}
                  placeholder="Section heading…"
                  style={{ flex: 1, border: 0, borderBottom: '2px solid var(--line-soft)', fontSize: (b.level || 2) === 2 ? 21 : 17, fontWeight: 700, padding: '4px 0', outline: 'none', fontFamily: 'inherit', color: 'var(--ink)' }} />
              </div>
            )}

            {(b.type === 'text' || b.type === 'callout') && (
              <div style={{
                padding: b.type === 'callout' ? '10px 14px' : 0,
                borderRadius: b.type === 'callout' ? 8 : 0,
                borderLeft: b.type === 'callout' ? `3px solid ${calloutTone(b.tone).fg}` : 'none',
                background: b.type === 'callout' ? calloutTone(b.tone).bg : 'transparent',
              }}>
                {b.type === 'callout' && (
                  <div style={{ display: 'flex', gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
                    {Object.entries(CALLOUT_TONES).map(([key, t]) => (
                      <button key={key} onClick={() => setBlock(b._id, { tone: key })}
                        style={{ border: '1px solid ' + ((b.tone || 'info') === key ? t.fg : 'var(--line)'), background: (b.tone || 'info') === key ? t.fg : 'transparent', color: (b.tone || 'info') === key ? '#fff' : 'var(--ink-soft)', fontSize: 11, fontWeight: 600, padding: '3px 9px', borderRadius: 12, cursor: 'pointer' }}>
                        {t.icon} {t.label}
                      </button>
                    ))}
                  </div>
                )}
                <RichEditor
                  variant="full"
                  value={b.html || ''}
                  onChange={html => setBlock(b._id, { html })}
                  placeholder={b.type === 'callout' ? 'Insight text…' : 'Write the lesson…'}
                  minHeight={80}
                  maxHeight={2000}
                />
              </div>
            )}

            {b.type === 'image' && (b.url
              ? <ImageBlock block={b} onChange={patch => setBlock(b._id, patch)} />
              : <div style={{ border: '1px dashed var(--line)', borderRadius: 8, padding: 20, textAlign: 'center', background: 'var(--canvas)' }}>
                  <div className="page-sub" style={{ marginBottom: 8 }}>Upload an image from your computer</div>
                  <input type="file" accept="image/*"
                    onChange={e => { if (e.target.files[0]) uploadImage(e.target.files[0], b._id) }} />
                </div>)}

            {b.type === 'video' && (b.embed
              ? <div style={{ position: 'relative', paddingBottom: '56.25%', height: 0 }}>
                  <iframe src={b.embed} allowFullScreen
                    sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                    referrerPolicy="no-referrer"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, borderRadius: 8 }} />
                </div>
              : <input placeholder="Paste video link (YouTube, Vimeo)" onChange={e => setBlock(b._id, { embed: toEmbed(e.target.value) })}
                  style={{ width: '100%', padding: 9, border: '1px solid var(--line)', borderRadius: 8, fontFamily: 'inherit' }} />)}

            {b.type === 'kb' && (
              <KbArticlePicker
                articleId={b.article_id}
                note={b.note}
                onPick={(a) => setBlock(b._id, { article_id: a?.id || '', title: a?.title || '' })}
                onNote={(v) => setBlock(b._id, { note: v })}
              />
            )}

            {b.type === 'file' && (b.url
              ? <div style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', background: 'var(--surface)' }}>
                  <span style={{ fontSize: 22, flex: 'none' }}>{fileIcon(b.mime)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name || 'File'}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{fmtSize(b.size)}</div>
                  </div>
                  <label className="btn btn-ghost" style={{ fontSize: 12.5, cursor: 'pointer', flex: 'none' }}>
                    Replace
                    <input type="file" hidden onChange={e => { if (e.target.files[0]) uploadFile(e.target.files[0], b._id) }} />
                  </label>
                </div>
              : <div style={{ border: '1px dashed var(--line)', borderRadius: 8, padding: 20, textAlign: 'center', background: 'var(--canvas)' }}>
                  <div className="page-sub" style={{ marginBottom: 8 }}>Upload a file for learners to download (PDF, doc, sheet, anything)</div>
                  <input type="file" onChange={e => { if (e.target.files[0]) uploadFile(e.target.files[0], b._id) }} />
                </div>)}
            </div>
          </div>
        ))}
        {/* Insert point at the very end */}
        {blocks.length > 0 && <InsertBar onAdd={(type) => addBlock(type, blocks.length)} />}
        {blocks.length === 0 && <p className="page-sub">Use the toolbar above to add a heading, text, image, video, file, or insight.</p>}
      </div>
    </div>
  )
}

function ImageBlock({ block, onChange }) {
  const widths = { small: '30%', medium: '55%', large: '80%', full: '100%' }
  const w = block.width || 'full'
  const align = block.align || 'left'
  const justify = align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'

  const Btn = ({ label, active, onClick }) => (
    <button onClick={onClick} style={{ border: '1px solid var(--line)', background: active ? 'var(--accent)' : 'var(--surface)', color: active ? '#fff' : 'var(--ink-soft)', fontSize: 11.5, fontWeight: 600, padding: '4px 9px', borderRadius: 6, cursor: 'pointer' }}>{label}</button>
  )

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: justify }}>
        <img src={block.url} alt="" style={{ width: widths[w], maxWidth: '100%', borderRadius: 8, display: 'block' }} />
      </div>
      <div style={{ display: 'flex', gap: 4, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 11, color: 'var(--ink-soft)', marginRight: 2 }}>Size</span>
        <Btn label="S" active={w === 'small'} onClick={() => onChange({ width: 'small' })} />
        <Btn label="M" active={w === 'medium'} onClick={() => onChange({ width: 'medium' })} />
        <Btn label="L" active={w === 'large'} onClick={() => onChange({ width: 'large' })} />
        <Btn label="Full" active={w === 'full'} onClick={() => onChange({ width: 'full' })} />
        <span style={{ width: 1, height: 16, background: 'var(--line)', margin: '0 4px' }} />
        <span style={{ fontSize: 11, color: 'var(--ink-soft)', marginRight: 2 }}>Align</span>
        <Btn label="Left" active={align === 'left'} onClick={() => onChange({ align: 'left' })} />
        <Btn label="Center" active={align === 'center'} onClick={() => onChange({ align: 'center' })} />
        <Btn label="Right" active={align === 'right'} onClick={() => onChange({ align: 'right' })} />
      </div>
    </div>
  )
}

// ============ COURSE PREVIEW (reusable lesson renderer) ============
export function LessonView({ blocks }) {
  const widths = { small: '30%', medium: '55%', large: '80%', full: '100%' }
  return (
    <div>
      {(blocks || []).map((b, i) => {
        if (b.type === 'heading') {
          if (!b.text) return null
          const big = (b.level || 2) === 2
          return <div key={i} style={{ fontSize: big ? 22 : 18, fontWeight: 700, lineHeight: 1.3, color: 'var(--ink)', margin: big ? '26px 0 10px' : '20px 0 6px', paddingBottom: big ? 6 : 0, borderBottom: big ? '2px solid var(--line)' : 'none' }}>{b.text}</div>
        }
        if (b.type === 'callout') {
          const t = calloutTone(b.tone)
          return <RichContent key={i} html={b.html}
            style={{ fontSize: 15.5, lineHeight: 1.7, margin: '12px 0', padding: '13px 15px', borderRadius: 8, borderLeft: `3px solid ${t.fg}`, background: t.bg }} />
        }
        if (b.type === 'text') {
          return <RichContent key={i} html={b.html}
            style={{ fontSize: 15.5, lineHeight: 1.7, margin: '12px 0' }} />
        }
        if (b.type === 'image' && b.url) {
          const justify = b.align === 'center' ? 'center' : b.align === 'right' ? 'flex-end' : 'flex-start'
          return <div key={i} style={{ display: 'flex', justifyContent: justify, margin: '14px 0' }}>
            <img src={b.url} alt="" style={{ width: widths[b.width || 'full'], maxWidth: '100%', borderRadius: 10 }} />
          </div>
        }
        if (b.type === 'video' && b.embed) {
          return <div key={i} style={{ position: 'relative', paddingBottom: '56.25%', height: 0, margin: '14px 0' }}>
            <iframe src={b.embed} allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
              referrerPolicy="no-referrer"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, borderRadius: 10 }} />
          </div>
        }
        if (b.type === 'kb' && b.article_id) {
          // Deep-links into the Knowledge Base (/knowledge?id=…). New tab, so a
          // learner mid-lesson doesn't lose their place.
          return (
            <a key={i} href={`/knowledge?view=article&id=${b.article_id}`} target="_blank" rel="noreferrer"
              style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1px solid var(--line)', borderLeft: '3px solid var(--accent)', borderRadius: 10, padding: '12px 14px', margin: '14px 0', textDecoration: 'none', color: 'inherit', background: 'var(--surface)' }}>
              <span style={{ fontSize: 20, flex: 'none' }}>📚</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--accent)' }}>{b.title || 'Knowledge Base article'}</div>
                {b.note && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 2 }}>{b.note}</div>}
              </div>
              <span style={{ fontSize: 12, color: 'var(--ink-soft)', flex: 'none' }}>Open ↗</span>
            </a>
          )
        }
        if (b.type === 'file' && b.url) {
          return <a key={i} href={b.url} target="_blank" rel="noreferrer" download={b.name || undefined}
            style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', margin: '14px 0', textDecoration: 'none', color: 'inherit', background: 'var(--surface)' }}>
            <span style={{ fontSize: 22, flex: 'none' }}>{fileIcon(b.mime)}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name || 'Download file'}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>{fmtSize(b.size)}</div>
            </div>
            <span className="btn btn-ghost" style={{ fontSize: 12.5, flex: 'none' }}>⬇ Download</span>
          </a>
        }
        return null
      })}
    </div>
  )
}

function CoursePreview({ course, lessons, onClose }) {
  const [idx, setIdx] = React.useState(0)
  const scrollRef = React.useRef(null)
  React.useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0 }, [idx])

  // Gate: Next stays disabled until the lesson has been scrolled to the bottom.
  const readToEnd = useScrolledToBottom(scrollRef, idx)

  const total = lessons.length
  const lesson = lessons[idx]
  const pct = total ? Math.round(((idx + 1) / total) * 100) : 0

  return (
    <div className="modal-back open" onClick={e => { if (e.target.classList.contains('modal-back')) onClose() }}>
      <div className="modal" style={{ width: 720, maxWidth: '100%', padding: 0, maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '16px 22px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 600 }}>PREVIEW</div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{course?.title}</div>
          </div>
          <button className="btn btn-ghost" onClick={onClose}>Close preview</button>
        </div>

        <div style={{ height: 5, background: 'var(--line-soft)' }}>
          <div style={{ height: '100%', width: pct + '%', background: 'var(--cta)', transition: 'width .2s' }} />
        </div>

        <div ref={scrollRef} style={{ padding: '22px 26px', overflow: 'auto', flex: 1 }}>
          {total === 0 ? <p className="page-sub">No lessons yet.</p> : (
            <>
              <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginBottom: 4 }}>Lesson {idx + 1} of {total}</div>
              <h2 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 600 }}>{lesson?.title}</h2>
              <LessonView blocks={lesson?.content_blocks} />
            </>
          )}
        </div>

        {total > 0 && (
          <div style={{ padding: '14px 22px', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <button className="btn btn-ghost" disabled={idx === 0} onClick={() => setIdx(i => Math.max(0, i - 1))}>← Back</button>
            {!readToEnd && idx < total - 1 && (
              <span className="page-sub" style={{ fontSize: 12.5 }}>Scroll to the bottom to continue</span>
            )}
            {idx < total - 1
              ? <button className="btn btn-primary" disabled={!readToEnd}
                  style={!readToEnd ? { opacity: .45, cursor: 'not-allowed' } : undefined}
                  onClick={() => setIdx(i => Math.min(total - 1, i + 1))}>Next →</button>
              : <span className="page-sub" style={{ alignSelf: 'center' }}>End of lessons — quiz comes next for agents</span>}
          </div>
        )}
      </div>
    </div>
  )
}

const AddBtn = ({ children, onClick }) => (
  <button onClick={onClick} style={{ border: 0, background: 'transparent', color: 'var(--ink-soft)', fontSize: 12.5, fontWeight: 600, padding: '6px 9px', borderRadius: 6, cursor: 'pointer' }}>{children}</button>
)

// Small square icon button used for per-block move/delete controls.
const IconBtn = ({ children, onClick, title, disabled }) => (
  <button onClick={onClick} title={title} disabled={disabled}
    style={{ border: 0, background: 'transparent', color: 'var(--ink-soft)', cursor: disabled ? 'default' : 'pointer', fontSize: 13, lineHeight: 1, width: 20, height: 20, borderRadius: 5, opacity: disabled ? 0.25 : 0.75 }}>{children}</button>
)

// A slim divider that sits between blocks. Hovering reveals a "+ Insert" pill;
// clicking it opens a compact type picker so a new block can be dropped at this
// exact position (between existing sections) rather than only at the end.

// Pick a published Knowledge Base article to link from a lesson. A dropdown of
// real articles rather than a URL field: pasted links rot when an article is
// renamed or moved, and nobody notices until a learner hits a dead end.
function KbArticlePicker({ articleId, note, onPick, onNote }) {
  const [articles, setArticles] = useState([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')

  useEffect(() => {
    supabase.from('kb_articles')
      .select('id, title, folder_id')
      .eq('status', 'published')
      .order('title')
      .then(({ data }) => { setArticles(data || []); setLoading(false) })
  }, [])

  const picked = articles.find(a => a.id === articleId) || null
  const shown = q.trim()
    ? articles.filter(a => a.title.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8)
    : []

  if (loading) return <div className="page-sub" style={{ fontSize: 13 }}>Loading articles…</div>

  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', background: 'var(--surface)' }}>
      {picked ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 20, flex: 'none' }}>📚</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{picked.title}</div>
            <div className="page-sub" style={{ fontSize: 11.5 }}>Knowledge Base article</div>
          </div>
          <button className="btn btn-ghost" style={{ fontSize: 12, padding: '4px 10px', flex: 'none' }}
            onClick={() => { onPick(null); setQ('') }}>Change</button>
        </div>
      ) : (
        <>
          <div className="page-sub" style={{ fontSize: 12.5, marginBottom: 6 }}>
            Link a Knowledge Base article — learners open it without leaving the lesson.
          </div>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search articles…"
            style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13.5, fontFamily: 'inherit', boxSizing: 'border-box' }} />
          {shown.length > 0 && (
            <div style={{ marginTop: 6, border: '1px solid var(--line-soft)', borderRadius: 8, overflow: 'hidden' }}>
              {shown.map(a => (
                <div key={a.id} onClick={() => { onPick(a); setQ('') }}
                  style={{ padding: '8px 10px', fontSize: 13.5, cursor: 'pointer', borderBottom: '1px solid var(--line-soft)' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--accent-bg)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                  📚 {a.title}
                </div>
              ))}
            </div>
          )}
          {q.trim() && shown.length === 0 && (
            <div className="page-sub" style={{ fontSize: 12.5, marginTop: 6 }}>No published article matches “{q}”.</div>
          )}
        </>
      )}
      <input value={note || ''} onChange={e => onNote(e.target.value)}
        placeholder="Optional: why they should read it…"
        style={{ width: '100%', marginTop: 8, padding: '7px 9px', border: '1px solid var(--line-soft)', borderRadius: 8, fontSize: 12.5, fontFamily: 'inherit', boxSizing: 'border-box' }} />
    </div>
  )
}

function InsertBar({ onAdd }) {
  const [hover, setHover] = useState(false)
  const [open, setOpen] = useState(false)
  const show = hover || open
  const pick = (type) => { onAdd(type); setOpen(false); setHover(false) }
  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => { setHover(false); setOpen(false) }}
      style={{ margin: '2px 0' }}>
      {!open ? (
        <div onClick={() => setOpen(true)} title="Insert a block here"
          style={{ display: 'flex', alignItems: 'center', gap: 8, height: 18, cursor: 'pointer' }}>
          <div style={{ flex: 1, height: 1, background: show ? 'var(--accent)' : 'transparent' }} />
          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', opacity: show ? 1 : 0, border: '1px solid var(--accent)', borderRadius: 12, padding: '1px 9px', lineHeight: '15px', background: 'var(--surface)', whiteSpace: 'nowrap' }}>+ Insert</span>
          <div style={{ flex: 1, height: 1, background: show ? 'var(--accent)' : 'transparent' }} />
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 3, alignItems: 'center', flexWrap: 'wrap', padding: '6px 8px', background: 'light-dark(#fbfcfd, #161d21)', border: '1px solid var(--accent)', borderRadius: 8 }}>
          <AddBtn onClick={() => pick('heading')}>▤ Heading</AddBtn>
          <AddBtn onClick={() => pick('text')}>¶ Text</AddBtn>
          <AddBtn onClick={() => pick('image')}>🖼 Image</AddBtn>
          <AddBtn onClick={() => pick('video')}>▶ Video</AddBtn>
          <AddBtn onClick={() => pick('file')}>📎 File</AddBtn>
          <AddBtn onClick={() => pick('kb')}>📚 KB article</AddBtn>
          <AddBtn onClick={() => pick('callout')}>💡 Insight</AddBtn>
          <button onClick={() => setOpen(false)} style={{ marginLeft: 'auto', border: 0, background: 'transparent', color: 'var(--ink-soft)', cursor: 'pointer', fontSize: 12 }}>Cancel</button>
        </div>
      )}
    </div>
  )
}

// ============ QUIZ EDITOR ============
function QuizEditor({ courseId }) {
  const [questions, setQuestions] = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [perAttempt, setPerAttempt] = useState('')     // '' = ask all
  const [perSaving, setPerSaving] = useState(false)
  const [perMsg, setPerMsg] = useState('')

  const problems = quizProblems(questions)
  const badIds = new Set(problems.map(p => p.id))

  useEffect(() => { load() }, [courseId])

  async function load() {
    setLoading(true)
    try {
      const { data: crs } = await supabase.from('courses')
        .select('questions_per_attempt').eq('id', courseId).maybeSingle()
      setPerAttempt(crs?.questions_per_attempt ? String(crs.questions_per_attempt) : '')
      const { data: qs, error } = await supabase.from('quiz_questions')
        .select('*').eq('course_id', courseId).order('sort_order')
      if (error) throw error
      const withOpts = await Promise.all((qs || []).map(async q => {
        const { data: opts } = await supabase.from('quiz_options')
          .select('*').eq('question_id', q.id).order('sort_order')
        return { ...q, options: opts || [] }
      }))
      setQuestions(withOpts)
    } catch (e) { setErr(e.message) } finally { setLoading(false) }
  }

  async function addQuestion() {
    try {
      const { data, error } = await supabase.from('quiz_questions')
        .insert({ course_id: courseId, prompt: '', kind: 'single', sort_order: questions.length, points: 1 })
        .select().single()
      if (error) throw error
      const { data: opts } = await supabase.from('quiz_options').insert([
        { question_id: data.id, label: '', is_correct: true, sort_order: 0 },
        { question_id: data.id, label: '', is_correct: false, sort_order: 1 },
      ]).select()
      setQuestions(q => [...q, { ...data, options: opts || [] }])
    } catch (e) { setErr(e.message) }
  }

  async function saveQuestion(q) {
    try {
      await supabase.from('quiz_questions').update({ prompt: q.prompt }).eq('id', q.id)
      for (const o of q.options) {
        await supabase.from('quiz_options').update({ label: o.label, is_correct: o.is_correct }).eq('id', o.id)
      }
      flash('Saved')
    } catch (e) { setErr(e.message) }
  }

  async function addOption(q) {
    const { data } = await supabase.from('quiz_options')
      .insert({ question_id: q.id, label: '', is_correct: false, sort_order: q.options.length }).select().single()
    setQuestions(qs => qs.map(x => x.id === q.id ? { ...x, options: [...x.options, data] } : x))
  }

  async function delOption(q, oid) {
    await supabase.from('quiz_options').delete().eq('id', oid)
    setQuestions(qs => qs.map(x => x.id === q.id ? { ...x, options: x.options.filter(o => o.id !== oid) } : x))
  }

  function setOpt(qid, oid, patch) {
    setQuestions(qs => qs.map(q => q.id === qid ? { ...q, options: q.options.map(o => o.id === oid ? { ...o, ...patch } : o) } : q))
  }

  function markCorrect(qid, oid) {
    setQuestions(qs => qs.map(q => q.id === qid ? { ...q, options: q.options.map(o => ({ ...o, is_correct: o.id === oid })) } : q))
  }

  function flash(m) { setMsg(m); setTimeout(() => setMsg(''), 1800) }

  if (loading) return <p className="page-sub">Loading quiz…</p>

  async function savePerAttempt() {
    setPerSaving(true); setPerMsg('')
    const n = perAttempt === '' ? null : Math.max(1, parseInt(perAttempt, 10) || 0) || null
    const { error } = await supabase.from('courses').update({ questions_per_attempt: n }).eq('id', courseId)
    setPerSaving(false)
    if (error) { setPerMsg('Could not save: ' + error.message); return }
    setPerAttempt(n ? String(n) : '')
    setPerMsg('Saved ✓'); setTimeout(() => setPerMsg(''), 1800)
  }

  const poolNote = (() => {
    const n = parseInt(perAttempt, 10)
    if (!perAttempt || !n) return `Every attempt asks all ${questions.length} questions, shuffled.`
    if (n >= questions.length) return `You've set ${n} but the pool only has ${questions.length} — everyone gets all of them (shuffled) until you add more.`
    return `Each attempt draws ${n} random questions from your pool of ${questions.length} — different people (and retakes) get different questions in a different order.`
  })()

  return (
    <div>
      <div className="card" style={{ marginBottom: 14, borderColor: 'var(--accent)' }}>
        <b style={{ fontSize: 14 }}>🎲 Randomized question pool</b>
        <p className="page-sub" style={{ fontSize: 12.5, margin: '4px 0 10px' }}>
          Build a bigger pool than the quiz asks (e.g. 30 questions, ask 20). The server picks each attempt's
          questions at random, in random order, with shuffled answer choices — so answers can't be passed around.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <label style={{ fontSize: 13, fontWeight: 600 }}>Questions per attempt</label>
          <input type="number" min="1" value={perAttempt} onChange={e => setPerAttempt(e.target.value)} placeholder="all"
            style={{ width: 80, padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13.5, fontFamily: 'inherit' }} />
          <button className="btn btn-primary" style={{ fontSize: 12.5 }} onClick={savePerAttempt} disabled={perSaving}>{perSaving ? 'Saving…' : 'Save'}</button>
          {perMsg && <span className="page-sub" style={{ color: perMsg.startsWith('Saved') ? 'var(--passed)' : 'var(--failed)', fontSize: 12.5 }}>{perMsg}</span>}
        </div>
        <p className="page-sub" style={{ fontSize: 12, marginTop: 8 }}>{poolNote}</p>
      </div>

      {err && <div className="card" style={{ borderColor: 'var(--failed)', marginBottom: 12 }}><b style={{ color: 'var(--failed)' }}>Error.</b><p className="page-sub" style={{ marginTop: 6 }}>{err}</p></div>}

      {/* Surface incomplete questions here, where they can be fixed, rather
          than letting them reach an agent's quiz. */}
      {problems.length > 0 && (
        <div className="card" style={{ borderColor: 'var(--needed)', marginBottom: 12 }}>
          <b style={{ color: 'var(--needed)' }}>{problems.length} question{problems.length === 1 ? '' : 's'} need{problems.length === 1 ? 's' : ''} attention</b>
          <p className="page-sub" style={{ fontSize: 12.5, margin: '4px 0 8px' }}>
            Incomplete questions can't be answered correctly, so they count against agents. Fix these before publishing.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {problems.map((p, i) => (
              <span key={i} className="page-sub" style={{ fontSize: 12.5, color: 'var(--needed)' }}>• {p.msg}</span>
            ))}
          </div>
        </div>
      )}

      {questions.map((q, qi) => (
        <div className="card" key={q.id} style={{ marginBottom: 14, borderColor: badIds.has(q.id) ? 'var(--needed)' : undefined }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            <span style={{ width: 24, height: 24, borderRadius: '50%', background: 'var(--accent)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700, flex: 'none' }}>{qi + 1}</span>
            <input value={q.prompt} placeholder="Question prompt…"
              onChange={e => setQuestions(qs => qs.map(x => x.id === q.id ? { ...x, prompt: e.target.value } : x))}
              style={{ flex: 1, border: 0, borderBottom: '1px solid var(--line-soft)', fontSize: 15, fontWeight: 500, padding: '5px 0', outline: 'none', fontFamily: 'inherit' }} />
          </div>
          {q.options.map(o => (
            <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '5px 0' }}>
              <span onClick={() => markCorrect(q.id, o.id)} title="Mark correct"
                style={{ width: 20, height: 20, borderRadius: '50%', border: '2px solid ' + (o.is_correct ? 'var(--passed)' : 'var(--line)'), background: o.is_correct ? 'var(--passed)' : 'transparent', cursor: 'pointer', flex: 'none' }} />
              <input value={o.label} placeholder="Answer choice…" onChange={e => setOpt(q.id, o.id, { label: e.target.value })}
                style={{ flex: 1, border: 0, borderBottom: '1px solid transparent', fontSize: 14, padding: '4px 0', outline: 'none', fontFamily: 'inherit' }} />
              <button onClick={() => delOption(q, o.id)} style={{ border: 0, background: 'transparent', color: 'var(--ink-soft)', cursor: 'pointer', opacity: .5 }}>✕</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button className="btn btn-ghost" onClick={() => addOption(q)}>+ Add choice</button>
            <button className="btn btn-primary" onClick={() => saveQuestion(q)}>Save question</button>
            {msg && <span className="page-sub" style={{ color: 'var(--passed)', alignSelf: 'center' }}>{msg}</span>}
          </div>
        </div>
      ))}
      <button className="btn btn-cta" onClick={addQuestion}>+ Add question</button>
    </div>
  )
}
