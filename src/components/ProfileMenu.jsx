import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { loadPreviewAccounts, enterPreview, isPreviewing } from '../lib/rolePreview'
import useDismiss from '../lib/useDismiss'
import { isPortalStaff, PortalPopup } from './PortalMenu'
import { useWorkspace } from '../lib/workspace'
import { formatRole } from './Sidebar'
import ChangePassword from './ChangePassword'
import { TwoStepSettings } from './TwoStep'
import { useAdminNav } from './AdminSettings'
import { canAny, hasPerm, usingNewPermissions, isAccessOwner } from '../lib/permissions'
import { AssistantCard } from '../modules/OwnerSettings'
import { getTheme, setTheme, nextTheme, themeLabel } from '../lib/theme'
import { useLocation } from 'react-router-dom'
import { UsersIcon } from './HeaderIcons'
import { useProfileSetup } from '../lib/profileSetup'
import { useHolidayPicker, LABELS as HOLIDAY_LABELS } from './HolidayModes'
import { EyeIcon, MonitorIcon, UserIcon, GearIcon, HelpIcon, LogoutIcon, CaretIcon, ToolsIcon, ReportIcon, AdminIcon, BuildingIcon, MegaphoneIcon } from './HeaderIcons'

// ============================================================
// PROFILE MENU (top bar, upper right, 2026-11-02)
// Your photo or initials. Opens: View as · Portals · My Profile · Settings · Help & Support · Log out.
// View as and Portals moved here from the top bar with their rules unchanged:
//   • View as: admins only, and not while already previewing a role.
//   • Portals: Opsis staff (owner, admin, ASC, certification, quality, marketing, support), never agents, clients or
//     CSRs, and not while in training. Which portals appear still comes from the database (my_portals).
// ============================================================

export function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'U'
  if (parts.length === 1) return parts[0][0].toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export default function ProfileMenu() {
  const { user, isAdmin, appRole, inTraining, signOut, level, roles } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  // 12/7 Directory (Configuration › Profiles): the "See the Directory" box; people not on the new system = internal staff
  const profSetup = useProfileSetup()
  // 12/8 (Brittney): Clients is its own item here (moved out of Admin settings › Configuration)
  const showClients = usingNewPermissions() ? (hasPerm('clients.view') || hasPerm('settings.clients')) : canAny(appRole, 'clients.view_only')
  // 12/9 (Brittney): Updates is its own item here (moved out of Admin settings › Backend). Everyone reads updates;
  // the Updates page itself decides who can post, edit or archive.
  // 12/9 (Becky): Meetings and Polls & Surveys live under My Tools (out of the sidebar); same access as their pages.
  const showMeetings = usingNewPermissions() ? (hasPerm('meetings.view') || hasPerm('meetings.view_all')) : canAny(appRole, 'meetings')
  const showForms = usingNewPermissions() ? (hasPerm('forms.view') || hasPerm('forms.manage')) : canAny(appRole, 'forms')
  const showUpdates = usingNewPermissions() ? (hasPerm('updates.view') || hasPerm('updates.create')) : true
  const showDirectory = profSetup.directory?.on !== false && (usingNewPermissions() ? hasPerm('people.view') : !['client', 'csr', 'agent', 'trainee'].includes(String(appRole || '').toLowerCase()))   // agents don't get the Directory
  const [me, setMe] = useState({ full_name: '', avatar_url: '' })
  const [copiedId, setCopiedId] = useState(null)      // workspace whose link was just copied
  const copyPortalLink = (p) => {
    const link = window.location.origin + (p.url || `/opsis-qa?client=${p.client_id}`)
    navigator.clipboard?.writeText(link).then(() => { setCopiedId(p.client_id); setTimeout(() => setCopiedId(null), 1800) }, () => window.prompt('Copy this link:', link))
  }
  const [sub, setSub] = useState(null)                // 'viewas' | 'portals' | 'tools' | 'reports' | 'settings' | null
  const [accounts, setAccounts] = useState(null)
  // Workspace (11/27, Brittney): replaces "Portals". Pick a company to switch Command Center over to it,
  // or ⤢ to open that client's portal in a pop-up. No new tabs.
  const ws = useWorkspace()
  // Owner settings (12/14): owners see their Opsis Assistant in this menu; loaded when the menu opens.
  const owner = isAccessOwner()
  const acctWs = ws.id
  const [acct, setAcct] = useState(null)
  useEffect(() => {
    if (!open || !owner || !acctWs) return
    let on = true
    supabase.rpc('owner_account_get', { p_client: acctWs }).then(({ data }) => { if (on) setAcct(data || {}) })
    return () => { on = false }
  }, [open, owner, acctWs])
  const holidayPick = useHolidayPicker()
  const adminNav = useAdminNav()   // Admin settings (11/27): shown when there's at least one setup page this person can open
  // Turri settings (12/3, Brittney): her own item, since she's for all of Command Center. Same access as the /turri settings page.
  const canTurri = adminNav.some(g => g.items.some(i => i.to === '/turri'))
  // Settings moved here from the bottom of the sidebar (11/27): theme, menu style, page labels, password.
  const [theme, setThemeState] = useState(getTheme())
  const [pwOpen, setPwOpen] = useState(false)
  const [twoStepOpen, setTwoStepOpen] = useState(false)
  const location = useLocation()
  const portals = ws.list
  // Executive Desks (Becky 12/10) are workspaces too: each opens full-screen at /desk/<sub> (their own address once DNS is set).
  const [desks, setDesks] = useState(null)
  useEffect(() => {
    if (sub !== 'portals' || desks) return
    supabase.from('exec_desks').select('id, exec_name, org_name, portal_title, subdomain, logo_url, brand_primary').order('exec_name')
      .then(({ data }) => setDesks((data || []).map(x => ({ client_id: 'desk-' + x.id, name: x.portal_title || x.org_name || x.exec_name, logo_url: x.logo_url, accent: x.brand_primary,
        url: x.subdomain ? `/desk/${x.subdomain}` : `/exec-desk?desk=${x.id}` }))))
  }, [sub, desks])
  const portalErr = ''
  const [busy, setBusy] = useState(null)
  const [viewing, setViewing] = useState(null)        // portal shown in the big pop-up (kept here so it survives the menu closing)
  const wrapRef = useRef(null)
  const btnRef = useRef(null)
  const userId = user?.id || null

  const loadMe = useCallback(async () => {
    if (!userId) return
    const { data } = await supabase.from('profiles').select('full_name, avatar_url').eq('id', userId).maybeSingle()
    if (data) setMe({ full_name: data.full_name || '', avatar_url: data.avatar_url || '' })
  }, [userId])
  useEffect(() => { loadMe() }, [loadMe])
  useEffect(() => {
    const h = () => loadMe()          // a new photo or name shows up after the ↻ button or coming back to the tab
    window.addEventListener('cc:refresh', h); window.addEventListener('focus', h)
    return () => { window.removeEventListener('cc:refresh', h); window.removeEventListener('focus', h) }
  }, [loadMe])

  const close = useCallback(() => { setOpen(false); setSub(null) }, [])
  useDismiss(wrapRef, open, close)

  // 12/3: with Access & Permissions on, View as and the Workspace switcher each have their own boxes
  const canViewAs = (usingNewPermissions() ? hasPerm('viewas.use') : !!isAdmin) && !isPreviewing(userId)
  const canPortals = (usingNewPermissions() ? hasPerm('workspace.switcher') : isPortalStaff(isAdmin, appRole)) && !inTraining
  const canOpsisWs = !usingNewPermissions() || hasPerm('workspace.opsis')

  useEffect(() => {
    if (sub === 'viewas' && !accounts) loadPreviewAccounts().then(setAccounts)
  }, [sub, accounts])

  // 12/3 (Brittney): with Access & Permissions on, show the role(s) you hold there (Owner first) — that's what decides
  // what you can see and do. The old profile role ("Admin") is only used when that system isn't on.
  // My 2027 (12/28): only for people it has been opened to
  const [myYear, setMyYear] = useState(false)
  useEffect(() => { if (open && userId) supabase.rpc('my_year_info').then(({ data }) => setMyYear(!!data?.on)) }, [open, userId])
  const [accessRoles, setAccessRoles] = useState(null)
  useEffect(() => {
    if (!usingNewPermissions()) { setAccessRoles(null); return }
    let live = true
    if (!userId) return
    // their own access name (set on Access & Permissions → People) wins; else their role names; else "Custom access" if set by hand
    Promise.all([
      supabase.from('access_assignments').select('access_roles(name, is_owner, archived_at)').eq('profile_id', userId),
      supabase.from('access_person_settings').select('access_label').eq('profile_id', userId).maybeSingle(),
      supabase.from('access_overrides').select('id').eq('profile_id', userId).eq('effect', 'add').limit(1),
    ]).then(([ra, ps, ov]) => {
      if (!live) return
      const list = (ra.data || []).map(r => r.access_roles).filter(r => r && !r.archived_at)
        .sort((a, b) => (b.is_owner ? 1 : 0) - (a.is_owner ? 1 : 0)).map(r => r.name)
      const own = (ps.data?.access_label || '').trim()
      const isOwner = (ra.data || []).some(r => r.access_roles?.is_owner && !r.access_roles?.archived_at)
      setAccessRoles(own && !isOwner ? [own] : list.length ? [...new Set(list)] : (ov.data || []).length ? ['Custom access'] : null)
    })
    return () => { live = false }
  }, [userId, level, appRole])
  if (!userId) return null
  const name = me.full_name || user?.email?.split('@')[0] || 'User'
  const ini = initialsOf(name)
  // Role under your name (11/27, Brittney) — same wording as the sidebar's name card.
  // My Reports (11/27): Weekly Sync + End of Day Report, moved here from the sidebar's Team Updates. Same rules as before.
  const isOwnerish = level >= 100 || (roles || []).includes('owner')
  const canWeekly = usingNewPermissions() ? hasPerm('team.weekly_sync') : canAny(appRole, 'weekly_sync')
  const canEod = usingNewPermissions() ? (hasPerm('team.eod_submit') || hasPerm('team.eod_view'))
    : (isAdmin || isOwnerish || !String(appRole || '').toLowerCase().split(',').map(r => r.trim()).every(r => r === 'agent'))
  const oldLabel = (level >= 100 || (roles || []).includes('owner')) ? 'Owner' : isAdmin ? 'Admin' : formatRole(appRole)
  const roleLabel = accessRoles ? accessRoles.join(' & ') : oldLabel

  const go = (path) => { close(); navigate(path) }
  const pickRole = async (a) => {
    setBusy(a.role_key)
    try { await enterPreview(a.role_key) } catch (e) { window.alert(e.message); setBusy(null) }
  }
  const switchTo = (cid) => {
    close(); ws.set(cid)
    if (!cid && location.pathname.startsWith('/w/')) navigate('/overview')
  }
  const openPortalPop = (p) => { close(); setViewing(p) }

  const Avatar = ({ size }) => (
    <span className="hd-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden="true">
      {me.avatar_url ? <img src={me.avatar_url} alt="" /> : ini}
    </span>
  )

  return (
    <div ref={wrapRef} className="hd-profile">
      {/* 12/10 (Brittney): the workspace chip is gone. Workspaces open in a pop-up or a new tab; Command Center itself stays Opsis CX. */}
      <button ref={btnRef} type="button" className="hd-avatar-btn" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Account menu for ${name}, ${roleLabel}`} title={name}>
        <Avatar size={36} />
        <span className="hd-who">
          <b>{name}</b>
          <span>{roleLabel}</span>
        </span>
        <CaretIcon className="hd-avatar-caret" />
      </button>
      {open && (
        <div className="hd-menu" role="menu" aria-label="Account">
          <div className="hd-menu-head">
            <Avatar size={42} />
            <div className="hd-menu-who">
              <b>{name}</b>
              <span>{roleLabel}</span>
            </div>
          </div>
          <div className="hd-sep" />

          {canViewAs && (
            <>
              <button type="button" role="menuitem" className="hd-mi" onClick={() => setSub(s => s === 'viewas' ? null : 'viewas')} aria-expanded={sub === 'viewas'} title="See the app as another role">
                <EyeIcon /> <span className="hd-mi-label">View as</span> <CaretIcon className={'hd-mi-caret' + (sub === 'viewas' ? ' on' : '')} />
              </button>
              {sub === 'viewas' && (
                <div className="hd-sub" role="group" aria-label="View as">
                  <div className="hd-sub-note">Switch into that role's test account. You'll see exactly what they see.</div>
                  {!accounts && <div className="hd-sub-note">Loading…</div>}
                  {(accounts || []).map(a => (
                    <button key={a.role_key} type="button" role="menuitem" className="hd-mi hd-mi-sub" disabled={!!busy} onClick={() => pickRole(a)}>
                      {busy === a.role_key ? 'Switching…' : a.label}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {canPortals && (
            <>
              <button type="button" role="menuitem" className="hd-mi" onClick={() => setSub(s => s === 'portals' ? null : 'portals')} aria-expanded={sub === 'portals'} title="Switch which company you're working in">
                <MonitorIcon /> <span className="hd-mi-label">Workspace<small className="hd-ws-now">{ws.current ? ws.current.name : 'Opsis CX'}</small></span> <CaretIcon className={'hd-mi-caret' + (sub === 'portals' ? ' on' : '')} />
              </button>
              {sub === 'portals' && (
                <div className="hd-sub" role="group" aria-label="Workspace">
                  <div className="hd-sub-note">Open a company's workspace in a pop-up (⤢) or a new tab (↗), or copy a link straight to it (Link). Changes you make there are real.</div>
                  {portals === null && <div className="hd-sub-note">Loading…</div>}
                  {portals && portals.length === 0 && desks && desks.length === 0 && <div className="hd-sub-note">No client workspaces you can open yet.</div>}
                  {[...(portals || []), ...(desks || [])].map(p => (
                    <div key={p.client_id} className="hd-portal-row">
                      {/* 12/10 (Brittney): the name itself does nothing; use ⤢ or ↗ */}
                      <span className="hd-mi hd-mi-sub hd-portal" style={{ cursor: 'default' }}>
                        {p.logo_url
                          ? <img src={p.logo_url} alt="" className="hd-portal-logo" />
                          : <span className="hd-portal-logo hd-portal-init" style={{ background: p.accent || 'var(--accent)' }}>{(p.name || '?')[0]}</span>}
                        <span className="hd-portal-name">{p.name}</span>
                      </span>
                      <button type="button" className="hd-popbtn" onClick={() => openPortalPop(p)} title={`Open ${p.name} in a pop-up`} aria-label={`Open ${p.name} in a pop-up`}>⤢</button>
                      <a className="hd-popbtn" href={p.url || `/opsis-qa?client=${p.client_id}`} target="_blank" rel="noopener noreferrer" onClick={() => close()} title={`Open ${p.name} in a new tab`} aria-label={`Open ${p.name} in a new tab`} style={{ textDecoration: 'none' }}>↗</a>
                      {/* 12/18 (Becky): copy a link that opens this workspace directly (staff who can open it) */}
                      <button type="button" className="hd-popbtn" onClick={() => copyPortalLink(p)} title={`Copy a link straight to ${p.name}`} aria-label={`Copy link to ${p.name}`}
                        style={copiedId === p.client_id ? { background: 'var(--passed-bg)', color: 'var(--passed)', fontSize: 12 } : { fontSize: 12 }}>{copiedId === p.client_id ? 'Copied' : 'Link'}</button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {(canViewAs || canPortals) && <div className="hd-sep" />}

          <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/profile')}><UserIcon /> <span className="hd-mi-label">My Profile</span></button>
          {myYear && <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/my-2027')}><span aria-hidden="true" style={{ width: 18, textAlign: 'center' }}>✨</span> <span className="hd-mi-label">My 2027</span></button>}
          {showDirectory && <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/directory')}><UsersIcon /> <span className="hd-mi-label">Directory</span></button>}
          {/* 12/14 (Brittney): "Show me around" removed from this menu (the first-login tour still runs). */}
          {showClients && <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/clients')}><BuildingIcon /> <span className="hd-mi-label">Clients</span></button>}
          {showUpdates && <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/updates')}><MegaphoneIcon /> <span className="hd-mi-label">Updates</span></button>}
          <button type="button" role="menuitem" className="hd-mi" onClick={() => setSub(x => x === 'tools' ? null : 'tools')} aria-expanded={sub === 'tools'}><ToolsIcon /> <span className="hd-mi-label">My Tools</span> <CaretIcon className={'hd-mi-caret' + (sub === 'tools' ? ' on' : '')} /></button>
          {sub === 'tools' && (
            <div className="hd-sub" role="group" aria-label="My Tools">
              <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => go('/notes')}>My Notes</button>
              {showMeetings && <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => go('/meetings')}>Meetings</button>}
              {showForms && <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => go('/forms')}>Polls &amp; Surveys</button>}
              <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => {
                // Reminders open as a panel on My Profile (/profile#reminders)
                close()
                if (location.pathname === '/profile') window.dispatchEvent(new Event('cc:open-reminders'))
                else navigate('/profile#reminders')
              }}>Reminders</button>
            </div>
          )}
          {(canWeekly || canEod) && (<>
            <button type="button" role="menuitem" className="hd-mi" onClick={() => setSub(x => x === 'reports' ? null : 'reports')} aria-expanded={sub === 'reports'}><ReportIcon /> <span className="hd-mi-label">My Reports</span> <CaretIcon className={'hd-mi-caret' + (sub === 'reports' ? ' on' : '')} /></button>
            {sub === 'reports' && (
              <div className="hd-sub" role="group" aria-label="My Reports">
                {canWeekly && <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => go('/weekly-sync')}>Weekly Sync Report</button>}
                {canWeekly && <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => go('/goals')}>Team Goals</button>}
                {canEod && <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => go('/eod')}>End of Day Report</button>}
              </div>
            )}
          </>)}
          <button type="button" role="menuitem" className="hd-mi" onClick={() => setSub(x => x === 'settings' ? null : 'settings')} aria-expanded={sub === 'settings'}><GearIcon /> <span className="hd-mi-label">Settings</span> <CaretIcon className={'hd-mi-caret' + (sub === 'settings' ? ' on' : '')} /></button>
          {sub === 'settings' && (
            <div className="hd-sub" role="group" aria-label="Settings">
              <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => go('/settings')}>Timezone &amp; notifications</button>
              <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => { const t = nextTheme(theme); setTheme(t); setThemeState(t) }}>{themeLabel(theme)}</button>
              <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => { close(); setPwOpen(true) }}>Change password</button>
              <button type="button" role="menuitem" className="hd-mi hd-mi-sub" onClick={() => { close(); setTwoStepOpen(true) }}>Two-step sign-in</button>
            </div>
          )}
          {holidayPick && holidayPick.options.length > 1 && (<>
            {/* 12/9 (Brittney): the holiday look picker moved here from the top bar. Only you see your look. */}
            <button type="button" role="menuitem" className="hd-mi" onClick={() => setSub(x => x === 'holiday' ? null : 'holiday')} aria-expanded={sub === 'holiday'} title="Choose your holiday look (only you see it)">
              <span aria-hidden="true" style={{ width: 20, textAlign: 'center', fontSize: 16, lineHeight: 1, flex: 'none' }}>{(HOLIDAY_LABELS[holidayPick.value] || HOLIDAY_LABELS.off)[0]}</span> <span className="hd-mi-label">Holiday look</span> <CaretIcon className={'hd-mi-caret' + (sub === 'holiday' ? ' on' : '')} />
            </button>
            {sub === 'holiday' && (
              <div className="hd-sub" role="group" aria-label="Holiday look">
                {holidayPick.options.map(o => (
                  <button key={o.value} type="button" role="menuitemradio" aria-checked={holidayPick.value === o.value} className={'hd-mi hd-mi-sub' + (holidayPick.value === o.value ? ' hd-ws-on' : '')} onClick={() => holidayPick.onChange(o.value)}>
                    {(HOLIDAY_LABELS[o.value] || [''])[0]} {(HOLIDAY_LABELS[o.value] || ['', o.value])[1]}{o.preview ? ' (preview)' : ''}{holidayPick.value === o.value ? ' ✓' : ''}
                  </button>
                ))}
              </div>
            )}
          </>)}
          {adminNav.length > 0 && <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/admin')}><AdminIcon /> <span className="hd-mi-label">Admin settings</span></button>}
          {/* 12/14 (Brittney): Turri settings removed from this menu — it's in Admin settings › Configuration › Automations › Turri. */}
          <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/help')}><HelpIcon /> <span className="hd-mi-label">Help &amp; Support</span></button>
          {/* 12/14 (Brittney): Owner settings, its own section — owners only. Shows their Opsis Assistant too. */}
          {owner && (<>
            <div className="hd-sep" />
            <button type="button" role="menuitem" className="hd-mi" onClick={() => go('/owner-settings')}><span aria-hidden="true" style={{ width: 18, display: 'inline-block', textAlign: 'center' }}>👑</span> <span className="hd-mi-label">Owner settings</span></button>
            <div style={{ padding: '6px 14px 8px', fontSize: 12.5 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-soft)', marginBottom: 6 }}>Your Opsis Assistant</div>
              {acct === null ? <span style={{ color: 'var(--ink-soft)' }}>Loading…</span> : <AssistantCard a={acct?.assistant} compact />}
            </div>
          </>)}
          <div className="hd-sep" />
          <button type="button" role="menuitem" className="hd-mi" onClick={() => { close(); signOut() }}><LogoutIcon /> <span className="hd-mi-label">Log out</span></button>
        </div>
      )}
      {viewing && <PortalPopup portal={viewing} onClose={() => setViewing(null)} />}
      {pwOpen && <ChangePassword onClose={() => setPwOpen(false)} onDone={() => setPwOpen(false)} />}
      {twoStepOpen && <TwoStepSettings onClose={() => setTwoStepOpen(false)} />}
    </div>
  )
}
