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
import { cleanCompanyDisplay, cleanRoleDisplay, formatWhatsAppHref } from '../lib/ui-format';
import type { DashboardApplicationEntry, InterviewPrepSheet, LinkedInConnection } from '../types';
import { StatusChip } from '../ui/StatusChip';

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
  const monoLetter = (displayCompany.trim()[0] || 'C').toUpperCase();

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        onClick={onClose}
        className="absolute inset-0 ap-veil backdrop-blur-[1px] transition-opacity"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Application details"
        className="relative z-10 flex h-full w-full max-w-lg flex-col ap-sheet !rounded-none sm:!rounded-l-[24px]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[16px] bg-peach text-sm font-semibold text-link">
              {monoLetter}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusChip status={entry.status} />
                <span className="rounded-full bg-soft px-2 py-0.5 text-xs font-medium capitalize text-nav">
                  {entry.platform}
                </span>
                {entry.replyStatus === 'replied' && (
                  <StatusChip
                    status="replied"
                    label={
                      entry.replyCategory && entry.replyCategory !== 'none' && entry.replyCategory !== 'replied'
                        ? entry.replyCategory.replace(/_/g, ' ')
                        : 'Replied'
                    }
                  />
                )}
                {entry.replyStatus === 'bounced' && <StatusChip status="bounced" label="Bounced" />}
                {(entry.followUpCount ?? 0) > 0 && (
                  <span className="rounded-full bg-peach px-2 py-0.5 text-xs font-semibold text-link">
                    Re: ×{entry.followUpCount}
                  </span>
                )}
                {entry.coverLetterAttached && (
                  <span className="rounded-full bg-soft px-2 py-0.5 text-xs font-medium text-muted">
                    + Cover PDF
                  </span>
                )}
              </div>
              <h2 className="flex items-center gap-1.5 text-lg font-semibold tracking-tight text-ink">
                <Building2 className="h-4 w-4 shrink-0 text-muted" />
                <span className="truncate">{displayCompany}</span>
              </h2>
              <p className="text-xs text-nav">{displayRole}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-white text-nav hover:bg-soft"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="ap-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {entry.matchScore > 0 && (
            <div className="rounded-[18px] border border-line bg-well p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-nav">Profile match</span>
                <span className="font-semibold text-link tabular-nums">{entry.matchScore}% fit</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-track">
                <div
                  className="h-full rounded-full bg-pri transition-all"
                  style={{ width: `${Math.min(100, entry.matchScore)}%` }}
                />
              </div>
              {entry.matchReasons && entry.matchReasons.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {entry.matchReasons.map((r, i) => (
                    <span
                      key={i}
                      className="rounded-full border border-line bg-white px-2 py-0.5 text-xs font-medium text-ink"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Quick Metadata */}
          <div className="space-y-2 rounded-[18px] border border-line bg-well p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2 text-muted">
              <span>Date &amp; time</span>
              <span className="font-semibold text-ink tabular-nums">
                {formatTimestamp(entry.timestamp, timeZone)}
              </span>
            </div>

            {entry.location && (
              <div className="flex items-center justify-between gap-2 text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5" /> Location
                </span>
                <span className="font-semibold text-ink">{entry.location}</span>
              </div>
            )}

            {entry.recipientEmail && (
              <div className="flex items-center justify-between gap-2 text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-nav" /> Recruiter
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                  <span className="truncate">{entry.recipientEmail}</span>
                  <button
                    type="button"
                    onClick={() => void copy(entry.recipientEmail, 'email')}
                    className="rounded-full border border-line bg-white p-1 text-nav hover:text-link"
                    aria-label="Copy recruiter email"
                  >
                    {copied === 'email' ? (
                      <Check className="h-3 w-3 text-nav" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </span>
              </div>
            )}

            {entry.recipientName && (
              <div className="flex items-center justify-between gap-2 text-muted">
                <span>Contact name</span>
                <span className="font-semibold text-ink">{entry.recipientName}</span>
              </div>
            )}

            {entry.attachedResumeName && (
              <div className="flex items-center justify-between gap-2 text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5" /> Resume
                </span>
                <span className="truncate font-semibold text-ink">
                  {entry.attachedResumeName}
                </span>
              </div>
            )}

            {entry.contactPhone && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-nav">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink tabular-nums">
                  <Phone className="h-3.5 w-3.5 text-nav" /> {entry.contactPhone}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copy(entry.contactPhone, 'phone')}
                    className="ap-btn ap-btn-secondary ap-btn-sm"
                  >
                    {copied === 'phone' ? 'Copied' : 'Copy'}
                  </button>
                  <a
                    href={`tel:${entry.contactPhone}`}
                    className="ap-btn ap-btn-secondary ap-btn-sm"
                  >
                    Call
                  </a>
                  {waHref && (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noreferrer"
                      className="ap-btn ap-btn-primary ap-btn-sm"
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
              className={`rounded-[18px] border p-3.5 text-xs ${
                entry.replyStatus === 'bounced'
                  ? 'border-bad-ink/20 bg-bad text-bad-ink'
                  : 'border-line bg-peach text-ink'
              }`}
            >
              <div className="font-semibold">
                {entry.replyStatus === 'bounced'
                  ? 'Delivery bounce notice'
                  : entry.replyCategory && entry.replyCategory !== 'none'
                    ? `Recruiter reply · ${entry.replyCategory.replace(/_/g, ' ')}`
                    : 'Recruiter reply'}
              </div>
              <p className="mt-1 leading-relaxed">{entry.replySnippet}</p>
              {entry.meetingUrl && (
                <a
                  href={entry.meetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 font-semibold text-link underline"
                >
                  <ExternalLink className="h-3 w-3" /> Join meeting link
                </a>
              )}
            </div>
          )}

          {/* Suggested Reply Draft */}
          {entry.suggestedReply && (
            <div className="space-y-1.5 rounded-[18px] border border-line bg-well p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-semibold text-ink">
                  <Sparkles className="h-3.5 w-3.5 text-nav" /> Suggested reply draft
                </span>
                <button
                  type="button"
                  onClick={() => void copy(entry.suggestedReply!, 'reply')}
                  className="ap-btn ap-btn-secondary ap-btn-sm"
                >
                  {copied === 'reply' ? <Check className="h-3 w-3 text-nav" /> : <Copy className="h-3 w-3" />}
                  {copied === 'reply' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-nav">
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
                  className="ap-btn ap-btn-secondary"
                >
                  {busyAction === 'cl' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Cover letter PDF
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleLoadPrep()}
                  className="ap-btn ap-btn-primary"
                >
                  {busyAction === 'prep' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                  {prepSheet ? 'Hide prep sheet' : 'Interview prep'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleIcs()}
                  className="ap-btn ap-btn-secondary"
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
                className="ap-btn ap-btn-secondary"
              >
                {busyAction === 'ref' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Users className="h-3.5 w-3.5" />}
                Check referrals
              </button>
            )}
          </div>

          {actionMsg && (
            <div role="alert" className="rounded-[16px] border border-bad-ink/20 bg-bad px-3 py-2 text-xs font-medium text-bad-ink">
              {actionMsg}
            </div>
          )}

          {prepSheet && (
            <div className="space-y-2.5 rounded-[18px] border border-line bg-well p-3.5 text-xs">
              <div className="font-semibold text-ink">Interview prep · {prepSheet.company}</div>
              {prepSheet.keyTopics.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {prepSheet.keyTopics.map((t, i) => (
                    <span
                      key={i}
                      className="rounded-full bg-ok px-2 py-0.5 text-xs font-semibold text-ok-ink"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
              <div>
                <div className="font-semibold text-ink">Talking points</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-nav">
                  {prepSheet.talkingPoints.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-ink">Likely questions</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-nav">
                  {prepSheet.likelyQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-ink">Questions to ask</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-nav">
                  {prepSheet.questionsToAsk.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {referralMatches && (
            <div className="space-y-2 rounded-[18px] border border-line bg-well p-3.5 text-xs">
              <div className="font-semibold text-ink">
                LinkedIn referrals at {displayCompany} ({referralMatches.length})
              </div>
              {referralMatches.length === 0 ? (
                <p className="text-muted">
                  No matches in your imported Connections.csv. Import connections in Settings → Referrals &amp; Q&amp;A.
                </p>
              ) : (
                referralMatches.map((m) => (
                  <div key={m.connection.id} className="rounded-[16px] border border-line bg-white p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-ink">{m.connection.fullName}</div>
                        <div className="text-xs text-muted">
                          {m.connection.position || m.connection.company}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copy(m.dmDraft, `ref-${m.connection.id}`)}
                        className="ap-btn ap-btn-sm ap-btn-secondary"
                      >
                        {copied === `ref-${m.connection.id}` ? 'Copied DM' : 'Copy DM'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {entry.errorMessage && (
            <div role="alert" className="rounded-[18px] border border-bad-ink/20 bg-bad p-3.5 text-xs font-medium text-bad-ink">
              {entry.errorMessage}
            </div>
          )}

          <div className="space-y-2">
            <div className="text-xs font-semibold text-muted">
              {entry.channel === 'email' ? 'Email sent / draft' : 'Role notes'}
            </div>
            {entry.subject && (
              <div className="rounded-[16px] border border-line bg-well px-3 py-2 text-xs font-semibold text-ink">
                {entry.subject}
              </div>
            )}
            {entry.body && (
              <pre className="whitespace-pre-wrap rounded-[18px] border border-line bg-well p-3.5 font-sans text-xs leading-relaxed text-nav">
                {entry.body}
              </pre>
            )}
          </div>
        </div>

        {/* Bottom action bar inside drawer */}
        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3.5">
          {entry.sourceUrl ? (
            <a
              href={entry.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="ap-btn ap-btn-secondary border-pri-line bg-peach text-link"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open original post</span>
            </a>
          ) : (
            <span />
          )}
          <button type="button" onClick={onClose} className="ap-btn ap-btn-secondary">
            Close
          </button>
        </div>
      </aside>
    </div>
  );
}
