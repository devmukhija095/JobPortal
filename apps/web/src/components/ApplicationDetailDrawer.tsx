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
import { cleanCompanyDisplay, cleanRoleDisplay, formatWhatsAppHref, getCompanyMonogram } from '../lib/ui-format';
import type { DashboardApplicationEntry, InterviewPrepSheet, LinkedInConnection } from '../types';

interface ApplicationDetailDrawerProps {
  entry: DashboardApplicationEntry | null;
  timeZone: string;
  onClose: () => void;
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
      return 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20';
    case 'approved':
    case 'sending':
      return 'bg-[#EFF0FF] text-[#00236F] ring-[#00236F]/20';
    case 'needs_confirmation':
      return 'bg-[#FFEDE6] text-[#95491C] ring-[#95491C]/20';
    case 'failed':
      return 'bg-rose-50 text-rose-700 ring-rose-200';
    default:
      return 'bg-[#F4F3FA] text-[#444651] ring-[#E1E1EF]';
  }
}

export function ApplicationDetailDrawer({
  entry,
  timeZone,
  onClose,
}: ApplicationDetailDrawerProps) {
  const [copied, setCopied] = useState<string | null>(null);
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
  const displayCompany = cleanCompanyDisplay(entry.company);
  const displayRole = cleanRoleDisplay(entry.role);
  const mono = getCompanyMonogram(displayCompany);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        onClick={onClose}
        className="absolute inset-0 bg-[#1A1B21]/30 backdrop-blur-[2px] transition-opacity"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Application details"
        className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-[#E1E1EF] bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E1E1EF]/80 px-6 py-5">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold shadow-2xs ${mono.className}`}>
              {mono.text}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ring-1 ${statusClasses(entry.status)}`}
                >
                  {entry.status}
                </span>
                <span className="rounded-full bg-[#F4F3FA] px-2.5 py-0.5 text-[10px] font-semibold uppercase text-[#444651]">
                  {entry.platform}
                </span>
                {entry.replyStatus === 'replied' && (
                  <span className="rounded-full bg-[#006C4A] px-2.5 py-0.5 text-[10px] font-bold capitalize text-white">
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
                  <span className="rounded-full bg-[#EFF0FF] px-2.5 py-0.5 text-[10px] font-bold text-[#00236F]">
                    Re: ×{entry.followUpCount}
                  </span>
                )}
                {entry.coverLetterAttached && (
                  <span className="rounded-full bg-[#F4F3FA] px-2.5 py-0.5 text-[10px] font-semibold text-[#444651]">
                    + Cover PDF
                  </span>
                )}
              </div>
              <h2 className="flex items-center gap-1.5 text-lg font-bold tracking-tight text-[#1A1B21]">
                <Building2 className="h-4 w-4 shrink-0 text-[#757682]" />
                <span className="truncate">{displayCompany}</span>
              </h2>
              <p className="text-xs font-medium text-[#444651]">{displayRole}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F4F3FA] text-[#444651] hover:bg-[#E9E7EF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="ap-scroll flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Match Fit Gradient Meter */}
          {entry.matchScore > 0 && (
            <div className="rounded-2xl border border-[#E1E1EF] bg-[#FAF8FF] p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#444651]">Profile Match</span>
                <span className="font-bold text-[#00236F] tabular-nums">{entry.matchScore}% Fit</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E1E1EF]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#00236F] to-[#006C4A] transition-all"
                  style={{ width: `${Math.min(100, entry.matchScore)}%` }}
                />
              </div>
              {entry.matchReasons && entry.matchReasons.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {entry.matchReasons.map((r, i) => (
                    <span
                      key={i}
                      className="rounded-full border border-[#E1E1EF] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#1A1B21]"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Quick Metadata */}
          <div className="space-y-2.5 rounded-2xl border border-[#E1E1EF]/80 bg-[#F4F3FA]/65 p-4 text-xs">
            <div className="flex items-center justify-between gap-2 text-[#444651]">
              <span>Date &amp; Time</span>
              <span className="font-semibold text-[#1A1B21] tabular-nums">
                {formatTimestamp(entry.timestamp, timeZone)}
              </span>
            </div>

            {entry.location && (
              <div className="flex items-center justify-between gap-2 text-[#444651]">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-[#757682]" /> Location
                </span>
                <span className="font-semibold text-[#1A1B21]">{entry.location}</span>
              </div>
            )}

            {entry.recipientEmail && (
              <div className="flex items-center justify-between gap-2 text-[#444651]">
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-[#00236F]" /> Recruiter
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#1A1B21]">
                  <span className="truncate">{entry.recipientEmail}</span>
                  <button
                    type="button"
                    onClick={() => void copy(entry.recipientEmail, 'email')}
                    className="rounded-md border border-[#E1E1EF] bg-white p-1 text-[#444651] hover:text-[#00236F]"
                    title="Copy email"
                  >
                    {copied === 'email' ? (
                      <Check className="h-3 w-3 text-[#006C4A]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </span>
              </div>
            )}

            {entry.recipientName && (
              <div className="flex items-center justify-between gap-2 text-[#444651]">
                <span>Contact Name</span>
                <span className="font-semibold text-[#1A1B21]">{entry.recipientName}</span>
              </div>
            )}

            {entry.attachedResumeName && (
              <div className="flex items-center justify-between gap-2 text-[#444651]">
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-[#757682]" /> Resume
                </span>
                <span className="truncate font-semibold text-[#1A1B21]">
                  {entry.attachedResumeName}
                </span>
              </div>
            )}

            {entry.contactPhone && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E1E1EF] pt-2.5 text-[#444651]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#1A1B21] tabular-nums">
                  <Phone className="h-3.5 w-3.5 text-[#95491C]" /> {entry.contactPhone}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copy(entry.contactPhone, 'phone')}
                    className="rounded-full border border-[#E1E1EF] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#1A1B21]"
                  >
                    {copied === 'phone' ? 'Copied' : 'Copy'}
                  </button>
                  <a
                    href={`tel:${entry.contactPhone}`}
                    className="rounded-full border border-[#E1E1EF] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#1A1B21]"
                  >
                    Call
                  </a>
                  {waHref && (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full bg-[#006C4A] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#00553A]"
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
                  : 'bg-[#E6FAF1]/75 text-[#003825] ring-[#006C4A]/20'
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
            <div className="space-y-1.5 rounded-2xl border border-[#00236F]/15 bg-[#EFF0FF]/60 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-bold text-[#00236F]">
                  <Sparkles className="h-3.5 w-3.5" /> Suggested Reply Draft
                </span>
                <button
                  type="button"
                  onClick={() => void copy(entry.suggestedReply!, 'reply')}
                  className="inline-flex items-center gap-1 rounded-full border border-[#00236F]/20 bg-white px-2.5 py-1 text-[10px] font-semibold text-[#00236F]"
                >
                  {copied === 'reply' ? <Check className="h-3 w-3 text-[#006C4A]" /> : <Copy className="h-3 w-3" />}
                  {copied === 'reply' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#444651]">
                {entry.suggestedReply}
              </pre>
            </div>
          )}

          {/* Power Actions */}
          <div className="grid grid-cols-2 gap-2">
            {entry.channel === 'email' && (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleCoverLetter()}
                  className="ap-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E1E1EF] bg-white px-3 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
                >
                  {busyAction === 'cl' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Cover Letter PDF
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleLoadPrep()}
                  className="ap-press inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#00236F] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  {busyAction === 'prep' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                  {prepSheet ? 'Hide Prep Sheet' : 'Interview Prep Sheet'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleIcs()}
                  className="ap-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E1E1EF] bg-white px-3 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
                >
                  {busyAction === 'ics' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Calendar className="h-3.5 w-3.5" />}
                  Calendar .ics
                </button>
              </>
            )}
            {entry.company && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleCheckReferrals()}
                className="ap-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E1E1EF] bg-white px-3 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA] disabled:opacity-50"
              >
                {busyAction === 'ref' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Users className="h-3.5 w-3.5" />}
                Check Referrals
              </button>
            )}
          </div>

          {actionMsg && (
            <div className="rounded-xl bg-[#FFEDE6] px-3 py-2 text-[11px] font-medium text-[#552000] ring-1 ring-[#95491C]/20">
              {actionMsg}
            </div>
          )}

          {prepSheet && (
            <div className="space-y-2.5 rounded-2xl border border-[#E1E1EF] bg-[#FAF8FF] p-4 text-xs">
              <div className="font-bold text-[#1A1B21]">1-Page Interview Prep · {prepSheet.company}</div>
              {prepSheet.keyTopics.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {prepSheet.keyTopics.map((t, i) => (
                    <span key={i} className="rounded-full bg-[#EFF0FF] px-2 py-0.5 text-[10px] font-semibold text-[#00236F]">
                      {t}
                    </span>
                  ))}
                </div>
              )}
              <div>
                <div className="font-semibold text-[#1A1B21]">Talking Points</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#444651]">
                  {prepSheet.talkingPoints.map((p, i) => <li key={i}>{p}</li>)}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-[#1A1B21]">Likely Questions</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#444651]">
                  {prepSheet.likelyQuestions.map((q, i) => <li key={i}>{q}</li>)}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-[#1A1B21]">Questions to Ask</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#444651]">
                  {prepSheet.questionsToAsk.map((q, i) => <li key={i}>{q}</li>)}
                </ul>
              </div>
            </div>
          )}

          {referralMatches && (
            <div className="space-y-2 rounded-2xl border border-[#E1E1EF] bg-[#FAF8FF] p-4 text-xs">
              <div className="font-bold text-[#1A1B21]">
                LinkedIn Referrals at {displayCompany} ({referralMatches.length})
              </div>
              {referralMatches.length === 0 ? (
                <p className="text-[#444651]">
                  No matches in your imported Connections.csv. Import connections in Settings → Referrals &amp; Q&amp;A.
                </p>
              ) : (
                referralMatches.map((m) => (
                  <div key={m.connection.id} className="space-y-1.5 rounded-xl border border-[#E1E1EF] bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-[#1A1B21]">{m.connection.fullName}</div>
                        <div className="text-[11px] text-[#444651]">{m.connection.position || m.connection.company}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copy(m.dmDraft, `ref-${m.connection.id}`)}
                        className="rounded-full bg-[#EFF0FF] px-2.5 py-1 text-[10px] font-semibold text-[#00236F]"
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

          {/* Message / Description */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#757682]">
              {entry.channel === 'email' ? 'Email Sent / Draft' : 'Role Notes'}
            </div>
            {entry.subject && (
              <div className="rounded-xl border border-[#E1E1EF] bg-[#F4F3FA]/70 px-3.5 py-2 text-xs font-semibold text-[#1A1B21]">
                {entry.subject}
              </div>
            )}
            {entry.body && (
              <pre className="whitespace-pre-wrap rounded-2xl border border-[#E1E1EF] bg-[#F4F3FA]/70 p-4 font-sans text-xs leading-relaxed text-[#444651]">
                {entry.body}
              </pre>
            )}
          </div>
        </div>

        {/* Bottom action bar inside drawer */}
        <div className="flex items-center justify-between gap-2 border-t border-[#E1E1EF]/80 px-6 py-4">
          {entry.sourceUrl ? (
            <a
              href={entry.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-[#EFF0FF] px-4 py-2 text-xs font-semibold text-[#00236F] hover:bg-[#E0E4FF]"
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
            className="ap-press rounded-full bg-[#F4F3FA] px-4 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#E9E7EF]"
          >
            Close
          </button>
        </div>
      </aside>
    </div>
  );
}
