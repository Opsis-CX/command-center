import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { hasPerm, usingNewPermissions } from './permissions'

// ============================================================
// Page settings + boxes for the Telephony pages (Brittney 12/7).
// usePageCfg(table, defaults): the page's single-row settings (Admin settings › Configuration), merged one level deep
// over today's defaults, so a missing or unreadable row = today's page.
// pbox(key, legacy): new permission system → the box; old system → today's rule (legacy).
// ============================================================

const merge = (d, c) => {
  const out = { ...d, ...(c || {}) }
  for (const k of Object.keys(d)) if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) out[k] = { ...d[k], ...((c || {})[k] || {}) }
  return out
}

export function usePageCfg(table, defaults) {
  const [cfg, setCfg] = useState(() => merge(defaults, null))
  useEffect(() => {
    let off = false
    supabase.from(table).select('cfg').eq('id', true).maybeSingle().then(({ data }) => { if (!off && data?.cfg) setCfg(merge(defaults, data.cfg)) })
    return () => { off = true }
  }, [table]) // eslint-disable-line react-hooks/exhaustive-deps
  return cfg
}

export const pbox = (key, legacy = true) => usingNewPermissions() ? hasPerm(key) : !!legacy
