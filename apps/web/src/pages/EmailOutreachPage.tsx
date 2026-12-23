import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  LayoutDashboard,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { AtsFeedsCard, DomainAndSafetyToolsCard } from '../components/OutreachDiscoveryCards';
import type {
  CandidateProfile,
  EmailOutreachItem,
  EmailOutreachSettingsView,
  EmailOutreachStatus,
  EmailSendMode,
  PlatformName,
  PlatformSummary,
  SmtpPreset,
} from '../types';

type TabId = 'queue' | 'import' | 'settings';

const PLACEHOLDERS = [
  '{{greeting}}',
  '{{role}}',
  '{{company}}',
  '{{atCompany}}',
  '{{candidateName}}',
  '{{experience}}',
  '{{skills}}',
  '{{location}}',
  '{{noticePeriod}}',
  '{{linksLine}}',
  '{{contactLine}}',
  '{{projectsLine}}',
  '{{postSnippet}}',
];

const STATUS_BADGE: Record<EmailOutreachStatus, string> = {
  draft: 'bg-slate-100 text-slate-700',
  approved: 'bg-blue-50 text-[#204887]',
  sending: 'bg-amber-50 text-amber-700',
  sent: 'bg-emerald-50 text-emerald-700',
  failed: 'bg-rose-50 text-rose-700',
  skipped: 'bg-slate-100 text-slate-500',
};

const SOURCE_LABEL: Record<EmailOutreachItem['sourceType'], string> = {
  linkedin_post: 'LinkedIn Post',
  page_scan: 'Page Scan',
  paste: 'Pasted Post',
  csv: 'CSV Import',
  manual: 'Manual',
};

interface EmailOutreachPageProps {
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  selectedPlatform: PlatformName | null;
}

export function EmailOutreachPage({
  platforms,
  profile,
  selectedPlatform,
}: EmailOutreachPageProps) {
  const [searchParams] = useSearchParams();
  const initialPlatform = useMemo<PlatformName>(() => {
    const qp = searchParams.get('platform')?.toLowerCase() as PlatformName | undefined;
    if (qp && platforms.some((p) => p.platform === qp)) return qp;
    if (selectedPlatform) return selectedPlatform;
    return 'linkedin';
  }, [searchParams, platforms, selectedPlatform]);

  const [activeTab, setActiveTab] = useState<TabId>('queue');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(
    null,
  );

  // Settings state
  const [presets, setPresets] = useState<SmtpPreset[]>([]);
  const [settings, setSettings] = useState<EmailOutreachSettingsView | null>(null);
  const [sentToday, setSentToday] = useState(0);
  const [hasResume, setHasResume] = useState(Boolean(profile.resumeFilename));
  const [resumeFilename, setResumeFilename] = useState(profile.resumeFilename);

  // Settings form fields
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState(465);
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [fromName, setFromName] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [templateSubject, setTemplateSubject] = useState('');
  const [templateBody, setTemplateBody] = useState('');
  const [sendMode, setSendMode] = useState<EmailSendMode>('review');
  const [dailyLimit, setDailyLimit] = useState(20);
  const [minDelaySeconds, setMinDelaySeconds] = useState(15);
  const [useLlmPersonalize, setUseLlmPersonalize] = useState(true);
  const [attachResume, setAttachResume] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);

  // Queue state
  const [items, setItems] = useState<EmailOutreachItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | EmailOutreachStatus>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editRole, setEditRole] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editRecipientName, setEditRecipientName] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [sendingBatch, setSendingBatch] = useState(false);
  const [syncingReplies, setSyncingReplies] = useState(false);
  const [runningFollowUps, setRunningFollowUps] = useState(false);
  const [manualVerifyNote, setManualVerifyNote] = useState<{ ok: boolean; reason: string } | null>(null);

  // Discovery / Import state
  const [importMode, setImportMode] = useState<'linkedin' | 'page' | 'paste' | 'manual' | 'ats' | 'tools'>('linkedin');
  const [scanPlatform, setScanPlatform] = useState<PlatformName>(initialPlatform);
  const [linkedInQuery, setLinkedInQuery] = useState(
    profile.preferredRoles[0] ? `hiring ${profile.preferredRoles[0]} email` : 'hiring software engineer email',
  );
  const [linkedInScrolls, setLinkedInScrolls] = useState(2);
  const [scanning, setScanning] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pastePlatform, setPastePlatform] = useState<PlatformName>(initialPlatform);
  const [pasteRole, setPasteRole] = useState('');
  const [pasteCompany, setPasteCompany] = useState('');
  const [pasteUrl, setPasteUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [manualEmail, setManualEmail] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualCompany, setManualCompany] = useState('');
  const [manualRole, setManualRole] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualSnippet, setManualSnippet] = useState('');

  const hydrateSettingsForm = useCallback((s: EmailOutreachSettingsView) => {
    setSettings(s);
    setSmtpHost(s.smtpHost);
    setSmtpPort(s.smtpPort);
    setSmtpSecure(s.smtpSecure);
    setSmtpUser(s.smtpUser);
    setFromName(s.fromName);
    setFromEmail(s.fromEmail);
    setTemplateSubject(s.templateSubject);
    setTemplateBody(s.templateBody);
    setSendMode(s.sendMode);
    setDailyLimit(s.dailyLimit);
    setMinDelaySeconds(s.minDelaySeconds);
    setUseLlmPersonalize(s.useLlmPersonalize);
    setAttachResume(s.attachResume);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, itemsRes] = await Promise.all([
        api.outreachGetSettings(),
        api.outreachListItems(),
      ]);
      hydrateSettingsForm(settingsRes.settings);
      setPresets(settingsRes.presets);
      setSentToday(itemsRes.sentToday);
      setHasResume(settingsRes.hasResume);
      setResumeFilename(settingsRes.resumeFilename);
      setItems(itemsRes.items);
      if (!settingsRes.settings.isConfigured && itemsRes.items.length === 0) {
        setActiveTab('import');
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not load Email Outreach.',
      });
    } finally {
      setLoading(false);
    }
  }, [hydrateSettingsForm]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const counts = useMemo(() => {
    const map = { all: items.length, draft: 0, approved: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
    for (const item of items) map[item.status]++;
    return map;
  }, [items]);

  const filteredItems = useMemo(
    () => (statusFilter === 'all' ? items : items.filter((item) => item.status === statusFilter)),
    [items, statusFilter],
  );

  const applyPreset = (preset: SmtpPreset) => {
    setSmtpHost(preset.host);
    setSmtpPort(preset.port);
    setSmtpSecure(preset.secure);
    setNotice({ kind: 'warning', text: preset.note });
  };

  const handleSaveSettings = async (e?: FormEvent) => {
    e?.preventDefault();
    setSavingSettings(true);
    setNotice(null);
    try {
      const res = await api.outreachSaveSettings({
        smtpHost,
        smtpPort: Number(smtpPort),
        smtpSecure,
        smtpUser,
        smtpPass: smtpPass.trim() ? smtpPass : undefined,
        fromName: fromName || profile.fullName,
        fromEmail: fromEmail || smtpUser,
        templateSubject,
        templateBody,
        sendMode,
        dailyLimit: Number(dailyLimit),
        minDelaySeconds: Number(minDelaySeconds),
        useLlmPersonalize,
        attachResume,
      });
      hydrateSettingsForm(res.settings);
      setSmtpPass('');
      setNotice({ kind: 'success', text: 'Email outreach settings & template saved securely.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleClearPassword = async () => {
    setSavingSettings(true);
    try {
      const res = await api.outreachSaveSettings({ clearPassword: true });
      hydrateSettingsForm(res.settings);
      setSmtpPass('');
      setNotice({ kind: 'success', text: 'Stored SMTP App Password cleared.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to clear password.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestSmtp = async (sendSample: boolean) => {
    setTestingSmtp(true);
    setNotice(null);
    try {
      const res = await api.outreachTestSettings({
        smtpHost,
        smtpPort: Number(smtpPort),
        smtpSecure,
        smtpUser,
        smtpPass: smtpPass.trim() ? smtpPass : undefined,
        fromName: fromName || profile.fullName,
        fromEmail: fromEmail || smtpUser,
        sendSample,
      });
      setNotice({ kind: res.ok ? 'success' : 'error', text: res.message });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'SMTP test failed.',
      });
    } finally {
      setTestingSmtp(false);
    }
  };

  const handleScan = async (mode: 'current_page' | 'linkedin_posts') => {
    setScanning(true);
    setNotice(null);
    try {
      const platform: PlatformName = mode === 'linkedin_posts' ? 'linkedin' : scanPlatform;
      const res = await api.outreachScan({
        platform,
        mode,
        query: mode === 'linkedin_posts' ? linkedInQuery : undefined,
        maxScrolls: mode === 'linkedin_posts' ? linkedInScrolls : 0,
        autoSend: sendMode === 'auto',
      });
      if (res.gate !== 'none') {
        setNotice({
          kind: 'warning',
          text: `${res.gate === 'login' ? 'Login required' : 'CAPTCHA detected'} on ${platform}: ${res.gateReason} Complete it in Agent Studio, then scan again.`,
        });
        return;
      }
      if (res.sendSummary) {
        setItems(res.sendSummary.items);
        setSentToday(res.sendSummary.sentToday);
      } else {
        const listRes = await api.outreachListItems();
        setItems(listRes.items);
        setSentToday(listRes.sentToday);
      }
      const dupMsg =
        res.skippedDuplicates.length > 0
          ? ` (${res.skippedDuplicates.length} duplicate(s) skipped)`
          : '';
      const phoneMsg =
        (res.phoneLeadsAddedCount ?? 0) > 0
          ? ` Saved ${res.phoneLeadsAddedCount} phone-only lead(s) to Dashboard.`
          : '';
      const autoMsg = res.sendSummary
        ? ` Auto-sent ${res.sendSummary.sent}, failed ${res.sendSummary.failed}.`
        : '';
      setNotice({
        kind: res.addedCount > 0 || (res.phoneLeadsAddedCount ?? 0) > 0 ? 'success' : 'warning',
        text: `Found ${res.foundCount} email(s), added ${res.addedCount} draft(s)${dupMsg}.${phoneMsg}${autoMsg}`,
      });
      if (res.addedCount > 0) setActiveTab('queue');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Scan failed.',
      });
    } finally {
      setScanning(false);
    }
  };

  const handleImportPaste = async (e: FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    setImporting(true);
    setNotice(null);
    try {
      const res = await api.outreachImportText({
        text: pasteText,
        platform: pastePlatform,
        sourceUrl: pasteUrl,
        defaultRole: pasteRole,
        defaultCompany: pasteCompany,
      });
      const listRes = await api.outreachListItems();
      setItems(listRes.items);
      setPasteText('');
      const phoneMsg =
        (res.phoneLeadsAddedCount ?? 0) > 0
          ? ` Saved ${res.phoneLeadsAddedCount} phone-only lead(s) to Dashboard.`
          : '';
      setNotice({
        kind: res.addedCount > 0 || (res.phoneLeadsAddedCount ?? 0) > 0 ? 'success' : 'warning',
        text: `Found ${res.foundCount} email(s), drafted ${res.addedCount} outreach email(s)${
          res.skippedDuplicates.length > 0 ? ` (${res.skippedDuplicates.length} duplicate(s) skipped)` : ''
        }.${phoneMsg}`,
      });
      if (res.addedCount > 0) setActiveTab('queue');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to extract emails.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setNotice(null);
    try {
      const csv = await file.text();
      const res = await api.outreachImportCsv({ csv, platform: pastePlatform });
      const listRes = await api.outreachListItems();
      setItems(listRes.items);
      setNotice({
        kind: res.addedCount > 0 ? 'success' : 'warning',
        text: `CSV imported: found ${res.foundCount}, added ${res.addedCount} draft(s)${
          res.skippedDuplicates.length > 0 ? ` (${res.skippedDuplicates.length} duplicate(s) skipped)` : ''
        }.`,
      });
      if (res.addedCount > 0) setActiveTab('queue');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'CSV import failed.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleAddManual = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualEmail.trim()) return;
    setImporting(true);
    setNotice(null);
    try {
      const res = await api.outreachAddManual({
        recipientEmail: manualEmail,
        recipientName: manualName,
        company: manualCompany,
        role: manualRole,
        location: manualLocation,
        contactPhone: manualPhone,
        sourceSnippet: manualSnippet,
        platform: pastePlatform,
      });
      setItems((prev) => [res.item, ...prev]);
      setManualEmail('');
      setManualName('');
      setManualCompany('');
      setManualRole('');
      setManualLocation('');
      setManualPhone('');
      setManualSnippet('');
      setNotice({ kind: 'success', text: `Draft created for ${res.item.recipientEmail}.` });
      setActiveTab('queue');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not add recipient.',
      });
    } finally {
      setImporting(false);
    }
  };

  const startEdit = (item: EmailOutreachItem) => {
    setEditingId(item.id);
    setEditRole(item.role);
    setEditCompany(item.company);
    setEditRecipientName(item.recipientName);
    setEditSubject(item.subject);
    setEditBody(item.body);
  };

  const handleSaveEdit = async (id: string, nextStatus?: 'draft' | 'approved' | 'skipped') => {
    setBusyItemId(id);
    try {
      const res = await api.outreachUpdateItem(id, {
        role: editRole,
        company: editCompany,
        recipientName: editRecipientName,
        subject: editSubject,
        body: editBody,
        ...(nextStatus ? { status: nextStatus } : {}),
      });
      setItems((prev) => prev.map((x) => (x.id === id ? res.item : x)));
      setEditingId(null);
      setNotice({ kind: 'success', text: 'Draft updated.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Update failed.',
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleQuickStatus = async (id: string, status: 'draft' | 'approved' | 'skipped') => {
    setBusyItemId(id);
    try {
      const res = await api.outreachUpdateItem(id, { status });
      setItems((prev) => prev.map((x) => (x.id === id ? res.item : x)));
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleRedraft = async (id: string, useLlm?: boolean) => {
    setBusyItemId(id);
    try {
      const res = await api.outreachRedraft(id, useLlm);
      setItems((prev) => prev.map((x) => (x.id === id ? res.item : x)));
      if (editingId === id) {
        setEditSubject(res.item.subject);
        setEditBody(res.item.body);
      }
      setNotice({
        kind: 'success',
        text: res.item.usedLlm
          ? 'Message re-drafted using your configured AI provider.'
          : 'Message re-drafted using your sample template.',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Re-draft failed.' });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyItemId(id);
    try {
      await api.outreachDeleteItem(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      if (editingId === id) setEditingId(null);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Delete failed.' });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleSyncReplies = async () => {
    setSyncingReplies(true);
    setNotice(null);
    try {
      const res = await api.outreachSyncReplies();
      setItems(res.items);
      setNotice({ kind: res.ok ? 'success' : 'warning', text: res.message });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'IMAP reply sync failed.',
      });
    } finally {
      setSyncingReplies(false);
    }
  };

  const handleRunFollowUps = async () => {
    setRunningFollowUps(true);
    setNotice(null);
    try {
      const res = await api.outreachRunFollowUps({ force: true });
      const itemsRes = await api.outreachListItems();
      setItems(itemsRes.items);
      setNotice({ kind: res.failed > 0 ? 'warning' : 'success', text: res.message });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Follow-up run failed.',
      });
    } finally {
      setRunningFollowUps(false);
    }
  };

  const handleVerifyManualEmail = async () => {
    if (!manualEmail.trim()) return;
    setManualVerifyNote(null);
    try {
      const res = await api.outreachVerifyEmail(manualEmail.trim());
      setManualVerifyNote({ ok: res.ok, reason: res.reason });
    } catch (err) {
      setManualVerifyNote({ ok: false, reason: err instanceof Error ? err.message : 'Verify failed.' });
    }
  };

  const handleSendBatch = async (options: { itemIds?: string[]; allowAutoDrafts?: boolean }) => {
    setSendingBatch(true);
    setNotice(null);
    try {
      const summary = await api.outreachSend(options);
      setItems(summary.items);
      setSentToday(summary.sentToday);
      if (summary.error) {
        setNotice({ kind: 'error', text: summary.error });
      } else {
        setNotice({
          kind: summary.failed > 0 || summary.limitReached ? 'warning' : 'success',
          text: `Sent ${summary.sent}, failed ${summary.failed}, skipped ${summary.skipped} duplicate(s).${
            summary.limitReached ? ' Daily send cap reached.' : ''
          }`,
        });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Email send failed.',
      });
    } finally {
      setSendingBatch(false);
    }
  };

  const appendPlaceholder = (token: string) => {
    setTemplateBody((prev) => (prev.endsWith(' ') || prev.endsWith('\n') || !prev ? `${prev}${token}` : `${prev} ${token}`));
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1440px] space-y-4 px-4 py-8 sm:px-6">
        <div className="ap-card h-28 animate-pulse bg-white/80 p-6" />
        <div className="ap-card h-72 animate-pulse bg-white/80 p-6" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 sm:px-6">
      {/* Header & Stats */}
      <section className="ap-card flex flex-col gap-5 p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#eef4ff] px-3 py-1 text-[11px] font-semibold text-[#204887]">
            <Mail className="h-3.5 w-3.5" />
            <span>Recruiter Email Outreach</span>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Extract hiring emails, personalize drafts &amp; send your resume
          </h1>
          <p className="max-w-2xl text-xs text-slate-600 sm:text-sm">
            Scan LinkedIn hiring posts or any open job page, paste posts from any platform, tailor your sample message (template + optional BYOK AI), and send with duplicate &amp; daily-cap guards.
          </p>
          <div className="pt-1">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#eef4ff] px-3 py-1 text-[11px] font-semibold text-[#204887] hover:bg-[#dce8ff]"
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              <span>Open Date-wise Dashboard, 4 AM Automation &amp; Phone Leads</span>
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:shrink-0">
          <div className="rounded-2xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">SMTP</div>
            <div
              className={`mt-0.5 flex items-center gap-1 text-xs font-bold ${
                settings?.isConfigured ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {settings?.isConfigured ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" /> Setup needed
                </>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Resume</div>
            <div
              className={`mt-0.5 flex items-center gap-1 truncate text-xs font-bold ${
                hasResume ? 'text-slate-800' : 'text-amber-700'
              }`}
              title={resumeFilename || 'Upload a resume on Profile page'}
            >
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{hasResume ? resumeFilename : 'Not uploaded'}</span>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Sent Today</div>
            <div className="mt-0.5 text-xs font-bold tabular-nums text-[#204887]">
              {sentToday} / {settings?.dailyLimit ?? dailyLimit}
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Mode</div>
            <div className="mt-0.5 flex items-center gap-1 text-xs font-bold text-slate-800">
              <ShieldCheck className="h-3.5 w-3.5 text-[#204887]" />
              {settings?.sendMode === 'auto' ? 'Auto (capped)' : 'Review first'}
            </div>
          </div>
        </div>
      </section>

      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-2xl px-4 py-3 text-xs font-medium ${
            notice.kind === 'success'
              ? 'bg-emerald-50 text-emerald-800'
              : notice.kind === 'warning'
                ? 'bg-amber-50 text-amber-800'
                : 'bg-rose-50 text-rose-700'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Pill Tab Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-full bg-white p-1 shadow-xs ring-1 ring-slate-900/5">
          {[
            { id: 'queue' as const, label: `Queue & Send (${items.length})`, icon: Send },
            { id: 'import' as const, label: 'Find & Import', icon: Sparkles },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`ap-press inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition ${
                  active ? 'bg-[#204887] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          <Link
            to="/settings"
            className="ap-press inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-slate-600 transition hover:text-slate-900"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Email &amp; Schedule Settings</span>
          </Link>
        </div>

        {activeTab === 'queue' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncingReplies || counts.sent === 0}
              onClick={() => void handleSyncReplies()}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {syncingReplies ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Sync Replies</span>
            </button>
            <button
              type="button"
              disabled={runningFollowUps || counts.sent === 0}
              onClick={() => void handleRunFollowUps()}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {runningFollowUps ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
              <span>Follow-Ups</span>
            </button>
            <button
              type="button"
              disabled={sendingBatch || counts.approved === 0}
              onClick={() => void handleSendBatch({ allowAutoDrafts: false })}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sendingBatch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>Send Approved ({counts.approved})</span>
            </button>

            {settings?.sendMode === 'auto' && counts.draft > 0 && (
              <button
                type="button"
                disabled={sendingBatch}
                onClick={() => void handleSendBatch({ allowAutoDrafts: true })}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Auto-Send Drafts (capped)</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* TAB 1: QUEUE & SEND */}
      {activeTab === 'queue' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'draft', 'approved', 'sent', 'failed', 'skipped'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize transition ${
                  statusFilter === st
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {st} ({counts[st]})
              </button>
            ))}
          </div>

          {filteredItems.length === 0 ? (
            <div className="ap-card flex flex-col items-center justify-center gap-3 p-12 text-center">
              <Mail className="h-10 w-10 text-slate-300" />
              <div className="text-sm font-semibold text-slate-800">No outreach emails in this view</div>
              <p className="max-w-md text-xs text-slate-500">
                Scan LinkedIn hiring posts, scan an open job page, paste posts from any platform, or import a CSV to generate personalized drafts.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('import')}
                className="ap-press mt-1 inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Find or Import Emails
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item) => {
                const isEditing = editingId === item.id;
                const isBusy = busyItemId === item.id;
                return (
                  <div key={item.id} className="ap-card space-y-3 p-5">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-bold text-slate-900">
                            {item.recipientEmail}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_BADGE[item.status]}`}
                          >
                            {item.status}
                          </span>
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {SOURCE_LABEL[item.sourceType]}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium capitalize text-slate-600">
                            {item.platform}
                          </span>
                          {item.usedLlm && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
                              <Sparkles className="h-2.5 w-2.5" /> AI-tailored
                            </span>
                          )}
                          {item.matchScore > 0 && (
                            <span
                              title={item.matchReasons?.join(' · ') || 'Profile match score'}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                                item.matchScore >= 70
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : item.matchScore >= 45
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {item.matchScore}% Match
                            </span>
                          )}
                          {item.replyStatus === 'replied' && (
                            <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold capitalize text-white">
                              {item.replyCategory && item.replyCategory !== 'none' && item.replyCategory !== 'replied'
                                ? item.replyCategory.replace(/_/g, ' ')
                                : 'Replied'}
                            </span>
                          )}
                          {(item.followUpCount ?? 0) > 0 && (
                            <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[10px] font-bold text-[#204887]">
                              Re: ×{item.followUpCount}
                            </span>
                          )}
                          {item.coverLetterAttached && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              + Cover PDF
                            </span>
                          )}
                          {item.replyStatus === 'bounced' && (
                            <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                              Bounced
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          {item.role && (
                            <span>
                              Role: <strong className="text-slate-800">{item.role}</strong>
                            </span>
                          )}
                          {item.company && (
                            <span>
                              Company: <strong className="text-slate-800">{item.company}</strong>
                            </span>
                          )}
                          {item.recipientName && <span>Contact: {item.recipientName}</span>}
                          {item.sourceUrl && (
                            <a
                              href={item.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-[#204887] hover:underline"
                            >
                              Source <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        {item.errorMessage && (
                          <div className="text-xs font-medium text-rose-600">{item.errorMessage}</div>
                        )}
                        {item.sentAt && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-700">
                            <span>
                              Sent {new Date(item.sentAt).toLocaleString()}
                              {item.attachedResumeName ? ` · Attached ${item.attachedResumeName}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => void api.outreachDownloadCoverLetter(item.id, item.company || 'company')}
                              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-200"
                            >
                              <Download className="h-2.5 w-2.5" /> Cover PDF
                            </button>
                            {(item.replyCategory === 'interview_invite' || item.meetingUrl) && (
                              <button
                                type="button"
                                onClick={() => void api.interviewDownloadIcs(item.id, item.company || 'call')}
                                className="inline-flex items-center gap-1 rounded-full bg-[#eef4ff] px-2 py-0.5 text-[10px] font-semibold text-[#204887]"
                              >
                                <Calendar className="h-2.5 w-2.5" /> .ics
                              </button>
                            )}
                          </div>
                        )}
                        {item.suggestedReply && (
                          <div className="rounded-xl bg-[#f5f8ff] px-3 py-2 text-[11px] text-slate-700 ring-1 ring-[#204887]/15">
                            <span className="font-bold text-[#204887]">Suggested reply:</span> {item.suggestedReply}
                          </div>
                        )}
                      </div>

                      {item.status !== 'sent' && (
                        <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => (isEditing ? setEditingId(null) : startEdit(item))}
                            className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                          >
                            <Edit3 className="h-3 w-3" />
                            {isEditing ? 'Close' : 'Edit'}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRedraft(item.id, undefined)}
                            className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-3 py-1.5 text-[11px] font-semibold text-violet-700 hover:bg-violet-100"
                          >
                            <RefreshCw className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`} />
                            Re-draft
                          </button>

                          {item.status !== 'approved' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickStatus(item.id, 'approved')}
                              className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-[#204887] hover:bg-blue-100"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Approve
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={sendingBatch || isBusy}
                            onClick={() => void handleSendBatch({ itemIds: [item.id] })}
                            className="inline-flex items-center gap-1 rounded-full bg-[#204887] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#193a6f] disabled:opacity-50"
                          >
                            <Send className="h-3 w-3" />
                            Send
                          </button>

                          {item.status !== 'skipped' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickStatus(item.id, 'skipped')}
                              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
                              title="Skip"
                            >
                              <SkipForward className="h-3 w-3" />
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(item.id)}
                            className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-100"
                            title="Delete"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="space-y-3 rounded-2xl bg-slate-50 p-4">
                        <div className="grid gap-3 sm:grid-cols-3">
                          <input
                            type="text"
                            value={editRecipientName}
                            onChange={(e) => setEditRecipientName(e.target.value)}
                            placeholder="Recipient name"
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                          />
                          <input
                            type="text"
                            value={editCompany}
                            onChange={(e) => setEditCompany(e.target.value)}
                            placeholder="Company"
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                          />
                          <input
                            type="text"
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value)}
                            placeholder="Role"
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                          />
                        </div>
                        <input
                          type="text"
                          value={editSubject}
                          onChange={(e) => setEditSubject(e.target.value)}
                          placeholder="Email subject"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold outline-none focus:border-[#204887]"
                        />
                        <textarea
                          rows={7}
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-[#204887]"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveEdit(item.id)}
                            className="rounded-full bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white"
                          >
                            Save Draft
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveEdit(item.id, 'approved')}
                            className="rounded-full bg-[#204887] px-4 py-1.5 text-xs font-semibold text-white"
                          >
                            Save &amp; Approve
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-2xl bg-slate-50/80 px-4 py-3 text-xs text-slate-700">
                        <div className="font-semibold text-slate-900">Subject: {item.subject}</div>
                        <pre className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-600">
                          {item.body}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: FIND & IMPORT EMAILS (1 focused card at a time) */}
      {activeTab === 'import' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'linkedin' as const, label: 'LinkedIn Scan' },
              { id: 'page' as const, label: 'Open Page' },
              { id: 'paste' as const, label: 'Paste Posts & CSV' },
              { id: 'manual' as const, label: 'Add One Manually' },
              { id: 'ats' as const, label: 'ATS & Public Feeds' },
              { id: 'tools' as const, label: 'Domain & MX Tools' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setImportMode(m.id)}
                className={`ap-press rounded-full px-4 py-1.5 text-xs font-semibold ring-1 transition-all ${
                  importMode === m.id
                    ? 'bg-slate-900 text-white ring-slate-900'
                    : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="max-w-2xl">
            {/* LinkedIn Hiring Posts Scan */}
            {importMode === 'linkedin' && (
            <div className="ap-card space-y-4 p-6">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#204887]" />
                <h2 className="text-sm font-bold text-slate-900">Scan LinkedIn Hiring Posts</h2>
              </div>
              <p className="text-xs text-slate-500">
                Opens LinkedIn Content Search in your logged-in Playwright session, gently scrolls recent hiring posts, extracts emails (including <code>hr [at] company [dot] com</code>), filters junk/no-reply addresses, and creates tailored drafts.
              </p>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Search keywords
                  </label>
                  <input
                    type="text"
                    value={linkedInQuery}
                    onChange={(e) => setLinkedInQuery(e.target.value)}
                    placeholder="hiring react developer email"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <label className="text-[11px] font-semibold text-slate-700">
                    Gentle scroll passes (0–5)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    value={linkedInScrolls}
                    onChange={(e) => setLinkedInScrolls(Number(e.target.value))}
                    className="w-20 rounded-xl border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-[#204887]"
                  />
                </div>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScan('linkedin_posts')}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>Scan LinkedIn Posts</span>
                </button>
              </div>
            </div>
            )}

            {/* Scan Open Platform Page */}
            {importMode === 'page' && (
            <div className="ap-card space-y-4 p-6">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-emerald-700" />
                <h2 className="text-sm font-bold text-slate-900">Scan Open Platform Page (All 14)</h2>
              </div>
              <p className="text-xs text-slate-500">
                Reads the currently open browser tab in Agent Studio for any platform (LinkedIn, Naukri, Indeed, Wellfound, Instahyre, Company ATS, etc.) and pulls out visible recruiter emails &amp; <code>mailto:</code> links.
              </p>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Platform
                  </label>
                  <select
                    value={scanPlatform}
                    onChange={(e) => setScanPlatform(e.target.value as PlatformName)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                  >
                    {platforms.map((p) => (
                      <option key={p.platform} value={p.platform}>
                        {p.meta.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScan('current_page')}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                  <span>Scan Open Page</span>
                </button>
              </div>
            </div>
            )}

            {importMode === 'paste' && (
            <form onSubmit={handleImportPaste} className="ap-card space-y-3 p-6">
              <h2 className="text-sm font-bold text-slate-900">Paste Hiring Posts (Any Platform)</h2>
              <p className="text-xs text-slate-500">
                Paste one or multiple posts separated by blank lines or <code>---</code>. Emails become drafts; phone-only posts save to Dashboard Phone Leads.
              </p>
              <textarea
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'We are hiring a Senior React Developer at Acme Corp.\nSend your resume to hiring@acme.io\n---\nLooking for Full Stack Engineer at BetaLabs. Mail careers [at] betalabs [dot] in'}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <div className="grid gap-2.5 sm:grid-cols-3">
                <select
                  value={pastePlatform}
                  onChange={(e) => setPastePlatform(e.target.value as PlatformName)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                >
                  {platforms.map((p) => (
                    <option key={p.platform} value={p.platform}>
                      {p.meta.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={pasteRole}
                  onChange={(e) => setPasteRole(e.target.value)}
                  placeholder="Default role (optional)"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
                <input
                  type="text"
                  value={pasteCompany}
                  onChange={(e) => setPasteCompany(e.target.value)}
                  placeholder="Default company (optional)"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <input
                type="url"
                value={pasteUrl}
                onChange={(e) => setPasteUrl(e.target.value)}
                placeholder="Post URL (optional)"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={importing || !pasteText.trim()}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  Extract &amp; Draft Emails
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                  <Upload className="h-3.5 w-3.5" />
                  Import CSV
                  <input type="file" accept=".csv,text/csv" onChange={handleCsvUpload} className="hidden" />
                </label>
              </div>
            </form>
            )}

            {importMode === 'manual' && (
            <form onSubmit={handleAddManual} className="ap-card space-y-3 p-6">
              <h2 className="text-sm font-bold text-slate-900">Add Single Recipient Manually</h2>
              <p className="text-xs text-slate-500">
                Enter a recruiter email directly and generate a tailored draft using your saved sample message &amp; resume.
              </p>
              <div className="flex gap-2">
                <input
                  type="email"
                  required
                  value={manualEmail}
                  onChange={(e) => {
                    setManualEmail(e.target.value);
                    setManualVerifyNote(null);
                  }}
                  placeholder="recruiter@company.com"
                  className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
                <button
                  type="button"
                  disabled={!manualEmail.trim()}
                  onClick={() => void handleVerifyManualEmail()}
                  className="shrink-0 rounded-full bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                >
                  Verify MX
                </button>
              </div>
              {manualVerifyNote && (
                <div className={`text-[11px] font-medium ${manualVerifyNote.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {manualVerifyNote.reason}
                </div>
              )}
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Recruiter name"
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
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  value={manualLocation}
                  onChange={(e) => setManualLocation(e.target.value)}
                  placeholder="Location (optional)"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
                <input
                  type="text"
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                  placeholder="Contact phone (optional)"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <textarea
                rows={4}
                value={manualSnippet}
                onChange={(e) => setManualSnippet(e.target.value)}
                placeholder="Optional post snippet or context for AI personalization..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
              <button
                type="submit"
                disabled={importing || !manualEmail.trim()}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add &amp; Draft
              </button>
            </form>
            )}

            {importMode === 'ats' && (
              <AtsFeedsCard
                onComplete={async (n) => {
                  setNotice(n);
                  const res = await api.outreachListItems();
                  setItems(res.items);
                }}
              />
            )}

            {importMode === 'tools' && (
              <DomainAndSafetyToolsCard
                onDrafted={async (n) => {
                  setNotice(n);
                  const res = await api.outreachListItems();
                  setItems(res.items);
                }}
              />
            )}
          </div>
        </section>
      )}

      {/* TAB 3: SETTINGS & TEMPLATE */}
      {activeTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="grid gap-5 lg:grid-cols-2">
          <div className="ap-card space-y-4 p-6">
            <h2 className="text-sm font-bold text-slate-900">1. Connect Email Account (SMTP + App Password)</h2>
            <p className="text-xs text-slate-500">
              Your App Password is encrypted at rest using AES-256-GCM and never returned in API responses.
            </p>

            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-[#eef4ff] hover:text-[#204887]"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">SMTP Host</label>
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder="smtp.gmail.com"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Port</label>
                <input
                  type="number"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={smtpSecure}
                onChange={(e) => setSmtpSecure(e.target.checked)}
              />
              Use implicit TLS / SSL (checked for port 465, unchecked for STARTTLS port 587)
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                  Email / SMTP Username
                </label>
                <input
                  type="text"
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  placeholder="you@gmail.com"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                  App Password {settings?.hasSmtpPassword ? `(Saved: ${settings.smtpPasswordPreview})` : ''}
                </label>
                <input
                  type="password"
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  placeholder={settings?.hasSmtpPassword ? 'Leave blank to keep saved password' : '16-character App Password'}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Sender Name</label>
                <input
                  type="text"
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder={profile.fullName || 'Your Name'}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">From / Reply-To Email</label>
                <input
                  type="email"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  placeholder={smtpUser || profile.email}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={testingSmtp}
                onClick={() => void handleTestSmtp(false)}
                className="rounded-full bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                {testingSmtp ? 'Testing...' : 'Test Connection'}
              </button>
              <button
                type="button"
                disabled={testingSmtp}
                onClick={() => void handleTestSmtp(true)}
                className="rounded-full bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                Send Test to Myself
              </button>
              {settings?.hasSmtpPassword && (
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={() => void handleClearPassword()}
                  className="rounded-full bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                >
                  Clear Password
                </button>
              )}
            </div>
          </div>

          <div className="ap-card space-y-4 p-6">
            <h2 className="text-sm font-bold text-slate-900">2. Sample Message Template &amp; Safety Controls</h2>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">Subject Template</label>
              <input
                type="text"
                value={templateSubject}
                onChange={(e) => setTemplateSubject(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-700">Sample Body Template</label>
                <span className="text-[10px] text-slate-400">Click a chip to insert</span>
              </div>
              <div className="mb-2 flex flex-wrap gap-1">
                {PLACEHOLDERS.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => appendPlaceholder(tok)}
                    className="rounded-md bg-[#eef4ff] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#204887] hover:bg-blue-100"
                  >
                    {tok}
                  </button>
                ))}
              </div>
              <textarea
                rows={8}
                value={templateBody}
                onChange={(e) => setTemplateBody(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-[#204887]"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Send Mode</label>
                <select
                  value={sendMode}
                  onChange={(e) => setSendMode(e.target.value as EmailSendMode)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#204887]"
                >
                  <option value="review">Review before send</option>
                  <option value="auto">Auto-send (daily cap)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Daily Cap (1–200)</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Delay (sec)</label>
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={minDelaySeconds}
                  onChange={(e) => setMinDelaySeconds(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={useLlmPersonalize}
                  onChange={(e) => setUseLlmPersonalize(e.target.checked)}
                />
                Use configured BYOK AI provider (Claude / Antigravity / OpenAI / Cursor) to tailor each message
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={attachResume}
                  onChange={(e) => setAttachResume(e.target.checked)}
                />
                Automatically attach uploaded profile resume ({hasResume ? resumeFilename : 'upload on Profile page'})
              </label>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-5 py-2.5 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
            >
              {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>Save Email Settings &amp; Template</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
