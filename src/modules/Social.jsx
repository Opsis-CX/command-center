import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Toast, panel } from './financeBits'
import { usePageCfg, pbox } from '../lib/pageCfg'

// 12/7 (Brittney): Configuration › Social + boxes social.*. Old permission system = today (everyone who can open Social can do everything).
export const SOCIAL_DEF = { tabs: { upcoming: true, drafts: true, posted: true, failed: true }, show: { link: true, campaign: true, post_now: true, duplicate: true }, hours_ahead: 1 }
let SOCFG = SOCIAL_DEF

// ============================================================
// SOCIAL (2026-12-03, Becky)
// One place to schedule posts for each brand (Opsis CX, MyStory2Color, ...).
// Connect a brand's Facebook Page + linked Instagram Business account, write a post, add images,
// pick accounts and a time. A 5-minute job (social-publish edge function) posts it.
// Admins + people in social_users (RLS on can_use_social(), 2026-12-04). Anyone with access can also
// connect / disconnect accounts (social-connect checks can_use_social()). Page tokens never reach the browser.
// Instagram needs at least one image; images are converted to JPEG on upload (Instagram only takes JPEG).
// ============================================================

const NET = { facebook: { label: 'Facebook', ic: '📘' }, instagram: { label: 'Instagram', ic: '📸' } }
const STATUS = {
  draft: ['Draft', '#6B7280'], scheduled: ['Scheduled', '#2563EB'], publishing: ['Posting…', '#D97706'],
  published: ['Posted', '#059669'], partial: ['Partly posted', '#D97706'], failed: ['Failed', '#DC2626'], canceled: ['Canceled', '#6B7280'],
}
const TABS = [
  ['upcoming', 'Upcoming', ['scheduled', 'publishing']],
  ['drafts', 'Drafts', ['draft']],
  ['posted', 'Posted', ['published', 'partial']],
  ['failed', 'Needs attention', ['failed', 'partial']],
]
const IG_MAX = 2200

const btn = { border: '1px solid var(--line)', background: 'var(--surface)', color: 'inherit', borderRadius: 8, padding: '7px 12px', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }
const primary = { ...btn, background: 'var(--brand, #1F6F5C)', borderColor: 'transparent', color: '#fff' }
const input = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'inherit', background: 'var(--surface)', color: 'inherit' }

const pad = n => String(n).padStart(2, '0')
const toLocalInput = d => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}` }
const fmtWhen = d => d ? new Date(d).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No time set'
const dayKey = d => d ? new Date(d).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }) : 'Unscheduled'

const blank = () => {
  const t = new Date(Date.now() + (Number(SOCFG.hours_ahead) || 1) * 60 * 60 * 1000); t.setMinutes(0, 0, 0)
  return { id: null, caption: '', image_urls: [], link_url: '', account_ids: [], when: toLocalInput(t), campaign: '' }
}

// Re-encode any image as JPEG (max 2048px) so Instagram accepts it.
async function toJpeg(file) {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url })
    const scale = Math.min(1, 2048 / Math.max(img.width, img.height))
    const c = document.createElement('canvas')
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale)
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height)
    return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92))
  } finally { URL.revokeObjectURL(url) }
}

export default function Social() {
  const [brands, setBrands] = useState([])
  const [brandId, setBrandId] = useState(() => { try { return localStorage.getItem('social.brand') || '' } catch { return '' } })
  const [accounts, setAccounts] = useState([])
  const [posts, setPosts] = useState([])
  const [configured, setConfigured] = useState(null)
  SOCFG = usePageCfg('social_settings', SOCIAL_DEF)
  const canConnect = pbox('social.accounts') // old system: anyone who can open Social (2026-12-04)
  const canBrands = pbox('social.brands'), canPostNow = pbox('social.post_now') && SOCFG.show.post_now !== false, canDelete = pbox('social.delete')
  const myTabs = TABS.filter(t => SOCFG.tabs[t[0]] !== false)
  const [pickTab, setTab] = useState('upcoming')
  const tab = myTabs.some(t => t[0] === pickTab) ? pickTab : (myTabs[0] || TABS[0])[0]
  const [f, setF] = useState(blank())
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [toast, setToast] = useState('')
  const fileRef = useRef(null)
  const [open, setOpen] = useState(false) // post editor pop-up
  const timer = useRef(null)
  const flash = t => { setToast(t); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(''), 3500) }

  const loadBrands = useCallback(async () => {
    const { data } = await supabase.from('social_brands').select('*').order('name')
    setBrands(data || [])
    if (data?.length && !data.find(b => b.id === brandId)) setBrandId(data[0].id)
  }, [brandId])

  const loadBrand = useCallback(async () => {
    if (!brandId) { setAccounts([]); setPosts([]); return }
    const [a, p] = await Promise.all([
      supabase.from('social_accounts').select('*').eq('brand_id', brandId).neq('status', 'disconnected').order('network'),
      supabase.from('social_posts').select('*').eq('brand_id', brandId).neq('status', 'canceled').order('scheduled_at', { ascending: true, nullsFirst: false }).order('id').limit(500),
    ])
    setAccounts(a.data || []); setPosts(p.data || [])
  }, [brandId])

  useEffect(() => { loadBrands() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem('social.brand', brandId) } catch { /* ignore */ } loadBrand(); setF(blank()); setOpen(false) }, [brandId, loadBrand])
  useEffect(() => {
    if (canConnect) supabase.functions.invoke('social-connect', { body: { op: 'status' } }).then(({ data }) => setConfigured(!!data?.configured))
    const q = new URLSearchParams(window.location.search)
    if (q.get('connected')) { flash(`Connected ${q.get('connected')} account(s).`); window.history.replaceState({}, '', window.location.pathname) }
  }, [])
  // Refresh while something is posting.
  useEffect(() => {
    if (!posts.some(p => p.status === 'publishing')) return
    const t = setInterval(loadBrand, 5000); return () => clearInterval(t)
  }, [posts, loadBrand])

  const acctById = useMemo(() => Object.fromEntries(accounts.map(a => [a.id, a])), [accounts])
  const set = (k, v) => setF(p => ({ ...p, [k]: v }))

  // Inline box instead of window.prompt (the desktop app doesn't support browser prompts).
  const [brandDraft, setBrandDraft] = useState(null)
  async function newBrand() {
    const name = brandDraft
    if (!name?.trim()) return
    const { data, error } = await supabase.from('social_brands').insert({ name: name.trim() }).select().single()
    if (error) return setErr(error.message)
    setBrands(b => [...b, data].sort((x, y) => x.name.localeCompare(y.name))); setBrandId(data.id); setBrandDraft(null)
  }

  async function connect() {
    setErr(''); setBusy('connect')
    const { data, error } = await supabase.functions.invoke('social-connect', { body: { op: 'start', brand_id: brandId, return_url: window.location.origin + '/social' } })
    setBusy('')
    if (error || !data?.url) return setErr(data?.error || 'Couldn’t start the Facebook connection.')
    window.location.href = data.url
  }

  async function disconnect(a) {
    if (!window.confirm(`Disconnect ${a.name}? Scheduled posts for it will fail until you reconnect.`)) return
    await supabase.functions.invoke('social-connect', { body: { op: 'disconnect', account_id: a.id } })
    loadBrand()
  }

  async function addImages(files) {
    setErr(''); setBusy('upload')
    try {
      const urls = []
      for (const file of files) {
        const blob = await toJpeg(file)
        const path = `${brandId}/${crypto.randomUUID()}.jpg`
        const { error } = await supabase.storage.from('social-media').upload(path, blob, { contentType: 'image/jpeg' })
        if (error) throw error
        urls.push(supabase.storage.from('social-media').getPublicUrl(path).data.publicUrl)
      }
      setF(p => ({ ...p, image_urls: [...p.image_urls, ...urls].slice(0, 10) }))
    } catch (e) { setErr(e.message || 'Upload failed.') }
    setBusy(''); if (fileRef.current) fileRef.current.value = ''
  }

  function problems(status) {
    const out = []
    if (!f.caption.trim() && !f.image_urls.length) out.push('Add a caption or an image.')
    if (status !== 'draft') {
      if (!f.account_ids.length) out.push('Pick at least one account.')
      if (f.account_ids.some(id => acctById[id]?.network === 'instagram') && !f.image_urls.length) out.push('Instagram needs at least one image.')
      if (status === 'scheduled' && (!f.when || new Date(f.when) < new Date(Date.now() - 60000))) out.push('Pick a time in the future.')
    }
    if (f.caption.length > IG_MAX && f.account_ids.some(id => acctById[id]?.network === 'instagram')) out.push(`Instagram captions max out at ${IG_MAX} characters.`)
    return out
  }

  async function save(status, postNow = false) {
    const p = problems(postNow ? 'now' : status)
    if (p.length) return setErr(p.join(' '))
    setErr(''); setBusy('save')
    const row = {
      brand_id: brandId, caption: f.caption, image_urls: f.image_urls, link_url: f.link_url.trim() || null,
      account_ids: f.account_ids, campaign: f.campaign.trim() || null, status: postNow ? 'draft' : status,
      scheduled_at: postNow ? new Date().toISOString() : (f.when ? new Date(f.when).toISOString() : null),
      results: {}, error: null,
    }
    const q = f.id ? supabase.from('social_posts').update(row).eq('id', f.id).select().single() : supabase.from('social_posts').insert(row).select().single()
    const { data, error } = await q
    if (error) { setBusy(''); return setErr(error.message) }
    if (postNow) {
      const r = await supabase.functions.invoke('social-publish', { body: { op: 'publish_now', post_id: data.id } })
      flash(r.data?.status === 'published' ? 'Posted!' : r.data?.status ? 'Some accounts failed — see Needs attention.' : (r.data?.error || 'Couldn’t post.'))
    } else flash(status === 'draft' ? 'Draft saved.' : `Scheduled for ${fmtWhen(row.scheduled_at)}.`)
    setBusy(''); setF(blank()); setOpen(false); loadBrand()
  }

  function openNew() { setErr(''); setF(blank()); setOpen(true) }
  function closeEditor() { setOpen(false); setF(blank()); setErr('') }
  // Esc closes the pop-up.
  useEffect(() => {
    if (!open) return
    const k = e => { if (e.key === 'Escape' && !busy) closeEditor() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [open, busy]) // eslint-disable-line react-hooks/exhaustive-deps

  function edit(p, copy = false) {
    setErr('')
    setF({
      id: copy ? null : p.id, caption: p.caption, image_urls: p.image_urls || [], link_url: p.link_url || '',
      account_ids: (p.account_ids || []).filter(id => acctById[id]), campaign: p.campaign || '',
      when: copy || !p.scheduled_at ? blank().when : toLocalInput(p.scheduled_at),
    })
    setOpen(true)
  }

  async function retry(p) {
    setBusy(p.id)
    const r = await supabase.functions.invoke('social-publish', { body: { op: 'publish_now', post_id: p.id } })
    setBusy(''); flash(r.data?.status === 'published' ? 'Posted!' : (r.data?.error || 'Still failing — see the error on the post.')); loadBrand()
  }

  async function remove(p) {
    if (!window.confirm('Delete this post from the queue? (Anything already posted stays on Facebook/Instagram.)')) return
    await supabase.from('social_posts').update({ status: 'canceled' }).eq('id', p.id); loadBrand()
  }

  const shown = posts.filter(p => TABS.find(t => t[0] === tab)[2].includes(p.status))
  if (tab === 'posted') shown.reverse()
  const groups = shown.reduce((m, p) => { const k = dayKey(p.scheduled_at); (m[k] = m[k] || []).push(p); return m }, {})
  const count = k => posts.filter(p => TABS.find(t => t[0] === k)[2].includes(p.status)).length

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: '8px 4px 40px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <h1 className="page-title" style={{ margin: 0 }}>Social</h1>
        <select value={brandId} onChange={e => setBrandId(e.target.value)} style={{ ...input, width: 'auto', fontWeight: 700 }}>
          {!brands.length && <option value="">No brands yet</option>}
          {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        {!canBrands ? null : brandDraft === null
          ? <button style={btn} onClick={() => setBrandDraft('')}>+ New brand</button>
          : <span style={{ display: 'inline-flex', gap: 6 }}>
              <input autoFocus value={brandDraft} onChange={e => setBrandDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') newBrand(); if (e.key === 'Escape') setBrandDraft(null) }}
                placeholder="Brand name, e.g. MyStory2Color" style={{ ...input, width: 240 }} />
              <button style={primary} onClick={newBrand} disabled={!brandDraft.trim()}>Add</button>
              <button style={btn} onClick={() => setBrandDraft(null)}>Cancel</button>
            </span>}
      </div>

      {err && !open && <div role="alert" style={{ ...panel, borderColor: '#FCA5A5', color: 'light-dark(#B91C1C, #F87171)', marginBottom: 12, padding: '10px 14px' }}>{err}</div>}

      {!brandId ? (
        <div style={panel}>Create a brand to get started (for example, <b>MyStory2Color</b>). Each brand gets its own connected accounts and post queue.</div>
      ) : (
        <>
          <div style={{ ...panel, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <b style={{ marginRight: 4 }}>Accounts</b>
              {accounts.map(a => (
                <span key={a.id} title={a.last_error || ''} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid var(--line)', borderRadius: 999, padding: '4px 10px', fontSize: 13, borderColor: a.status === 'error' ? '#FCA5A5' : 'var(--line)' }}>
                  {a.picture_url ? <img src={a.picture_url} alt="" style={{ width: 18, height: 18, borderRadius: '50%' }} /> : NET[a.network].ic}
                  {NET[a.network].ic} {a.handle || a.name}{a.status === 'error' && ' ⚠️'}
                  {canConnect && <button onClick={() => disconnect(a)} title="Disconnect" style={{ border: 0, background: 'none', cursor: 'pointer', color: 'inherit', opacity: 0.6, padding: 0 }}>×</button>}
                </span>
              ))}
              {!accounts.length && <span style={{ opacity: 0.7, fontSize: 13 }}>None connected yet.</span>}
              {canConnect ? <button style={{ ...primary, marginLeft: 'auto' }} disabled={busy === 'connect' || configured === false} onClick={connect}>
                {accounts.length ? 'Reconnect / add Pages' : 'Connect Facebook & Instagram'}
              </button> : <span style={{ marginLeft: 'auto', fontSize: 13, opacity: 0.7 }}>An admin connects accounts.</span>}
            </div>
            {canConnect && configured === false && <div style={{ fontSize: 13, marginTop: 8, opacity: 0.8 }}>Waiting on setup: the Meta app ID and secret need to be saved in integration_secrets (meta_app_id, meta_app_secret).</div>}
          </div>

          {open && (
          <div className="modal-back open">
          <div className="modal" role="dialog" aria-label={f.id ? 'Edit post' : 'New post'} style={{ width: 680 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>{f.id ? 'Edit post' : 'New post'}</h2>
              <button onClick={closeEditor} disabled={!!busy} title="Close" aria-label="Close" style={{ ...btn, padding: '2px 10px', fontSize: 18, lineHeight: 1 }}>×</button>
            </div>
            {err && <div role="alert" style={{ border: '1px solid #FCA5A5', borderRadius: 8, color: 'light-dark(#B91C1C, #F87171)', marginBottom: 10, padding: '8px 12px', fontSize: 13 }}>{err}</div>}
            <textarea autoFocus value={f.caption} onChange={e => set('caption', e.target.value)} rows={6} placeholder="Write your caption… emojis and #hashtags welcome" style={{ ...input, resize: 'vertical' }} />
            <div style={{ fontSize: 12, opacity: 0.65, textAlign: 'right', color: f.caption.length > IG_MAX ? '#DC2626' : undefined }}>{f.caption.length} / {IG_MAX}</div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0 12px' }}>
              {f.image_urls.map((u, i) => (
                <div key={u} style={{ position: 'relative' }}>
                  <img src={u} alt="" style={{ width: 92, height: 92, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--line)' }} />
                  <button onClick={() => set('image_urls', f.image_urls.filter((_, j) => j !== i))} style={{ position: 'absolute', top: 3, right: 3, ...btn, padding: '0 6px', fontSize: 12 }}>×</button>
                </div>
              ))}
              {f.image_urls.length < 10 && (
                <label style={{ width: 92, height: 92, border: '2px dashed var(--line)', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: 12, textAlign: 'center', opacity: 0.8 }}>
                  {busy === 'upload' ? 'Uploading…' : '+ Add images'}
                  <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={e => e.target.files?.length && addImages([...e.target.files])} />
                </label>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 12 }}>
              {SOCFG.show.link !== false && <label style={{ fontSize: 13 }}>Link (optional, added on Facebook)<input value={f.link_url} onChange={e => set('link_url', e.target.value)} placeholder="https://mystory2color.com" style={input} /></label>}
              {SOCFG.show.campaign !== false && <label style={{ fontSize: 13 }}>Campaign tag (optional)<input value={f.campaign} onChange={e => set('campaign', e.target.value)} placeholder="Christmas 2026" style={input} /></label>}
              <label style={{ fontSize: 13 }}>Post at<input type="datetime-local" value={f.when} onChange={e => set('when', e.target.value)} style={input} /></label>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              {accounts.map(a => {
                const on = f.account_ids.includes(a.id)
                return (
                  <button key={a.id} onClick={() => set('account_ids', on ? f.account_ids.filter(x => x !== a.id) : [...f.account_ids, a.id])}
                    style={{ ...btn, borderColor: on ? 'var(--brand, #1F6F5C)' : 'var(--line)', background: on ? 'light-dark(#E7F3EF, #1d3a33)' : 'var(--surface)' }}>
                    {on ? '✓ ' : ''}{NET[a.network].ic} {a.handle || a.name}
                  </button>
                )
              })}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button style={primary} disabled={!!busy} onClick={() => save('scheduled')}>{f.id ? 'Save & schedule' : 'Schedule'}</button>
              <button style={btn} disabled={!!busy} onClick={() => save('draft')}>Save draft</button>
              {canPostNow && <button style={btn} disabled={!!busy} onClick={() => window.confirm('Post this right now?') && save('scheduled', true)}>Post now</button>}
              <button style={{ ...btn, marginLeft: 'auto' }} disabled={!!busy} onClick={closeEditor}>Cancel</button>
            </div>
          </div>
          </div>
          )}

          <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            {myTabs.map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} style={{ ...btn, ...(tab === k ? { background: 'var(--ink)', color: '#fff', borderColor: 'transparent' } : {}) }}>
                {label} {count(k) ? `(${count(k)})` : ''}
              </button>
            ))}
            <button style={{ ...primary, marginLeft: 'auto' }} onClick={openNew}>+ New post</button>
          </div>

          {!shown.length && <div style={{ ...panel, opacity: 0.75 }}>Nothing here yet.</div>}
          {Object.entries(groups).map(([day, list]) => (
            <div key={day} style={{ marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.4, opacity: 0.7, margin: '0 0 6px' }}>{day}</div>
              {list.map(p => {
                const [sl, sc] = STATUS[p.status] || [p.status, '#6B7280']
                return (
                  <div key={p.id} style={{ ...panel, display: 'flex', gap: 14, marginBottom: 8, padding: 14 }}>
                    {p.image_urls?.[0]
                      ? <img src={p.image_urls[0]} alt="" style={{ width: 76, height: 76, objectFit: 'cover', borderRadius: 8, flex: 'none' }} />
                      : <div style={{ width: 76, height: 76, borderRadius: 8, background: 'var(--line)', flex: 'none' }} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                        <b>{fmtWhen(p.scheduled_at)}</b>
                        <span style={{ color: sc, fontWeight: 700 }}>● {sl}</span>
                        {p.image_urls?.length > 1 && <span style={{ opacity: 0.7 }}>{p.image_urls.length} images</span>}
                        {p.campaign && <span style={{ opacity: 0.7 }}>#{p.campaign}</span>}
                      </div>
                      <div style={{ fontSize: 14, margin: '4px 0 6px', whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.caption || <i style={{ opacity: 0.6 }}>(no caption)</i>}</div>
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }}>
                        {(p.account_ids || []).map(id => {
                          const a = acctById[id]; const r = p.results?.[id]
                          return (
                            <span key={id} title={r?.error || ''} style={{ color: r ? (r.ok ? '#059669' : '#DC2626') : undefined }}>
                              {a ? `${NET[a.network].ic} ${a.handle || a.name}` : 'Removed account'}
                              {r?.ok && r.url && <> · <a href={r.url} target="_blank" rel="noreferrer">view</a></>}
                              {r && !r.ok && ` — ${r.error}`}
                            </span>
                          )
                        })}
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 'none' }}>
                      {['draft', 'scheduled', 'failed'].includes(p.status) && <button style={btn} onClick={() => edit(p)}>Edit</button>}
                      {['failed', 'partial'].includes(p.status) && canPostNow && <button style={btn} disabled={busy === p.id} onClick={() => retry(p)}>{busy === p.id ? 'Posting…' : 'Retry'}</button>}
                      {SOCFG.show.duplicate !== false && <button style={btn} onClick={() => edit(p, true)}>Duplicate</button>}
                      {p.status !== 'publishing' && canDelete && <button style={btn} onClick={() => remove(p)}>Delete</button>}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </>
      )}
      <Toast text={toast} />
    </div>
  )
}
