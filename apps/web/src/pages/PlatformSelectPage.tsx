import {
  ArrowRight,
  ExternalLink,
  KeyRound,
  // Plus,
  Save,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
// import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { AgentConfigModal } from '../components/AgentConfigModal';
import { PlatformBadge } from '../components/PlatformBadge';
import type { AgentConfigView, PlatformCategory, PlatformName, PlatformSummary } from '../types';
import { StatusChip } from '../ui/StatusChip';

const CORE_PLATFORMS = new Set<PlatformName>(['company_ats', 'linkedin', 'naukri', 'indeed', 'simplyhired']);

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
  // const navigate = useNavigate();
  const [categoryFilter, setCategoryFilter] = useState<'all' | PlatformCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [showAllSites, setShowAllSites] = useState(false);
  const [busyPlatform, setBusyPlatform] = useState<PlatformName | null>(null);
  const [loginPending, setLoginPending] = useState<Partial<Record<PlatformName, boolean>>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [agentConfig, setAgentConfig] = useState<AgentConfigView | null>(null);
  // const [emailConnected, setEmailConnected] = useState<boolean | null>(null);

  useEffect(() => {
    api.agentGetConfig().then((res) => setAgentConfig(res.config)).catch(() => undefined);
    // api.outreachGetSettings().then((res) => setEmailConnected(res.settings.isConfigured)).catch(() => undefined);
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
      if (
        !showAllSites &&
        !q &&
        categoryFilter === 'all' &&
        !onlyConnected &&
        !CORE_PLATFORMS.has(p.platform) &&
        !p.sessionSaved &&
        p.platform !== selectedPlatform &&
        !p.isSelected &&
        p.counts.queued === 0 &&
        p.counts.applied === 0
      ) {
        return false;
      }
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
        (CORE_PLATFORMS.has(p.platform) ? 2.5 : 0) +
        (p.sessionSaved ? 2 : 0) +
        (p.counts.queued > 0 ? 1 : 0) +
        (p.counts.applied > 0 ? 0.5 : 0);
      return score(b) - score(a);
    });
  }, [platforms, categoryFilter, onlyConnected, showAllSites, searchQuery, selectedPlatform]);

  const hiddenCount = Math.max(0, platforms.length - visiblePlatforms.length);

  // const showCustomAtsCard = categoryFilter === 'all' && !onlyConnected && !searchQuery.trim();

  return (
    <div className="gp-animate-fade-up space-y-3.5">
      {/* Page header */}
      <header className="ap-page-head">
        <div>
          <h1>
            Job sites
          </h1>
          <p>
            Sign in once on each site, then open Agent to search or fill applications.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Temporarily commented out (Settings / Email outreach disabled)
          {emailConnected !== null && (
            <StatusChip
              status={emailConnected ? 'completed' : 'paused'}
              tone={emailConnected ? 'done' : 'neutral'}
              label={emailConnected ? 'Email connected' : 'Email setup needed'}
            />
          )}
          */}
          <button
            type="button"
            onClick={() => setAgentModalOpen(true)}
            className="ap-btn ap-btn-secondary ap-btn-sm"
          >
            <KeyRound className="h-3.5 w-3.5 text-nav" />
            <span>
              AI engine:{' '}
              {agentConfig?.provider && agentConfig.provider !== 'builtin'
                ? agentConfig.provider === 'claude_code'
                  ? 'My Claude plan'
                  : agentConfig.provider.toUpperCase()
                : 'Built-in'}
            </span>
          </button>
        </div>
      </header>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="ap-tabs" role="tablist" aria-label="Job site categories">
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
                className="ap-tab"
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="hidden items-center gap-2 text-xs text-muted tabular-nums xl:flex">
            <span>
              <strong className="font-semibold text-ink">{stats.connected}</strong> signed in
            </span>
            <span>·</span>
            <span>
              <strong className="font-semibold text-link">{stats.queued}</strong> queued
            </span>
            <span>·</span>
            <span>
              <strong className="font-semibold text-ink">{stats.applied}</strong> applied
            </span>
          </div>

          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm text-nav">
            <input
              type="checkbox"
              checked={onlyConnected}
              onChange={(e) => setOnlyConnected(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-link"
            />
            <span>Signed in only</span>
          </label>

          {categoryFilter === 'all' && !searchQuery.trim() && !onlyConnected && (
            <button
              type="button"
              onClick={() => setShowAllSites((v) => !v)}
              className="ap-btn ap-btn-secondary ap-btn-sm"
            >
              {showAllSites ? 'Core sites only' : `Show all ${platforms.length} sites${hiddenCount > 0 ? ` (+${hiddenCount})` : ''}`}
            </button>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search sites..."
              aria-label="Search job sites"
              className="ap-field w-44 pl-8 text-xs sm:w-52"
            />
          </div>
        </div>
      </div>

      {/* Human-in-the-loop note */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-nav" />
          <span>
            Sessions stay saved and the agent always stops for CAPTCHAs, sign-ins, and final review.
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-[16px] border border-bad-ink/20 bg-bad px-3.5 py-2.5 text-xs font-medium text-bad-ink">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-[16px] border border-line bg-peach px-3.5 py-2.5 text-xs font-medium text-link">
          {message}
        </div>
      )}

      {visiblePlatforms.length === 0 ? (
        <div className="ap-card py-14 text-center">
          <p className="text-sm font-semibold text-ink">No job sites match your filter.</p>
          <button
            type="button"
            onClick={() => {
              setCategoryFilter('all');
              setSearchQuery('');
              setOnlyConnected(false);
            }}
            className="mt-2 text-xs font-semibold text-link hover:underline"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3 min-[1700px]:grid-cols-4">
          {visiblePlatforms.map((item) => {
            const isSelected = selectedPlatform === item.platform || item.isSelected;
            const isBusy = busyPlatform === item.platform;
            const awaitingSave = Boolean(loginPending[item.platform]);
            const isActive = item.sessionSaved || !item.meta.supportsLogin || item.counts.applied > 0;
            const isQueuedOnly = !isActive && item.counts.queued > 0;

            const microLine =
              item.backoff
                ? `Needs you — paused until ${new Date(item.backoff.expiresAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
                : item.counts.applied > 0
                  ? `${item.counts.applied} applied · ${item.sessionSaved ? 'Session saved' : 'History'}`
                  : item.counts.queued > 0
                    ? `${item.counts.queued} queued`
                    : item.platform === 'indeed' && !item.sessionSaved
                      ? 'Off by default — turn on in Settings after checking'
                      : item.meta.tagline;

            return (
              <div
                key={item.platform}
                className={`ap-card flex flex-col justify-between gap-4 p-[18px] transition-colors ${
                  isSelected ? 'border-pri-line' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlatformBadge platform={item.platform} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="truncate text-sm font-semibold text-ink">
                          {item.meta.name}
                        </h2>
                        <a
                          href={item.meta.baseUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={item.meta.domain}
                          aria-label={`Open ${item.meta.name}`}
                          className="text-muted hover:text-link"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </div>
                      <p className="truncate text-xs text-muted tabular-nums" title={item.meta.tagline}>
                        {microLine}
                      </p>
                    </div>
                  </div>

                  {item.backoff ? (
                    <StatusChip status="waiting_captcha" tone="needs" label="Needs you" />
                  ) : isActive ? (
                    <StatusChip status="applied" tone="done" label={item.sessionSaved ? 'Signed in' : 'Ready'} />
                  ) : isQueuedOnly ? (
                    <StatusChip status="queued" tone="needs" label="Queued" />
                  ) : (
                    <StatusChip status="saved" tone="neutral" label="Not signed in" />
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.backoff && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyPlatform(item.platform);
                          setError('');
                          try {
                            await api.agentNavigate(item.platform, item.backoff?.url || item.meta.loginUrl);
                            await handleSelect(item.platform);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'The page could not be opened');
                          } finally {
                            setBusyPlatform(null);
                          }
                        }}
                        className="ap-btn ap-btn-primary ap-btn-sm"
                      >
                        Open the check
                      </button>
                    )}
                    {item.backoff && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyPlatform(item.platform);
                          setError('');
                          try {
                            const res = await api.resumeSiteSearch(item.platform);
                            onPlatformsUpdated(res.platforms);
                            setMessage(`Searching ${item.meta.name} again now. New jobs will be on your queue page.`);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'The search could not be started');
                          } finally {
                            setBusyPlatform(null);
                          }
                        }}
                        className="ap-btn ap-btn-secondary ap-btn-sm border-pri-line bg-peach text-link"
                      >
                        I finished it
                      </button>
                    )}
                    {item.meta.supportsLogin && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleOpenLogin(item.platform)}
                        className="ap-btn ap-btn-secondary ap-btn-sm"
                      >
                        {item.sessionSaved ? 'Open login' : 'Sign in'}
                      </button>
                    )}

                    {awaitingSave && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveSession(item.platform, item.meta.name)}
                        className="ap-btn ap-btn-secondary ap-btn-sm border-pri-line bg-peach text-link"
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
                    className={`ap-btn ap-btn-sm ${item.backoff ? 'ap-btn-secondary' : 'ap-btn-primary'}`}
                  >
                    <span>Open Agent</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Temporarily commented out (Outreach route disabled)
          {showCustomAtsCard && (
            <button
              type="button"
              onClick={() => navigate('/outreach?mode=import&source=ats')}
              className="group flex min-h-[100px] flex-col items-center justify-center gap-1 rounded-[24px] border border-dashed border-line-strong bg-well p-4 text-center transition-colors hover:border-pri-line hover:bg-peach"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-peach text-link">
                <Plus className="h-4 w-4" />
              </span>
              <span className="text-sm font-semibold text-link">Add company careers page</span>
              <span className="text-xs text-muted">
                Greenhouse, Lever, Ashby, Workday
              </span>
            </button>
          )}
          */}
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
