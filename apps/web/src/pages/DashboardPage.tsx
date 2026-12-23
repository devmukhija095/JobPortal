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
  ExternalLink,
  FileBarChart2,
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
  Settings2,
  Sparkles,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { ApplicationDetailDrawer } from '../components/ApplicationDetailDrawer';
import { ActionSheetTab, AnalyticsRecallTab } from '../components/DashboardPowerTabs';
import { SetupChecklistBanner } from '../components/SetupChecklistBanner';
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

function formatHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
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

function formatWhatsAppHref(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `https://wa.me/91${digits}`;
  return `https://wa.me/${digits}`;
}

function pillClasses(status: string): string {
  switch (status) {
    case 'sent':
    case 'applied':
    case 'completed':
    case 'contacted':
      return 'bg-emerald-50 text-emerald-700 ring-emerald-200/80';
    case 'approved':
    case 'scanning':
    case 'applying':
    case 'new':
      return 'bg-[#eef4ff] text-[#204887] ring-[#204887]/20';
    case 'draft':
    case 'deferred_cap':
    case 'low_match':
    case 'paused':
    case 'phone_only':
      return 'bg-amber-50 text-amber-800 ring-amber-200/80';
    case 'failed':
      return 'bg-rose-50 text-rose-700 ring-rose-200/80';
    default:
      return 'bg-slate-100 text-slate-600 ring-slate-200/80';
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
      setNotice({
        kind: res.automation.automationEnabled ? 'success' : 'warning',
        text: res.automation.automationEnabled
          ? `Autopilot ON: scans ${formatHour(res.automation.scanStartHour)}–${formatHour(res.automation.scanEndHour)} (${res.automation.automationTimezone}), then applies automatically.`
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
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Test digest failed.',
      });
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
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Follow-up run failed.',
      });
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
          : 'No push channels delivered yet — configure SMTP, Telegram, or Webhook in Settings.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Push alert test failed.',
      });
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
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save phone lead.',
      });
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
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Update failed.',
      });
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

  const chartBuckets = useMemo(() => [...(summary?.byDate ?? [])].slice(0, 14).reverse(), [summary?.byDate]);
  const maxBar = useMemo(
    () => Math.max(1, ...chartBuckets.map((b) => b.emailSent + b.portalApplied + b.emailFailed)),
    [chartBuckets],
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
      <div className="mx-auto max-w-[1400px] space-y-4 px-4 py-6 sm:px-6">
        <div className="ap-card h-16 animate-pulse bg-white/80" />
        <div className="grid gap-3 sm:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="ap-card h-24 animate-pulse bg-white/80" />
          ))}
        </div>
        <div className="ap-card h-96 animate-pulse bg-white/80" />
      </div>
    );
  }

  const auto = summary?.automation;
  const kpis = summary?.kpis;
  const tz = auto?.automationTimezone || 'Asia/Kolkata';
  const linkedInSaved = auto?.savedSessionPlatforms.includes('linkedin') ?? false;
  const capPct = kpis && kpis.dailyLimit > 0 ? Math.min(100, Math.round((kpis.sentToday / kpis.dailyLimit) * 100)) : 0;

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 px-4 py-5 sm:px-6">
      {/* Slim 1-Row Action Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Dashboard</h1>
          {auto && (
            <button
              type="button"
              disabled={enablingAutopilot}
              onClick={() => void handleEnableAutopilot()}
              title="Click to toggle daily autopilot"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold ring-1 transition-colors ${
                auto.automationEnabled
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100'
                  : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              <span>
                Autopilot {auto.automationEnabled ? `ON · ${formatHour(auto.scanStartHour)}–${formatHour(auto.scanEndHour)}` : 'OFF'}
              </span>
            </button>
          )}
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingReplies}
            onClick={() => void handleSyncReplies()}
            className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
          >
            {syncingReplies ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            <span>Sync Replies</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            disabled={runningAction !== null}
            onClick={() => void handleRun('full')}
            className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#193b70] disabled:opacity-50"
          >
            {runningAction ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>Run Now</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoreMenu((v) => !v)}
              aria-label="More actions"
              className="ap-press flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-600 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {showMoreMenu && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowMoreMenu(false)} />
                <div className="absolute right-0 top-11 z-30 w-48 rounded-2xl bg-white p-1.5 shadow-xl ring-1 ring-slate-200">
                  <button
                    type="button"
                    onClick={() => void handleRun('scan')}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Search className="h-3.5 w-3.5 text-slate-400" /> Scan Only
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRun('apply')}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Send className="h-3.5 w-3.5 text-slate-400" /> Apply Queued
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunFollowUps()}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Mail className="h-3.5 w-3.5 text-slate-400" /> Send Follow-Ups
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestDigest()}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Mail className="h-3.5 w-3.5 text-slate-400" /> Send Test Digest
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestPushAlerts()}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-slate-400" /> Test Push Alerts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void loadSummary(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-slate-400" /> Refresh Data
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
              ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
              : notice.kind === 'warning'
                ? 'bg-amber-50 text-amber-800 ring-amber-200'
                : 'bg-rose-50 text-rose-800 ring-rose-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-[11px] font-bold opacity-70 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {/* Guided 3-Step Setup Checklist (auto-hides once complete & enabled) */}
      {auto && (
        <SetupChecklistBanner
          hasResume={auto.hasResume}
          resumeFilename={auto.resumeFilename}
          smtpConfigured={auto.smtpConfigured}
          linkedInSessionSaved={linkedInSaved}
          automationEnabled={auto.automationEnabled}
          onGoResume={onNavigateProfile}
          onGoEmailSettings={() => navigate('/settings')}
          onGoLinkedIn={() => onNavigatePlatform('linkedin')}
          onEnableAutopilot={() => void handleEnableAutopilot()}
          enabling={enablingAutopilot}
        />
      )}

      {/* 4 Clean KPI Cards */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ap-card p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Total Applied</span>
            <Briefcase className="h-4 w-4 text-[#204887]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
              {kpis?.totalApplied ?? 0}
            </span>
            <span className="text-xs text-slate-500">
              {kpis?.emailSent ?? 0} email · {kpis?.portalApplied ?? 0} portal
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('dates');
            setDateFilter('replied');
          }}
          className="ap-card p-5 text-left transition-shadow hover:shadow-md"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Recruiter Replies</span>
            <MessageCircle className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="text-3xl font-bold tracking-tight text-emerald-700 tabular-nums">
              {kpis?.repliedCount ?? 0}
            </span>
            <span className="text-xs text-slate-500">
              {kpis?.bouncedCount ? `${kpis.bouncedCount} bounced` : kpis?.avgMatchScore ? `${kpis.avgMatchScore}% avg fit` : 'inbox synced'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('phones')}
          className="ap-card p-5 text-left transition-shadow hover:shadow-md"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Phone-Only Leads</span>
            <Phone className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="text-3xl font-bold tracking-tight text-amber-700 tabular-nums">
              {kpis?.phoneLeadsCount ?? 0}
            </span>
            <span className="text-xs font-medium text-amber-700">
              {kpis?.phoneLeadsNew ?? 0} new to message
            </span>
          </div>
        </button>

        <div className="ap-card p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Sent Today</span>
            <Send className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
              {kpis?.sentToday ?? 0}
            </span>
            <span className="text-sm font-medium text-slate-400 tabular-nums">
              / {kpis?.dailyLimit ?? 20} cap
            </span>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all ${capPct >= 100 ? 'bg-amber-500' : 'bg-[#204887]'}`}
              style={{ width: `${capPct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Clean Tab Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'dates' as const, label: 'By Date', icon: Calendar, count: summary?.byDate.length ?? 0 },
          { id: 'action' as const, label: 'Action Sheet', icon: Sparkles, count: (kpis?.repliedCount ?? 0) + (kpis?.phoneLeadsNew ?? 0) },
          { id: 'analytics' as const, label: 'Analytics & Recall', icon: BarChart3, count: kpis?.emailSent ?? 0 },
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
              className={`ap-press inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold ring-1 transition-all ${
                active
                  ? 'bg-[#204887] text-white ring-[#204887] shadow-sm'
                  : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: BY DATE (Chart + Clean Scannable Rows -> Click Opens Drawer) */}
      {activeTab === 'dates' && (
        <div className="space-y-4">
          {chartBuckets.length > 0 && (
            <div className="ap-card px-5 py-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Last 14 Active Days</span>
                <div className="flex items-center gap-3 text-[10px] font-medium text-slate-500">
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#204887]" /> Email</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-emerald-500" /> Portal</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-rose-400" /> Failed</span>
                </div>
              </div>
              <div className="flex items-end gap-2 overflow-x-auto pb-1 pt-2">
                {chartBuckets.map((bucket) => {
                  const isSelected = activeBucket?.date === bucket.date;
                  return (
                    <button
                      key={bucket.date}
                      type="button"
                      onClick={() => setSelectedDate(bucket.date)}
                      className={`flex min-w-[48px] flex-1 flex-col items-center gap-1 rounded-xl p-1.5 transition-colors ${
                        isSelected ? 'bg-[#eef4ff] ring-1 ring-[#204887]/30' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-[10px] font-bold text-slate-700 tabular-nums">{bucket.totalApplied}</span>
                      <div className="flex h-[76px] w-full max-w-[28px] flex-col justify-end overflow-hidden rounded-t-md bg-slate-100">
                        {bucket.emailFailed > 0 && (
                          <div className="w-full bg-rose-400" style={{ height: `${Math.max(4, Math.round((bucket.emailFailed / maxBar) * 72))}px` }} />
                        )}
                        {bucket.portalApplied > 0 && (
                          <div className="w-full bg-emerald-500" style={{ height: `${Math.max(4, Math.round((bucket.portalApplied / maxBar) * 72))}px` }} />
                        )}
                        {bucket.emailSent > 0 && (
                          <div className="w-full bg-[#204887]" style={{ height: `${Math.max(4, Math.round((bucket.emailSent / maxBar) * 72))}px` }} />
                        )}
                      </div>
                      <span className={`text-[10px] font-semibold ${isSelected ? 'text-[#204887]' : 'text-slate-500'}`}>
                        {formatShortDate(bucket.date)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-12">
            {/* Dates List */}
            <div className="ap-card overflow-hidden lg:col-span-4">
              <div className="border-b border-slate-100 px-5 py-3 text-xs font-bold text-slate-800">
                Dates
              </div>
              {summary?.byDate.length ? (
                <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
                  {summary.byDate.map((bucket) => {
                    const selected = activeBucket?.date === bucket.date;
                    return (
                      <button
                        key={bucket.date}
                        type="button"
                        onClick={() => setSelectedDate(bucket.date)}
                        className={`flex w-full items-center justify-between gap-2 px-5 py-3.5 text-left transition-colors ${
                          selected ? 'bg-[#eef4ff]' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className={`text-xs font-bold ${selected ? 'text-[#204887]' : 'text-slate-900'}`}>
                            {formatFullDate(bucket.date)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {bucket.emailSent} email · {bucket.portalApplied} portal
                            {bucket.phoneLeadsSaved > 0 ? ` · ${bucket.phoneLeadsSaved} phone` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className={`text-base font-bold tabular-nums ${selected ? 'text-[#204887]' : 'text-slate-900'}`}>
                            {bucket.totalApplied}
                          </span>
                          <ChevronRight className="h-3.5 w-3.5 text-slate-300" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-10 text-center text-xs text-slate-500">
                  No applications yet. Click <strong>Run Now</strong> or add posts in <strong>Outreach</strong>.
                </div>
              )}
            </div>

            {/* Scannable Application Rows */}
            <div className="ap-card overflow-hidden lg:col-span-8">
              <div className="flex flex-col gap-2.5 border-b border-slate-100 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs font-bold text-slate-900">
                  {activeBucket ? formatFullDate(activeBucket.date) : 'Applications'}
                  <span className="ml-2 font-normal text-slate-400">
                    Click any row for full details
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(['all', 'applied', 'replied', 'bounced', 'queued', 'failed'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setDateFilter(f)}
                      className={`rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize ${
                        dateFilter === f
                          ? 'bg-[#204887] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              {filteredApps.length === 0 ? (
                <div className="p-12 text-center text-xs text-slate-500">
                  No matching records for this date.
                </div>
              ) : (
                <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
                  {filteredApps.map((app) => (
                    <button
                      key={`${app.channel}-${app.id}`}
                      type="button"
                      onClick={() => setDrawerEntry(app)}
                      className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[#f5f8ff]"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-xs font-bold text-slate-900">
                            {app.company || 'Unknown Company'}
                          </span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(app.status)}`}>
                            {prettyStatus(app.status)}
                          </span>
                          {app.replyStatus === 'replied' && (
                            <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold capitalize text-white">
                              {app.replyCategory && app.replyCategory !== 'none' && app.replyCategory !== 'replied'
                                ? app.replyCategory.replace(/_/g, ' ')
                                : 'Replied'}
                            </span>
                          )}
                          {(app.followUpCount ?? 0) > 0 && (
                            <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[10px] font-bold text-[#204887]">
                              Re: ×{app.followUpCount}
                            </span>
                          )}
                          {app.replyStatus === 'bounced' && (
                            <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                              Bounced
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-slate-600">
                          {app.role || 'Role'}
                          {app.recipientEmail ? ` · ${app.recipientEmail}` : ''}
                          {app.location ? ` · ${app.location}` : ''}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        {app.matchScore > 0 && (
                          <span
                            className={`hidden rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums sm:inline-block ${
                              app.matchScore >= 70
                                ? 'bg-emerald-50 text-emerald-700'
                                : app.matchScore >= 45
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {app.matchScore}%
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {formatTimeOnly(app.timestamp, tz)}
                        </span>
                        <ChevronRight className="h-4 w-4 text-slate-300" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: ACTION SHEET & ANALYTICS/RECALL */}
      {activeTab === 'action' && <ActionSheetTab />}
      {activeTab === 'analytics' && <AnalyticsRecallTab />}

      {/* TAB 2: PHONE LEADS */}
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
                      ? 'bg-[#204887] text-white ring-[#204887]'
                      : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={phoneSearch}
                  onChange={(e) => setPhoneSearch(e.target.value)}
                  placeholder="Search phone leads..."
                  className="w-full rounded-full border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowManualPhoneForm((v) => !v)}
                className="ap-press inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#204887] px-4 py-1.5 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          {showManualPhoneForm && (
            <form onSubmit={handleAddManualPhone} className="ap-card grid gap-3 p-5 sm:grid-cols-3">
              <input
                required
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder="+91 98765 43210 *"
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <input
                value={manualCompany}
                onChange={(e) => setManualCompany(e.target.value)}
                placeholder="Company"
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <input
                value={manualRole}
                onChange={(e) => setManualRole(e.target.value)}
                placeholder="Role"
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <input
                value={manualContactName}
                onChange={(e) => setManualContactName(e.target.value)}
                placeholder="HR / Contact Name"
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <input
                value={manualLocation}
                onChange={(e) => setManualLocation(e.target.value)}
                placeholder="Location"
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <select
                value={manualPlatform}
                onChange={(e) => setManualPlatform(e.target.value as PlatformName)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
              >
                {platforms.map((p) => (
                  <option key={p.platform} value={p.platform}>{p.meta.name}</option>
                ))}
              </select>
              <textarea
                rows={2}
                value={manualSnippet}
                onChange={(e) => setManualSnippet(e.target.value)}
                placeholder="Post details..."
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887] sm:col-span-3"
              />
              <div className="flex justify-end gap-2 sm:col-span-3">
                <button type="button" onClick={() => setShowManualPhoneForm(false)} className="rounded-full bg-slate-100 px-4 py-1.5 text-xs font-semibold text-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={busyPhoneId === 'new'} className="rounded-full bg-[#204887] px-4 py-1.5 text-xs font-bold text-white">
                  Save Lead
                </button>
              </div>
            </form>
          )}

          {filteredPhones.length === 0 ? (
            <div className="ap-card p-12 text-center text-xs text-slate-500">
              No phone-only leads yet. Posts without an email address will be saved here automatically.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredPhones.map((lead) => {
                const waHref = lead.whatsappUrl || formatWhatsAppHref(lead.phoneNumber);
                const busy = busyPhoneId === lead.id;
                const draft = noteDrafts[lead.id] ?? lead.notes;
                return (
                  <div key={lead.id} className="ap-card flex flex-col gap-3 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{lead.company || 'Unknown Company'}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(lead.status)}`}>
                            {prettyStatus(lead.status)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600">
                          {lead.role || 'Hiring Lead'}
                          {lead.location ? ` · ${lead.location}` : ''}
                        </div>
                      </div>
                      {lead.contactName && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          <UserCheck className="h-3 w-3" /> {lead.contactName}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50/70 px-3.5 py-2.5 ring-1 ring-amber-200/70">
                      <Phone className="h-4 w-4 text-amber-700" />
                      <span className="text-sm font-bold text-slate-900 tabular-nums">{lead.phoneNumber}</span>
                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void copy(lead.phoneNumber, `p-${lead.id}`)}
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200"
                        >
                          {copiedKey === `p-${lead.id}` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                          {copiedKey === `p-${lead.id}` ? 'Copied' : 'Copy'}
                        </button>
                        <a href={`tel:${lead.phoneNumber}`} className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200">
                          Call
                        </a>
                        {waHref && (
                          <a href={waHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white">
                            <MessageCircle className="h-3 w-3" /> WhatsApp
                          </a>
                        )}
                      </div>
                    </div>

                    {lead.sourceSnippet && (
                      <p className="line-clamp-3 text-xs leading-relaxed text-slate-600">{lead.sourceSnippet}</p>
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <input
                        value={draft}
                        onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [lead.id]: e.target.value }))}
                        placeholder="Notes..."
                        className="min-w-0 flex-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] outline-none focus:border-[#204887]"
                      />
                      <button
                        type="button"
                        disabled={busy || draft === lead.notes}
                        onClick={() => void handleUpdatePhone(lead, { notes: draft })}
                        className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 disabled:opacity-40"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={busy || lead.status === 'contacted'}
                        onClick={() => void handleUpdatePhone(lead, { status: 'contacted' })}
                        className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 disabled:opacity-40"
                      >
                        Contacted
                      </button>
                      {lead.sourceUrl && (
                        <a href={lead.sourceUrl} target="_blank" rel="noreferrer" className="text-slate-400 hover:text-[#204887]" title="Open post">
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

      {/* TAB 3: DAILY REPORTS */}
      {activeTab === 'reports' && (
        <section className="grid gap-4 lg:grid-cols-12">
          <div className="ap-card overflow-hidden lg:col-span-4">
            <div className="border-b border-slate-100 px-5 py-3 text-xs font-bold text-slate-800">
              Run History
            </div>
            {summary?.reports.length ? (
              <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
                {summary.reports.map((report) => {
                  const active = selectedReport?.id === report.id;
                  return (
                    <button
                      key={report.id}
                      type="button"
                      onClick={() => setSelectedReportId(report.id)}
                      className={`w-full px-5 py-3.5 text-left transition-colors ${active ? 'bg-[#eef4ff]' : 'hover:bg-slate-50'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">{formatFullDate(report.runDate)}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(report.phase)}`}>
                          {prettyStatus(report.phase)}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {report.appliedCount} applied · {report.failedCount} failed · {report.phoneLeadsSaved} phone
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-10 text-center text-xs text-slate-500">
                No reports yet. Click <strong>Run Now</strong> to generate your first report.
              </div>
            )}
          </div>

          <div className="ap-card space-y-4 p-5 lg:col-span-8">
            {!selectedReport ? (
              <div className="py-12 text-center text-xs text-slate-500">Select a report on the left.</div>
            ) : (
              <>
                <div className="space-y-1.5 border-b border-slate-100 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900">Report · {formatFullDate(selectedReport.runDate)}</h2>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(selectedReport.phase)}`}>
                      {prettyStatus(selectedReport.phase)}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {prettyStatus(selectedReport.triggerType)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{selectedReport.summary}</p>
                </div>

                {selectedReport.gateNotes.length > 0 && (
                  <div className="rounded-xl bg-amber-50 p-3.5 text-xs text-amber-900 ring-1 ring-amber-200">
                    <div className="font-bold">Action Needed</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px]">
                      {selectedReport.gateNotes.map((n, i) => <li key={i}>{n}</li>)}
                    </ul>
                  </div>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/30 p-4">
                    <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4" /> Applied ({selectedReport.appliedCompanies.length})
                    </div>
                    <div className="max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.appliedCompanies.length === 0 ? (
                        <p className="text-[11px] text-slate-500">None sent in this run.</p>
                      ) : (
                        selectedReport.appliedCompanies.map((c, i) => (
                          <div key={i} className="rounded-xl bg-white p-3 text-[11px] ring-1 ring-emerald-200/60">
                            <div className="font-bold text-slate-900">{c.company}</div>
                            <div className="text-slate-600">{c.role || 'Role'} · {c.email}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-amber-200/80 bg-amber-50/30 p-4">
                    <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-amber-900">
                      <XCircle className="h-4 w-4" /> Not Applied ({selectedReport.notAppliedItems.length})
                    </div>
                    <div className="max-h-80 space-y-2 overflow-y-auto">
                      {selectedReport.notAppliedItems.length === 0 ? (
                        <p className="text-[11px] text-slate-500">Nothing skipped or failed.</p>
                      ) : (
                        selectedReport.notAppliedItems.map((it, i) => (
                          <div key={i} className="rounded-xl bg-white p-3 text-[11px] ring-1 ring-amber-200/60">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">{it.company}</span>
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${pillClasses(it.status)}`}>
                                {prettyStatus(it.status)}
                              </span>
                            </div>
                            <div className="text-slate-600">{it.email || it.phone}</div>
                            <div className="mt-0.5 text-[10px] text-slate-500">{it.reason}</div>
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

      {/* Clean Slide-Over Application Detail Drawer */}
      <ApplicationDetailDrawer
        entry={drawerEntry}
        timeZone={tz}
        onClose={() => setDrawerEntry(null)}
      />
    </div>
  );
}
