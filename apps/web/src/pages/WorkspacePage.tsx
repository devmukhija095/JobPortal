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
import type {
  CandidateProfile,
  JobOpening,
  PlatformName,
  PlatformSummary,
  RunnerStateSnapshot,
} from '../types';
import { StatusChip } from '../ui/StatusChip';

interface WorkspacePageProps {
  platform: PlatformName;
  filterSite?: PlatformName | 'all';
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  runnerState: RunnerStateSnapshot;
  onChangePlatform: (platform: PlatformName) => void;
  onChangeFilterSite?: (site: PlatformName | 'all') => void;
  onRunnerSnapshot?: (snapshot: RunnerStateSnapshot) => void;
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

export function WorkspacePage({
  platform,
  filterSite = 'all',
  platforms,
  profile,
  runnerState,
  onChangePlatform,
  onChangeFilterSite,
  onRunnerSnapshot: _onRunnerSnapshot,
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

  const [delaySeconds, setDelaySeconds] = useState(10);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [launchingAgent, setLaunchingAgent] = useState(false);
  const [multiSiteChoice, setMultiSiteChoice] = useState<Record<PlatformName, string[]> | null>(null);
  const navigate = useNavigate();
  const prevPauseRef = useRef<string | null>(null);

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
      if (filter === 'queued' && job.status !== 'queued' && job.status !== 'saved') return false;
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
      const res = await api.searchPlatformJobs(targetPlatform, {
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

  async function runJobsInAgentStudio(jobIds: string[]) {
    if (jobIds.length === 0) {
      setError('Select at least one queued job opening first.');
      return;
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
    runnerState.run && runnerState.run.totalJobs > 0
      ? Math.round((runnerState.run.completedJobs / runnerState.run.totalJobs) * 100)
      : 0;

  return (
    <div className="gp-animate-fade-up space-y-3.5">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-[21px] font-semibold tracking-tight text-[#0F1B30] sm:text-[22px]">
            Job queue
          </h1>
          <p className="mt-0.5 text-[12.5px] text-[#55627A]">
            {counts.queued} queued · {counts.human} waiting · {counts.applied} applied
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
            className="ap-field w-auto min-w-[150px] text-[12.5px] font-medium"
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
        <div role="alert" className="rounded-[10px] border border-[#B42318]/20 bg-[#FEF3F2] px-3.5 py-2.5 text-[12.5px] font-medium text-[#B42318]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-[10px] border border-[#DCE8FF] bg-[#EAF1FF] px-3.5 py-2.5 text-[12.5px] font-medium text-[#173566]">
          {notice}
        </div>
      )}

      {multiSiteChoice && (
        <div className="rounded-[12px] border border-[#204887]/35 bg-[#EAF1FF] p-3.5 text-[12.5px]">
          <div className="font-semibold text-[#0F1B30]">
            Selected jobs span multiple sites. Pick which site to start with:
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {(Object.entries(multiSiteChoice) as Array<[PlatformName, string[]]>).map(([site, ids]) => (
              <button
                key={site}
                type="button"
                onClick={() => void launchSiteJobs(site, ids)}
                className="ap-btn ap-btn-primary min-h-[30px] text-[12px] capitalize"
              >
                {site.replace(/_/g, ' ')} ({ids.length})
              </button>
            ))}
            <button
              type="button"
              onClick={() => setMultiSiteChoice(null)}
              className="ap-btn ap-btn-secondary min-h-[30px] text-[12px]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {runnerState.pauseReason && (
        <div className="rounded-[12px] border border-[#204887]/35 bg-[#EAF1FF] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#DCE8FF] text-[#204887]">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-[13.5px] font-semibold text-[#0F1B30]">
                  {runnerState.pauseReason === 'captcha'
                    ? 'Solve the CAPTCHA to continue'
                    : runnerState.pauseReason === 'login'
                      ? 'Sign in required in browser'
                      : 'Ready to check before sending'}
                </h2>
                <p className="mt-0.5 text-[12px] text-[#45536B]">{runnerState.pauseMessage}</p>
                {runnerState.currentJob && (
                  <a
                    href={runnerState.currentJob.jobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-[#204887] underline"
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
                className="ap-btn ap-btn-primary"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {runnerState.pauseReason === 'captcha'
                    ? 'I solved it — resume'
                    : runnerState.pauseReason === 'login'
                      ? 'I signed in — resume'
                      : 'I submitted it'}
                </span>
              </button>
              <button type="button" onClick={() => void api.skipJob()} className="ap-btn ap-btn-secondary">
                <SkipForward className="h-3.5 w-3.5" />
                <span>Skip</span>
              </button>
              <button type="button" onClick={() => void api.stopRun()} className="ap-btn ap-btn-secondary">
                <Square className="h-3.5 w-3.5" />
                <span>Stop</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid items-start gap-3.5 lg:grid-cols-12">
        {/* Left Add & Run panel */}
        <div className="space-y-3.5 lg:col-span-4">
          <div className="ap-card space-y-3 p-4">
            <div>
              <label htmlFor="queue-add-site" className="mb-1 block text-[12px] font-semibold text-[#45536B]">
                Add jobs for site
              </label>
              <select
                id="queue-add-site"
                value={targetPlatform}
                onChange={(e) => setTargetPlatform(e.target.value as PlatformName)}
                className="ap-field text-[12.5px]"
              >
                {platforms.map((p) => (
                  <option key={p.platform} value={p.platform}>
                    {p.meta.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-1 rounded-[9px] bg-[#F1F5FC] p-0.5 text-[12px] font-semibold">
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
                    className={`flex-1 rounded-[7px] py-1.5 transition-colors ${
                      active ? 'bg-white text-[#204887] shadow-2xs' : 'text-[#55627A] hover:text-[#0F1B30]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {addTab === 'search' && !supportsSearch && (
              <div className="space-y-2.5 rounded-[10px] border border-[#DEE5F0] bg-[#F7F9FD] p-3 text-[12px] text-[#45536B]">
                <p>
                  <strong className="text-[#0F1B30]">{platformLabel}</strong> uses direct links or CSV rows.
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setAddTab('manual')} className="ap-btn ap-btn-primary min-h-[30px] text-[12px]">
                    Add link
                  </button>
                  <button type="button" onClick={() => setAddTab('csv')} className="ap-btn ap-btn-secondary min-h-[30px] text-[12px]">
                    CSV import
                  </button>
                </div>
              </div>
            )}

            {addTab === 'search' && supportsSearch && (
              <form onSubmit={handleSearchJobs} className="space-y-2.5">
                <div>
                  <label htmlFor="q-search-role" className="mb-1 block text-[12px] font-medium text-[#45536B]">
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
                  <label htmlFor="q-search-loc" className="mb-1 block text-[12px] font-medium text-[#45536B]">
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
                <label className="ap-btn ap-btn-secondary w-fit cursor-pointer min-h-[30px] text-[12px]">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#204887]" />
                  <span>Load .csv file</span>
                  <input type="file" accept=".csv,text/csv" onChange={handleCsvFilePick} className="hidden" />
                </label>
                <textarea rows={5} required value={csvText} onChange={(e) => setCsvText(e.target.value)} aria-label="CSV rows" className="ap-field font-mono text-[11.5px]" />
                <button type="submit" className="ap-btn ap-btn-primary w-full">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Import CSV</span>
                </button>
              </form>
            )}
          </div>

          <div className="ap-card space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-[#0F1B30]">Run queued jobs</h2>
              {runnerState.run && <StatusChip status={runnerState.run.status} />}
            </div>
            <p className="text-[12px] text-[#55627A]">
              Up to <strong className="text-[#0F1B30]">{maxParallelJobs}</strong> job{maxParallelJobs === 1 ? '' : 's'} at the same time. Always stops before final submit for your review.
            </p>

            {runnerState.run && runnerState.run.totalJobs > 0 && (
              <div>
                <div className="flex justify-between text-[11.5px] font-semibold text-[#45536B] tabular-nums">
                  <span>
                    {runnerState.run.completedJobs}/{runnerState.run.totalJobs}
                  </span>
                  <span className="text-[#204887]">{runPct}%</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#EEF2F8]">
                  <div className="h-full rounded-full bg-[#204887] transition-all" style={{ width: `${runPct}%` }} />
                </div>
              </div>
            )}

            <label className="flex items-center justify-between gap-2 text-[12px] font-medium text-[#45536B]">
              <span>Delay between waves (sec)</span>
              <input
                type="number"
                min={2}
                max={120}
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(Number(e.target.value) || 10)}
                className="ap-field w-20 text-right text-[12px]"
              />
            </label>

            {isRunActive ? (
              <button type="button" onClick={() => void api.stopRun()} className="ap-btn ap-btn-secondary w-full border-[#B42318]/30 text-[#B42318]">
                <Square className="h-3.5 w-3.5" />
                <span>Stop active run</span>
              </button>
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

            {runnerState.events.length > 0 && (
              <div className="ap-scroll max-h-44 space-y-1 overflow-y-auto rounded-[10px] bg-[#183462] p-3 font-mono text-[11px] text-[#EAF1FF]">
                {runnerState.events
                  .slice()
                  .reverse()
                  .map((evt) => (
                    <div key={evt.id} className={evt.level === 'error' ? 'text-[#FECACA]' : 'text-[#D3E1FA]'}>
                      [{new Date(evt.createdAt).toLocaleTimeString()}] {evt.message}
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Job Queue Table */}
        <div className="ap-card p-4 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Job status filter">
              {(
                [
                  { id: 'all', label: `All (${jobs.length})` },
                  { id: 'queued', label: `Queued (${counts.queued})` },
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
                    className={`rounded-[8px] px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                      active
                        ? 'border border-[#204887] bg-[#EAF1FF] text-[#173566]'
                        : 'border border-transparent bg-[#F1F5FC] text-[#45536B] hover:border-[#C6D0E0]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#55627A]" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Search queue..."
                aria-label="Search queue"
                className="ap-field w-48 pl-8 text-[12.5px]"
              />
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#DCE8FF] bg-[#EAF1FF] px-3.5 py-2 text-[12px]">
              <span className="font-semibold text-[#173566]">
                {selectedIds.size} selected
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={launchingAgent}
                  onClick={() => void runJobsInAgentStudio(Array.from(selectedIds))}
                  className="ap-btn ap-btn-primary min-h-[28px] px-2.5 text-[11.5px]"
                >
                  <Play className="h-3 w-3" />
                  <span>{launchingAgent ? 'Starting...' : 'Apply selected'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkMarkApplied()}
                  className="ap-btn ap-btn-secondary min-h-[28px] px-2.5 text-[11.5px]"
                >
                  Mark applied
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkDelete()}
                  className="ap-btn ap-btn-secondary min-h-[28px] border-[#B42318]/25 px-2.5 text-[11.5px] text-[#B42318]"
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          {filteredJobs.length === 0 ? (
            <div className="rounded-[10px] border border-[#DEE5F0] bg-[#F7F9FD] py-12 text-center">
              <p className="text-[13px] font-semibold text-[#0F1B30]">No jobs in this view yet.</p>
              <p className="mt-1 text-[12px] text-[#55627A]">
                Add jobs by search, link, or CSV on the left.
              </p>
            </div>
          ) : (
            <div className="ap-scroll overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#DEE5F0] text-[11.5px] font-semibold text-[#55627A]">
                    <th className="py-2 pr-2.5">
                      <input
                        type="checkbox"
                        aria-label="Select all visible jobs"
                        checked={
                          filteredJobs.length > 0 &&
                          filteredJobs.every((j) => selectedIds.has(j.id))
                        }
                        onChange={toggleAllVisible}
                        className="h-3.5 w-3.5 rounded accent-[#204887]"
                      />
                    </th>
                    <th className="py-2 pr-2.5">Job &amp; site</th>
                    <th className="py-2 pr-2.5">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DEE5F0]">
                  {filteredJobs.map((job) => (
                    <tr key={job.id} className="transition-colors hover:bg-[#F7F9FD]">
                      <td className="py-2.5 pr-2.5 align-top">
                        <input
                          type="checkbox"
                          aria-label={`Select ${job.title}`}
                          checked={selectedIds.has(job.id)}
                          onChange={() => toggleOne(job.id)}
                          className="mt-1 h-3.5 w-3.5 rounded accent-[#204887]"
                        />
                      </td>
                      <td className="py-2.5 pr-2.5 align-top">
                        <div className="flex items-start gap-2">
                          <PlatformBadge platform={job.platform} size="sm" />
                          <div className="min-w-0">
                            <a
                              href={job.jobUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-[#0F1B30] hover:text-[#204887]"
                            >
                              <span className="truncate">{job.title}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 text-[#55627A]" />
                            </a>
                            <div className="mt-0.5 text-[12px] text-[#55627A]">
                              {[job.company, job.location, job.salary].filter(Boolean).join(' · ') ||
                                'Direct link'}
                            </div>
                            {job.recruiterContact && (
                              <div className="mt-1 inline-flex items-center gap-1 rounded-[6px] bg-[#EAF1FF] px-2 py-0.5 text-[11px] font-medium text-[#173566]">
                                <UserCheck className="h-3 w-3" />
                                <span>{job.recruiterContact}</span>
                              </div>
                            )}
                            {job.notes && <p className="mt-1 text-[11.5px] text-[#55627A]">{job.notes}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-2.5 align-top">
                        <StatusChip status={job.status} />
                      </td>
                      <td className="py-2.5 text-right align-top">
                        <div className="inline-flex items-center gap-1.5">
                          {job.status !== 'applied' ? (
                            <>
                              <button
                                type="button"
                                disabled={launchingAgent}
                                onClick={() => void runJobsInAgentStudio([job.id])}
                                className="ap-btn ap-btn-primary min-h-[28px] px-2.5 text-[11.5px]"
                              >
                                <Play className="h-3 w-3" />
                                <span>Apply</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void api.updateJob(job.id, { status: 'applied' }).then(refreshJobs)
                                }
                                className="ap-btn ap-btn-secondary min-h-[28px] px-2.5 text-[11.5px]"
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
                              className="ap-btn ap-btn-secondary min-h-[28px] px-2.5 text-[11.5px]"
                            >
                              Re-queue
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Delete job"
                            onClick={() => void api.deleteJob(job.id).then(refreshJobs)}
                            className="rounded-[7px] p-1.5 text-[#55627A] hover:bg-[#FEF3F2] hover:text-[#B42318]"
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
