import { Compass, LayoutDashboard, LogOut, Mail, Menu, Settings2, UserCircle2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { springs } from '../lib/motion-tokens';
import type { PlatformName } from '../types';
import { BrandLockup } from './BrandMark';

export type AppStep = 'dashboard' | 'profile' | 'platforms' | 'workspace' | 'outreach' | 'settings';

interface AppShellProps {
  email: string;
  fullName?: string;
  activeStep: AppStep;
  selectedPlatform: PlatformName | null;
  selectedPlatformName: string | null;
  profileReady: boolean;
  totalAppliedCount: number;
  onLogout: () => void;
  children: ReactNode;
}

export function StepHeader({
  email,
  fullName,
  activeStep,
  profileReady,
  totalAppliedCount,
  onLogout,
  children,
}: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const navItems: Array<{
    id: AppStep;
    to: string;
    label: string;
    badge?: string;
    icon: typeof UserCircle2;
    readyDot?: boolean;
  }> = [
    {
      id: 'dashboard',
      to: '/dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
    },
    {
      id: 'outreach',
      to: '/outreach',
      label: 'Outreach',
      icon: Mail,
    },
    {
      id: 'platforms',
      to: '/platforms',
      label: 'Platforms',
      badge: totalAppliedCount > 0 ? `${totalAppliedCount}` : undefined,
      icon: Compass,
    },
    {
      id: 'profile',
      to: '/profile',
      label: 'Profile',
      icon: UserCircle2,
      readyDot: profileReady,
    },
    {
      id: 'settings',
      to: '/settings',
      label: 'Settings',
      icon: Settings2,
    },
  ];

  const initials = (fullName?.trim() || email)
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip text-[#1A1B21]">
      {/* Subtle fixed ambient architectural watermark across all signed-in screens */}
      <img
        src="/app-bg-watermark.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 h-full w-full select-none object-cover object-center opacity-80"
      />

      {/* Frosted Floating Top Shell */}
      <header className="sticky top-0 z-40 border-b border-[#E1E1EF]/65 bg-[#FAF8FF]/82 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1380px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Toggle navigation"
              className="ap-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1E1EF] bg-white text-[#00236F] shadow-2xs hover:bg-[#F4F3FA] lg:hidden"
            >
              {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <NavLink
              to="/dashboard"
              data-app-header-logo
              className="inline-flex shrink-0 items-center gap-2 text-left transition-opacity duration-150 hover:opacity-85"
            >
              <BrandLockup tone="light" size="sm" />
            </NavLink>
          </div>

          {/* Stable Floating Pill Dock (fixed labels prevent hydration pill collisions) */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-0.5 rounded-full border border-[#E1E1EF]/90 bg-white/95 p-1 shadow-[0_6px_22px_-10px_rgba(0,35,111,0.14),0_1px_2px_rgba(0,35,111,0.03)] lg:flex"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                activeStep === item.id ||
                (item.id === 'platforms' && activeStep === 'workspace');

              return (
                <NavLink
                  key={item.id}
                  to={item.to}
                  className={`ap-press relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs ${
                    isActive
                      ? 'font-semibold text-white'
                      : 'font-medium text-[#444651] hover:text-[#1A1B21]'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="ap-primary-nav-pill"
                      transition={springs.snappy}
                      className="absolute inset-0 rounded-full bg-[#00236F] shadow-[0_4px_12px_-3px_rgba(0,35,111,0.42)]"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                  <span className="relative z-10">{item.label}</span>
                  {item.readyDot !== undefined && (
                    <span
                      className={`relative z-10 h-1.5 w-1.5 rounded-full ${
                        item.readyDot
                          ? isActive
                            ? 'bg-emerald-300'
                            : 'bg-[#006C4A]'
                          : 'bg-amber-500'
                      }`}
                    />
                  )}
                  {item.badge && (
                    <span
                      className={`relative z-10 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                        isActive ? 'bg-white/20 text-white' : 'bg-[#EFF0FF] text-[#00236F]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>

          {/* Right Account Pill & Quiet Logout */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="hidden items-center gap-2 rounded-full border border-[#E1E1EF]/90 bg-white/95 py-1 pl-1 pr-3 shadow-[0_2px_10px_-4px_rgba(0,35,111,0.08)] sm:flex">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-[#00236F] to-[#1E3A8A] text-[10px] font-bold text-white">
                {initials || 'AP'}
              </span>
              <span className="max-w-[145px] truncate text-xs font-medium text-[#1A1B21]">
                {fullName?.trim() || email}
              </span>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="ap-press inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#E1E1EF]/90 bg-white/95 px-3 py-1.5 text-xs font-semibold text-[#444651] shadow-[0_2px_10px_-4px_rgba(0,35,111,0.06)] hover:border-[#00236F]/25 hover:bg-white hover:text-[#00236F]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>

        {/* Responsive Mobile / Tablet Nav Sheet (<1024px) */}
        {mobileNavOpen && (
          <div className="mx-4 mb-3 rounded-2xl border border-[#E1E1EF] bg-white p-2 shadow-xl lg:hidden">
            <nav className="flex flex-col gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive =
                  activeStep === item.id ||
                  (item.id === 'platforms' && activeStep === 'workspace');
                return (
                  <NavLink
                    key={item.id}
                    to={item.to}
                    onClick={() => setMobileNavOpen(false)}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition-colors duration-150 ${
                      isActive ? 'bg-[#00236F] text-white' : 'text-[#444651] hover:bg-[#F4F3FA]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] tabular-nums ${
                          isActive ? 'bg-white/20 text-white' : 'bg-[#EFF0FF] text-[#00236F]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          </div>
        )}
      </header>

      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
