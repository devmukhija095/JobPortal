import {
  Building2,
  Calendar,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { DashboardApplicationEntry, InterviewPrepSheet, LinkedInConnection } from '../types';

interface ApplicationDetailDrawerProps {
  entry: DashboardApplicationEntry | null;
  timeZone: string;
  onClose: () => void;
}

function formatWhatsAppHref(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `https://wa.me/91${digits}`;
  return `https://wa.me/${digits}`;
}

function formatTimestamp(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('en-US', {
      timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return d.toLocaleString();
  }
}

function statusClasses(status: string): string {
  switch (status) {
    case 'sent':
    case 'applied':
      return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
    case 'approved':
    case 'sending':
      return 'bg-[#eef4ff] text-[#204887] ring-[#204887]/20';
    case 'failed':
      return 'bg-rose-50 text-rose-700 ring-rose-200';
    default:
      return 'bg-slate-100 text-slate-600 ring-slate-200';
  }
}

export function ApplicationDetailDrawer({
  entry,
  timeZone,
  onClose,
}: ApplicationDetailDrawerProps) {
  const [copied, setCopied] = useState<'email' | 'phone' | 'reply' | string | null>(null);
  const [busyAction, setBusyAction] = useState<'cl' | 'ics' | 'prep' | 'ref' | null>(null);
  const [prepSheet, setPrepSheet] = useState<InterviewPrepSheet | null>(null);
  const [referralMatches, setReferralMatches] = useState<Array<{ connection: LinkedInConnection; dmDraft: string }> | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  useEffect(() => {
    setPrepSheet(null);
    setReferralMatches(null);
    setActionMsg(null);
  }, [entry?.id]);

  useEffect(() => {
    if (!entry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [entry, onClose]);

  if (!entry) return null;

  const copy = async (value: string, field: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(field);
      setTimeout(() => setCopied((prev) => (prev === field ? null : prev)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCoverLetter = async () => {
    setBusyAction('cl');
    setActionMsg(null);
    try {
      await api.outreachDownloadCoverLetter(entry.id, entry.company || 'company');
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Cover letter download failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleIcs = async () => {
    setBusyAction('ics');
    setActionMsg(null);
    try {
      await api.interviewDownloadIcs(entry.id, entry.company || 'call');
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Calendar invite download failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadPrep = async () => {
    if (prepSheet) {
      setPrepSheet(null);
      return;
    }
    setBusyAction('prep');
    setActionMsg(null);
    try {
      const res = await api.interviewPrep(entry.id);
      setPrepSheet(res.prep);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Could not load prep sheet.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckReferrals = async () => {
    if (!entry.company) return;
    setBusyAction('ref');
    setActionMsg(null);
    try {
      const res = await api.referralsMatch(entry.company, entry.role, entry.sourceUrl);
      setReferralMatches(res.matches);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Could not check referrals.');
    } finally {
      setBusyAction(null);
    }
  };

  const waHref = entry.contactPhone ? formatWhatsAppHref(entry.contactPhone) : '';

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/30 backdrop-blur-[2px] transition-opacity"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Application details"
        className="relative z-10 flex h-full w-full max-w-lg flex-col bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-5">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ring-1 ${statusClasses(entry.status)}`}
              >
                {entry.status}
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                {entry.platform}
              </span>
              {entry.matchScore > 0 && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 tabular-nums ${
                    entry.matchScore >= 70
                      ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                      : entry.matchScore >= 45
                        ? 'bg-amber-50 text-amber-800 ring-amber-200'
                        : 'bg-slate-100 text-slate-600 ring-slate-200'
                  }`}
                >
                  {entry.matchScore}% Match
                </span>
              )}
              {entry.replyStatus === 'replied' && (
                <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold text-white capitalize">
                  {entry.replyCategory && entry.replyCategory !== 'none' && entry.replyCategory !== 'replied'
                    ? entry.replyCategory.replace(/_/g, ' ')
                    : 'Replied'}
                </span>
              )}
              {entry.replyStatus === 'bounced' && (
                <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[10px] font-bold text-white">
                  Bounced
                </span>
              )}
              {(entry.followUpCount ?? 0) > 0 && (
                <span className="rounded-full bg-[#eef4ff] px-2.5 py-0.5 text-[10px] font-bold text-[#204887]">
                  Re: ×{entry.followUpCount}
                </span>
              )}
              {entry.coverLetterAttached && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                  + Cover PDF
                </span>
              )}
            </div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <Building2 className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="truncate">{entry.company || 'Unknown Company'}</span>
            </h2>
            <p className="text-sm font-medium text-slate-600">{entry.role || 'Role not specified'}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Quick Metadata */}
          <div className="space-y-2.5 rounded-2xl bg-slate-50/90 p-4 text-xs ring-1 ring-slate-200/70">
            <div className="flex items-center justify-between gap-2 text-slate-500">
              <span>Date &amp; Time</span>
              <span className="font-semibold text-slate-800 tabular-nums">
                {formatTimestamp(entry.timestamp, timeZone)}
              </span>
            </div>

            {entry.location && (
              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" /> Location
                </span>
                <span className="font-semibold text-slate-800">{entry.location}</span>
              </div>
            )}

            {entry.recipientEmail && (
              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Mail className="h-3.5 w-3.5 text-[#204887]" /> Sent To
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <span className="truncate">{entry.recipientEmail}</span>
                  <button
                    type="button"
                    onClick={() => void copy(entry.recipientEmail, 'email')}
                    className="rounded-md bg-white p-1 text-slate-500 ring-1 ring-slate-200 hover:text-[#204887]"
                    title="Copy email"
                  >
                    {copied === 'email' ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </span>
              </div>
            )}

            {entry.recipientName && (
              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span>Contact Name</span>
                <span className="font-semibold text-slate-800">{entry.recipientName}</span>
              </div>
            )}

            {entry.attachedResumeName && (
              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <FileText className="h-3.5 w-3.5" /> Resume
                </span>
                <span className="truncate font-semibold text-slate-800">
                  {entry.attachedResumeName}
                </span>
              </div>
            )}

            {entry.contactPhone && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Phone className="h-3.5 w-3.5 text-amber-600" /> {entry.contactPhone}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copy(entry.contactPhone, 'phone')}
                    className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200"
                  >
                    {copied === 'phone' ? 'Copied' : 'Copy'}
                  </button>
                  <a
                    href={`tel:${entry.contactPhone}`}
                    className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200"
                  >
                    Call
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
            )}
          </div>

          {/* Reply / Bounce Banner */}
          {entry.replySnippet && (
            <div
              className={`rounded-2xl p-4 text-xs ring-1 ${
                entry.replyStatus === 'bounced'
                  ? 'bg-rose-50 text-rose-900 ring-rose-200'
                  : 'bg-emerald-50 text-emerald-900 ring-emerald-200'
              }`}
            >
              <div className="font-bold">
                {entry.replyStatus === 'bounced'
                  ? 'Delivery Bounce Notice'
                  : entry.replyCategory && entry.replyCategory !== 'none'
                    ? `Recruiter Reply · ${entry.replyCategory.replace(/_/g, ' ')}`
                    : 'Recruiter Reply'}
              </div>
              <p className="mt-1 leading-relaxed">{entry.replySnippet}</p>
              {entry.meetingUrl && (
                <a
                  href={entry.meetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 font-semibold underline"
                >
                  <ExternalLink className="h-3 w-3" /> Join Meeting Link
                </a>
              )}
            </div>
          )}

          {/* Suggested Reply Draft */}
          {entry.suggestedReply && (
            <div className="space-y-1.5 rounded-2xl bg-[#f5f8ff] p-4 text-xs ring-1 ring-[#204887]/15">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-bold text-[#204887]">
                  <Sparkles className="h-3.5 w-3.5" /> Suggested Reply Draft
                </span>
                <button
                  type="button"
                  onClick={() => void copy(entry.suggestedReply!, 'reply')}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#204887] ring-1 ring-[#204887]/20"
                >
                  {copied === 'reply' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copied === 'reply' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700">
                {entry.suggestedReply}
              </pre>
            </div>
          )}

          {/* Power Actions: Cover Letter PDF, .ics Calendar, 1-Page Prep Sheet, Warm Referrals */}
          <div className="flex flex-wrap gap-2">
            {entry.channel === 'email' && (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleCoverLetter()}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busyAction === 'cl' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                  Cover Letter PDF
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleIcs()}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busyAction === 'ics' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Calendar className="h-3 w-3" />}
                  Calendar .ics
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleLoadPrep()}
                  className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busyAction === 'prep' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                  {prepSheet ? 'Hide Prep Sheet' : '1-Page Prep Sheet'}
                </button>
              </>
            )}
            {entry.company && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleCheckReferrals()}
                className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                {busyAction === 'ref' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Users className="h-3 w-3" />}
                Check Referrals
              </button>
            )}
          </div>

          {actionMsg && (
            <div className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
              {actionMsg}
            </div>
          )}

          {prepSheet && (
            <div className="space-y-2.5 rounded-2xl bg-slate-50 p-4 text-xs ring-1 ring-slate-200/70">
              <div className="font-bold text-slate-900">1-Page Interview Prep · {prepSheet.company}</div>
              {prepSheet.keyTopics.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {prepSheet.keyTopics.map((t, i) => (
                    <span key={i} className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[10px] font-semibold text-[#204887]">
                      {t}
                    </span>
                  ))}
                </div>
              )}
              <div>
                <div className="font-semibold text-slate-700">Talking Points</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                  {prepSheet.talkingPoints.map((p, i) => <li key={i}>{p}</li>)}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-slate-700">Likely Questions</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                  {prepSheet.likelyQuestions.map((q, i) => <li key={i}>{q}</li>)}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-slate-700">Questions to Ask</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                  {prepSheet.questionsToAsk.map((q, i) => <li key={i}>{q}</li>)}
                </ul>
              </div>
            </div>
          )}

          {referralMatches && (
            <div className="space-y-2 rounded-2xl bg-slate-50 p-4 text-xs ring-1 ring-slate-200/70">
              <div className="font-bold text-slate-900">
                LinkedIn Referrals at {entry.company} ({referralMatches.length})
              </div>
              {referralMatches.length === 0 ? (
                <p className="text-slate-500">
                  No matches in your imported Connections.csv. Import connections in Settings → Referrals &amp; Q&amp;A.
                </p>
              ) : (
                referralMatches.map((m) => (
                  <div key={m.connection.id} className="space-y-1.5 rounded-xl bg-white p-3 ring-1 ring-slate-200/70">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{m.connection.fullName}</div>
                        <div className="text-[11px] text-slate-500">{m.connection.position || m.connection.company}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copy(m.dmDraft, `ref-${m.connection.id}`)}
                        className="rounded-full bg-[#eef4ff] px-2.5 py-1 text-[10px] font-semibold text-[#204887]"
                      >
                        {copied === `ref-${m.connection.id}` ? 'Copied DM' : 'Copy DM'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Error */}
          {entry.errorMessage && (
            <div className="rounded-2xl bg-rose-50 p-4 text-xs font-medium text-rose-800 ring-1 ring-rose-200">
              {entry.errorMessage}
            </div>
          )}

          {/* Match Reasons */}
          {entry.matchReasons && entry.matchReasons.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Why It Matched
              </div>
              <div className="flex flex-wrap gap-1.5">
                {entry.matchReasons.map((r, i) => (
                  <span
                    key={i}
                    className="rounded-full bg-[#eef4ff] px-2.5 py-1 text-[11px] font-medium text-[#204887]"
                  >
                    {r}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Message / Description */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              {entry.channel === 'email' ? 'Email Sent / Draft' : 'Role Notes'}
            </div>
            {entry.subject && (
              <div className="rounded-xl bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-900 ring-1 ring-slate-200/70">
                {entry.subject}
              </div>
            )}
            {entry.body && (
              <pre className="whitespace-pre-wrap rounded-2xl bg-slate-50 p-4 font-sans text-xs leading-relaxed text-slate-700 ring-1 ring-slate-200/70">
                {entry.body}
              </pre>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-6 py-4">
          {entry.sourceUrl ? (
            <a
              href={entry.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#eef4ff] px-4 py-2 text-xs font-semibold text-[#204887] hover:bg-[#dce8ff]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open Original Post</span>
            </a>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="ap-press rounded-full bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </aside>
    </div>
  );
}
