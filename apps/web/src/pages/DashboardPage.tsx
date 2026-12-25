import {
  AlertTriangle,
  BarChart3,
  Calendar,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileBarChart2,
  FileText,
  Loader2,
  Mail,
  MessageCircle,
  MoreHorizontal,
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
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { ApplicationDetailDrawer } from '../components/ApplicationDetailDrawer';
import { ActionSheetTab, AnalyticsRecallTab } from '../components/DashboardPowerTabs';
import { SetupChecklistBanner } from '../components/SetupChecklistBanner';
import { cleanCompanyDisplay, cleanRoleDisplay, formatWhatsAppHref } from '../lib/ui-format';
import type {
  AutomationRunReport,
  DashboardApplicationEntry,
  DashboardDateBucket,
  DashboardSummaryResponse,
  JobOpening,
  PhoneLeadStatus,
  PhoneOutreachLead,
  PlatformName,
  PlatformSummary,
} from '../types';
import { StatusChip } from '../ui/StatusChip';

type DashboardTab = 'dates' | 'action' | 'analytics' | 'phones' | 'reports';
type DateDetailFilter = 'all' | 'email' | 'portal' | 'replied' | 'bounced' | 'queued' | 'failed';

const VALID_TABS: DashboardTab[] = ['dates', 'action', 'analytics', 'phones', 'reports'];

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
  platforms: PlatformSummary[];
  onNavigateProfile: () => void;
  onNavigatePlatform: (platform: PlatformName) => void;
}

export function DashboardPage({
  platforms,
  onNavigateProfile,
  onNavigatePlatform,
}: DashboardPageProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as DashboardTab | null;
  const initialTab: DashboardTab = tabParam && VALID_TABS.includes(tabParam) ? tabParam : 'dates';

  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [waitingJobs, setWaitingJobs] = useState<JobOpening[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTabState] = useState<DashboardTab>(initialTab);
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
      setActiveTabState(tab);
      if (tab === 'dates') {
        const next = new URLSearchParams(searchParams);
        next.delete('tab');
        setSearchParams(next, { replace: true });
      } else {
        setSearchParams({ tab }, { replace: true });
      }
    },
    [searchParams, setSearchParams],
  );

  useEffect(() => {
    if (tabParam && VALID_TABS.includes(tabParam) && tabParam !== activeTab) {
      setActiveTabState(tabParam);
    }
  }, [tabParam, activeTab]);

  const loadSummary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [res, jobsRes] = await Promise.all([
        api.dashboardGetSummary(),
        api.listJobs().catch(() => null),
      ]);
      setSummary(res);
      if (jobsRes) {
        setWaitingJobs(
          jobsRes.jobs.filter((j) =>
            ['waiting_captcha', 'waiting_login', 'waiting_review', 'needs_confirmation'].includes(
              j.status,
            ),
          ),
        );
      }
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
        detail: `${label} on ${job.platform}`,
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
  }, [waitingJobs, kpis?.emailQueued, summary?.reports, navigate, onNavigatePlatform, setActiveTab]);

  if (loading && !summary) {
    return (
      <div className="space-y-3.5" aria-label="Loading dashboard">
        <div className="gp-skeleton h-9 w-48" />
        <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
          <div className="gp-skeleton h-52" />
          <div className="gp-skeleton h-52" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="gp-skeleton h-20" />
          ))}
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
  const segmentsTotal = Math.min(12, Math.max(1, dailyLimit));
  const segmentsFilled = Math.round((Math.min(sentToday, dailyLimit) / dailyLimit) * segmentsTotal);

  return (
    <div className="gp-animate-fade-up space-y-3.5">
      {/* Compact Header */}
      <header className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-[21px] font-semibold tracking-tight text-[#0F1B30] sm:text-[22px]">
            Dashboard
          </h1>
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningAction !== null}
            onClick={() => void handleRun('scan')}
            className="ap-btn ap-btn-secondary"
          >
            {runningAction === 'scan' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#204887]" />
            ) : (
              <Search className="h-3.5 w-3.5 text-[#204887]" />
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
              className="ap-btn ap-btn-secondary px-2.5"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {showMoreMenu && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowMoreMenu(false)} />
                <div className="absolute right-0 top-10 z-30 w-48 rounded-[12px] border border-[#DEE5F0] bg-white p-1 shadow-lg">
                  <button
                    type="button"
                    disabled={syncingReplies}
                    onClick={() => void handleSyncReplies()}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F1B30] hover:bg-[#F1F5FC] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-[#55627A] ${syncingReplies ? 'animate-spin' : ''}`} />
                    Sync replies
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRun('apply')}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F1B30] hover:bg-[#F1F5FC]"
                  >
                    <Send className="h-3.5 w-3.5 text-[#55627A]" /> Apply queued
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunFollowUps()}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F1B30] hover:bg-[#F1F5FC]"
                  >
                    <Mail className="h-3.5 w-3.5 text-[#55627A]" /> Send follow-ups
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestDigest()}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F1B30] hover:bg-[#F1F5FC]"
                  >
                    <Mail className="h-3.5 w-3.5 text-[#55627A]" /> Test digest
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestPushAlerts()}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F1B30] hover:bg-[#F1F5FC]"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#55627A]" /> Test alerts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void loadSummary(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F1B30] hover:bg-[#F1F5FC]"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#55627A]" /> Refresh data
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
          <div className="absolute inset-0 bg-[#0F1B30]/35" onClick={() => setConfirmRunOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="run-apply-title"
            className="relative z-10 w-full max-w-md rounded-[14px] border border-[#DEE5F0] bg-white p-5 shadow-xl"
          >
            <h2 id="run-apply-title" className="text-[15px] font-semibold text-[#0F1B30]">
              Scan and send real emails?
            </h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#45536B]">
              This scans your connected job sites and sends approved outreach emails (daily cap:{' '}
              <strong className="text-[#0F1B30]">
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
          className={`flex items-start justify-between gap-3 rounded-[10px] border px-3.5 py-2.5 text-[12.5px] font-medium ${
            notice.kind === 'error'
              ? 'border-[#B42318]/20 bg-[#FEF3F2] text-[#B42318]'
              : 'border-[#DCE8FF] bg-[#EAF1FF] text-[#173566]'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'error' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#204887]" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 text-[11.5px] font-semibold opacity-80 hover:opacity-100"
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

      {/* Version 1 Hero Row: Single blue chart card + Waiting for you card */}
      <section className="grid gap-3.5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="ap-hero-card flex flex-col justify-between p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-[12px] font-medium text-[#D3E1FA]">Applications</div>
              <div className="mt-1 flex items-baseline gap-2.5">
                <span className="text-[38px] font-semibold leading-none tracking-tight text-white tabular-nums sm:text-[42px]">
                  {totalApplied}
                </span>
                <span className="text-[12px] text-[#D3E1FA] tabular-nums">
                  {kpis?.emailSent ?? 0} email · {kpis?.portalApplied ?? 0} job sites
                </span>
              </div>
            </div>
            <span className="text-[11.5px] text-[#D3E1FA] tabular-nums">
              {formatShortDate(timeline14[0]?.date ?? '')} – {formatShortDate(timeline14[timeline14.length - 1]?.date ?? '')}
            </span>
          </div>

          <div
            className="mt-4 grid h-[86px] items-end gap-1.5"
            style={{ gridTemplateColumns: 'repeat(14, minmax(0, 1fr))' }}
            role="list"
            aria-label="14-day applications chart"
          >
            {timeline14.map((day) => {
              const isSelected = activeBucket?.date === day.date && day.hasBucket;
              const pct = day.total > 0 ? Math.max(16, Math.round((day.total / timelineMax) * 100)) : 8;
              return (
                <button
                  key={day.date}
                  type="button"
                  disabled={!day.hasBucket}
                  onClick={() => {
                    if (day.hasBucket) {
                      setSelectedDate(day.date);
                      setActiveTab('dates');
                    }
                  }}
                  title={`${formatFullDate(day.date)}: ${day.total} applied`}
                  className={`group flex h-full flex-col items-center justify-end gap-1 ${
                    day.hasBucket ? 'cursor-pointer' : 'cursor-default'
                  }`}
                >
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className={`w-full max-w-[20px] rounded-t-[4px] transition-colors ${
                        day.total === 0
                          ? 'bg-white/15'
                          : isSelected
                            ? 'bg-white'
                            : 'bg-[#85B2F9] group-hover:bg-white/90'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span
                    className={`text-[11px] leading-none tabular-nums ${
                      isSelected ? 'font-semibold text-white' : 'text-[#D3E1FA]'
                    }`}
                  >
                    {formatDayNumber(day.date)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Waiting for you */}
        <div className="ap-card flex flex-col p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-semibold text-[#0F1B30]">Waiting for you</h2>
            {waitingItems.length > 0 && (
              <span className="rounded-[7px] bg-[#DCE8FF] px-2 py-0.5 text-[11.5px] font-semibold tabular-nums text-[#173566]">
                {waitingItems.length}
              </span>
            )}
          </div>

          {waitingItems.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
              <p className="text-[13px] font-medium text-[#0F1B30]">Nothing waiting right now</p>
              <p className="mt-1 text-[12px] text-[#55627A]">
                CAPTCHAs, sign-ins, reviews, and email drafts appear here.
              </p>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-[#DEE5F0]">
              {waitingItems.map((item, idx) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px] font-semibold text-[#0F1B30]">
                      {item.title}
                    </div>
                    <div className="truncate text-[11.5px] text-[#55627A]">{item.detail}</div>
                  </div>
                  <button
                    type="button"
                    onClick={item.onClick}
                    className={`ap-btn min-h-[30px] shrink-0 px-3 text-[12px] ${
                      idx === 0 ? 'ap-btn-primary' : 'ap-btn-secondary'
                    }`}
                  >
                    {item.cta}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Compact 4 KPI Row */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ap-card p-3.5">
          <div className="text-[12px] font-medium text-[#55627A]">Last 7 days</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold leading-tight text-[#0F1B30] tabular-nums">
              {last7Total}
            </span>
            <span className="text-[11.5px] text-[#55627A]">applications</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('dates');
            setDateFilter('replied');
          }}
          className="ap-card-interactive p-3.5 text-left"
        >
          <div className="text-[12px] font-medium text-[#55627A]">Replies &amp; bounces</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold leading-tight text-[#0F1B30] tabular-nums">
              {repliedCount}
            </span>
            <span className="text-[11.5px] text-[#55627A] tabular-nums">
              {replyRate}% rate
              {kpis?.bouncedCount ? ` · ${kpis.bouncedCount} bounced` : ''}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('phones')}
          className="ap-card-interactive p-3.5 text-left"
        >
          <div className="text-[12px] font-medium text-[#55627A]">Phone leads</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold leading-tight text-[#0F1B30] tabular-nums">
              {kpis?.phoneLeadsCount ?? 0}
            </span>
            <span className="text-[11.5px] text-[#55627A] tabular-nums">
              {kpis?.phoneLeadsNew ?? 0} new
            </span>
          </div>
        </button>

        <div className="ap-card p-3.5">
          <div className="text-[12px] font-medium text-[#55627A]">Sent today</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-[22px] font-semibold leading-tight text-[#0F1B30] tabular-nums">
              {sentToday}
            </span>
            <span className="text-[12px] text-[#55627A] tabular-nums">/ {dailyLimit} limit</span>
          </div>
          <div className="mt-2 flex gap-1" aria-label={`Sent ${sentToday} of ${dailyLimit}`}>
            {Array.from({ length: segmentsTotal }).map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 flex-1 rounded-full ${
                  idx < segmentsFilled ? 'bg-[#204887]' : 'bg-[#EEF2F8]'
                }`}
              />
            ))}
          </div>
        </div>
      </section>

      {/* Solid Blue Page Tabs */}
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Dashboard sections">
        {[
          { id: 'dates' as const, label: 'By date', icon: Calendar, count: summary?.byDate.length ?? 0 },
          {
            id: 'action' as const,
            label: 'To do today',
            icon: Sparkles,
            count: (kpis?.repliedCount ?? 0) + (kpis?.phoneLeadsNew ?? 0),
          },
          { id: 'analytics' as const, label: 'Analytics & recall', icon: BarChart3, count: 0 },
          { id: 'phones' as const, label: 'Phone leads', icon: Phone, count: summary?.phoneLeads.length ?? 0 },
          { id: 'reports' as const, label: 'Daily reports', icon: FileBarChart2, count: summary?.reports.length ?? 0 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                active
                  ? 'bg-[#204887] text-white'
                  : 'border border-transparent text-[#45536B] hover:border-[#DEE5F0] hover:bg-white hover:text-[#0F1B30]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.count > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-[#EAF1FF] text-[#173566]'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: BY DATE */}
      {activeTab === 'dates' && (
        <div className="grid gap-3.5 lg:grid-cols-12">
          {/* Date list */}
          <div className="ap-card overflow-hidden lg:col-span-3">
            <div className="flex items-center justify-between border-b border-[#DEE5F0] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#0F1B30]">
              <span>Dates</span>
              <span className="text-[11.5px] font-medium text-[#55627A] tabular-nums">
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
                      className={`flex w-full items-center justify-between gap-2 rounded-[9px] px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border border-[#204887]/35 bg-[#EAF1FF]'
                          : 'border border-transparent hover:bg-[#F1F5FC]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className={`truncate text-[12.5px] font-semibold ${selected ? 'text-[#173566]' : 'text-[#0F1B30]'}`}>
                          {formatShortDate(bucket.date)}
                        </div>
                        <div className="text-[11.5px] text-[#55627A] tabular-nums">
                          {bucket.totalApplied} applied
                          {bucketReplied > 0 ? ` · ${bucketReplied} replied` : ''}
                        </div>
                      </div>
                      <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-[#204887]' : 'text-[#7D8AA1]'}`} />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-6 text-center text-[12px] text-[#55627A]">
                No applications yet. Click <strong>Scan jobs</strong> or open <strong>Outreach</strong>.
              </div>
            )}
          </div>

          {/* Application list */}
          <div className="ap-card overflow-hidden lg:col-span-5">
            <div className="flex flex-col gap-2 border-b border-[#DEE5F0] px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-[#0F1B30]">
                  {activeBucket ? formatShortDate(activeBucket.date) : 'Applications'}
                </span>
                <span className="text-[11.5px] font-medium text-[#55627A] tabular-nums">
                  {filteredApps.length} shown
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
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
                    className={`rounded-[7px] px-2 py-0.5 text-[11.5px] font-semibold transition-colors ${
                      dateFilter === f.id
                        ? 'border border-[#204887] bg-[#EAF1FF] text-[#173566]'
                        : 'border border-transparent bg-[#F1F5FC] text-[#45536B] hover:border-[#C6D0E0]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredApps.length === 0 ? (
              <div className="p-8 text-center text-[12.5px] text-[#55627A]">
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
                      className={`flex w-full items-start gap-2.5 rounded-[10px] border p-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-[#204887] bg-[#EAF1FF]'
                          : 'border-[#DEE5F0] bg-white hover:bg-[#F7F9FD]'
                      }`}
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#DCE8FF] text-[12px] font-semibold text-[#173566]">
                        {mono}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate text-[12.5px] font-semibold text-[#0F1B30]">
                            {displayRole}
                          </span>
                          <span className="shrink-0 text-[11px] text-[#55627A] tabular-nums">
                            {formatTimeOnly(app.timestamp, tz)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-[#45536B]">
                          {displayCompany} · <span className="capitalize">{app.platform}</span>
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
                            <span className="rounded-[7px] bg-[#EEF2F8] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#45536B]">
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
              <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-[12.5px] text-[#55627A]">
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
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[#EAF1FF] text-[12.5px] font-semibold text-[#204887]">
                        {mono}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold text-[#0F1B30]">
                          {displayCompany}
                        </div>
                        <div className="truncate text-[12px] text-[#55627A]">{displayRole}</div>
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

                  <div className="space-y-2 rounded-[10px] border border-[#DEE5F0] bg-[#F7F9FD] p-3 text-[12px]">
                    {previewEntry.recipientEmail && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#55627A]">Recruiter</span>
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#0F1B30]">
                          <span className="truncate">{previewEntry.recipientEmail}</span>
                          <button
                            type="button"
                            onClick={() => void copy(previewEntry.recipientEmail, `prev-${previewEntry.id}`)}
                            className="rounded p-0.5 text-[#55627A] hover:text-[#204887]"
                            aria-label="Copy recruiter email"
                          >
                            {copiedKey === `prev-${previewEntry.id}` ? (
                              <Check className="h-3 w-3 text-[#204887]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </span>
                      </div>
                    )}

                    {previewEntry.contactPhone && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#55627A]">Phone</span>
                        <a
                          href={`tel:${previewEntry.contactPhone}`}
                          className="font-semibold text-[#204887] tabular-nums hover:underline"
                        >
                          {previewEntry.contactPhone}
                        </a>
                      </div>
                    )}

                    {previewEntry.meetingUrl && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#55627A]">Meeting</span>
                        <a
                          href={previewEntry.meetingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#204887] hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" /> Join meeting
                        </a>
                      </div>
                    )}

                    {previewEntry.matchScore > 0 && (
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#55627A]">Profile match</span>
                          <span className="font-semibold text-[#204887] tabular-nums">
                            {previewEntry.matchScore}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#DEE5F0]">
                          <div
                            className="h-full rounded-full bg-[#204887]"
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
                      className="ap-btn ap-btn-secondary px-2.5 text-[12px]"
                    >
                      <Download className="h-3.5 w-3.5" /> Cover PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerEntry(previewEntry)}
                      className="ap-btn ap-btn-primary px-2.5 text-[12px]"
                    >
                      <FileText className="h-3.5 w-3.5" /> Prep sheet
                    </button>
                  </div>

                  <div className="mt-auto space-y-2 border-t border-[#DEE5F0] pt-3">
                    <div className="text-[12px] font-semibold text-[#0F1B30]">Timeline</div>
                    <div className="space-y-1.5 text-[12px]">
                      {previewEntry.replySnippet && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-[#0F1B30]">Recruiter replied</span>
                          <span className="shrink-0 text-[#55627A] tabular-nums">
                            {previewEntry.repliedAt ? formatTimeOnly(previewEntry.repliedAt, tz) : ''}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[#45536B]">
                          Via <span className="capitalize">{previewEntry.platform}</span>
                          {previewEntry.attachedResumeName ? ' + resume' : ''}
                        </span>
                        <span className="shrink-0 text-[#55627A] tabular-nums">
                          {formatTimeOnly(previewEntry.timestamp, tz)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDrawerEntry(previewEntry)}
                    className="ap-btn ap-btn-secondary w-full border-[#DCE8FF] bg-[#EAF1FF] text-[12px] text-[#173566] hover:bg-[#DCE8FF]"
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
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'new', 'contacted', 'skipped'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setPhoneFilter(st)}
                  className={`rounded-[8px] px-3 py-1.5 text-[12px] font-semibold capitalize transition-colors ${
                    phoneFilter === st
                      ? 'border border-[#204887] bg-[#EAF1FF] text-[#173566]'
                      : 'border border-[#DEE5F0] bg-white text-[#45536B] hover:bg-[#F1F5FC]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-60">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#55627A]" />
                <input
                  type="text"
                  value={phoneSearch}
                  onChange={(e) => setPhoneSearch(e.target.value)}
                  placeholder="Search phone leads..."
                  aria-label="Search phone leads"
                  className="ap-field pl-8 text-[12.5px]"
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
            <div className="ap-card p-10 text-center text-[12.5px] text-[#55627A]">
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
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#EAF1FF] text-[12px] font-semibold text-[#204887]">
                          {mono}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13.5px] font-semibold text-[#0F1B30]">{displayCompany}</span>
                            <StatusChip status={lead.status} />
                          </div>
                          <div className="text-[12px] text-[#55627A]">
                            {cleanRoleDisplay(lead.role || 'Hiring Lead')}
                            {lead.location ? ` · ${lead.location}` : ''}
                          </div>
                        </div>
                      </div>
                      {lead.contactName && (
                        <span className="inline-flex items-center gap-1 text-[11.5px] text-[#55627A]">
                          <UserCheck className="h-3 w-3" /> {lead.contactName}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[#DCE8FF] bg-[#F1F5FC] px-3 py-2">
                      <Phone className="h-3.5 w-3.5 text-[#204887]" />
                      <span className="text-[13px] font-semibold text-[#0F1B30] tabular-nums">
                        {lead.phoneNumber}
                      </span>
                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void copy(lead.phoneNumber, `p-${lead.id}`)}
                          className="ap-btn ap-btn-secondary min-h-[26px] px-2 text-[11.5px]"
                        >
                          {copiedKey === `p-${lead.id}` ? <Check className="h-3 w-3 text-[#204887]" /> : <Copy className="h-3 w-3" />}
                          {copiedKey === `p-${lead.id}` ? 'Copied' : 'Copy'}
                        </button>
                        <a href={`tel:${lead.phoneNumber}`} className="ap-btn ap-btn-secondary min-h-[26px] px-2 text-[11.5px]">
                          Call
                        </a>
                        {waHref && (
                          <a href={waHref} target="_blank" rel="noreferrer" className="ap-btn ap-btn-primary min-h-[26px] px-2 text-[11.5px]">
                            <MessageCircle className="h-3 w-3" /> WhatsApp
                          </a>
                        )}
                      </div>
                    </div>

                    {lead.sourceSnippet && (
                      <p className="line-clamp-3 text-[12px] leading-relaxed text-[#45536B]">{lead.sourceSnippet}</p>
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-[#DEE5F0] pt-2.5">
                      <input
                        value={draft}
                        onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [lead.id]: e.target.value }))}
                        placeholder="Notes..."
                        aria-label={`Notes for ${displayCompany}`}
                        className="ap-field min-w-0 flex-1 py-1 text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={busy || draft === lead.notes}
                        onClick={() => void handleUpdatePhone(lead, { notes: draft })}
                        className="ap-btn ap-btn-secondary min-h-[30px] px-2.5 text-[12px]"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={busy || lead.status === 'contacted'}
                        onClick={() => void handleUpdatePhone(lead, { status: 'contacted' })}
                        className="rounded-[8px] bg-[#DCE8FF] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#173566] disabled:opacity-45"
                      >
                        Contacted
                      </button>
                      {lead.sourceUrl && (
                        <a href={lead.sourceUrl} target="_blank" rel="noreferrer" className="text-[#55627A] hover:text-[#204887]" aria-label="Open original post">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeletePhone(lead.id)}
                        className="text-[#55627A] hover:text-[#B42318] disabled:opacity-40"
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
            <div className="border-b border-[#DEE5F0] px-4 py-2.5 text-[12.5px] font-semibold text-[#0F1B30]">
              Run history
            </div>
            {summary?.reports.length ? (
              <div className="ap-scroll max-h-[520px] divide-y divide-[#DEE5F0] overflow-y-auto">
                {summary.reports.map((report) => {
                  const active = selectedReport?.id === report.id;
                  return (
                    <button
                      key={report.id}
                      type="button"
                      onClick={() => setSelectedReportId(report.id)}
                      className={`w-full px-4 py-3 text-left transition-colors ${active ? 'bg-[#EAF1FF]' : 'hover:bg-[#F7F9FD]'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-[#0F1B30]">
                          {formatFullDate(report.runDate)}
                        </span>
                        <StatusChip status={report.phase} />
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-[#55627A] tabular-nums">
                        {report.appliedCount} applied · {report.failedCount} failed · {report.phoneLeadsSaved} phone
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-8 text-center text-[12.5px] text-[#55627A]">
                No reports yet. Click <strong>Scan jobs</strong> or <strong>Run and apply</strong> to create one.
              </div>
            )}
          </div>

          <div className="ap-card space-y-3.5 p-4 lg:col-span-8">
            {!selectedReport ? (
              <div className="py-12 text-center text-[12.5px] text-[#55627A]">Select a report on the left.</div>
            ) : (
              <>
                <div className="space-y-1.5 border-b border-[#DEE5F0] pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[#0F1B30]">
                      Report · {formatFullDate(selectedReport.runDate)}
                    </h2>
                    <StatusChip status={selectedReport.phase} />
                    <span className="rounded-[7px] bg-[#EEF2F8] px-2 py-0.5 text-[11.5px] font-medium text-[#55627A]">
                      {selectedReport.triggerType.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-[#45536B]">{selectedReport.summary}</p>
                </div>

                {selectedReport.gateNotes.length > 0 && (
                  <div className="rounded-[10px] border border-[#C6D0E0] bg-[#EAF1FF] p-3 text-[12.5px] text-[#0F1B30]">
                    <div className="font-semibold text-[#173566]">Action needed</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-[#45536B]">
                      {selectedReport.gateNotes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid gap-3.5 md:grid-cols-2">
                  <div className="rounded-[12px] border border-[#DCE8FF] bg-[#F1F5FC] p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#173566]">
                      <Check className="h-4 w-4 text-[#204887]" /> Applied ({selectedReport.appliedCompanies.length})
                    </div>
                    <div className="ap-scroll max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.appliedCompanies.length === 0 ? (
                        <p className="text-[12px] text-[#55627A]">None sent in this run.</p>
                      ) : (
                        selectedReport.appliedCompanies.map((c, i) => (
                          <div key={i} className="rounded-[9px] border border-[#DEE5F0] bg-white p-2.5 text-[12px]">
                            <div className="font-semibold text-[#0F1B30]">{cleanCompanyDisplay(c.company)}</div>
                            <div className="text-[#55627A]">
                              {cleanRoleDisplay(c.role || 'Role')} · {c.email}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-[12px] border border-[#DEE5F0] bg-[#F7F9FD] p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0F1B30]">
                      <XCircle className="h-4 w-4 text-[#55627A]" /> Not applied ({selectedReport.notAppliedItems.length})
                    </div>
                    <div className="ap-scroll max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.notAppliedItems.length === 0 ? (
                        <p className="text-[12px] text-[#55627A]">Nothing skipped or failed.</p>
                      ) : (
                        selectedReport.notAppliedItems.map((it, i) => (
                          <div key={i} className="rounded-[9px] border border-[#DEE5F0] bg-white p-2.5 text-[12px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F1B30]">{cleanCompanyDisplay(it.company)}</span>
                              <StatusChip status={it.status} />
                            </div>
                            <div className="text-[#45536B]">{it.email || it.phone}</div>
                            <div className="mt-0.5 text-[11.5px] text-[#55627A]">{it.reason}</div>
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
