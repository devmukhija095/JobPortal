import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Save,
  Search,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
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
  const [categoryFilter, setCategoryFilter] = useState<'all' | PlatformCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [busyPlatform, setBusyPlatform] = useState<PlatformName | null>(null);
  const [loginPending, setLoginPending] = useState<Partial<Record<PlatformName, boolean>>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [agentConfig, setAgentConfig] = useState<AgentConfigView | null>(null);

  useEffect(() => {
    api
      .agentGetConfig()
      .then((res) => setAgentConfig(res.config))
      .catch(() => undefined);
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
    const waiting = platforms.reduce((acc, p) => acc + p.counts.waitingHuman, 0);
    return { connected, queued, applied, waiting };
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
        (p.counts.queued > 0 ? 1 : 0);
      return score(b) - score(a);
    });
  }, [platforms, categoryFilter, onlyConnected, searchQuery, selectedPlatform]);

  return (
    <div className="gp-animate-fade-up mx-auto max-w-6xl space-y-6 px-4 pb-16 pt-6 sm:px-6">
      {/* Minimal Editorial Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#204887]/80">
            Verified Channels
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-[2rem]">
            Where are we applying today?
          </h1>
          <p className="max-w-xl text-sm text-slate-500">
            Connect once per portal in the live Studio and run up to 10 concurrent applications straight from your profile.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAgentModalOpen(true)}
          className="inline-flex items-center gap-2 self-start rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-[#204887] shadow-[0_4px_18px_-6px_rgba(32,72,135,0.2)] transition hover:-translate-y-0.5 sm:self-auto"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              agentConfig?.hasApiKey ? 'bg-emerald-500' : 'bg-[#204887]'
            }`}
          />
          <KeyRound className="h-3.5 w-3.5" />
          <span>
            AI Agent Key:{' '}
            {agentConfig?.provider && agentConfig.provider !== 'builtin'
              ? agentConfig.provider.toUpperCase()
              : 'Built-in'}
          </span>
        </button>
      </div>

      {/* Unified Floating Filter + Telemetry Bar */}
      <div className="ap-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-1 rounded-full bg-slate-100/80 p-1 text-xs font-semibold">
          {(
            [
              { id: 'all', label: `All (${platforms.length})` },
              { id: 'recruiter_outreach', label: `Direct Outreach (${outreachCount})` },
              { id: 'job_board', label: `Job Portals (${boardCount})` },
              ...(atsCount > 0 ? [{ id: 'company_ats' as const, label: `Company ATS (${atsCount})` }] : []),
            ] as const
          ).map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`ap-press relative rounded-full px-3.5 py-1.5 ${
                  active ? 'text-[#204887]' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="ap-platform-cat-pill"
                    transition={springs.snappy}
                    className="absolute inset-0 rounded-full bg-white shadow-2xs"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden items-center gap-2 text-xs text-slate-500 tabular-nums lg:flex">
            <span>
              <strong className="font-semibold text-slate-900">{stats.connected}</strong> signed in
            </span>
            <span className="text-slate-300">·</span>
            <span>
              <strong className="font-semibold text-[#204887]">{stats.queued}</strong> queued
            </span>
            <span className="text-slate-300">·</span>
            <span>
              <strong className="font-semibold text-emerald-700">{stats.applied}</strong> applied
            </span>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-slate-100/80 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-200/70">
            <input
              type="checkbox"
              checked={onlyConnected}
              onChange={(e) => setOnlyConnected(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#204887]"
            />
            <span>Connected only</span>
          </label>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search portals..."
              className="w-48 rounded-full bg-slate-100/85 py-1.5 pl-8 pr-3.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none transition focus:w-56 focus:bg-white focus:ring-2 focus:ring-[#204887]/15"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-2xl bg-[#eaf1ff] px-4 py-3 text-xs font-medium text-[#204887]">
          {message}
        </div>
      )}

      {visiblePlatforms.length === 0 ? (
        <div className="ap-card py-16 text-center">
          <p className="text-sm font-semibold text-slate-900">No portals match your search.</p>
          <button
            type="button"
            onClick={() => {
              setCategoryFilter('all');
              setSearchQuery('');
              setOnlyConnected(false);
            }}
            className="mt-2 text-xs font-semibold text-[#204887] hover:underline"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {visiblePlatforms.map((item) => {
            const isSelected = selectedPlatform === item.platform || item.isSelected;
            const isBusy = busyPlatform === item.platform;
            const awaitingSave = Boolean(loginPending[item.platform]);

            return (
              <div
                key={item.platform}
                className={`ap-card-interactive group flex flex-col justify-between p-6 ${
                  isSelected ? 'ring-2 ring-[#204887]/35' : ''
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <PlatformBadge platform={item.platform} />
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-bold tracking-tight text-slate-900">
                          {item.meta.name}
                        </h2>
                        <a
                          href={item.meta.baseUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-slate-400 transition hover:text-[#204887]"
                        >
                          <span className="max-w-[140px] truncate">{item.meta.domain}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </div>
                    </div>

                    {!item.meta.supportsLogin ? (
                      <span className="shrink-0 rounded-full bg-[#eaf1ff] px-2.5 py-0.5 text-[11px] font-semibold text-[#204887]">
                        Direct URLs
                      </span>
                    ) : item.sessionSaved ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        Connected
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
                        Not Signed In
                      </span>
                    )}
                  </div>

                  <p className="mt-4 text-xs font-semibold leading-snug text-slate-800">
                    {item.meta.tagline}
                  </p>
                  <p
                    title={item.meta.outreachNote}
                    className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500"
                  >
                    {item.meta.outreachNote}
                  </p>
                </div>

                <div className="mt-5 space-y-3 pt-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        item.meta.category === 'recruiter_outreach'
                          ? 'bg-emerald-50 text-emerald-700'
                          : item.meta.category === 'company_ats'
                            ? 'bg-sky-50 text-sky-700'
                            : 'bg-[#eaf1ff] text-[#204887]'
                      }`}
                    >
                      {item.meta.categoryLabel}
                    </span>

                    <span>
                      {item.counts.queued} queued · {item.counts.applied} applied
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.meta.supportsLogin && (
                      <button
                        type="button"
                        disabled={isBusy}
                        title={item.sessionSaved ? 'Re-login in Studio' : 'Login in Studio'}
                        onClick={() => handleOpenLogin(item.platform)}
                        className="inline-flex shrink-0 items-center justify-center rounded-full bg-slate-100 p-2.5 text-slate-600 transition hover:bg-[#eaf1ff] hover:text-[#204887] disabled:opacity-60"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {awaitingSave && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveSession(item.platform, item.meta.name)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Save</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleSelect(item.platform)}
                      className="ap-press flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#204887] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_6px_16px_-6px_rgba(32,72,135,0.45)] hover:bg-[#173566] disabled:opacity-60"
                    >
                      <span>Open {item.meta.name} Studio</span>
                      <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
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
