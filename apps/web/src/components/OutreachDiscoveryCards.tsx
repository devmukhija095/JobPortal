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
  const [targetsText, setTargetsText] = useState('Stripe, Postman, Linear');
  const [selectedFeeds, setSelectedFeeds] = useState<PublicFeedId[]>([]);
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
    <div className="ap-card space-y-4 p-4">
      <div className="flex items-center gap-2">
        <Radar className="h-4 w-4 text-nav" />
        <h2 className="text-base font-semibold text-ink">Company boards, public feeds &amp; job alerts</h2>
      </div>

      <form onSubmit={handleCrawlAts} className="space-y-2">
        <label htmlFor="ats-targets" className="block text-xs font-semibold text-nav">
          Company name, careers page URL, or board target (e.g. <code>Stripe</code>, <code>greenhouse:slug</code>)
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="ats-targets"
            type="text"
            value={targetsText}
            onChange={(e) => setTargetsText(e.target.value)}
            className="ap-field flex-1"
          />
          <button
            type="submit"
            disabled={busy !== null}
            className="ap-btn ap-btn-primary shrink-0"
          >
            {busy === 'ats' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Crawl boards
          </button>
        </div>
      </form>

      <div className="space-y-2.5 border-t border-line pt-3.5">
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-nav">Public job feeds</div>
          <p className="text-xs text-muted">Mostly remote and foreign jobs. Off by default.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PUBLIC_FEEDS.map((f) => {
            const on = selectedFeeds.includes(f.id);
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => toggleFeed(f.id)}
                className={`rounded-[14px] px-2.5 py-1 text-xs font-semibold transition-colors ${
                  on
                    ? 'border border-pri-line bg-peach text-link'
                    : 'border border-line bg-white text-nav hover:bg-soft'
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
            className="ap-btn ap-btn-primary"
          >
            {busy === 'feeds' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Fetch feeds
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleJobAlerts()}
            className="ap-btn ap-btn-secondary"
          >
            {busy === 'alerts' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5 text-nav" />}
            Parse IMAP job alerts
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
            : `No public hiring emails found on ${res.domain || domain}.${res.note ? ` ${res.note}` : ' Most large companies do not show one.'}`,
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
    <div className="ap-card space-y-4 p-4">
      <form onSubmit={handleFindEmails} className="space-y-2.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Globe className="h-4 w-4 text-nav" /> Company domain email finder
          </div>
          <p className="text-xs text-muted">Manual tool. Most large companies do not show one.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="stripe.com or careers URL"
            aria-label="Company domain or URL"
            className="ap-field"
          />
          <input
            type="text"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Target role (optional)"
            aria-label="Target role"
            className="ap-field"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-nav">
            <input
              type="checkbox"
              checked={draftLeads}
              onChange={(e) => setDraftLeads(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-link"
            />
            Auto-draft outreach emails
          </label>
          <button
            type="submit"
            disabled={busy !== null || !domain.trim()}
            className="ap-btn ap-btn-primary"
          >
            {busy === 'domain' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Find emails
          </button>
        </div>
        {foundEmails && foundEmails.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {foundEmails.map((em) => (
              <span key={em} className="rounded-full bg-ok px-2.5 py-0.5 text-xs font-semibold text-ok-ink">
                {em}
              </span>
            ))}
          </div>
        )}
      </form>

      <form onSubmit={handleCheckLink} className="space-y-2 border-t border-line pt-3.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Link2 className="h-3.5 w-3.5 text-nav" /> Dead-link checker
        </div>
        <div className="flex gap-2">
          <input
            type="url"
            value={checkUrl}
            onChange={(e) => setCheckUrl(e.target.value)}
            placeholder="https://boards.greenhouse.io/..."
            aria-label="Job URL to check"
            className="ap-field flex-1"
          />
          <button
            type="submit"
            disabled={busy !== null || !checkUrl.trim()}
            className="ap-btn ap-btn-secondary shrink-0"
          >
            {busy === 'link' ? 'Checking...' : 'Check link'}
          </button>
        </div>
        {linkResult && (
          <div
            className={`inline-flex items-center gap-1.5 rounded-[14px] border px-2.5 py-1.5 text-xs font-medium ${
              linkResult.alive
                ? 'border-line bg-peach text-link'
                : 'border-bad-ink/20 bg-bad text-bad-ink'
            }`}
          >
            {linkResult.alive ? <CheckCircle2 className="h-3.5 w-3.5 text-nav" /> : <XCircle className="h-3.5 w-3.5" />}
            {linkResult.reason}
            {linkResult.status ? ` (HTTP ${linkResult.status})` : ''}
          </div>
        )}
      </form>

      <form onSubmit={handleVerifyMx} className="space-y-2 border-t border-line pt-3.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <ShieldCheck className="h-3.5 w-3.5 text-nav" /> Email typo &amp; MX verifier
        </div>
        <div className="flex gap-2">
          <input
            type="email"
            value={verifyEmail}
            onChange={(e) => setVerifyEmail(e.target.value)}
            placeholder="hr@gmial.com"
            aria-label="Email address to verify"
            className="ap-field flex-1"
          />
          <button
            type="submit"
            disabled={busy !== null || !verifyEmail.trim()}
            className="ap-btn ap-btn-secondary shrink-0"
          >
            {busy === 'mx' ? 'Checking...' : 'Verify MX'}
          </button>
        </div>
        {verifyResult && (
          <div
            className={`inline-flex items-center gap-1.5 rounded-[14px] border px-2.5 py-1.5 text-xs font-medium ${
              verifyResult.ok
                ? 'border-line bg-peach text-link'
                : 'border-bad-ink/20 bg-bad text-bad-ink'
            }`}
          >
            {verifyResult.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-nav" /> : <XCircle className="h-3.5 w-3.5" />}
            {verifyResult.reason}
          </div>
        )}
      </form>
    </div>
  );
}
