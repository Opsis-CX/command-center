import { supabase } from './supabase'

// 2026-12-17 (privacy): call recordings live in a private storage area, so a saved link can't be opened
// directly. This swaps it for a short-lived signed link (via callqa-recording) and opens that.
// The tab is opened first, inside the click, so the browser doesn't treat it as a pop-up.
export function openRecording(e, url) {
  if (e) { e.preventDefault(); e.stopPropagation() }
  if (!url) return
  const w = window.open('', '_blank')
  supabase.functions.invoke('callqa-recording', { body: { recording_url: url } })
    .then(({ data, error }) => {
      const u = !error && data && !(data instanceof Blob) && data.url ? data.url : null
      if (!u) { if (w) w.close(); alert("That recording couldn't be opened. Try again in a moment."); return }
      if (w) w.location.href = u; else window.open(u, '_blank', 'noopener')
    })
    .catch(() => { if (w) w.close() })
}
