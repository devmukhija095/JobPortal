import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  FolderGit2,
  Loader2,
  Mail,
  Plus,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { ReferralsAndQaTab, ResumesAndProjectsTab } from '../components/SettingsPowerTabs';
import {
  formatHourLabel,
  parseTimeInputValue,
  splitDelimitedOutsideParens,
  toTimeInputValue,
} from '../lib/ui-format';
import type {
  CandidateProfile,
  EmailOutreachSettingsView,
  EmailSendMode,
  PlatformName,
  PlatformSummary,
  PublicFeedId,
  SmtpPreset,
} from '../types';

type SettingsSection = 'email' | 'autopilot' | 'template' | 'resumes' | 'referrals';

const COMMON_TIMEZONES = [
  { value: 'Asia/Kolkata', label: 'India (IST · Asia/Kolkata)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Asia/Dubai', label: 'Dubai (GST · Asia/Dubai)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT · Asia/Singapore)' },
  { value: 'Europe/London', label: 'London (UK · Europe/London)' },
  { value: 'America/New_York', label: 'New York (ET · America/New_York)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (PT · America/Los_Angeles)' },
];

const TEMPLATE_CHIPS = [
  { label: 'Greeting', token: '{{greeting}}' },
  { label: 'Role', token: '{{role}}' },
  { label: 'Company', token: '{{company}}' },
  { label: 'Matched Skills', token: '{{matchedSkills}}' },
  { label: 'Experience', token: '{{experience}}' },
  { label: 'Name', token: '{{candidateName}}' },
  { label: 'Links', token: '{{linksLine}}' },
  { label: 'Contact', token: '{{contactLine}}' },
  { label: 'Projects', token: '{{projectsLine}}' },
];

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E1E1EF]/80 bg-[#FAF8FF] px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="text-xs font-semibold text-[#1A1B21]">{label}</div>
        {hint && <div className="text-[11px] text-[#757682]">{hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-[#00236F]' : 'bg-[#DAD9E1]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[19px]' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}

interface SettingsPageProps {
  platforms: PlatformSummary[];
  profile: CandidateProfile;
}

export function SettingsPage({ platforms, profile }: SettingsPageProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [section, setSection] = useState<SettingsSection>(
    initialTab === 'autopilot' ||
      initialTab === 'template' ||
      initialTab === 'resumes' ||
      initialTab === 'referrals'
      ? initialTab
      : 'autopilot',
  );

  const [loading, setLoading] = useState(true);
  const [presets, setPresets] = useState<SmtpPreset[]>([]);
  const [settings, setSettings] = useState<EmailOutreachSettingsView | null>(null);
  const [hasResume, setHasResume] = useState(false);
  const [resumeFilename, setResumeFilename] = useState('');
  const [resumeCount, setResumeCount] = useState(0);
  const [referralsCount, setReferralsCount] = useState(0);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Email / SMTP / IMAP
  const [selectedPresetId, setSelectedPresetId] = useState<string>('gmail');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(465);
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [fromName, setFromName] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState(993);
  const [showAdvancedEmail, setShowAdvancedEmail] = useState(false);

  // Autopilot & Alerts
  const [automationEnabled, setAutomationEnabled] = useState(false);
  const [automationTimezone, setAutomationTimezone] = useState('Asia/Kolkata');
  const [scanStartHour, setScanStartHour] = useState(4);
  const [scanStartMinute, setScanStartMinute] = useState(0);
  const [scanEndHour, setScanEndHour] = useState(7);
  const [scanEndMinute, setScanEndMinute] = useState(0);
  const [automationPlatforms, setAutomationPlatforms] = useState<PlatformName[]>(['linkedin']);
  const [keywordChips, setKeywordChips] = useState<string[]>([]);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [digestEmailEnabled, setDigestEmailEnabled] = useState(false);
  const [digestRecipientEmail, setDigestRecipientEmail] = useState('');
  const [imapSyncEnabled, setImapSyncEnabled] = useState(false);
  const [attachResume, setAttachResume] = useState(true);
  const [useLlmPersonalize, setUseLlmPersonalize] = useState(true);
  const [sendMode, setSendMode] = useState<EmailSendMode>('review');
  const [dailyLimit, setDailyLimit] = useState(20);
  const [minDelaySeconds, setMinDelaySeconds] = useState(15);
  const [maxScrolls, setMaxScrolls] = useState(3);
  const [minMatchScore, setMinMatchScore] = useState(0);
  const [showAdvancedAutopilot, setShowAdvancedAutopilot] = useState(false);

  // Power Automation Suite (0009)
  const [followUpEnabled, setFollowUpEnabled] = useState(false);
  const [followUpDays, setFollowUpDays] = useState(4);
  const [maxFollowUps, setMaxFollowUps] = useState(1);
  const [followUpTemplate, setFollowUpTemplate] = useState('');
  const [warmupEnabled, setWarmupEnabled] = useState(false);
  const [warmupStartCap, setWarmupStartCap] = useState(5);
  const [warmupStepPerDay, setWarmupStepPerDay] = useState(3);
  const [sendWindowEnabled, setSendWindowEnabled] = useState(false);
  const [sendWindowStartHour, setSendWindowStartHour] = useState(9);
  const [sendWindowStartMinute, setSendWindowStartMinute] = useState(0);
  const [sendWindowEndHour, setSendWindowEndHour] = useState(12);
  const [sendWindowEndMinute, setSendWindowEndMinute] = useState(0);
  const [preflightMxEnabled, setPreflightMxEnabled] = useState(true);
  const [autoAttachCoverLetter, setAutoAttachCoverLetter] = useState(false);
  const [autoPickResume, setAutoPickResume] = useState(true);
  const [minExpectedInrLpa, setMinExpectedInrLpa] = useState(0);
  const [minExpectedUsdAnnual, setMinExpectedUsdAnnual] = useState(0);
  const [maxJobAgeDays, setMaxJobAgeDays] = useState(30);
  const [atsTargetsText, setAtsTargetsText] = useState('');
  const [publicFeedsEnabled, setPublicFeedsEnabled] = useState<PublicFeedId[]>([]);
  const [jobAlertImapEnabled, setJobAlertImapEnabled] = useState(false);
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [alertWebhookUrl, setAlertWebhookUrl] = useState('');
  const [testingAlerts, setTestingAlerts] = useState(false);

  // Template
  const [templateSubject, setTemplateSubject] = useState('');
  const [templateBody, setTemplateBody] = useState('');

  const [saving, setSaving] = useState(false);
  const [testingDigest, setTestingDigest] = useState(false);

  const hydrate = useCallback(
    (s: EmailOutreachSettingsView, imapDefaults?: { host: string; port: number; secure: boolean }) => {
      setSettings(s);
      const effectiveHost = s.smtpHost || 'smtp.gmail.com';
      setSmtpHost(effectiveHost);
      setSmtpPort(s.smtpPort || 465);
      setSmtpSecure(s.smtpSecure);
      setSmtpUser(s.smtpUser || profile.email);
      setFromName(s.fromName || profile.fullName);
      setFromEmail(s.fromEmail || s.smtpUser || profile.email);
      setImapHost(s.imapHost || imapDefaults?.host || '');
      setImapPort(s.imapPort || imapDefaults?.port || 993);

      if (effectiveHost.includes('gmail')) setSelectedPresetId('gmail');
      else if (effectiveHost.includes('office365') || effectiveHost.includes('outlook')) setSelectedPresetId('outlook');
      else if (effectiveHost.includes('zoho')) setSelectedPresetId('zoho');
      else if (effectiveHost.includes('yahoo')) setSelectedPresetId('yahoo');
      else setSelectedPresetId('custom');

      setAutomationEnabled(s.automationEnabled);
      setAutomationTimezone(s.automationTimezone || 'Asia/Kolkata');
      setScanStartHour(s.scanStartHour);
      setScanStartMinute(s.scanStartMinute ?? 0);
      setScanEndHour(s.scanEndHour);
      setScanEndMinute(s.scanEndMinute ?? 0);
      setAutomationPlatforms(s.automationPlatforms.length > 0 ? s.automationPlatforms : ['linkedin']);
      setKeywordChips(s.automationKeywords);
      setDigestEmailEnabled(s.digestEmailEnabled);
      setDigestRecipientEmail(s.digestRecipientEmail);
      setImapSyncEnabled(s.imapSyncEnabled);
      setAttachResume(s.attachResume);
      setUseLlmPersonalize(s.useLlmPersonalize);
      setSendMode(s.sendMode);
      setDailyLimit(s.dailyLimit);
      setMinDelaySeconds(s.minDelaySeconds);
      setMaxScrolls(s.automationMaxScrolls);
      setMinMatchScore(s.minMatchScore || 0);

      setFollowUpEnabled(Boolean(s.followUpEnabled));
      setFollowUpDays(s.followUpDays ?? 4);
      setMaxFollowUps(s.maxFollowUps ?? 1);
      setFollowUpTemplate(s.followUpTemplate ?? '');
      setWarmupEnabled(Boolean(s.warmupEnabled));
      setWarmupStartCap(s.warmupStartCap ?? 5);
      setWarmupStepPerDay(s.warmupStepPerDay ?? 3);
      setSendWindowEnabled(Boolean(s.sendWindowEnabled));
      setSendWindowStartHour(s.sendWindowStartHour ?? 9);
      setSendWindowStartMinute(s.sendWindowStartMinute ?? 0);
      setSendWindowEndHour(s.sendWindowEndHour ?? 12);
      setSendWindowEndMinute(s.sendWindowEndMinute ?? 0);
      setPreflightMxEnabled(s.preflightMxEnabled ?? true);
      setAutoAttachCoverLetter(Boolean(s.autoAttachCoverLetter));
      setAutoPickResume(s.autoPickResume ?? true);
      setMinExpectedInrLpa(s.minExpectedInrLpa ?? 0);
      setMinExpectedUsdAnnual(s.minExpectedUsdAnnual ?? 0);
      setMaxJobAgeDays(s.maxJobAgeDays ?? 30);
      setAtsTargetsText((s.atsBoardTargets ?? []).join(', '));
      setPublicFeedsEnabled(
        (s.publicFeedsEnabled ?? []).filter((f): f is PublicFeedId =>
          ['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'].includes(f),
        ),
      );
      setJobAlertImapEnabled(Boolean(s.jobAlertImapEnabled));
      setTelegramChatId(s.telegramChatId ?? '');
      setAlertWebhookUrl(s.alertWebhookUrl ?? '');

      setTemplateSubject(s.templateSubject);
      setTemplateBody(s.templateBody);
    },
    [profile.email, profile.fullName],
  );

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [res, resumesRes, refRes] = await Promise.all([
          api.outreachGetSettings(),
          api.resumesList().catch(() => ({ resumes: [] })),
          api.referralsList().catch(() => ({ count: 0, connections: [] })),
        ]);
        if (!active) return;
        setPresets(res.presets);
        setHasResume(res.hasResume);
        setResumeFilename(res.resumeFilename);
        setResumeCount(resumesRes.resumes.length + (res.hasResume ? 1 : 0));
        setReferralsCount(refRes.count);
        hydrate(res.settings, res.imapDefaults);
      } catch (err) {
        if (!active) return;
        setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to load settings.' });
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [hydrate]);

  const changeSection = (next: SettingsSection) => {
    setSection(next);
    setSearchParams(next === 'autopilot' ? {} : { tab: next }, { replace: true });
  };

  const applyPreset = (preset: SmtpPreset) => {
    setSelectedPresetId(preset.id);
    if (preset.host) setSmtpHost(preset.host);
    setSmtpPort(preset.port);
    setSmtpSecure(preset.secure);
    if (preset.id === 'gmail') setImapHost('imap.gmail.com');
    else if (preset.id === 'outlook') setImapHost('outlook.office365.com');
    else if (preset.id === 'zoho') setImapHost('imap.zoho.com');
    else if (preset.id === 'yahoo') setImapHost('imap.mail.yahoo.com');
    if (preset.id === 'custom') setShowAdvancedEmail(true);
  };

  const addKeyword = (raw: string) => {
    const tokens = splitDelimitedOutsideParens(raw);
    if (!tokens.length) {
      setKeywordDraft('');
      return;
    }
    const merged = Array.from(new Set([...keywordChips, ...tokens])).slice(0, 12);
    setKeywordChips(merged);
    setKeywordDraft('');
  };

  const handleSaveAndVerifyEmail = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const saved = await api.outreachSaveSettings({
        smtpHost,
        smtpPort: Number(smtpPort) || 465,
        smtpSecure,
        smtpUser: smtpUser.trim(),
        smtpPass: smtpPass.trim() ? smtpPass.trim() : undefined,
        fromName: fromName.trim() || profile.fullName,
        fromEmail: fromEmail.trim() || smtpUser.trim(),
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort) || 993,
        imapSecure: true,
      });
      hydrate(saved.settings);
      setSmtpPass('');

      const verify = await api.outreachTestSettings({
        smtpHost,
        smtpPort: Number(smtpPort) || 465,
        smtpSecure,
        smtpUser: smtpUser.trim(),
        fromName: fromName.trim() || profile.fullName,
        fromEmail: fromEmail.trim() || smtpUser.trim(),
        sendSample: false,
      });
      setNotice({
        kind: verify.ok ? 'success' : 'warning',
        text: verify.ok
          ? `Email saved & verified! ${verify.message}`
          : `Saved, but verification failed: ${verify.message}`,
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to save email settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAutopilot = async (enabledOverride?: boolean) => {
    setSaving(true);
    setNotice(null);
    const nextEnabled = enabledOverride !== undefined ? enabledOverride : automationEnabled;
    try {
      const atsBoardTargets = atsTargetsText
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 30);
      const res = await api.automationSaveConfig({
        automationEnabled: nextEnabled,
        automationTimezone,
        scanStartHour: Number(scanStartHour),
        scanStartMinute: Number(scanStartMinute),
        scanEndHour: Number(scanEndHour),
        scanEndMinute: Number(scanEndMinute),
        automationPlatforms: automationPlatforms.length > 0 ? automationPlatforms : ['linkedin'],
        automationKeywords: keywordChips.slice(0, 12),
        automationMaxScrolls: Number(maxScrolls),
        dailyLimit: Number(dailyLimit),
        minDelaySeconds: Number(minDelaySeconds),
        attachResume,
        useLlmPersonalize,
        digestEmailEnabled,
        digestRecipientEmail: digestRecipientEmail.trim(),
        imapSyncEnabled,
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort) || 993,
        imapSecure: true,
        minMatchScore: Number(minMatchScore) || 0,
        followUpEnabled,
        followUpDays: Number(followUpDays) || 4,
        maxFollowUps: Number(maxFollowUps) || 1,
        followUpTemplate: followUpTemplate.trim() || undefined,
        warmupEnabled,
        warmupStartCap: Number(warmupStartCap) || 5,
        warmupStepPerDay: Number(warmupStepPerDay) || 3,
        sendWindowEnabled,
        sendWindowStartHour: Number(sendWindowStartHour),
        sendWindowStartMinute: Number(sendWindowStartMinute),
        sendWindowEndHour: Number(sendWindowEndHour),
        sendWindowEndMinute: Number(sendWindowEndMinute),
        preflightMxEnabled,
        autoAttachCoverLetter,
        autoPickResume,
        minExpectedInrLpa: Number(minExpectedInrLpa) || 0,
        minExpectedUsdAnnual: Number(minExpectedUsdAnnual) || 0,
        maxJobAgeDays: Number(maxJobAgeDays) || 30,
        atsBoardTargets,
        publicFeedsEnabled,
        jobAlertImapEnabled,
        telegramBotToken: telegramBotToken.trim() ? telegramBotToken.trim() : undefined,
        telegramChatId: telegramChatId.trim(),
        alertWebhookUrl: alertWebhookUrl.trim(),
      });
      setTelegramBotToken('');
      hydrate(res.settings);
      const startLbl = formatHourLabel(scanStartHour, scanStartMinute);
      const endLbl = formatHourLabel(scanEndHour, scanEndMinute);
      const sameTime = scanStartHour === scanEndHour && scanStartMinute === scanEndMinute;
      setNotice({
        kind: nextEnabled ? 'success' : 'warning',
        text: nextEnabled
          ? sameTime
            ? `Autopilot ON: runs daily at ${startLbl} (${automationTimezone}) to scan and email matching jobs.`
            : `Autopilot ON: scans ${startLbl}–${endLbl}, then emails matching jobs automatically.`
          : 'Autopilot settings saved (currently OFF).',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save autopilot settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTemplate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.outreachSaveSettings({ templateSubject, templateBody, sendMode });
      hydrate(res.settings);
      setNotice({ kind: 'success', text: 'Message template saved.' });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save template.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestDigest = async () => {
    setTestingDigest(true);
    setNotice(null);
    try {
      const res = await api.outreachTestDigest();
      setNotice({ kind: res.sent ? 'success' : 'warning', text: res.message });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send test digest.' });
    } finally {
      setTestingDigest(false);
    }
  };

  const handleTestPushAlerts = async () => {
    setTestingAlerts(true);
    setNotice(null);
    try {
      const res = await api.alertsTest();
      const ch = [
        res.results.email ? 'Email' : null,
        res.results.telegram ? 'Telegram' : null,
        res.results.webhook ? 'Webhook' : null,
      ].filter(Boolean);
      setNotice({
        kind: res.ok ? 'success' : 'warning',
        text: res.ok
          ? `Push alert delivered via: ${ch.join(', ')}.`
          : 'No push alerts delivered yet — configure Email, Telegram, or Webhook first.',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Push alert test failed.' });
    } finally {
      setTestingAlerts(false);
    }
  };

  const togglePublicFeed = (id: PublicFeedId) => {
    setPublicFeedsEnabled((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const togglePlatform = (id: PlatformName) => {
    setAutomationPlatforms((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((p) => p !== id) : prev) : [...prev, id],
    );
  };

  // Visual 6-day warm-up ramp computed from real settings
  const rampDays = useMemo(() => {
    const start = Math.max(1, Number(warmupStartCap) || 5);
    const step = Math.max(1, Number(warmupStepPerDay) || 3);
    const maxCap = Math.max(start, Number(dailyLimit) || 20);
    return Array.from({ length: 6 }, (_, i) => ({
      label: i === 5 ? `D6+` : `D${i + 1}`,
      cap: Math.min(maxCap, start + step * i),
      isPeak: i === 3,
    }));
  }, [warmupStartCap, warmupStepPerDay, dailyLimit]);

  const rampMax = Math.max(1, ...rampDays.map((d) => d.cap));

  // Visual 24-hour ruler percentages (exact minute precision)
  const scanStartTotal =
    Math.min(23, Math.max(0, scanStartHour)) * 60 + Math.min(59, Math.max(0, scanStartMinute));
  const scanEndTotal =
    Math.min(23, Math.max(0, scanEndHour)) * 60 + Math.min(59, Math.max(0, scanEndMinute));
  const sendStartTotal =
    Math.min(23, Math.max(0, sendWindowStartHour)) * 60 + Math.min(59, Math.max(0, sendWindowStartMinute));
  const sendEndTotal =
    Math.min(23, Math.max(0, sendWindowEndHour)) * 60 + Math.min(59, Math.max(0, sendWindowEndMinute));

  const scanIsExact = scanStartTotal === scanEndTotal;
  const scanIsOvernight = scanEndTotal < scanStartTotal;
  const scanWidthPct = scanIsExact
    ? 6
    : scanIsOvernight
      ? Math.max(4, ((1440 - scanStartTotal) / 1440) * 100)
      : Math.max(4, ((scanEndTotal - scanStartTotal) / 1440) * 100);
  const scanLeftPct = Math.min((scanStartTotal / 1440) * 100, 100 - scanWidthPct);
  const scanWrapWidthPct = scanIsOvernight ? (scanEndTotal / 1440) * 100 : 0;

  const sendIsExact = sendStartTotal === sendEndTotal;
  const sendIsOvernight = sendEndTotal < sendStartTotal;
  const sendWidthPct = sendIsExact
    ? 100
    : sendIsOvernight
      ? Math.max(4, ((1440 - sendStartTotal) / 1440) * 100)
      : Math.max(4, ((sendEndTotal - sendStartTotal) / 1440) * 100);
  const sendLeftPct = sendIsExact ? 0 : Math.min((sendStartTotal / 1440) * 100, 100 - sendWidthPct);
  const sendWrapWidthPct = sendIsOvernight ? (sendEndTotal / 1440) * 100 : 0;

  const draftStartMin = scanIsOvernight ? scanEndTotal : scanEndTotal;
  const draftEndMin =
    sendWindowEnabled && !sendIsExact && !scanIsOvernight && sendStartTotal > draftStartMin
      ? sendStartTotal
      : draftStartMin;
  const draftWidthPct = draftEndMin > draftStartMin ? ((draftEndMin - draftStartMin) / 1440) * 100 : 0;
  const scanBarLabel = scanIsExact
    ? `${toTimeInputValue(scanStartHour, scanStartMinute)}`
    : `${toTimeInputValue(scanStartHour, scanStartMinute)}–${toTimeInputValue(scanEndHour, scanEndMinute)} Scan`;
  const sendBarLabel = sendIsExact
    ? 'All day Send'
    : `${toTimeInputValue(sendWindowStartHour, sendWindowStartMinute)}–${toTimeInputValue(sendWindowEndHour, sendWindowEndMinute)} Send`;

  const activePreset = presets.find((p) => p.id === selectedPresetId);
  const linkedInSaved = platforms.some((p) => p.platform === 'linkedin' && p.sessionSaved);
  const hasTelegram = Boolean(settings?.hasTelegramBotToken || telegramChatId.trim());
  const hasWebhook = Boolean(alertWebhookUrl.trim());
  const readyCount = [hasResume, Boolean(settings?.isConfigured), linkedInSaved].filter(Boolean).length;

  if (loading) {
    return (
      <div className="mx-auto max-w-[1380px] space-y-4 px-4 py-6 sm:px-6">
        <div className="ap-card h-16 animate-pulse bg-white/80" />
        <div className="ap-card h-96 animate-pulse bg-white/80" />
      </div>
    );
  }

  return (
    <div className="gp-animate-fade-up mx-auto max-w-[1380px] space-y-4 px-4 py-5 sm:px-6">
      {/* Compact Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-[#1A1B21] sm:text-2xl">
          Autopilot &amp; Settings
        </h1>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ring-1 ${
              settings?.isConfigured
                ? 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20'
                : 'bg-[#FFEDE6] text-[#95491C] ring-[#95491C]/20'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${settings?.isConfigured ? 'bg-[#006C4A]' : 'bg-[#95491C]'}`} />
            {settings?.isConfigured ? 'Email: Connected' : 'Email: Setup needed'}
          </span>
          <span className="rounded-full bg-[#EFF0FF] px-3 py-1 text-[#00236F] tabular-nums">
            {readyCount} of 3 ready
          </span>
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className="rounded-full border border-[#E1E1EF] bg-white px-3 py-1 text-[#1A1B21] hover:bg-[#F4F3FA] tabular-nums"
          >
            Resume Vault: {resumeCount}
          </button>
        </div>
      </div>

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

      {/* Balanced 2-Column Settings Workspace */}
      <div className="grid gap-4 lg:grid-cols-[264px_minmax(0,1fr)]">
        {/* Left Navigation + Pinned Trust & Safety Card */}
        <div className="flex flex-col gap-4">
          <nav className="ap-card flex gap-1.5 overflow-x-auto p-2.5 lg:block lg:space-y-1">
            {[
              {
                id: 'email' as const,
                label: 'Email & Replies',
                badge: settings?.isConfigured ? 'Verified' : 'Setup',
                badgeTone: settings?.isConfigured ? 'green' : 'amber',
                icon: Mail,
              },
              {
                id: 'autopilot' as const,
                label: 'Daily Autopilot',
                badge: automationEnabled ? 'Active' : 'Off',
                badgeTone: automationEnabled ? 'blue' : 'slate',
                icon: Clock,
              },
              {
                id: 'template' as const,
                label: 'Message Template',
                badge: sendMode === 'auto' ? 'Auto' : 'Review',
                badgeTone: 'slate',
                icon: Sparkles,
              },
              {
                id: 'resumes' as const,
                label: 'Resumes & Projects',
                badge: `${resumeCount} PDF${resumeCount === 1 ? '' : 's'}`,
                badgeTone: 'slate',
                icon: FolderGit2,
              },
              {
                id: 'referrals' as const,
                label: 'Referrals & Q&A',
                badge: referralsCount > 0 ? `${referralsCount} refs` : 'Q&A',
                badgeTone: 'slate',
                icon: Users,
              },
            ].map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => changeSection(item.id)}
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition lg:w-full ${
                    active
                      ? 'border-[#00236F]/30 border-l-[3px] border-l-[#00236F] bg-[#EFF0FF]/70'
                      : 'border-transparent hover:bg-[#F4F3FA]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        active ? 'bg-[#00236F] text-white' : 'bg-[#F4F3FA] text-[#444651]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className={`whitespace-nowrap text-xs font-bold lg:truncate ${active ? 'text-[#00236F]' : 'text-[#1A1B21]'}`}>
                      {item.label}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                      item.badgeTone === 'green'
                        ? 'bg-[#E6FAF1] text-[#006C4A]'
                        : item.badgeTone === 'amber'
                          ? 'bg-[#FFEDE6] text-[#95491C]'
                          : item.badgeTone === 'blue'
                            ? 'bg-[#EFF0FF] text-[#00236F]'
                            : 'bg-[#F4F3FA] text-[#444651]'
                    }`}
                  >
                    {item.badge}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Pinned Trust & Safety Card */}
          <div className="ap-card hidden space-y-2 p-4 lg:block">
            <div className="flex items-center gap-2 text-xs font-bold text-[#1A1B21]">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#E6FAF1] text-[#006C4A]">
                <ShieldCheck className="h-3.5 w-3.5" />
              </span>
              <span>Trust &amp; Safety</span>
            </div>
            <p className="text-[11px] leading-relaxed text-[#444651]">
              Read-only inbox access · Never bypasses CAPTCHAs. Every outreach batch respects your daily warm-up cap and human-in-the-loop pause rules.
            </p>
          </div>
        </div>

        {/* Right Content Pane */}
        <div className="min-w-0 space-y-4">
          {/* SECTION 1: EMAIL CONNECTION */}
          {section === 'email' && (
            <form onSubmit={handleSaveAndVerifyEmail} className="ap-card space-y-5 p-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#1A1B21]">Connect Your Email</h2>
                  <p className="mt-0.5 text-xs text-[#444651]">
                    Pick your provider, enter your email and App Password — SMTP and read-only reply sync configure automatically.
                  </p>
                </div>
                {settings?.isConfigured && (
                  <span className="shrink-0 rounded-full bg-[#E6FAF1] px-2.5 py-1 text-[10px] font-bold text-[#006C4A] ring-1 ring-[#006C4A]/20">
                    Connected
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {presets.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  const shortLabel = preset.label.split(' ')[0] ?? preset.label;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`rounded-xl px-3 py-2.5 text-xs font-bold ring-1 transition ${
                        active
                          ? 'bg-[#EFF0FF] text-[#00236F] ring-[#00236F]'
                          : 'bg-white text-[#444651] ring-[#E1E1EF] hover:bg-[#F4F3FA]'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>

              {activePreset?.note && (
                <p className="rounded-xl border border-[#00236F]/15 bg-[#EFF0FF]/55 px-3.5 py-2.5 text-[11px] text-[#444651]">
                  {activePreset.note}
                </p>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Your Email Address</label>
                  <input
                    type="email"
                    required
                    value={smtpUser}
                    onChange={(e) => {
                      setSmtpUser(e.target.value);
                      if (!fromEmail || fromEmail === smtpUser) setFromEmail(e.target.value);
                    }}
                    placeholder="you@gmail.com"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">
                    App Password {settings?.hasSmtpPassword && <span className="font-normal text-[#006C4A]">(saved)</span>}
                  </label>
                  <input
                    type="password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder={settings?.hasSmtpPassword ? 'Leave blank to keep saved password' : '16-character App Password'}
                    className="ap-field"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF]">
                <button
                  type="button"
                  onClick={() => setShowAdvancedEmail((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-[#1A1B21]"
                >
                  <span>Advanced Server Settings (SMTP / IMAP / Sender Name)</span>
                  {showAdvancedEmail ? <ChevronUp className="h-4 w-4 text-[#757682]" /> : <ChevronDown className="h-4 w-4 text-[#757682]" />}
                </button>
                {showAdvancedEmail && (
                  <div className="grid gap-3 border-t border-[#E1E1EF] p-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Sender Name</label>
                      <input type="text" value={fromName} onChange={(e) => setFromName(e.target.value)} className="ap-field bg-white" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#444651]">From / Reply-To Email</label>
                      <input type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} className="ap-field bg-white" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#444651]">SMTP Host</label>
                      <input type="text" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} className="ap-field bg-white" />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">SMTP Port</label>
                        <input type="number" value={smtpPort} onChange={(e) => setSmtpPort(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <label className="mt-6 inline-flex items-center gap-2 text-xs text-[#444651]">
                        <input type="checkbox" checked={smtpSecure} onChange={(e) => setSmtpSecure(e.target.checked)} className="rounded accent-[#00236F]" />
                        SSL/TLS
                      </label>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#444651]">IMAP Host (Replies)</label>
                      <input type="text" value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.gmail.com" className="ap-field bg-white" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#444651]">IMAP Port</label>
                      <input type="number" value={imapPort} onChange={(e) => setImapPort(Number(e.target.value))} className="ap-field bg-white" />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#757682]">
                  Encrypted at rest with AES-256-GCM.
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={testingDigest || !settings?.isConfigured}
                    onClick={() => void handleTestDigest()}
                    className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-4 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:cursor-not-allowed disabled:bg-[#F4F3FA] disabled:text-[#757682]"
                  >
                    {testingDigest && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Send Test Digest</span>
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#00236F] px-5 py-2 text-xs font-bold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Save &amp; Verify</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* SECTION 2: DAILY AUTOPILOT (3 Rich Cards + 24h Ruler + Warm-Up Chart) */}
          {section === 'autopilot' && (
            <div className="space-y-4">
              {/* Card 1: Daily Schedule + 24-Hour Horizontal Ruler */}
              <div className="ap-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EFF0FF] text-[#00236F]">
                      <Clock className="h-4 w-4" />
                    </span>
                    <div>
                      <h2 className="text-sm font-bold text-[#1A1B21]">Daily Schedule</h2>
                      <p className="text-[11px] text-[#757682] tabular-nums">
                        {scanIsExact
                          ? `Daily run at ${formatHourLabel(scanStartHour, scanStartMinute)} (Scan → Apply)`
                          : `${formatHourLabel(scanStartHour, scanStartMinute)}–${formatHourLabel(scanEndHour, scanEndMinute)} Scan → Auto-Apply`}{' '}
                        · {automationTimezone}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={automationEnabled}
                    onClick={() => {
                      const next = !automationEnabled;
                      setAutomationEnabled(next);
                      void handleSaveAutopilot(next);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      automationEnabled ? 'bg-[#00236F]' : 'bg-[#DAD9E1]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                        automationEnabled ? 'translate-x-[22px]' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Visual 24-Hour Horizontal Schedule Ruler */}
                <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3.5">
                  <div className="relative h-7 w-full overflow-hidden rounded-lg bg-[#EEEDF4]">
                    {scanWrapWidthPct > 0 && (
                      <div
                        className="absolute top-0 bottom-0 bg-[#00236F]"
                        style={{ left: '0%', width: `${scanWrapWidthPct}%` }}
                      />
                    )}
                    <div
                      className="absolute top-0 bottom-0 flex items-center justify-center truncate bg-[#00236F] px-1.5 text-[10px] font-bold text-white tabular-nums"
                      style={{ left: `${scanLeftPct}%`, width: `${scanWidthPct}%` }}
                      title={scanBarLabel}
                    >
                      {scanBarLabel}
                    </div>
                    {draftWidthPct > 2 && (
                      <div
                        className="absolute top-0 bottom-0 flex items-center justify-center truncate bg-[#EFF0FF] px-1 text-[10px] font-semibold text-[#00236F]"
                        style={{ left: `${(draftStartMin / 1440) * 100}%`, width: `${draftWidthPct}%` }}
                      >
                        Draft
                      </div>
                    )}
                    {sendWindowEnabled && sendWrapWidthPct > 0 && (
                      <div
                        className="absolute top-0 bottom-0 bg-[#006C4A]/90"
                        style={{ left: '0%', width: `${sendWrapWidthPct}%` }}
                      />
                    )}
                    {sendWindowEnabled && (
                      <div
                        className="absolute top-0 bottom-0 flex items-center justify-center truncate bg-[#006C4A]/90 px-1.5 text-[10px] font-bold text-white tabular-nums"
                        style={{ left: `${sendLeftPct}%`, width: `${sendWidthPct}%` }}
                        title={sendBarLabel}
                      >
                        {sendBarLabel}
                      </div>
                    )}
                  </div>
                  <div className="mt-1.5 flex justify-between text-[10px] font-medium text-[#757682] tabular-nums">
                    <span>00:00</span>
                    <span>04:00</span>
                    <span>07:00</span>
                    <span>09:00</span>
                    <span>12:00</span>
                    <span>18:00</span>
                    <span>24:00</span>
                  </div>
                </div>

                {/* Removable Role Keyword Chips */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-[#444651]">Role Keywords:</span>
                    {keywordChips.map((kw) => (
                      <span
                        key={kw}
                        className="inline-flex items-center gap-1 rounded-full bg-[#EFF0FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#00236F]"
                      >
                        <span>{kw}</span>
                        <button
                          type="button"
                          onClick={() => setKeywordChips((prev) => prev.filter((x) => x !== kw))}
                          aria-label={`Remove ${kw}`}
                          className="text-[#00236F]/70 hover:text-[#00236F]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    <div className="inline-flex items-center gap-1">
                      <input
                        type="text"
                        value={keywordDraft}
                        onChange={(e) => setKeywordDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addKeyword(keywordDraft);
                          }
                        }}
                        placeholder="+ Add keyword"
                        className="w-28 rounded-full border border-dashed border-[#C5C5D3] bg-white px-2.5 py-0.5 text-[11px] outline-none focus:border-[#00236F]"
                      />
                      {keywordDraft.trim() && (
                        <button type="button" onClick={() => addKeyword(keywordDraft)} className="rounded-full bg-[#00236F] p-1 text-white">
                          <Plus className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs font-medium text-[#444651]">Morning Digest</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={digestEmailEnabled}
                      onClick={() => setDigestEmailEnabled((v) => !v)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        digestEmailEnabled ? 'bg-[#00236F]' : 'bg-[#DAD9E1]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                          digestEmailEnabled ? 'translate-x-[19px]' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Compact Timezone & Window Inputs */}
                <div className="grid gap-3 border-t border-[#E1E1EF]/80 pt-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Timezone</label>
                    <select value={automationTimezone} onChange={(e) => setAutomationTimezone(e.target.value)} className="ap-field py-1.5 text-xs">
                      {COMMON_TIMEZONES.map((tz) => (
                        <option key={tz.value} value={tz.value}>{tz.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Start Scanning</label>
                    <input
                      type="time"
                      aria-label="Start Scanning"
                      value={toTimeInputValue(scanStartHour, scanStartMinute)}
                      onChange={(e) => {
                        const parsed = parseTimeInputValue(e.target.value);
                        if (parsed) {
                          setScanStartHour(parsed.hour);
                          setScanStartMinute(parsed.minute);
                        }
                      }}
                      className="ap-field py-1.5 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Start Applying</label>
                    <input
                      type="time"
                      aria-label="Start Applying"
                      value={toTimeInputValue(scanEndHour, scanEndMinute)}
                      onChange={(e) => {
                        const parsed = parseTimeInputValue(e.target.value);
                        if (parsed) {
                          setScanEndHour(parsed.hour);
                          setScanEndMinute(parsed.minute);
                        }
                      }}
                      className="ap-field py-1.5 text-xs tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Card 2: Deliverability & Safety + 7-Day Warm-Up Ramp Chart */}
              <div className="ap-card space-y-4 p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E6FAF1] text-[#006C4A]">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <h2 className="text-sm font-bold text-[#1A1B21]">Deliverability &amp; Safety</h2>
                </div>

                <div className="grid gap-3 lg:grid-cols-12">
                  {/* Warm-Up Cap Ramp Bar Chart */}
                  <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3.5 lg:col-span-6">
                    <div className="mb-2.5 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#444651]">Warm-Up Daily Cap Ramp</span>
                      <span className="font-bold text-[#00236F] tabular-nums">
                        {warmupStartCap} → {dailyLimit} / day
                      </span>
                    </div>
                    <div className="grid grid-cols-6 items-end gap-2">
                      {rampDays.map((d) => {
                        const h = Math.max(8, Math.round((d.cap / rampMax) * 32));
                        return (
                          <div key={d.label} className="flex flex-col items-center gap-1">
                            <div
                              className={`w-full rounded-t-md transition-all ${
                                d.isPeak ? 'bg-[#00236F]' : d.cap < dailyLimit ? 'bg-[#1E3A8A]/55' : 'bg-[#E1E1EF]'
                              }`}
                              style={{ height: `${h}px` }}
                            />
                            <span className="text-[9px] font-semibold text-[#757682] tabular-nums">
                              {d.label}: {d.cap}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Send Window & Follow-Up Cadence */}
                  <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3.5 lg:col-span-3">
                    <div className="text-[11px] font-semibold text-[#444651]">Preferred Send Window</div>
                    <div className="mt-1 text-sm font-bold text-[#1A1B21] tabular-nums">
                      {sendIsExact
                        ? 'Any time'
                        : `${formatHourLabel(sendWindowStartHour, sendWindowStartMinute)}–${formatHourLabel(sendWindowEndHour, sendWindowEndMinute)}`}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#757682]">Peak recruiter open rate</div>
                    <div className="mt-2 grid grid-cols-2 gap-1">
                      <input
                        type="time"
                        aria-label="Send Window Start"
                        value={toTimeInputValue(sendWindowStartHour, sendWindowStartMinute)}
                        onChange={(e) => {
                          const parsed = parseTimeInputValue(e.target.value);
                          if (parsed) {
                            setSendWindowStartHour(parsed.hour);
                            setSendWindowStartMinute(parsed.minute);
                          }
                        }}
                        className="rounded-lg border border-[#E1E1EF] bg-white px-1.5 py-1 text-[10px] tabular-nums"
                      />
                      <input
                        type="time"
                        aria-label="Send Window End"
                        value={toTimeInputValue(sendWindowEndHour, sendWindowEndMinute)}
                        onChange={(e) => {
                          const parsed = parseTimeInputValue(e.target.value);
                          if (parsed) {
                            setSendWindowEndHour(parsed.hour);
                            setSendWindowEndMinute(parsed.minute);
                          }
                        }}
                        className="rounded-lg border border-[#E1E1EF] bg-white px-1.5 py-1 text-[10px] tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3.5 lg:col-span-3">
                    <div className="text-[11px] font-semibold text-[#444651]">Follow-Up Cadence</div>
                    <div className="mt-1 text-sm font-bold text-[#1A1B21] tabular-nums">
                      {maxFollowUps}× after {followUpDays} days
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#757682]">Auto-cancels on reply</div>
                    <div className="mt-2 flex items-center gap-1.5">
                      <input type="number" min={1} max={3} value={maxFollowUps} onChange={(e) => setMaxFollowUps(Number(e.target.value))} className="w-12 rounded-lg border border-[#E1E1EF] bg-white px-2 py-1 text-[10px] tabular-nums" title="Max follow-ups" />
                      <input type="number" min={1} max={30} value={followUpDays} onChange={(e) => setFollowUpDays(Number(e.target.value))} className="w-14 rounded-lg border border-[#E1E1EF] bg-white px-2 py-1 text-[10px] tabular-nums" title="Days delay" />
                      <span className="text-[10px] text-[#757682]">days</span>
                    </div>
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ToggleRow
                    label="Pre-Flight Domain Verification"
                    hint="Confirm recruiter inbox is active before sending"
                    checked={preflightMxEnabled}
                    onChange={setPreflightMxEnabled}
                  />
                  <ToggleRow
                    label="Read-Only Reply Sync"
                    hint="Track interview invites without modifying your inbox"
                    checked={imapSyncEnabled}
                    onChange={setImapSyncEnabled}
                  />
                  <ToggleRow
                    label="Warm-Up Daily Cap Ramp"
                    hint="Gradually increase sends to protect sender reputation"
                    checked={warmupEnabled}
                    onChange={setWarmupEnabled}
                  />
                  <ToggleRow
                    label="Auto-Follow-Up Unanswered Threads"
                    hint="Gently bump quiet applications after delay"
                    checked={followUpEnabled}
                    onChange={setFollowUpEnabled}
                  />
                </div>
              </div>

              {/* Card 3: Smart Targeting & Alerts */}
              <div className="ap-card space-y-4 p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EFF0FF] text-[#00236F]">
                    <SlidersHorizontal className="h-4 w-4" />
                  </span>
                  <h2 className="text-sm font-bold text-[#1A1B21]">Smart Targeting &amp; Alerts</h2>
                </div>

                <div className="grid gap-3 lg:grid-cols-12">
                  <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3.5 lg:col-span-5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#444651]">Minimum Match Score</span>
                      <span className="rounded-full bg-[#00236F] px-2 py-0.5 text-[10px] font-bold text-white tabular-nums">
                        {minMatchScore}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={minMatchScore}
                      onChange={(e) => setMinMatchScore(Number(e.target.value))}
                      className="mt-2.5 w-full accent-[#00236F]"
                    />
                  </div>
                  <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3.5 lg:col-span-4">
                    <div className="text-[11px] font-semibold text-[#444651]">Min Salary Filter</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <input type="number" min={0} max={200} value={minExpectedInrLpa} onChange={(e) => setMinExpectedInrLpa(Number(e.target.value))} className="w-full rounded-lg border border-[#E1E1EF] bg-white px-2 py-1 text-xs font-bold tabular-nums" placeholder="LPA" title="INR LPA" />
                      <input type="number" min={0} max={1000000} value={minExpectedUsdAnnual} onChange={(e) => setMinExpectedUsdAnnual(Number(e.target.value))} className="w-full rounded-lg border border-[#E1E1EF] bg-white px-2 py-1 text-xs font-bold tabular-nums" placeholder="USD" title="USD annual" />
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-3.5 lg:col-span-3">
                    <div className="text-[11px] font-semibold text-[#444651]">Max Job Age (days)</div>
                    <input type="number" min={1} max={180} value={maxJobAgeDays} onChange={(e) => setMaxJobAgeDays(Number(e.target.value))} className="mt-1.5 w-full rounded-lg border border-[#E1E1EF] bg-white px-2.5 py-1 text-xs font-bold tabular-nums" />
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ToggleRow label="Auto-Pick Best Resume" checked={autoPickResume} onChange={setAutoPickResume} />
                  <ToggleRow label="Auto-Attach PDF Cover Letter" checked={autoAttachCoverLetter} onChange={setAutoAttachCoverLetter} />
                  <ToggleRow label="Attach Resume PDF" checked={attachResume} onChange={setAttachResume} />
                  <ToggleRow label="AI Message Personalization" checked={useLlmPersonalize} onChange={setUseLlmPersonalize} />
                  <ToggleRow label="Restrict Sends to Window" checked={sendWindowEnabled} onChange={setSendWindowEnabled} />
                  <ToggleRow label="Scan Job-Alert Emails" checked={jobAlertImapEnabled} onChange={setJobAlertImapEnabled} />
                </div>

                {/* Live Alert Status Chips + Expandable Advanced Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E1E1EF]/80 pt-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-[#444651]">
                    <span>Instant Alerts:</span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${hasTelegram ? 'bg-[#E6FAF1] text-[#006C4A]' : 'bg-[#F4F3FA] text-[#757682]'}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${hasTelegram ? 'bg-[#006C4A]' : 'bg-[#C5C5D3]'}`} />
                      Telegram
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${hasWebhook ? 'bg-[#E6FAF1] text-[#006C4A]' : 'bg-[#F4F3FA] text-[#757682]'}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${hasWebhook ? 'bg-[#006C4A]' : 'bg-[#C5C5D3]'}`} />
                      Webhook
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowAdvancedAutopilot((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#00236F] hover:underline"
                  >
                    <span>{showAdvancedAutopilot ? 'Hide' : 'Configure'} Platforms, Boards &amp; Alerts</span>
                    {showAdvancedAutopilot ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {showAdvancedAutopilot && (
                  <div className="space-y-4 rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-4">
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold text-[#444651]">Platforms to Scan</label>
                      <div className="flex flex-wrap gap-1.5">
                        {platforms.map((p) => {
                          const selected = automationPlatforms.includes(p.platform);
                          return (
                            <button
                              key={p.platform}
                              type="button"
                              onClick={() => togglePlatform(p.platform)}
                              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 transition ${
                                selected
                                  ? 'bg-[#00236F] text-white ring-[#00236F]'
                                  : 'bg-white text-[#444651] ring-[#E1E1EF] hover:bg-[#F4F3FA]'
                              }`}
                            >
                              {p.meta.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Daily Email Cap</label>
                        <input type="number" min={1} max={200} value={dailyLimit} onChange={(e) => setDailyLimit(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Delay Between Emails (sec)</label>
                        <input type="number" min={0} max={300} value={minDelaySeconds} onChange={(e) => setMinDelaySeconds(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Scroll Depth (0–6)</label>
                        <input type="number" min={0} max={6} value={maxScrolls} onChange={(e) => setMaxScrolls(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Warm-Up Start Cap</label>
                        <input type="number" min={1} max={100} value={warmupStartCap} onChange={(e) => setWarmupStartCap(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Warm-Up Step / Day</label>
                        <input type="number" min={1} max={50} value={warmupStepPerDay} onChange={(e) => setWarmupStepPerDay(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Digest Alert Email</label>
                        <input type="email" value={digestRecipientEmail} onChange={(e) => setDigestRecipientEmail(e.target.value)} placeholder="Same as SMTP" className="ap-field bg-white" />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">ATS Board Targets (greenhouse:stripe, lever:postman, ashby:linear)</label>
                        <input type="text" value={atsTargetsText} onChange={(e) => setAtsTargetsText(e.target.value)} placeholder="greenhouse:stripe, ashby:linear" className="ap-field bg-white" />
                      </div>
                      <div className="sm:col-span-3">
                        <div className="mb-1 text-[11px] font-semibold text-[#444651]">Scheduled Public Job Feeds</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'] as const).map((feed) => {
                            const active = publicFeedsEnabled.includes(feed);
                            return (
                              <button
                                key={feed}
                                type="button"
                                onClick={() => togglePublicFeed(feed)}
                                className={`rounded-full px-3 py-1 text-[11px] font-semibold ring-1 ${
                                  active ? 'bg-[#00236F] text-white ring-[#00236F]' : 'bg-white text-[#444651] ring-[#E1E1EF]'
                                }`}
                              >
                                {feed}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Follow-Up Template (optional)</label>
                        <textarea rows={2} value={followUpTemplate} onChange={(e) => setFollowUpTemplate(e.target.value)} placeholder="Hi {{greeting}}, gently following up on my application..." className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">
                          Telegram Bot Token {settings?.hasTelegramBotToken && <span className="font-normal text-[#006C4A]">(saved)</span>}
                        </label>
                        <input type="password" value={telegramBotToken} onChange={(e) => setTelegramBotToken(e.target.value)} placeholder={settings?.hasTelegramBotToken ? 'Keep saved' : '123456:ABC...'} className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Telegram Chat ID</label>
                        <input type="text" value={telegramChatId} onChange={(e) => setTelegramChatId(e.target.value)} placeholder="987654321" className="ap-field bg-white" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#444651]">Alert Webhook URL</label>
                        <input type="url" value={alertWebhookUrl} onChange={(e) => setAlertWebhookUrl(e.target.value)} placeholder="https://ntfy.sh/your-topic" className="ap-field bg-white" />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={testingAlerts}
                    onClick={() => void handleTestPushAlerts()}
                    className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-4 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
                  >
                    {testingAlerts && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Test Push Alerts</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveAutopilot()}
                    className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#00236F] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#1E3A8A] disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Save Autopilot Settings</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: MESSAGE TEMPLATE */}
          {section === 'template' && (
            <form onSubmit={handleSaveTemplate} className="ap-card space-y-4 p-6">
              <div>
                <h2 className="text-base font-bold text-[#1A1B21]">Sample Outreach Message</h2>
                <p className="mt-0.5 text-xs text-[#444651]">
                  Write once — ApplyPilot automatically fills in each job’s role, company, matching skills, and linked projects.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Email Subject</label>
                <input type="text" value={templateSubject} onChange={(e) => setTemplateSubject(e.target.value)} className="ap-field" />
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#1A1B21]">Message Body</label>
                  <div className="flex flex-wrap gap-1">
                    {TEMPLATE_CHIPS.map((chip) => (
                      <button
                        key={chip.token}
                        type="button"
                        onClick={() =>
                          setTemplateBody((prev) =>
                            !prev || prev.endsWith(' ') || prev.endsWith('\n')
                              ? `${prev}${chip.token}`
                              : `${prev} ${chip.token}`,
                          )
                        }
                        className="rounded-full bg-[#EFF0FF] px-2.5 py-0.5 text-[10px] font-semibold text-[#00236F] hover:bg-[#E0E4FF]"
                      >
                        + {chip.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea rows={10} value={templateBody} onChange={(e) => setTemplateBody(e.target.value)} className="ap-field leading-relaxed" />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[#444651]">Manual send mode:</span>
                  <select value={sendMode} onChange={(e) => setSendMode(e.target.value as EmailSendMode)} className="ap-field w-auto py-1.5">
                    <option value="review">Review before sending (recommended)</option>
                    <option value="auto">Auto-send when scanning</option>
                  </select>
                </div>
                <button type="submit" disabled={saving} className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#00236F] px-5 py-2 text-xs font-bold text-white hover:bg-[#1E3A8A] disabled:opacity-50">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  <span>Save Template</span>
                </button>
              </div>
            </form>
          )}

          {/* SECTION 4: RESUMES & PROJECTS */}
          {section === 'resumes' && <ResumesAndProjectsTab onNotice={setNotice} />}

          {/* SECTION 5: REFERRALS & Q&A */}
          {section === 'referrals' && <ReferralsAndQaTab onNotice={setNotice} />}
        </div>
      </div>
    </div>
  );
}
