import {
  AlertTriangle,
  Bot,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileBarChart2,
  FileText,
  Globe,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type {
  AutomationRunReport,
  CandidateProfile,
  DashboardApplicationEntry,
  DashboardDateBucket,
  DashboardSummaryResponse,
  PhoneLeadStatus,
  PhoneOutreachLead,
  PlatformName,
  PlatformSummary,
} from '../types';

type DashboardTab = 'dates' | 'reports' | 'phones';
type DateDetailFilter = 'all' | 'email' | 'portal' | 'applied' | 'replied' | 'bounced' | 'queued' | 'failed';

const COMMON_TIMEZONES = [
  { value: 'Asia/Kolkata', label: 'India (IST · Asia/Kolkata)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Asia/Dubai', label: 'Dubai (GST · Asia/Dubai)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT · Asia/Singapore)' },
  { value: 'Europe/London', label: 'London (UK · Europe/London)' },
  { value: 'America/New_York', label: 'New York (ET · America/New_York)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (PT · America/Los_Angeles)' },
];

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12:00 AM';
  if (h < 12) return `${h}:00 AM`;
  if (h === 12) return '12:00 PM';
  return `${h - 12}:00 PM`;
}

function formatShortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  });
}

function formatFullDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTimestamp(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return d.toLocaleString();
  }
}

function formatWhatsAppHref(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `https://wa.me/91${digits}`;
  }
  return `https://wa.me/${digits}`;
}

function statusPillClasses(status: string): string {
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
    case 'paused':
    case 'phone_only':
      return 'bg-amber-50 text-amber-800 ring-amber-200/80';
    case 'failed':
      return 'bg-rose-50 text-rose-700 ring-rose-200/80';
    default:
      return 'bg-slate-100 text-slate-600 ring-slate-200/80';
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'deferred_cap':
      return 'Cap Deferred';
    case 'low_match':
      return 'Low Match';
    case 'phone_only':
      return 'Phone Only';
    case 'manual_full':
      return 'Manual Full Run';
    case 'manual_scan':
      return 'Manual Scan';
    case 'manual_apply':
      return 'Manual Apply';
    default:
      return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function matchBadgeClasses(score: number): string {
  if (score >= 70) return 'bg-emerald-50 text-emerald-700 ring-emerald-200/80';
  if (score >= 45) return 'bg-amber-50 text-amber-800 ring-amber-200/80';
  return 'bg-slate-100 text-slate-600 ring-slate-200/80';
}

function sourceTypeLabel(sourceType: string): string {
  switch (sourceType) {
    case 'linkedin_post':
      return 'LinkedIn Post';
    case 'page_scan':
      return 'Page Scan';
    case 'portal_apply':
      return 'Portal Apply';
    case 'paste':
      return 'Pasted Post';
    case 'csv':
      return 'CSV Import';
    case 'manual':
      return 'Manual';
    default:
      return sourceType;
  }
}

interface DashboardPageProps {
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  onNavigateOutreach: () => void;
  onNavigateProfile: () => void;
  onNavigatePlatform: (platform: PlatformName) => void;
}

export function DashboardPage({
  platforms,
  profile,
  onNavigateOutreach,
  onNavigateProfile,
  onNavigatePlatform,
}: DashboardPageProps) {
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>('dates');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<DateDetailFilter>('all');
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Automation config form state
  const [showConfigEditor, setShowConfigEditor] = useState(false);
  const [automationEnabled, setAutomationEnabled] = useState(false);
  const [automationTimezone, setAutomationTimezone] = useState('Asia/Kolkata');
  const [scanStartHour, setScanStartHour] = useState(4);
  const [scanEndHour, setScanEndHour] = useState(7);
  const [automationPlatforms, setAutomationPlatforms] = useState<PlatformName[]>(['linkedin']);
  const [keywordsText, setKeywordsText] = useState('');
  const [maxScrolls, setMaxScrolls] = useState(3);
  const [dailyLimit, setDailyLimit] = useState(20);
  const [minDelaySeconds, setMinDelaySeconds] = useState(15);
  const [attachResume, setAttachResume] = useState(true);
  const [useLlmPersonalize, setUseLlmPersonalize] = useState(true);
  const [digestEmailEnabled, setDigestEmailEnabled] = useState(false);
  const [digestRecipientEmail, setDigestRecipientEmail] = useState('');
  const [imapSyncEnabled, setImapSyncEnabled] = useState(false);
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState(993);
  const [minMatchScore, setMinMatchScore] = useState(0);
  const [syncingReplies, setSyncingReplies] = useState(false);
  const [testingDigest, setTestingDigest] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [runningAction, setRunningAction] = useState<'scan' | 'apply' | 'full' | null>(null);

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
  const [manualNotes, setManualNotes] = useState('');
  const [busyPhoneId, setBusyPhoneId] = useState<string | null>(null);
  const [phoneNoteDrafts, setPhoneNoteDrafts] = useState<Record<string, string>>({});

  const hydrateAutomation = useCallback((auto: DashboardSummaryResponse['automation']) => {
    setAutomationEnabled(auto.automationEnabled);
    setAutomationTimezone(auto.automationTimezone || 'Asia/Kolkata');
    setScanStartHour(auto.scanStartHour);
    setScanEndHour(auto.scanEndHour);
    setAutomationPlatforms(auto.automationPlatforms.length > 0 ? auto.automationPlatforms : ['linkedin']);
    setKeywordsText(auto.automationKeywords.join(', '));
    setMaxScrolls(auto.automationMaxScrolls);
    setDailyLimit(auto.dailyLimit);
    setMinDelaySeconds(auto.minDelaySeconds);
    setAttachResume(auto.attachResume);
    setUseLlmPersonalize(auto.useLlmPersonalize);
    setDigestEmailEnabled(auto.digestEmailEnabled);
    setDigestRecipientEmail(auto.digestRecipientEmail);
    setImapSyncEnabled(auto.imapSyncEnabled);
    setImapHost(auto.imapHost);
    setImapPort(auto.imapPort || 993);
    setMinMatchScore(auto.minMatchScore || 0);
  }, []);

  const loadSummary = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (opts.silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await api.dashboardGetSummary();
        setSummary(res);
        hydrateAutomation(res.automation);
        setSelectedDate((prev) =>
          prev && res.byDate.some((b) => b.date === prev) ? prev : (res.byDate[0]?.date ?? ''),
        );
        setSelectedReportId((prev) =>
          prev && res.reports.some((r) => r.id === prev) ? prev : (res.reports[0]?.id ?? null),
        );
        const notesMap: Record<string, string> = {};
        for (const lead of res.phoneLeads) notesMap[lead.id] = lead.notes;
        setPhoneNoteDrafts(notesMap);
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to load dashboard.',
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [hydrateAutomation],
  );

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      setNotice({ kind: 'warning', text: 'Clipboard access blocked — please copy manually.' });
    }
  };

  const buildKeywordsArray = (): string[] =>
    keywordsText
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

  const persistAutomationConfig = async (enabledOverride?: boolean) => {
    const nextEnabled = enabledOverride !== undefined ? enabledOverride : automationEnabled;
    setSavingConfig(true);
    setNotice(null);
    try {
      const res = await api.automationSaveConfig({
        automationEnabled: nextEnabled,
        automationTimezone,
        scanStartHour: Number(scanStartHour),
        scanEndHour: Number(scanEndHour),
        automationPlatforms: automationPlatforms.length > 0 ? automationPlatforms : ['linkedin'],
        automationKeywords: buildKeywordsArray(),
        automationMaxScrolls: Number(maxScrolls),
        dailyLimit: Number(dailyLimit),
        minDelaySeconds: Number(minDelaySeconds),
        attachResume,
        useLlmPersonalize,
        digestEmailEnabled,
        digestRecipientEmail,
        imapSyncEnabled,
        imapHost,
        imapPort: Number(imapPort) || 993,
        imapSecure: true,
        minMatchScore: Math.max(0, Math.min(100, Number(minMatchScore) || 0)),
      });
      hydrateAutomation(res.automation);
      setSummary((prev) => (prev ? { ...prev, automation: res.automation } : prev));
      setNotice({
        kind: nextEnabled ? 'success' : 'warning',
        text: nextEnabled
          ? `Daily automation enabled: scans ${formatHourLabel(res.automation.scanStartHour)}–${formatHourLabel(res.automation.scanEndHour)} (${res.automation.automationTimezone}), then auto-applies after ${formatHourLabel(res.automation.scanEndHour)}.`
          : 'Daily background automation turned OFF. Nothing will run automatically.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save automation settings.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTogglePlatform = (platformId: PlatformName) => {
    setAutomationPlatforms((prev) => {
      if (prev.includes(platformId)) {
        return prev.length > 1 ? prev.filter((p) => p !== platformId) : prev;
      }
      return [...prev, platformId];
    });
  };

  const handleSyncReplies = async () => {
    setSyncingReplies(true);
    setNotice(null);
    try {
      const res = await api.outreachSyncReplies();
      setNotice({ kind: res.ok ? 'success' : 'warning', text: res.message });
      await loadSummary({ silent: true });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'IMAP reply sync failed.',
      });
    } finally {
      setSyncingReplies(false);
    }
  };

  const handleTestDigest = async () => {
    setTestingDigest(true);
    setNotice(null);
    try {
      const res = await api.outreachTestDigest();
      setNotice({ kind: res.sent ? 'success' : 'warning', text: res.message });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not send test digest.',
      });
    } finally {
      setTestingDigest(false);
    }
  };

  const handleRunAutomation = async (action: 'scan' | 'apply' | 'full') => {
    setRunningAction(action);
    setNotice(null);
    try {
      const res = await api.automationRun({ action });
      setSummary(res.summary);
      hydrateAutomation(res.summary.automation);
      if (res.report) {
        setSelectedReportId(res.report.id);
        setActiveTab('reports');
      }
      if (res.summary.byDate.length > 0) {
        setSelectedDate(res.summary.byDate[0]!.date);
      }
      setNotice({
        kind: res.report?.phase === 'paused' ? 'warning' : 'success',
        text: res.report?.summary || `Completed ${action} run.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Failed to run ${action}.`,
      });
    } finally {
      setRunningAction(null);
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
        notes: manualNotes,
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
      setPhoneNoteDrafts((prev) => ({ ...prev, [res.lead.id]: res.lead.notes }));
      setManualPhone('');
      setManualContactName('');
      setManualCompany('');
      setManualRole('');
      setManualLocation('');
      setManualSnippet('');
      setManualNotes('');
      setShowManualPhoneForm(false);
      setNotice({ kind: 'success', text: `Saved phone lead ${res.lead.phoneNumber}.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save phone lead.',
      });
    } finally {
      setBusyPhoneId(null);
    }
  };

  const handleUpdatePhoneLead = async (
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
      setPhoneNoteDrafts((prev) => ({ ...prev, [lead.id]: res.lead.notes }));
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update phone lead.',
      });
    } finally {
      setBusyPhoneId(null);
    }
  };

  const handleDeletePhoneLead = async (id: string) => {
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
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not delete phone lead.',
      });
    } finally {
      setBusyPhoneId(null);
    }
  };

  const chartBuckets = useMemo(() => {
    const list = summary?.byDate ?? [];
    return [...list].slice(0, 14).reverse();
  }, [summary?.byDate]);

  const maxBarValue = useMemo(() => {
    let max = 1;
    for (const b of chartBuckets) {
      const total = Math.max(b.totalApplied, b.emailSent + b.portalApplied + b.emailFailed);
      if (total > max) max = total;
    }
    return max;
  }, [chartBuckets]);

  const activeDateBucket: DashboardDateBucket | null = useMemo(() => {
    if (!summary?.byDate.length) return null;
    return summary.byDate.find((b) => b.date === selectedDate) ?? summary.byDate[0] ?? null;
  }, [summary?.byDate, selectedDate]);

  const filteredDateApps = useMemo(() => {
    const apps = activeDateBucket?.applications ?? [];
    switch (dateFilter) {
      case 'email':
        return apps.filter((a) => a.channel === 'email');
      case 'portal':
        return apps.filter((a) => a.channel === 'portal');
      case 'applied':
        return apps.filter((a) => a.status === 'sent' || a.status === 'applied');
      case 'replied':
        return apps.filter((a) => a.replyStatus === 'replied');
      case 'bounced':
        return apps.filter((a) => a.replyStatus === 'bounced');
      case 'queued':
        return apps.filter(
          (a) => a.status === 'draft' || a.status === 'approved' || a.status === 'sending',
        );
      case 'failed':
        return apps.filter((a) => a.status === 'failed' || a.status === 'skipped');
      default:
        return apps;
    }
  }, [activeDateBucket, dateFilter]);

  const selectedReport: AutomationRunReport | null = useMemo(() => {
    if (!summary?.reports.length) return null;
    return summary.reports.find((r) => r.id === selectedReportId) ?? summary.reports[0] ?? null;
  }, [summary?.reports, selectedReportId]);

  const filteredPhoneLeads = useMemo(() => {
    const list = summary?.phoneLeads ?? [];
    const q = phoneSearch.trim().toLowerCase();
    return list.filter((lead) => {
      if (phoneFilter !== 'all' && lead.status !== phoneFilter) return false;
      if (!q) return true;
      return [
        lead.company,
        lead.role,
        lead.location,
        lead.contactName,
        lead.phoneNumber,
        lead.sourceSnippet,
        lead.notes,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [summary?.phoneLeads, phoneFilter, phoneSearch]);

  if (loading && !summary) {
    return (
      <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 sm:px-6">
        <div className="ap-card h-32 animate-pulse bg-white/80 p-6" />
        <div className="grid gap-3 sm:grid-cols-5">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="ap-card h-24 animate-pulse bg-white/80 p-4" />
          ))}
        </div>
        <div className="ap-card h-80 animate-pulse bg-white/80 p-6" />
      </div>
    );
  }

  const auto = summary?.automation;
  const kpis = summary?.kpis;
  const linkedInSessionSaved = auto?.savedSessionPlatforms.includes('linkedin') ?? false;
  const capPct =
    kpis && kpis.dailyLimit > 0
      ? Math.min(100, Math.round((kpis.sentToday / kpis.dailyLimit) * 100))
      : 0;
  const localClockText = auto
    ? `${auto.localDateKey} · ${String(auto.localHour).padStart(2, '0')}:${String(auto.localMinute).padStart(2, '0')} (${auto.automationTimezone})`
    : '';

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 sm:px-6">
      {/* Hero Header */}
      <section className="ap-card relative overflow-hidden p-6">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-gradient-to-br from-[#204887]/10 via-sky-200/20 to-transparent blur-2xl" />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef4ff] px-3 py-1 text-[11px] font-semibold text-[#204887]">
                <FileBarChart2 className="h-3.5 w-3.5" />
                <span>Application Intelligence Dashboard</span>
              </span>
              {localClockText && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                  <Clock className="h-3 w-3" />
                  <span className="tabular-nums">{localClockText}</span>
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Date-wise applications, daily automation &amp; phone leads
            </h1>
            <p className="max-w-2xl text-xs text-slate-600 sm:text-sm">
              Click any date to inspect every company, email, role, location &amp; message sent. Turn on the daily schedule to scan hiring posts from {formatHourLabel(auto?.scanStartHour ?? 4)} to {formatHourLabel(auto?.scanEndHour ?? 7)}, auto-apply afterwards, generate reports &amp; capture phone-only numbers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            <button
              type="button"
              onClick={() => void loadSummary({ silent: true })}
              disabled={refreshing}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onNavigateOutreach}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#eef4ff] px-3.5 py-2 text-xs font-semibold text-[#204887] hover:bg-[#dde8ff]"
            >
              <Mail className="h-3.5 w-3.5" />
              <span>Email Outreach</span>
            </button>
          </div>
        </div>
      </section>

      {/* Notice Banner */}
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
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] font-semibold opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="ap-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Total Applied</span>
            <Briefcase className="h-4 w-4 text-[#204887]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              {kpis?.totalApplied ?? 0}
            </span>
            <span className="text-[11px] text-slate-500">
              {kpis?.avgMatchScore ? `${kpis.avgMatchScore}% avg fit` : kpis?.emailQueued ? `+${kpis.emailQueued} queued` : 'all-time'}
            </span>
          </div>
        </div>

        <div className="ap-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Emails Sent</span>
            <Mail className="h-4 w-4 text-[#204887]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-[#204887] tabular-nums">
              {kpis?.emailSent ?? 0}
            </span>
            <span className="text-[11px] text-rose-600">
              {kpis?.emailFailed ? `${kpis.emailFailed} failed` : 'direct SMTP'}
            </span>
          </div>
        </div>

        <div className="ap-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Replies / Bounces</span>
            <MessageCircle className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-emerald-700 tabular-nums">
              {kpis?.repliedCount ?? 0}
            </span>
            <span className="text-[11px] text-rose-600 tabular-nums">
              {kpis?.bouncedCount ?? 0} bounced
            </span>
          </div>
        </div>

        <div className="ap-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Portal Applied</span>
            <Globe className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-emerald-700 tabular-nums">
              {kpis?.portalApplied ?? 0}
            </span>
            <span className="text-[11px] text-slate-500">14 job boards</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('phones')}
          className="ap-card flex flex-col justify-between p-4 text-left transition-shadow hover:shadow-md"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Phone-Only Leads</span>
            <Phone className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-amber-700 tabular-nums">
              {kpis?.phoneLeadsCount ?? 0}
            </span>
            <span className="text-[11px] font-medium text-amber-600">
              {kpis?.phoneLeadsNew ?? 0} new to message
            </span>
          </div>
        </button>

        <div className="ap-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Sent Today / Cap</span>
            <Send className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {kpis?.sentToday ?? 0}
              </span>
              <span className="text-xs font-medium text-slate-400 tabular-nums">
                / {kpis?.dailyLimit ?? 20}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  capPct >= 100 ? 'bg-amber-500' : 'bg-[#204887]'
                }`}
                style={{ width: `${capPct}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Automated 4 AM–7 AM → Auto-Apply Scheduler Card */}
      {auto && (
        <section className="ap-card space-y-4 p-5 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                  automationEnabled
                    ? 'bg-emerald-600 text-white shadow-[0_6px_16px_-4px_rgba(5,150,105,0.5)]'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <Bot className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                    Automated Daily Schedule ({formatHourLabel(auto.scanStartHour)}–{formatHourLabel(auto.scanEndHour)} Scan → Auto-Apply)
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ring-1 ${
                      automationEnabled
                        ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                        : 'bg-slate-100 text-slate-600 ring-slate-200'
                    }`}
                  >
                    {automationEnabled ? 'ON · Runs Signed Out' : 'OFF · Manual Only'}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ring-1 ${statusPillClasses(
                      auto.isRunningNow ? 'scanning' : auto.automationPhase,
                    )}`}
                  >
                    {auto.isRunningNow ? 'Running Now' : statusLabel(auto.automationPhase)}
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  {auto.automationStatusMessage ||
                    `Finds hiring posts matching your profile from ${formatHourLabel(auto.scanStartHour)} to ${formatHourLabel(auto.scanEndHour)}, then sends queued applications with your resume after ${formatHourLabel(auto.scanEndHour)} and generates a report.`}
                </p>
              </div>
            </div>

            {/* Enable / Disable Toggle + Configure Button */}
            <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0">
              <button
                type="button"
                role="switch"
                aria-checked={automationEnabled}
                aria-label="Toggle automated daily schedule"
                disabled={savingConfig}
                onClick={() => {
                  const next = !automationEnabled;
                  setAutomationEnabled(next);
                  void persistAutomationConfig(next);
                }}
                className={`ap-press inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-xs font-bold shadow-xs ring-1 transition-colors ${
                  automationEnabled
                    ? 'bg-emerald-600 text-white ring-emerald-700/20 hover:bg-emerald-700'
                    : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                <span
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    automationEnabled ? 'bg-white/25' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                      automationEnabled ? 'translate-x-[18px]' : 'translate-x-1'
                    }`}
                  />
                </span>
                <span>{automationEnabled ? 'Auto-Run Enabled' : 'Enable Auto-Run'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowConfigEditor((v) => !v)}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200/70"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>Configure</span>
                {showConfigEditor ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {/* Readiness Pills + Quick Actions */}
          <div className="flex flex-col gap-3 border-t border-slate-100 pt-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={onNavigateOutreach}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ring-1 ${
                  auto.smtpConfigured
                    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200/70'
                    : 'bg-amber-50 text-amber-800 ring-amber-200'
                }`}
              >
                {auto.smtpConfigured ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                <span>SMTP {auto.smtpConfigured ? 'Connected' : 'Setup Needed'}</span>
              </button>

              <button
                type="button"
                onClick={onNavigateProfile}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ring-1 ${
                  auto.hasResume
                    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200/70'
                    : 'bg-amber-50 text-amber-800 ring-amber-200'
                }`}
              >
                <FileText className="h-3 w-3" />
                <span>{auto.hasResume ? auto.resumeFilename : 'Upload Resume'}</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigatePlatform('linkedin')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ring-1 ${
                  linkedInSessionSaved
                    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200/70'
                    : 'bg-amber-50 text-amber-800 ring-amber-200'
                }`}
              >
                <ShieldCheck className="h-3 w-3" />
                <span>LinkedIn Cookies {linkedInSessionSaved ? 'Saved' : 'Sign In First'}</span>
              </button>

              <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2.5 py-1 font-medium text-slate-600 ring-1 ring-slate-200/70">
                <span>Last Scan: {auto.lastScanDate || 'Never'}</span>
                <span className="opacity-40">·</span>
                <span>Last Apply: {auto.lastApplyDate || 'Never'}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncingReplies}
                onClick={() => void handleSyncReplies()}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                {syncingReplies ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span>Sync Replies</span>
              </button>
              <button
                type="button"
                disabled={testingDigest}
                onClick={() => void handleTestDigest()}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                {testingDigest ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Mail className="h-3.5 w-3.5 text-[#204887]" />
                )}
                <span>Test Digest</span>
              </button>
              <button
                type="button"
                disabled={runningAction !== null}
                onClick={() => void handleRunAutomation('scan')}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                {runningAction === 'scan' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )}
                <span>Scan Only</span>
              </button>
              <button
                type="button"
                disabled={runningAction !== null}
                onClick={() => void handleRunAutomation('apply')}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                {runningAction === 'apply' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>Apply Queued</span>
              </button>
              <button
                type="button"
                disabled={runningAction !== null}
                onClick={() => void handleRunAutomation('full')}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#193b70] disabled:opacity-50"
              >
                {runningAction === 'full' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>Run Full Cycle Now</span>
              </button>
            </div>
          </div>

          <p className="rounded-xl bg-[#f5f8ff] px-3.5 py-2 text-[11px] text-slate-600">
            <strong>How background mode works:</strong> While enabled, the backend scheduler runs even when you log out of the web UI (keep the API server running and save your portal cookies in Agent Studio first). Any login/CAPTCHA gate pauses safely without bypassing and is recorded in the Daily Run Report.
          </p>

          {/* Expandable Schedule Config Editor */}
          {showConfigEditor && (
            <div className="space-y-4 rounded-2xl bg-slate-50/80 p-4 ring-1 ring-slate-200/70">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Timezone
                  </label>
                  <select
                    value={automationTimezone}
                    onChange={(e) => setAutomationTimezone(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  >
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Scan Start Hour
                  </label>
                  <select
                    value={scanStartHour}
                    onChange={(e) => setScanStartHour(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {formatHourLabel(h)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Scan End / Auto-Apply Start
                  </label>
                  <select
                    value={scanEndHour}
                    onChange={(e) => setScanEndHour(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {formatHourLabel(h)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Daily Cap
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={dailyLimit}
                      onChange={(e) => setDailyLimit(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Delay (s)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={300}
                      value={minDelaySeconds}
                      onChange={(e) => setMinDelaySeconds(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-3 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Search Keywords (comma-separated — defaults to your Profile roles)
                  </label>
                  <input
                    type="text"
                    value={keywordsText}
                    onChange={(e) => setKeywordsText(e.target.value)}
                    placeholder={
                      profile.preferredRoles?.length
                        ? `Defaults to: ${profile.preferredRoles.slice(0, 2).map((r) => `hiring ${r} email`).join(', ')}`
                        : 'e.g. hiring react developer email, hiring nodejs engineer'
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Scroll Passes per Keyword (0–6)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={maxScrolls}
                    onChange={(e) => setMaxScrolls(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-slate-700">
                  Platforms to Scan
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {platforms.map((p) => {
                    const selected = automationPlatforms.includes(p.platform);
                    return (
                      <button
                        key={p.platform}
                        type="button"
                        onClick={() => handleTogglePlatform(p.platform)}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold ring-1 transition-colors ${
                          selected
                            ? 'bg-[#204887] text-white ring-[#204887]'
                            : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {p.meta.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 border-t border-slate-200/70 pt-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Digest Recipient (optional)
                  </label>
                  <input
                    type="email"
                    value={digestRecipientEmail}
                    onChange={(e) => setDigestRecipientEmail(e.target.value)}
                    placeholder="Defaults to your SMTP email"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    IMAP Host (Replies &amp; Bounces)
                  </label>
                  <input
                    type="text"
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    placeholder="imap.gmail.com"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    IMAP Port
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={imapPort}
                    onChange={(e) => setImapPort(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Min Match Score Gate (0–100%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={minMatchScore}
                    onChange={(e) => setMinMatchScore(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={attachResume}
                      onChange={(e) => setAttachResume(e.target.checked)}
                      className="rounded border-slate-300 text-[#204887]"
                    />
                    <span>Attach Resume PDF</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={useLlmPersonalize}
                      onChange={(e) => setUseLlmPersonalize(e.target.checked)}
                      className="rounded border-slate-300 text-[#204887]"
                    />
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="h-3 w-3 text-[#204887]" />
                      Personalize with AI
                    </span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={digestEmailEnabled}
                      onChange={(e) => setDigestEmailEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-[#204887]"
                    />
                    <span>Morning Digest &amp; Gate Alerts</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={imapSyncEnabled}
                      onChange={(e) => setImapSyncEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-[#204887]"
                    />
                    <span>Auto-Sync Replies (IMAP)</span>
                  </label>
                </div>

                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={() => void persistAutomationConfig()}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white hover:bg-[#193b70] disabled:opacity-50"
                >
                  {savingConfig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  <span>Save Automation Config</span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Main Section Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          {
            id: 'dates' as const,
            label: 'Date-wise Applications',
            icon: Calendar,
            count: summary?.byDate.length ?? 0,
          },
          {
            id: 'reports' as const,
            label: 'Daily Run Reports',
            icon: FileBarChart2,
            count: summary?.reports.length ?? 0,
          },
          {
            id: 'phones' as const,
            label: 'Phone-Only Leads',
            icon: Phone,
            count: summary?.phoneLeads.length ?? 0,
          },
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
                  ? 'bg-[#204887] text-white ring-[#204887] shadow-[0_6px_16px_-6px_rgba(32,72,135,0.5)]'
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

      {/* TAB 1: DATE-WISE APPLICATIONS */}
      {activeTab === 'dates' && (
        <section className="space-y-5">
          {/* Interactive Stacked Date Bar Chart */}
          <div className="ap-card p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Daily Activity Trend</h2>
                <p className="text-[11px] text-slate-500">
                  Click any bar or row below to inspect every application sent on that date.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#204887]" />
                  Email Sent
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                  Portal Applied
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-400" />
                  Failed
                </span>
              </div>
            </div>

            {chartBuckets.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl bg-slate-50/70 py-10 text-center">
                <Calendar className="h-8 w-8 text-slate-300" />
                <p className="mt-2 text-xs font-semibold text-slate-700">No dated activity yet</p>
                <p className="mt-1 max-w-sm text-[11px] text-slate-500">
                  Send outreach emails, apply via Agent Studio, or run a scan cycle to populate your date-wise chart.
                </p>
              </div>
            ) : (
              <div className="flex items-end gap-2 overflow-x-auto pb-2 pt-4">
                {chartBuckets.map((bucket) => {
                  const emailH = Math.round((bucket.emailSent / maxBarValue) * 124);
                  const portalH = Math.round((bucket.portalApplied / maxBarValue) * 124);
                  const failH = Math.round((bucket.emailFailed / maxBarValue) * 124);
                  const isSelected = activeDateBucket?.date === bucket.date;
                  return (
                    <button
                      key={bucket.date}
                      type="button"
                      onClick={() => setSelectedDate(bucket.date)}
                      title={`${bucket.date}: ${bucket.emailSent} email sent, ${bucket.portalApplied} portal applied, ${bucket.emailFailed} failed, ${bucket.phoneLeadsSaved} phone leads`}
                      className={`group flex min-w-[54px] flex-1 flex-col items-center gap-1.5 rounded-2xl p-2 transition-colors ${
                        isSelected ? 'bg-[#eef4ff] ring-1 ring-[#204887]/30' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-[11px] font-bold text-slate-700 tabular-nums">
                        {bucket.totalApplied}
                      </span>
                      <div className="flex h-[132px] w-full max-w-[34px] flex-col justify-end overflow-hidden rounded-t-lg bg-slate-100/80">
                        {bucket.emailFailed > 0 && (
                          <div
                            className="w-full bg-rose-400 transition-all duration-300"
                            style={{ height: `${Math.max(4, failH)}px` }}
                          />
                        )}
                        {bucket.portalApplied > 0 && (
                          <div
                            className="w-full bg-emerald-500 transition-all duration-300"
                            style={{ height: `${Math.max(4, portalH)}px` }}
                          />
                        )}
                        {bucket.emailSent > 0 && (
                          <div
                            className="w-full bg-[#204887] transition-all duration-300"
                            style={{ height: `${Math.max(4, emailH)}px` }}
                          />
                        )}
                      </div>
                      <span
                        className={`whitespace-nowrap text-[10px] font-semibold ${
                          isSelected ? 'text-[#204887]' : 'text-slate-500'
                        }`}
                      >
                        {formatShortDate(bucket.date)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Two-Column Date List + Selected Date Full Details */}
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left: Clickable Date Counts List */}
            <div className="ap-card overflow-hidden lg:col-span-4">
              <div className="border-b border-slate-100 px-5 py-3.5">
                <h3 className="text-sm font-bold text-slate-900">Dates Summary</h3>
                <p className="text-[11px] text-slate-500">
                  Grouped in {auto?.automationTimezone || 'Asia/Kolkata'}
                </p>
              </div>
              {summary?.byDate.length ? (
                <div className="max-h-[600px] divide-y divide-slate-100 overflow-y-auto">
                  {summary.byDate.map((bucket) => {
                    const isSelected = activeDateBucket?.date === bucket.date;
                    return (
                      <button
                        key={bucket.date}
                        type="button"
                        onClick={() => setSelectedDate(bucket.date)}
                        className={`flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors ${
                          isSelected ? 'bg-[#eef4ff]/90' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-bold ${
                              isSelected ? 'text-[#204887]' : 'text-slate-900'
                            }`}
                          >
                            {formatFullDate(bucket.date)}
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                            <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[#204887]">
                              {bucket.emailSent} email
                            </span>
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
                              {bucket.portalApplied} portal
                            </span>
                            {bucket.emailQueued > 0 && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">
                                {bucket.emailQueued} queued
                              </span>
                            )}
                            {bucket.emailFailed > 0 && (
                              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">
                                {bucket.emailFailed} failed
                              </span>
                            )}
                            {bucket.phoneLeadsSaved > 0 && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                                {bucket.phoneLeadsSaved} phone
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end">
                          <span
                            className={`text-lg font-bold tabular-nums ${
                              isSelected ? 'text-[#204887]' : 'text-slate-900'
                            }`}
                          >
                            {bucket.totalApplied}
                          </span>
                          <span className="text-[10px] text-slate-400">applied</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-slate-500">
                  No applications recorded yet.
                </div>
              )}
            </div>

            {/* Right: Full Application Details for Selected Date */}
            <div className="ap-card flex flex-col overflow-hidden lg:col-span-8">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {activeDateBucket
                      ? `Applications on ${formatFullDate(activeDateBucket.date)}`
                      : 'Select a date'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {activeDateBucket
                      ? `${activeDateBucket.totalApplied} applied · ${activeDateBucket.applications.length} total record(s) · ${activeDateBucket.phoneLeadsSaved} phone-only lead(s) saved`
                      : 'Choose any date on the left or chart to inspect full details.'}
                  </p>
                </div>

                {activeDateBucket && (
                  <div className="flex flex-wrap gap-1">
                    {(['all', 'email', 'portal', 'applied', 'replied', 'bounced', 'queued', 'failed'] as const).map(
                      (f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setDateFilter(f)}
                          className={`rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize transition-colors ${
                            dateFilter === f
                              ? 'bg-[#204887] text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          {f}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </div>

              <div className="max-h-[600px] space-y-3 overflow-y-auto p-4 sm:p-5">
                {filteredDateApps.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 p-8 text-center text-xs text-slate-500">
                    No applications match this filter for the selected date.
                  </div>
                ) : (
                  filteredDateApps.map((app: DashboardApplicationEntry) => {
                    const expanded = expandedAppId === app.id;
                    const waHref = app.contactPhone ? formatWhatsAppHref(app.contactPhone) : '';
                    return (
                      <div
                        key={`${app.channel}-${app.id}`}
                        className="rounded-2xl border border-slate-200/80 bg-white p-4 transition-shadow hover:shadow-sm"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-sm font-bold text-slate-900">
                                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                                {app.company || 'Unknown Company'}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusPillClasses(
                                  app.status,
                                )}`}
                              >
                                {statusLabel(app.status)}
                              </span>
                              {app.matchScore > 0 && (
                                <span
                                  title={app.matchReasons?.join(' · ') || 'Profile match score'}
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 tabular-nums ${matchBadgeClasses(
                                    app.matchScore,
                                  )}`}
                                >
                                  {app.matchScore}% Match
                                </span>
                              )}
                              {app.replyStatus === 'replied' && (
                                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                  Replied
                                </span>
                              )}
                              {app.replyStatus === 'bounced' && (
                                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                  Bounced
                                </span>
                              )}
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                                {app.platform}
                              </span>
                              <span className="rounded-full bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200/60">
                                {sourceTypeLabel(app.sourceType)}
                              </span>
                            </div>

                            <div className="text-xs font-semibold text-slate-700">
                              {app.role || 'Role not specified'}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600">
                              {app.recipientEmail && (
                                <span className="inline-flex items-center gap-1">
                                  <Mail className="h-3 w-3 text-[#204887]" />
                                  <span className="font-medium text-slate-800">
                                    {app.recipientEmail}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void copyText(app.recipientEmail, `email-${app.id}`)}
                                    title="Copy email address"
                                    className="text-slate-400 hover:text-[#204887]"
                                  >
                                    {copiedKey === `email-${app.id}` ? (
                                      <Check className="h-3 w-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                  </button>
                                </span>
                              )}

                              {app.location && (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="h-3 w-3 text-slate-400" />
                                  <span>{app.location}</span>
                                </span>
                              )}

                              {app.contactPhone && (
                                <span className="inline-flex items-center gap-1.5">
                                  <Phone className="h-3 w-3 text-amber-600" />
                                  <span>{app.contactPhone}</span>
                                  <a
                                    href={`tel:${app.contactPhone}`}
                                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-200"
                                  >
                                    Call
                                  </a>
                                  {waHref && (
                                    <a
                                      href={waHref}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                                    >
                                      WhatsApp
                                    </a>
                                  )}
                                </span>
                              )}

                              {app.attachedResumeName && (
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <FileText className="h-3 w-3" />
                                  <span>{app.attachedResumeName}</span>
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                            <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                              {formatTimestamp(app.timestamp, auto?.automationTimezone || 'Asia/Kolkata')}
                            </span>
                            <div className="flex items-center gap-2">
                              {app.sourceUrl && (
                                <a
                                  href={app.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-200/70"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Source</span>
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => setExpandedAppId(expanded ? null : app.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-[#eef4ff] px-2.5 py-1 text-[10px] font-semibold text-[#204887] hover:bg-[#dce8ff]"
                              >
                                <span>{expanded ? 'Hide' : 'Details'}</span>
                                {expanded ? (
                                  <ChevronUp className="h-3 w-3" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>

                        {app.errorMessage && (
                          <div className="mt-2.5 rounded-xl bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700 ring-1 ring-rose-200/70">
                            {app.errorMessage}
                          </div>
                        )}

                        {expanded && (
                          <div className="mt-3 space-y-2 rounded-xl bg-slate-50 p-3.5 text-xs text-slate-700 ring-1 ring-slate-200/60">
                            {app.matchReasons && app.matchReasons.length > 0 && (
                              <div className="rounded-lg bg-white px-3 py-2 text-[11px] ring-1 ring-slate-200/60">
                                <span className="font-semibold text-slate-900">Match Reasons: </span>
                                {app.matchReasons.join(' · ')}
                              </div>
                            )}
                            {app.replySnippet && (
                              <div
                                className={`rounded-lg px-3 py-2 text-[11px] ring-1 ${
                                  app.replyStatus === 'bounced'
                                    ? 'bg-rose-50 text-rose-800 ring-rose-200'
                                    : 'bg-emerald-50 text-emerald-900 ring-emerald-200'
                                }`}
                              >
                                <span className="font-semibold">
                                  {app.replyStatus === 'bounced' ? 'Bounce Notice: ' : 'Recruiter Reply: '}
                                </span>
                                {app.replySnippet}
                              </div>
                            )}
                            {app.recipientName && (
                              <div>
                                <span className="font-semibold text-slate-900">Contact Name: </span>
                                {app.recipientName}
                              </div>
                            )}
                            {app.subject && (
                              <div>
                                <span className="font-semibold text-slate-900">Subject: </span>
                                {app.subject}
                              </div>
                            )}
                            {app.body && (
                              <div>
                                <div className="mb-1 font-semibold text-slate-900">
                                  {app.channel === 'email' ? 'Email Message Sent / Draft' : 'Description / Notes'}
                                </div>
                                <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white p-3 font-sans text-[11px] leading-relaxed text-slate-700 ring-1 ring-slate-200/60">
                                  {app.body}
                                </pre>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 2: DAILY RUN REPORTS */}
      {activeTab === 'reports' && (
        <section className="grid gap-5 lg:grid-cols-12">
          <div className="ap-card overflow-hidden lg:col-span-4">
            <div className="border-b border-slate-100 px-5 py-3.5">
              <h3 className="text-sm font-bold text-slate-900">Run History</h3>
              <p className="text-[11px] text-slate-500">
                Every scheduled 4–7 AM run &amp; manual cycle
              </p>
            </div>
            {summary?.reports.length ? (
              <div className="max-h-[620px] divide-y divide-slate-100 overflow-y-auto">
                {summary.reports.map((report) => {
                  const selected = selectedReport?.id === report.id;
                  return (
                    <button
                      key={report.id}
                      type="button"
                      onClick={() => setSelectedReportId(report.id)}
                      className={`w-full px-5 py-3.5 text-left transition-colors ${
                        selected ? 'bg-[#eef4ff]/90' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {formatFullDate(report.runDate)}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusPillClasses(
                            report.phase,
                          )}`}
                        >
                          {statusLabel(report.phase)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                          {statusLabel(report.triggerType)}
                        </span>
                        <span className="text-emerald-700">{report.appliedCount} applied</span>
                        <span className="text-rose-600">{report.failedCount} failed</span>
                        <span className="text-amber-700">{report.phoneLeadsSaved} phone</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-slate-500">
                No reports generated yet. Click <strong>Run Full Cycle Now</strong> above or enable the 4 AM–7 AM schedule.
              </div>
            )}
          </div>

          <div className="ap-card space-y-5 p-5 sm:p-6 lg:col-span-8">
            {!selectedReport ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <FileBarChart2 className="h-9 w-9 text-slate-300" />
                <p className="mt-2 text-xs font-semibold text-slate-700">
                  Select a report to view applied vs not-applied companies
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-2 border-b border-slate-100 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">
                        Report · {formatFullDate(selectedReport.runDate)}
                      </h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${statusPillClasses(
                          selectedReport.phase,
                        )}`}
                      >
                        {statusLabel(selectedReport.phase)}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {statusLabel(selectedReport.triggerType)}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      {formatTimestamp(
                        selectedReport.startedAt,
                        auto?.automationTimezone || 'Asia/Kolkata',
                      )}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700">{selectedReport.summary}</p>
                  <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                    <span className="rounded-full bg-slate-50 px-2.5 py-1 font-medium text-slate-600 ring-1 ring-slate-200/70">
                      Emails Found: <strong>{selectedReport.emailsFound}</strong>
                    </span>
                    <span className="rounded-full bg-slate-50 px-2.5 py-1 font-medium text-slate-600 ring-1 ring-slate-200/70">
                      New Drafts: <strong>{selectedReport.draftsAdded}</strong>
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700 ring-1 ring-emerald-200/70">
                      Applied: <strong>{selectedReport.appliedCount}</strong>
                    </span>
                    <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-800 ring-1 ring-amber-200/70">
                      Phone Saved: <strong>{selectedReport.phoneLeadsSaved}</strong>
                    </span>
                    {selectedReport.duplicatesSkipped > 0 && (
                      <span className="rounded-full bg-slate-50 px-2.5 py-1 font-medium text-slate-600 ring-1 ring-slate-200/70">
                        Duplicates Skipped: <strong>{selectedReport.duplicatesSkipped}</strong>
                      </span>
                    )}
                    {selectedReport.dailyCapHit && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 font-bold text-amber-900">
                        Daily Cap Hit
                      </span>
                    )}
                  </div>
                  {selectedReport.scanKeywords.length > 0 && (
                    <div className="text-[11px] text-slate-500">
                      <strong>Keywords:</strong> {selectedReport.scanKeywords.join(', ')}
                    </div>
                  )}
                </div>

                {selectedReport.gateNotes.length > 0 && (
                  <div className="space-y-1.5 rounded-2xl bg-amber-50 p-4 text-xs text-amber-900 ring-1 ring-amber-200">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>Portal / Setup Notices</span>
                    </div>
                    <ul className="list-disc space-y-1 pl-5 text-[11px]">
                      {selectedReport.gateNotes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  {/* Applied Companies */}
                  <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/30 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h4 className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Applied Companies ({selectedReport.appliedCompanies.length})</span>
                      </h4>
                    </div>
                    {selectedReport.appliedCompanies.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        No emails were sent in this run.
                      </p>
                    ) : (
                      <div className="max-h-96 space-y-2.5 overflow-y-auto">
                        {selectedReport.appliedCompanies.map((c, idx) => (
                          <div
                            key={`${c.email}-${idx}`}
                            className="rounded-xl bg-white p-3 text-[11px] shadow-2xs ring-1 ring-emerald-200/60"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-bold text-slate-900">{c.company}</span>
                              <span className="uppercase text-[10px] font-semibold text-emerald-700">
                                {c.platform}
                              </span>
                            </div>
                            {c.role && <div className="text-slate-700">{c.role}</div>}
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-slate-500">
                              <span>{c.email}</span>
                              {c.location && <span>{c.location}</span>}
                            </div>
                            {c.resumeName && (
                              <div className="mt-1 text-[10px] text-slate-400">
                                Resume: {c.resumeName}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Not Applied / Needs Attention */}
                  <div className="rounded-2xl border border-amber-200/80 bg-amber-50/30 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h4 className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                        <XCircle className="h-4 w-4" />
                        <span>Not Applied ({selectedReport.notAppliedItems.length})</span>
                      </h4>
                    </div>
                    {selectedReport.notAppliedItems.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Nothing was skipped, failed, or saved as phone-only in this run.
                      </p>
                    ) : (
                      <div className="max-h-96 space-y-2.5 overflow-y-auto">
                        {selectedReport.notAppliedItems.map((item, idx) => (
                          <div
                            key={`${item.email || item.phone || item.company}-${idx}`}
                            className="rounded-xl bg-white p-3 text-[11px] shadow-2xs ring-1 ring-amber-200/60"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-bold text-slate-900">{item.company}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusPillClasses(
                                  item.status,
                                )}`}
                              >
                                {statusLabel(item.status)}
                              </span>
                            </div>
                            {item.role && <div className="text-slate-700">{item.role}</div>}
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-slate-600">
                              {item.email && <span>{item.email}</span>}
                              {item.phone && (
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                                  <Phone className="h-3 w-3" />
                                  {item.phone}
                                </span>
                              )}
                              {item.location && <span className="text-slate-400">{item.location}</span>}
                            </div>
                            <div className="mt-1.5 text-[10px] text-slate-500">{item.reason}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: PHONE-ONLY LEADS */}
      {activeTab === 'phones' && (
        <section className="space-y-4">
          <div className="ap-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Phone-Only Hiring Leads (Manual Message Queue)
              </h2>
              <p className="text-xs text-slate-500">
                Whenever a hiring post has no email address and only a contact or WhatsApp number, the full post details are saved here so you can call or message manually.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowManualPhoneForm((v) => !v)}
              className="ap-press inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white hover:bg-[#193b70]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Phone Lead</span>
            </button>
          </div>

          {showManualPhoneForm && (
            <form onSubmit={handleAddManualPhone} className="ap-card space-y-3 p-5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Save a Contact Number Manually
              </h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  type="text"
                  required
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                  placeholder="+91 98765 43210 *"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
                <input
                  type="text"
                  value={manualContactName}
                  onChange={(e) => setManualContactName(e.target.value)}
                  placeholder="Contact / HR name"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
                <input
                  type="text"
                  value={manualCompany}
                  onChange={(e) => setManualCompany(e.target.value)}
                  placeholder="Company"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
                <input
                  type="text"
                  value={manualRole}
                  onChange={(e) => setManualRole(e.target.value)}
                  placeholder="Role"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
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
                    <option key={p.platform} value={p.platform}>
                      {p.meta.name}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={3}
                value={manualSnippet}
                onChange={(e) => setManualSnippet(e.target.value)}
                placeholder="Paste the hiring post details..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <input
                type="text"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowManualPhoneForm(false)}
                  className="rounded-full bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyPhoneId === 'new'}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {busyPhoneId === 'new' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Save Lead</span>
                </button>
              </div>
            </form>
          )}

          {/* Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'new', 'contacted', 'skipped'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setPhoneFilter(status)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold capitalize ring-1 transition-colors ${
                    phoneFilter === status
                      ? 'bg-[#204887] text-white ring-[#204887]'
                      : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={phoneSearch}
                onChange={(e) => setPhoneSearch(e.target.value)}
                placeholder="Search company, role, phone, city..."
                className="w-full rounded-full border border-slate-200 bg-white py-1.5 pl-9 pr-4 text-xs outline-none focus:border-[#204887]"
              />
            </div>
          </div>

          {filteredPhoneLeads.length === 0 ? (
            <div className="ap-card flex flex-col items-center justify-center p-12 text-center">
              <Phone className="h-8 w-8 text-slate-300" />
              <p className="mt-2 text-xs font-semibold text-slate-700">No phone-only leads yet</p>
              <p className="mt-1 max-w-md text-[11px] text-slate-500">
                Paste or scan hiring posts that contain only a phone/WhatsApp number (no email) and ApplyPilot will store the complete post details here automatically.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredPhoneLeads.map((lead) => {
                const waHref = formatWhatsAppHref(lead.phoneNumber);
                const busy = busyPhoneId === lead.id;
                const noteDraft = phoneNoteDrafts[lead.id] ?? lead.notes;
                return (
                  <div key={lead.id} className="ap-card flex flex-col justify-between gap-3 p-5">
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">
                              {lead.company || 'Unknown Company'}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusPillClasses(
                                lead.status,
                              )}`}
                            >
                              {statusLabel(lead.status)}
                            </span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                              {lead.platform}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-slate-700">
                            {lead.role || 'Hiring Lead'}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {formatTimestamp(lead.createdAt, auto?.automationTimezone || 'Asia/Kolkata')}
                        </span>
                      </div>

                      {/* Prominent Phone Row with Copy / Call / WhatsApp */}
                      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50/70 px-3.5 py-2.5 ring-1 ring-amber-200/70">
                        <Phone className="h-4 w-4 shrink-0 text-amber-700" />
                        <span className="text-sm font-bold tracking-wide text-slate-900 tabular-nums">
                          {lead.phoneNumber}
                        </span>
                        <div className="ml-auto flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void copyText(lead.phoneNumber, `phone-${lead.id}`)}
                            className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                          >
                            {copiedKey === `phone-${lead.id}` ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" /> Copy
                              </>
                            )}
                          </button>
                          <a
                            href={`tel:${lead.phoneNumber}`}
                            className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                          >
                            <Phone className="h-3 w-3" /> Call
                          </a>
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700"
                            >
                              <MessageCircle className="h-3 w-3" /> WhatsApp
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                        {lead.contactName && (
                          <span className="inline-flex items-center gap-1">
                            <UserCheck className="h-3 w-3 text-slate-400" />
                            {lead.contactName}
                          </span>
                        )}
                        {lead.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3 text-slate-400" />
                            {lead.location}
                          </span>
                        )}
                        {lead.sourceUrl && (
                          <a
                            href={lead.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#204887] hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            View Post
                          </a>
                        )}
                      </div>

                      {lead.sourceSnippet && (
                        <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 font-sans text-[11px] leading-relaxed text-slate-700 ring-1 ring-slate-200/60">
                          {lead.sourceSnippet}
                        </pre>
                      )}
                    </div>

                    <div className="space-y-2 border-t border-slate-100 pt-3">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={noteDraft}
                          onChange={(e) =>
                            setPhoneNoteDrafts((prev) => ({ ...prev, [lead.id]: e.target.value }))
                          }
                          placeholder="Add follow-up notes..."
                          className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-[11px] outline-none focus:border-[#204887]"
                        />
                        <button
                          type="button"
                          disabled={busy || noteDraft === lead.notes}
                          onClick={() => void handleUpdatePhoneLead(lead, { notes: noteDraft })}
                          className="rounded-xl bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-40"
                        >
                          Save
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy || lead.status === 'contacted'}
                            onClick={() => void handleUpdatePhoneLead(lead, { status: 'contacted' })}
                            className="rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200/70 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            Mark Contacted
                          </button>
                          <button
                            type="button"
                            disabled={busy || lead.status === 'skipped'}
                            onClick={() => void handleUpdatePhoneLead(lead, { status: 'skipped' })}
                            className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-50"
                          >
                            Skip
                          </button>
                          {lead.status !== 'new' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleUpdatePhoneLead(lead, { status: 'new' })}
                              className="rounded-full bg-[#eef4ff] px-3 py-1 text-[11px] font-semibold text-[#204887]"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeletePhoneLead(lead.id)}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
