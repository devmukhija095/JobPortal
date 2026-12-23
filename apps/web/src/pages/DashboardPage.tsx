import {
  AlertTriangle,
  BarChart3,
  Bot,
  Briefcase,
  Calendar,
  Check,
  CheckCircle2,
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
  TrendingUp,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { ApplicationDetailDrawer } from '../components/ApplicationDetailDrawer';
import { ActionSheetTab, AnalyticsRecallTab } from '../components/DashboardPowerTabs';
import { SetupChecklistBanner } from '../components/SetupChecklistBanner';
import {
  cleanCompanyDisplay,
  cleanRoleDisplay,
  formatHourLabel,
  formatWhatsAppHref,
  getCompanyMonogram,
} from '../lib/ui-format';
import type {
  AutomationRunReport,
  DashboardApplicationEntry,
  DashboardDateBucket,
  DashboardSummaryResponse,
  PhoneLeadStatus,
  PhoneOutreachLead,
  PlatformName,
  PlatformSummary,
} from '../types';

type DashboardTab = 'dates' | 'action' | 'analytics' | 'phones' | 'reports';
type DateDetailFilter = 'all' | 'applied' | 'replied' | 'bounced' | 'queued' | 'failed';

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

function pillClasses(status: string): string {
  switch (status) {
    case 'sent':
    case 'applied':
    case 'completed':
    case 'contacted':
      return 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20';
    case 'approved':
    case 'scanning':
    case 'applying':
    case 'new':
      return 'bg-[#EFF0FF] text-[#00236F] ring-[#00236F]/20';
    case 'draft':
    case 'deferred_cap':
    case 'low_match':
    case 'paused':
    case 'phone_only':
      return 'bg-[#FFEDE6] text-[#95491C] ring-[#95491C]/20';
    case 'failed':
      return 'bg-rose-50 text-rose-700 ring-rose-200/80';
    default:
      return 'bg-[#F4F3FA] text-[#444651] ring-[#E1E1EF]';
  }
}

function prettyStatus(status: string): string {
  switch (status) {
    case 'deferred_cap':
      return 'Cap Deferred';
    case 'low_match':
      return 'Low Match';
    case 'phone_only':
      return 'Phone Only';
    case 'manual_full':
      return 'Manual Run';
    case 'manual_scan':
      return 'Manual Scan';
    case 'manual_apply':
      return 'Manual Apply';
    default:
      return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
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
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<DashboardTab>('dates');
  const [selectedDate, setSelectedDate] = useState('');
  const [dateFilter, setDateFilter] = useState<DateDetailFilter>('all');
  const [drawerEntry, setDrawerEntry] = useState<DashboardApplicationEntry | null>(null);
  const [previewEntryId, setPreviewEntryId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  const [runningAction, setRunningAction] = useState<'scan' | 'apply' | 'full' | null>(null);
  const [syncingReplies, setSyncingReplies] = useState(false);
  const [enablingAutopilot, setEnablingAutopilot] = useState(false);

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

  const loadSummary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.dashboardGetSummary();
      setSummary(res);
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

  const handleEnableAutopilot = async () => {
    if (!summary) return;
    setEnablingAutopilot(true);
    setNotice(null);
    try {
      const res = await api.automationSaveConfig({
        automationEnabled: !summary.automation.automationEnabled,
      });
      setSummary((prev) => (prev ? { ...prev, automation: res.automation } : prev));
      const startLbl = formatHourLabel(res.automation.scanStartHour, res.automation.scanStartMinute);
      const endLbl = formatHourLabel(res.automation.scanEndHour, res.automation.scanEndMinute);
      const sameTime =
        res.automation.scanStartHour === res.automation.scanEndHour &&
        (res.automation.scanStartMinute ?? 0) === (res.automation.scanEndMinute ?? 0);
      setNotice({
        kind: res.automation.automationEnabled ? 'success' : 'warning',
        text: res.automation.automationEnabled
          ? sameTime
            ? `Autopilot ON: runs daily at ${startLbl} (${res.automation.automationTimezone}) to scan and apply automatically.`
            : `Autopilot ON: scans ${startLbl}–${endLbl} (${res.automation.automationTimezone}), then applies automatically.`
          : 'Autopilot paused.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update autopilot.',
      });
    } finally {
      setEnablingAutopilot(false);
    }
  };

  const handleRun = async (action: 'scan' | 'apply' | 'full') => {
    setShowMoreMenu(false);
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
      setNotice({
        kind: res.report?.phase === 'paused' ? 'warning' : 'success',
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

  // Fixed 14-day calendar timeline ending at the newest active date or today
  const timeline14 = useMemo(() => {
    const byKey = new Map<string, DashboardDateBucket>();
    for (const b of summary?.byDate ?? []) byKey.set(b.date, b);

    const anchorStr = summary?.byDate[0]?.date || getDateKeyInTz(new Date(), tz);
    const [ay, am, ad] = anchorStr.split('-').map(Number);
    const anchor = ay && am && ad ? new Date(Date.UTC(ay, am - 1, ad)) : new Date();

    const days: Array<{
      date: string;
      total: number;
      applied: number;
      replied: number;
      failed: number;
      hasBucket: boolean;
    }> = [];

    for (let offset = 13; offset >= 0; offset--) {
      const d = new Date(anchor.getTime() - offset * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      const bucket = byKey.get(key);
      const replied = bucket ? bucket.applications.filter((a) => a.replyStatus === 'replied').length : 0;
      const failed = bucket?.emailFailed ?? 0;
      const applied = bucket ? Math.max(0, bucket.emailSent + bucket.portalApplied - replied) : 0;
      days.push({
        date: key,
        total: bucket?.totalApplied ?? 0,
        applied,
        replied,
        failed,
        hasBucket: Boolean(bucket),
      });
    }
    return days;
  }, [summary?.byDate, tz]);

  const timelineMax = useMemo(() => {
    const peak = Math.max(4, ...timeline14.map((d) => d.applied + d.replied + d.failed));
    return Math.ceil(peak / 2) * 2;
  }, [timeline14]);

  const timelineTotal = useMemo(
    () => timeline14.reduce((acc, d) => acc + d.total, 0),
    [timeline14],
  );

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
      case 'applied':
        return apps.filter((a) => a.status === 'sent' || a.status === 'applied');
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

  if (loading && !summary) {
    return (
      <div className="mx-auto max-w-[1380px] space-y-4 px-4 py-6 sm:px-6">
        <div className="ap-card h-14 animate-pulse bg-white/80" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="ap-card h-28 animate-pulse bg-white/80" />
          ))}
        </div>
        <div className="ap-card h-96 animate-pulse bg-white/80" />
      </div>
    );
  }

  const linkedInSaved = auto?.savedSessionPlatforms.includes('linkedin') ?? false;
  const dailyLimit = Math.max(1, kpis?.dailyLimit ?? 20);
  const sentToday = kpis?.sentToday ?? 0;
  const totalApplied = kpis?.totalApplied ?? 0;
  const repliedCount = kpis?.repliedCount ?? 0;
  const replyRate = totalApplied > 0 ? Math.round((repliedCount / totalApplied) * 100) : 0;
  const segmentsTotal = Math.min(14, Math.max(1, dailyLimit));
  const segmentsFilled = Math.round((Math.min(sentToday, dailyLimit) / dailyLimit) * segmentsTotal);
  const sparkPoints = timeline14.slice(-7).map((d, idx) => {
    const x = 4 + idx * 12;
    const y = 26 - Math.round((d.total / Math.max(1, timelineMax)) * 20);
    return `${x},${y}`;
  }).join(' ');

  const selectedDayInfo = timeline14.find((d) => d.date === activeBucket?.date) ?? timeline14[timeline14.length - 1];

  return (
    <div className="gp-animate-fade-up mx-auto max-w-[1380px] space-y-4 px-4 py-5 sm:px-6">
      {/* Slim Command Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-bold tracking-tight text-[#1A1B21] sm:text-2xl">
            Command Dashboard
          </h1>
          {auto && (
            <button
              type="button"
              disabled={enablingAutopilot}
              onClick={() => void handleEnableAutopilot()}
              title="Click to toggle daily autopilot"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold ring-1 transition-colors ${
                auto.automationEnabled
                  ? 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20 hover:bg-[#d3f6e6]'
                  : 'bg-white text-[#444651] ring-[#E1E1EF] hover:bg-[#F4F3FA]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  auto.automationEnabled ? 'bg-[#006C4A]' : 'bg-[#757682]'
                }`}
              />
              <Bot className="h-3 w-3" />
              <span>
                Autopilot{' '}
                {auto.automationEnabled
                  ? auto.scanStartHour === auto.scanEndHour &&
                    (auto.scanStartMinute ?? 0) === (auto.scanEndMinute ?? 0)
                    ? `ON · ${formatHourLabel(auto.scanStartHour, auto.scanStartMinute)}`
                    : `ON · ${formatHourLabel(auto.scanStartHour, auto.scanStartMinute)}–${formatHourLabel(auto.scanEndHour, auto.scanEndMinute)}`
                  : 'OFF'}
              </span>
            </button>
          )}
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingReplies}
            onClick={() => void handleSyncReplies()}
            className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A1B21] shadow-2xs hover:bg-[#F4F3FA] disabled:opacity-50"
          >
            {syncingReplies ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            <span>Sync Replies</span>
          </button>

          <button
            type="button"
            disabled={runningAction !== null}
            onClick={() => void handleRun('full')}
            className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#00236F] px-4 py-2 text-xs font-bold text-white shadow-[0_6px_18px_-6px_rgba(0,35,111,0.5)] hover:bg-[#1E3A8A] disabled:opacity-50"
          >
            {runningAction ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>Run Now</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoreMenu((v) => !v)}
              aria-label="More actions"
              className="ap-press flex h-9 w-9 items-center justify-center rounded-full border border-[#E1E1EF] bg-white text-[#444651] shadow-2xs hover:bg-[#F4F3FA]"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {showMoreMenu && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowMoreMenu(false)} />
                <div className="absolute right-0 top-11 z-30 w-48 rounded-2xl border border-[#E1E1EF] bg-white p-1.5 shadow-xl">
                  <button
                    type="button"
                    onClick={() => void handleRun('scan')}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#1A1B21] hover:bg-[#F4F3FA]"
                  >
                    <Search className="h-3.5 w-3.5 text-[#757682]" /> Scan Only
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRun('apply')}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#1A1B21] hover:bg-[#F4F3FA]"
                  >
                    <Send className="h-3.5 w-3.5 text-[#757682]" /> Apply Queued
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunFollowUps()}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#1A1B21] hover:bg-[#F4F3FA]"
                  >
                    <Mail className="h-3.5 w-3.5 text-[#757682]" /> Send Follow-Ups
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestDigest()}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#1A1B21] hover:bg-[#F4F3FA]"
                  >
                    <Mail className="h-3.5 w-3.5 text-[#757682]" /> Send Test Digest
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestPushAlerts()}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#1A1B21] hover:bg-[#F4F3FA]"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#757682]" /> Test Push Alerts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void loadSummary(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#1A1B21] hover:bg-[#F4F3FA]"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#757682]" /> Refresh Data
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-2xl px-4 py-3 text-xs font-medium ring-1 ${
            notice.kind === 'success'
              ? 'bg-[#E6FAF1] text-[#003825] ring-[#006C4A]/20'
              : notice.kind === 'warning'
                ? 'bg-[#FFEDE6] text-[#552000] ring-[#95491C]/20'
                : 'bg-rose-50 text-rose-800 ring-rose-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#006C4A]" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-[11px] font-bold opacity-75 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {/* Compact Live Armed Strip OR 3-Step Setup Checklist */}
      {auto && (
        <SetupChecklistBanner
          hasResume={auto.hasResume}
          resumeFilename={auto.resumeFilename}
          smtpConfigured={auto.smtpConfigured}
          linkedInSessionSaved={linkedInSaved}
          automationEnabled={auto.automationEnabled}
          scanStartHour={auto.scanStartHour}
          scanStartMinute={auto.scanStartMinute}
          scanEndHour={auto.scanEndHour}
          scanEndMinute={auto.scanEndMinute}
          timeZone={tz}
          onGoResume={onNavigateProfile}
          onGoEmailSettings={() => navigate('/settings')}
          onGoLinkedIn={() => onNavigatePlatform('linkedin')}
          onGoSchedule={() => navigate('/settings?tab=autopilot')}
          onEnableAutopilot={() => void handleEnableAutopilot()}
          enabling={enablingAutopilot}
        />
      )}

      {/* 4 KPI Cards with Mini Telemetry Visuals */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ap-card flex flex-col justify-between p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#444651]">Total Applied</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EFF0FF] text-[#00236F]">
              <Briefcase className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-2">
            <div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight text-[#1A1B21] tabular-nums">
                  {totalApplied}
                </span>
                {last7Total > 0 && (
                  <span className="rounded-full bg-[#E6FAF1] px-2 py-0.5 text-[10px] font-bold text-[#006C4A] tabular-nums">
                    +{last7Total} this week
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-[#757682]">
                {kpis?.emailSent ?? 0} email · {kpis?.portalApplied ?? 0} portal
              </div>
            </div>
            <svg viewBox="0 0 80 30" className="h-7 w-20 shrink-0" aria-hidden="true">
              <polyline
                fill="none"
                stroke="#00236F"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={sparkPoints}
              />
              {timeline14.slice(-1)[0] && (
                <circle
                  cx={4 + 6 * 12}
                  cy={26 - Math.round(((timeline14.slice(-1)[0]!.total) / Math.max(1, timelineMax)) * 20)}
                  r="3"
                  fill="#006C4A"
                />
              )}
            </svg>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('dates');
            setDateFilter('replied');
          }}
          className="ap-card-interactive flex flex-col justify-between p-4 text-left sm:p-5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#444651]">Recruiter Replies</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#E6FAF1] text-[#006C4A]">
              <MessageCircle className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold tracking-tight text-[#1A1B21] tabular-nums">
                {repliedCount}
              </span>
              <span className="text-[11px] font-medium text-[#006C4A] tabular-nums">
                {replyRate}% reply rate
                {kpis?.bouncedCount ? ` · ${kpis.bouncedCount} bounced` : ''}
              </span>
            </div>
            <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[#E1E1EF]">
              <div
                className="h-full bg-[#006C4A]"
                style={{ width: `${Math.min(100, replyRate > 0 ? Math.max(8, replyRate) : 0)}%` }}
              />
              {kpis?.avgMatchScore ? (
                <div
                  className="h-full bg-[#00236F]/35"
                  style={{ width: `${Math.min(100 - replyRate, Math.round(kpis.avgMatchScore * 0.45))}%` }}
                />
              ) : null}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('phones')}
          className="ap-card-interactive flex flex-col justify-between p-4 text-left sm:p-5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#444651]">Phone-Only Leads</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EFF0FF] text-[#00236F]">
              <Phone className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-2">
            <div>
              <span className="text-3xl font-bold tracking-tight text-[#1A1B21] tabular-nums">
                {kpis?.phoneLeadsCount ?? 0}
              </span>
              <div className="mt-0.5 text-[11px] text-[#757682]">
                {kpis?.phoneLeadsNew ?? 0} direct contact(s)
              </div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#E6FAF1] px-2.5 py-1 text-[10px] font-bold text-[#006C4A]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#006C4A]" />
              WhatsApp-ready
            </span>
          </div>
        </button>

        <div className="ap-card flex flex-col justify-between p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#444651]">Sent Today</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFEDE6] text-[#95491C]">
              <Send className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-bold tracking-tight text-[#1A1B21] tabular-nums">
                {sentToday}
              </span>
              <span className="text-sm font-medium text-[#757682] tabular-nums">
                / {dailyLimit} cap
              </span>
            </div>
            <div className="mt-2.5 flex gap-1" aria-label={`Sent ${sentToday} of ${dailyLimit}`}>
              {Array.from({ length: segmentsTotal }).map((_, idx) => (
                <span
                  key={idx}
                  className={`h-1.5 flex-1 rounded-full transition-colors ${
                    idx < segmentsFilled
                      ? sentToday >= dailyLimit
                        ? 'bg-[#95491C]'
                        : 'bg-[#00236F]'
                      : 'bg-[#E1E1EF]'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Clean View Switcher (hides noisy 0 count badges) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[#E1E1EF] bg-white p-1 shadow-2xs">
          {[
            { id: 'dates' as const, label: 'By Date', icon: Calendar, count: summary?.byDate.length ?? 0 },
            { id: 'action' as const, label: 'Action Sheet', icon: Sparkles, count: (kpis?.repliedCount ?? 0) + (kpis?.phoneLeadsNew ?? 0) },
            { id: 'analytics' as const, label: 'Analytics & Recall', icon: BarChart3, count: 0 },
            { id: 'phones' as const, label: 'Phone Leads', icon: Phone, count: summary?.phoneLeads.length ?? 0 },
            { id: 'reports' as const, label: 'Daily Reports', icon: FileBarChart2, count: summary?.reports.length ?? 0 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`ap-press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  active
                    ? 'bg-[#00236F] text-white shadow-xs'
                    : 'text-[#444651] hover:bg-[#F4F3FA] hover:text-[#1A1B21]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-[#EFF0FF] text-[#00236F]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="hidden items-center gap-1.5 text-[11px] font-medium text-[#444651] sm:flex">
          <TrendingUp className="h-3.5 w-3.5 text-[#006C4A]" />
          <span className="tabular-nums">
            {last7Total} applications in the last 7 days
          </span>
        </div>
      </div>

      {/* TAB 1: BY DATE (Fixed 14-day timeline chart + 3-col master-detail workspace) */}
      {activeTab === 'dates' && (
        <div className="space-y-4">
          {/* Fixed 14-Day Activity Chart */}
          <div className="ap-card px-5 py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EFF0FF] text-[#00236F]">
                  <BarChart3 className="h-3.5 w-3.5" />
                </span>
                <span className="text-xs font-bold text-[#1A1B21]">14-Day Application Activity</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-[#444651]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#00236F]" /> Applied
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#006C4A]" /> Replied
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-rose-400" /> Failed
                </span>
                <span className="text-[#757682] tabular-nums">
                  {formatShortDate(timeline14[0]?.date ?? '')} – {formatShortDate(timeline14[timeline14.length - 1]?.date ?? '')} · {timelineTotal} total
                </span>
              </div>
            </div>

            <div className="relative pt-1">
              {/* Floating Summary Pill for Selected Day */}
              {selectedDayInfo && selectedDayInfo.total > 0 && (
                <div className="mb-2 flex justify-end sm:mb-0 sm:pr-4">
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A1B21] px-2.5 py-1 text-[10px] font-semibold text-white shadow-md tabular-nums">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    {formatShortDate(selectedDayInfo.date)} · {selectedDayInfo.total} applied
                    {selectedDayInfo.replied > 0 ? ` · ${selectedDayInfo.replied} replied` : ''}
                  </span>
                </div>
              )}

              <div className="flex items-end gap-2.5 pt-2">
                {/* Y-axis ticks */}
                <div className="hidden h-[84px] flex-col justify-between pb-5 text-right text-[10px] font-medium text-[#757682] tabular-nums sm:flex">
                  <span>{timelineMax}</span>
                  <span>{Math.round(timelineMax / 2)}</span>
                  <span>0</span>
                </div>

                {/* Grid + 14 evenly spaced columns */}
                <div className="relative flex-1">
                  <div className="pointer-events-none absolute inset-x-0 top-0 bottom-5 flex flex-col justify-between">
                    <div className="border-t border-dashed border-[#E1E1EF]" />
                    <div className="border-t border-dashed border-[#E1E1EF]" />
                    <div className="border-t border-[#E1E1EF]" />
                  </div>

                  <div className="relative grid h-[84px] grid-cols-14 items-end gap-1" style={{ gridTemplateColumns: 'repeat(14, minmax(0, 1fr))' }}>
                    {timeline14.map((day) => {
                      const isSelected = activeBucket?.date === day.date;
                      const barH = day.total > 0 ? Math.max(8, Math.round(((day.applied + day.replied + day.failed) / timelineMax) * 56)) : 4;
                      const repliedH = day.replied > 0 ? Math.max(5, Math.round((day.replied / Math.max(1, day.applied + day.replied + day.failed)) * barH)) : 0;
                      const failedH = day.failed > 0 ? Math.max(4, Math.round((day.failed / Math.max(1, day.applied + day.replied + day.failed)) * barH)) : 0;

                      return (
                        <button
                          key={day.date}
                          type="button"
                          disabled={!day.hasBucket}
                          onClick={() => {
                            if (day.hasBucket) setSelectedDate(day.date);
                          }}
                          className={`group flex flex-col items-center gap-1 rounded-lg pb-0.5 transition ${
                            day.hasBucket ? 'cursor-pointer' : 'cursor-default'
                          }`}
                          title={`${formatFullDate(day.date)}: ${day.total} applied`}
                        >
                          {day.total > 0 ? (
                            <span className={`text-[10px] font-bold leading-none tabular-nums ${isSelected ? 'text-[#00236F]' : 'text-[#444651]'}`}>
                              {day.total}
                            </span>
                          ) : (
                            <span className="h-[10px]" />
                          )}
                          <div
                            className={`flex w-full max-w-[26px] flex-col justify-end overflow-hidden rounded-t-md transition-all ${
                              day.total === 0
                                ? 'bg-[#E9E7EF]'
                                : isSelected
                                  ? 'ring-2 ring-[#00236F]/30'
                                  : 'opacity-85 group-hover:opacity-100'
                            }`}
                            style={{ height: `${barH}px` }}
                          >
                            {failedH > 0 && <div className="w-full bg-rose-400" style={{ height: `${failedH}px` }} />}
                            {repliedH > 0 && <div className="w-full bg-[#006C4A]" style={{ height: `${repliedH}px` }} />}
                            {day.total > 0 && (
                              <div className={`w-full flex-1 ${isSelected ? 'bg-[#00236F]' : 'bg-[#1E3A8A]/70'}`} />
                            )}
                          </div>
                          <span className={`text-[10px] leading-none tabular-nums ${isSelected ? 'font-bold text-[#00236F]' : 'text-[#757682]'}`}>
                            {formatDayNumber(day.date)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3-Column Master-Detail Workspace */}
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Column 1: Dates */}
            <div className="ap-card overflow-hidden lg:col-span-3">
              <div className="flex items-center justify-between border-b border-[#E1E1EF]/80 px-4 py-3 text-xs font-bold text-[#1A1B21]">
                <span>Activity by Date</span>
                <span className="text-[11px] font-medium text-[#757682] tabular-nums">
                  {summary?.byDate.length ?? 0} active
                </span>
              </div>
              {summary?.byDate.length ? (
                <div className="ap-scroll max-h-[460px] space-y-1 overflow-y-auto p-2.5">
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
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-all ${
                          selected
                            ? 'bg-[#EFF0FF] ring-1 ring-[#00236F]/25'
                            : 'hover:bg-[#F4F3FA]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className={`flex items-center gap-1.5 text-xs font-bold ${selected ? 'text-[#00236F]' : 'text-[#1A1B21]'}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${bucketReplied > 0 ? 'bg-[#006C4A]' : selected ? 'bg-[#00236F]' : 'bg-[#C5C5D3]'}`} />
                            <span className="truncate">{formatShortDate(bucket.date)}</span>
                          </div>
                          <div className="mt-0.5 pl-3 text-[11px] text-[#444651] tabular-nums">
                            {bucket.totalApplied} applied{bucketReplied > 0 ? ` · ${bucketReplied} replied` : ''}
                          </div>
                        </div>
                        <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-[#00236F]' : 'text-[#C5C5D3]'}`} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-[#444651]">
                  No applications yet. Click <strong>Run Now</strong> or add posts in <strong>Outreach</strong>.
                </div>
              )}
            </div>

            {/* Column 2: Clean Scannable Applications List */}
            <div className="ap-card overflow-hidden lg:col-span-5">
              <div className="flex flex-col gap-2 border-b border-[#E1E1EF]/80 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1A1B21]">
                    {activeBucket ? `${formatShortDate(activeBucket.date)} Applications` : 'Applications'}
                  </span>
                  <span className="text-[11px] font-medium text-[#757682] tabular-nums">
                    {filteredApps.length} total
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(['all', 'applied', 'replied', 'bounced', 'queued', 'failed'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setDateFilter(f)}
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize transition ${
                        dateFilter === f
                          ? 'bg-[#00236F] text-white'
                          : 'bg-[#F4F3FA] text-[#444651] hover:bg-[#E9E7EF]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              {filteredApps.length === 0 ? (
                <div className="p-10 text-center text-xs text-[#444651]">
                  No matching records for this filter.
                </div>
              ) : (
                <div className="ap-scroll max-h-[430px] space-y-2 overflow-y-auto p-3">
                  {filteredApps.map((app) => {
                    const rowKey = `${app.channel}-${app.id}`;
                    const isSelected = previewEntry ? `${previewEntry.channel}-${previewEntry.id}` === rowKey : false;
                    const displayCompany = cleanCompanyDisplay(app.company);
                    const displayRole = cleanRoleDisplay(app.role);
                    const mono = getCompanyMonogram(displayCompany);

                    return (
                      <button
                        key={rowKey}
                        type="button"
                        onClick={() => {
                          setPreviewEntryId(rowKey);
                          if (window.innerWidth < 1024) setDrawerEntry(app);
                        }}
                        className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-all ${
                          isSelected
                            ? 'border-[#00236F]/35 bg-[#EFF0FF]/55 shadow-2xs'
                            : 'border-[#E1E1EF]/70 bg-white hover:border-[#00236F]/20 hover:bg-[#FAF8FF]'
                        }`}
                      >
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold shadow-2xs ${mono.className}`}>
                          {mono.text}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <span className={`truncate text-xs font-bold ${isSelected ? 'text-[#00236F]' : 'text-[#1A1B21]'}`}>
                              {displayRole}
                            </span>
                            <span className="shrink-0 text-[10px] font-medium text-[#757682] tabular-nums">
                              {formatTimeOnly(app.timestamp, tz)}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-[#444651]">
                            {displayCompany} · <span className="capitalize">{app.platform}</span>
                            {app.location ? ` · ${app.location}` : ''}
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {app.matchScore > 0 && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                                  isSelected
                                    ? 'bg-[#00236F] text-white'
                                    : app.matchScore >= 70
                                      ? 'bg-[#EFF0FF] text-[#00236F]'
                                      : 'bg-[#F4F3FA] text-[#444651]'
                                }`}
                              >
                                {app.matchScore}% Match
                              </span>
                            )}
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(app.status)}`}>
                              {prettyStatus(app.status)}
                            </span>
                            {app.replyStatus === 'replied' && (
                              <span className="rounded-full bg-[#E6FAF1] px-2 py-0.5 text-[10px] font-bold capitalize text-[#006C4A]">
                                {app.replyCategory && app.replyCategory !== 'none' && app.replyCategory !== 'replied'
                                  ? app.replyCategory.replace(/_/g, ' ')
                                  : 'Replied'}
                              </span>
                            )}
                            {app.replyStatus === 'bounced' && (
                              <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                Bounced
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

            {/* Column 3: Inline Detail Drawer Preview */}
            <div className="ap-card hidden flex-col p-4 lg:col-span-4 lg:flex">
              {!previewEntry ? (
                <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-[#757682]">
                  Select an application to inspect contact info, match breakdown, and interview tools.
                </div>
              ) : (() => {
                const displayCompany = cleanCompanyDisplay(previewEntry.company);
                const displayRole = cleanRoleDisplay(previewEntry.role);
                const mono = getCompanyMonogram(displayCompany);
                return (
                  <div className="flex h-full flex-col gap-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${mono.className}`}>
                          {mono.text}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-bold text-[#1A1B21]">{displayCompany}</div>
                          <div className="truncate text-[11px] text-[#444651]">{displayRole}</div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${
                          previewEntry.replyStatus === 'replied'
                            ? 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20'
                            : previewEntry.replyStatus === 'bounced'
                              ? 'bg-rose-50 text-rose-700 ring-rose-200'
                              : pillClasses(previewEntry.status)
                        }`}
                      >
                        {previewEntry.replyStatus === 'replied'
                          ? 'Positive Reply'
                          : previewEntry.replyStatus === 'bounced'
                            ? 'Bounced'
                            : prettyStatus(previewEntry.status)}
                      </span>
                    </div>

                    <div className="space-y-2.5 rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3 text-xs">
                      {previewEntry.recipientEmail && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#757682]">Recruiter</span>
                          <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#1A1B21]">
                            <span className="truncate text-[11px]">{previewEntry.recipientEmail}</span>
                            <button
                              type="button"
                              onClick={() => void copy(previewEntry.recipientEmail, `prev-${previewEntry.id}`)}
                              className="rounded p-0.5 text-[#757682] hover:text-[#00236F]"
                              title="Copy email"
                            >
                              {copiedKey === `prev-${previewEntry.id}` ? (
                                <Check className="h-3 w-3 text-[#006C4A]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </span>
                        </div>
                      )}

                      {previewEntry.matchScore > 0 && (
                        <div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-[#757682]">Profile Match</span>
                            <span className="font-bold text-[#00236F] tabular-nums">{previewEntry.matchScore}% Fit</span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E1E1EF]">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#00236F] to-[#006C4A]"
                              style={{ width: `${Math.min(100, previewEntry.matchScore)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {previewEntry.matchReasons && previewEntry.matchReasons.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {previewEntry.matchReasons.slice(0, 4).map((r, i) => (
                            <span
                              key={i}
                              className="rounded-md border border-[#E1E1EF] bg-white px-2 py-0.5 text-[10px] font-medium text-[#1A1B21]"
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={previewEntry.channel !== 'email'}
                        onClick={() => void api.outreachDownloadCoverLetter(previewEntry.id, displayCompany)}
                        className="ap-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E1E1EF] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-45"
                      >
                        <Download className="h-3 w-3" /> Cover Letter PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawerEntry(previewEntry)}
                        className="ap-press inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#00236F] px-2.5 py-2 text-[11px] font-semibold text-white hover:bg-[#1E3A8A]"
                      >
                        <FileText className="h-3 w-3" /> Interview Prep Sheet
                      </button>
                    </div>

                    {/* Vertical Connected Timeline */}
                    <div className="mt-1 space-y-2 border-t border-[#E1E1EF]/80 pt-3">
                      <div className="text-[11px] font-bold text-[#1A1B21]">Follow-up Timeline</div>
                      <div className="relative space-y-2.5 pl-4 text-[11px]">
                        <div className="absolute bottom-1.5 left-[4px] top-1.5 w-px bg-[#E1E1EF]" />
                        {previewEntry.replySnippet && (
                          <div className="relative flex items-center justify-between gap-2">
                            <span className="absolute -left-4 h-2 w-2 rounded-full bg-[#006C4A] ring-2 ring-white" />
                            <span className="truncate font-medium text-[#1A1B21]">Recruiter replied</span>
                            <span className="shrink-0 text-[#757682] tabular-nums">
                              {previewEntry.repliedAt ? formatTimeOnly(previewEntry.repliedAt, tz) : ''}
                            </span>
                          </div>
                        )}
                        <div className="relative flex items-center justify-between gap-2">
                          <span className="absolute -left-4 h-2 w-2 rounded-full bg-[#00236F] ring-2 ring-white" />
                          <span className="truncate text-[#444651]">
                            Applied via <span className="capitalize">{previewEntry.platform}</span>
                            {previewEntry.attachedResumeName ? ' + PDF' : ''}
                          </span>
                          <span className="shrink-0 text-[#757682] tabular-nums">
                            {formatTimeOnly(previewEntry.timestamp, tz)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setDrawerEntry(previewEntry)}
                      className="mt-auto w-full rounded-lg bg-[#EFF0FF] py-2 text-[11px] font-bold text-[#00236F] transition hover:bg-[#E1E4FF]"
                    >
                      Open Full Details &amp; Referrals →
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* TAB: ACTION SHEET & ANALYTICS/RECALL */}
      {activeTab === 'action' && <ActionSheetTab />}
      {activeTab === 'analytics' && <AnalyticsRecallTab />}

      {/* TAB: PHONE LEADS */}
      {activeTab === 'phones' && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'new', 'contacted', 'skipped'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setPhoneFilter(st)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold capitalize ring-1 ${
                    phoneFilter === st
                      ? 'bg-[#00236F] text-white ring-[#00236F]'
                      : 'bg-white text-[#444651] ring-[#E1E1EF] hover:bg-[#F4F3FA]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#757682]" />
                <input
                  type="text"
                  value={phoneSearch}
                  onChange={(e) => setPhoneSearch(e.target.value)}
                  placeholder="Search phone leads..."
                  className="ap-field rounded-full py-1.5 pl-9 pr-3 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowManualPhoneForm((v) => !v)}
                className="ap-press inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#00236F] px-4 py-1.5 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          {showManualPhoneForm && (
            <form onSubmit={handleAddManualPhone} className="ap-card grid gap-3 p-5 sm:grid-cols-3">
              <input required value={manualPhone} onChange={(e) => setManualPhone(e.target.value)} placeholder="+91 98765 43210 *" className="ap-field" />
              <input value={manualCompany} onChange={(e) => setManualCompany(e.target.value)} placeholder="Company" className="ap-field" />
              <input value={manualRole} onChange={(e) => setManualRole(e.target.value)} placeholder="Role" className="ap-field" />
              <input value={manualContactName} onChange={(e) => setManualContactName(e.target.value)} placeholder="HR / Contact Name" className="ap-field" />
              <input value={manualLocation} onChange={(e) => setManualLocation(e.target.value)} placeholder="Location" className="ap-field" />
              <select value={manualPlatform} onChange={(e) => setManualPlatform(e.target.value as PlatformName)} className="ap-field">
                {platforms.map((p) => (
                  <option key={p.platform} value={p.platform}>{p.meta.name}</option>
                ))}
              </select>
              <textarea rows={2} value={manualSnippet} onChange={(e) => setManualSnippet(e.target.value)} placeholder="Post details..." className="ap-field sm:col-span-3" />
              <div className="flex justify-end gap-2 sm:col-span-3">
                <button type="button" onClick={() => setShowManualPhoneForm(false)} className="rounded-full bg-[#F4F3FA] px-4 py-1.5 text-xs font-semibold text-[#1A1B21]">
                  Cancel
                </button>
                <button type="submit" disabled={busyPhoneId === 'new'} className="rounded-full bg-[#00236F] px-4 py-1.5 text-xs font-bold text-white">
                  Save Lead
                </button>
              </div>
            </form>
          )}

          {filteredPhones.length === 0 ? (
            <div className="ap-card p-12 text-center text-xs text-[#444651]">
              No phone-only leads yet. Posts without an email address save here automatically for one-click WhatsApp outreach.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredPhones.map((lead) => {
                const waHref = lead.whatsappUrl || formatWhatsAppHref(lead.phoneNumber);
                const busy = busyPhoneId === lead.id;
                const draft = noteDrafts[lead.id] ?? lead.notes;
                const displayCompany = cleanCompanyDisplay(lead.company);
                const mono = getCompanyMonogram(displayCompany);
                return (
                  <div key={lead.id} className="ap-card flex flex-col gap-3 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${mono.className}`}>
                          {mono.text}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#1A1B21]">{displayCompany}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(lead.status)}`}>
                              {prettyStatus(lead.status)}
                            </span>
                          </div>
                          <div className="text-xs text-[#444651]">
                            {cleanRoleDisplay(lead.role || 'Hiring Lead')}
                            {lead.location ? ` · ${lead.location}` : ''}
                          </div>
                        </div>
                      </div>
                      {lead.contactName && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#757682]">
                          <UserCheck className="h-3 w-3" /> {lead.contactName}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#006C4A]/20 bg-[#E6FAF1]/55 px-3.5 py-2.5">
                      <Phone className="h-4 w-4 text-[#006C4A]" />
                      <span className="text-sm font-bold text-[#1A1B21] tabular-nums">{lead.phoneNumber}</span>
                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void copy(lead.phoneNumber, `p-${lead.id}`)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#E1E1EF] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#1A1B21]"
                        >
                          {copiedKey === `p-${lead.id}` ? <Check className="h-3 w-3 text-[#006C4A]" /> : <Copy className="h-3 w-3" />}
                          {copiedKey === `p-${lead.id}` ? 'Copied' : 'Copy'}
                        </button>
                        <a href={`tel:${lead.phoneNumber}`} className="rounded-full border border-[#E1E1EF] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#1A1B21]">
                          Call
                        </a>
                        {waHref && (
                          <a href={waHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full bg-[#006C4A] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#00553A]">
                            <MessageCircle className="h-3 w-3" /> WhatsApp
                          </a>
                        )}
                      </div>
                    </div>

                    {lead.sourceSnippet && (
                      <p className="line-clamp-3 text-xs leading-relaxed text-[#444651]">{lead.sourceSnippet}</p>
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-[#E1E1EF]/80 pt-3">
                      <input
                        value={draft}
                        onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [lead.id]: e.target.value }))}
                        placeholder="Notes..."
                        className="ap-field min-w-0 flex-1 py-1.5 text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={busy || draft === lead.notes}
                        onClick={() => void handleUpdatePhone(lead, { notes: draft })}
                        className="rounded-lg bg-[#F4F3FA] px-2.5 py-1.5 text-[11px] font-semibold text-[#1A1B21] disabled:opacity-40"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={busy || lead.status === 'contacted'}
                        onClick={() => void handleUpdatePhone(lead, { status: 'contacted' })}
                        className="rounded-full bg-[#E6FAF1] px-2.5 py-1 text-[11px] font-semibold text-[#006C4A] disabled:opacity-40"
                      >
                        Contacted
                      </button>
                      {lead.sourceUrl && (
                        <a href={lead.sourceUrl} target="_blank" rel="noreferrer" className="text-[#757682] hover:text-[#00236F]" title="Open post">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeletePhone(lead.id)}
                        className="text-rose-500 hover:text-rose-700 disabled:opacity-40"
                        title="Delete"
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
        <section className="grid gap-4 lg:grid-cols-12">
          <div className="ap-card overflow-hidden lg:col-span-4">
            <div className="border-b border-[#E1E1EF]/80 px-5 py-3 text-xs font-bold text-[#1A1B21]">
              Run History
            </div>
            {summary?.reports.length ? (
              <div className="ap-scroll max-h-[540px] divide-y divide-[#E1E1EF]/70 overflow-y-auto">
                {summary.reports.map((report) => {
                  const active = selectedReport?.id === report.id;
                  return (
                    <button
                      key={report.id}
                      type="button"
                      onClick={() => setSelectedReportId(report.id)}
                      className={`w-full px-5 py-3.5 text-left transition-colors ${active ? 'bg-[#EFF0FF]' : 'hover:bg-[#F4F3FA]'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#1A1B21]">{formatFullDate(report.runDate)}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(report.phase)}`}>
                          {prettyStatus(report.phase)}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-[#444651] tabular-nums">
                        {report.appliedCount} applied · {report.failedCount} failed · {report.phoneLeadsSaved} phone
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-10 text-center text-xs text-[#444651]">
                No reports yet. Click <strong>Run Now</strong> to generate your first daily report.
              </div>
            )}
          </div>

          <div className="ap-card space-y-4 p-5 lg:col-span-8">
            {!selectedReport ? (
              <div className="py-12 text-center text-xs text-[#444651]">Select a report on the left.</div>
            ) : (
              <>
                <div className="space-y-1.5 border-b border-[#E1E1EF]/80 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-[#1A1B21]">Report · {formatFullDate(selectedReport.runDate)}</h2>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(selectedReport.phase)}`}>
                      {prettyStatus(selectedReport.phase)}
                    </span>
                    <span className="rounded-full bg-[#F4F3FA] px-2 py-0.5 text-[10px] font-semibold text-[#444651]">
                      {prettyStatus(selectedReport.triggerType)}
                    </span>
                  </div>
                  <p className="text-xs text-[#444651]">{selectedReport.summary}</p>
                </div>

                {selectedReport.gateNotes.length > 0 && (
                  <div className="rounded-xl bg-[#FFEDE6] p-3.5 text-xs text-[#552000] ring-1 ring-[#95491C]/20">
                    <div className="font-bold">Action Needed</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px]">
                      {selectedReport.gateNotes.map((n, i) => <li key={i}>{n}</li>)}
                    </ul>
                  </div>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-2xl border border-[#006C4A]/20 bg-[#E6FAF1]/35 p-4">
                    <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-[#006C4A]">
                      <CheckCircle2 className="h-4 w-4" /> Applied ({selectedReport.appliedCompanies.length})
                    </div>
                    <div className="ap-scroll max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.appliedCompanies.length === 0 ? (
                        <p className="text-[11px] text-[#444651]">None sent in this run.</p>
                      ) : (
                        selectedReport.appliedCompanies.map((c, i) => (
                          <div key={i} className="rounded-xl border border-[#006C4A]/15 bg-white p-3 text-[11px]">
                            <div className="font-bold text-[#1A1B21]">{cleanCompanyDisplay(c.company)}</div>
                            <div className="text-[#444651]">{cleanRoleDisplay(c.role || 'Role')} · {c.email}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#95491C]/20 bg-[#FFEDE6]/35 p-4">
                    <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-[#95491C]">
                      <XCircle className="h-4 w-4" /> Not Applied ({selectedReport.notAppliedItems.length})
                    </div>
                    <div className="ap-scroll max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.notAppliedItems.length === 0 ? (
                        <p className="text-[11px] text-[#444651]">Nothing skipped or failed.</p>
                      ) : (
                        selectedReport.notAppliedItems.map((it, i) => (
                          <div key={i} className="rounded-xl border border-[#95491C]/15 bg-white p-3 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#1A1B21]">{cleanCompanyDisplay(it.company)}</span>
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(it.status)}`}>
                                {prettyStatus(it.status)}
                              </span>
                            </div>
                            <div className="text-[#444651]">{it.email || it.phone}</div>
                            <div className="mt-0.5 text-[10px] text-[#757682]">{it.reason}</div>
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

      <ApplicationDetailDrawer
        entry={drawerEntry}
        timeZone={tz}
        onClose={() => setDrawerEntry(null)}
      />
    </div>
  );
}
