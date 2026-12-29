import { DEFAULT_FOLLOW_UP_TEMPLATE } from './data-store.helpers.js';
import type { DataStoreService } from './data-store.service.js';
import {
  draftOutreachEmail,
  formatSmtpErrorMessage,
  getAlternateSmtpEndpoint,
  getStartOfUtcDayIso,
  isSmtpConnectionTimeoutOrBlockError,
  normalizeEmailAddress,
  renderOutreachTemplate,
  sendSingleOutreachEmail,
  type ExtractedOutreachLead,
  type MailTransportFactory,
} from './email-outreach.service.js';
import { createHttpsTransportFromSettings, isHttpsEmailTransport } from './https-mail.service.js';
import {
  parseSalaryEstimate,
  verifyEmailPreflight,
  type MxResolver,
} from './email-safety.service.js';
import { evaluateJobFit } from './job-fit.service.js';
import { formatProjectsLine, pickRelevantProjects } from './whatsapp-projects.service.js';
import type {
  AuthUser,
  AutomationRunReport,
  AutomationTriggerType,
  EmailOutreachItem,
  PhoneOutreachLead,
  ReportAppliedCompany,
  ReportNotAppliedItem,
  ResumeVariant,
} from '../types.js';

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function pickBestResumeVariant(
  variants: ResumeVariant[],
  jobText: string,
): ResumeVariant | null {
  if (variants.length === 0) return null;
  const hay = jobText.toLowerCase();
  let best: { variant: ResumeVariant; score: number } | null = null;
  for (const variant of variants) {
    let score = 0;
    for (const skill of variant.skills ?? []) {
      const clean = skill.trim().toLowerCase();
      if (clean && hay.includes(clean)) score += 3;
    }
    for (const word of variant.targetRole
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((w) => w.length >= 3)) {
      if (hay.includes(word)) score += 2;
    }
    if (!best || score > best.score) {
      best = { variant, score };
    }
  }
  if (best && best.score > 0) return best.variant;
  return variants.find((v) => v.isDefault) ?? null;
}

export interface SkippedLead {
  recipientEmail: string;
  company: string;
  role: string;
  location: string;
  reason: string;
  sourceUrl: string;
  sourceSnippet: string;
}

function toSkippedLead(lead: ExtractedOutreachLead, reason: string): SkippedLead {
  return {
    recipientEmail: lead.recipientEmail,
    company: lead.company,
    role: lead.role,
    location: lead.location ?? '',
    reason,
    sourceUrl: lead.sourceUrl,
    sourceSnippet: lead.sourceSnippet,
  };
}

export async function draftAndStoreLeads(params: {
  store: DataStoreService;
  user: AuthUser;
  leads: ExtractedOutreachLead[];
  useLlm?: boolean;
  approveNow?: boolean;
  /** For posts the app found itself: no email is written for a job that does not fit the person. */
  checkFit?: boolean;
}): Promise<{ added: EmailOutreachItem[]; skippedDuplicates: string[]; skippedNotFit: SkippedLead[] }> {
  const skippedNotFit: SkippedLead[] = [];
  if (params.leads.length === 0) {
    return { added: [], skippedDuplicates: [], skippedNotFit };
  }

  const [settings, agentConfig, profile, projects] = await Promise.all([
    params.store.getEmailOutreachSettingsView(params.user.id, params.user.email),
    params.store.getDecryptedAgentConfig(params.user.id),
    params.store.getProfile(params.user),
    params.store.listCandidateProjects(params.user.id),
  ]);

  const drafted = [];
  for (const lead of params.leads) {
    let checkFirst = '';
    if (params.checkFit) {
      const fit = evaluateJobFit({
        title: lead.role,
        company: lead.company,
        location: lead.location ?? '',
        description: lead.sourceSnippet,
        profile,
        minExpectedInrLpa: settings.minExpectedInrLpa,
        minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
      });
      if (fit.verdict === 'does_not_fit') {
        skippedNotFit.push(toSkippedLead(lead, fit.reason));
        continue;
      }
      if (fit.verdict === 'not_sure') checkFirst = `Check first: ${fit.reason}`;
    }
    const matchedProjects = pickRelevantProjects({
      projects,
      jobText: `${lead.role} ${lead.company} ${lead.sourceSnippet}`,
      limit: 2,
    });
    const projectsLine = formatProjectsLine(matchedProjects);
    const result = await draftOutreachEmail({
      settings,
      agentConfig,
      profile,
      role: lead.role,
      company: lead.company,
      location: lead.location,
      recipientName: lead.recipientName,
      sourceSnippet: lead.sourceSnippet,
      projectsLine,
      forceLlm: params.useLlm,
    });
    drafted.push({
      ...lead,
      location: lead.location ?? '',
      contactPhone: lead.contactPhone ?? '',
      subject: result.subject,
      body: result.body,
      usedLlm: result.usedLlm,
      matchScore: result.matchScore,
      matchReasons: checkFirst ? [checkFirst, ...result.matchReasons] : result.matchReasons,
      status: params.approveNow ? ('approved' as const) : ('draft' as const),
    });
  }

  const stored = await params.store.createEmailOutreachItems(params.user.id, drafted);
  return { ...stored, skippedNotFit };
}

export interface SendOutreachBatchResult {
  sent: number;
  failed: number;
  skipped: number;
  awaitingApproval: number;
  limitReached: boolean;
  sentToday: number;
  dailyLimit: number;
  items: EmailOutreachItem[];
  appliedCompanies: ReportAppliedCompany[];
  notAppliedItems: ReportNotAppliedItem[];
  followUpsSent?: number;
  followUpsFailed?: number;
  error?: string;
}

export async function sendOutreachBatch(params: {
  store: DataStoreService;
  user: AuthUser;
  transportFactory: MailTransportFactory;
  itemIds?: string[];
  /** True when the app picked `itemIds` itself, so its drafts still need the fit check. */
  pickedByApp?: boolean;
  allowAutoDrafts?: boolean;
  /** Defaults to the person's own minimum match setting. */
  minMatchScore?: number;
  skipDelay?: boolean;
  mxResolver?: MxResolver;
  fetchFn?: typeof fetch;
  now?: Date;
}): Promise<SendOutreachBatchResult> {
  const settings = await params.store.getDecryptedEmailOutreachSettings(
    params.user.id,
    params.user.email,
  );
  const sinceIso = getStartOfUtcDayIso(params.now);
  let sentToday = await params.store.countSentEmailOutreachSince(params.user.id, sinceIso);

  const allItems = await params.store.listEmailOutreachItems(params.user.id);
  const effectiveDailyLimit = Math.max(1, settings.dailyLimit || 10);

  if (!settings.isConfigured) {
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      awaitingApproval: allItems.filter((item) => item.status === 'draft').length,
      limitReached: false,
      sentToday,
      dailyLimit: effectiveDailyLimit,
      items: allItems,
      appliedCompanies: [],
      notAppliedItems: [],
      error: 'Configure and save your SMTP email account first.',
    };
  }

  const idFilter = params.itemIds && params.itemIds.length > 0 ? new Set(params.itemIds) : null;
  const allowDrafts = Boolean(params.allowAutoDrafts && settings.sendMode === 'auto');

  const candidates = allItems.filter((item) => {
    if (item.status === 'sent' || item.status === 'skipped' || item.status === 'sending') {
      return false;
    }
    if (idFilter) {
      if (!idFilter.has(item.id)) return false;
      return item.status === 'approved' || item.status === 'draft' || item.status === 'failed';
    }
    if (item.status === 'approved') return true;
    return allowDrafts && item.status === 'draft';
  });

  if (candidates.length === 0) {
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      awaitingApproval: allItems.filter((item) => item.status === 'draft').length,
      limitReached: sentToday >= effectiveDailyLimit,
      sentToday,
      dailyLimit: effectiveDailyLimit,
      items: allItems,
      appliedCompanies: [],
      notAppliedItems: [],
    };
  }

  const [defaultResume, resumeVariants, profile] = await Promise.all([
    settings.attachResume ? params.store.readResumeBuffer(params.user) : Promise.resolve(null),
    settings.attachResume && settings.autoPickResume
      ? params.store.listResumeVariants(params.user.id)
      : Promise.resolve([] as ResumeVariant[]),
    params.store.getProfile(params.user),
  ]);
  const existingApps = allItems
    .filter((item) => item.status === 'sent')
    .map((item) => ({ jobUrl: item.sourceUrl, company: item.company, title: item.role }));
  const alreadySentEmails = new Set(
    allItems
      .filter((item) => item.status === 'sent')
      .map((item) => normalizeEmailAddress(item.recipientEmail)),
  );

  let activePort = settings.smtpPort;
  let activeSecure = settings.smtpSecure;
  let triedFallbackPort = false;
  const usingHttpsTransport = isHttpsEmailTransport(settings.emailTransport);
  let transport = usingHttpsTransport
    ? createHttpsTransportFromSettings(settings, { fetchFn: params.fetchFn })!
    : params.transportFactory({
        smtpHost: settings.smtpHost,
        smtpPort: activePort,
        smtpSecure: activeSecure,
        smtpUser: settings.smtpUser,
        smtpPass: settings.smtpPass,
      });

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let limitReached = false;
  const appliedCompanies: ReportAppliedCompany[] = [];
  const notAppliedItems: ReportNotAppliedItem[] = [];

  const minScore = Math.max(0, params.minMatchScore ?? settings.minMatchScore ?? 0);

  try {
    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i]!;
      const normEmail = normalizeEmailAddress(item.recipientEmail);
      if (alreadySentEmails.has(normEmail)) {
        const reason = 'Duplicate guard: an email was already sent to this address.';
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          status: 'skipped',
          errorMessage: reason,
        });
        skipped++;
        notAppliedItems.push({
          company: item.company || 'Unknown',
          role: item.role,
          location: item.location ?? '',
          email: item.recipientEmail,
          phone: item.contactPhone ?? '',
          status: 'skipped',
          reason,
        });
        continue;
      }

      // Approving or picking an email is the person's decision and is never overruled here.
      // Only drafts that the app chose by itself have to pass the fit check.
      const chosenByPerson = item.status === 'approved' || Boolean(idFilter && !params.pickedByApp);
      let pendingNotSureReason = '';
      if (!chosenByPerson) {
        const storedScore = Number(item.matchScore ?? 0) || 0;
        const fit = evaluateJobFit({
          profile,
          title: item.role,
          company: item.company,
          location: item.location ?? '',
          description: item.sourceSnippet,
          jobUrl: item.sourceUrl,
          existingApplications: existingApps,
          maxJobAgeDays: settings.maxJobAgeDays,
          minExpectedInrLpa: settings.minExpectedInrLpa,
          minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
          minMatchScore: minScore,
          scoreOverride: storedScore,
          now: params.now,
        });
        if (fit.verdict === 'does_not_fit') {
          const isSalary = /salary|pay|lpa|usd/i.test(fit.reason);
          await params.store.updateEmailOutreachItem(params.user.id, item.id, {
            status: 'skipped',
            errorMessage: fit.reason,
          });
          skipped++;
          notAppliedItems.push({
            company: item.company || 'Unknown',
            role: item.role,
            location: item.location ?? '',
            email: item.recipientEmail,
            phone: item.contactPhone ?? '',
            status: isSalary ? 'low_salary' : 'low_match',
            reason: fit.reason,
          });
          continue;
        }
        if (fit.verdict === 'not_sure') {
          pendingNotSureReason = fit.reason;
        }
      }

      if (settings.preflightMxEnabled) {
        const preflight = await verifyEmailPreflight(item.recipientEmail, {
          checkMx: true,
          mxResolver: params.mxResolver,
        });
        if (!preflight.ok) {
          await params.store.updateEmailOutreachItem(params.user.id, item.id, {
            status: 'skipped',
            errorMessage: preflight.reason,
          });
          skipped++;
          notAppliedItems.push({
            company: item.company || 'Unknown',
            role: item.role,
            location: item.location ?? '',
            email: item.recipientEmail,
            phone: item.contactPhone ?? '',
            status: 'invalid_email',
            reason: preflight.reason,
          });
          continue;
        }
      }

      if (pendingNotSureReason) {
        notAppliedItems.push({
          company: item.company || 'Unknown',
          role: item.role,
          location: item.location ?? '',
          email: item.recipientEmail,
          phone: item.contactPhone ?? '',
          status: 'needs_review',
          reason: pendingNotSureReason,
        });
        continue;
      }

      if (sentToday >= effectiveDailyLimit) {
        limitReached = true;
        for (let j = i; j < candidates.length; j++) {
          const deferred = candidates[j]!;
          notAppliedItems.push({
            company: deferred.company || 'Unknown',
            role: deferred.role,
            location: deferred.location ?? '',
            email: deferred.recipientEmail,
            phone: deferred.contactPhone ?? '',
            status: 'deferred_cap',
            reason: `Daily send limit (${effectiveDailyLimit}) reached; queued for next run.`,
          });
        }
        break;
      }

      await params.store.updateEmailOutreachItem(params.user.id, item.id, {
        status: 'sending',
        errorMessage: '',
      });

      try {
        const chosenVariant =
          settings.attachResume && settings.autoPickResume && resumeVariants.length > 0
            ? pickBestResumeVariant(
                resumeVariants,
                `${item.role} ${item.company} ${item.sourceSnippet}`,
              )
            : null;
        const chosenResume = chosenVariant
          ? await params.store.readResumeVariantBuffer(params.user.id, chosenVariant.id)
          : defaultResume;
        const effectiveResume = chosenResume ?? defaultResume;
        const resumeVariantId = chosenVariant && chosenResume ? chosenVariant.id : '';

        const attachments: Array<{ filename: string; content: Buffer; contentType?: string }> = [];
        if (effectiveResume) {
          attachments.push({
            filename: effectiveResume.filename,
            content: effectiveResume.buffer,
            contentType: effectiveResume.mimeType,
          });
        }

        const coverLetterAttached = false;

        let sendInfo: { messageId?: string };
        try {
          sendInfo = await sendSingleOutreachEmail({
            settings,
            to: item.recipientEmail,
            subject: item.subject,
            body: item.body,
            attachments,
            transport,
          });
        } catch (sendErr) {
          if (usingHttpsTransport || !isSmtpConnectionTimeoutOrBlockError(sendErr)) {
            throw sendErr;
          }
          if (!triedFallbackPort) {
            const alt = getAlternateSmtpEndpoint({
              smtpHost: settings.smtpHost,
              smtpPort: activePort,
              smtpSecure: activeSecure,
            });
            if (alt) {
              triedFallbackPort = true;
              transport.close?.();
              activePort = alt.smtpPort;
              activeSecure = alt.smtpSecure;
              transport = params.transportFactory({
                smtpHost: settings.smtpHost,
                smtpPort: activePort,
                smtpSecure: activeSecure,
                smtpUser: settings.smtpUser,
                smtpPass: settings.smtpPass,
              });
              sendInfo = await sendSingleOutreachEmail({
                settings,
                to: item.recipientEmail,
                subject: item.subject,
                body: item.body,
                attachments,
                transport,
              });
            } else {
              throw sendErr;
            }
          } else {
            throw sendErr;
          }
        }

        const sentAt = (params.now ?? new Date()).toISOString();
        alreadySentEmails.add(normEmail);
        existingApps.push({ jobUrl: item.sourceUrl, company: item.company, title: item.role });
        sent++;
        sentToday++;
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          status: 'sent',
          sentAt,
          messageId: String(sendInfo?.messageId ?? ''),
          attachedResumeName: effectiveResume?.filename ?? '',
          resumeVariantId,
          coverLetterAttached,
          errorMessage: '',
        });
        const salaryText = parseSalaryEstimate(`${item.role} ${item.sourceSnippet}`)?.raw ?? '';
        await params.store
          .createCallRecallSnapshot(params.user.id, {
            outreachItemId: item.id,
            company: item.company || 'Unknown',
            role: item.role,
            location: item.location ?? '',
            salaryText,
            recruiterEmail: item.recipientEmail,
            contactPhone: item.contactPhone ?? '',
            sourceUrl: item.sourceUrl,
            resumeUsed: effectiveResume?.filename ?? '',
            emailSubject: item.subject,
            emailBody: item.body,
            jdSnapshot: item.sourceSnippet,
            appliedAt: sentAt,
          })
          .catch(() => undefined);
        appliedCompanies.push({
          email: item.recipientEmail,
          company: item.company || 'Unknown',
          role: item.role,
          location: item.location ?? '',
          platform: item.platform,
          sourceUrl: item.sourceUrl,
          sentAt,
          resumeName: effectiveResume?.filename ?? '',
        });
      } catch (err) {
        failed++;
        const isConnFailure = !usingHttpsTransport && isSmtpConnectionTimeoutOrBlockError(err);
        const reason = usingHttpsTransport
          ? (err instanceof Error ? err.message : 'HTTPS email send failed.').slice(0, 420)
          : formatSmtpErrorMessage(
              err,
              { smtpHost: settings.smtpHost, smtpPort: settings.smtpPort },
              triedFallbackPort && isConnFailure,
            ).slice(0, 420);
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          status: 'failed',
          errorMessage: reason,
        });
        notAppliedItems.push({
          company: item.company || 'Unknown',
          role: item.role,
          location: item.location ?? '',
          email: item.recipientEmail,
          phone: item.contactPhone ?? '',
          status: 'failed',
          reason,
        });
        if (isConnFailure) {
          break;
        }
      }

      if (
        !params.skipDelay &&
        settings.minDelaySeconds > 0 &&
        i < candidates.length - 1 &&
        sentToday < effectiveDailyLimit
      ) {
        await delayMs(settings.minDelaySeconds * 1000);
      }
    }
  } finally {
    transport.close?.();
  }

  const updatedItems = await params.store.listEmailOutreachItems(params.user.id);
  const awaitingApproval = updatedItems.filter((item) => item.status === 'draft').length;
  return {
    sent,
    failed,
    skipped,
    awaitingApproval,
    limitReached,
    sentToday,
    dailyLimit: effectiveDailyLimit,
    items: updatedItems,
    appliedCompanies,
    notAppliedItems,
  };
}

export async function runFollowUpBatch(params: {
  store: DataStoreService;
  user: AuthUser;
  transportFactory: MailTransportFactory;
  force?: boolean;
  skipDelay?: boolean;
  fetchFn?: typeof fetch;
  now?: Date;
}): Promise<{
  sent: number;
  failed: number;
  eligible: number;
  message: string;
}> {
  const settings = await params.store.getDecryptedEmailOutreachSettings(
    params.user.id,
    params.user.email,
  );
  if (!settings.isConfigured) {
    return {
      sent: 0,
      failed: 0,
      eligible: 0,
      message: 'Configure and save your SMTP email account first.',
    };
  }
  if (!params.force && !settings.followUpEnabled) {
    return {
      sent: 0,
      failed: 0,
      eligible: 0,
      message: 'Auto-follow-ups are disabled in settings.',
    };
  }

  const [allItems, profile] = await Promise.all([
    params.store.listEmailOutreachItems(params.user.id),
    params.store.getProfile(params.user),
  ]);
  const now = params.now ?? new Date();
  const minElapsedMs = Math.max(1, settings.followUpDays) * 86_400_000;

  const due = allItems.filter((item) => {
    if (item.status !== 'sent') return false;
    if (item.replyStatus !== 'none') return false;
    if (!item.messageId) return false;
    if ((item.followUpCount ?? 0) >= settings.maxFollowUps) return false;
    const baseIso = item.lastFollowUpAt || item.sentAt;
    if (!baseIso) return false;
    const baseMs = new Date(baseIso).getTime();
    if (Number.isNaN(baseMs)) return false;
    return now.getTime() - baseMs >= minElapsedMs;
  });

  if (due.length === 0) {
    return {
      sent: 0,
      failed: 0,
      eligible: 0,
      message: 'No unanswered sent emails are due for follow-up yet.',
    };
  }

  let activePort = settings.smtpPort;
  let activeSecure = settings.smtpSecure;
  let triedFallbackPort = false;
  const usingHttpsTransport = isHttpsEmailTransport(settings.emailTransport);
  let transport = usingHttpsTransport
    ? createHttpsTransportFromSettings(settings, { fetchFn: params.fetchFn })!
    : params.transportFactory({
        smtpHost: settings.smtpHost,
        smtpPort: activePort,
        smtpSecure: activeSecure,
        smtpUser: settings.smtpUser,
        smtpPass: settings.smtpPass,
      });

  let sent = 0;
  let failed = 0;
  try {
    for (let i = 0; i < due.length; i++) {
      const item = due[i]!;
      const followUpSubject = /^re:/i.test(item.subject) ? item.subject : `Re: ${item.subject}`;
      const rendered = renderOutreachTemplate({
        templateSubject: followUpSubject,
        templateBody: settings.followUpTemplate || DEFAULT_FOLLOW_UP_TEMPLATE,
        profile,
        role: item.role,
        company: item.company,
        location: item.location,
        recipientName: item.recipientName,
        sourceSnippet: item.sourceSnippet,
      });
      try {
        await sendSingleOutreachEmail({
          settings,
          to: item.recipientEmail,
          subject: followUpSubject,
          body: rendered.body,
          inReplyTo: item.messageId,
          references: item.messageId,
          transport,
        });
        sent++;
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          followUpCount: (item.followUpCount ?? 0) + 1,
          lastFollowUpAt: now.toISOString(),
        });
      } catch {
        failed++;
      }

      if (!params.skipDelay && settings.minDelaySeconds > 0 && i < due.length - 1) {
        await delayMs(Math.min(settings.minDelaySeconds, 10) * 1000);
      }
    }
  } finally {
    transport.close?.();
  }

  return {
    sent,
    failed,
    eligible: due.length,
    message: `Sent ${sent} same-thread follow-up(s) (${failed} failed) out of ${due.length} due.`,
  };
}

export function buildAutomationRunReportPayload(params: {
  runDate: string;
  triggerType: AutomationTriggerType;
  phase: AutomationRunReport['phase'];
  startedAt: string;
  finishedAt: string | null;
  scanKeywords: string[];
  platformsScanned: string[];
  siteResults?: Array<{
    platform: string;
    status: string;
    detail: string;
  }>;
  emailsFound: number;
  draftsAdded: number;
  phoneLeads: PhoneOutreachLead[];
  duplicatesSkipped: number;
  batch?: SendOutreachBatchResult | null;
  gateNotes: string[];
}): Omit<AutomationRunReport, 'id' | 'userId'> {
  const appliedCompanies = params.batch?.appliedCompanies ?? [];
  const notAppliedItems: ReportNotAppliedItem[] = [...(params.batch?.notAppliedItems ?? [])];

  for (const lead of params.phoneLeads) {
    notAppliedItems.push({
      company: lead.company || 'Unknown',
      role: lead.role,
      location: lead.location,
      email: '',
      phone: lead.phoneNumber,
      status: 'phone_only',
      reason: 'No email found in post; phone number saved for manual message.',
    });
  }

  const appliedCount = params.batch?.sent ?? 0;
  const failedCount = params.batch?.failed ?? 0;
  const skippedCount = params.batch?.skipped ?? 0;
  const dailyCapHit = Boolean(params.batch?.limitReached);

  const parts: string[] = [];
  if (params.platformsScanned.length > 0 || params.emailsFound > 0 || params.phoneLeads.length > 0) {
    parts.push(
      `Scanned ${params.platformsScanned.length} platform(s): ${params.emailsFound} email(s) found (${params.draftsAdded} new draft(s)), ${params.phoneLeads.length} phone-only lead(s) saved.`,
    );
  }
  if (params.batch) {
    if (params.batch.error) {
      parts.push(`Apply paused: ${params.batch.error}`);
    } else {
      const awaiting = params.batch.awaitingApproval ?? 0;
      parts.push(
        `Applied to ${appliedCount} company(ies), ${failedCount} failed, ${skippedCount} skipped${dailyCapHit ? ' (daily cap reached)' : ''}${awaiting > 0 ? `, ${awaiting} waiting for your approval` : ''}.`,
      );
      if ((params.batch.followUpsSent ?? 0) > 0 || (params.batch.followUpsFailed ?? 0) > 0) {
        parts.push(
          `Follow-ups: ${params.batch.followUpsSent ?? 0} sent, ${params.batch.followUpsFailed ?? 0} failed.`,
        );
      }
    }
  }
  if (params.gateNotes.length > 0) {
    const gateCount = params.gateNotes.filter((n) =>
      /paused at (login|captcha) gate/i.test(n),
    ).length;
    const scanErrorCount = params.gateNotes.length - gateCount;
    if (gateCount > 0) {
      parts.push(`${gateCount} portal gate notice(s) require manual sign-in/CAPTCHA.`);
    }
    if (scanErrorCount > 0) {
      parts.push(`${scanErrorCount} scan error(s) occurred (see Action Needed).`);
    }
  }
  if (params.siteResults && params.siteResults.length > 0) {
    const labelMap: Record<string, string> = {
      found: 'found',
      nothing_suitable: 'nothing suitable',
      sign_in_needed: 'sign-in needed',
      captcha: 'check needed',
      not_reachable: 'not reachable',
      backoff: 'paused',
    };
    const siteLine = params.siteResults
      .map((s) => {
        const label = labelMap[s.status] ?? s.status;
        if (s.status === 'not_reachable' || s.status === 'sign_in_needed' || s.status === 'captcha') {
          const reason = s.detail.replace(/\s+/g, ' ').trim().slice(0, 180);
          return reason ? `${s.platform}: ${label} (${reason})` : `${s.platform}: ${label}`;
        }
        return `${s.platform}: ${label}`;
      })
      .join(', ');
    parts.push(`Sites: ${siteLine}.`);
  }

  return {
    runDate: params.runDate,
    triggerType: params.triggerType,
    phase: params.phase,
    startedAt: params.startedAt,
    finishedAt: params.finishedAt,
    scanKeywords: params.scanKeywords,
    platformsScanned: params.platformsScanned,
    emailsFound: params.emailsFound,
    draftsAdded: params.draftsAdded,
    phoneLeadsSaved: params.phoneLeads.length,
    duplicatesSkipped: params.duplicatesSkipped,
    appliedCount,
    failedCount,
    skippedCount,
    dailyCapHit,
    appliedCompanies,
    notAppliedItems,
    gateNotes: params.gateNotes,
    summary: parts.join(' ') || 'Automation run completed.',
  };
}
