import type { DataStoreService } from './data-store.service.js';
import {
  draftOutreachEmail,
  getStartOfUtcDayIso,
  normalizeEmailAddress,
  sendSingleOutreachEmail,
  type ExtractedOutreachLead,
  type MailTransportFactory,
} from './email-outreach.service.js';
import type {
  AuthUser,
  AutomationRunReport,
  AutomationTriggerType,
  EmailOutreachItem,
  PhoneOutreachLead,
  ReportAppliedCompany,
  ReportNotAppliedItem,
} from '../types.js';

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function draftAndStoreLeads(params: {
  store: DataStoreService;
  user: AuthUser;
  leads: ExtractedOutreachLead[];
  useLlm?: boolean;
  approveNow?: boolean;
}): Promise<{ added: EmailOutreachItem[]; skippedDuplicates: string[] }> {
  if (params.leads.length === 0) {
    return { added: [], skippedDuplicates: [] };
  }

  const [settings, agentConfig, profile] = await Promise.all([
    params.store.getEmailOutreachSettingsView(params.user.id, params.user.email),
    params.store.getDecryptedAgentConfig(params.user.id),
    params.store.getProfile(params.user),
  ]);

  const drafted = [];
  for (const lead of params.leads) {
    const result = await draftOutreachEmail({
      settings,
      agentConfig,
      profile,
      role: lead.role,
      company: lead.company,
      location: lead.location,
      recipientName: lead.recipientName,
      sourceSnippet: lead.sourceSnippet,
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
      matchReasons: result.matchReasons,
      status: params.approveNow ? ('approved' as const) : ('draft' as const),
    });
  }

  return params.store.createEmailOutreachItems(params.user.id, drafted);
}

export interface SendOutreachBatchResult {
  sent: number;
  failed: number;
  skipped: number;
  limitReached: boolean;
  sentToday: number;
  dailyLimit: number;
  items: EmailOutreachItem[];
  appliedCompanies: ReportAppliedCompany[];
  notAppliedItems: ReportNotAppliedItem[];
  error?: string;
}

export async function sendOutreachBatch(params: {
  store: DataStoreService;
  user: AuthUser;
  transportFactory: MailTransportFactory;
  itemIds?: string[];
  allowAutoDrafts?: boolean;
  forceIncludeDrafts?: boolean;
  minMatchScore?: number;
  skipDelay?: boolean;
}): Promise<SendOutreachBatchResult> {
  const settings = await params.store.getDecryptedEmailOutreachSettings(
    params.user.id,
    params.user.email,
  );
  const sinceIso = getStartOfUtcDayIso();
  let sentToday = await params.store.countSentEmailOutreachSince(params.user.id, sinceIso);

  if (!settings.isConfigured) {
    const items = await params.store.listEmailOutreachItems(params.user.id);
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      limitReached: false,
      sentToday,
      dailyLimit: settings.dailyLimit,
      items,
      appliedCompanies: [],
      notAppliedItems: [],
      error: 'Configure and save your SMTP email account first.',
    };
  }

  const allItems = await params.store.listEmailOutreachItems(params.user.id);
  const idFilter = params.itemIds && params.itemIds.length > 0 ? new Set(params.itemIds) : null;
  const allowDrafts = Boolean(
    params.forceIncludeDrafts || (params.allowAutoDrafts && settings.sendMode === 'auto'),
  );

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
      limitReached: sentToday >= settings.dailyLimit,
      sentToday,
      dailyLimit: settings.dailyLimit,
      items: allItems,
      appliedCompanies: [],
      notAppliedItems: [],
    };
  }

  const resume = settings.attachResume ? await params.store.readResumeBuffer(params.user) : null;
  const alreadySentEmails = new Set(
    allItems
      .filter((item) => item.status === 'sent')
      .map((item) => normalizeEmailAddress(item.recipientEmail)),
  );

  const transport = params.transportFactory({
    smtpHost: settings.smtpHost,
    smtpPort: settings.smtpPort,
    smtpSecure: settings.smtpSecure,
    smtpUser: settings.smtpUser,
    smtpPass: settings.smtpPass,
  });

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let limitReached = false;
  const appliedCompanies: ReportAppliedCompany[] = [];
  const notAppliedItems: ReportNotAppliedItem[] = [];

  const minScore =
    typeof params.minMatchScore === 'number' && params.minMatchScore > 0
      ? params.minMatchScore
      : 0;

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

      if (minScore > 0 && (item.matchScore ?? 0) > 0 && (item.matchScore ?? 0) < minScore) {
        const reason = `Skipped by min match filter (${item.matchScore}% < ${minScore}%).`;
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
          status: 'low_match',
          reason,
        });
        continue;
      }

      if (sentToday >= settings.dailyLimit) {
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
            reason: `Daily send limit (${settings.dailyLimit}) reached; queued for next run.`,
          });
        }
        break;
      }

      await params.store.updateEmailOutreachItem(params.user.id, item.id, {
        status: 'sending',
        errorMessage: '',
      });

      try {
        const sendInfo = await sendSingleOutreachEmail({
          settings,
          to: item.recipientEmail,
          subject: item.subject,
          body: item.body,
          attachment: resume
            ? {
                filename: resume.filename,
                content: resume.buffer,
                contentType: resume.mimeType,
              }
            : null,
          transport,
        });

        const sentAt = new Date().toISOString();
        alreadySentEmails.add(normEmail);
        sent++;
        sentToday++;
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          status: 'sent',
          sentAt,
          messageId: String(sendInfo?.messageId ?? ''),
          attachedResumeName: resume?.filename ?? '',
          errorMessage: '',
        });
        appliedCompanies.push({
          email: item.recipientEmail,
          company: item.company || 'Unknown',
          role: item.role,
          location: item.location ?? '',
          platform: item.platform,
          sourceUrl: item.sourceUrl,
          sentAt,
          resumeName: resume?.filename ?? '',
        });
      } catch (err) {
        failed++;
        const reason = err instanceof Error ? err.message.slice(0, 300) : 'SMTP send failed.';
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
      }

      if (
        !params.skipDelay &&
        settings.minDelaySeconds > 0 &&
        i < candidates.length - 1 &&
        sentToday < settings.dailyLimit
      ) {
        await delayMs(settings.minDelaySeconds * 1000);
      }
    }
  } finally {
    transport.close?.();
  }

  const updatedItems = await params.store.listEmailOutreachItems(params.user.id);
  return {
    sent,
    failed,
    skipped,
    limitReached,
    sentToday,
    dailyLimit: settings.dailyLimit,
    items: updatedItems,
    appliedCompanies,
    notAppliedItems,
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
      parts.push(
        `Applied to ${appliedCount} company(ies), ${failedCount} failed, ${skippedCount} skipped${dailyCapHit ? ' (daily cap reached)' : ''}.`,
      );
    }
  }
  if (params.gateNotes.length > 0) {
    parts.push(`${params.gateNotes.length} portal gate notice(s) require manual sign-in/CAPTCHA.`);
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
