import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

// 🔔 Hiring alerts (12/30): the hiring-related bell notifications, in one clean place on the
// Hiring page. Same notifications as the bell (marking read here marks them read there).
const TYPES = ['hiring', 'hiring_timeout', 'new_hire_survey', 'new_account']
const KIND = { hiring: '📋 Hiring', hiring_timeout: '⏳ Auto-closed', new_hire_survey: '📝 New-hire survey', new_account: '🆕 New account' }

function ago(iso) {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function useHiringAlertCount() {
  const { user } = useAuth()
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!user?.id) return
    const load = () => supabase.from('notifications').select('id', { count: 'exact', head: true })
      .eq('recipient_id', user.id).is('read_at', null).is('dismissed_at', null)
      .or(`type.in.(${TYPES.join(',')}),link.like./hiring*`)
      .then(({ count }) => setN(count || 0), () => {})
    load()
    const ch = supabase.channel(`hiring-alert-count:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${user.id}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [user?.id])
  return n
}

export default function HiringAlerts({ apps = [], onOpen }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [items, setItems] = useState(null)
  const [show, setShow] = useState('unread')   // unread | all

  const load = useCallback(async () => {
    if (!user?.id) return
    const { data } = await supabase.from('notifications').select('*')
      .eq('recipient_id', user.id).is('dismissed_at', null)
      .or(`type.in.(${TYPES.join(',')}),link.like./hiring*`)
      .order('created_at', { ascending: false }).limit(200)
    setItems(data || [])
  }, [user?.id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!user?.id) return
    const ch = supabase.channel(`hiring-alerts:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${user.id}` }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [user?.id, load])

  const markRead = async (ids) => {
    if (!ids.length) return
    const now = new Date().toISOString()
    setItems(prev => prev.map(n => ids.includes(n.id) ? { ...n, read_at: now } : n))
    await supabase.from('notifications').update({ read_at: now }).in('id', ids)
  }
  const archive = async (n, e) => {
    e.stopPropagation()
    setItems(prev => prev.filter(x => x.id !== n.id))
    await supabase.from('notifications').update({ dismissed_at: new Date().toISOString(), read_at: n.read_at || new Date().toISOString() }).eq('id', n.id)
  }
  // Clicking an alert about one applicant opens their card; otherwise follow the link.
  const open = (n) => {
    markRead([n.id])
    const text = `${n.title || ''} ${n.body || ''}`.toLowerCase()
    const hits = apps.filter(a => a.full_name && text.includes(a.full_name.toLowerCase()))
    if (hits.length === 1 && onOpen) return onOpen(hits[0])
    if (n.link && !n.link.startsWith('/hiring')) navigate(n.link)
  }

  if (items === null) return <p className="page-sub">Loading alerts…</p>
  const unread = items.filter(n => !n.read_at)
  const shown = show === 'unread' ? unread : items

  return (
    <div style={{ maxWidth: 820 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '6px 0 12px', flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}>
          {[['unread', `Unread (${unread.length})`], ['all', `All (${items.length})`]].map(([k, l]) => (
            <button key={k} onClick={() => setShow(k)} style={{ border: 0, padding: '6px 12px', fontFamily: 'inherit', fontSize: 13, fontWeight: 700, cursor: 'pointer', background: show === k ? 'var(--accent)' : 'var(--surface)', color: show === k ? '#fff' : 'var(--ink)' }}>{l}</button>
          ))}
        </div>
        {unread.length > 0 && <button className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => markRead(unread.map(n => n.id))}>Mark all read</button>}
        <span className="page-sub" style={{ fontSize: 12 }}>Hiring alerts from the bell, in one place. Click one to open that applicant.</span>
      </div>
      {shown.length === 0
        ? <div className="page-sub" style={{ padding: '24px 0' }}>{show === 'unread' ? "You're all caught up. 🎉" : 'No hiring alerts yet.'}</div>
        : <div style={{ display: 'grid', gap: 8 }}>
          {shown.map(n => (
            <div key={n.id} onClick={() => open(n)} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', border: '1px solid var(--line)', borderLeft: n.read_at ? '1px solid var(--line)' : '4px solid var(--accent)', background: 'var(--surface)', borderRadius: 10, padding: '10px 12px' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginBottom: 2 }}>{KIND[n.type] || '📋 Hiring'} · {ago(n.created_at)}</div>
                <div style={{ fontSize: 13.5, fontWeight: n.read_at ? 600 : 800 }}>{n.title}</div>
                {n.body && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 3, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{n.body}</div>}
              </div>
              <button title="Archive" onClick={(e) => archive(n, e)} style={{ border: 0, background: 'transparent', color: 'var(--ink-soft)', cursor: 'pointer', fontSize: 15, padding: 2 }}>✕</button>
            </div>
          ))}
        </div>}
    </div>
  )
}
