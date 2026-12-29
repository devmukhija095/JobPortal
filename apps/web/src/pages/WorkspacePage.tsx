import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Play,
  Plus,
  RefreshCw,
  Search,
  SkipForward,
  Square,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { PlatformBadge } from '../components/PlatformBadge';
import { currentPlanStep } from '../lib/run-steps';
import { describeSearchResult, jobCheckReason } from '../lib/ui-format';
import type {
  AgentSessionSnapshot,
  CandidateProfile,
  JobOpening,
  JobStatus,
  PlatformName,
  PlatformSummary,
} from '../types';
import { StatusChip } from '../ui/StatusChip';

interface WorkspacePageProps {
  platform: PlatformName;
  filterSite?: PlatformName | 'all';
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  activeAgentRuns?: Array<Omit<AgentSessionSnapshot, 'latestFrame'>>;
  onChangePlatform: (platform: PlatformName) => void;
  onChangeFilterSite?: (site: PlatformName | 'all') => void;
  onAgentRunsRefresh?: () => Promise<void>;
}

function playAttentionTone() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => undefined);
    }, 220);
  } catch {
    // ignore audio block
  }
}

const BOARD_COLUMNS: Array<{ title: string; statuses: JobStatus[] }> = [
  { title: 'Check first', statuses: ['saved'] },
  { title: 'Queued', statuses: ['queued'] },
  { title: 'Applying', statuses: ['applying'] },
  { title: 'Needs you', statuses: ['waiting_captcha', 'waiting_login', 'waiting_review', 'needs_confirmation'] },
  { title: 'Applied', statuses: ['applied'] },
  { title: 'Not sent', statuses: ['skipped', 'failed'] },
];

export function WorkspacePage({
  platform,
  filterSite = 'all',
  platforms,
  profile,
  activeAgentRuns = [],
  onChangePlatform,
  onChangeFilterSite,
  onAgentRunsRefresh,
}: WorkspacePageProps) {
  const [targetPlatform, setTargetPlatform] = useState<PlatformName>(platform);
  const [maxParallelJobs, setMaxParallelJobs] = useState<number>(3);

  useEffect(() => {
    setTargetPlatform(filterSite !== 'all' ? filterSite : platform);
  }, [platform, filterSite]);

  useEffect(() => {
    api
      .health()
      .then((res) => {
        const cap = res.capabilities?.maxParallelJobs;
        if (typeof cap === 'number' && cap > 0) setMaxParallelJobs(cap);
      })
      .catch(() => undefined);
  }, []);

  const activePlatformSummary = platforms.find((p) => p.platform === targetPlatform);
  const activePlatformMeta = activePlatformSummary?.meta;
  const platformLabel = activePlatformMeta?.name ?? targetPlatform;
  const sampleUrl = activePlatformMeta?.sampleJobUrl ?? 'https://www.linkedin.com/jobs/view/example';
  const supportsSearch = activePlatformMeta?.supportsSearch ?? true;

  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'all' | 'check' | 'queued' | 'human' | 'applied' | 'other'>('all');
  const [view, setView] = useState<'list' | 'board'>('list');
  const [tableSearch, setTableSearch] = useState('');
  const [addTab, setAddTab] = useState<'search' | 'manual' | 'csv'>(
    supportsSearch ? 'search' : 'manual',
  );

  const [searchQuery, setSearchQuery] = useState(profile.preferredRoles[0] ?? 'Software Engineer');
  const [searchLocation, setSearchLocation] = useState(
    profile.preferredLocations[0] ?? profile.location ?? '',
  );
  const [searching, setSearching] = useState(false);

  const [manualTitle, setManualTitle] = useState('');
  const [manualCompany, setManualCompany] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualRecruiter, setManualRecruiter] = useState('');
  const [manualUrl, setManualUrl] = useState('');

  const [csvText, setCsvText] = useState(
    `title,company,location,recruiter,url\nFull Stack Developer,Example Tech,Bengaluru,Hiring Lead,${sampleUrl}`,
  );

  const [delaySeconds, setDelaySeconds] = useState(10);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [launchingAgent, setLaunchingAgent] = useState(false);
  const [multiSiteChoice, setMultiSiteChoice] = useState<Record<PlatformName, string[]> | null>(null);
  const [confirmRetryJob, setConfirmRetryJob] = useState<JobOpening | null>(null);
  const [controlBusy, setControlBusy] = useState(false);
  const navigate = useNavigate();
  const prevPauseRef = useRef<string | null>(null);

  const activeRun = useMemo(() => {
    if (filterSite !== 'all') {
      return activeAgentRuns.find((r) => r.platform === filterSite) ?? activeAgentRuns[0] ?? null;
    }
    return activeAgentRuns[0] ?? null;
  }, [activeAgentRuns, filterSite]);

  async function refreshJobs() {
    setLoadingJobs(true);
    try {
      const res = await api.listJobs(filterSite === 'all' ? undefined : filterSite);
      setJobs(res.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load job openings');
    } finally {
      setLoadingJobs(false);
    }
  }

  useEffect(() => {
    void refreshJobs();
    setSelectedIds(new Set());
    setMultiSiteChoice(null);
  }, [filterSite]);

  useEffect(() => {
    if (!supportsSearch) setAddTab('manual');
    setCsvText(
      `title,company,location,recruiter,url\nFull Stack Developer,Example Tech,Bengaluru,Hiring Lead,${sampleUrl}`,
    );
  }, [targetPlatform, sampleUrl, supportsSearch]);

  useEffect(() => {
    if (activeRun) {
      void refreshJobs();
    }
  }, [activeRun?.status, activeRun?.batchQueue?.completed, activeRun?.batchQueue?.activeJobId]);

  useEffect(() => {
    const pauseKey = activeRun?.pauseReason
      ? `${activeRun.pauseReason}:${activeRun.batchQueue?.activeJobId ?? activeRun.platform}`
      : null;
    if (pauseKey && pauseKey !== prevPauseRef.current) {
      playAttentionTone();
    }
    prevPauseRef.current = pauseKey;
  }, [activeRun?.pauseReason, activeRun?.batchQueue?.activeJobId, activeRun?.platform]);

  const counts = useMemo(
    () => ({
      queued: jobs.filter((j) => j.status === 'queued').length,
      check: jobs.filter((j) => j.status === 'saved').length,
      human: jobs.filter((j) =>
        ['waiting_captcha', 'waiting_login', 'waiting_review', 'needs_confirmation'].includes(j.status),
      ).length,
      applied: jobs.filter((j) => j.status === 'applied').length,
      other: jobs.filter((j) => ['skipped', 'failed'].includes(j.status)).length,
    }),
    [jobs],
  );

  const filteredJobs = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return jobs.filter((job) => {
      if (filter === 'queued' && job.status !== 'queued') return false;
      if (filter === 'check' && job.status !== 'saved') return false;
      if (
        filter === 'human' &&
        !['waiting_captcha', 'waiting_login', 'waiting_review', 'needs_confirmation'].includes(job.status)
      ) {
        return false;
      }
      if (filter === 'applied' && job.status !== 'applied') return false;
      if (filter === 'other' && !['skipped', 'failed'].includes(job.status)) return false;

      if (!q) return true;
      return (
        job.title.toLowerCase().includes(q) ||
        job.company.toLowerCase().includes(q) ||
        job.location.toLowerCase().includes(q) ||
        job.platform.toLowerCase().includes(q) ||
        job.recruiterContact.toLowerCase().includes(q)
      );
    });
  }, [jobs, filter, tableSearch]);

  const isRunActive = Boolean(
    activeRun &&
      (activeRun.batchQueue ||
        ['working', 'waiting_captcha', 'waiting_login', 'waiting_review'].includes(activeRun.status)),
  );
  const activeStepIdx = activeRun ? currentPlanStep(activeRun.plan) : 0;
  const activeStepTitle =
    activeRun && activeStepIdx > 0
      ? activeRun.plan[activeStepIdx - 1]?.title ?? ''
      : activeRun?.cursor?.label || '';

  async function runAgentControl(action: 'continue' | 'skip' | 'stop') {
    if (!activeRun || controlBusy) return;
    setControlBusy(true);
    setError('');
    try {
      if (action === 'continue') await api.agentContinue(activeRun.platform);
      else if (action === 'skip') await api.agentSkipJob(activeRun.platform);
      else await api.agentStop(activeRun.platform);
      await onAgentRunsRefresh?.();
      await refreshJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to control the active run');
    } finally {
      setControlBusy(false);
    }
  }

  async function handleSearchJobs(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setSearching(true);
    try {
      const res = await api.searchPlatformJobs(targetPlatform, {
        query: searchQuery,
        location: searchLocation,
        maxResults: 15,
      });
      if (res.blocked) {
        setError(res.message);
      } else {
        setNotice(describeSearchResult(res));
        await refreshJobs();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  }

  async function handleAddManual(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.addJob({
        platform: targetPlatform,
        title: manualTitle,
        company: manualCompany,
        location: manualLocation,
        recruiterContact: manualRecruiter,
        jobUrl: manualUrl,
      });
      setManualTitle('');
      setManualCompany('');
      setManualLocation('');
      setManualRecruiter('');
      setManualUrl('');
      setNotice('Job opening added to queue.');
      await refreshJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add job');
    }
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.importJobsCsv(targetPlatform, csvText);
      setNotice(`Parsed ${res.parsedCount} row(s), imported ${res.importedCount} new job(s).`);
      await refreshJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV import failed');
    }
  }

  async function handleCsvFilePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    e.target.value = '';
  }

  async function launchSiteJobs(site: PlatformName, jobIds: string[]) {
    if (jobIds.length > 50) {
      setError('You can launch up to 50 jobs at a time. Deselect a few and try again.');
      return;
    }
    setError('');
    setNotice('');
    setMultiSiteChoice(null);
    setLaunchingAgent(true);
    try {
      await api.agentApplyJobs(site, {
        jobIds,
        pauseBeforeSubmit: true,
        delaySeconds,
      });
      setSelectedIds(new Set());
      navigate(`/platform/${site}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Agent run');
      setLaunchingAgent(false);
    }
  }

  async function runJobsInAgentStudio(jobIds: string[], bypassConfirm = false) {
    if (jobIds.length === 0) {
      setError('Select at least one queued job opening first.');
      return;
    }
    if (!bypassConfirm) {
      const needsConfirm = jobs.find((j) => jobIds.includes(j.id) && j.status === 'needs_confirmation');
      if (needsConfirm) {
        setConfirmRetryJob(needsConfirm);
        return;
      }
    }
    const grouped = {} as Record<PlatformName, string[]>;
    for (const id of jobIds) {
      const job = jobs.find((j) => j.id === id);
      const site = job?.platform ?? targetPlatform;
      if (!grouped[site]) grouped[site] = [];
      grouped[site].push(id);
    }
    const sites = Object.keys(grouped) as PlatformName[];
    if (sites.length > 1) {
      setMultiSiteChoice(grouped);
      return;
    }
    await launchSiteJobs(sites[0]!, grouped[sites[0]!]!);
  }

  async function handleStartRun() {
    const targetIds =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : filteredJobs.filter((j) => j.status === 'queued').map((j) => j.id);
    await runJobsInAgentStudio(targetIds);
  }

  async function handleBulkMarkApplied() {
    if (selectedIds.size === 0) return;
    await Promise.all(
      Array.from(selectedIds).map((id) => api.updateJob(id, { status: 'applied' })),
    );
    setSelectedIds(new Set());
    await refreshJobs();
  }

  async function handleBulkDelete() {
    if (selectedIds.size === 0) return;
    await Promise.all(Array.from(selectedIds).map((id) => api.deleteJob(id)));
    setSelectedIds(new Set());
    await refreshJobs();
  }

  function toggleAllVisible() {
    if (filteredJobs.every((j) => selectedIds.has(j.id)) && filteredJobs.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredJobs.map((j) => j.id)));
    }
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const runPct =
    activeRun?.batchQueue && activeRun.batchQueue.total > 0
      ? Math.round((activeRun.batchQueue.completed / activeRun.batchQueue.total) * 100)
      : 0;

  return (
    <div className="gp-animate-fade-up space-y-3.5">
      {/* Header */}
      <header className="ap-page-head">
        <div>
          <h1>
            Job queue
          </h1>
          <p>
            {counts.queued} queued · {counts.check > 0 && `${counts.check} to check · `}
            {counts.human} waiting · {counts.applied} applied
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by job site"
            disabled={isRunActive}
            value={filterSite}
            onChange={(e) => {
              const val = e.target.value as PlatformName | 'all';
              if (onChangeFilterSite) onChangeFilterSite(val);
              if (val !== 'all') onChangePlatform(val);
            }}
            className="ap-field w-auto min-w-[150px] text-xs font-medium"
          >
            <option value="all">All job sites</option>
            {platforms.map((p) => (
              <option key={p.platform} value={p.platform}>
                {p.meta.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void refreshJobs()}
            className="ap-btn ap-btn-secondary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingJobs ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => navigate(`/platform/${targetPlatform}`)}
            className="ap-btn ap-btn-secondary"
          >
            Open Agent
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-[16px] border border-bad-ink/20 bg-bad px-3.5 py-2.5 text-xs font-medium text-bad-ink">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-[16px] border border-line bg-peach px-3.5 py-2.5 text-xs font-medium text-link">
          {notice}
        </div>
      )}

      {multiSiteChoice && (
        <div className="rounded-[18px] border border-pri-line bg-peach p-3.5 text-xs">
          <div className="font-semibold text-ink">
            Selected jobs span multiple sites. Pick which site to start with:
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {(Object.entries(multiSiteChoice) as Array<[PlatformName, string[]]>).map(([site, ids]) => (
              <button
                key={site}
                type="button"
                onClick={() => void launchSiteJobs(site, ids)}
                className="ap-btn ap-btn-primary ap-btn-sm capitalize"
              >
                {site.replace(/_/g, ' ')} ({ids.length})
              </button>
            ))}
            <button
              type="button"
              onClick={() => setMultiSiteChoice(null)}
              className="ap-btn ap-btn-secondary ap-btn-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {confirmRetryJob && (
        <div className="ap-gate p-4" role="dialog" aria-label="Confirm application status">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Did &ldquo;{confirmRetryJob.title}&rdquo; go through?
              </h2>
              <p className="mt-0.5 text-xs text-nav">
                Apply/Submit was already clicked once. Confirm before trying again so you do not apply twice.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const jobId = confirmRetryJob.id;
                  setConfirmRetryJob(null);
                  void api.updateJob(jobId, { status: 'applied' }).then(refreshJobs);
                }}
                className="ap-btn ap-btn-primary ap-btn-sm"
              >
                Yes, mark applied
              </button>
              <button
                type="button"
                onClick={() => {
                  const jobId = confirmRetryJob.id;
                  setConfirmRetryJob(null);
                  void runJobsInAgentStudio([jobId], true);
                }}
                className="ap-btn ap-btn-secondary ap-btn-sm"
              >
                No, try again
              </button>
              <button
                type="button"
                onClick={() => setConfirmRetryJob(null)}
                className="ap-btn ap-btn-secondary ap-btn-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {activeRun && activeRun.pauseReason && (
        <div className="ap-gate p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/80 text-link">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  {activeRun.pauseReason === 'captcha'
                    ? 'Solve the CAPTCHA to continue'
                    : activeRun.pauseReason === 'login'
                      ? 'Sign in required in browser'
                      : activeRun.awaitingAnswer || /required field|need your input|answer \(/i.test(activeRun.pauseMessage || '')
                        ? 'Answer these'
                        : activeRun.awaitingSave
                          ? 'Save changes to your profile?'
                          : 'Check it before it goes'}
                </h2>
                <p className="mt-0.5 text-xs text-nav">{activeRun.pauseMessage}</p>
                {activeRun.batchQueue?.activeJobTitle && (
                  <button
                    type="button"
                    onClick={() => navigate(`/platform/${activeRun.platform}`)}
                    className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-link underline"
                  >
                    <span>Open {activeRun.batchQueue.activeJobTitle} in Agent</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeRun.awaitingSave && (
                <button
                  type="button"
                  onClick={() => navigate(`/platform/${activeRun.platform}`)}
                  className="ap-btn ap-btn-primary"
                >
                  Look at them
                </button>
              )}
              {!activeRun.awaitingSave && (
                <button
                  type="button"
                  disabled={controlBusy}
                  onClick={() => void runAgentControl('continue')}
                  className="ap-btn ap-btn-primary"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {activeRun.pauseReason === 'captcha'
                      ? 'I solved it — continue'
                      : activeRun.pauseReason === 'login'
                        ? 'I signed in — continue'
                        : activeRun.awaitingAnswer || /required field|need your input|answer \(/i.test(activeRun.pauseMessage || '')
                          ? 'Continue'
                          : 'I submitted it'}
                  </span>
                </button>
              )}
              {activeRun.batchQueue && (
                <button
                  type="button"
                  disabled={controlBusy}
                  onClick={() => void runAgentControl('skip')}
                  className="ap-btn ap-btn-secondary"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  <span>Skip</span>
                </button>
              )}
              <button
                type="button"
                disabled={controlBusy}
                onClick={() => void runAgentControl('stop')}
                className="ap-btn ap-btn-secondary"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Stop</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="ap-tabs" role="group" aria-label="Show the queue as">
        <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')} className="ap-tab">
          List
        </button>
        <button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')} className="ap-tab">
          Board
        </button>
      </div>

      {view === 'board' && (
        <div className="ap-scroll overflow-x-auto pb-2">
          <div className="grid min-w-[1200px] grid-cols-6 items-start gap-3">
            {BOARD_COLUMNS.map((column) => {
              const inColumn = jobs.filter((j) => column.statuses.includes(j.status));
              return (
                <section key={column.title} className="ap-card space-y-2.5 p-3" aria-label={column.title}>
                  <h2 className="flex items-center justify-between gap-2 px-1 font-semibold">
                    {column.title}
                    <span className="ap-count">{inColumn.length}</span>
                  </h2>
                  {inColumn.map((job) => (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => navigate(`/platform/${job.platform}`)}
                      className={`w-full space-y-2.5 rounded-[14px] border bg-white/80 p-3 text-left hover:bg-white ${
                        column.title === 'Needs you' ? 'border-pri' : 'border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <PlatformBadge platform={job.platform} size="sm" />
                        <span className="min-w-0">
                          <b className="block truncate font-semibold">{job.company || 'Company'}</b>
                          <span className="line-clamp-2 text-xs text-muted">{job.title}</span>
                        </span>
                      </span>
                      <StatusChip status={job.status} />
                    </button>
                  ))}
                  {inColumn.length === 0 && <p className="px-1 pb-1 text-xs text-muted">None</p>}
                </section>
              );
            })}
          </div>
        </div>
      )}

      <div className={view === 'list' ? 'grid items-start gap-3.5 xl:grid-cols-12' : 'hidden'}>
        {/* Left Add & Run panel */}
        <div className="grid items-start gap-3.5 md:grid-cols-2 xl:col-span-4 xl:grid-cols-1">
          <div className="ap-card space-y-3 p-4">
            <div>
              <label htmlFor="queue-add-site" className="mb-1 block text-xs font-semibold text-nav">
                Add jobs for site
              </label>
              <select
                id="queue-add-site"
                value={targetPlatform}
                onChange={(e) => setTargetPlatform(e.target.value as PlatformName)}
                className="ap-field text-xs"
              >
                {platforms.map((p) => (
                  <option key={p.platform} value={p.platform}>
                    {p.meta.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="ap-tabs !flex">
              {(
                [
                  { id: 'search', label: 'Search' },
                  { id: 'manual', label: 'Link' },
                  { id: 'csv', label: 'CSV' },
                ] as const
              ).map((tab) => {
                const active = addTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAddTab(tab.id)}
                    aria-pressed={active}
                    className="ap-tab ap-tab-sm flex-1 justify-center"
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {addTab === 'search' && !supportsSearch && (
              <div className="space-y-2.5 rounded-[16px] border border-line bg-well p-3 text-xs text-nav">
                <p>
                  <strong className="text-ink">{platformLabel}</strong> uses direct links or CSV rows.
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setAddTab('manual')} className="ap-btn ap-btn-primary ap-btn-sm">
                    Add link
                  </button>
                  <button type="button" onClick={() => setAddTab('csv')} className="ap-btn ap-btn-secondary ap-btn-sm">
                    CSV import
                  </button>
                </div>
              </div>
            )}

            {addTab === 'search' && supportsSearch && (
              <form onSubmit={handleSearchJobs} className="space-y-2.5">
                <div>
                  <label htmlFor="q-search-role" className="mb-1 block text-xs font-medium text-nav">
                    Role or keywords
                  </label>
                  <input
                    id="q-search-role"
                    type="text"
                    required
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Software Engineer"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label htmlFor="q-search-loc" className="mb-1 block text-xs font-medium text-nav">
                    Location
                  </label>
                  <input
                    id="q-search-loc"
                    type="text"
                    value={searchLocation}
                    onChange={(e) => setSearchLocation(e.target.value)}
                    placeholder="Bengaluru / Remote"
                    className="ap-field"
                  />
                </div>
                <button type="submit" disabled={searching} className="ap-btn ap-btn-primary w-full">
                  <Search className="h-3.5 w-3.5" />
                  <span>{searching ? 'Searching...' : `Search ${platformLabel}`}</span>
                </button>
              </form>
            )}

            {addTab === 'manual' && (
              <form onSubmit={handleAddManual} className="space-y-2">
                <input type="text" required value={manualTitle} onChange={(e) => setManualTitle(e.target.value)} placeholder="Job title *" aria-label="Job title" className="ap-field" />
                <input type="text" value={manualCompany} onChange={(e) => setManualCompany(e.target.value)} placeholder="Company" aria-label="Company" className="ap-field" />
                <input type="text" value={manualLocation} onChange={(e) => setManualLocation(e.target.value)} placeholder="Location" aria-label="Location" className="ap-field" />
                <input type="text" value={manualRecruiter} onChange={(e) => setManualRecruiter(e.target.value)} placeholder="Recruiter / contact (optional)" aria-label="Recruiter contact" className="ap-field" />
                <input type="url" required value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} placeholder={sampleUrl} aria-label="Job URL" className="ap-field" />
                <button type="submit" className="ap-btn ap-btn-primary w-full">
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add to {platformLabel}</span>
                </button>
              </form>
            )}

            {addTab === 'csv' && (
              <form onSubmit={handleImportCsv} className="space-y-2.5">
                <label className="ap-btn ap-btn-secondary w-fit cursor-pointer ap-btn-sm">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-nav" />
                  <span>Load .csv file</span>
                  <input type="file" accept=".csv,text/csv" onChange={handleCsvFilePick} className="hidden" />
                </label>
                <textarea rows={5} required value={csvText} onChange={(e) => setCsvText(e.target.value)} aria-label="CSV rows" className="ap-field font-mono text-xs" />
                <button type="submit" className="ap-btn ap-btn-primary w-full">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Import CSV</span>
                </button>
              </form>
            )}
          </div>

          <div className="ap-card space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Run queued jobs</h2>
              {activeRun && <StatusChip status={activeRun.status === 'working' ? 'applying' : activeRun.status === 'ready' ? 'queued' : (activeRun.status as JobStatus)} />}
            </div>
            <p className="text-xs text-muted">
              Up to <strong className="text-ink">{maxParallelJobs}</strong> job{maxParallelJobs === 1 ? '' : 's'} at the same time. Always stops before final submit for your review.
            </p>

            {activeRun && (
              <div className="space-y-2 rounded-[14px] border border-line bg-well p-3 text-xs">
                <div className="flex items-center justify-between gap-2 font-semibold text-ink">
                  <span className="truncate">{activeRun.batchQueue?.activeJobTitle || activeRun.platformName}</span>
                  <button
                    type="button"
                    onClick={() => navigate(`/platform/${activeRun.platform}`)}
                    className="shrink-0 text-link underline"
                  >
                    Open live
                  </button>
                </div>
                {activeStepTitle && (
                  <div className="text-muted">
                    Step {activeStepIdx > 0 ? `${activeStepIdx}/${activeRun.plan.length}: ` : ''}{activeStepTitle}
                  </div>
                )}
                {activeRun.batchQueue && activeRun.batchQueue.total > 0 && (
                  <div>
                    <div className="flex justify-between text-xs font-semibold text-nav tabular-nums">
                      <span>
                        {activeRun.batchQueue.completed}/{activeRun.batchQueue.total} finished
                      </span>
                      <span className="text-link">{runPct}%</span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-soft">
                      <div className="h-full rounded-full bg-pri transition-all" style={{ width: `${runPct}%` }} />
                    </div>
                  </div>
                )}
                {activeRun.batchQueue?.parallelWorkers && activeRun.batchQueue.parallelWorkers.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="font-semibold text-nav">Open tabs ({activeRun.batchQueue.parallelWorkers.length})</div>
                    {activeRun.batchQueue.parallelWorkers.map((w) => (
                      <button
                        key={w.jobId}
                        type="button"
                        onClick={() => {
                          void api.agentFocusJob(activeRun.platform, w.jobId).catch(() => undefined);
                          navigate(`/platform/${activeRun.platform}`);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-[10px] bg-white/80 px-2.5 py-1.5 text-left hover:bg-white"
                      >
                        <span className="min-w-0 truncate text-ink">{w.jobTitle}</span>
                        <StatusChip status={w.status} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <label className="flex items-center justify-between gap-2 text-xs font-medium text-nav">
              <span>Delay between waves (sec)</span>
              <input
                type="number"
                min={2}
                max={120}
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(Number(e.target.value) || 10)}
                className="ap-field w-20 text-right text-xs"
              />
            </label>

            {isRunActive ? (
              <div className="flex flex-wrap gap-2">
                {activeRun?.batchQueue && (
                  <button
                    type="button"
                    disabled={controlBusy}
                    onClick={() => void runAgentControl('skip')}
                    className="ap-btn ap-btn-secondary flex-1"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    <span>Skip</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={controlBusy}
                  onClick={() => void runAgentControl('stop')}
                  className="ap-btn ap-btn-secondary flex-1 border-bad-ink/30 text-bad-ink"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop</span>
                </button>
              </div>
            ) : (
              <button type="button" disabled={launchingAgent} onClick={() => void handleStartRun()} className="ap-btn ap-btn-primary w-full">
                <Play className="h-3.5 w-3.5" />
                <span>
                  {launchingAgent
                    ? 'Starting Agent...'
                    : (() => {
                        const count =
                          selectedIds.size > 0
                            ? selectedIds.size
                            : filteredJobs.filter((j) => j.status === 'queued').length;
                        const label = selectedIds.size > 0 ? `${count} selected` : `${count} queued`;
                        return `Open in Agent (${label})`;
                      })()}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Right Job Queue Table */}
        <div className="ap-card p-4 xl:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="ap-tabs" role="tablist" aria-label="Job status filter">
              {(
                [
                  { id: 'all', label: `All (${jobs.length})` },
                  { id: 'queued', label: `Queued (${counts.queued})` },
                  { id: 'check', label: `Check first (${counts.check})` },
                  { id: 'human', label: `Needs you (${counts.human})` },
                  { id: 'applied', label: `Applied (${counts.applied})` },
                  { id: 'other', label: `Other (${counts.other})` },
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(tab.id)}
                    className="ap-tab ap-tab-sm"
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Search queue..."
                aria-label="Search queue"
                className="ap-field w-48 pl-8 text-xs"
              />
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-line bg-peach px-3.5 py-2 text-xs">
              <span className="font-semibold text-ink">
                {selectedIds.size} selected
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={launchingAgent}
                  onClick={() => void runJobsInAgentStudio(Array.from(selectedIds))}
                  className="ap-btn ap-btn-primary ap-btn-sm"
                >
                  <Play className="h-3 w-3" />
                  <span>{launchingAgent ? 'Starting...' : 'Apply selected'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkMarkApplied()}
                  className="ap-btn ap-btn-secondary ap-btn-sm"
                >
                  Mark applied
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkDelete()}
                  className="ap-btn ap-btn-secondary ap-btn-sm border-bad-ink/25.5 text-bad-ink"
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          {filteredJobs.length === 0 ? (
            <div className="rounded-[16px] border border-line bg-well py-12 text-center">
              <p className="text-sm font-semibold text-ink">No jobs in this view yet.</p>
              <p className="mt-1 text-xs text-muted">
                Add jobs by search, link, or CSV on the left.
              </p>
            </div>
          ) : (
            <div className="ap-scroll overflow-x-auto">
              <table className="w-full text-left text-xs max-lg:block">
                <thead>
                  <tr className="border-b border-line text-xs font-semibold text-muted">
                    <th className="py-2 pr-2.5">
                      <input
                        type="checkbox"
                        aria-label="Select all visible jobs"
                        checked={
                          filteredJobs.length > 0 &&
                          filteredJobs.every((j) => selectedIds.has(j.id))
                        }
                        onChange={toggleAllVisible}
                        className="h-3.5 w-3.5 rounded accent-link"
                      />
                    </th>
                    <th className="py-2 pr-2.5">Job &amp; site</th>
                    <th className="py-2 pr-2.5 max-lg:hidden">Status</th>
                    <th className="py-2 text-right max-lg:hidden">Actions</th>
                  </tr>
                </thead>
                {/* On a small screen each job is a small block with its buttons underneath. */}
                <tbody className="divide-y divide-line max-lg:block">
                  {filteredJobs.map((job) => (
                    <tr key={job.id} className="transition-colors hover:bg-well max-lg:flex max-lg:flex-wrap">
                      <td className="py-2.5 pr-2.5 align-top">
                        <input
                          type="checkbox"
                          aria-label={`Select ${job.title}`}
                          checked={selectedIds.has(job.id)}
                          onChange={() => toggleOne(job.id)}
                          className="mt-1 h-3.5 w-3.5 rounded accent-link"
                        />
                      </td>
                      <td className="py-2.5 pr-2.5 align-top max-lg:min-w-0 max-lg:flex-1">
                        <div className="flex items-start gap-2">
                          <PlatformBadge platform={job.platform} size="sm" />
                          <div className="min-w-0">
                            <a
                              href={job.jobUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-ink hover:text-link"
                            >
                              <span className="lg:truncate">{job.title}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 text-muted" />
                            </a>
                            <div className="mt-0.5 text-xs text-muted">
                              {[job.company, job.location, job.salary].filter(Boolean).join(' · ') ||
                                'Direct link'}
                            </div>
                            {job.recruiterContact && (
                              <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-peach px-2 py-0.5 text-xs font-medium text-link">
                                <UserCheck className="h-3 w-3" />
                                <span>{job.recruiterContact}</span>
                              </div>
                            )}
                            {job.status === 'saved' && (
                              <p className="mt-1 text-xs font-medium text-need-ink">
                                {jobCheckReason(job.description) || 'Open the job and see if it fits you.'}
                              </p>
                            )}
                            {job.notes && <p className="mt-1 text-xs text-muted">{job.notes}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-2.5 align-top">
                        <StatusChip status={job.status} />
                      </td>
                      <td className="py-2.5 text-right align-top max-lg:w-full max-lg:pt-0">
                        <div className="inline-flex items-center gap-1.5">
                          {job.status !== 'applied' ? (
                            <>
                              {job.status === 'saved' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void api
                                      .updateJob(job.id, { status: 'queued' })
                                      .then(refreshJobs)
                                      .catch((err) =>
                                        setError(err instanceof Error ? err.message : 'The job could not be added'),
                                      )
                                  }
                                  className="ap-btn ap-btn-primary ap-btn-sm"
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>Add to queue</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={launchingAgent}
                                  onClick={() => void runJobsInAgentStudio([job.id])}
                                  className="ap-btn ap-btn-secondary ap-btn-sm"
                                >
                                  <Play className="h-3 w-3" />
                                  <span>Apply</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void api.updateJob(job.id, { status: 'applied' }).then(refreshJobs)
                                }
                                className="ap-btn ap-btn-secondary ap-btn-sm"
                              >
                                Mark applied
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void api.updateJob(job.id, { status: 'queued' }).then(refreshJobs)
                              }
                              className="ap-btn ap-btn-secondary ap-btn-sm"
                            >
                              Re-queue
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Delete job"
                            onClick={() => void api.deleteJob(job.id).then(refreshJobs)}
                            className="rounded-full p-2.5 text-muted hover:bg-bad hover:text-bad-ink"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
