import {
  CheckCircle2,
  Globe,
  Link2,
  Loader2,
  Mail,
  Radar,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { PublicFeedId } from '../types';

const PUBLIC_FEEDS: Array<{ id: PublicFeedId; label: string }> = [
  { id: 'hn_hiring', label: 'HN Who is Hiring' },
  { id: 'arbeitnow', label: 'Arbeitnow' },
  { id: 'remotive', label: 'Remotive' },
  { id: 'remoteok', label: 'RemoteOK' },
];

export function AtsFeedsCard({
  onComplete,
}: {
  onComplete: (notice: { kind: 'success' | 'warning' | 'error'; text: string }) => Promise<void> | void;
}) {
  const [targetsText, setTargetsText] = useState('greenhouse:stripe, lever:postman, ashby:linear');
  const [selectedFeeds, setSelectedFeeds] = useState<PublicFeedId[]>(['hn_hiring', 'arbeitnow', 'remotive']);
  const [busy, setBusy] = useState<'ats' | 'feeds' | 'alerts' | null>(null);

  const toggleFeed = (id: PublicFeedId) => {
    setSelectedFeeds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleCrawlAts = async (e: FormEvent) => {
    e.preventDefault();
    const targets = targetsText
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (targets.length === 0) return;
    setBusy('ats');
    try {
      const res = await api.discoverAts({ targets, saveJobs: true, draftEmails: true });
      await onComplete({
        kind: res.errors.length > 0 && res.foundCount === 0 ? 'warning' : 'success',
        text: `ATS crawl found ${res.foundCount} job(s), saved ${res.savedJobsCount} to queue, and drafted ${res.draftedCount} email(s).${
          res.errors.length > 0 ? ` Notes: ${res.errors.slice(0, 2).join('; ')}` : ''
        }`,
      });
    } catch (err) {
      await onComplete({ kind: 'error', text: err instanceof Error ? err.message : 'ATS crawl failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleFetchFeeds = async () => {
    if (selectedFeeds.length === 0) return;
    setBusy('feeds');
    try {
      const res = await api.discoverFeeds({ feeds: selectedFeeds, saveJobs: true, draftEmails: true });
      await onComplete({
        kind: res.errors.length > 0 && res.foundCount === 0 ? 'warning' : 'success',
        text: `Public feeds returned ${res.foundCount} job(s), ${res.emailsFound} email(s), drafted ${res.draftedCount}.${
          res.errors.length > 0 ? ` Notes: ${res.errors.slice(0, 2).join('; ')}` : ''
        }`,
      });
    } catch (err) {
      await onComplete({ kind: 'error', text: err instanceof Error ? err.message : 'Feed fetch failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleJobAlerts = async () => {
    setBusy('alerts');
    try {
      const res = await api.discoverJobAlerts();
      await onComplete({
        kind: res.ok ? 'success' : 'warning',
        text: `${res.message} Saved ${res.savedJobsCount} job(s), drafted ${res.draftedCount} email(s).`,
      });
    } catch (err) {
      await onComplete({ kind: 'error', text: err instanceof Error ? err.message : 'Job-alert sync failed.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="ap-card space-y-5 p-6">
      <div className="flex items-center gap-2">
        <Radar className="h-4 w-4 text-[#204887]" />
        <h2 className="text-sm font-bold text-slate-900">CAPTCHA-Free Public ATS, Feeds &amp; Job Alerts</h2>
      </div>

      <form onSubmit={handleCrawlAts} className="space-y-2.5">
        <label className="block text-[11px] font-semibold text-slate-700">
          Public ATS Board Targets (<code>greenhouse:slug</code>, <code>lever:slug</code>, <code>ashby:slug</code>, or board URL)
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={targetsText}
            onChange={(e) => setTargetsText(e.target.value)}
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
          />
          <button
            type="submit"
            disabled={busy !== null}
            className="ap-press inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            {busy === 'ats' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Crawl Boards
          </button>
        </div>
      </form>

      <div className="space-y-2.5 border-t border-slate-100 pt-4">
        <div className="text-[11px] font-semibold text-slate-700">Free Public Job Feeds</div>
        <div className="flex flex-wrap gap-1.5">
          {PUBLIC_FEEDS.map((f) => {
            const on = selectedFeeds.includes(f.id);
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => toggleFeed(f.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold ring-1 ${
                  on
                    ? 'bg-[#eef4ff] text-[#204887] ring-[#204887]/40'
                    : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== null || selectedFeeds.length === 0}
            onClick={() => void handleFetchFeeds()}
            className="ap-press inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {busy === 'feeds' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Fetch Public Feeds
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleJobAlerts()}
            className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
          >
            {busy === 'alerts' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
            Parse IMAP Job Alerts
          </button>
        </div>
      </div>
    </div>
  );
}

export function DomainAndSafetyToolsCard({
  onDrafted,
}: {
  onDrafted: (notice: { kind: 'success' | 'warning' | 'error'; text: string }) => Promise<void> | void;
}) {
  const [domain, setDomain] = useState('');
  const [role, setRole] = useState('');
  const [draftLeads, setDraftLeads] = useState(true);
  const [foundEmails, setFoundEmails] = useState<string[] | null>(null);

  const [checkUrl, setCheckUrl] = useState('');
  const [linkResult, setLinkResult] = useState<{ alive: boolean; status: number; reason: string } | null>(null);

  const [verifyEmail, setVerifyEmail] = useState('');
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; reason: string; suggestion?: string | null } | null>(null);

  const [busy, setBusy] = useState<'domain' | 'link' | 'mx' | null>(null);

  const handleFindEmails = async (e: FormEvent) => {
    e.preventDefault();
    if (!domain.trim()) return;
    setBusy('domain');
    try {
      const res = await api.discoverCompanyEmails({
        domainOrUrl: domain.trim(),
        role: role.trim(),
        draftLeads,
      });
      setFoundEmails(res.emails);
      await onDrafted({
        kind: res.emails.length > 0 ? 'success' : 'warning',
        text:
          res.emails.length > 0
            ? `Found ${res.emails.length} public hiring email(s) on ${res.domain}${res.draftedCount ? ` (${res.draftedCount} drafted)` : ''}.`
            : `No public hiring emails found on ${res.domain || domain}.`,
      });
    } catch (err) {
      await onDrafted({ kind: 'error', text: err instanceof Error ? err.message : 'Domain lookup failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCheckLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!checkUrl.trim()) return;
    setBusy('link');
    try {
      const res = await api.discoverCheckLink(checkUrl.trim());
      setLinkResult(res);
    } catch (err) {
      setLinkResult({ alive: false, status: 0, reason: err instanceof Error ? err.message : 'Check failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyMx = async (e: FormEvent) => {
    e.preventDefault();
    if (!verifyEmail.trim()) return;
    setBusy('mx');
    try {
      const res = await api.outreachVerifyEmail(verifyEmail.trim());
      setVerifyResult(res);
    } catch (err) {
      setVerifyResult({ ok: false, reason: err instanceof Error ? err.message : 'Verification failed.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="ap-card space-y-5 p-6">
      <form onSubmit={handleFindEmails} className="space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Globe className="h-4 w-4 text-[#204887]" /> Company Domain → Public Hiring Email Finder
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="stripe.com or careers URL"
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
          />
          <input
            type="text"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Target role (optional)"
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={draftLeads}
              onChange={(e) => setDraftLeads(e.target.checked)}
              className="rounded border-slate-300 text-[#204887]"
            />
            Auto-draft outreach emails
          </label>
          <button
            type="submit"
            disabled={busy !== null || !domain.trim()}
            className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50"
          >
            {busy === 'domain' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Find Emails
          </button>
        </div>
        {foundEmails && foundEmails.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {foundEmails.map((em) => (
              <span key={em} className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                {em}
              </span>
            ))}
          </div>
        )}
      </form>

      <form onSubmit={handleCheckLink} className="space-y-2 border-t border-slate-100 pt-4">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
          <Link2 className="h-3.5 w-3.5 text-[#204887]" /> Ghost-Job / Dead-Link Checker
        </div>
        <div className="flex gap-2">
          <input
            type="url"
            value={checkUrl}
            onChange={(e) => setCheckUrl(e.target.value)}
            placeholder="https://boards.greenhouse.io/..."
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
          />
          <button
            type="submit"
            disabled={busy !== null || !checkUrl.trim()}
            className="rounded-full bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {busy === 'link' ? 'Checking...' : 'Check Link'}
          </button>
        </div>
        {linkResult && (
          <div className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-medium ${linkResult.alive ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
            {linkResult.alive ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
            {linkResult.reason}{linkResult.status ? ` (HTTP ${linkResult.status})` : ''}
          </div>
        )}
      </form>

      <form onSubmit={handleVerifyMx} className="space-y-2 border-t border-slate-100 pt-4">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
          <ShieldCheck className="h-3.5 w-3.5 text-[#204887]" /> Pre-Flight Email Typo &amp; MX Verifier
        </div>
        <div className="flex gap-2">
          <input
            type="email"
            value={verifyEmail}
            onChange={(e) => setVerifyEmail(e.target.value)}
            placeholder="hr@gmial.com"
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#204887]"
          />
          <button
            type="submit"
            disabled={busy !== null || !verifyEmail.trim()}
            className="rounded-full bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {busy === 'mx' ? 'Checking...' : 'Verify MX'}
          </button>
        </div>
        {verifyResult && (
          <div className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-medium ${verifyResult.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
            {verifyResult.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
            {verifyResult.reason}
          </div>
        )}
      </form>
    </div>
  );
}
