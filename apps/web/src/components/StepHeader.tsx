import { Bell, Compass, Home, ListChecks, LogOut, /* Mail, */ MoreHorizontal, Navigation, /* Settings2, */ UserRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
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

interface NavItem {
  id: AppStep;
  to: string;
  label: string;
  short?: string;
  badge?: number;
  icon: typeof Home;
}

/** Items that stay in the bar at the bottom on a phone. The rest sit under More. */
const PHONE_BAR: AppStep[] = ['dashboard', 'agent', 'queue' /* , 'outreach' */];

export function StepHeader({
  email,
  fullName,
  activeStep,
  profileReady,
  waitingCount = 0,
  // draftsCount = 0,
  onLogout,
  children,
}: AppShellProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const items: NavItem[] = [
    { id: 'dashboard', to: '/dashboard', label: 'Dashboard', short: 'Home', icon: Home },
    { id: 'agent', to: '/agent', label: 'Agent', badge: waitingCount || undefined, icon: Navigation },
    { id: 'queue', to: '/queue', label: 'Job queue', short: 'Queue', icon: ListChecks },
    // Temporarily commented out (Outreach / Gmail sending & Settings disabled)
    // { id: 'outreach', to: '/outreach', label: 'Outreach', badge: draftsCount || undefined, icon: Mail },
    { id: 'platforms', to: '/platforms', label: 'Job sites', icon: Compass },
    { id: 'profile', to: '/profile', label: 'Profile', icon: UserRound },
    // { id: 'settings', to: '/settings', label: 'Settings', icon: Settings2 },
  ];
  const isActive = (id: AppStep) => activeStep === id || (id === 'agent' && activeStep === 'workspace');
  const moreItems = items.filter((item) => !PHONE_BAR.includes(item.id));

  const displayName = fullName?.trim() || email.split('@')[0] || 'Account';
  const initials = displayName
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const waitingLabel = waitingCount > 0 ? `${waitingCount} waiting for you` : 'Nothing is waiting for you';
  const bell = (
    <Link to="/dashboard" className="ap-round ap-round-coral" aria-label={waitingLabel} title={waitingLabel}>
      <Bell className="h-[19px] w-[19px]" strokeWidth={1.8} />
      {waitingCount > 0 && <span className="ap-round-count">{waitingCount}</span>}
    </Link>
  );

  return (
    <div className="ap-shell">
      <a
        href="#main-content"
        className="ap-btn ap-btn-primary sr-only focus:not-sr-only focus:fixed focus:left-6 focus:top-6 focus:z-50"
      >
        Skip to content
      </a>

      <aside className="ap-aside">
        <NavLink to="/dashboard" className="px-2" aria-label="ApplyPilot, go to the dashboard">
          <BrandLockup />
        </NavLink>

        <nav aria-label="Main" className="ap-nav">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink key={item.id} to={item.to} className={isActive(item.id) ? 'on' : ''}>
                <span className="ap-nav-i">
                  <Icon className="h-[19px] w-[19px]" strokeWidth={1.8} />
                </span>
                <span>{item.label}</span>
                {item.badge !== undefined && <span className="ap-count ml-auto">{item.badge}</span>}
                {item.id === 'profile' && !profileReady && (
                  <span className="ap-chip ml-auto bg-need text-need-ink">Finish</span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-auto flex min-w-0 items-center gap-[11px] px-2">
          <span aria-hidden="true" className="ap-avatar">
            {initials || 'AP'}
          </span>
          <span className="min-w-0 truncate font-semibold" title={displayName}>
            {displayName}
          </span>
        </div>
        <div className="flex gap-2.5 px-2">
          {bell}
          <Link to="/profile" className="ap-round ap-round-sky" aria-label="Your profile" title="Your profile">
            <UserRound className="h-[19px] w-[19px]" strokeWidth={1.8} />
          </Link>
          <button type="button" onClick={onLogout} className="ap-round" aria-label="Sign out" title="Sign out">
            <LogOut className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </button>
        </div>
      </aside>

      <div className="ap-mtop">
        <NavLink to="/dashboard" aria-label="ApplyPilot, go to the dashboard">
          <BrandLockup size={32} />
        </NavLink>
        {bell}
      </div>

      <main id="main-content" tabIndex={-1} className="ap-main focus:outline-none">
        <div>{children}</div>
      </main>

      <nav aria-label="Main, phone" className="ap-dock">
        {items
          .filter((item) => PHONE_BAR.includes(item.id))
          .map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.id}
                to={item.to}
                onClick={() => setMoreOpen(false)}
                className={isActive(item.id) ? 'on' : ''}
              >
                <Icon className="h-5 w-5" strokeWidth={1.8} />
                <span>{item.short ?? item.label}</span>
                {item.badge !== undefined && <span className="ap-count">{item.badge}</span>}
              </NavLink>
            );
          })}
        <button
          type="button"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
          className={moreItems.some((item) => isActive(item.id)) ? 'on' : ''}
        >
          <MoreHorizontal className="h-5 w-5" strokeWidth={1.8} />
          <span>More</span>
        </button>
        {moreOpen && (
          <div className="ap-menu absolute bottom-[78px] right-0 w-[210px]">
            {moreItems.map((item) => (
              <NavLink key={item.id} to={item.to} onClick={() => setMoreOpen(false)} className="ap-menu-item">
                {item.label}
              </NavLink>
            ))}
            <button type="button" onClick={onLogout} className="ap-menu-item">
              Sign out
            </button>
          </div>
        )}
      </nav>
    </div>
  );
}
