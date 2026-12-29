import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mail,
  Plus,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { DomainAndSafetyToolsCard } from '../components/OutreachDiscoveryCards';
import { splitDelimitedOutsideParens } from '../lib/ui-format';
import type {
  CandidateProfile,
  EmailOutreachSettingsView,
  EmailSendMode,
  PlatformName,
  PlatformSummary,
  EmailTransportType,
  PublicFeedId,
  SmtpPreset,
} from '../types';

type SettingsSection = 'email' | 'autopilot' | 'template';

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
    <div className="flex items-center justify-between gap-3 rounded-[16px] border border-line bg-well px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="text-xs font-semibold text-ink">{label}</div>
        {hint && <div className="text-xs text-muted">{hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        aria-label={label}
        className="ap-switch"
      />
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
    initialTab === 'email' || initialTab === 'autopilot' || initialTab === 'template'
      ? initialTab
      : 'email',
  );

  const [loading, setLoading] = useState(true);
  const [presets, setPresets] = useState<SmtpPreset[]>([]);
  const [settings, setSettings] = useState<EmailOutreachSettingsView | null>(null);
  const [hasResume, setHasResume] = useState(false);
  const [resumeCount, setResumeCount] = useState(0);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Email / HTTPS API / SMTP / IMAP
  const [emailTransport, setEmailTransport] = useState<EmailTransportType>('smtp');
  const [gmailClientId, setGmailClientId] = useState('');
  const [gmailClientSecret, setGmailClientSecret] = useState('');
  const [gmailRefreshToken, setGmailRefreshToken] = useState('');
  const [brevoApiKey, setBrevoApiKey] = useState('');
  const [connectingGmail, setConnectingGmail] = useState(false);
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

  // Targeting & Safety
  const [automationPlatforms, setAutomationPlatforms] = useState<PlatformName[]>(['linkedin', 'naukri']);
  const [keywordChips, setKeywordChips] = useState<string[]>([]);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [imapSyncEnabled, setImapSyncEnabled] = useState(false);
  const [attachResume, setAttachResume] = useState(true);
  const [useLlmPersonalize, setUseLlmPersonalize] = useState(true);
  const [sendMode, setSendMode] = useState<EmailSendMode>('review');
  const [dailyLimit, setDailyLimit] = useState(20);
  const [minDelaySeconds, setMinDelaySeconds] = useState(15);
  const [maxScrolls, setMaxScrolls] = useState(3);
  const [minMatchScore, setMinMatchScore] = useState(0);
  const [showAdvancedAutopilot, setShowAdvancedAutopilot] = useState(false);

  // Follow-ups, safety & feeds
  const [followUpEnabled, setFollowUpEnabled] = useState(false);
  const [followUpDays, setFollowUpDays] = useState(4);
  const [maxFollowUps, setMaxFollowUps] = useState(1);
  const [followUpTemplate, setFollowUpTemplate] = useState('');
  const [preflightMxEnabled, setPreflightMxEnabled] = useState(true);
  const [autoPickResume, setAutoPickResume] = useState(true);
  const [minExpectedInrLpa, setMinExpectedInrLpa] = useState(0);
  const [minExpectedUsdAnnual, setMinExpectedUsdAnnual] = useState(0);
  const [maxJobAgeDays, setMaxJobAgeDays] = useState(30);
  const [atsTargetsText, setAtsTargetsText] = useState('');
  const [publicFeedsEnabled, setPublicFeedsEnabled] = useState<PublicFeedId[]>([]);
  const [jobAlertImapEnabled, setJobAlertImapEnabled] = useState(false);

  // Template
  const [templateSubject, setTemplateSubject] = useState('');
  const [templateBody, setTemplateBody] = useState('');

  const [saving, setSaving] = useState(false);

  const hydrate = useCallback(
    (s: EmailOutreachSettingsView, imapDefaults?: { host: string; port: number; secure: boolean }) => {
      setSettings(s);
      setEmailTransport(s.emailTransport ?? 'smtp');
      setGmailClientId(s.gmailClientId ?? '');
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

      setAutomationPlatforms(s.automationPlatforms.length > 0 ? s.automationPlatforms : ['linkedin', 'naukri']);
      setKeywordChips(s.automationKeywords);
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
      setPreflightMxEnabled(s.preflightMxEnabled ?? true);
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
        const [res, resumesRes] = await Promise.all([
          api.outreachGetSettings(),
          api.resumesList().catch(() => ({ resumes: [] })),
        ]);
        if (!active) return;
        setPresets(res.presets);
        setHasResume(res.hasResume);
        setResumeCount(resumesRes.resumes.length + (res.hasResume ? 1 : 0));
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

  useEffect(() => {
    const gmailStatus = searchParams.get('gmail');
    const gmailErr = searchParams.get('gmail_error');
    if (gmailStatus === 'connected') {
      setNotice({ kind: 'success', text: 'Gmail API connected over HTTPS (port 443). Ready to send on Railway Hobby!' });
      const next = new URLSearchParams(searchParams);
      next.delete('gmail');
      setSearchParams(next, { replace: true });
    } else if (gmailErr) {
      setNotice({ kind: 'error', text: gmailErr });
      const next = new URLSearchParams(searchParams);
      next.delete('gmail_error');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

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

  const handleConnectGmailOAuth = async () => {
    setConnectingGmail(true);
    setNotice(null);
    try {
      // Save Client ID / Secret first if user entered them in the form
      if (gmailClientId.trim() || gmailClientSecret.trim() || fromEmail.trim() || fromName.trim()) {
        const saved = await api.outreachSaveSettings({
          emailTransport: 'gmail_api',
          ...(gmailClientId.trim() ? { gmailClientId: gmailClientId.trim() } : {}),
          ...(gmailClientSecret.trim() ? { gmailClientSecret: gmailClientSecret.trim() } : {}),
          fromName: fromName.trim() || profile.fullName,
          fromEmail: fromEmail.trim() || smtpUser.trim() || profile.email,
        });
        hydrate(saved.settings);
        setGmailClientSecret('');
      }
      const { authUrl } = await api.outreachGetGmailAuthUrl();
      window.location.href = authUrl;
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not start Gmail OAuth flow.',
      });
      setConnectingGmail(false);
    }
  };

  const handleSaveAndVerifyEmail = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const effectiveFrom = (fromEmail || smtpUser || profile.email).trim();
      const saved = await api.outreachSaveSettings({
        emailTransport,
        gmailClientId: gmailClientId.trim() || undefined,
        gmailClientSecret: gmailClientSecret.trim() || undefined,
        gmailRefreshToken: gmailRefreshToken.trim() || undefined,
        brevoApiKey: brevoApiKey.trim() || undefined,
        smtpHost,
        smtpPort: Number(smtpPort) || 465,
        smtpSecure,
        smtpUser: smtpUser.trim() || effectiveFrom,
        smtpPass: smtpPass.trim() ? smtpPass.trim() : undefined,
        fromName: fromName.trim() || profile.fullName,
        fromEmail: effectiveFrom,
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort) || 993,
        imapSecure: true,
      });
      hydrate(saved.settings);
      setSmtpPass('');
      setGmailClientSecret('');
      setGmailRefreshToken('');
      setBrevoApiKey('');

      const verify = await api.outreachTestSettings({
        emailTransport,
        smtpHost,
        smtpPort: Number(smtpPort) || 465,
        smtpSecure,
        smtpUser: smtpUser.trim() || effectiveFrom,
        fromName: fromName.trim() || profile.fullName,
        fromEmail: effectiveFrom,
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

  const handleSaveAutopilot = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const atsBoardTargets = atsTargetsText
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 30);
      const res = await api.automationSaveConfig({
        automationEnabled: false,
        automationPlatforms: automationPlatforms.length > 0 ? automationPlatforms : ['linkedin', 'naukri'],
        automationKeywords: keywordChips.slice(0, 12),
        automationMaxScrolls: Number(maxScrolls),
        dailyLimit: Number(dailyLimit),
        minDelaySeconds: Number(minDelaySeconds),
        attachResume,
        useLlmPersonalize,
        imapSyncEnabled,
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort) || 993,
        imapSecure: true,
        minMatchScore: Number(minMatchScore) || 0,
        followUpEnabled,
        followUpDays: Number(followUpDays) || 4,
        maxFollowUps: Number(maxFollowUps) || 1,
        followUpTemplate: followUpTemplate.trim() || undefined,
        sendWindowEnabled: false,
        preflightMxEnabled,
        autoPickResume,
        minExpectedInrLpa: Number(minExpectedInrLpa) || 0,
        minExpectedUsdAnnual: Number(minExpectedUsdAnnual) || 0,
        maxJobAgeDays: Number(maxJobAgeDays) || 30,
        atsBoardTargets,
        publicFeedsEnabled,
        jobAlertImapEnabled,
      });
      hydrate(res.settings);
      setNotice({
        kind: 'success',
        text: 'Targeting & safety settings saved.',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save settings.' });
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
  const readyCount = [hasResume, Boolean(settings?.isConfigured), linkedInSaved].filter(Boolean).length;

  if (loading) {
    return (
      <div className="space-y-3.5">
        <div className="ap-card h-16 animate-pulse bg-white/80" />
        <div className="ap-card h-96 animate-pulse bg-white/80" />
      </div>
    );
  }

  return (
    <div className="gp-animate-fade-up space-y-3.5">
      {/* Compact Header */}
      <header className="ap-page-head">
        <div>
          <h1>Settings</h1>
          <p>Your keys and passwords are stored encrypted. {readyCount} of 3 ready.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`ap-chip ${settings?.isConfigured ? 'bg-ok text-ok-ink' : 'bg-need text-need-ink'}`}>
              {settings?.isConfigured ? 'Email connected' : 'Email not connected'}
            </span>
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className="ap-btn ap-btn-sm ap-btn-secondary"
          >
            Resumes ({resumeCount})
          </button>
        </div>
      </header>

      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-[24px] px-4 py-3 text-xs font-medium ring-1 ${
            notice.kind === 'success'
              ? 'bg-ok text-ok-ink ring-transparent'
              : notice.kind === 'warning'
                ? 'bg-peach text-ink ring-pri-line'
                : 'bg-bad text-bad-ink ring-bad-ink/20'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-nav" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-xs font-semibold opacity-75 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {/* Balanced 2-Column Settings Workspace */}
      <div className="grid gap-4 min-[1181px]:grid-cols-[230px_minmax(0,1fr)]">
        {/* Left Navigation + Pinned Trust & Safety Card */}
        <div className="flex flex-col gap-4">
          <nav className="ap-side" aria-label="Settings sections">
            {[
              {
                id: 'email' as const,
                label: 'Email and replies',
                badge: settings?.isConfigured ? 'Verified' : 'Setup',
                badgeTone: settings?.isConfigured ? 'green' : 'amber',
              },
              {
                id: 'autopilot' as const,
                label: 'Targeting and safety',
                badge: `${automationPlatforms.length} portal${automationPlatforms.length === 1 ? '' : 's'}`,
                badgeTone: 'blue',
              },
              {
                id: 'template' as const,
                label: 'Message templates',
                badge: sendMode === 'auto' ? 'Auto' : 'Review',
                badgeTone: 'slate',
              },
            ].map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => changeSection(item.id)}
                  aria-selected={active}
                  role="tab"
                  className="ap-side-item"
                >
                  <span className="flex items-center justify-between gap-2.5">
                    <span>{item.label}</span>
                    {item.id === 'email' && (
                      <span className={`text-xs font-medium ${item.badgeTone === 'amber' ? 'text-link' : 'text-muted'}`}>{item.badge}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Pinned Trust & Safety Card */}
          <div className="ap-card hidden space-y-2 p-4 min-[1181px]:block">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ok text-ok-ink">
                <ShieldCheck className="h-3.5 w-3.5" />
              </span>
              <span>Trust &amp; Safety</span>
            </div>
            <p className="text-xs leading-relaxed text-nav">
              Read-only inbox access · Never bypasses CAPTCHAs. Every outreach batch respects your daily cap and human-in-the-loop pause rules.
            </p>
          </div>
        </div>

        {/* Right Content Pane */}
        <div className="min-w-0 space-y-4">
          {/* SECTION 1: EMAIL CONNECTION & SAFETY CHECK */}
          {section === 'email' && (
            <div className="space-y-4">
              <form onSubmit={handleSaveAndVerifyEmail} className="ap-card space-y-5 p-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-ink">Connect Your Email</h2>
                  <p className="mt-0.5 text-xs text-nav">
                    Pick your provider, enter your email and App Password — SMTP and read-only reply sync configure automatically.
                  </p>
                </div>
                {settings?.isConfigured && (
                  <span className="shrink-0 rounded-full bg-ok px-2.5 py-1 text-xs font-semibold text-ok-ink ">
                    Connected
                  </span>
                )}
              </div>

              {/* Sending method selector: HTTPS (works on Railway Hobby) vs SMTP (local / Railway Pro) */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-ink">Sending Method</div>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      { id: 'gmail_api', label: 'Gmail API (HTTPS · Free)', hint: 'Works on Railway Hobby & sends from your real Gmail.' },
                      { id: 'brevo_api', label: 'Brevo API (HTTPS · 300/day)', hint: 'Free API key on port 443. Best with a custom domain.' },
                      { id: 'smtp', label: 'SMTP (App Password)', hint: 'Works locally or on Railway Pro (ports 465/587).' },
                    ] as const
                  ).map((opt) => {
                    const active = emailTransport === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setEmailTransport(opt.id)}
                        className={`rounded-[16px] px-3 py-2.5 text-left ring-1 transition ${
                          active
                            ? 'bg-peach text-link ring-pri-line'
                            : 'bg-white text-nav ring-line hover:bg-soft'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div className="mt-0.5 text-[11px] font-normal text-muted">{opt.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {emailTransport === 'gmail_api' && (
                <div className="space-y-3 rounded-[16px] border border-pri-line bg-peach/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold text-ink">
                        Gmail API over HTTPS (Port 443) {settings?.hasGmailRefreshToken && <span className="font-normal text-link">(connected)</span>}
                      </div>
                      <p className="text-xs text-muted">
                        Free, never blocked on Railway Hobby, and lands in your real Gmail Sent folder with proper DKIM/DMARC.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={connectingGmail}
                      onClick={() => void handleConnectGmailOAuth()}
                      className="ap-btn ap-btn-sm ap-btn-primary shrink-0"
                    >
                      {connectingGmail ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                      <span>{settings?.hasGmailRefreshToken ? 'Reconnect Gmail' : 'Connect Gmail'}</span>
                    </button>
                  </div>

                  <div className="text-[11px] text-nav">
                    One-time Google Cloud Console OAuth redirect URI:{' '}
                    <code className="rounded bg-white px-1.5 py-0.5 text-[11px]">{`${window.location.origin}/api/outreach/gmail/callback`}</code>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="gmail-from-email" className="mb-1 block text-xs font-semibold text-ink">Gmail Address</label>
                      <input
                        id="gmail-from-email"
                        type="email"
                        value={fromEmail}
                        onChange={(e) => setFromEmail(e.target.value)}
                        placeholder="you@gmail.com"
                        className="ap-field bg-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="gmail-from-name" className="mb-1 block text-xs font-semibold text-ink">Sender Name</label>
                      <input
                        id="gmail-from-name"
                        type="text"
                        value={fromName}
                        onChange={(e) => setFromName(e.target.value)}
                        className="ap-field bg-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="gmail-client-id" className="mb-1 block text-xs font-semibold text-ink">
                        Google OAuth Client ID {settings?.gmailOAuthReady && !gmailClientId && <span className="font-normal text-link">(server default active)</span>}
                      </label>
                      <input
                        id="gmail-client-id"
                        type="text"
                        value={gmailClientId}
                        onChange={(e) => setGmailClientId(e.target.value)}
                        placeholder="123456.apps.googleusercontent.com"
                        className="ap-field bg-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="gmail-client-secret" className="mb-1 block text-xs font-semibold text-ink">
                        Google OAuth Client Secret {settings?.hasGmailClientSecret && <span className="font-normal text-link">(saved)</span>}
                      </label>
                      <input
                        id="gmail-client-secret"
                        type="password"
                        value={gmailClientSecret}
                        onChange={(e) => setGmailClientSecret(e.target.value)}
                        placeholder={settings?.hasGmailClientSecret ? 'Leave blank to keep saved secret' : 'GOCSPX-...'}
                        className="ap-field bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="gmail-refresh-token" className="mb-1 block text-xs font-semibold text-ink">
                        Refresh Token (filled automatically by Connect Gmail) {settings?.hasGmailRefreshToken && <span className="font-normal text-link">(saved)</span>}
                      </label>
                      <input
                        id="gmail-refresh-token"
                        type="password"
                        value={gmailRefreshToken}
                        onChange={(e) => setGmailRefreshToken(e.target.value)}
                        placeholder={settings?.hasGmailRefreshToken ? 'Leave blank to keep connected token' : 'Optional: paste refresh token directly'}
                        className="ap-field bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {emailTransport === 'brevo_api' && (
                <div className="space-y-3 rounded-[16px] border border-pri-line bg-peach/40 p-4">
                  <p className="text-xs text-nav">
                    Free tier up to <strong>300 emails/day</strong> over HTTPS port 443 (never blocked on Railway Hobby). Note: a verified custom domain delivers much better than a personal <code>@gmail.com</code> address.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="brevo-from-email" className="mb-1 block text-xs font-semibold text-ink">Verified Sender Email</label>
                      <input
                        id="brevo-from-email"
                        type="email"
                        value={fromEmail}
                        onChange={(e) => setFromEmail(e.target.value)}
                        placeholder="you@yourdomain.com"
                        className="ap-field bg-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="brevo-from-name" className="mb-1 block text-xs font-semibold text-ink">Sender Name</label>
                      <input
                        id="brevo-from-name"
                        type="text"
                        value={fromName}
                        onChange={(e) => setFromName(e.target.value)}
                        className="ap-field bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="brevo-api-key" className="mb-1 block text-xs font-semibold text-ink">
                        Brevo API Key {settings?.hasBrevoApiKey && <span className="font-normal text-link">(saved)</span>}
                      </label>
                      <input
                        id="brevo-api-key"
                        type="password"
                        value={brevoApiKey}
                        onChange={(e) => setBrevoApiKey(e.target.value)}
                        placeholder={settings?.hasBrevoApiKey ? 'Leave blank to keep saved key' : 'xkeysib-...'}
                        className="ap-field bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {emailTransport === 'smtp' && (
              <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {presets.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  const shortLabel = preset.label.split(' ')[0] ?? preset.label;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`rounded-[16px] px-3 py-2.5 text-xs font-semibold ring-1 transition ${
                        active
                          ? 'bg-peach text-link ring-pri-line'
                          : 'bg-white text-nav ring-line hover:bg-soft'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>

              {activePreset?.note && (
                <p className="rounded-[16px] border border-pri-line bg-peach/55 px-3.5 py-2.5 text-xs text-nav">
                  {activePreset.note}
                </p>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Your Email Address</label>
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
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    App Password {settings?.hasSmtpPassword && <span className="font-normal text-link">(saved)</span>}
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
              </>
              )}

              <div className="rounded-[16px] border border-line bg-well">
                <button
                  type="button"
                  onClick={() => setShowAdvancedEmail((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-ink"
                >
                  <span>Advanced Server Settings (SMTP / IMAP / Sender Name)</span>
                  {showAdvancedEmail ? <ChevronUp className="h-4 w-4 text-muted" /> : <ChevronDown className="h-4 w-4 text-muted" />}
                </button>
                {showAdvancedEmail && (
                  <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-nav">Sender Name</label>
                      <input type="text" value={fromName} onChange={(e) => setFromName(e.target.value)} className="ap-field bg-white" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-nav">From / Reply-To Email</label>
                      <input type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} className="ap-field bg-white" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-nav">SMTP Host</label>
                      <input type="text" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} className="ap-field bg-white" />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-nav">SMTP Port</label>
                        <input type="number" value={smtpPort} onChange={(e) => setSmtpPort(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <label className="mt-6 inline-flex items-center gap-2 text-xs text-nav">
                        <input type="checkbox" checked={smtpSecure} onChange={(e) => setSmtpSecure(e.target.checked)} className="rounded accent-link" />
                        SSL/TLS
                      </label>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-nav">IMAP Host (Replies)</label>
                      <input type="text" value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.gmail.com" className="ap-field bg-white" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-nav">IMAP Port</label>
                      <input type="number" value={imapPort} onChange={(e) => setImapPort(Number(e.target.value))} className="ap-field bg-white" />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="space-y-0.5 text-xs text-muted">
                  <div>Encrypted at rest with AES-256-GCM.</div>
                  <div>On Railway Free, Trial, or Hobby plans, outbound SMTP ports 465/587 are blocked by Railway — upgrade to Railway Pro (and redeploy) or run ApplyPilot locally.</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="ap-btn ap-btn-sm ap-btn-primary"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Save &amp; Verify</span>
                  </button>
                </div>
              </div>
            </form>
              <DomainAndSafetyToolsCard onDrafted={(n) => setNotice(n)} />
            </div>
          )}

          {/* SECTION 2: TARGETING & SAFETY (On-Demand Scan & Apply) */}
          {section === 'autopilot' && (
            <div className="space-y-4">
              {/* Card 1: Scan Keywords */}
              <div className="ap-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-peach text-link">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <div>
                      <h2 className="text-sm font-semibold text-ink">Search Keywords</h2>
                      <p className="text-xs text-muted">
                        Runs only when you click <span className="font-semibold text-ink">Scan jobs</span> or <span className="font-semibold text-ink">Run and apply</span> on the Dashboard.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Removable Role Keyword Chips */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-nav">Role Keywords:</span>
                    {keywordChips.map((kw) => (
                      <span
                        key={kw}
                        className="inline-flex items-center gap-1 rounded-full bg-peach px-2.5 py-0.5 text-xs font-semibold text-link"
                      >
                        <span>{kw}</span>
                        <button
                          type="button"
                          onClick={() => setKeywordChips((prev) => prev.filter((x) => x !== kw))}
                          aria-label={`Remove ${kw}`}
                          className="text-link/70 hover:text-link"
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
                        className="w-36 rounded-full border border-dashed border-line-strong bg-white px-3 py-1.5 text-xs outline-none focus:border-pri-line"
                      />
                      {keywordDraft.trim() && (
                        <button type="button" onClick={() => addKeyword(keywordDraft)} className="rounded-full bg-pri p-1 text-on-pri">
                          <Plus className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Card 2: Deliverability & Safety */}
              <div className="ap-card space-y-4 p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ok text-ok-ink">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <h2 className="text-sm font-semibold text-ink">Deliverability &amp; Safety</h2>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-[16px] border border-line bg-well p-3.5">
                    <label htmlFor="settings-daily-limit" className="block text-xs font-semibold text-nav">Daily Email Cap</label>
                    <input id="settings-daily-limit" type="number" min={1} max={200} value={dailyLimit} onChange={(e) => setDailyLimit(Number(e.target.value))} className="ap-field mt-1.5 bg-white" />
                  </div>
                  <div className="rounded-[16px] border border-line bg-well p-3.5">
                    <label htmlFor="settings-delay-sec" className="block text-xs font-semibold text-nav">Delay Between Emails (sec)</label>
                    <input id="settings-delay-sec" type="number" min={0} max={300} value={minDelaySeconds} onChange={(e) => setMinDelaySeconds(Number(e.target.value))} className="ap-field mt-1.5 bg-white" />
                  </div>
                  <div className="rounded-[16px] border border-line bg-well p-3.5">
                    <div className="text-xs font-semibold text-nav">Follow-Up Cadence</div>
                    <div className="mt-1 text-xs text-muted">Auto-cancels on reply</div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <input type="number" min={1} max={3} value={maxFollowUps} onChange={(e) => setMaxFollowUps(Number(e.target.value))} aria-label="Max follow-ups" className="w-14 rounded-[12px] border border-line bg-white px-2 py-1 text-xs tabular-nums" title="Max follow-ups" />
                      <span className="text-xs text-muted">× after</span>
                      <input type="number" min={1} max={30} value={followUpDays} onChange={(e) => setFollowUpDays(Number(e.target.value))} aria-label="Follow-up delay days" className="w-14 rounded-[12px] border border-line bg-white px-2 py-1 text-xs tabular-nums" title="Days delay" />
                      <span className="text-xs text-muted">d</span>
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
                    label="Auto-Follow-Up Unanswered Threads"
                    hint="Gently bump quiet applications after delay"
                    checked={followUpEnabled}
                    onChange={setFollowUpEnabled}
                  />
                </div>
              </div>

              {/* Card 3: Smart Targeting */}
              <div className="ap-card space-y-4 p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-peach text-link">
                    <SlidersHorizontal className="h-4 w-4" />
                  </span>
                  <h2 className="text-sm font-semibold text-ink">Smart Targeting</h2>
                </div>

                <div className="grid gap-3 lg:grid-cols-12">
                  <div className="rounded-[16px] border border-line bg-well p-3.5 lg:col-span-5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-nav">Minimum Match Score</span>
                      <span className="rounded-full bg-pri px-2 py-0.5 text-xs font-semibold text-on-pri tabular-nums">
                        {minMatchScore}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={minMatchScore}
                      onChange={(e) => setMinMatchScore(Number(e.target.value))}
                      className="mt-2.5 w-full accent-link"
                    />
                  </div>
                  <div className="rounded-[16px] border border-line bg-well p-3.5 lg:col-span-4">
                    <div className="text-xs font-semibold text-nav">Min Salary Filter</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <input type="number" min={0} max={200} value={minExpectedInrLpa} onChange={(e) => setMinExpectedInrLpa(Number(e.target.value))} className="w-full rounded-[14px] border border-line bg-white px-2 py-1 text-xs font-semibold tabular-nums" placeholder="LPA" title="INR LPA" />
                      <input type="number" min={0} max={1000000} value={minExpectedUsdAnnual} onChange={(e) => setMinExpectedUsdAnnual(Number(e.target.value))} className="w-full rounded-[14px] border border-line bg-white px-2 py-1 text-xs font-semibold tabular-nums" placeholder="USD" title="USD annual" />
                    </div>
                  </div>
                  <div className="rounded-[16px] border border-line bg-well p-3.5 lg:col-span-3">
                    <div className="text-xs font-semibold text-nav">Max Job Age (days)</div>
                    <input type="number" min={1} max={180} value={maxJobAgeDays} onChange={(e) => setMaxJobAgeDays(Number(e.target.value))} className="mt-1.5 w-full rounded-[14px] border border-line bg-white px-2.5 py-1 text-xs font-semibold tabular-nums" />
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ToggleRow label="Auto-Pick Best Resume" checked={autoPickResume} onChange={setAutoPickResume} />
                  <ToggleRow label="Attach Resume PDF" checked={attachResume} onChange={setAttachResume} />
                  <ToggleRow label="AI Message Personalization" checked={useLlmPersonalize} onChange={setUseLlmPersonalize} />
                  <ToggleRow label="Scan Job-Alert Emails" checked={jobAlertImapEnabled} onChange={setJobAlertImapEnabled} />
                </div>

                {/* Expandable Advanced Controls */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedAutopilot((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-link hover:underline"
                  >
                    <span>{showAdvancedAutopilot ? 'Hide' : 'Configure'} Platforms &amp; Boards</span>
                    {showAdvancedAutopilot ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {showAdvancedAutopilot && (
                  <div className="space-y-4 rounded-[16px] border border-line bg-well p-4">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-nav">Platforms to Scan</label>
                      <div className="flex flex-wrap gap-1.5">
                        {platforms.map((p) => {
                          const selected = automationPlatforms.includes(p.platform);
                          return (
                            <button
                              key={p.platform}
                              type="button"
                              onClick={() => togglePlatform(p.platform)}
                              className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 transition ${
                                selected
                                  ? 'bg-pri text-on-pri ring-pri-line'
                                  : 'bg-white text-nav ring-line hover:bg-soft'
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
                        <label htmlFor="settings-scroll-depth" className="mb-1 block text-xs font-semibold text-nav">Scroll Depth (0–6)</label>
                        <input id="settings-scroll-depth" type="number" min={0} max={6} value={maxScrolls} onChange={(e) => setMaxScrolls(Number(e.target.value))} className="ap-field bg-white" />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="settings-ats-targets" className="mb-1 block text-xs font-semibold text-nav">Company Boards (company name, careers URL, or greenhouse:slug)</label>
                        <input id="settings-ats-targets" type="text" value={atsTargetsText} onChange={(e) => setAtsTargetsText(e.target.value)} placeholder="Stripe, https://linear.app/careers" className="ap-field bg-white" />
                      </div>
                      <div className="sm:col-span-3">
                        <div className="mb-0.5 text-xs font-semibold text-nav">Public Job Feeds</div>
                        <p className="mb-1.5 text-xs text-muted">Mostly remote and foreign jobs. Off by default.</p>
                        <div className="flex flex-wrap gap-1.5">
                          {(['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'] as const).map((feed) => {
                            const active = publicFeedsEnabled.includes(feed);
                            return (
                              <button
                                key={feed}
                                type="button"
                                onClick={() => togglePublicFeed(feed)}
                                className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${
                                  active ? 'bg-pri text-on-pri ring-pri-line' : 'bg-white text-nav ring-line'
                                }`}
                              >
                                {feed}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="sm:col-span-3">
                        <label htmlFor="settings-followup-tpl" className="mb-1 block text-xs font-semibold text-nav">Follow-Up Template (optional)</label>
                        <textarea id="settings-followup-tpl" rows={2} value={followUpTemplate} onChange={(e) => setFollowUpTemplate(e.target.value)} placeholder="Hi {{greeting}}, gently following up on my application..." className="ap-field bg-white" />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveAutopilot()}
                    className="ap-btn ap-btn-sm ap-btn-primary"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Save Settings</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: MESSAGE TEMPLATE */}
          {section === 'template' && (
            <form onSubmit={handleSaveTemplate} className="ap-card space-y-4 p-6">
              <div>
                <h2 className="text-base font-semibold text-ink">Sample Outreach Message</h2>
                <p className="mt-0.5 text-xs text-nav">
                  Write once — ApplyPilot automatically fills in each job’s role, company, matching skills, and linked projects.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Email Subject</label>
                <input type="text" value={templateSubject} onChange={(e) => setTemplateSubject(e.target.value)} className="ap-field" />
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-ink">Message Body</label>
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
                        className="rounded-full bg-peach px-2.5 py-0.5 text-xs font-semibold text-link hover:bg-peach"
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
                  <span className="font-semibold text-nav">Manual send mode:</span>
                  <select value={sendMode} onChange={(e) => setSendMode(e.target.value as EmailSendMode)} className="ap-field w-auto py-1.5">
                    <option value="review">Review before sending (recommended)</option>
                    <option value="auto">Auto-send when scanning</option>
                  </select>
                </div>
                <button type="submit" disabled={saving} className="ap-btn ap-btn-sm ap-btn-primary">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  <span>Save Template</span>
                </button>
              </div>
            </form>
          )}

        </div>
      </div>
    </div>
  );
}
