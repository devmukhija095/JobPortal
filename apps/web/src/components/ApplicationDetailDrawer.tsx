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
        className="absolute inset-0 bg-[#0F1B30]/35 backdrop-blur-[1px] transition-opacity"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Application details"
        className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-[#DEE5F0] bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#DEE5F0] px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#EAF1FF] text-[13px] font-semibold text-[#204887]">
              {monoLetter}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusChip status={entry.status} />
                <span className="rounded-[7px] bg-[#EEF2F8] px-2 py-0.5 text-[11.5px] font-medium capitalize text-[#45536B]">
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
                  <span className="rounded-[7px] bg-[#EAF1FF] px-2 py-0.5 text-[11.5px] font-semibold text-[#173566]">
                    Re: ×{entry.followUpCount}
                  </span>
                )}
                {entry.coverLetterAttached && (
                  <span className="rounded-[7px] bg-[#EEF2F8] px-2 py-0.5 text-[11.5px] font-medium text-[#55627A]">
                    + Cover PDF
                  </span>
                )}
              </div>
              <h2 className="flex items-center gap-1.5 text-[16px] font-semibold tracking-tight text-[#0F1B30]">
                <Building2 className="h-4 w-4 shrink-0 text-[#55627A]" />
                <span className="truncate">{displayCompany}</span>
              </h2>
              <p className="text-[12.5px] text-[#45536B]">{displayRole}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#DEE5F0] bg-white text-[#45536B] hover:bg-[#F1F5FC]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="ap-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {entry.matchScore > 0 && (
            <div className="rounded-[12px] border border-[#DEE5F0] bg-[#F7F9FD] p-3.5">
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="font-medium text-[#45536B]">Profile match</span>
                <span className="font-semibold text-[#204887] tabular-nums">{entry.matchScore}% fit</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#DEE5F0]">
                <div
                  className="h-full rounded-full bg-[#204887] transition-all"
                  style={{ width: `${Math.min(100, entry.matchScore)}%` }}
                />
              </div>
              {entry.matchReasons && entry.matchReasons.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {entry.matchReasons.map((r, i) => (
                    <span
                      key={i}
                      className="rounded-[7px] border border-[#DEE5F0] bg-white px-2 py-0.5 text-[11.5px] font-medium text-[#0F1B30]"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Quick Metadata */}
          <div className="space-y-2 rounded-[12px] border border-[#DEE5F0] bg-[#F7F9FD] p-3.5 text-[12.5px]">
            <div className="flex items-center justify-between gap-2 text-[#55627A]">
              <span>Date &amp; time</span>
              <span className="font-semibold text-[#0F1B30] tabular-nums">
                {formatTimestamp(entry.timestamp, timeZone)}
              </span>
            </div>

            {entry.location && (
              <div className="flex items-center justify-between gap-2 text-[#55627A]">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5" /> Location
                </span>
                <span className="font-semibold text-[#0F1B30]">{entry.location}</span>
              </div>
            )}

            {entry.recipientEmail && (
              <div className="flex items-center justify-between gap-2 text-[#55627A]">
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-[#204887]" /> Recruiter
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#0F1B30]">
                  <span className="truncate">{entry.recipientEmail}</span>
                  <button
                    type="button"
                    onClick={() => void copy(entry.recipientEmail, 'email')}
                    className="rounded-[6px] border border-[#DEE5F0] bg-white p-1 text-[#45536B] hover:text-[#204887]"
                    aria-label="Copy recruiter email"
                  >
                    {copied === 'email' ? (
                      <Check className="h-3 w-3 text-[#204887]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </span>
              </div>
            )}

            {entry.recipientName && (
              <div className="flex items-center justify-between gap-2 text-[#55627A]">
                <span>Contact name</span>
                <span className="font-semibold text-[#0F1B30]">{entry.recipientName}</span>
              </div>
            )}

            {entry.attachedResumeName && (
              <div className="flex items-center justify-between gap-2 text-[#55627A]">
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5" /> Resume
                </span>
                <span className="truncate font-semibold text-[#0F1B30]">
                  {entry.attachedResumeName}
                </span>
              </div>
            )}

            {entry.contactPhone && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DEE5F0] pt-2.5 text-[#45536B]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F1B30] tabular-nums">
                  <Phone className="h-3.5 w-3.5 text-[#204887]" /> {entry.contactPhone}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copy(entry.contactPhone, 'phone')}
                    className="ap-btn ap-btn-secondary min-h-[26px] px-2 text-[11.5px]"
                  >
                    {copied === 'phone' ? 'Copied' : 'Copy'}
                  </button>
                  <a
                    href={`tel:${entry.contactPhone}`}
                    className="ap-btn ap-btn-secondary min-h-[26px] px-2 text-[11.5px]"
                  >
                    Call
                  </a>
                  {waHref && (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noreferrer"
                      className="ap-btn ap-btn-primary min-h-[26px] px-2 text-[11.5px]"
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
              className={`rounded-[12px] border p-3.5 text-[12.5px] ${
                entry.replyStatus === 'bounced'
                  ? 'border-[#B42318]/20 bg-[#FEF3F2] text-[#B42318]'
                  : 'border-[#DCE8FF] bg-[#EAF1FF] text-[#0F1B30]'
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
                  className="mt-2 inline-flex items-center gap-1 font-semibold text-[#204887] underline"
                >
                  <ExternalLink className="h-3 w-3" /> Join meeting link
                </a>
              )}
            </div>
          )}

          {/* Suggested Reply Draft */}
          {entry.suggestedReply && (
            <div className="space-y-1.5 rounded-[12px] border border-[#DEE5F0] bg-[#F1F5FC] p-3.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-semibold text-[#173566]">
                  <Sparkles className="h-3.5 w-3.5 text-[#204887]" /> Suggested reply draft
                </span>
                <button
                  type="button"
                  onClick={() => void copy(entry.suggestedReply!, 'reply')}
                  className="ap-btn ap-btn-secondary min-h-[26px] px-2 text-[11.5px]"
                >
                  {copied === 'reply' ? <Check className="h-3 w-3 text-[#204887]" /> : <Copy className="h-3 w-3" />}
                  {copied === 'reply' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-[#45536B]">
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
            <div role="alert" className="rounded-[10px] border border-[#B42318]/20 bg-[#FEF3F2] px-3 py-2 text-[12px] font-medium text-[#B42318]">
              {actionMsg}
            </div>
          )}

          {prepSheet && (
            <div className="space-y-2.5 rounded-[12px] border border-[#DEE5F0] bg-[#F7F9FD] p-3.5 text-[12.5px]">
              <div className="font-semibold text-[#0F1B30]">Interview prep · {prepSheet.company}</div>
              {prepSheet.keyTopics.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {prepSheet.keyTopics.map((t, i) => (
                    <span
                      key={i}
                      className="rounded-[7px] bg-[#DCE8FF] px-2 py-0.5 text-[11.5px] font-semibold text-[#173566]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
              <div>
                <div className="font-semibold text-[#0F1B30]">Talking points</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#45536B]">
                  {prepSheet.talkingPoints.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-[#0F1B30]">Likely questions</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#45536B]">
                  {prepSheet.likelyQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-[#0F1B30]">Questions to ask</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#45536B]">
                  {prepSheet.questionsToAsk.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {referralMatches && (
            <div className="space-y-2 rounded-[12px] border border-[#DEE5F0] bg-[#F7F9FD] p-3.5 text-[12.5px]">
              <div className="font-semibold text-[#0F1B30]">
                LinkedIn referrals at {displayCompany} ({referralMatches.length})
              </div>
              {referralMatches.length === 0 ? (
                <p className="text-[#55627A]">
                  No matches in your imported Connections.csv. Import connections in Settings → Referrals &amp; Q&amp;A.
                </p>
              ) : (
                referralMatches.map((m) => (
                  <div key={m.connection.id} className="rounded-[10px] border border-[#DEE5F0] bg-white p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#0F1B30]">{m.connection.fullName}</div>
                        <div className="text-[12px] text-[#55627A]">
                          {m.connection.position || m.connection.company}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copy(m.dmDraft, `ref-${m.connection.id}`)}
                        className="rounded-[7px] bg-[#EAF1FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#173566] hover:bg-[#DCE8FF]"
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
            <div role="alert" className="rounded-[12px] border border-[#B42318]/20 bg-[#FEF3F2] p-3.5 text-[12.5px] font-medium text-[#B42318]">
              {entry.errorMessage}
            </div>
          )}

          <div className="space-y-2">
            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[#55627A]">
              {entry.channel === 'email' ? 'Email sent / draft' : 'Role notes'}
            </div>
            {entry.subject && (
              <div className="rounded-[10px] border border-[#DEE5F0] bg-[#F7F9FD] px-3 py-2 text-[12.5px] font-semibold text-[#0F1B30]">
                {entry.subject}
              </div>
            )}
            {entry.body && (
              <pre className="whitespace-pre-wrap rounded-[12px] border border-[#DEE5F0] bg-[#F7F9FD] p-3.5 font-sans text-[12.5px] leading-relaxed text-[#45536B]">
                {entry.body}
              </pre>
            )}
          </div>
        </div>

        {/* Bottom action bar inside drawer */}
        <div className="flex items-center justify-between gap-2 border-t border-[#DEE5F0] px-5 py-3.5">
          {entry.sourceUrl ? (
            <a
              href={entry.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="ap-btn ap-btn-secondary border-[#204887]/30 bg-[#EAF1FF] text-[#173566]"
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
