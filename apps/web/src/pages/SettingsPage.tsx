import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  FolderGit2,
  Loader2,
  Mail,
  Save,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { ReferralsAndQaTab, ResumesAndProjectsTab } from '../components/SettingsPowerTabs';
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

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function formatHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12:00 AM';
  if (h < 12) return `${h}:00 AM`;
  if (h === 12) return '12:00 PM';
  return `${h - 12}:00 PM`;
}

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
      : 'email',
  );

  const [loading, setLoading] = useState(true);
  const [presets, setPresets] = useState<SmtpPreset[]>([]);
  const [settings, setSettings] = useState<EmailOutreachSettingsView | null>(null);
  const [hasResume, setHasResume] = useState(false);
  const [resumeFilename, setResumeFilename] = useState('');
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
  const [scanEndHour, setScanEndHour] = useState(7);
  const [automationPlatforms, setAutomationPlatforms] = useState<PlatformName[]>(['linkedin']);
  const [keywordsText, setKeywordsText] = useState('');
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
  const [sendWindowEndHour, setSendWindowEndHour] = useState(12);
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
      setScanEndHour(s.scanEndHour);
      setAutomationPlatforms(s.automationPlatforms.length > 0 ? s.automationPlatforms : ['linkedin']);
      setKeywordsText(s.automationKeywords.join(', '));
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
      setSendWindowEndHour(s.sendWindowEndHour ?? 12);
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
        const res = await api.outreachGetSettings();
        if (!active) return;
        setPresets(res.presets);
        setHasResume(res.hasResume);
        setResumeFilename(res.resumeFilename);
        hydrate(res.settings, res.imapDefaults);
      } catch (err) {
        if (!active) return;
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to load settings.',
        });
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
    setSearchParams(next === 'email' ? {} : { tab: next }, { replace: true });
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
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save email settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAutopilot = async (enabledOverride?: boolean) => {
    setSaving(true);
    setNotice(null);
    const nextEnabled = enabledOverride !== undefined ? enabledOverride : automationEnabled;
    try {
      const keywords = keywordsText
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12);
      const atsBoardTargets = atsTargetsText
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 30);
      const res = await api.automationSaveConfig({
        automationEnabled: nextEnabled,
        automationTimezone,
        scanStartHour: Number(scanStartHour),
        scanEndHour: Number(scanEndHour),
        automationPlatforms: automationPlatforms.length > 0 ? automationPlatforms : ['linkedin'],
        automationKeywords: keywords,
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
        sendWindowEndHour: Number(sendWindowEndHour),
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
      setNotice({
        kind: nextEnabled ? 'success' : 'warning',
        text: nextEnabled
          ? `Autopilot ON: scans ${formatHour(scanStartHour)}–${formatHour(scanEndHour)}, then emails matching jobs automatically.`
          : 'Autopilot settings saved (currently OFF).',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save autopilot settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTemplate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.outreachSaveSettings({
        templateSubject,
        templateBody,
        sendMode,
      });
      hydrate(res.settings);
      setNotice({ kind: 'success', text: 'Message template saved.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save template.',
      });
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
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not send test digest.',
      });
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
          : 'No push alerts succeeded — save SMTP, Telegram, or Webhook settings first.',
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

  const activePreset = presets.find((p) => p.id === selectedPresetId);
  const linkedInSaved = platforms.some((p) => p.platform === 'linkedin' && p.sessionSaved);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-8 sm:px-6">
        <div className="ap-card h-24 animate-pulse bg-white/80" />
        <div className="ap-card h-96 animate-pulse bg-white/80" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
      {/* Compact Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Settings</h1>
          <p className="text-xs text-slate-500">
            One place for your email account, daily 4 AM autopilot, alerts, and message template.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 ring-1 ${
              hasResume
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : 'bg-amber-50 text-amber-800 ring-amber-200'
            }`}
          >
            <FileText className="h-3 w-3" />
            <span>{hasResume ? resumeFilename : 'Upload Resume'}</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/platform/linkedin')}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 ring-1 ${
              linkedInSaved
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : 'bg-amber-50 text-amber-800 ring-amber-200'
            }`}
          >
            <ShieldCheck className="h-3 w-3" />
            <span>LinkedIn {linkedInSaved ? 'Saved' : 'Sign In'}</span>
          </button>
        </div>
      </div>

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

      {/* Clean 5-Tab Layout */}
      <div className="grid gap-5 md:grid-cols-12">
        <nav className="flex gap-1.5 overflow-x-auto pb-1 md:col-span-3 md:flex-col md:overflow-visible md:pb-0">
          {[
            { id: 'email' as const, label: 'Email Connection', desc: 'Gmail / Outlook', icon: Mail },
            { id: 'autopilot' as const, label: '4 AM Autopilot', desc: automationEnabled ? 'Active' : 'Off', icon: Bot },
            { id: 'template' as const, label: 'Message Template', desc: 'Sample email', icon: Sparkles },
            { id: 'resumes' as const, label: 'Resumes & Projects', desc: 'Auto-pick & proof', icon: FolderGit2 },
            { id: 'referrals' as const, label: 'Referrals & Q&A', desc: 'CSV & pitches', icon: Users },
          ].map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => changeSection(item.id)}
                className={`flex flex-1 items-center gap-3 rounded-2xl px-4 py-3 text-left transition-all md:flex-none ${
                  active
                    ? 'bg-[#204887] text-white shadow-sm'
                    : 'bg-white text-slate-700 ring-1 ring-slate-200/70 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold">{item.label}</div>
                  <div className={`hidden text-[10px] sm:block ${active ? 'text-white/75' : 'text-slate-400'}`}>
                    {item.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="md:col-span-9">
          {/* SECTION 1: EMAIL CONNECTION */}
          {section === 'email' && (
            <form onSubmit={handleSaveAndVerifyEmail} className="ap-card space-y-5 p-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Connect Your Email</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Choose your provider, enter your email and App Password — we configure SMTP &amp; IMAP automatically.
                  </p>
                </div>
                {settings?.isConfigured && (
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                    Connected
                  </span>
                )}
              </div>

              {/* Provider Cards */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {presets.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  const shortLabel = preset.label.split(' ')[0] ?? preset.label;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`rounded-xl px-3 py-2.5 text-xs font-bold ring-1 transition-all ${
                        active
                          ? 'bg-[#eef4ff] text-[#204887] ring-[#204887]'
                          : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>

              {activePreset?.note && (
                <p className="rounded-xl bg-[#f5f8ff] px-3.5 py-2.5 text-[11px] text-slate-600">
                  {activePreset.note}
                </p>
              )}

              {/* Simple 2-Field Core Form */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Your Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={smtpUser}
                    onChange={(e) => {
                      setSmtpUser(e.target.value);
                      if (!fromEmail || fromEmail === smtpUser) setFromEmail(e.target.value);
                    }}
                    placeholder="you@gmail.com"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    App Password {settings?.hasSmtpPassword && <span className="font-normal text-emerald-700">(saved)</span>}
                  </label>
                  <input
                    type="password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder={
                      settings?.hasSmtpPassword
                        ? 'Leave blank to keep saved password'
                        : '16-character App Password'
                    }
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
              </div>

              {/* Collapsed Advanced SMTP & IMAP */}
              <div className="rounded-2xl bg-slate-50/80 ring-1 ring-slate-200/70">
                <button
                  type="button"
                  onClick={() => setShowAdvancedEmail((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-slate-700"
                >
                  <span>Advanced Server Settings (SMTP / IMAP / Sender Name)</span>
                  {showAdvancedEmail ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
                {showAdvancedEmail && (
                  <div className="grid gap-3 border-t border-slate-200/70 p-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Sender Name</label>
                      <input
                        type="text"
                        value={fromName}
                        onChange={(e) => setFromName(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">From / Reply-To Email</label>
                      <input
                        type="email"
                        value={fromEmail}
                        onChange={(e) => setFromEmail(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">SMTP Host</label>
                      <input
                        type="text"
                        value={smtpHost}
                        onChange={(e) => setSmtpHost(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-600">SMTP Port</label>
                        <input
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value))}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                        />
                      </div>
                      <label className="mt-5 inline-flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={smtpSecure}
                          onChange={(e) => setSmtpSecure(e.target.checked)}
                          className="rounded border-slate-300 text-[#204887]"
                        />
                        SSL/TLS
                      </label>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">IMAP Host (Replies)</label>
                      <input
                        type="text"
                        value={imapHost}
                        onChange={(e) => setImapHost(e.target.value)}
                        placeholder="imap.gmail.com"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">IMAP Port</label>
                      <input
                        type="number"
                        value={imapPort}
                        onChange={(e) => setImapPort(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-400">
                  Encrypted at rest with AES-256-GCM.
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={testingDigest || !settings?.isConfigured}
                    onClick={() => void handleTestDigest()}
                    className="ap-press inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                  >
                    {testingDigest && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Send Test Digest</span>
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-5 py-2 text-xs font-bold text-white hover:bg-[#193b70] disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Save &amp; Verify</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* SECTION 2: 4 AM AUTOPILOT */}
          {section === 'autopilot' && (
            <div className="ap-card space-y-5 p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Daily Autopilot Schedule</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Scans hiring posts from {formatHour(scanStartHour)} to {formatHour(scanEndHour)}, then emails matching jobs automatically — even if you’re logged out.
                  </p>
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
                  className={`ap-press inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-bold ring-1 ${
                    automationEnabled
                      ? 'bg-emerald-600 text-white ring-emerald-700/20'
                      : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`relative inline-flex h-4 w-8 items-center rounded-full ${
                      automationEnabled ? 'bg-white/25' : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                        automationEnabled ? 'translate-x-[17px]' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                  <span>{automationEnabled ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Timezone</label>
                  <select
                    value={automationTimezone}
                    onChange={(e) => setAutomationTimezone(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  >
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>{tz.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Start Scanning</label>
                  <select
                    value={scanStartHour}
                    onChange={(e) => setScanStartHour(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  >
                    {HOURS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Start Applying</label>
                  <select
                    value={scanEndHour}
                    onChange={(e) => setScanEndHour(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  >
                    {HOURS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Job Search Keywords <span className="font-normal text-slate-400">(blank = uses your Profile roles)</span>
                </label>
                <input
                  type="text"
                  value={keywordsText}
                  onChange={(e) => setKeywordsText(e.target.value)}
                  placeholder="hiring react developer email, hiring full stack engineer"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">Platforms to Scan</label>
                <div className="flex flex-wrap gap-1.5">
                  {platforms.map((p) => {
                    const selected = automationPlatforms.includes(p.platform);
                    return (
                      <button
                        key={p.platform}
                        type="button"
                        onClick={() => togglePlatform(p.platform)}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold ring-1 transition-colors ${
                          selected
                            ? 'bg-[#204887] text-white ring-[#204887]'
                            : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {p.meta.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {[
                  { label: 'Attach my resume PDF', checked: attachResume, onChange: setAttachResume },
                  { label: 'Auto-pick best matching resume variant', checked: autoPickResume, onChange: setAutoPickResume },
                  { label: 'Auto-attach tailored cover letter PDF', checked: autoAttachCoverLetter, onChange: setAutoAttachCoverLetter },
                  { label: 'Auto-follow-up unanswered threads', checked: followUpEnabled, onChange: setFollowUpEnabled },
                  { label: 'Pre-flight DNS/MX & typo check', checked: preflightMxEnabled, onChange: setPreflightMxEnabled },
                  { label: 'Warm-up daily cap ramp', checked: warmupEnabled, onChange: setWarmupEnabled },
                  { label: 'Restrict scheduled sends to window', checked: sendWindowEnabled, onChange: setSendWindowEnabled },
                  { label: 'Scan IMAP job-alert emails', checked: jobAlertImapEnabled, onChange: setJobAlertImapEnabled },
                  { label: 'Email me a morning summary & alerts', checked: digestEmailEnabled, onChange: setDigestEmailEnabled },
                  { label: 'Auto-check inbox for recruiter replies', checked: imapSyncEnabled, onChange: setImapSyncEnabled },
                  { label: 'Personalize messages with AI (if key set)', checked: useLlmPersonalize, onChange: setUseLlmPersonalize },
                ].map((opt) => (
                  <label
                    key={opt.label}
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-slate-50/80 px-3.5 py-2.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200/70"
                  >
                    <input
                      type="checkbox"
                      checked={opt.checked}
                      onChange={(e) => opt.onChange(e.target.checked)}
                      className="rounded border-slate-300 text-[#204887]"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>

              {/* Collapsed Advanced Limits */}
              <div className="rounded-2xl bg-slate-50/80 ring-1 ring-slate-200/70">
                <button
                  type="button"
                  onClick={() => setShowAdvancedAutopilot((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-slate-700"
                >
                  <span>Advanced Limits &amp; Match Filter</span>
                  {showAdvancedAutopilot ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
                {showAdvancedAutopilot && (
                  <div className="grid gap-3 border-t border-slate-200/70 p-4 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Daily Email Cap</label>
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
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Delay Between Emails (sec)</label>
                      <input
                        type="number"
                        min={0}
                        max={300}
                        value={minDelaySeconds}
                        onChange={(e) => setMinDelaySeconds(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Min Match Score (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={minMatchScore}
                        onChange={(e) => setMinMatchScore(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Scroll Depth (0–6)</label>
                      <input
                        type="number"
                        min={0}
                        max={6}
                        value={maxScrolls}
                        onChange={(e) => setMaxScrolls(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Alert Email (blank = same as SMTP)</label>
                      <input
                        type="email"
                        value={digestRecipientEmail}
                        onChange={(e) => setDigestRecipientEmail(e.target.value)}
                        placeholder="you@gmail.com"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Follow-up After (days)</label>
                      <input type="number" min={1} max={30} value={followUpDays} onChange={(e) => setFollowUpDays(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Max Follow-Ups (1–3)</label>
                      <input type="number" min={1} max={3} value={maxFollowUps} onChange={(e) => setMaxFollowUps(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Max Job Age (days)</label>
                      <input type="number" min={1} max={180} value={maxJobAgeDays} onChange={(e) => setMaxJobAgeDays(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Warm-up Start Cap</label>
                      <input type="number" min={1} max={100} value={warmupStartCap} onChange={(e) => setWarmupStartCap(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Warm-up Step / Day</label>
                      <input type="number" min={1} max={50} value={warmupStepPerDay} onChange={(e) => setWarmupStepPerDay(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-600">Window Start</label>
                        <select value={sendWindowStartHour} onChange={(e) => setSendWindowStartHour(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs outline-none focus:border-[#204887]">
                          {HOURS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-600">Window End</label>
                        <select value={sendWindowEndHour} onChange={(e) => setSendWindowEndHour(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs outline-none focus:border-[#204887]">
                          {HOURS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Min Salary (INR LPA)</label>
                      <input type="number" min={0} max={200} value={minExpectedInrLpa} onChange={(e) => setMinExpectedInrLpa(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Min Salary (USD / yr)</label>
                      <input type="number" min={0} max={1000000} value={minExpectedUsdAnnual} onChange={(e) => setMinExpectedUsdAnnual(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">ATS Board Targets (comma-separated: greenhouse:stripe, lever:postman, ashby:linear)</label>
                      <input type="text" value={atsTargetsText} onChange={(e) => setAtsTargetsText(e.target.value)} placeholder="greenhouse:stripe, ashby:linear" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <div className="mb-1 text-[11px] font-semibold text-slate-600">Scheduled Public Job Feeds</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'] as const).map((feed) => {
                          const active = publicFeedsEnabled.includes(feed);
                          return (
                            <button key={feed} type="button" onClick={() => togglePublicFeed(feed)} className={`rounded-full px-3 py-1 text-[11px] font-semibold ring-1 ${active ? 'bg-[#204887] text-white ring-[#204887]' : 'bg-white text-slate-600 ring-slate-200'}`}>
                              {feed}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Follow-Up Template (optional)</label>
                      <textarea rows={3} value={followUpTemplate} onChange={(e) => setFollowUpTemplate(e.target.value)} placeholder="Hi {{greeting}}, gently following up on my application..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Telegram Bot Token {settings?.hasTelegramBotToken && <span className="font-normal text-emerald-700">(saved)</span>}
                      </label>
                      <input type="password" value={telegramBotToken} onChange={(e) => setTelegramBotToken(e.target.value)} placeholder={settings?.hasTelegramBotToken ? 'Leave blank to keep saved' : '123456:ABC...'} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Telegram Chat ID</label>
                      <input type="text" value={telegramChatId} onChange={(e) => setTelegramChatId(e.target.value)} placeholder="987654321" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">Alert Webhook URL (Slack / Discord / ntfy)</label>
                      <input type="url" value={alertWebhookUrl} onChange={(e) => setAlertWebhookUrl(e.target.value)} placeholder="https://ntfy.sh/your-topic" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]" />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={testingAlerts}
                  onClick={() => void handleTestPushAlerts()}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                >
                  {testingAlerts && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Test Push Alerts</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveAutopilot()}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-5 py-2 text-xs font-bold text-white hover:bg-[#193b70] disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  <span>Save Autopilot Settings</span>
                </button>
              </div>
            </div>
          )}

          {/* SECTION 3: MESSAGE TEMPLATE */}
          {section === 'template' && (
            <form onSubmit={handleSaveTemplate} className="ap-card space-y-4 p-6">
              <div>
                <h2 className="text-base font-bold text-slate-900">Sample Outreach Message</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Write once — ApplyPilot automatically swaps in the job’s role, company, and matching skills for every email.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Email Subject</label>
                <input
                  type="text"
                  value={templateSubject}
                  onChange={(e) => setTemplateSubject(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">Message Body</label>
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
                        className="rounded-full bg-[#eef4ff] px-2.5 py-0.5 text-[10px] font-semibold text-[#204887] hover:bg-[#dce8ff]"
                      >
                        + {chip.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={10}
                  value={templateBody}
                  onChange={(e) => setTemplateBody(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs leading-relaxed outline-none focus:border-[#204887]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-600">Manual send mode:</span>
                  <select
                    value={sendMode}
                    onChange={(e) => setSendMode(e.target.value as EmailSendMode)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-[#204887]"
                  >
                    <option value="review">Review before sending (recommended)</option>
                    <option value="auto">Auto-send when scanning</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-5 py-2 text-xs font-bold text-white hover:bg-[#193b70] disabled:opacity-50"
                >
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
