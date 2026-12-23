import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  Inbox,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  Radar,
  RefreshCw,
  Rss,
  Send,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { AtsFeedsCard, DomainAndSafetyToolsCard } from '../components/OutreachDiscoveryCards';
import {
  cleanCompanyDisplay,
  cleanRoleDisplay,
  formatWhatsAppHref,
  getCompanyMonogram,
} from '../lib/ui-format';
import type {
  CandidateProfile,
  EmailOutreachItem,
  EmailOutreachSettingsView,
  EmailOutreachStatus,
  EmailSendMode,
  PhoneOutreachLead,
  PlatformName,
  PlatformSummary,
  SmtpPreset,
} from '../types';

type TabId = 'queue' | 'import';
type ImportSource = 'linkedin' | 'page' | 'ats' | 'paste' | 'manual' | 'tools';

const STATUS_BADGE: Record<EmailOutreachStatus, string> = {
  draft: 'bg-[#F4F3FA] text-[#444651]',
  approved: 'bg-[#EFF0FF] text-[#00236F]',
  sending: 'bg-[#FFEDE6] text-[#95491C]',
  sent: 'bg-[#E6FAF1] text-[#006C4A]',
  failed: 'bg-rose-50 text-rose-700',
  skipped: 'bg-[#F4F3FA] text-[#757682]',
};

const SOURCE_LABEL: Record<EmailOutreachItem['sourceType'], string> = {
  linkedin_post: 'LinkedIn Post',
  page_scan: 'Page Scan',
  paste: 'Pasted Post',
  csv: 'CSV Import',
  manual: 'Manual',
};

function renderHighlightedPreview(text: string) {
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return parts.map((part, idx) =>
    part.startsWith('{{') && part.endsWith('}}') ? (
      <span
        key={idx}
        className="rounded bg-[#EFF0FF] px-1 py-0.5 font-mono text-[10px] font-semibold text-[#00236F]"
      >
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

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

  const initialModeParam = searchParams.get('mode');
  const initialSourceParam = searchParams.get('source') as ImportSource | null;

  const [activeTab, setActiveTab] = useState<TabId>(
    initialModeParam === 'import' || initialSourceParam ? 'import' : 'queue',
  );
  const [importMode, setImportMode] = useState<ImportSource>(
    initialSourceParam &&
      ['linkedin', 'page', 'ats', 'paste', 'manual', 'tools'].includes(initialSourceParam)
      ? initialSourceParam
      : 'ats',
  );

  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

  const [, setPresets] = useState<SmtpPreset[]>([]);
  const [settings, setSettings] = useState<EmailOutreachSettingsView | null>(null);
  const [sentToday, setSentToday] = useState(0);
  const [hasResume, setHasResume] = useState(Boolean(profile.resumeFilename));
  const [resumeFilename, setResumeFilename] = useState(profile.resumeFilename);
  const [sendMode, setSendMode] = useState<EmailSendMode>('review');
  const [dailyLimit, setDailyLimit] = useState(20);

  // Queue + Preview state
  const [items, setItems] = useState<EmailOutreachItem[]>([]);
  const [phoneLeads, setPhoneLeads] = useState<PhoneOutreachLead[]>([]);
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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, itemsRes, dashRes] = await Promise.all([
        api.outreachGetSettings(),
        api.outreachListItems(),
        api.dashboardGetSummary().catch(() => null),
      ]);
      setSettings(settingsRes.settings);
      setPresets(settingsRes.presets);
      setSendMode(settingsRes.settings.sendMode);
      setDailyLimit(settingsRes.settings.dailyLimit);
      setSentToday(itemsRes.sentToday);
      setHasResume(settingsRes.hasResume);
      setResumeFilename(settingsRes.resumeFilename);
      setItems(itemsRes.items);
      if (dashRes?.phoneLeads) setPhoneLeads(dashRes.phoneLeads);
      if (!initialModeParam && !initialSourceParam && !settingsRes.settings.isConfigured && itemsRes.items.length === 0) {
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
  }, [initialModeParam, initialSourceParam]);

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

  const previewDrafts = useMemo(
    () => items.filter((i) => i.status === 'draft' || i.status === 'approved').slice(0, 2),
    [items],
  );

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
          text: `${res.gate === 'login' ? 'Sign-in required' : 'Verification check detected'} on ${platform}: ${res.gateReason} Complete it in Studio, then scan again.`,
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
        res.skippedDuplicates.length > 0 ? ` (${res.skippedDuplicates.length} duplicate(s) skipped)` : '';
      const phoneMsg =
        (res.phoneLeadsAddedCount ?? 0) > 0 ? ` Saved ${res.phoneLeadsAddedCount} phone-only lead(s).` : '';
      const autoMsg = res.sendSummary
        ? ` Auto-sent ${res.sendSummary.sent}, failed ${res.sendSummary.failed}.`
        : '';
      setNotice({
        kind: res.addedCount > 0 || (res.phoneLeadsAddedCount ?? 0) > 0 ? 'success' : 'warning',
        text: `Found ${res.foundCount} email(s), added ${res.addedCount} draft(s)${dupMsg}.${phoneMsg}${autoMsg}`,
      });
      if (res.addedCount > 0) setActiveTab('queue');
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Scan failed.' });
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
        (res.phoneLeadsAddedCount ?? 0) > 0 ? ` Saved ${res.phoneLeadsAddedCount} phone-only lead(s).` : '';
      setNotice({
        kind: res.addedCount > 0 || (res.phoneLeadsAddedCount ?? 0) > 0 ? 'success' : 'warning',
        text: `Found ${res.foundCount} email(s), drafted ${res.addedCount} outreach email(s)${
          res.skippedDuplicates.length > 0 ? ` (${res.skippedDuplicates.length} duplicate(s) skipped)` : ''
        }.${phoneMsg}`,
      });
      if (res.addedCount > 0) setActiveTab('queue');
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to extract emails.' });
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
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'CSV import failed.' });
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
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not add recipient.' });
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
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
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
        text: res.item.usedLlm ? 'Message re-drafted using your AI assistant.' : 'Message re-drafted from your template.',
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
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Reply sync failed.' });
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
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Follow-up run failed.' });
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
      setManualVerifyNote({ ok: false, reason: err instanceof Error ? err.message : 'Check failed.' });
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
            summary.limitReached ? ' Daily cap reached.' : ''
          }`,
        });
      }
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Email send failed.' });
    } finally {
      setSendingBatch(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1380px] space-y-4 px-4 py-6 sm:px-6">
        <div className="ap-card h-14 animate-pulse bg-white/80" />
        <div className="ap-card h-96 animate-pulse bg-white/80" />
      </div>
    );
  }

  const discoverySources: Array<{
    id: ImportSource;
    label: string;
    sublabel?: string;
    badge?: string;
    badgeTone?: 'green' | 'blue' | 'slate';
    icon: typeof Mail;
  }> = [
    { id: 'linkedin', label: 'LinkedIn Posts', badge: 'Live', badgeTone: 'green', icon: Globe },
    { id: 'page', label: 'Page Scan', icon: Inbox },
    { id: 'ats', label: 'Public ATS Boards', sublabel: 'Greenhouse, Lever, Ashby & feeds', badge: 'Feeds', badgeTone: 'blue', icon: Radar },
    { id: 'paste', label: 'Paste / CSV', sublabel: 'Any job post or spreadsheet', icon: ClipboardList },
    { id: 'manual', label: 'Add One Manually', icon: Plus },
    { id: 'tools', label: 'Email Safety Check', sublabel: 'Verify domain & suppression list', icon: ShieldCheck },
  ];

  const effectiveLimit = settings?.dailyLimit ?? dailyLimit;

  return (
    <div className="gp-animate-fade-up mx-auto max-w-[1380px] space-y-4 px-4 py-5 sm:px-6">
      {/* Unified Compact Header + Status Pills + Mode Switch */}
      <header className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold tracking-tight text-[#1A1B21] sm:text-2xl">
            Outreach &amp; Discovery Studio
          </h1>

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ${
              settings?.isConfigured
                ? 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20'
                : 'bg-[#FFEDE6] text-[#95491C] ring-[#95491C]/20'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${settings?.isConfigured ? 'bg-[#006C4A]' : 'bg-[#95491C]'}`} />
            {settings?.isConfigured ? 'Email: Connected' : 'Email: Setup needed'}
          </span>

          <span className="rounded-full border border-[#E1E1EF] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1A1B21]">
            Resume: {hasResume ? (settings?.autoPickResume ? 'Auto-Pick' : resumeFilename) : 'Missing'}
          </span>

          <span className="rounded-full border border-[#E1E1EF] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1A1B21] tabular-nums">
            Sent Today: {sentToday} / {effectiveLimit}
          </span>

          <span className="rounded-full bg-[#EFF0FF] px-2.5 py-1 text-[11px] font-bold text-[#00236F]">
            Mode: {sendMode === 'auto' ? 'Auto-Send' : 'Review First'}
          </span>
        </div>

        <div className="inline-flex shrink-0 items-center gap-1 self-start rounded-full border border-[#E1E1EF] bg-white p-1 shadow-2xs xl:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`ap-press rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeTab === 'queue'
                ? 'bg-[#00236F] text-white shadow-2xs'
                : 'text-[#444651] hover:text-[#1A1B21]'
            }`}
          >
            Queue &amp; Send ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className={`ap-press rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeTab === 'import'
                ? 'bg-[#00236F] text-white shadow-2xs'
                : 'text-[#444651] hover:text-[#1A1B21]'
            }`}
          >
            Find &amp; Import
          </button>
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
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 text-[11px] font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* VIEW 1: 3-COLUMN SPLIT DISCOVERY & LIVE PREVIEW STUDIO */}
      {activeTab === 'import' && (
        <section className="grid gap-4 lg:grid-cols-12">
          {/* Left Vertical Discovery Sources Rail (3 cols) */}
          <aside className="ap-card p-3 lg:col-span-3">
            <div className="flex items-center justify-between px-2 pb-2.5 pt-1 text-[11px] font-bold text-[#444651]">
              <span>Discovery Sources</span>
              <span className="text-[#757682] tabular-nums">{discoverySources.length} channels</span>
            </div>
            <div className="space-y-1">
              {discoverySources.map((src) => {
                const Icon = src.icon;
                const active = importMode === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => setImportMode(src.id)}
                    className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                      active
                        ? 'border-[#00236F]/30 border-l-[3px] border-l-[#00236F] bg-[#EFF0FF]/70'
                        : 'border-transparent hover:bg-[#F4F3FA]'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        active ? 'bg-[#00236F] text-white' : 'bg-[#F4F3FA] text-[#444651]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className={`truncate text-xs font-bold ${active ? 'text-[#00236F]' : 'text-[#1A1B21]'}`}>
                          {src.label}
                        </span>
                        {src.badge && (
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                              src.badgeTone === 'green'
                                ? 'bg-[#E6FAF1] text-[#006C4A]'
                                : 'bg-[#EFF0FF] text-[#00236F]'
                            }`}
                          >
                            {src.badge}
                          </span>
                        )}
                      </div>
                      {src.sublabel && (
                        <div className="mt-0.5 text-[10px] leading-snug text-[#757682]">
                          {src.sublabel}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Center Source Configuration Pane (5 cols) */}
          <div className="space-y-3 lg:col-span-5">
            {importMode === 'linkedin' && (
              <div className="ap-card space-y-4 p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EFF0FF] text-[#00236F]">
                    <Globe className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[#1A1B21]">Scan LinkedIn Hiring Posts</h2>
                    <p className="text-[11px] text-[#757682]">Pulls verified hiring emails &amp; phone leads from your signed-in feed</p>
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Search keywords</label>
                    <input
                      type="text"
                      value={linkedInQuery}
                      onChange={(e) => setLinkedInQuery(e.target.value)}
                      placeholder="hiring react developer email"
                      className="ap-field"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-semibold text-[#1A1B21]">Scroll depth (0–5 passes)</label>
                      <span className="rounded-full bg-[#EFF0FF] px-2 py-0.5 text-[11px] font-bold text-[#00236F] tabular-nums">
                        {linkedInScrolls} pass{linkedInScrolls === 1 ? '' : 'es'}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      value={linkedInScrolls}
                      onChange={(e) => setLinkedInScrolls(Number(e.target.value))}
                      className="w-full accent-[#00236F]"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScan('linkedin_posts')}
                  className="ap-press flex w-full items-center justify-center gap-2 rounded-xl bg-[#00236F] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>Discover &amp; Draft from LinkedIn</span>
                </button>
              </div>
            )}

            {importMode === 'page' && (
              <div className="ap-card space-y-4 p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E6FAF1] text-[#006C4A]">
                    <Rss className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[#1A1B21]">Scan Open Platform Page</h2>
                    <p className="text-[11px] text-[#757682]">Reads recruiter emails &amp; mailto links from any open Studio tab</p>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Platform</label>
                  <select
                    value={scanPlatform}
                    onChange={(e) => setScanPlatform(e.target.value as PlatformName)}
                    className="ap-field"
                  >
                    {platforms.map((p) => (
                      <option key={p.platform} value={p.platform}>{p.meta.name}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScan('current_page')}
                  className="ap-press flex w-full items-center justify-center gap-2 rounded-xl bg-[#006C4A] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#00553A] disabled:opacity-50"
                >
                  {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                  <span>Scan Open Page</span>
                </button>
              </div>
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

            {importMode === 'paste' && (
              <form onSubmit={handleImportPaste} className="ap-card space-y-3 p-5">
                <h2 className="text-sm font-bold text-[#1A1B21]">Paste Hiring Posts or Upload CSV</h2>
                <p className="text-[11px] text-[#757682]">
                  Separate posts with blank lines or <code>---</code>. Emails become drafts; phone-only posts save for WhatsApp outreach.
                </p>
                <textarea
                  rows={6}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={'Hiring Senior React Engineer at Stripe.\nMail hiring@stripe.example\n---\nLooking for Full Stack Dev — careers [at] linear [dot] example'}
                  className="ap-field"
                />
                <div className="grid gap-2 sm:grid-cols-3">
                  <select value={pastePlatform} onChange={(e) => setPastePlatform(e.target.value as PlatformName)} className="ap-field">
                    {platforms.map((p) => (
                      <option key={p.platform} value={p.platform}>{p.meta.name}</option>
                    ))}
                  </select>
                  <input type="text" value={pasteRole} onChange={(e) => setPasteRole(e.target.value)} placeholder="Default role" className="ap-field" />
                  <input type="text" value={pasteCompany} onChange={(e) => setPasteCompany(e.target.value)} placeholder="Default company" className="ap-field" />
                </div>
                <input type="url" value={pasteUrl} onChange={(e) => setPasteUrl(e.target.value)} placeholder="Post URL (optional)" className="ap-field" />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={importing || !pasteText.trim()}
                    className="ap-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#00236F] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    Extract &amp; Draft
                  </button>
                  <label className="ap-press inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E1E1EF] bg-white px-4 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA]">
                    <Upload className="h-3.5 w-3.5" /> Import CSV
                    <input type="file" accept=".csv,text/csv" onChange={handleCsvUpload} className="hidden" />
                  </label>
                </div>
              </form>
            )}

            {importMode === 'manual' && (
              <form onSubmit={handleAddManual} className="ap-card space-y-3 p-5">
                <h2 className="text-sm font-bold text-[#1A1B21]">Add Single Recipient Manually</h2>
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
                    className="ap-field flex-1"
                  />
                  <button
                    type="button"
                    disabled={!manualEmail.trim()}
                    onClick={() => void handleVerifyManualEmail()}
                    className="shrink-0 rounded-xl border border-[#E1E1EF] bg-white px-3 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
                  >
                    Check Email
                  </button>
                </div>
                {manualVerifyNote && (
                  <div className={`text-[11px] font-medium ${manualVerifyNote.ok ? 'text-[#006C4A]' : 'text-rose-600'}`}>
                    {manualVerifyNote.reason}
                  </div>
                )}
                <div className="grid gap-2 sm:grid-cols-3">
                  <input type="text" value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Recruiter name" className="ap-field" />
                  <input type="text" value={manualCompany} onChange={(e) => setManualCompany(e.target.value)} placeholder="Company" className="ap-field" />
                  <input type="text" value={manualRole} onChange={(e) => setManualRole(e.target.value)} placeholder="Role" className="ap-field" />
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input type="text" value={manualLocation} onChange={(e) => setManualLocation(e.target.value)} placeholder="Location (optional)" className="ap-field" />
                  <input type="text" value={manualPhone} onChange={(e) => setManualPhone(e.target.value)} placeholder="Phone (optional)" className="ap-field" />
                </div>
                <textarea rows={3} value={manualSnippet} onChange={(e) => setManualSnippet(e.target.value)} placeholder="Optional role context for personalization..." className="ap-field" />
                <button
                  type="submit"
                  disabled={importing || !manualEmail.trim()}
                  className="ap-press flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#00236F] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add &amp; Draft
                </button>
              </form>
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

            {/* Quick Reply & Follow-Up Actions */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={syncingReplies || counts.sent === 0}
                onClick={() => void handleSyncReplies()}
                className="ap-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E1E1EF] bg-white px-3 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
              >
                {syncingReplies ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Sync Replies
              </button>
              <button
                type="button"
                disabled={runningFollowUps || counts.sent === 0}
                onClick={() => void handleRunFollowUps()}
                className="ap-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E1E1EF] bg-white px-3 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
              >
                {runningFollowUps ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                Send Follow-Ups
              </button>
            </div>
          </div>

          {/* Right Live Extracted Preview Pane (4 cols) */}
          <aside className="ap-card space-y-3 p-4 lg:col-span-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#E6FAF1] text-[#006C4A]">
                  <Sparkles className="h-3.5 w-3.5" />
                </span>
                <span className="text-sm font-bold text-[#1A1B21]">Live Extracted Preview</span>
              </div>
              <span className="rounded-full bg-[#EFF0FF] px-2.5 py-0.5 text-[10px] font-bold text-[#00236F] tabular-nums">
                {previewDrafts.length + (phoneLeads[0] ? 1 : 0)} ready
              </span>
            </div>

            {previewDrafts.length === 0 && !phoneLeads[0] ? (
              <div className="space-y-2.5 rounded-xl border border-dashed border-[#C5C5D3] bg-[#FAF8FF] p-5 text-xs text-[#444651]">
                <div className="font-bold text-[#1A1B21]">Personalization Preview</div>
                <p className="leading-relaxed">
                  {renderHighlightedPreview(
                    settings?.templateBody?.slice(0, 170) ||
                      'Hi team, applying for {{role}} at {{company}}. Strong fit in {{matchedSkills}} — {{projectsLine}}.',
                  )}
                </p>
                <div className="flex items-center justify-between border-t border-[#E1E1EF] pt-2 text-[10px] text-[#757682]">
                  <span>Auto-pick: {hasResume ? resumeFilename : 'Upload resume on Profile'}</span>
                  <span className="font-semibold text-[#00236F]">Dynamic tags</span>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {previewDrafts.map((draft) => {
                  const displayCompany = cleanCompanyDisplay(draft.company);
                  const displayRole = cleanRoleDisplay(draft.role);
                  const mono = getCompanyMonogram(displayCompany);
                  return (
                    <div key={draft.id} className="space-y-2 rounded-xl border border-[#E1E1EF] bg-white p-3.5 shadow-2xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${mono.className}`}>
                            {mono.text}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-[#1A1B21]">
                              {displayRole} · {displayCompany}
                            </div>
                            <div className="truncate text-[10px] font-semibold text-[#006C4A]">
                              Verified: {draft.recipientEmail}
                            </div>
                          </div>
                        </div>
                        {draft.matchScore > 0 && (
                          <span className="shrink-0 rounded-full bg-[#E6FAF1] px-2 py-0.5 text-[10px] font-bold text-[#006C4A] tabular-nums">
                            {draft.matchScore}% Match
                          </span>
                        )}
                      </div>

                      <p className="line-clamp-2 text-[11px] leading-relaxed text-[#444651]">
                        {renderHighlightedPreview(draft.body)}
                      </p>

                      <div className="flex items-center justify-between gap-2 border-t border-[#E1E1EF]/70 pt-2">
                        <span className="truncate text-[10px] text-[#757682]">
                          <FileText className="mr-1 inline h-3 w-3" />
                          {draft.attachedResumeName || (hasResume ? resumeFilename : 'No PDF')}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('queue');
                              startEdit(draft);
                            }}
                            className="rounded-md border border-[#E1E1EF] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#1A1B21] hover:bg-[#F4F3FA]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={busyItemId === draft.id || draft.status === 'approved'}
                            onClick={() => void handleQuickStatus(draft.id, 'approved')}
                            className="rounded-md bg-[#00236F] px-2 py-0.5 text-[10px] font-bold text-white disabled:opacity-50"
                          >
                            {draft.status === 'approved' ? 'Approved' : 'Approve'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {phoneLeads[0] && (() => {
                  const lead = phoneLeads[0]!;
                  const displayCompany = cleanCompanyDisplay(lead.company);
                  const mono = getCompanyMonogram(displayCompany);
                  const waHref = lead.whatsappUrl || formatWhatsAppHref(lead.phoneNumber);
                  return (
                    <div className="flex items-center justify-between gap-2.5 rounded-xl border border-[#006C4A]/25 bg-[#E6FAF1]/50 p-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${mono.className}`}>
                          {mono.text}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-[#1A1B21]">
                            {cleanRoleDisplay(lead.role)} · {displayCompany}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] text-[#444651] tabular-nums">
                            <span className="rounded bg-[#FFEDE6] px-1.5 py-0.5 font-bold text-[#95491C]">
                              Phone-Only
                            </span>
                            <span className="truncate">{lead.phoneNumber}</span>
                          </div>
                        </div>
                      </div>
                      {waHref && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#006C4A] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#00553A]"
                        >
                          <MessageCircle className="h-3 w-3" /> WhatsApp
                        </a>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </aside>
        </section>
      )}

      {/* VIEW 2: QUEUE & SEND */}
      {activeTab === 'queue' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'draft', 'approved', 'sent', 'failed', 'skipped'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize transition ${
                    statusFilter === st
                      ? 'bg-[#00236F] text-white'
                      : 'border border-[#E1E1EF] bg-white text-[#444651] hover:bg-[#F4F3FA]'
                  }`}
                >
                  {st} ({counts[st]})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncingReplies || counts.sent === 0}
                onClick={() => void handleSyncReplies()}
                className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
              >
                {syncingReplies ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Sync Replies
              </button>
              <button
                type="button"
                disabled={runningFollowUps || counts.sent === 0}
                onClick={() => void handleRunFollowUps()}
                className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
              >
                {runningFollowUps ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                Follow-Ups
              </button>
              <button
                type="button"
                disabled={sendingBatch || counts.approved === 0}
                onClick={() => void handleSendBatch({ allowAutoDrafts: false })}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#00236F] px-4 py-1.5 text-xs font-bold text-white shadow-xs disabled:opacity-50"
              >
                {sendingBatch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send Approved ({counts.approved})
              </button>
              {settings?.sendMode === 'auto' && counts.draft > 0 && (
                <button
                  type="button"
                  disabled={sendingBatch}
                  onClick={() => void handleSendBatch({ allowAutoDrafts: true })}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#006C4A] px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Auto-Send Drafts
                </button>
              )}
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="ap-card flex flex-col items-center justify-center gap-3 p-12 text-center">
              <Mail className="h-10 w-10 text-[#C5C5D3]" />
              <div className="text-sm font-bold text-[#1A1B21]">No outreach emails in this view</div>
              <p className="max-w-md text-xs text-[#444651]">
                Switch to Find &amp; Import to crawl public ATS boards, scan LinkedIn posts, paste job listings, or upload a CSV.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('import')}
                className="ap-press mt-1 inline-flex items-center gap-1.5 rounded-full bg-[#00236F] px-4 py-2 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Find or Import Emails
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item) => {
                const isEditing = editingId === item.id;
                const isBusy = busyItemId === item.id;
                const displayCompany = cleanCompanyDisplay(item.company);
                const mono = getCompanyMonogram(displayCompany);
                return (
                  <div key={item.id} className="ap-card space-y-3 p-5">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${mono.className}`}>
                          {mono.text}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-[#1A1B21]">
                              {item.recipientEmail}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${STATUS_BADGE[item.status]}`}>
                              {item.status}
                            </span>
                            <span className="rounded-full bg-[#EFF0FF] px-2 py-0.5 text-[10px] font-semibold text-[#00236F]">
                              {SOURCE_LABEL[item.sourceType]}
                            </span>
                            {item.matchScore > 0 && (
                              <span
                                title={item.matchReasons?.join(' · ') || 'Profile match score'}
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                                  item.matchScore >= 70
                                    ? 'bg-[#E6FAF1] text-[#006C4A]'
                                    : item.matchScore >= 45
                                      ? 'bg-[#FFEDE6] text-[#95491C]'
                                      : 'bg-[#F4F3FA] text-[#444651]'
                                }`}
                              >
                                {item.matchScore}% Match
                              </span>
                            )}
                            {item.usedLlm && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF0FF] px-2 py-0.5 text-[10px] font-semibold text-[#00236F]">
                                <Sparkles className="h-2.5 w-2.5" /> AI-tailored
                              </span>
                            )}
                            {item.replyStatus === 'replied' && (
                              <span className="rounded-full bg-[#006C4A] px-2 py-0.5 text-[10px] font-bold capitalize text-white">
                                {item.replyCategory && item.replyCategory !== 'none' && item.replyCategory !== 'replied'
                                  ? item.replyCategory.replace(/_/g, ' ')
                                  : 'Replied'}
                              </span>
                            )}
                            {(item.followUpCount ?? 0) > 0 && (
                              <span className="rounded-full bg-[#EFF0FF] px-2 py-0.5 text-[10px] font-bold text-[#00236F]">
                                Re: ×{item.followUpCount}
                              </span>
                            )}
                            {item.coverLetterAttached && (
                              <span className="rounded-full bg-[#F4F3FA] px-2 py-0.5 text-[10px] font-semibold text-[#444651]">
                                + Cover PDF
                              </span>
                            )}
                            {item.replyStatus === 'bounced' && (
                              <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                Bounced
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#444651]">
                            {item.role && <span>Role: <strong className="text-[#1A1B21]">{cleanRoleDisplay(item.role)}</strong></span>}
                            {item.company && <span>Company: <strong className="text-[#1A1B21]">{displayCompany}</strong></span>}
                            {item.recipientName && <span>Contact: {item.recipientName}</span>}
                            {item.sourceUrl && (
                              <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[#00236F] hover:underline">
                                Source <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>

                          {item.errorMessage && <div className="text-xs font-medium text-rose-600">{item.errorMessage}</div>}

                          {item.sentAt && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#006C4A]">
                              <span>
                                Sent {new Date(item.sentAt).toLocaleString()}
                                {item.attachedResumeName ? ` · ${item.attachedResumeName}` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => void api.outreachDownloadCoverLetter(item.id, displayCompany)}
                                className="inline-flex items-center gap-1 rounded-full bg-[#F4F3FA] px-2 py-0.5 text-[10px] font-semibold text-[#1A1B21] hover:bg-[#E9E7EF]"
                              >
                                <Download className="h-2.5 w-2.5" /> Cover PDF
                              </button>
                              {(item.replyCategory === 'interview_invite' || item.meetingUrl) && (
                                <button
                                  type="button"
                                  onClick={() => void api.interviewDownloadIcs(item.id, displayCompany)}
                                  className="inline-flex items-center gap-1 rounded-full bg-[#EFF0FF] px-2 py-0.5 text-[10px] font-semibold text-[#00236F]"
                                >
                                  <Calendar className="h-2.5 w-2.5" /> .ics
                                </button>
                              )}
                            </div>
                          )}

                          {item.suggestedReply && (
                            <div className="rounded-xl border border-[#00236F]/15 bg-[#EFF0FF]/55 px-3 py-2 text-[11px] text-[#444651]">
                              <span className="font-bold text-[#00236F]">Suggested reply:</span> {item.suggestedReply}
                            </div>
                          )}
                        </div>
                      </div>

                      {item.status !== 'sent' && (
                        <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => (isEditing ? setEditingId(null) : startEdit(item))}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E1E1EF] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1A1B21] hover:bg-[#F4F3FA]"
                          >
                            <Edit3 className="h-3 w-3" /> {isEditing ? 'Close' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRedraft(item.id, undefined)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#00236F]/20 bg-[#EFF0FF] px-2.5 py-1.5 text-[11px] font-semibold text-[#00236F] hover:bg-[#E1E4FF]"
                          >
                            <RefreshCw className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`} /> Re-draft
                          </button>
                          {item.status !== 'approved' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickStatus(item.id, 'approved')}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#E6FAF1] px-2.5 py-1.5 text-[11px] font-semibold text-[#006C4A] hover:bg-[#d3f6e6]"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Approve
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={sendingBatch || isBusy}
                            onClick={() => void handleSendBatch({ itemIds: [item.id] })}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#00236F] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                          >
                            <Send className="h-3 w-3" /> Send
                          </button>
                          {item.status !== 'skipped' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickStatus(item.id, 'skipped')}
                              className="inline-flex items-center rounded-lg bg-[#F4F3FA] p-1.5 text-[#444651] hover:bg-[#E9E7EF]"
                              title="Skip"
                            >
                              <SkipForward className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(item.id)}
                            className="inline-flex items-center rounded-lg bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                            title="Delete"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="space-y-3 rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-4">
                        <div className="grid gap-3 sm:grid-cols-3">
                          <input type="text" value={editRecipientName} onChange={(e) => setEditRecipientName(e.target.value)} placeholder="Recipient name" className="ap-field bg-white" />
                          <input type="text" value={editCompany} onChange={(e) => setEditCompany(e.target.value)} placeholder="Company" className="ap-field bg-white" />
                          <input type="text" value={editRole} onChange={(e) => setEditRole(e.target.value)} placeholder="Role" className="ap-field bg-white" />
                        </div>
                        <input type="text" value={editSubject} onChange={(e) => setEditSubject(e.target.value)} placeholder="Email subject" className="ap-field bg-white font-semibold" />
                        <textarea rows={7} value={editBody} onChange={(e) => setEditBody(e.target.value)} className="ap-field bg-white font-mono text-xs" />
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" disabled={isBusy} onClick={() => void handleSaveEdit(item.id)} className="rounded-full bg-[#1A1B21] px-4 py-1.5 text-xs font-semibold text-white">
                            Save Draft
                          </button>
                          <button type="button" disabled={isBusy} onClick={() => void handleSaveEdit(item.id, 'approved')} className="rounded-full bg-[#00236F] px-4 py-1.5 text-xs font-bold text-white">
                            Save &amp; Approve
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-[#E1E1EF]/70 bg-[#FAF8FF] px-4 py-3 text-xs text-[#444651]">
                        <div className="font-semibold text-[#1A1B21]">Subject: {item.subject}</div>
                        <pre className="mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#444651]">
                          {renderHighlightedPreview(item.body)}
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
    </div>
  );
}
