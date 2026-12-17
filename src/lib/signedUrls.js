import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// 2026-12-17 (privacy): files in private storage areas open through short-lived signed links.
// useSignedUrls(bucket, paths) -> { [path]: url } (1 hour). Re-signs when the list of paths changes.
// Only works for files the signed-in person is allowed to read (the storage area's access rules decide).
const TTL = 3600
export function useSignedUrls(bucket, paths) {
  const key = (paths || []).filter(Boolean).join('|')
  const [map, setMap] = useState({})
  useEffect(() => {
    let alive = true
    const list = key ? key.split('|') : []
    if (!list.length) { setMap({}); return () => { alive = false } }
    supabase.storage.from(bucket).createSignedUrls(list, TTL).then(({ data }) => {
      if (!alive) return
      const m = {}
      for (const r of data || []) if (r?.signedUrl && r.path) m[r.path] = r.signedUrl
      setMap(m)
    })
    return () => { alive = false }
  }, [bucket, key])
  return map
}
export async function signedUrl(bucket, path) {
  if (!path) return null
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, TTL)
  return data?.signedUrl || null
}
