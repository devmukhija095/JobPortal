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
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { PlatformBadge } from '../components/PlatformBadge';
import { springs } from '../lib/motion-tokens';
import type {
  CandidateProfile,
  JobOpening,
  JobStatus,
  PlatformName,
  PlatformSummary,
  RunnerStateSnapshot,
} from '../types';

interface WorkspacePageProps {
  platform: PlatformName;
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  runnerState: RunnerStateSnapshot;
  onChangePlatform: (platform: PlatformName) => void;
  onRunnerSnapshot?: (snapshot: RunnerStateSnapshot) => void;
}

const STATUS_BADGE: Record<JobStatus, { label: string; cls: string }> = {
  saved: { label: 'Saved', cls: 'bg-slate-100 text-slate-600' },
  queued: { label: 'Queued', cls: 'bg-[#eaf1ff] text-[#204887]' },
  applying: { label: 'Applying...', cls: 'bg-sky-50 text-sky-700' },
  waiting_captcha: {
    label: 'Waiting CAPTCHA',
    cls: 'bg-amber-100 text-amber-900',
  },
  waiting_login: {
    label: 'Waiting Login',
    cls: 'bg-amber-100 text-amber-900',
  },
  waiting_review: {
    label: 'Waiting Review',
    cls: 'bg-[#eaf1ff] text-[#173566]',
  },
  needs_confirmation: {
    label: 'Needs Confirmation',
    cls: 'bg-amber-50 text-amber-800',
  },
  applied: {
    label: 'Applied',
    cls: 'bg-emerald-50 text-emerald-700',
  },
  skipped: { label: 'Skipped', cls: 'bg-slate-100 text-slate-600' },
  failed: { label: 'Failed', cls: 'bg-rose-50 text-rose-700' },
};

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

export function WorkspacePage({
  platform,
  platforms,
  profile,
  runnerState,
  onChangePlatform,
  onRunnerSnapshot: _onRunnerSnapshot,
}: WorkspacePageProps) {
  const activePlatformSummary = platforms.find((p) => p.platform === platform);
  const activePlatformMeta = activePlatformSummary?.meta;
  const platformLabel = activePlatformMeta?.name ?? platform;
  const sampleUrl = activePlatformMeta?.sampleJobUrl ?? 'https://www.linkedin.com/jobs/view/example';
  const supportsSearch = activePlatformMeta?.supportsSearch ?? true;

  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'all' | 'queued' | 'human' | 'applied' | 'other'>('all');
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

  const [pauseBeforeSubmit, setPauseBeforeSubmit] = useState(true);
  const [delaySeconds, setDelaySeconds] = useState(10);

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [launchingAgent, setLaunchingAgent] = useState(false);
  const navigate = useNavigate();
  const prevPauseRef = useRef<string | null>(null);

  async function refreshJobs() {
    setLoadingJobs(true);
    try {
      const res = await api.listJobs(platform);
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
    if (!supportsSearch) {
      setAddTab('manual');
    }
    setCsvText(
      `title,company,location,recruiter,url\nFull Stack Developer,Example Tech,Bengaluru,Hiring Lead,${sampleUrl}`,
    );
  }, [platform, sampleUrl, supportsSearch]);

  useEffect(() => {
    if (runnerState.run) {
      void refreshJobs();
    }
  }, [runnerState.run?.status, runnerState.run?.completedJobs, runnerState.run?.currentJobId]);

  useEffect(() => {
    const pauseKey = runnerState.pauseReason
      ? `${runnerState.pauseReason}:${runnerState.currentJob?.id ?? ''}`
      : null;
    if (pauseKey && pauseKey !== prevPauseRef.current) {
      playAttentionTone();
    }
    prevPauseRef.current = pauseKey;
  }, [runnerState.pauseReason, runnerState.currentJob?.id]);

  const counts = useMemo(
    () => ({
      queued: jobs.filter((j) => j.status === 'queued' || j.status === 'saved').length,
      human: jobs.filter((j) =>
        ['waiting_captcha', 'waiting_login', 'waiting_review'].includes(j.status),
      ).length,
      applied: jobs.filter((j) => j.status === 'applied').length,
      other: jobs.filter((j) => ['skipped', 'failed'].includes(j.status)).length,
    }),
    [jobs],
  );

  const filteredJobs = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return jobs.filter((job) => {
      if (filter === 'queued' && job.status !== 'queued' && job.status !== 'saved') return false;
      if (
        filter === 'human' &&
        !['waiting_captcha', 'waiting_login', 'waiting_review'].includes(job.status)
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
        job.recruiterContact.toLowerCase().includes(q)
      );
    });
  }, [jobs, filter, tableSearch]);

  const isRunActive = Boolean(
    runnerState.run &&
      ['running', 'waiting_captcha', 'waiting_login', 'waiting_review'].includes(
        runnerState.run.status,
      ),
  );

  async function handleSearchJobs(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setSearching(true);
    try {
      const res = await api.searchPlatformJobs(platform, {
        query: searchQuery,
        location: searchLocation,
        maxResults: 15,
      });
      if (res.blocked) {
        setError(res.message);
      } else {
        setNotice(`${res.message} (${res.importedCount} added to queue)`);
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
        platform,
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
      const res = await api.importJobsCsv(platform, csvText);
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

  async function runJobsInAgentStudio(jobIds: string[]) {
    if (jobIds.length === 0) {
      setError('Select at least one queued job opening first.');
      return;
    }
    setError('');
    setNotice('');
    setLaunchingAgent(true);
    try {
      await api.agentApplyJobs(platform, {
        jobIds,
        pauseBeforeSubmit,
        delaySeconds,
      });
      setSelectedIds(new Set());
      navigate(`/platform/${platform}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Agent Studio apply run');
      setLaunchingAgent(false);
    }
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
    runnerState.run && runnerState.run.totalJobs > 0
      ? Math.round((runnerState.run.completedJobs / runnerState.run.totalJobs) * 100)
      : 0;

  return (
    <div className="gp-animate-fade-up space-y-5 pb-12 pt-1">
      {/* Slim Cockpit Header Matching Studio */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <PlatformBadge platform={platform} size="sm" />

          <select
            aria-label="Switch active platform"
            disabled={isRunActive}
            value={platform}
            onChange={(e) => onChangePlatform(e.target.value as PlatformName)}
            className="rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-slate-900 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] outline-none transition hover:text-[#204887] disabled:opacity-50"
          >
            {platforms.map((p) => (
              <option key={p.platform} value={p.platform}>
                {p.meta.name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-full bg-white/95 p-1 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.08)]">
            <NavLink
              to={`/platform/${platform}`}
              end
              className={({ isActive }) =>
                `ap-press relative rounded-full px-3 py-1 text-xs font-semibold ${
                  isActive ? 'text-white' : 'text-slate-600 hover:text-[#204887]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="ap-cockpit-mode-pill"
                      transition={springs.snappy}
                      className="absolute inset-0 rounded-full bg-[#204887]"
                    />
                  )}
                  <span className="relative z-10">Live Browser + Agent Studio</span>
                </>
              )}
            </NavLink>
            <NavLink
              to={`/platform/${platform}/queue`}
              className={({ isActive }) =>
                `ap-press relative rounded-full px-3 py-1 text-xs font-semibold ${
                  isActive ? 'text-white' : 'text-slate-600 hover:text-[#204887]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="ap-cockpit-mode-pill"
                      transition={springs.snappy}
                      className="absolute inset-0 rounded-full bg-[#204887]"
                    />
                  )}
                  <span className="relative z-10">Batch CSV Queue &amp; Runner</span>
                </>
              )}
            </NavLink>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden items-center gap-2 rounded-full bg-white/90 px-3.5 py-1.5 text-xs text-slate-500 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] tabular-nums sm:flex">
            <span>
              <strong className="font-bold text-[#204887]">{counts.queued}</strong> queued
            </span>
            <span className="text-slate-300">·</span>
            <span>
              <strong className="font-bold text-amber-600">{counts.human}</strong> paused
            </span>
            <span className="text-slate-300">·</span>
            <span>
              <strong className="font-bold text-emerald-700">{counts.applied}</strong> applied
            </span>
          </div>

          <button
            type="button"
            onClick={() => refreshJobs()}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-600 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] transition hover:text-[#204887]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingJobs ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-2xl bg-[#eaf1ff] px-4 py-3 text-xs font-medium text-[#204887]">
          {notice}
        </div>
      )}

      {runnerState.pauseReason && (
        <div className="rounded-2xl bg-amber-50 p-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-200/80 text-amber-900">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-amber-950">
                  {runnerState.pauseReason === 'captcha'
                    ? 'Manual CAPTCHA Verification Required'
                    : runnerState.pauseReason === 'login'
                      ? 'Portal Login Required in Browser'
                      : 'Ready for Final Review & Submit'}
                </h2>
                <p className="mt-0.5 text-xs text-amber-900">{runnerState.pauseMessage}</p>
                {runnerState.currentJob && (
                  <a
                    href={runnerState.currentJob.jobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-amber-900 underline"
                  >
                    <span>{runnerState.currentJob.title}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void api.resumeRun()}
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {runnerState.pauseReason === 'captcha'
                    ? 'I Solved It — Resume'
                    : runnerState.pauseReason === 'login'
                      ? 'I Signed In — Resume'
                      : 'Confirm Applied & Next'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void api.skipJob()}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <SkipForward className="h-4 w-4" />
                <span>Skip</span>
              </button>
              <button
                type="button"
                onClick={() => void api.stopRun()}
                className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <Square className="h-4 w-4" />
                <span>Stop</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Left Intake & Runner Cards */}
        <div className="space-y-5 lg:col-span-4">
          <div className="ap-card p-5">
            <div className="mb-4 flex rounded-full bg-slate-100/85 p-1 text-xs font-semibold">
              {(
                [
                  { id: 'search', label: 'Search' },
                  { id: 'manual', label: 'Add URL' },
                  { id: 'csv', label: 'CSV Import' },
                ] as const
              ).map((tab) => {
                const active = addTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAddTab(tab.id)}
                    className={`ap-press relative flex-1 rounded-full py-1.5 ${
                      active ? 'text-[#204887]' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="ap-queue-intake-pill"
                        transition={springs.snappy}
                        className="absolute inset-0 rounded-full bg-white shadow-2xs"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {addTab === 'search' && !supportsSearch && (
              <div className="space-y-3 rounded-2xl bg-[#f5f8ff] p-4 text-xs text-slate-600">
                <p className="leading-relaxed">
                  <strong className="text-slate-900">{platformLabel}</strong> covers direct company career portals. Add URLs or import CSV rows and ApplyPilot fills all fields automatically.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAddTab('manual')}
                    className="rounded-full bg-[#204887] px-3.5 py-1.5 text-xs font-semibold text-white"
                  >
                    Add Career URL
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddTab('csv')}
                    className="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#204887] shadow-2xs"
                  >
                    CSV Import
                  </button>
                </div>
              </div>
            )}

            {addTab === 'search' && supportsSearch && (
              <form onSubmit={handleSearchJobs} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">
                    Role / Keywords
                  </label>
                  <input
                    type="text"
                    required
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Software Engineer"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">Location</label>
                  <input
                    type="text"
                    value={searchLocation}
                    onChange={(e) => setSearchLocation(e.target.value)}
                    placeholder="Bengaluru / Remote"
                    className="ap-field"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#204887] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#173566] disabled:opacity-60"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>{searching ? 'Searching...' : `Search ${platformLabel} Openings`}</span>
                </button>
              </form>
            )}

            {addTab === 'manual' && (
              <form onSubmit={handleAddManual} className="space-y-2.5">
                <input
                  type="text"
                  required
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  placeholder="Job Title *"
                  className="ap-field"
                />
                <input
                  type="text"
                  value={manualCompany}
                  onChange={(e) => setManualCompany(e.target.value)}
                  placeholder="Company"
                  className="ap-field"
                />
                <input
                  type="text"
                  value={manualLocation}
                  onChange={(e) => setManualLocation(e.target.value)}
                  placeholder="Location"
                  className="ap-field"
                />
                <input
                  type="text"
                  value={manualRecruiter}
                  onChange={(e) => setManualRecruiter(e.target.value)}
                  placeholder="Recruiter / Hiring Manager (optional)"
                  className="ap-field"
                />
                <input
                  type="url"
                  required
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                  placeholder={sampleUrl}
                  className="ap-field"
                />
                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#204887] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#173566]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add to {platformLabel} Queue</span>
                </button>
              </form>
            )}

            {addTab === 'csv' && (
              <form onSubmit={handleImportCsv} className="space-y-3">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-[#204887] hover:bg-[#eaf1ff]">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Load .csv file</span>
                  <input type="file" accept=".csv,text/csv" onChange={handleCsvFilePick} className="hidden" />
                </label>
                <textarea
                  rows={5}
                  required
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className="ap-field font-mono text-xs"
                />
                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#204887] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#173566]"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Import CSV to {platformLabel}</span>
                </button>
              </form>
            )}
          </div>

          <div className="ap-card p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold tracking-tight text-slate-900">
                Parallel Apply Runner
              </h3>
              {runnerState.run && (
                <span className="rounded-full bg-[#eaf1ff] px-2.5 py-0.5 text-[11px] font-semibold uppercase text-[#204887]">
                  {runnerState.run.status.replace('_', ' ')}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Runs up to 10 tabs concurrently inside your authenticated {platformLabel} session.
            </p>

            {runnerState.run && runnerState.run.totalJobs > 0 && (
              <div className="mt-3">
                <div className="flex justify-between text-[11px] font-semibold text-slate-600 tabular-nums">
                  <span>
                    {runnerState.run.completedJobs}/{runnerState.run.totalJobs}
                  </span>
                  <span className="text-[#204887]">{runPct}%</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-[#204887] transition-all"
                    style={{ width: `${runPct}%` }}
                  />
                </div>
              </div>
            )}

            <div className="mt-4 space-y-3">
              <label className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
                <span>Pause before final submit</span>
                <input
                  type="checkbox"
                  checked={pauseBeforeSubmit}
                  onChange={(e) => setPauseBeforeSubmit(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#204887]"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
                <span>Delay between waves (sec)</span>
                <input
                  type="number"
                  min={2}
                  max={120}
                  value={delaySeconds}
                  onChange={(e) => setDelaySeconds(Number(e.target.value) || 10)}
                  className="w-20 rounded-xl bg-slate-100 px-3 py-1 text-right text-xs outline-none focus:bg-white focus:ring-2 focus:ring-[#204887]/15"
                />
              </label>

              {isRunActive ? (
                <button
                  type="button"
                  onClick={() => void api.stopRun()}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  <Square className="h-4 w-4" />
                  <span>Stop Active Run</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={launchingAgent}
                  onClick={() => void handleStartRun()}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#204887] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_6px_16px_-6px_rgba(32,72,135,0.45)] transition hover:bg-[#173566] disabled:opacity-60"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>
                    {launchingAgent
                      ? 'Launching Parallel Tabs...'
                      : (() => {
                          const count =
                            selectedIds.size > 0
                              ? selectedIds.size
                              : filteredJobs.filter((j) => j.status === 'queued').length;
                          const label =
                            selectedIds.size > 0 ? `${count} selected` : `${count} queued`;
                          return count > 1
                            ? `Apply in Parallel via Studio (${label})`
                            : `Apply via Agent Studio (${label})`;
                        })()}
                  </span>
                </button>
              )}
            </div>

            {runnerState.events.length > 0 && (
              <div className="ap-scroll mt-4 max-h-48 space-y-1.5 overflow-y-auto rounded-2xl bg-[#0f172a] p-3.5 font-mono text-[11px] text-slate-200">
                {runnerState.events
                  .slice()
                  .reverse()
                  .map((evt) => (
                    <div
                      key={evt.id}
                      className={
                        evt.level === 'warn'
                          ? 'text-amber-300'
                          : evt.level === 'error'
                            ? 'text-rose-300'
                            : evt.level === 'success'
                              ? 'text-emerald-300'
                              : 'text-sky-200'
                      }
                    >
                      [{new Date(evt.createdAt).toLocaleTimeString()}] {evt.message}
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Borderless Job Openings Table */}
        <div className="ap-card p-6 lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-full bg-slate-100/85 p-1 text-xs font-semibold">
              {(
                [
                  { id: 'all', label: `All (${jobs.length})` },
                  { id: 'queued', label: `Queued (${counts.queued})` },
                  { id: 'human', label: `Needs Human (${counts.human})` },
                  { id: 'applied', label: `Applied (${counts.applied})` },
                  { id: 'other', label: `Other (${counts.other})` },
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`ap-press relative rounded-full px-3 py-1 ${
                      active ? 'text-[#204887]' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="ap-queue-filter-pill"
                        transition={springs.snappy}
                        className="absolute inset-0 rounded-full bg-white shadow-2xs"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Search queue..."
                className="w-52 rounded-full bg-slate-100/85 py-1.5 pl-8 pr-3.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none transition focus:bg-white focus:ring-2 focus:ring-[#204887]/15"
              />
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#eaf1ff] px-4 py-2.5 text-xs">
              <span className="font-semibold text-[#204887]">
                {selectedIds.size} opening{selectedIds.size === 1 ? '' : 's'} selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={launchingAgent}
                  onClick={() => void runJobsInAgentStudio(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1 rounded-full bg-[#204887] px-3.5 py-1 font-semibold text-white hover:bg-[#173566] disabled:opacity-60"
                >
                  <Play className="h-3 w-3" />
                  <span>{launchingAgent ? 'Starting...' : `Apply Selected (${selectedIds.size})`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkMarkApplied()}
                  className="rounded-full bg-white px-3 py-1 font-semibold text-emerald-700 hover:bg-emerald-50"
                >
                  Mark Applied
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkDelete()}
                  className="rounded-full bg-white px-3 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                >
                  Delete Selected
                </button>
              </div>
            </div>
          )}

          {filteredJobs.length === 0 ? (
            <div className="rounded-2xl bg-slate-50/75 py-16 text-center">
              <p className="text-sm font-semibold text-slate-900">
                No {platformLabel} job openings in this view yet.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Use <strong>{supportsSearch ? 'Search' : 'Add URL'}</strong> or{' '}
                <strong>CSV Import</strong> on the left to queue openings.
              </p>
            </div>
          ) : (
            <div className="ap-scroll overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 pr-3">
                      <input
                        type="checkbox"
                        checked={
                          filteredJobs.length > 0 &&
                          filteredJobs.every((j) => selectedIds.has(j.id))
                        }
                        onChange={toggleAllVisible}
                        className="h-4 w-4 rounded accent-[#204887]"
                      />
                    </th>
                    <th className="py-2.5 pr-3">Opening &amp; Outreach Contact</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100/80">
                  {filteredJobs.map((job) => {
                    const badge = STATUS_BADGE[job.status];
                    return (
                      <tr key={job.id} className="transition hover:bg-slate-50/80">
                        <td className="py-3.5 pr-3 align-top">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(job.id)}
                            onChange={() => toggleOne(job.id)}
                            className="mt-1 h-4 w-4 rounded accent-[#204887]"
                          />
                        </td>
                        <td className="py-3.5 pr-3 align-top">
                          <a
                            href={job.jobUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 font-semibold text-slate-900 transition hover:text-[#204887]"
                          >
                            <span>{job.title}</span>
                            <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                          </a>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {[job.company, job.location, job.salary].filter(Boolean).join(' · ') ||
                              'Direct link'}
                          </div>
                          {job.recruiterContact && (
                            <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                              <UserCheck className="h-3 w-3" />
                              <span>{job.recruiterContact}</span>
                            </div>
                          )}
                          {job.notes && <p className="mt-1 text-xs text-slate-500">{job.notes}</p>}
                        </td>
                        <td className="py-3.5 pr-3 align-top">
                          <span
                            className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3.5 text-right align-top">
                          <div className="inline-flex items-center gap-1.5">
                            {job.status !== 'applied' ? (
                              <>
                                <button
                                  type="button"
                                  disabled={launchingAgent}
                                  onClick={() => void runJobsInAgentStudio([job.id])}
                                  className="inline-flex items-center gap-1 rounded-full bg-[#204887] px-3 py-1 text-xs font-semibold text-white transition hover:bg-[#173566] disabled:opacity-60"
                                >
                                  <Play className="h-3 w-3" />
                                  <span>Apply</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void api.updateJob(job.id, { status: 'applied' }).then(refreshJobs)
                                  }
                                  className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 transition hover:bg-[#eaf1ff] hover:text-[#204887]"
                                >
                                  Mark Applied
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void api.updateJob(job.id, { status: 'queued' }).then(refreshJobs)
                                }
                                className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-200"
                              >
                                Re-queue
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label="Delete job"
                              onClick={() => void api.deleteJob(job.id).then(refreshJobs)}
                              className="rounded-full p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
