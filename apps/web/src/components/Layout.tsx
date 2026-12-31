import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Video,
  MonitorUp,
  FolderUp,
  MessageSquareText,
  History,
  UserCircle,
  Settings,
  ShieldCheck,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { ROLES } from '@connectdesk/shared';
import { useAuth } from '../lib/context.tsx';
import { isDesktop } from '../lib/api.ts';

export function Layout({ children }: { children: ReactNode }) {
  const { user, appConfig, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/meetings', label: 'Meetings', icon: Video },
    { to: '/screens', label: 'Screen Sharing', icon: MonitorUp },
    { to: '/files', label: 'File Sharing', icon: FolderUp },
    { to: '/live-text', label: 'Live Text', icon: MessageSquareText },
    { to: '/history', label: 'Meeting History', icon: History },
    ...(user?.role === ROLES.SUPER_ADMIN
      ? [{ to: '/admin', label: 'Admin Panel', icon: ShieldCheck }]
      : []),
    { to: '/profile', label: 'Profile', icon: UserCircle },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-navy-950 text-slate-200">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white shadow">
            {appConfig.appName.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="text-sm font-bold leading-tight text-white">{appConfig.appName}</div>
            <div className="text-[11px] text-slate-400">{isDesktop ? 'Desktop App' : 'Web Platform'}</div>
          </div>
        </div>
        <button
          type="button"
          className="rounded p-1 text-slate-400 lg:hidden"
          onClick={() => setMobileOpen(false)}
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                isActive
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`
            }
          >
            <item.icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3">
        <div className="mb-2 rounded-lg bg-white/5 px-3 py-2.5">
          <div className="truncate text-sm font-semibold text-white">{user?.fullName}</div>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-mono">{user?.userCode}</span>
            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-200">
              {user?.role.replace('_', ' ')}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-red-600/90 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-full overflow-hidden bg-slate-50">
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-semibold text-navy-950">{appConfig.appName}</span>
          <span className="font-mono text-xs text-slate-500">{user?.userCode}</span>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
