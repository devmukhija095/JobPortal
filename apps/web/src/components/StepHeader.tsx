import { Compass, LayoutDashboard, LogOut, Mail, Menu, Settings2, UserCircle2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { springs } from '../lib/motion-tokens';
import type { PlatformName } from '../types';
import { BrandLockup } from './BrandMark';
import { Footer } from './Footer';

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
  selectedPlatform,
  selectedPlatformName,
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
    disabled?: boolean;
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
      to: selectedPlatform ? `/platform/${selectedPlatform}` : '/platforms',
      label: selectedPlatform ? `${selectedPlatformName ?? selectedPlatform}` : 'Platforms',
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
    <div className="relative flex min-h-screen flex-col text-slate-900">
      {/* Subtle fixed ambient architectural watermark across all app screens */}
      <img
        src="/app-bg-watermark.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 h-full w-full select-none object-cover object-center opacity-85"
      />
      {/* Minimal Borderless Floating Top Shell */}
      <header className="sticky top-0 z-40 bg-[#f5f7fb]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1520px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Toggle navigation"
              className="ap-press flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#204887] shadow-xs hover:bg-slate-50 md:hidden"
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

          {/* Slim Floating Pill Dock with Shared-Element Spring Indicator */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-1 rounded-full bg-white/95 p-1 shadow-[0_6px_24px_-10px_rgba(32,72,135,0.16),0_1px_3px_rgba(15,23,42,0.03)] ring-1 ring-slate-900/[0.04] md:flex"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                activeStep === item.id ||
                (item.id === 'platforms' && activeStep === 'workspace');
              if (item.disabled) {
                return (
                  <span
                    key={item.id}
                    aria-disabled="true"
                    title="Choose a platform first"
                    className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-slate-400"
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </span>
                );
              }

              return (
                <NavLink
                  key={item.id}
                  to={item.to}
                  className={`ap-press relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs ${
                    isActive
                      ? 'font-semibold text-white'
                      : 'font-medium text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="ap-primary-nav-pill"
                      transition={springs.snappy}
                      className="absolute inset-0 rounded-full bg-[#204887] shadow-[0_4px_12px_-3px_rgba(32,72,135,0.45)]"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                  <span className="relative z-10">{item.label}</span>
                  {item.readyDot && (
                    <span
                      className={`relative z-10 h-1.5 w-1.5 rounded-full ${
                        isActive ? 'bg-emerald-300' : 'bg-emerald-500'
                      }`}
                    />
                  )}
                  {item.badge && (
                    <span
                      className={`relative z-10 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                        isActive ? 'bg-white/20 text-white' : 'bg-[#eaf1ff] text-[#204887]'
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
            <div className="hidden items-center gap-2 rounded-full bg-white/90 py-1 pl-1 pr-3 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] sm:flex">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-[#204887] to-[#152d56] text-[10px] font-bold text-white">
                {initials || 'AP'}
              </span>
              <span className="max-w-[155px] truncate text-xs font-medium text-slate-700">
                {fullName?.trim() || email}
              </span>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] hover:bg-white hover:text-[#204887]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>

        {/* Mobile Nav Sheet */}
        {mobileNavOpen && (
          <div className="mx-4 mb-3 rounded-2xl bg-white p-2 shadow-lg ring-1 ring-slate-900/5 md:hidden">
            <nav className="flex flex-col gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive =
                activeStep === item.id ||
                (item.id === 'platforms' && activeStep === 'workspace');
                if (item.disabled) {
                  return (
                    <div
                      key={item.id}
                      aria-disabled="true"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-slate-400"
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </div>
                  );
                }
                return (
                  <NavLink
                    key={item.id}
                    to={item.to}
                    onClick={() => setMobileNavOpen(false)}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition-colors duration-150 ${
                      isActive ? 'bg-[#204887] text-white' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] ${
                          isActive ? 'bg-white/20 text-white' : 'bg-[#eaf1ff] text-[#204887]'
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
      <Footer />
    </div>
  );
}
