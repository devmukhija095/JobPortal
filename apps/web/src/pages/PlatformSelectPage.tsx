import {
  ArrowRight,
  ExternalLink,
  KeyRound,
  Plus,
  Save,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { AgentConfigModal } from '../components/AgentConfigModal';
import { PlatformBadge } from '../components/PlatformBadge';
import { springs } from '../lib/motion-tokens';
import type { AgentConfigView, PlatformCategory, PlatformName, PlatformSummary } from '../types';

interface PlatformSelectPageProps {
  platforms: PlatformSummary[];
  selectedPlatform: PlatformName | null;
  onPlatformsUpdated: (platforms: PlatformSummary[]) => void;
  onPlatformChosen: (platform: PlatformName) => void;
}

export function PlatformSelectPage({
  platforms,
  selectedPlatform,
  onPlatformsUpdated,
  onPlatformChosen,
}: PlatformSelectPageProps) {
  const navigate = useNavigate();
  const [categoryFilter, setCategoryFilter] = useState<'all' | PlatformCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [busyPlatform, setBusyPlatform] = useState<PlatformName | null>(null);
  const [loginPending, setLoginPending] = useState<Partial<Record<PlatformName, boolean>>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [agentConfig, setAgentConfig] = useState<AgentConfigView | null>(null);
  const [emailConnected, setEmailConnected] = useState<boolean | null>(null);

  useEffect(() => {
    api.agentGetConfig().then((res) => setAgentConfig(res.config)).catch(() => undefined);
    api.outreachGetSettings().then((res) => setEmailConnected(res.settings.isConfigured)).catch(() => undefined);
  }, []);

  async function handleOpenLogin(platform: PlatformName) {
    await handleSelect(platform);
  }

  async function handleSaveSession(platform: PlatformName, displayName: string) {
    setError('');
    setMessage('');
    setBusyPlatform(platform);
    try {
      const res = await api.savePortalSession(platform);
      onPlatformsUpdated(res.platforms);
      setLoginPending((prev) => ({ ...prev, [platform]: false }));
      setMessage(`Saved ${displayName} browser session cookies.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save session');
    } finally {
      setBusyPlatform(null);
    }
  }

  async function handleSelect(platform: PlatformName) {
    setError('');
    setBusyPlatform(platform);
    try {
      const res = await api.selectPlatform(platform);
      onPlatformsUpdated(res.platforms);
      onPlatformChosen(platform);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to select platform');
    } finally {
      setBusyPlatform(null);
    }
  }

  const stats = useMemo(() => {
    const connected = platforms.filter((p) => p.sessionSaved).length;
    const queued = platforms.reduce((acc, p) => acc + p.counts.queued, 0);
    const applied = platforms.reduce((acc, p) => acc + p.counts.applied, 0);
    return { connected, queued, applied };
  }, [platforms]);

  const outreachCount = platforms.filter((p) => p.meta.category === 'recruiter_outreach').length;
  const boardCount = platforms.filter((p) => p.meta.category === 'job_board').length;
  const atsCount = platforms.filter((p) => p.meta.category === 'company_ats').length;

  const visiblePlatforms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = platforms.filter((p) => {
      if (categoryFilter !== 'all' && p.meta.category !== categoryFilter) return false;
      if (onlyConnected && !p.sessionSaved) return false;
      if (!q) return true;
      return (
        p.meta.name.toLowerCase().includes(q) ||
        p.meta.domain.toLowerCase().includes(q) ||
        p.meta.tagline.toLowerCase().includes(q)
      );
    });
    return filtered.slice().sort((a, b) => {
      const score = (p: PlatformSummary) =>
        (selectedPlatform === p.platform || p.isSelected ? 4 : 0) +
        (p.sessionSaved ? 2 : 0) +
        (p.counts.queued > 0 ? 1 : 0) +
        (p.counts.applied > 0 ? 0.5 : 0);
      return score(b) - score(a);
    });
  }, [platforms, categoryFilter, onlyConnected, searchQuery, selectedPlatform]);

  const showCustomAtsCard = categoryFilter === 'all' && !onlyConnected && !searchQuery.trim();

  return (
    <div className="gp-animate-fade-up mx-auto max-w-[1380px] space-y-4 px-4 py-5 sm:px-6">
      {/* Compact Editorial Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#1A1B21]">
            Verified Channels
          </h1>
          <span className="text-sm text-[#444651]">Where are we applying today?</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {emailConnected !== null && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold ring-1 ${
                emailConnected
                  ? 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20'
                  : 'bg-[#FFEDE6] text-[#95491C] ring-[#95491C]/20'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${emailConnected ? 'bg-[#006C4A]' : 'bg-[#95491C]'}`} />
              {emailConnected ? 'Email: Connected' : 'Email: Setup needed'}
            </span>
          )}
          <button
            type="button"
            onClick={() => setAgentModalOpen(true)}
            className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-3.5 py-1.5 text-[11px] font-bold text-[#00236F] shadow-2xs hover:bg-[#EFF0FF]"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                agentConfig?.hasApiKey ? 'bg-[#006C4A]' : 'bg-[#00236F]'
              }`}
            />
            <KeyRound className="h-3 w-3" />
            <span>
              AI Assistant:{' '}
              {agentConfig?.provider && agentConfig.provider !== 'builtin'
                ? agentConfig.provider.toUpperCase()
                : 'Built-in'}
            </span>
          </button>
        </div>
      </div>

      {/* Unified Filter & Telemetry Bar */}
      <div className="ap-card flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1 rounded-full bg-[#F4F3FA] p-1 text-xs font-semibold">
          {(
            [
              { id: 'all', label: `All ${platforms.length}` },
              { id: 'recruiter_outreach', label: `Direct Outreach ${outreachCount}` },
              { id: 'job_board', label: `Job Portals ${boardCount}` },
              ...(atsCount > 0 ? [{ id: 'company_ats' as const, label: `Company ATS ${atsCount}` }] : []),
            ] as const
          ).map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`ap-press relative rounded-full px-3 py-1.5 text-[11px] ${
                  active ? 'text-white' : 'text-[#444651] hover:text-[#1A1B21]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="ap-platform-cat-pill"
                    transition={springs.snappy}
                    className="absolute inset-0 rounded-full bg-[#00236F] shadow-2xs"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden items-center gap-2 text-xs text-[#444651] tabular-nums xl:flex">
            <span>
              <strong className="font-bold text-[#1A1B21]">{stats.connected}</strong> signed in
            </span>
            <span className="text-[#C5C5D3]">·</span>
            <span>
              <strong className="font-bold text-[#00236F]">{stats.queued}</strong> queued
            </span>
            <span className="text-[#C5C5D3]">·</span>
            <span>
              <strong className="font-bold text-[#006C4A]">{stats.applied}</strong> applied
            </span>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#F4F3FA] px-3 py-1.5 text-[11px] font-semibold text-[#444651] hover:bg-[#E9E7EF]">
            <input
              type="checkbox"
              checked={onlyConnected}
              onChange={(e) => setOnlyConnected(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#00236F]"
            />
            <span>Signed in only</span>
          </label>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#757682]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search portals..."
              className="ap-field w-44 rounded-full py-1.5 pl-8 pr-3 text-xs focus:w-52"
            />
          </div>
        </div>
      </div>

      {/* Subtle Glass Human-in-the-Loop Callout */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00236F]/15 bg-[#EFF0FF]/70 px-4 py-2 text-xs">
        <div className="flex items-center gap-2 text-[#1A1B21]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#00236F]" />
          <span>
            <strong>Parallel Tabs · Chrome Sync · Human Pause on CAPTCHAs</strong> — sessions stay synced and pause for your review on any verification prompt.
          </span>
        </div>
        <span className="shrink-0 text-[11px] font-bold text-[#00236F]">
          Human-in-the-loop active
        </span>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 ring-1 ring-rose-200">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-2xl bg-[#EFF0FF] px-4 py-3 text-xs font-medium text-[#00236F] ring-1 ring-[#00236F]/15">
          {message}
        </div>
      )}

      {visiblePlatforms.length === 0 ? (
        <div className="ap-card py-16 text-center">
          <p className="text-sm font-semibold text-[#1A1B21]">No portals match your search.</p>
          <button
            type="button"
            onClick={() => {
              setCategoryFilter('all');
              setSearchQuery('');
              setOnlyConnected(false);
            }}
            className="mt-2 text-xs font-semibold text-[#00236F] hover:underline"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-3">
          {visiblePlatforms.map((item) => {
            const isSelected = selectedPlatform === item.platform || item.isSelected;
            const isBusy = busyPlatform === item.platform;
            const awaitingSave = Boolean(loginPending[item.platform]);
            const isActive = item.sessionSaved || !item.meta.supportsLogin || item.counts.applied > 0;
            const isQueuedOnly = !isActive && item.counts.queued > 0;

            const microLine =
              item.counts.applied > 0
                ? `${item.counts.applied} applied · ${item.sessionSaved ? 'Session synced' : 'Active history'}`
                : item.counts.queued > 0
                  ? `${item.counts.queued} queued · Ready`
                  : item.meta.tagline;

            return (
              <div
                key={item.platform}
                className={`ap-card-interactive group flex flex-col justify-between gap-3.5 p-4 ${
                  isSelected ? 'ring-2 ring-[#00236F]/25' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <PlatformBadge platform={item.platform} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="truncate text-sm font-bold text-[#1A1B21]">
                          {item.meta.name}
                        </h2>
                        <a
                          href={item.meta.baseUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={item.meta.domain}
                          className="text-[#757682] hover:text-[#00236F]"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </div>
                      <p className="truncate text-xs text-[#444651] tabular-nums" title={item.meta.tagline}>
                        {microLine}
                      </p>
                    </div>
                  </div>

                  {isActive ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#E6FAF1] px-2 py-0.5 text-[10px] font-bold text-[#006C4A]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#006C4A]" />
                      Active
                    </span>
                  ) : isQueuedOnly ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EFF0FF] px-2 py-0.5 text-[10px] font-bold text-[#00236F]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#00236F]" />
                      Queued
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F4F3FA] px-2 py-0.5 text-[10px] font-semibold text-[#757682]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#C5C5D3]" />
                      Idle
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {item.meta.supportsLogin && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleOpenLogin(item.platform)}
                        className="ap-press inline-flex items-center gap-1 rounded-lg border border-[#E1E1EF] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1A1B21] hover:border-[#00236F]/30 hover:bg-[#F4F3FA] disabled:opacity-60"
                      >
                        {item.sessionSaved ? 'Re-verify' : 'Sign In'}
                      </button>
                    )}

                    {awaitingSave && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveSession(item.platform, item.meta.name)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#006C4A] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#00553A] disabled:opacity-60"
                      >
                        <Save className="h-3 w-3" />
                        Save
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleSelect(item.platform)}
                    className="ap-press inline-flex items-center gap-1.5 rounded-lg bg-[#00236F] px-3 py-1.5 text-[11px] font-bold text-white shadow-2xs hover:bg-[#1E3A8A] disabled:opacity-60"
                  >
                    <span>Open Studio</span>
                    <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5" />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Symmetrical 15th Slot: Custom ATS Board */}
          {showCustomAtsCard && (
            <button
              type="button"
              onClick={() => navigate('/outreach?mode=import&source=ats')}
              className="group flex min-h-[108px] flex-col items-center justify-center gap-1.5 rounded-[1.125rem] border border-dashed border-[#C5C5D3] bg-[#F4F3FA]/55 p-4 text-center transition hover:border-[#00236F]/45 hover:bg-[#EFF0FF]/55"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#EFF0FF] text-[#00236F] transition group-hover:scale-105">
                <Plus className="h-4 w-4" />
              </span>
              <span className="text-xs font-bold text-[#00236F]">Add Custom ATS Board</span>
              <span className="text-[11px] text-[#757682]">
                Greenhouse, Lever, Ashby, Workday
              </span>
            </button>
          )}
        </div>
      )}

      <AgentConfigModal
        open={agentModalOpen}
        onClose={() => setAgentModalOpen(false)}
        onSaved={(cfg) => setAgentConfig(cfg)}
      />
    </div>
  );
}
