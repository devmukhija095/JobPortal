import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { ApplicationDetailDrawer } from '../components/ApplicationDetailDrawer';
import { ActionSheetTab, AnalyticsRecallTab } from '../components/DashboardPowerTabs';
import { GlassIcon, type GlassIconHue, type GlassIconKind } from '../components/GlassIcon';
import { StepList, StepRing } from '../components/RunProgress';
import { SetupChecklistBanner } from '../components/SetupChecklistBanner';
import { cleanCompanyDisplay, cleanRoleDisplay, formatWhatsAppHref } from '../lib/ui-format';
import type {
  AutomationRunReport,
  DashboardApplicationEntry,
  DashboardDateBucket,
  DashboardSummaryResponse,
  JobOpening,
  JobStatus,
  PhoneLeadStatus,
  PhoneOutreachLead,
  PlatformName,
  PlatformSummary,
} from '../types';
import { getStatusMeta } from '../lib/status';
import { currentRunStep } from '../lib/run-steps';
import { StatusChip } from '../ui/StatusChip';

type DashboardTab = 'overview' | 'dates' | 'action' | 'analytics' | 'phones' | 'reports';
/** A job in one of these states has stopped until the person does something. */
const WAITING: JobStatus[] = ['waiting_captcha', 'waiting_login', 'waiting_review', 'needs_confirmation'];

type DateDetailFilter = 'all' | 'email' | 'portal' | 'replied' | 'bounced' | 'queued' | 'failed';

const VALID_TABS: DashboardTab[] = ['overview', 'dates', 'action', 'analytics', 'phones', 'reports'];

interface DashboardTile {
  icon: GlassIconKind;
  hue: GlassIconHue;
  tone: string;
  value: number;
  label: string;
  note: string;
  onClick: () => void;
}

/** Short words beside the step a job is on. */
const RUN_NOTE: Partial<Record<JobStatus, string>> = {
  queued: 'Next',
  waiting_login: 'Sign in first',
  applying: 'Now',
  waiting_captcha: 'CAPTCHA',
  waiting_review: 'Your turn',
  needs_confirmation: 'Did it send?',
};

function monogram(company: string): string {
  return (cleanCompanyDisplay(company).trim()[0] || 'C').toUpperCase();
}

function greeting(timeZone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()),
  );
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function formatShortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  });
}

function formatDayNumber(dateKey: string): string {
  const d = dateKey.split('-')[2];
  return d ? String(Number(d)) : dateKey;
}

function formatFullDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTimeOnly(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
  } catch {
    return d.toLocaleTimeString();
  }
}

function getDateKeyInTz(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback below
  }
  return date.toISOString().slice(0, 10);
}

interface DashboardPageProps {
  firstName?: string;
  platforms: PlatformSummary[];
  onNavigateProfile: () => void;
  onNavigatePlatform: (platform: PlatformName) => void;
}

export function DashboardPage({
  firstName,
  platforms,
  onNavigateProfile,
  onNavigatePlatform,
}: DashboardPageProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as DashboardTab | null;
  const activeTab: DashboardTab = tabParam && VALID_TABS.includes(tabParam) ? tabParam : 'overview';

  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [runJobId, setRunJobId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState('');
  const [dateFilter, setDateFilter] = useState<DateDetailFilter>('all');
  const [drawerEntry, setDrawerEntry] = useState<DashboardApplicationEntry | null>(null);
  const [previewEntryId, setPreviewEntryId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);

  const [runningAction, setRunningAction] = useState<'scan' | 'apply' | 'full' | null>(null);
  const [syncingReplies, setSyncingReplies] = useState(false);

  // Phone leads state
  const [phoneFilter, setPhoneFilter] = useState<'all' | PhoneLeadStatus>('all');
  const [phoneSearch, setPhoneSearch] = useState('');
  const [showManualPhoneForm, setShowManualPhoneForm] = useState(false);
  const [manualPhone, setManualPhone] = useState('');
  const [manualContactName, setManualContactName] = useState('');
  const [manualCompany, setManualCompany] = useState('');
  const [manualRole, setManualRole] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualPlatform, setManualPlatform] = useState<PlatformName>('linkedin');
  const [manualSnippet, setManualSnippet] = useState('');
  const [busyPhoneId, setBusyPhoneId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  const setActiveTab = useCallback(
    (tab: DashboardTab) => {
      if (tab === 'overview') {
        const next = new URLSearchParams(searchParams);
        next.delete('tab');
        setSearchParams(next, { replace: true });
      } else {
        setSearchParams({ tab }, { replace: true });
      }
    },
    [searchParams, setSearchParams],
  );

  const loadSummary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [res, jobsRes] = await Promise.all([
        api.dashboardGetSummary(),
        api.listJobs().catch(() => null),
      ]);
      setSummary(res);
      if (jobsRes) setJobs(jobsRes.jobs);
      setSelectedDate((prev) =>
        prev && res.byDate.some((b) => b.date === prev) ? prev : (res.byDate[0]?.date ?? ''),
      );
      setSelectedReportId((prev) =>
        prev && res.reports.some((r) => r.id === prev) ? prev : (res.reports[0]?.id ?? null),
      );
      const map: Record<string, string> = {};
      for (const l of res.phoneLeads) map[l.id] = l.notes;
      setNoteDrafts(map);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to load dashboard.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const copy = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const handleRun = async (action: 'scan' | 'apply' | 'full') => {
    setShowMoreMenu(false);
    setConfirmRunOpen(false);
    setRunningAction(action);
    setNotice(null);
    try {
      const res = await api.automationRun({ action });
      setSummary(res.summary);
      if (res.report) {
        setSelectedReportId(res.report.id);
        setActiveTab('reports');
      }
      if (res.summary.byDate.length > 0) setSelectedDate(res.summary.byDate[0]!.date);
      const hasWarnings =
        res.report?.phase === 'paused' || (res.report?.gateNotes?.length ?? 0) > 0;
      setNotice({
        kind: hasWarnings ? 'warning' : 'success',
        text: res.report?.summary || 'Run finished.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Automation run failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleSyncReplies = async () => {
    setShowMoreMenu(false);
    setSyncingReplies(true);
    setNotice(null);
    try {
      const res = await api.outreachSyncReplies();
      setNotice({ kind: res.ok ? 'success' : 'warning', text: res.message });
      await loadSummary(true);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Reply sync failed.',
      });
    } finally {
      setSyncingReplies(false);
    }
  };

  const handleTestDigest = async () => {
    setShowMoreMenu(false);
    setNotice(null);
    try {
      const res = await api.outreachTestDigest();
      setNotice({ kind: res.sent ? 'success' : 'warning', text: res.message });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Test digest failed.' });
    }
  };

  const handleRunFollowUps = async () => {
    setShowMoreMenu(false);
    setNotice(null);
    try {
      const res = await api.outreachRunFollowUps({ force: true });
      setNotice({ kind: res.failed > 0 ? 'warning' : 'success', text: res.message });
      await loadSummary(true);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Follow-up run failed.' });
    }
  };

  const handleTestPushAlerts = async () => {
    setShowMoreMenu(false);
    setNotice(null);
    try {
      const res = await api.alertsTest();
      const channels = [
        res.results.email ? 'Email' : null,
        res.results.telegram ? 'Telegram' : null,
        res.results.webhook ? 'Webhook' : null,
      ].filter(Boolean);
      setNotice({
        kind: res.ok ? 'success' : 'warning',
        text: res.ok
          ? `Test alert sent via: ${channels.join(', ')}.`
          : 'No push channels delivered yet — configure Email, Telegram, or Webhook in Settings.',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Push alert test failed.' });
    }
  };

  const handleAddManualPhone = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualPhone.trim()) return;
    setBusyPhoneId('new');
    setNotice(null);
    try {
      const res = await api.phoneLeadsAddManual({
        phoneNumber: manualPhone,
        contactName: manualContactName,
        company: manualCompany,
        role: manualRole,
        location: manualLocation,
        platform: manualPlatform,
        sourceSnippet: manualSnippet,
      });
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              phoneLeads: [res.lead, ...prev.phoneLeads],
              kpis: {
                ...prev.kpis,
                phoneLeadsCount: prev.kpis.phoneLeadsCount + 1,
                phoneLeadsNew: prev.kpis.phoneLeadsNew + 1,
              },
            }
          : prev,
      );
      setNoteDrafts((prev) => ({ ...prev, [res.lead.id]: res.lead.notes }));
      setManualPhone('');
      setManualContactName('');
      setManualCompany('');
      setManualRole('');
      setManualLocation('');
      setManualSnippet('');
      setShowManualPhoneForm(false);
      setNotice({ kind: 'success', text: `Saved ${res.lead.phoneNumber}.` });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save phone lead.' });
    } finally {
      setBusyPhoneId(null);
    }
  };

  const handleUpdatePhone = async (
    lead: PhoneOutreachLead,
    patch: { status?: PhoneLeadStatus; notes?: string },
  ) => {
    setBusyPhoneId(lead.id);
    try {
      const res = await api.phoneLeadsUpdate(lead.id, patch);
      setSummary((prev) => {
        if (!prev) return prev;
        const phoneLeads = prev.phoneLeads.map((l) => (l.id === lead.id ? res.lead : l));
        return {
          ...prev,
          phoneLeads,
          kpis: {
            ...prev.kpis,
            phoneLeadsCount: phoneLeads.length,
            phoneLeadsNew: phoneLeads.filter((l) => l.status === 'new').length,
          },
        };
      });
      setNoteDrafts((prev) => ({ ...prev, [lead.id]: res.lead.notes }));
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setBusyPhoneId(null);
    }
  };

  const handleDeletePhone = async (id: string) => {
    setBusyPhoneId(id);
    try {
      await api.phoneLeadsDelete(id);
      setSummary((prev) => {
        if (!prev) return prev;
        const phoneLeads = prev.phoneLeads.filter((l) => l.id !== id);
        return {
          ...prev,
          phoneLeads,
          kpis: {
            ...prev.kpis,
            phoneLeadsCount: phoneLeads.length,
            phoneLeadsNew: phoneLeads.filter((l) => l.status === 'new').length,
          },
        };
      });
    } finally {
      setBusyPhoneId(null);
    }
  };

  const waitingJobs = useMemo(() => jobs.filter((j) => WAITING.includes(j.status)), [jobs]);
  /** Jobs the ring can show: what needs you first, then what is running, then what is next. */
  const runJobs = useMemo(
    () =>
      [
        ...waitingJobs,
        ...jobs.filter((j) => j.status === 'applying'),
        ...jobs.filter((j) => j.status === 'queued'),
      ].slice(0, 4),
    [jobs, waitingJobs],
  );

  const auto = summary?.automation;
  const kpis = summary?.kpis;
  const tz = auto?.automationTimezone || 'Asia/Kolkata';

  const timeline14 = useMemo(() => {
    const byKey = new Map<string, DashboardDateBucket>();
    for (const b of summary?.byDate ?? []) byKey.set(b.date, b);

    const anchorStr = summary?.byDate[0]?.date || getDateKeyInTz(new Date(), tz);
    const [ay, am, ad] = anchorStr.split('-').map(Number);
    const anchor = ay && am && ad ? new Date(Date.UTC(ay, am - 1, ad)) : new Date();

    const days: Array<{
      date: string;
      total: number;
      replied: number;
      hasBucket: boolean;
    }> = [];

    for (let offset = 13; offset >= 0; offset--) {
      const d = new Date(anchor.getTime() - offset * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      const bucket = byKey.get(key);
      const replied = bucket ? bucket.applications.filter((a) => a.replyStatus === 'replied').length : 0;
      days.push({
        date: key,
        total: bucket?.totalApplied ?? 0,
        replied,
        hasBucket: Boolean(bucket),
      });
    }
    return days;
  }, [summary?.byDate, tz]);

  const timelineMax = useMemo(() => {
    const peak = Math.max(4, ...timeline14.map((d) => d.total));
    return Math.ceil(peak / 2) * 2;
  }, [timeline14]);

  const last7Total = useMemo(
    () => timeline14.slice(-7).reduce((acc, d) => acc + d.total, 0),
    [timeline14],
  );

  const activeBucket: DashboardDateBucket | null = useMemo(() => {
    if (!summary?.byDate.length) return null;
    return summary.byDate.find((b) => b.date === selectedDate) ?? summary.byDate[0] ?? null;
  }, [summary?.byDate, selectedDate]);

  const filteredApps = useMemo(() => {
    const apps = activeBucket?.applications ?? [];
    switch (dateFilter) {
      case 'email':
        return apps.filter((a) => a.channel === 'email');
      case 'portal':
        return apps.filter((a) => a.channel !== 'email');
      case 'replied':
        return apps.filter((a) => a.replyStatus === 'replied');
      case 'bounced':
        return apps.filter((a) => a.replyStatus === 'bounced');
      case 'queued':
        return apps.filter((a) => a.status === 'draft' || a.status === 'approved' || a.status === 'sending');
      case 'failed':
        return apps.filter((a) => a.status === 'failed' || a.status === 'skipped');
      default:
        return apps;
    }
  }, [activeBucket, dateFilter]);

  const previewEntry = useMemo(() => {
    if (filteredApps.length === 0) return null;
    return filteredApps.find((a) => `${a.channel}-${a.id}` === previewEntryId) ?? filteredApps[0] ?? null;
  }, [filteredApps, previewEntryId]);

  const selectedReport: AutomationRunReport | null = useMemo(() => {
    if (!summary?.reports.length) return null;
    return summary.reports.find((r) => r.id === selectedReportId) ?? summary.reports[0] ?? null;
  }, [summary?.reports, selectedReportId]);

  const filteredPhones = useMemo(() => {
    const q = phoneSearch.trim().toLowerCase();
    return (summary?.phoneLeads ?? []).filter((l) => {
      if (phoneFilter !== 'all' && l.status !== phoneFilter) return false;
      if (!q) return true;
      return `${l.company} ${l.role} ${l.location} ${l.contactName} ${l.phoneNumber} ${l.sourceSnippet}`
        .toLowerCase()
        .includes(q);
    });
  }, [summary?.phoneLeads, phoneFilter, phoneSearch]);

  const siteName = useCallback(
    (id: string) => platforms.find((p) => p.platform === id)?.meta.name ?? id.replace(/_/g, ' '),
    [platforms],
  );

  const waitingItems = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      detail: string;
      cta: string;
      onClick: () => void;
    }> = [];
    for (const job of waitingJobs.slice(0, 3)) {
      const label =
        job.status === 'waiting_captcha'
          ? 'Solve the CAPTCHA'
          : job.status === 'waiting_login'
            ? 'Sign in'
            : job.status === 'needs_confirmation'
              ? 'Did it go through?'
              : 'Ready to check';
      items.push({
        id: `job-${job.id}`,
        title: `${cleanCompanyDisplay(job.company)} · ${cleanRoleDisplay(job.title)}`,
        detail: `${label} on ${siteName(job.platform)}`,
        cta: 'Open',
        onClick: () => onNavigatePlatform(job.platform),
      });
    }
    const drafts = kpis?.emailQueued ?? 0;
    if (drafts > 0) {
      items.push({
        id: 'email-drafts',
        title: `${drafts} email draft${drafts === 1 ? '' : 's'} to read`,
        detail: 'Review before sending from Outreach',
        cta: 'Review',
        onClick: () => navigate('/outreach'),
      });
    }
    const latestGate = summary?.reports[0]?.gateNotes?.[0];
    if (latestGate && items.length < 4) {
      items.push({
        id: 'report-gate',
        title: 'Action needed from last run',
        detail: latestGate,
        cta: 'View',
        onClick: () => setActiveTab('reports'),
      });
    }
    return items.slice(0, 4);
  }, [waitingJobs, kpis?.emailQueued, summary?.reports, navigate, onNavigatePlatform, setActiveTab, siteName]);

  const interviews = useMemo(
    () => (summary?.byDate ?? []).flatMap((b) => b.applications).filter((a) => a.replyCategory === 'interview_invite'),
    [summary?.byDate],
  );
  const upcoming = useMemo(() => {
    const now = Date.now();
    return interviews
      .filter((a) => a.interviewAt && new Date(a.interviewAt).getTime() >= now)
      .sort((a, b) => (a.interviewAt ?? '').localeCompare(b.interviewAt ?? ''))
      .slice(0, 3);
  }, [interviews]);

  if (loading && !summary) {
    return (
      <div className="space-y-4" aria-label="Loading dashboard">
        <div className="gp-skeleton h-11 w-64" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)]">
          <div className="gp-skeleton h-96" />
          <div className="grid grid-cols-2 gap-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="gp-skeleton h-[120px]" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const linkedInSaved = auto?.savedSessionPlatforms.includes('linkedin') ?? false;
  const dailyLimit = Math.max(1, kpis?.dailyLimit ?? 20);
  const sentToday = kpis?.sentToday ?? 0;
  const totalApplied = kpis?.totalApplied ?? 0;
  const repliedCount = kpis?.repliedCount ?? 0;
  const replyRate = totalApplied > 0 ? Math.round((repliedCount / totalApplied) * 100) : 0;
  const emailQueued = kpis?.emailQueued ?? 0;
  const runJob = runJobs.find((j) => j.id === runJobId) ?? runJobs[0] ?? null;
  const nextInterview = upcoming[0]?.interviewAt;
  const tiles: DashboardTile[] = [
    {
      icon: 'plane',
      hue: 'sky',
      tone: 'ap-tile-sky',
      value: totalApplied,
      label: 'Applied',
      note: `${last7Total} in 7 days`,
      onClick: () => {
        setDateFilter('all');
        setActiveTab('dates');
      },
    },
    {
      icon: 'chat',
      hue: 'sky',
      tone: 'ap-tile-sky',
      value: repliedCount,
      label: 'Replies',
      note: `${replyRate}% reply rate`,
      onClick: () => setActiveTab('action'),
    },
    {
      icon: 'calendar',
      hue: 'mint',
      tone: 'ap-tile-mint',
      value: interviews.length,
      label: 'Interviews',
      note: nextInterview ? `Next: ${formatShortDate(getDateKeyInTz(new Date(nextInterview), tz))}` : 'None booked',
      onClick: () => setActiveTab('action'),
    },
    {
      icon: 'phone',
      hue: 'mint',
      tone: 'ap-tile-mint',
      value: kpis?.phoneLeadsCount ?? 0,
      label: 'Phone leads',
      note: `${kpis?.phoneLeadsNew ?? 0} new`,
      onClick: () => setActiveTab('phones'),
    },
    {
      icon: 'mail',
      hue: 'coral',
      tone: 'ap-tile-coral',
      value: emailQueued,
      label: 'Emails to read',
      note: 'Drafted for you',
      onClick: () => navigate('/outreach'),
    },
    {
      icon: 'check',
      hue: 'sun',
      tone: '',
      value: sentToday,
      label: 'Sent today',
      note: `Of ${dailyLimit} allowed`,
      onClick: () => setActiveTab('reports'),
    },
  ];
  const waitingCount = waitingItems.length;

  return (
    <div className="gp-animate-fade-up space-y-4">
      <header className="ap-page-head">
        <div>
          <h1>
            {greeting(tz)}
            {firstName ? `, ${firstName}` : ''}
          </h1>
          <p>
            {sentToday} sent today
            {waitingCount > 0 ? `, ${waitingCount} waiting for you.` : '. Nothing is waiting for you.'}
          </p>
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningAction !== null}
            onClick={() => void handleRun('scan')}
            className="ap-btn ap-btn-secondary"
          >
            {runningAction === 'scan' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-nav" />
            ) : (
              <Search className="h-3.5 w-3.5 text-nav" />
            )}
            <span>{runningAction === 'scan' ? 'Scanning...' : 'Scan jobs'}</span>
          </button>

          <button
            type="button"
            disabled={runningAction !== null}
            onClick={() => setConfirmRunOpen(true)}
            className="ap-btn ap-btn-primary"
          >
            {runningAction === 'full' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>{runningAction === 'full' ? 'Running...' : 'Run and apply'}</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoreMenu((v) => !v)}
              aria-label="More actions"
              aria-expanded={showMoreMenu}
              className="ap-btn ap-btn-secondary"
            >
              More
            </button>
            {showMoreMenu && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowMoreMenu(false)} />
                <div className="ap-menu absolute right-0 top-[46px] z-30 w-[210px] max-[860px]:left-0 max-[860px]:right-auto">
                  <button
                    type="button"
                    disabled={syncingReplies}
                    onClick={() => void handleSyncReplies()}
                    className="ap-menu-item"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-muted ${syncingReplies ? 'animate-spin' : ''}`} />
                    Sync replies
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRun('apply')}
                    className="ap-menu-item"
                  >
                    <Send className="h-3.5 w-3.5 text-muted" /> Apply queued
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunFollowUps()}
                    className="ap-menu-item"
                  >
                    <Mail className="h-3.5 w-3.5 text-muted" /> Send follow-ups
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestDigest()}
                    className="ap-menu-item"
                  >
                    <Mail className="h-3.5 w-3.5 text-muted" /> Test digest
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestPushAlerts()}
                    className="ap-menu-item"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-muted" /> Test alerts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void loadSummary(true);
                    }}
                    className="ap-menu-item"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-muted" /> Refresh data
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Run and apply confirmation */}
      {confirmRunOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 ap-veil" onClick={() => setConfirmRunOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="run-apply-title"
            className="ap-sheet relative z-10 w-full max-w-md p-6"
          >
            <h2 id="run-apply-title" className="text-lg font-semibold text-ink">
              Scan and send real emails?
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-nav">
              This scans your connected job sites and sends approved outreach emails (daily cap:{' '}
              <strong className="text-ink">
                {sentToday}/{dailyLimit}
              </strong>
              {emailQueued > 0 ? `, ${emailQueued} currently queued/draft` : ''}). Portal applications still pause before final submit.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRunOpen(false)}
                className="ap-btn ap-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRun('full')}
                className="ap-btn ap-btn-primary"
              >
                <Play className="h-3.5 w-3.5" /> Start run
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-3 rounded-[16px] border px-3.5 py-2.5 text-xs font-medium ${
            notice.kind === 'error'
              ? 'border-bad-ink/20 bg-bad text-bad-ink'
              : 'border-line bg-peach text-link'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'error' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-nav" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 text-xs font-semibold opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Setup Checklist (hidden once all 3 steps are done) */}
      {auto && (
        <SetupChecklistBanner
          hasResume={auto.hasResume}
          resumeFilename={auto.resumeFilename}
          smtpConfigured={auto.smtpConfigured}
          linkedInSessionSaved={linkedInSaved}
          onGoResume={onNavigateProfile}
          onGoEmailSettings={() => navigate('/settings?tab=email')}
          onGoLinkedIn={() => onNavigatePlatform('linkedin')}
        />
      )}

      <div className="ap-tabs" role="tablist" aria-label="Dashboard sections">
        {(
          [
            ['overview', 'Overview'],
            ['dates', 'By date'],
            ['action', 'To do today'],
            ['analytics', 'Analytics and recall'],
            ['phones', 'Phone leads'],
            ['reports', 'Daily reports'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className="ap-tab"
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <>
          <div className="grid gap-4 min-[1181px]:grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)]">
            {/* The application the agent is on */}
            <section className="ap-card flex flex-col gap-4 px-5 py-[18px]" aria-label="Current application">
              {runJob ? (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="ap-mono" aria-hidden="true">
                      {monogram(runJob.company)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-lg font-semibold">{cleanCompanyDisplay(runJob.company)}</h2>
                      <p className="truncate text-xs text-muted">
                        {[cleanRoleDisplay(runJob.title), runJob.location, runJob.salary].filter(Boolean).join(', ')}
                      </p>
                    </div>
                    {runJobs.length > 1 && (
                      <div className="ap-tabs">
                        {runJobs.map((job) => {
                          const on = job.id === runJob.id;
                          const name = `${cleanCompanyDisplay(job.company)}, ${getStatusMeta(job.status).label}`;
                          return (
                            <button
                              key={job.id}
                              type="button"
                              aria-pressed={on}
                              aria-label={name}
                              title={name}
                              onClick={() => setRunJobId(job.id)}
                              className={`grid h-[34px] w-[34px] flex-none place-items-center rounded-full text-xs font-semibold ${
                                on ? 'bg-pri text-on-pri' : 'hover:bg-soft'
                              }`}
                            >
                              {monogram(job.company)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="grid flex-1 items-center gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
                    <div className="flex flex-col items-center gap-3">
                      <StepRing current={currentRunStep(runJob.status)} />
                      <StatusChip
                        status={runJob.status}
                        label={
                          runJob.status === 'queued'
                            ? 'Waiting to start'
                            : runJob.status === 'applying'
                              ? 'Filling it in'
                              : undefined
                        }
                      />
                    </div>
                    <StepList current={currentRunStep(runJob.status)} currentNote={RUN_NOTE[runJob.status]} />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5">
                    <Link to="/queue" className="ap-link">
                      Job queue
                    </Link>
                    <button
                      type="button"
                      onClick={() => onNavigatePlatform(runJob.platform)}
                      className="ap-btn ap-btn-primary"
                    >
                      Open the agent
                    </button>
                  </div>
                </>
              ) : (
                <div className="grid flex-1 items-center gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
                  <div className="mx-auto">
                    <StepRing current={0} caption="No job running" />
                  </div>
                  <div className="space-y-3">
                    <h2 className="text-lg font-semibold">No application is running</h2>
                    <p className="text-muted">
                      Pick a job site and find jobs. The agent fills in each form and stops for you before it sends.
                    </p>
                    <Link to="/platforms" className="ap-btn ap-btn-secondary">
                      Choose a job site
                    </Link>
                  </div>
                </div>
              )}
            </section>

            <div className="grid grid-cols-2 gap-3 sm:max-[1180px]:grid-cols-3">
              {tiles.map((tile) => (
                <button
                  key={tile.label}
                  type="button"
                  onClick={tile.onClick}
                  className={`ap-tile ${tile.tone}`}
                >
                  <GlassIcon kind={tile.icon} hue={tile.hue} />
                  <ArrowUpRight className="ap-tile-go h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
                  <b className="ap-tile-n">{tile.value}</b>
                  <b>{tile.label}</b>
                  <span>{tile.note}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 min-[1181px]:grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)]">
            <section className="ap-card flex flex-col gap-3 px-5 py-[18px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">Applications sent</h2>
                <span className="text-muted">
                  {formatShortDate(timeline14[0]?.date ?? '')} to{' '}
                  {formatShortDate(timeline14[timeline14.length - 1]?.date ?? '')}
                </span>
              </div>
              <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                <span className="text-[44px] font-semibold leading-[0.95] tracking-[-0.05em] tabular-nums">
                  {totalApplied}
                </span>
                <span className="pb-[3px] text-muted">
                  {last7Total} in the last 7 days, {kpis?.emailSent ?? 0} by email and {kpis?.portalApplied ?? 0} on job
                  sites
                </span>
              </div>
              <div
                className="mt-2 grid min-h-[170px] flex-1 grid-cols-[repeat(14,minmax(0,1fr))] gap-[7px] max-sm:gap-1"
                role="list"
                aria-label="Applications sent per day, last 14 days"
              >
                {timeline14.map((day, index) => (
                  <div key={day.date} role="listitem" className="flex">
                    <button
                      type="button"
                      disabled={!day.hasBucket}
                      onClick={() => {
                        setSelectedDate(day.date);
                        setActiveTab('dates');
                      }}
                      title={`${formatFullDate(day.date)}: ${day.total} sent`}
                      aria-label={`${formatFullDate(day.date)}: ${day.total} sent`}
                      className="group flex w-full cursor-pointer flex-col items-center justify-end gap-[5px] text-xs tabular-nums disabled:cursor-default"
                    >
                      <span>{day.total}</span>
                      <span className="flex w-full flex-1 items-end">
                        <span
                          className={`w-full rounded-[7px] ${
                            index === timeline14.length - 1 ? 'bg-pri' : 'bg-sky group-enabled:group-hover:bg-brand-2'
                          }`}
                          style={{ height: `${Math.max(3, Math.round((day.total / timelineMax) * 100))}%` }}
                        />
                      </span>
                      <span className="text-muted">{formatDayNumber(day.date)}</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <div className="flex flex-col gap-4">
              <section className="ap-card flex flex-col gap-2 px-5 py-[18px]">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">Waiting for you</h2>
                  <span className="ap-count">{waitingItems.length}</span>
                </div>
                {waitingItems.length === 0 ? (
                  <p className="text-muted">Nothing right now. The agent asks here when it needs you.</p>
                ) : (
                  <ul className="-mx-3">
                    {waitingItems.map((item, idx) => (
                      <li key={item.id}>
                        <button type="button" onClick={item.onClick} className="ap-row">
                          <span className="min-w-0 flex-1">
                            <b className="block font-semibold">{item.title}</b>
                            <span className="line-clamp-2 text-muted">{item.detail}</span>
                          </span>
                          <span
                            className={`flex-none rounded-full px-3.5 py-1.5 font-semibold ${
                              idx === 0 ? 'bg-pri text-on-pri' : 'bg-soft'
                            }`}
                          >
                            {item.cta}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="ap-card flex flex-1 flex-col gap-1.5 px-5 py-[18px]">
                <h2 className="text-lg font-semibold">Coming up</h2>
                {upcoming.length === 0 ? (
                  <p className="text-muted">No interviews booked. They show here when a recruiter sets a time.</p>
                ) : (
                  <ul className="-mx-3">
                    {upcoming.map((item) => (
                      <li key={item.id}>
                        <button type="button" onClick={() => setDrawerEntry(item)} className="ap-row">
                          <span className="w-[46px] flex-none text-center text-xs leading-tight text-muted">
                            <b className="block text-xl font-semibold text-ink">
                              {formatDayNumber(getDateKeyInTz(new Date(item.interviewAt!), tz))}
                            </b>
                            {new Date(item.interviewAt!).toLocaleDateString('en-GB', { timeZone: tz, weekday: 'short' })}
                          </span>
                          <span className="min-w-0 flex-1">
                            <b className="block truncate font-semibold">{cleanCompanyDisplay(item.company)}</b>
                            <span className="text-muted">Interview at {formatTimeOnly(item.interviewAt!, tz)}</span>
                          </span>
                          <ChevronRight className="h-[18px] w-[18px] flex-none text-muted" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </>
      )}

      {/* TAB 1: BY DATE */}
      {activeTab === 'dates' && (
        <div className="grid gap-3.5 lg:grid-cols-12">
          {/* Date list */}
          <div className="ap-card overflow-hidden lg:col-span-3">
            <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5 text-xs font-semibold text-ink">
              <span>Dates</span>
              <span className="text-xs font-medium text-muted tabular-nums">
                {summary?.byDate.length ?? 0}
              </span>
            </div>
            {summary?.byDate.length ? (
              <div className="ap-scroll max-h-[440px] space-y-1 overflow-y-auto p-2">
                {summary.byDate.map((bucket) => {
                  const selected = activeBucket?.date === bucket.date;
                  const bucketReplied = bucket.applications.filter((a) => a.replyStatus === 'replied').length;
                  return (
                    <button
                      key={bucket.date}
                      type="button"
                      onClick={() => {
                        setSelectedDate(bucket.date);
                        setPreviewEntryId(null);
                      }}
                      className={`ap-row ${selected ? 'on' : ''}`}
                    >
                      <div className="min-w-0">
                        <div className={`truncate text-xs font-semibold ${selected ? 'text-ink' : 'text-ink'}`}>
                          {formatShortDate(bucket.date)}
                        </div>
                        <div className="text-xs text-muted tabular-nums">
                          {bucket.totalApplied} applied
                          {bucketReplied > 0 ? ` · ${bucketReplied} replied` : ''}
                        </div>
                      </div>
                      <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-link' : 'text-off'}`} />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-muted">
                No applications yet. Click <strong>Scan jobs</strong> or open <strong>Outreach</strong>.
              </div>
            )}
          </div>

          {/* Application list */}
          <div className="ap-card overflow-hidden lg:col-span-5">
            <div className="flex flex-col gap-2 border-b border-line px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">
                  {activeBucket ? formatShortDate(activeBucket.date) : 'Applications'}
                </span>
                <span className="text-xs font-medium text-muted tabular-nums">
                  {filteredApps.length} shown
                </span>
              </div>
              <div className="ap-tabs">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'email', label: 'Email' },
                    { id: 'portal', label: 'Job sites' },
                    { id: 'replied', label: 'Replied' },
                    { id: 'bounced', label: 'Bounced' },
                    { id: 'queued', label: 'Queued' },
                    { id: 'failed', label: 'Failed' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setDateFilter(f.id)}
                    aria-pressed={dateFilter === f.id}
                    className="ap-tab ap-tab-sm"
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredApps.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted">
                No records match this filter.
              </div>
            ) : (
              <div className="ap-scroll max-h-[420px] space-y-1.5 overflow-y-auto p-2.5">
                {filteredApps.map((app) => {
                  const rowKey = `${app.channel}-${app.id}`;
                  const isSelected =
                    previewEntry ? `${previewEntry.channel}-${previewEntry.id}` === rowKey : false;
                  const displayCompany = cleanCompanyDisplay(app.company);
                  const displayRole = cleanRoleDisplay(app.role);
                  const mono = (displayCompany.trim()[0] || 'C').toUpperCase();

                  return (
                    <button
                      key={rowKey}
                      type="button"
                      onClick={() => {
                        setPreviewEntryId(rowKey);
                        if (window.innerWidth < 1024) setDrawerEntry(app);
                      }}
                      className={`ap-row !items-start ${isSelected ? 'on' : ''}`}
                    >
                      <div className="ap-mono" aria-hidden="true">
                        {mono}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-ink">
                            {displayRole}
                          </span>
                          <span className="shrink-0 text-xs text-muted tabular-nums">
                            {formatTimeOnly(app.timestamp, tz)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-nav">
                          {displayCompany} · {siteName(app.platform)}
                          {app.location ? ` · ${app.location}` : ''}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <StatusChip status={app.status} />
                          {app.replyStatus === 'replied' && (
                            <StatusChip
                              status="replied"
                              label={
                                app.replyCategory && app.replyCategory !== 'none' && app.replyCategory !== 'replied'
                                  ? app.replyCategory.replace(/_/g, ' ')
                                  : 'Replied'
                              }
                            />
                          )}
                          {app.replyStatus === 'bounced' && <StatusChip status="bounced" label="Bounced" />}
                          {app.matchScore > 0 && (
                            <span className="rounded-full bg-soft px-2 py-0.5 text-xs font-semibold tabular-nums text-nav">
                              {app.matchScore}% fit
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Inline Detail Preview */}
          <div className="ap-card hidden flex-col p-4 lg:col-span-4 lg:flex">
            {!previewEntry ? (
              <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-muted">
                Pick an application to see contact info, match fit, and interview tools.
              </div>
            ) : (() => {
              const displayCompany = cleanCompanyDisplay(previewEntry.company);
              const displayRole = cleanRoleDisplay(previewEntry.role);
              const mono = (displayCompany.trim()[0] || 'C').toUpperCase();
              return (
                <div className="flex h-full flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="ap-mono" aria-hidden="true">
                        {mono}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-base font-semibold text-ink">
                          {displayCompany}
                        </div>
                        <div className="truncate text-xs text-muted">{displayRole}</div>
                      </div>
                    </div>
                    <StatusChip
                      status={
                        previewEntry.replyStatus === 'replied'
                          ? 'replied'
                          : previewEntry.replyStatus === 'bounced'
                            ? 'bounced'
                            : previewEntry.status
                      }
                    />
                  </div>

                  <div className="space-y-2 rounded-[16px] border border-line bg-well p-3 text-xs">
                    {previewEntry.recipientEmail && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Recruiter</span>
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                          <span className="truncate">{previewEntry.recipientEmail}</span>
                          <button
                            type="button"
                            onClick={() => void copy(previewEntry.recipientEmail, `prev-${previewEntry.id}`)}
                            className="rounded p-0.5 text-muted hover:text-link"
                            aria-label="Copy recruiter email"
                          >
                            {copiedKey === `prev-${previewEntry.id}` ? (
                              <Check className="h-3 w-3 text-nav" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </span>
                      </div>
                    )}

                    {previewEntry.contactPhone && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Phone</span>
                        <a
                          href={`tel:${previewEntry.contactPhone}`}
                          className="font-semibold text-link tabular-nums hover:underline"
                        >
                          {previewEntry.contactPhone}
                        </a>
                      </div>
                    )}

                    {previewEntry.meetingUrl && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Meeting</span>
                        <a
                          href={previewEntry.meetingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-link hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" /> Join meeting
                        </a>
                      </div>
                    )}

                    {previewEntry.matchScore > 0 && (
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Profile match</span>
                          <span className="font-semibold text-link tabular-nums">
                            {previewEntry.matchScore}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-track">
                          <div
                            className="h-full rounded-full bg-pri"
                            style={{ width: `${Math.min(100, previewEntry.matchScore)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={previewEntry.channel !== 'email'}
                      onClick={() => void api.outreachDownloadCoverLetter(previewEntry.id, displayCompany)}
                      className="ap-btn ap-btn-sm ap-btn-secondary"
                    >
                      <Download className="h-3.5 w-3.5" /> Cover PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerEntry(previewEntry)}
                      className="ap-btn ap-btn-sm ap-btn-primary"
                    >
                      <FileText className="h-3.5 w-3.5" /> Prep sheet
                    </button>
                  </div>

                  <div className="mt-auto space-y-2 border-t border-line pt-3">
                    <div className="text-xs font-semibold text-ink">Timeline</div>
                    <div className="space-y-1.5 text-xs">
                      {previewEntry.replySnippet && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-ink">Recruiter replied</span>
                          <span className="shrink-0 text-muted tabular-nums">
                            {previewEntry.repliedAt ? formatTimeOnly(previewEntry.repliedAt, tz) : ''}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-nav">
                          Via {siteName(previewEntry.platform)}
                          {previewEntry.attachedResumeName ? ' + resume' : ''}
                        </span>
                        <span className="shrink-0 text-muted tabular-nums">
                          {formatTimeOnly(previewEntry.timestamp, tz)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDrawerEntry(previewEntry)}
                    className="ap-btn ap-btn-secondary w-full"
                  >
                    Open full details
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {activeTab === 'action' && <ActionSheetTab />}
      {activeTab === 'analytics' && <AnalyticsRecallTab />}

      {/* TAB: PHONE LEADS */}
      {activeTab === 'phones' && (
        <section className="space-y-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="ap-tabs">
              {(['all', 'new', 'contacted', 'skipped'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setPhoneFilter(st)}
                  aria-pressed={phoneFilter === st}
                  className="ap-tab ap-tab-sm capitalize"
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-60">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  value={phoneSearch}
                  onChange={(e) => setPhoneSearch(e.target.value)}
                  placeholder="Search phone leads..."
                  aria-label="Search phone leads"
                  className="ap-field pl-8 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowManualPhoneForm((v) => !v)}
                className="ap-btn ap-btn-primary shrink-0"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          {showManualPhoneForm && (
            <form onSubmit={handleAddManualPhone} className="ap-card grid gap-2.5 p-4 sm:grid-cols-3">
              <input required value={manualPhone} onChange={(e) => setManualPhone(e.target.value)} placeholder="+91 98765 43210 *" aria-label="Phone number" className="ap-field" />
              <input value={manualCompany} onChange={(e) => setManualCompany(e.target.value)} placeholder="Company" aria-label="Company" className="ap-field" />
              <input value={manualRole} onChange={(e) => setManualRole(e.target.value)} placeholder="Role" aria-label="Role" className="ap-field" />
              <input value={manualContactName} onChange={(e) => setManualContactName(e.target.value)} placeholder="HR / Contact name" aria-label="Contact name" className="ap-field" />
              <input value={manualLocation} onChange={(e) => setManualLocation(e.target.value)} placeholder="Location" aria-label="Location" className="ap-field" />
              <select value={manualPlatform} onChange={(e) => setManualPlatform(e.target.value as PlatformName)} aria-label="Job site" className="ap-field">
                {platforms.map((p) => (
                  <option key={p.platform} value={p.platform}>
                    {p.meta.name}
                  </option>
                ))}
              </select>
              <textarea rows={2} value={manualSnippet} onChange={(e) => setManualSnippet(e.target.value)} placeholder="Post details..." aria-label="Post details" className="ap-field sm:col-span-3" />
              <div className="flex justify-end gap-2 sm:col-span-3">
                <button type="button" onClick={() => setShowManualPhoneForm(false)} className="ap-btn ap-btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={busyPhoneId === 'new'} className="ap-btn ap-btn-primary">
                  Save lead
                </button>
              </div>
            </form>
          )}

          {filteredPhones.length === 0 ? (
            <div className="ap-card p-10 text-center text-xs text-muted">
              No phone-only leads yet. Posts without an email save here for quick WhatsApp or call outreach.
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {filteredPhones.map((lead) => {
                const waHref = lead.whatsappUrl || formatWhatsAppHref(lead.phoneNumber);
                const busy = busyPhoneId === lead.id;
                const draft = noteDrafts[lead.id] ?? lead.notes;
                const displayCompany = cleanCompanyDisplay(lead.company);
                const mono = (displayCompany.trim()[0] || 'C').toUpperCase();
                return (
                  <div key={lead.id} className="ap-card flex flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="ap-mono" aria-hidden="true">
                          {mono}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-ink">{displayCompany}</span>
                            <StatusChip status={lead.status} />
                          </div>
                          <div className="text-xs text-muted">
                            {cleanRoleDisplay(lead.role || 'Hiring Lead')}
                            {lead.location ? ` · ${lead.location}` : ''}
                          </div>
                        </div>
                      </div>
                      {lead.contactName && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted">
                          <UserCheck className="h-3 w-3" /> {lead.contactName}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 rounded-[16px] border border-line bg-well px-3 py-2">
                      <Phone className="h-3.5 w-3.5 text-nav" />
                      <span className="text-sm font-semibold text-ink tabular-nums">
                        {lead.phoneNumber}
                      </span>
                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void copy(lead.phoneNumber, `p-${lead.id}`)}
                          className="ap-btn ap-btn-sm ap-btn-secondary"
                        >
                          {copiedKey === `p-${lead.id}` ? <Check className="h-3 w-3 text-nav" /> : <Copy className="h-3 w-3" />}
                          {copiedKey === `p-${lead.id}` ? 'Copied' : 'Copy'}
                        </button>
                        <a href={`tel:${lead.phoneNumber}`} className="ap-btn ap-btn-sm ap-btn-secondary">
                          Call
                        </a>
                        {waHref && (
                          <a href={waHref} target="_blank" rel="noreferrer" className="ap-btn ap-btn-sm ap-btn-primary">
                            <MessageCircle className="h-3 w-3" /> WhatsApp
                          </a>
                        )}
                      </div>
                    </div>

                    {lead.sourceSnippet && (
                      <p className="line-clamp-3 text-xs leading-relaxed text-nav">{lead.sourceSnippet}</p>
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
                      <input
                        value={draft}
                        onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [lead.id]: e.target.value }))}
                        placeholder="Notes..."
                        aria-label={`Notes for ${displayCompany}`}
                        className="ap-field min-w-0 flex-1 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy || draft === lead.notes}
                        onClick={() => void handleUpdatePhone(lead, { notes: draft })}
                        className="ap-btn ap-btn-sm ap-btn-secondary"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={busy || lead.status === 'contacted'}
                        onClick={() => void handleUpdatePhone(lead, { status: 'contacted' })}
                        className="ap-btn ap-btn-sm ap-btn-secondary"
                      >
                        Contacted
                      </button>
                      {lead.sourceUrl && (
                        <a href={lead.sourceUrl} target="_blank" rel="noreferrer" className="text-muted hover:text-link" aria-label="Open original post">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeletePhone(lead.id)}
                        className="text-muted hover:text-bad-ink disabled:opacity-40"
                        aria-label="Delete phone lead"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB: DAILY REPORTS */}
      {activeTab === 'reports' && (
        <section className="grid gap-3.5 lg:grid-cols-12">
          <div className="ap-card overflow-hidden lg:col-span-4">
            <div className="border-b border-line px-4 py-2.5 text-xs font-semibold text-ink">
              Run history
            </div>
            {summary?.reports.length ? (
              <div className="ap-scroll max-h-[520px] space-y-1 overflow-y-auto p-2">
                {summary.reports.map((report) => {
                  const active = selectedReport?.id === report.id;
                  return (
                    <button
                      key={report.id}
                      type="button"
                      onClick={() => setSelectedReportId(report.id)}
                      className={`ap-row !block ${active ? 'on' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ink">
                          {formatFullDate(report.runDate)}
                        </span>
                        <StatusChip status={report.phase} />
                      </div>
                      <div className="mt-0.5 text-xs text-muted tabular-nums">
                        {report.appliedCount} applied · {report.failedCount} failed · {report.phoneLeadsSaved} phone
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-muted">
                No reports yet. Click <strong>Scan jobs</strong> or <strong>Run and apply</strong> to create one.
              </div>
            )}
          </div>

          <div className="ap-card space-y-3.5 p-4 lg:col-span-8">
            {!selectedReport ? (
              <div className="py-12 text-center text-xs text-muted">Select a report on the left.</div>
            ) : (
              <>
                <div className="space-y-1.5 border-b border-line pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-ink">
                      Report · {formatFullDate(selectedReport.runDate)}
                    </h2>
                    <StatusChip status={selectedReport.phase} />
                    <span className="rounded-full bg-soft px-2 py-0.5 text-xs font-medium text-muted">
                      {selectedReport.triggerType.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-nav">{selectedReport.summary}</p>
                </div>

                {selectedReport.gateNotes.length > 0 && (
                  <div className="rounded-[16px] border border-line-strong bg-peach p-3 text-xs text-ink">
                    <div className="font-semibold text-ink">Action needed</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-nav">
                      {selectedReport.gateNotes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid gap-3.5 md:grid-cols-2">
                  <div className="rounded-[18px] border border-line bg-well p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Check className="h-4 w-4 text-nav" /> Applied ({selectedReport.appliedCompanies.length})
                    </div>
                    <div className="ap-scroll max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.appliedCompanies.length === 0 ? (
                        <p className="text-xs text-muted">None sent in this run.</p>
                      ) : (
                        selectedReport.appliedCompanies.map((c, i) => (
                          <div key={i} className="rounded-[14px] bg-white/75 p-3 text-xs">
                            <div className="font-semibold text-ink">{cleanCompanyDisplay(c.company)}</div>
                            <div className="text-muted">
                              {cleanRoleDisplay(c.role || 'Role')} · {c.email}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-[18px] border border-line bg-well p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <XCircle className="h-4 w-4 text-muted" /> Not applied ({selectedReport.notAppliedItems.length})
                    </div>
                    <div className="ap-scroll max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.notAppliedItems.length === 0 ? (
                        <p className="text-xs text-muted">Nothing skipped or failed.</p>
                      ) : (
                        selectedReport.notAppliedItems.map((it, i) => (
                          <div key={i} className="rounded-[14px] bg-white/75 p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-ink">{cleanCompanyDisplay(it.company)}</span>
                              <StatusChip status={it.status} />
                            </div>
                            <div className="text-nav">{it.email || it.phone}</div>
                            <div className="mt-0.5 text-xs text-muted">{it.reason}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      <ApplicationDetailDrawer entry={drawerEntry} timeZone={tz} onClose={() => setDrawerEntry(null)} />
    </div>
  );
}
