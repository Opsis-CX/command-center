// ============================================================
//  TOOLS ON/OFF (Brittney 12/3, STAGING)
//  Admin settings → Configuration → Tools on/off. Show or hide the tabs we've built, for the workspace you're in
//  (Opsis CX, or the client picked in Workspace). Nothing is deleted and no new tabs can be made here: a tab that's
//  off leaves the sidebar for everyone in that workspace and its page shows a "turned off" note instead.
//  Ready for plans: a tab that isn't in the workspace's plan shows locked ("Upgrade") and can't be turned on.
//  Permission: settings.tools (its own checkbox, unchecked for every role; Owners can always).
// ============================================================
import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { opsPerm } from '../lib/permissions'
import { useWorkspace } from '../lib/workspace'
import { useWorkspaceTabs, setWorkspaceTabsCache } from '../lib/workspaceTabs'
import { layoutToNav, useNavLayout } from '../components/Sidebar'

function Switch({ on, disabled, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ width: 46, height: 26, borderRadius: 999, border: 0, padding: 3, cursor: disabled ? 'not-allowed' : 'pointer', flex: '0 0 auto',
        background: on ? 'var(--accent)' : 'var(--line)', opacity: disabled ? .5 : 1, transition: 'background .15s' }}>
      <span style={{ display: 'block', width: 20, height: 20, borderRadius: 999, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)',
        transform: on ? 'translateX(20px)' : 'translateX(0)', transition: 'transform .15s' }} />
    </button>
  )
}

export default function ToolsOnOff() {
  const { name } = useWorkspace()
  const tabs = useWorkspaceTabs()
  const navLayout = useNavLayout()
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState(null)
  const canToggle = opsPerm('settings.tools_toggle')   // 12/3: seeing the page and turning tools on/off are separate boxes
  // every tab we've built, in the sidebar's groups (pages hidden in the Sidebar menu editor are listed too)
  const groups = layoutToNav(navLayout.layout ? { ...navLayout.layout, hidden: [] } : null, [])
  const offCount = groups.reduce((n, g) => n + g.items.reduce((m, it) => m + (it.type === 'section' ? it.children.filter(c => tabs.off.has(c.to)).length : (tabs.off.has(it.to) ? 1 : 0) + (it.subs || []).filter(c => tabs.off.has(c.to)).length), 0), 0)

  async function flip(path, label, on) {
    setBusy(path); setMsg(null)
    const { data, error } = await supabase.rpc('workspace_tabs_set', { p_ws: tabs.ws, p_path: path, p_enabled: on })
    setBusy(null)
    if (error) return setMsg({ kind: 'err', text: error.message })
    setWorkspaceTabsCache(tabs.ws, data)
    setMsg({ kind: 'ok', text: `${label} is now ${on ? 'on' : 'off'} for ${name || 'Opsis CX'}.` })
  }

  const Row = ({ it, indent }) => {
    const on = !tabs.off.has(it.to), locked = tabs.locked.has(it.to)
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 4px 10px ' + (indent ? 28 : 4) + 'px', borderTop: '1px solid var(--line)' }}>
        <span aria-hidden="true" style={{ width: 22, textAlign: 'center' }}>{it.ic}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14, color: on ? 'var(--ink)' : 'var(--ink-soft)' }}>{it.label}</div>
          {locked
            ? <div style={{ fontSize: 12, fontWeight: 700, color: '#7A4B00' }}>Not in your plan · Upgrade to add it</div>
            : !on && <div className="page-sub" style={{ fontSize: 12, margin: 0 }}>Hidden for everyone in this workspace</div>}
        </div>
        <Switch on={on && !locked} disabled={busy === it.to || (locked && !on) || !tabs.loaded || !canToggle} label={(on ? 'Turn off ' : 'Turn on ') + it.label}
          onChange={(v) => flip(it.to, it.label, v)} />
      </div>
    )
  }

  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <h1 className="page-title">Tools on/off</h1>
      <p className="page-sub">
        Show or hide the tools for <b>{name || 'Opsis CX'}</b>. A tool that's off disappears from the sidebar for everyone in this workspace and can't be opened, but nothing is deleted. Turn it back on any time. Change the workspace from your picture (top right) → Workspace.
      </p>
      <p className="page-sub" style={{ fontSize: 12.5 }}>{offCount ? `${offCount} turned off.` : 'Everything is on.'} People still only see the tools their role allows.</p>
      {!canToggle && <p className="page-sub" style={{ fontSize: 12.5 }}>You can see which tools are on, but you don't have the box to turn them on or off.</p>}
      {msg && <div className="card" style={{ padding: '10px 14px', marginBottom: 14, color: msg.kind === 'err' ? '#8A2A1B' : '#14623F', fontWeight: 600 }} role="status">{msg.text}</div>}

      {groups.map(g => (
        <section key={g.group} className="card" style={{ padding: '14px 18px', marginBottom: 14 }}>
          <h2 style={{ margin: '0 0 4px', fontSize: 13, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase' }}>{g.group || 'Menu'}</h2>
          {g.items.map(it => it.type === 'section'
            ? (
              <div key={it.key}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 4px', borderTop: '1px solid var(--line)' }}>
                  <span aria-hidden="true" style={{ width: 22, textAlign: 'center' }}>{it.ic}</span>
                  <b style={{ fontSize: 14 }}>{it.label}</b>
                  <span className="page-sub" style={{ fontSize: 12, margin: 0 }}>dropdown · turn its tabs on or off below</span>
                </div>
                {it.children.map(c => <Row key={c.to} it={c} indent />)}
              </div>
            )
            : <div key={it.to}><Row it={it} />{(it.subs || []).map(c => <Row key={c.to} it={c} indent />)}</div>)}
        </section>
      ))}

      {tabs.changes.length > 0 && (
        <section className="card" style={{ padding: '14px 18px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 800 }}>Recent changes</h2>
          {tabs.changes.slice(0, 15).map((c, i) => (
            <div key={i} style={{ fontSize: 13, padding: '6px 0', borderTop: i ? '1px solid var(--line)' : 0 }}>
              <b>{c.path}</b> turned {c.enabled ? 'on' : 'off'}{c.by ? ` by ${c.by}` : ''} · {new Date(c.at).toLocaleString()}
            </div>
          ))}
        </section>
      )}
    </div>
  )
}

// What someone sees if they open a page that's turned off for their workspace.
export function TabOff({ path }) {
  return (
    <div className="page" style={{ maxWidth: 640 }}>
      <div className="card" style={{ padding: 24 }}>
        <h1 className="page-title" style={{ fontSize: 22 }}>This tool is turned off</h1>
        <p className="page-sub" style={{ marginBottom: 0 }}>
          It's hidden for this workspace. An administrator can turn it back on in Admin settings → Configuration → Tools on/off.
          <span style={{ display: 'block', fontSize: 12, marginTop: 6 }}>{path}</span>
        </p>
      </div>
    </div>
  )
}
