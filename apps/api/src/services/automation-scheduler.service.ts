import crypto from 'node:crypto';
import os from 'node:os';
import type { BrowserAgentService } from './browser-agent.service.js';
import { DEFAULT_AUTOMATION_TIMEZONE } from './data-store.helpers.js';
import type { DataStoreService } from './data-store.service.js';
import { sendDigestAlertEmail } from './digest-alert.service.js';
import {
  createNodemailerTransport,
  type MailTransportFactory,
} from './email-outreach.service.js';
import { syncUserImapReplies, type ImapClientFactory } from './imap-sync.service.js';
import {
  buildAutomationRunReportPayload,
  draftAndStoreLeads,
  sendOutreachBatch,
  type SendOutreachBatchResult,
} from './outreach-runner.js';
import type {
  AuthUser,
  AutomationRunReport,
  AutomationTriggerType,
  CandidateProfile,
  EmailOutreachSettingsView,
  PhoneOutreachLead,
} from '../types.js';

export interface LocalDateParts {
  dateKey: string;
  hour: number;
  minute: number;
}

export function getLocalDateParts(
  now: Date = new Date(),
  timeZone: string = DEFAULT_AUTOMATION_TIMEZONE,
): LocalDateParts {
  let effectiveTz = timeZone.trim() || DEFAULT_AUTOMATION_TIMEZONE;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: effectiveTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    effectiveTz = DEFAULT_AUTOMATION_TIMEZONE;
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: effectiveTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  const parts = formatter.formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = pick('year') || '1970';
  const month = pick('month') || '01';
  const day = pick('day') || '01';
  const rawHour = Number(pick('hour') || '0');
  const hour = rawHour === 24 ? 0 : Math.max(0, Math.min(23, rawHour));
  const minute = Math.max(0, Math.min(59, Number(pick('minute') || '0')));

  return {
    dateKey: `${year}-${month}-${day}`,
    hour,
    minute,
  };
}

export function evaluateScheduleAction(params: {
  enabled: boolean;
  dateKey: string;
  hour: number;
  scanStartHour: number;
  scanEndHour: number;
  lastScanDate: string;
  lastApplyDate: string;
}): 'none' | 'scan' | 'apply' {
  if (!params.enabled) return 'none';
  const start = Math.max(0, Math.min(23, params.scanStartHour));
  const end = Math.max(0, Math.min(23, params.scanEndHour));
  const hour = Math.max(0, Math.min(23, params.hour));

  if (start < end) {
    if (hour >= start && hour < end) {
      return params.lastScanDate !== params.dateKey ? 'scan' : 'none';
    }
    if (hour >= end) {
      return params.lastApplyDate !== params.dateKey ? 'apply' : 'none';
    }
    return 'none';
  }

  if (start > end) {
    // Overnight scan window, e.g. 22:00 -> 06:00
    if (hour >= start || hour < end) {
      return params.lastScanDate !== params.dateKey ? 'scan' : 'none';
    }
    return params.lastApplyDate !== params.dateKey ? 'apply' : 'none';
  }

  // Degenerate window where start === end
  if (hour === start && params.lastScanDate !== params.dateKey) return 'scan';
  if (hour >= end && params.lastApplyDate !== params.dateKey) return 'apply';
  return 'none';
}

function buildScanKeywords(
  settings: EmailOutreachSettingsView,
  profile: CandidateProfile,
): string[] {
  const custom = settings.automationKeywords.map((k) => k.trim()).filter(Boolean);
  if (custom.length > 0) return custom.slice(0, 3);

  const roles = (profile.preferredRoles ?? []).map((r) => r.trim()).filter(Boolean);
  if (roles.length > 0) {
    return roles.slice(0, 2).map((r) => `hiring ${r} email`);
  }

  const skills = (profile.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) {
    return [`hiring ${skills.slice(0, 2).join(' ')} email`];
  }

  return ['hiring software engineer email'];
}

interface ScanPhaseInternalResult {
  dateKey: string;
  keywords: string[];
  platformsScanned: string[];
  emailsFound: number;
  draftsAdded: number;
  duplicatesSkipped: number;
  phoneLeadsAdded: PhoneOutreachLead[];
  gateNotes: string[];
}

export class AutomationSchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private tickInProgress = false;
  private readonly inFlightUsers = new Set<string>();
  private readonly transportFactory: MailTransportFactory;
  private readonly imapClientFactory?: ImapClientFactory;
  private readonly nowFn: () => Date;
  readonly instanceId: string;

  constructor(
    private readonly store: DataStoreService,
    private readonly agent: BrowserAgentService,
    options: {
      mailTransportFactory?: MailTransportFactory;
      imapClientFactory?: ImapClientFactory;
      now?: () => Date;
    } = {},
  ) {
    this.transportFactory = options.mailTransportFactory ?? createNodemailerTransport;
    this.imapClientFactory = options.imapClientFactory;
    this.nowFn = options.now ?? (() => new Date());
    this.instanceId = `${os.hostname()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  }

  getImapClientFactory(): ImapClientFactory | undefined {
    return this.imapClientFactory;
  }

  getMailTransportFactory(): MailTransportFactory {
    return this.transportFactory;
  }

  start(intervalMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
    // Run a quick initial check shortly after boot so restarts during 4 AM–7 AM+ resume promptly.
    setTimeout(() => {
      void this.tick();
    }, 3_000).unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isUserRunning(userId: string): boolean {
    return this.inFlightUsers.has(userId);
  }

  async tick(): Promise<void> {
    if (this.tickInProgress) return;
    this.tickInProgress = true;
    try {
      const enabledUsers = await this.store.listEnabledAutomationUsers();
      for (const user of enabledUsers) {
        if (this.inFlightUsers.has(user.id)) continue;
        try {
          const settings = await this.store.getEmailOutreachSettingsView(user.id, user.email);
          if (!settings.automationEnabled) continue;
          const local = getLocalDateParts(this.nowFn(), settings.automationTimezone);
          const action = evaluateScheduleAction({
            enabled: settings.automationEnabled,
            dateKey: local.dateKey,
            hour: local.hour,
            scanStartHour: settings.scanStartHour,
            scanEndHour: settings.scanEndHour,
            lastScanDate: settings.lastScanDate,
            lastApplyDate: settings.lastApplyDate,
          });
          if (action === 'scan') {
            await this.runScanPhase(
              { id: user.id, email: user.email, accessToken: '' },
              { triggerType: 'scheduled', dateKey: local.dateKey },
            );
          } else if (action === 'apply') {
            await this.runApplyPhase(
              { id: user.id, email: user.email, accessToken: '' },
              { triggerType: 'scheduled', dateKey: local.dateKey },
            );
          } else if (settings.imapSyncEnabled && settings.isConfigured) {
            const lastSyncMs = settings.lastImapSyncAt
              ? new Date(settings.lastImapSyncAt).getTime()
              : 0;
            if (this.nowFn().getTime() - lastSyncMs >= 30 * 60_000) {
              const leased = await this.store.acquireSchedulerLease(
                `imap:${user.id}`,
                this.instanceId,
                300,
              );
              if (leased) {
                try {
                  await syncUserImapReplies({
                    store: this.store,
                    user: { id: user.id, email: user.email, accessToken: '' },
                    imapClientFactory: this.imapClientFactory,
                  });
                } finally {
                  await this.store.releaseSchedulerLease(`imap:${user.id}`, this.instanceId);
                }
              }
            }
          }
        } catch (err) {
          console.error(`[ApplyPilot scheduler] user=${user.id} error:`, err);
        }
      }
    } finally {
      this.tickInProgress = false;
    }
  }

  private async runScanInternal(
    user: AuthUser,
    settings: EmailOutreachSettingsView,
    dateKey: string,
  ): Promise<ScanPhaseInternalResult> {
    const profile = await this.store.getProfile(user);
    const keywords = buildScanKeywords(settings, profile);
    const platforms = settings.automationPlatforms.length > 0 ? settings.automationPlatforms : ['linkedin' as const];
    const excludeEmails = [user.email, profile.email, settings.fromEmail].filter(Boolean);

    await this.store.saveEmailOutreachSettings(
      user.id,
      {
        automationPhase: 'scanning',
        automationStatusMessage: `Scanning ${platforms.join(', ')} for hiring emails & phone numbers...`,
      },
      user.email,
    );

    const platformsScanned: string[] = [];
    const gateNotes: string[] = [];
    let emailsFound = 0;
    let draftsAdded = 0;
    let duplicatesSkipped = 0;
    const phoneLeadsAdded: PhoneOutreachLead[] = [];

    for (const platform of platforms) {
      platformsScanned.push(platform);
      const queries = platform === 'linkedin' ? keywords : [keywords[0] ?? ''];

      for (const query of queries) {
        try {
          const scanResult = await this.agent.scanOutreachEmails(user, platform, {
            mode: platform === 'linkedin' ? 'linkedin_posts' : 'current_page',
            query,
            maxScrolls: settings.automationMaxScrolls,
            excludeEmails,
          });

          if (scanResult.gate !== 'none') {
            gateNotes.push(
              `${platform}: paused at ${scanResult.gate} gate (${scanResult.gateReason || 'sign-in or CAPTCHA required'}). Never bypassed.`,
            );
            break;
          }

          emailsFound += scanResult.leads.length;
          if (scanResult.leads.length > 0) {
            const { added, skippedDuplicates } = await draftAndStoreLeads({
              store: this.store,
              user,
              leads: scanResult.leads,
            });
            draftsAdded += added.length;
            duplicatesSkipped += skippedDuplicates.length;
          }

          if (scanResult.phoneLeads.length > 0) {
            const phoneRes = await this.store.createPhoneOutreachLeads(user.id, scanResult.phoneLeads);
            phoneLeadsAdded.push(...phoneRes.added);
            duplicatesSkipped += phoneRes.skippedDuplicates.length;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message.slice(0, 200) : 'Scan failed.';
          gateNotes.push(`${platform}: scan error — ${msg}`);
          break;
        }
      }
    }

    return {
      dateKey,
      keywords,
      platformsScanned,
      emailsFound,
      draftsAdded,
      duplicatesSkipped,
      phoneLeadsAdded,
      gateNotes,
    };
  }

  private async runApplyInternal(
    user: AuthUser,
    options: { skipDelay?: boolean; minMatchScore?: number } = {},
  ): Promise<SendOutreachBatchResult> {
    await this.store.saveEmailOutreachSettings(
      user.id,
      {
        automationPhase: 'applying',
        automationStatusMessage: 'Sending queued email applications with resume...',
      },
      user.email,
    );

    return sendOutreachBatch({
      store: this.store,
      user,
      transportFactory: this.transportFactory,
      allowAutoDrafts: true,
      forceIncludeDrafts: true,
      minMatchScore: options.minMatchScore,
      skipDelay: options.skipDelay,
    });
  }

  private async maybeSendDigest(user: AuthUser, report: AutomationRunReport): Promise<void> {
    try {
      const decrypted = await this.store.getDecryptedEmailOutreachSettings(user.id, user.email);
      if (!decrypted.digestEmailEnabled || !decrypted.isConfigured) return;
      await sendDigestAlertEmail({
        settings: decrypted,
        report,
        transportFactory: this.transportFactory,
      });
    } catch (err) {
      console.error(`[ApplyPilot digest] user=${user.id} error:`, err);
    }
  }

  private async collectTodayPhoneLeads(
    userId: string,
    dateKey: string,
    timeZone: string,
  ): Promise<PhoneOutreachLead[]> {
    const allLeads = await this.store.listPhoneOutreachLeads(userId);
    return allLeads.filter((lead) => {
      const parsed = new Date(lead.createdAt);
      if (Number.isNaN(parsed.getTime())) return false;
      return getLocalDateParts(parsed, timeZone).dateKey === dateKey;
    });
  }

  async runScanPhase(
    user: AuthUser,
    options: { triggerType?: AutomationTriggerType; dateKey?: string } = {},
  ): Promise<{ busy?: boolean; report: AutomationRunReport | null }> {
    if (this.inFlightUsers.has(user.id)) {
      return { busy: true, report: null };
    }
    const leaseKey = `user:${user.id}`;
    const leased = await this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900);
    if (!leased) {
      return { busy: true, report: null };
    }
    this.inFlightUsers.add(user.id);
    const startedAt = this.nowFn().toISOString();

    try {
      const settings = await this.store.getEmailOutreachSettingsView(user.id, user.email);
      const local = getLocalDateParts(this.nowFn(), settings.automationTimezone);
      const dateKey = options.dateKey ?? local.dateKey;
      const scanRes = await this.runScanInternal(user, settings, dateKey);
      const finishedAt = this.nowFn().toISOString();
      const paused = scanRes.gateNotes.length > 0 && scanRes.emailsFound === 0 && scanRes.phoneLeadsAdded.length === 0;
      const phase: AutomationRunReport['phase'] = paused ? 'paused' : 'completed';

      const payload = buildAutomationRunReportPayload({
        runDate: dateKey,
        triggerType: options.triggerType ?? 'manual_scan',
        phase,
        startedAt,
        finishedAt,
        scanKeywords: scanRes.keywords,
        platformsScanned: scanRes.platformsScanned,
        emailsFound: scanRes.emailsFound,
        draftsAdded: scanRes.draftsAdded,
        phoneLeads: scanRes.phoneLeadsAdded,
        duplicatesSkipped: scanRes.duplicatesSkipped,
        gateNotes: scanRes.gateNotes,
      });

      const report = await this.store.createAutomationRunReport(user.id, payload);
      await this.store.saveEmailOutreachSettings(
        user.id,
        {
          lastScanDate: dateKey,
          automationPhase: paused ? 'paused' : 'idle',
          automationStatusMessage: payload.summary,
        },
        user.email,
      );
      if (paused) {
        await this.maybeSendDigest(user, report);
      }
      return { report };
    } finally {
      this.inFlightUsers.delete(user.id);
      await this.store.releaseSchedulerLease(leaseKey, this.instanceId).catch(() => undefined);
    }
  }

  async runApplyPhase(
    user: AuthUser,
    options: { triggerType?: AutomationTriggerType; dateKey?: string; skipDelay?: boolean } = {},
  ): Promise<{ busy?: boolean; report: AutomationRunReport | null }> {
    if (this.inFlightUsers.has(user.id)) {
      return { busy: true, report: null };
    }
    const leaseKey = `user:${user.id}`;
    const leased = await this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900);
    if (!leased) {
      return { busy: true, report: null };
    }
    this.inFlightUsers.add(user.id);
    const startedAt = this.nowFn().toISOString();

    try {
      const settings = await this.store.getEmailOutreachSettingsView(user.id, user.email);
      const local = getLocalDateParts(this.nowFn(), settings.automationTimezone);
      const dateKey = options.dateKey ?? local.dateKey;
      const batch = await this.runApplyInternal(user, {
        skipDelay: options.skipDelay,
        minMatchScore: settings.minMatchScore,
      });
      const todayPhoneLeads = await this.collectTodayPhoneLeads(
        user.id,
        dateKey,
        settings.automationTimezone,
      );
      const finishedAt = this.nowFn().toISOString();
      const phase: AutomationRunReport['phase'] = batch.error ? 'paused' : 'completed';

      const payload = buildAutomationRunReportPayload({
        runDate: dateKey,
        triggerType: options.triggerType ?? 'manual_apply',
        phase,
        startedAt,
        finishedAt,
        scanKeywords: settings.automationKeywords,
        platformsScanned: [],
        emailsFound: 0,
        draftsAdded: 0,
        phoneLeads: todayPhoneLeads,
        duplicatesSkipped: 0,
        batch,
        gateNotes: batch.error ? [batch.error] : [],
      });

      const report = await this.store.createAutomationRunReport(user.id, payload);
      await this.store.saveEmailOutreachSettings(
        user.id,
        {
          lastApplyDate: dateKey,
          automationPhase: batch.error ? 'paused' : 'completed',
          automationStatusMessage: payload.summary,
        },
        user.email,
      );
      await this.maybeSendDigest(user, report);
      return { report };
    } finally {
      this.inFlightUsers.delete(user.id);
      await this.store.releaseSchedulerLease(leaseKey, this.instanceId).catch(() => undefined);
    }
  }

  async runFullCycleNow(
    user: AuthUser,
    options: { skipDelay?: boolean } = {},
  ): Promise<{ busy?: boolean; report: AutomationRunReport | null }> {
    if (this.inFlightUsers.has(user.id)) {
      return { busy: true, report: null };
    }
    const leaseKey = `user:${user.id}`;
    const leased = await this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900);
    if (!leased) {
      return { busy: true, report: null };
    }
    this.inFlightUsers.add(user.id);
    const startedAt = this.nowFn().toISOString();

    try {
      const settings = await this.store.getEmailOutreachSettingsView(user.id, user.email);
      const local = getLocalDateParts(this.nowFn(), settings.automationTimezone);
      const dateKey = local.dateKey;
      const scanRes = await this.runScanInternal(user, settings, dateKey);
      const batch = await this.runApplyInternal(user, {
        skipDelay: options.skipDelay,
        minMatchScore: settings.minMatchScore,
      });
      const finishedAt = this.nowFn().toISOString();
      const gateNotes = batch.error ? [...scanRes.gateNotes, batch.error] : scanRes.gateNotes;
      const phase: AutomationRunReport['phase'] = batch.error ? 'paused' : 'completed';

      const payload = buildAutomationRunReportPayload({
        runDate: dateKey,
        triggerType: 'manual_full',
        phase,
        startedAt,
        finishedAt,
        scanKeywords: scanRes.keywords,
        platformsScanned: scanRes.platformsScanned,
        emailsFound: scanRes.emailsFound,
        draftsAdded: scanRes.draftsAdded,
        phoneLeads: scanRes.phoneLeadsAdded,
        duplicatesSkipped: scanRes.duplicatesSkipped,
        batch,
        gateNotes,
      });

      const report = await this.store.createAutomationRunReport(user.id, payload);
      await this.store.saveEmailOutreachSettings(
        user.id,
        {
          lastScanDate: dateKey,
          lastApplyDate: dateKey,
          automationPhase: batch.error ? 'paused' : 'completed',
          automationStatusMessage: payload.summary,
        },
        user.email,
      );
      await this.maybeSendDigest(user, report);
      return { report };
    } finally {
      this.inFlightUsers.delete(user.id);
      await this.store.releaseSchedulerLease(leaseKey, this.instanceId).catch(() => undefined);
    }
  }
}
