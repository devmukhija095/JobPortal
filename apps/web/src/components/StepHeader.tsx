import {
  Bot,
  Compass,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Mail,
  Settings2,
  UserCircle2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import type { PlatformName } from '../types';
import { BrandLockup } from './BrandMark';

export type AppStep =
  | 'dashboard'
  | 'agent'
  | 'queue'
  | 'outreach'
  | 'platforms'
  | 'profile'
  | 'settings'
  | 'workspace';

interface AppShellProps {
  email: string;
  fullName?: string;
  activeStep: AppStep;
  selectedPlatform: PlatformName | null;
  selectedPlatformName: string | null;
  profileReady: boolean;
  waitingCount?: number;
  draftsCount?: number;
  totalAppliedCount: number;
  onLogout: () => void;
  children: ReactNode;
}

export function StepHeader({
  email,
  fullName,
  activeStep,
  profileReady,
  waitingCount = 0,
  draftsCount = 0,
  onLogout,
  children,
}: AppShellProps) {
  const navItems: Array<{
    id: AppStep;
    to: string;
    label: string;
    badge?: number;
    icon: typeof UserCircle2;
    readyDot?: boolean;
  }> = [
    { id: 'dashboard', to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    {
      id: 'agent',
      to: '/agent',
      label: 'Agent',
      badge: waitingCount > 0 ? waitingCount : undefined,
      icon: Bot,
    },
    { id: 'queue', to: '/queue', label: 'Job queue', icon: ListChecks },
    {
      id: 'outreach',
      to: '/outreach',
      label: 'Outreach',
      badge: draftsCount > 0 ? draftsCount : undefined,
      icon: Mail,
    },
    { id: 'platforms', to: '/platforms', label: 'Job sites', icon: Compass },
    { id: 'profile', to: '/profile', label: 'Profile', icon: UserCircle2, readyDot: profileReady },
    { id: 'settings', to: '/settings', label: 'Settings', icon: Settings2 },
  ];

  const displayName = fullName?.trim() || email.split('@')[0] || 'Account';
  const initials = displayName
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9FD] text-[#0F1B30] min-[861px]:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-[9px] focus:bg-[#204887] focus:px-3 focus:py-2 focus:text-[13px] focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>

      {/* Persistent Left Sidebar (desktop >= 861px) / Scrollable Top Bar (mobile < 861px) */}
      <aside className="flex shrink-0 flex-col gap-3 border-b border-[#DEE5F0] bg-white px-3.5 py-3 min-[861px]:sticky min-[861px]:top-0 min-[861px]:h-screen min-[861px]:w-[196px] min-[861px]:gap-5 min-[861px]:overflow-y-auto min-[861px]:border-b-0 min-[861px]:border-r min-[861px]:px-3 min-[861px]:py-4 min-[1181px]:w-[212px]">
        <div className="flex items-center justify-between gap-2 px-1 min-[861px]:px-2">
          <NavLink
            to="/dashboard"
            data-app-header-logo
            className="inline-flex shrink-0 items-center transition-opacity hover:opacity-85"
          >
            <BrandLockup tone="light" size="sm" />
          </NavLink>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1 rounded-[8px] px-2 py-1 text-[12px] font-medium text-[#204887] hover:bg-[#F1F5FC] min-[861px]:hidden"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>

        <nav
          aria-label="Main"
          className="flex gap-1 overflow-x-auto [scrollbar-width:none] min-[861px]:flex-col min-[861px]:gap-0.5"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeStep === item.id ||
              (item.id === 'agent' && activeStep === 'workspace');
            return (
              <NavLink
                key={item.id}
                to={item.to}
                className={`flex min-h-[36px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[9px] px-2.5 text-[13px] transition-colors ${
                  isActive
                    ? 'bg-[#EAF1FF] font-semibold text-[#204887]'
                    : 'font-medium text-[#45536B] hover:bg-[#F1F5FC] hover:text-[#0F1B30]'
                }`}
              >
                <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={1.8} />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span className="ml-auto min-w-[20px] rounded-full bg-[#204887] px-1.5 py-0.5 text-center text-[11px] font-semibold leading-none text-white tabular-nums">
                    {item.badge}
                  </span>
                )}
                {item.readyDot !== undefined && item.badge === undefined && (
                  <span
                    title={item.readyDot ? 'Profile ready' : 'Finish profile setup'}
                    className={`ml-auto h-2 w-2 shrink-0 rounded-full ${
                      item.readyDot ? 'bg-[#204887]' : 'bg-[#7D8AA1]'
                    }`}
                  />
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-auto hidden items-center gap-2.5 border-t border-[#DEE5F0] px-2 pt-3 min-[861px]:flex">
          <span
            aria-hidden="true"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#DCE8FF] text-[11.5px] font-semibold text-[#173566]"
          >
            {initials || 'AP'}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[12.5px] font-semibold text-[#0F1B30]">{displayName}</div>
            <button
              type="button"
              onClick={onLogout}
              className="mt-0.5 text-[11.5px] font-semibold text-[#204887] underline underline-offset-2 hover:text-[#173566]"
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main id="main-content" className="min-w-0 flex-1 px-4 py-4 min-[861px]:px-6 min-[861px]:py-5">
        <div className="mx-auto w-full max-w-[1200px]">{children}</div>
      </main>
    </div>
  );
}
