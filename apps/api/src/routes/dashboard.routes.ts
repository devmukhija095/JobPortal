import type { FastifyInstance } from 'fastify';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import {
  evaluateScheduleAction,
  getLocalDateParts,
  type AutomationSchedulerService,
} from '../services/automation-scheduler.service.js';
import type { DataStoreService } from '../services/data-store.service.js';
import { isSafePublicHttpUrl } from '../services/discovery.service.js';
import { getStartOfUtcDayIso } from '../services/email-outreach.service.js';
import { inferImapFromSmtpHost } from '../services/imap-sync.service.js';
import { computeJobMatchScore } from '../services/match-score.service.js';
import { extractInterviewTime, recomputeSavedInterviewTime } from '../services/reply-intelligence.service.js';
import { listActiveSiteBackoffs } from '../services/site-backoff.service.js';
import {
  RunAutomationSchema,
  UpdateAutomationConfigSchema,
  type AuthUser,
} from '../types.js';

export interface DashboardApplicationEntry {
  id: string;
  channel: 'email' | 'portal';
  status: string;
  company: string;
  role: string;
  location: string;
  platform: string;
  recipientEmail: string;
  recipientName: string;
  contactPhone: string;
  sourceType: string;
  sourceUrl: string;
  subject: string;
  body: string;
  attachedResumeName: string;
  errorMessage: string;
  matchScore: number;
  matchReasons: string[];
  replyStatus: 'none' | 'replied' | 'bounced';
  replyCategory?: string;
  replySnippet: string;
  suggestedReply?: string;
  meetingUrl?: string;
  interviewAt?: string | null;
  interviewTimeSure?: boolean;
  interviewTimeHint?: string;
  interviewSource?: 'auto' | 'user';
  followUpCount?: number;
  lastFollowUpAt?: string | null;
  resumeVariantId?: string;
  coverLetterAttached?: boolean;
  repliedAt: string | null;
  timestamp: string;
}

export interface DashboardDateBucket {
  date: string;
  totalApplied: number;
  emailSent: number;
  portalApplied: number;
  emailQueued: number;
  emailFailed: number;
  emailSkipped: number;
  phoneLeadsSaved: number;
  applications: DashboardApplicationEntry[];
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function toDateKey(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return getLocalDateParts(d, timeZone).dateKey;
}

async function buildDashboardSummary(
  store: DataStoreService,
  scheduler: AutomationSchedulerService,
  user: AuthUser,
) {
  const [settings, profile, outreachItems, jobs, phoneLeads, reports, platforms, sentToday] =
    await Promise.all([
      store.getEmailOutreachSettingsView(user.id, user.email),
      store.getProfile(user),
      store.listEmailOutreachItems(user.id),
      store.listJobs(user),
      store.listPhoneOutreachLeads(user.id),
      store.listAutomationRunReports(user.id, 30),
      store.getPlatforms(user),
      store.countSentEmailOutreachSince(user.id, getStartOfUtcDayIso()),
    ]);

  const tz = settings.automationTimezone;
  const buckets = new Map<string, DashboardDateBucket>();

  const ensureBucket = (date: string): DashboardDateBucket => {
    let b = buckets.get(date);
    if (!b) {
      b = {
        date,
        totalApplied: 0,
        emailSent: 0,
        portalApplied: 0,
        emailQueued: 0,
        emailFailed: 0,
        emailSkipped: 0,
        phoneLeadsSaved: 0,
        applications: [],
      };
      buckets.set(date, b);
    }
    return b;
  };

  let emailSentTotal = 0;
  let emailQueuedTotal = 0;
  let emailApprovedTotal = 0;
  let emailDraftTotal = 0;
  let emailFailedTotal = 0;
  let emailSkippedTotal = 0;
  let repliedTotal = 0;
  let bouncedTotal = 0;
  let matchScoreSum = 0;
  let matchScoreCount = 0;

  for (const item of outreachItems) {
    const ts = item.status === 'sent' && item.sentAt ? item.sentAt : item.createdAt;
    const dateKey = toDateKey(ts, tz);
    if (!dateKey) continue;
    const bucket = ensureBucket(dateKey);

    if (item.status === 'sent') {
      emailSentTotal++;
      bucket.emailSent++;
      bucket.totalApplied++;
    } else if (item.status === 'failed') {
      emailFailedTotal++;
      bucket.emailFailed++;
    } else if (item.status === 'skipped') {
      emailSkippedTotal++;
      bucket.emailSkipped++;
    } else {
      emailQueuedTotal++;
      if (item.status === 'approved') emailApprovedTotal++;
      else if (item.status === 'draft') emailDraftTotal++;
      bucket.emailQueued++;
    }

    if (item.replyStatus === 'replied' && item.replyCategory !== 'ooo') repliedTotal++;
    if (item.replyStatus === 'bounced') bouncedTotal++;
    if ((item.matchScore ?? 0) > 0) {
      matchScoreSum += item.matchScore;
      matchScoreCount++;
    }

    const refDate = item.repliedAt ? new Date(item.repliedAt) : new Date(item.updatedAt || Date.now());
    // Times saved before the source was tracked could be guesses, so those are read again.
    const recomputed = item.interviewSource
      ? {
          interviewAt: item.interviewAt ?? null,
          sure: Boolean(item.interviewAt) && item.interviewSource !== 'auto_unsure',
          // "15 January" when the reply gave a day but no time.
          matchedText:
            !item.interviewAt && item.interviewSource === 'auto'
              ? extractInterviewTime(item.replySnippet, refDate, tz).matchedText
              : '',
        }
      : item.replyStatus === 'replied' && item.replySnippet
        ? recomputeSavedInterviewTime({
            replySnippet: item.replySnippet,
            existingInterviewAt: item.interviewAt ?? null,
            referenceDate: Number.isNaN(refDate.getTime()) ? new Date() : refDate,
            timeZone: tz,
          })
        : { interviewAt: item.interviewAt ?? null, sure: Boolean(item.interviewAt), matchedText: '' };

    bucket.applications.push({
      id: item.id,
      channel: 'email',
      status: item.status,
      company: item.company || 'Unknown',
      role: item.role,
      location: item.location ?? '',
      platform: item.platform,
      recipientEmail: item.recipientEmail,
      recipientName: item.recipientName,
      contactPhone: item.contactPhone ?? '',
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl,
      subject: item.subject,
      body: item.body,
      attachedResumeName: item.attachedResumeName,
      errorMessage: item.errorMessage,
      matchScore: item.matchScore ?? 0,
      matchReasons: item.matchReasons ?? [],
      replyStatus: item.replyStatus ?? 'none',
      replyCategory: item.replyCategory ?? 'none',
      replySnippet: item.replySnippet ?? '',
      suggestedReply: item.suggestedReply ?? '',
      meetingUrl: item.meetingUrl ?? '',
      interviewAt: recomputed.interviewAt,
      interviewTimeSure: recomputed.sure,
      interviewTimeHint: recomputed.matchedText,
      interviewSource: item.interviewSource === 'user' ? 'user' : 'auto',
      followUpCount: item.followUpCount ?? 0,
      lastFollowUpAt: item.lastFollowUpAt ?? null,
      resumeVariantId: item.resumeVariantId ?? '',
      coverLetterAttached: Boolean(item.coverLetterAttached),
      repliedAt: item.repliedAt ?? null,
      timestamp: ts,
    });
  }

  let portalAppliedTotal = 0;
  for (const job of jobs) {
    if (job.status !== 'applied') continue;
    const ts = job.appliedAt || job.updatedAt || job.createdAt;
    const dateKey = toDateKey(ts, tz);
    if (!dateKey) continue;
    const bucket = ensureBucket(dateKey);
    portalAppliedTotal++;
    bucket.portalApplied++;
    bucket.totalApplied++;

    const contact = (job.recruiterContact ?? '').trim();
    const isEmail = contact.includes('@');
    const portalMatch = computeJobMatchScore({
      profile,
      role: job.title,
      company: job.company,
      location: job.location,
      snippet: job.description || job.notes,
    });
    matchScoreSum += portalMatch.score;
    matchScoreCount++;

    bucket.applications.push({
      id: job.id,
      channel: 'portal',
      status: 'applied',
      company: job.company || 'Unknown',
      role: job.title,
      location: job.location ?? '',
      platform: job.platform,
      recipientEmail: isEmail ? contact : '',
      recipientName: '',
      contactPhone: isEmail ? '' : contact,
      sourceType: 'portal_apply',
      sourceUrl: job.jobUrl,
      subject: job.title,
      body: job.description || job.notes,
      attachedResumeName: profile.resumeFilename,
      errorMessage: '',
      matchScore: portalMatch.score,
      matchReasons: portalMatch.reasons,
      replyStatus: 'none',
      replySnippet: '',
      repliedAt: null,
      timestamp: ts,
    });
  }

  for (const lead of phoneLeads) {
    const dateKey = toDateKey(lead.createdAt, tz);
    if (!dateKey) continue;
    ensureBucket(dateKey).phoneLeadsSaved++;
  }

  const byDate = Array.from(buckets.values())
    .map((b) => ({
      ...b,
      applications: b.applications.sort((a, c) => c.timestamp.localeCompare(a.timestamp)),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const localNow = getLocalDateParts(scheduler.now(), tz);
  const siteBackoffs = await listActiveSiteBackoffs(store, user.id, scheduler.now());
  const nextAction = evaluateScheduleAction({
    enabled: settings.automationEnabled,
    dateKey: localNow.dateKey,
    hour: localNow.hour,
    minute: localNow.minute,
    scanStartHour: settings.scanStartHour,
    scanStartMinute: settings.scanStartMinute,
    scanEndHour: settings.scanEndHour,
    scanEndMinute: settings.scanEndMinute,
    lastScanDate: settings.lastScanDate,
    lastApplyDate: settings.lastApplyDate,
  });

  const savedSessionPlatforms = platforms.filter((p) => p.sessionSaved).map((p) => p.platform);
  const effectiveDailyLimit = Math.max(1, settings.dailyLimit || 10);

  return {
    kpis: {
      totalApplied: emailSentTotal + portalAppliedTotal,
      emailSent: emailSentTotal,
      portalApplied: portalAppliedTotal,
      emailQueued: emailQueuedTotal,
      emailApproved: emailApprovedTotal,
      emailDraft: emailDraftTotal,
      emailFailed: emailFailedTotal,
      emailSkipped: emailSkippedTotal,
      repliedCount: repliedTotal,
      bouncedCount: bouncedTotal,
      avgMatchScore: matchScoreCount > 0 ? Math.round(matchScoreSum / matchScoreCount) : 0,
      phoneLeadsCount: phoneLeads.length,
      phoneLeadsNew: phoneLeads.filter((l) => l.status === 'new').length,
      sentToday,
      dailyLimit: effectiveDailyLimit,
    },
    byDate,
    reports,
    phoneLeads,
    automation: {
      automationEnabled: settings.automationEnabled,
      automationTimezone: tz,
      scanStartHour: settings.scanStartHour,
      scanStartMinute: settings.scanStartMinute,
      scanEndHour: settings.scanEndHour,
      scanEndMinute: settings.scanEndMinute,
      automationPlatforms: settings.automationPlatforms,
      automationKeywords: settings.automationKeywords,
      automationMaxScrolls: settings.automationMaxScrolls,
      lastScanDate: settings.lastScanDate,
      lastApplyDate: settings.lastApplyDate,
      automationPhase: settings.automationPhase,
      automationStatusMessage: settings.automationStatusMessage,
      digestEmailEnabled: settings.digestEmailEnabled,
      digestRecipientEmail: settings.digestRecipientEmail,
      imapSyncEnabled: settings.imapSyncEnabled,
      imapHost: settings.imapHost || inferImapFromSmtpHost(settings.smtpHost).host,
      imapPort: settings.imapPort,
      imapSecure: settings.imapSecure,
      lastImapSyncAt: settings.lastImapSyncAt,
      minMatchScore: settings.minMatchScore,
      followUpEnabled: settings.followUpEnabled,
      followUpDays: settings.followUpDays,
      maxFollowUps: settings.maxFollowUps,
      warmupEnabled: settings.warmupEnabled,
      warmupStartCap: settings.warmupStartCap,
      warmupStepPerDay: settings.warmupStepPerDay,
      effectiveDailyLimit,
      sendWindowEnabled: settings.sendWindowEnabled,
      sendWindowStartHour: settings.sendWindowStartHour,
      sendWindowStartMinute: settings.sendWindowStartMinute,
      sendWindowEndHour: settings.sendWindowEndHour,
      sendWindowEndMinute: settings.sendWindowEndMinute,
      preflightMxEnabled: settings.preflightMxEnabled,
      autoAttachCoverLetter: settings.autoAttachCoverLetter,
      autoPickResume: settings.autoPickResume,
      minExpectedInrLpa: settings.minExpectedInrLpa,
      minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
      maxJobAgeDays: settings.maxJobAgeDays,
      atsBoardTargets: settings.atsBoardTargets,
      publicFeedsEnabled: settings.publicFeedsEnabled,
      jobAlertImapEnabled: settings.jobAlertImapEnabled,
      hasTelegramBotToken: settings.hasTelegramBotToken,
      telegramChatId: settings.telegramChatId,
      alertWebhookUrl: settings.alertWebhookUrl,
      isRunningNow: scheduler.isUserRunning(user.id),
      smtpConfigured: settings.isConfigured,
      hasResume: Boolean(profile.resumeFilename),
      resumeFilename: profile.resumeFilename,
      dailyLimit: settings.dailyLimit,
      sendMode: settings.sendMode,
      minDelaySeconds: settings.minDelaySeconds,
      attachResume: settings.attachResume,
      useLlmPersonalize: settings.useLlmPersonalize,
      savedSessionPlatforms,
      siteBackoffs,
      nextAction,
      localDateKey: localNow.dateKey,
      localHour: localNow.hour,
      localMinute: localNow.minute,
    },
  };
}

export function registerDashboardRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  scheduler: AutomationSchedulerService,
): void {
  const requireAuth = createAuthGuard(store);

  app.get('/api/dashboard/summary', { preHandler: [requireAuth] }, async (req) => {
    return buildDashboardSummary(store, scheduler, req.authUser!);
  });

  app.put('/api/automation/config', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = UpdateAutomationConfigSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid automation configuration.' });
    }
    if (
      parsed.data.automationTimezone !== undefined &&
      !isValidTimeZone(parsed.data.automationTimezone)
    ) {
      return reply.code(400).send({ error: 'Invalid IANA timezone identifier.' });
    }
    if (
      parsed.data.alertWebhookUrl !== undefined &&
      parsed.data.alertWebhookUrl.trim() !== '' &&
      !isSafePublicHttpUrl(parsed.data.alertWebhookUrl.trim())
    ) {
      return reply.code(400).send({ error: 'Alert webhook URL must be a public http/https URL.' });
    }
    const settings = await store.saveEmailOutreachSettings(
      req.authUser!.id,
      parsed.data,
      req.authUser!.email,
    );
    const summary = await buildDashboardSummary(store, scheduler, req.authUser!);
    return { settings, automation: summary.automation };
  });

  app.get('/api/automation/run/status', { preHandler: [requireAuth] }, async (req) => {
    const summary = await buildDashboardSummary(store, scheduler, req.authUser!);
    return {
      isRunningNow: summary.automation.isRunningNow,
      automationPhase: summary.automation.automationPhase,
      automationStatusMessage: summary.automation.automationStatusMessage,
      latestReport: summary.reports[0] ?? null,
      summary,
    };
  });

  app.post('/api/automation/run', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = RunAutomationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid automation run action.' });
    }
    const { action, skipDelay, async: runInBackground } = parsed.data;

    if (runInBackground) {
      const started = await scheduler.startRunInBackground(req.authUser!, action, { skipDelay });
      if (started.busy) {
        return reply.code(409).send({
          error: 'An automation run is already in progress for your account.',
        });
      }
      const summary = await buildDashboardSummary(store, scheduler, req.authUser!);
      return reply.code(202).send({
        status: 'started',
        isRunningNow: true,
        report: null,
        summary,
      });
    }

    const result =
      action === 'scan'
        ? await scheduler.runScanPhase(req.authUser!, { triggerType: 'manual_scan' })
        : action === 'apply'
          ? await scheduler.runApplyPhase(req.authUser!, {
              triggerType: 'manual_apply',
              skipDelay,
            })
          : await scheduler.runFullCycleNow(req.authUser!, { skipDelay });

    if (result.busy) {
      return reply.code(409).send({
        error: 'An automation run is already in progress for your account.',
      });
    }

    const summary = await buildDashboardSummary(store, scheduler, req.authUser!);
    return { status: 'ok', report: result.report, summary };
  });
}
