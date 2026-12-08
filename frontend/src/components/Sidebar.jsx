import { useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  QrCode,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { Avatar, Button, IconButton } from './ui.jsx';
import { ConfirmDialog } from './Modal.jsx';
import { ChangePasswordModal } from './ChangePasswordModal.jsx';
import { cx } from '../utils.js';

export const ADMIN_NAV = [
  { id: 'Events', label: 'Events', icon: CalendarDays },
  { id: 'Dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'Participants', label: 'Participants (attendees)', shortLabel: 'Participants', icon: Users },
  { id: 'Staff', label: 'Staff (volunteers)', shortLabel: 'Staff', icon: UserCog },
  { id: 'QR Cards', label: 'QR Cards', shortLabel: 'QR', icon: QrCode },
];

const STATUS_LABEL = { draft: 'Draft', active: 'Active', closed: 'Closed' };

export function ThemeToggle() {
  return null;
}

export function AdminLayout({
  user,
  onLogout,
  events,
  eventId,
  activeTab,
  onTabChange,
  children,
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const menuRef = useRef(null);
  const selected = events?.find((event) => event.id === eventId) || null;
  const activeMeta = ADMIN_NAV.find((item) => item.id === activeTab) || ADMIN_NAV[0];
  const mobilePrimary = ADMIN_NAV.filter((item) => ['Dashboard', 'Participants', 'Staff', 'QR Cards'].includes(item.id));
  const mobileMore = ADMIN_NAV.filter((item) => !mobilePrimary.some((primary) => primary.id === item.id));

  useEffect(() => {
    setDrawerOpen(false);
    setMoreOpen(false);
  }, [activeTab]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false);
    };
    const escape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  const chooseTab = (id) => {
    onTabChange(id);
    setDrawerOpen(false);
    setMoreOpen(false);
  };

  return (
    <div className="app-shell">
      {drawerOpen ? <button type="button" className="drawer-backdrop" aria-label="Close navigation" onClick={() => setDrawerOpen(false)} /> : null}

      <aside className={cx('sidebar', drawerOpen && 'drawer-open')} aria-label="Admin navigation">
        <div className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true"><QrCode size={20} /></span>
          <span className="brand-copy">
            <strong>EventFlow</strong>
            <small>Event operations</small>
          </span>
          <IconButton label="Close navigation" icon={X} onClick={() => setDrawerOpen(false)} className="sidebar-close" />
        </div>

        <nav className="sidebar-nav">
          <span className="sidebar-label">Workspace</span>
          {ADMIN_NAV.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              className={cx('nav-item', id === activeTab && 'is-active')}
              onClick={() => chooseTab(id)}
              aria-current={id === activeTab ? 'page' : undefined}
              title={label}
            >
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
              {id === 'Events' && events?.length ? <span className="nav-count">{events.length}</span> : null}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-block">
            <Avatar name={user.name} size="lg" />
            <div className="sidebar-user-copy">
              <strong>{user.name}</strong>
              <small>{user.role}</small>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            icon={KeyRound}
            onClick={() => setPasswordOpen(true)}
            className="sidebar-logout"
            aria-label="Change account password"
          >
            Change password
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            icon={LogOut}
            onClick={() => setLogoutOpen(true)}
            className="sidebar-logout"
            aria-label="Log out of EventFlow"
          >
            Logout
          </Button>
        </div>
      </aside>

      <div className="app-main">
        <header className="app-topbar">
          <div className="topbar-left">
            <IconButton label="Open navigation" icon={Menu} onClick={() => setDrawerOpen(true)} className="menu-toggle" />
            <div className="topbar-copy">
              <h1>{activeMeta.label}</h1>
              {selected ? (
                <div className="topbar-event-info">
                  <span className="topbar-event-badge" title={selected.name}>{selected.name}</span>
                  <span className="topbar-event-status">{STATUS_LABEL[selected.status] || selected.status}</span>
                </div>
              ) : (
                <p className="muted">Select an event to begin</p>
              )}
            </div>
          </div>
        </header>

        <nav className="breadcrumb" aria-label="Breadcrumb">
          <button type="button" onClick={() => chooseTab('Dashboard')} style={{ font: 'inherit', color: 'inherit' }}>Home</button>
          <span className="breadcrumb-sep" aria-hidden="true">/</span>
          <span className="breadcrumb-current" aria-current="page">{activeMeta.label}</span>
        </nav>

        <main className="page">
          <div className="page-container" key={activeTab}>{children}</div>
        </main>
      </div>

      {logoutOpen && (
        <ConfirmDialog
          open
          title="Log out of EventFlow?"
          message="You will be signed out and returned to the login page."
          confirmLabel="Logout"
          cancelLabel="Cancel"
          danger
          onCancel={() => setLogoutOpen(false)}
          onConfirm={() => { setLogoutOpen(false); onLogout(); }}
        />
      )}

      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />

      <nav className="mobile-tabbar" aria-label="Admin navigation">
        {mobilePrimary.map(({ id, label, shortLabel, icon: Icon }) => (
          <button
            type="button"
            key={id}
            className={cx('mobile-tab', id === activeTab && 'is-active')}
            onClick={() => chooseTab(id)}
            aria-current={id === activeTab ? 'page' : undefined}
            aria-label={label}
          >
            <Icon size={22} aria-hidden="true" />
            <span>{shortLabel || label}</span>
          </button>
        ))}
        <button
          type="button"
          className={cx('mobile-tab', mobileMore.some((item) => item.id === activeTab) && 'is-active')}
          onClick={() => setMoreOpen((open) => !open)}
          aria-expanded={moreOpen}
          aria-label="More navigation options"
        >
          <MoreHorizontal size={22} aria-hidden="true" />
          <span>More</span>
        </button>
        {moreOpen ? (
          <div
            className="avatar-menu mobile-more-sheet"
            role="menu"
            aria-label="More options"
            style={{
              position: 'fixed',
              left: 12,
              right: 12,
              bottom: 'calc(88px + env(safe-area-inset-bottom))',
              zIndex: 500,
              width: 'auto',
              maxWidth: 340,
            }}
          >
            <div className="avatar-menu-head">
              <Avatar name={user.name} size="lg" />
              <div>
                <strong>{user.name}</strong>
                <br />
                <small>{user.role}</small>
              </div>
            </div>
            {mobileMore.map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                key={id}
                role="menuitem"
                className="avatar-menu-item"
                onClick={() => chooseTab(id)}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
            <button
              type="button"
              role="menuitem"
              className="avatar-menu-item"
              onClick={() => { setMoreOpen(false); setPasswordOpen(true); }}
            >
              <KeyRound size={18} aria-hidden="true" />
              <span>Change password</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="avatar-menu-item sidebar-logout-item"
              onClick={() => { setMoreOpen(false); setLogoutOpen(true); }}
            >
              <LogOut size={18} aria-hidden="true" />
              <span>Logout</span>
            </button>
          </div>
        ) : null}
      </nav>
    </div>
  );
}
