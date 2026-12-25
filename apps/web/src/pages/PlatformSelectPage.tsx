import {
  ArrowRight,
  ExternalLink,
  KeyRound,
  Plus,
  Save,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { AgentConfigModal } from '../components/AgentConfigModal';
import { PlatformBadge } from '../components/PlatformBadge';
import type { AgentConfigView, PlatformCategory, PlatformName, PlatformSummary } from '../types';
import { StatusChip } from '../ui/StatusChip';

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
    <div className="gp-animate-fade-up space-y-3.5">
      {/* Page header */}
      <header className="flex flex-col justify-between gap-2.5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-[21px] font-semibold tracking-tight text-[#0F1B30] sm:text-[22px]">
            Job sites
          </h1>
          <p className="mt-0.5 text-[12.5px] text-[#55627A]">
            Sign in once on each site, then open Agent to search or fill applications.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {emailConnected !== null && (
            <StatusChip
              status={emailConnected ? 'completed' : 'paused'}
              tone={emailConnected ? 'done' : 'neutral'}
              label={emailConnected ? 'Email connected' : 'Email setup needed'}
            />
          )}
          <button
            type="button"
            onClick={() => setAgentModalOpen(true)}
            className="ap-btn ap-btn-secondary min-h-[32px] text-[12px]"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#204887]" />
            <span>
              AI engine:{' '}
              {agentConfig?.provider && agentConfig.provider !== 'builtin'
                ? agentConfig.provider.toUpperCase()
                : 'Built-in'}
            </span>
          </button>
        </div>
      </header>

      {/* Filter bar */}
      <div className="ap-card flex flex-wrap items-center justify-between gap-2.5 p-2.5 sm:px-3">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Job site categories">
          {(
            [
              { id: 'all', label: `All ${platforms.length}` },
              { id: 'recruiter_outreach', label: `Direct outreach ${outreachCount}` },
              { id: 'job_board', label: `Job portals ${boardCount}` },
              ...(atsCount > 0 ? [{ id: 'company_ats' as const, label: `Company ATS ${atsCount}` }] : []),
            ] as const
          ).map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategoryFilter(tab.id)}
                className={`rounded-[8px] px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${
                  active
                    ? 'bg-[#204887] text-white'
                    : 'text-[#45536B] hover:bg-[#F1F5FC] hover:text-[#0F1B30]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="hidden items-center gap-2 text-[12px] text-[#55627A] tabular-nums xl:flex">
            <span>
              <strong className="font-semibold text-[#0F1B30]">{stats.connected}</strong> signed in
            </span>
            <span>·</span>
            <span>
              <strong className="font-semibold text-[#204887]">{stats.queued}</strong> queued
            </span>
            <span>·</span>
            <span>
              <strong className="font-semibold text-[#0F1B30]">{stats.applied}</strong> applied
            </span>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#DEE5F0] bg-[#F7F9FD] px-2.5 py-1 text-[12px] font-medium text-[#45536B] hover:bg-[#F1F5FC]">
            <input
              type="checkbox"
              checked={onlyConnected}
              onChange={(e) => setOnlyConnected(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#204887]"
            />
            <span>Signed in only</span>
          </label>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#55627A]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search sites..."
              aria-label="Search job sites"
              className="ap-field w-44 pl-8 text-[12.5px] sm:w-52"
            />
          </div>
        </div>
      </div>

      {/* Human-in-the-loop note */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#DCE8FF] bg-[#EAF1FF] px-3.5 py-2 text-[12px] text-[#0F1B30]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#204887]" />
          <span>
            Sessions stay saved and the agent always stops for CAPTCHAs, sign-ins, and final review.
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-[10px] border border-[#B42318]/20 bg-[#FEF3F2] px-3.5 py-2.5 text-[12.5px] font-medium text-[#B42318]">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-[10px] border border-[#DCE8FF] bg-[#EAF1FF] px-3.5 py-2.5 text-[12.5px] font-medium text-[#173566]">
          {message}
        </div>
      )}

      {visiblePlatforms.length === 0 ? (
        <div className="ap-card py-14 text-center">
          <p className="text-[13.5px] font-semibold text-[#0F1B30]">No job sites match your filter.</p>
          <button
            type="button"
            onClick={() => {
              setCategoryFilter('all');
              setSearchQuery('');
              setOnlyConnected(false);
            }}
            className="mt-2 text-[12.5px] font-semibold text-[#204887] hover:underline"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {visiblePlatforms.map((item) => {
            const isSelected = selectedPlatform === item.platform || item.isSelected;
            const isBusy = busyPlatform === item.platform;
            const awaitingSave = Boolean(loginPending[item.platform]);
            const isActive = item.sessionSaved || !item.meta.supportsLogin || item.counts.applied > 0;
            const isQueuedOnly = !isActive && item.counts.queued > 0;

            const microLine =
              item.counts.applied > 0
                ? `${item.counts.applied} applied · ${item.sessionSaved ? 'Session saved' : 'History'}`
                : item.counts.queued > 0
                  ? `${item.counts.queued} queued`
                  : item.meta.tagline;

            return (
              <div
                key={item.platform}
                className={`ap-card flex flex-col justify-between gap-3 p-3.5 transition-colors ${
                  isSelected ? 'border-[#204887] bg-[#F7F9FD]' : 'hover:border-[#C6D0E0]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlatformBadge platform={item.platform} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="truncate text-[13.5px] font-semibold text-[#0F1B30]">
                          {item.meta.name}
                        </h2>
                        <a
                          href={item.meta.baseUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={item.meta.domain}
                          aria-label={`Open ${item.meta.name}`}
                          className="text-[#55627A] hover:text-[#204887]"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </div>
                      <p className="truncate text-[12px] text-[#55627A] tabular-nums" title={item.meta.tagline}>
                        {microLine}
                      </p>
                    </div>
                  </div>

                  {isActive ? (
                    <StatusChip status="applied" tone="done" label={item.sessionSaved ? 'Signed in' : 'Ready'} />
                  ) : isQueuedOnly ? (
                    <StatusChip status="queued" tone="needs" label="Queued" />
                  ) : (
                    <StatusChip status="saved" tone="neutral" label="Not signed in" />
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {item.meta.supportsLogin && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleOpenLogin(item.platform)}
                        className="ap-btn ap-btn-secondary min-h-[30px] px-2.5 text-[12px]"
                      >
                        {item.sessionSaved ? 'Open login' : 'Sign in'}
                      </button>
                    )}

                    {awaitingSave && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveSession(item.platform, item.meta.name)}
                        className="ap-btn ap-btn-secondary min-h-[30px] border-[#204887] bg-[#EAF1FF] px-2.5 text-[12px] text-[#173566]"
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
                    className="ap-btn ap-btn-primary min-h-[30px] px-3 text-[12px]"
                  >
                    <span>Open Agent</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}

          {showCustomAtsCard && (
            <button
              type="button"
              onClick={() => navigate('/outreach?mode=import&source=ats')}
              className="group flex min-h-[100px] flex-col items-center justify-center gap-1 rounded-[14px] border border-dashed border-[#C6D0E0] bg-[#F7F9FD] p-4 text-center transition-colors hover:border-[#204887] hover:bg-[#EAF1FF]"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#EAF1FF] text-[#204887]">
                <Plus className="h-4 w-4" />
              </span>
              <span className="text-[13px] font-semibold text-[#204887]">Add company careers page</span>
              <span className="text-[11.5px] text-[#55627A]">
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
