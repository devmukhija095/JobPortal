import crypto from 'node:crypto';
import os from 'node:os';
import type { BrowserAgentService } from './browser-agent.service.js';
import {
  DEFAULT_AUTOMATION_PLATFORMS,
  DEFAULT_AUTOMATION_TIMEZONE,
} from './data-store.helpers.js';
import type { DataStoreService } from './data-store.service.js';
import { crawlPublicAtsBoards, fetchPublicJobFeeds } from './discovery.service.js';
import {
  createNodemailerTransport,
  type MailTransportFactory,
} from './email-outreach.service.js';
import { type MxResolver } from './email-safety.service.js';
import { fitToSave, loadExistingApplications } from './found-jobs.js';
import { profileForSearch } from './job-search.service.js';
import {
  syncJobAlertEmails,
  syncUserImapReplies,
  type ImapClientFactory,
} from './imap-sync.service.js';
import {
  buildAutomationRunReportPayload,
  draftAndStoreLeads,
  runFollowUpBatch,
  sendOutreachBatch,
  type SendOutreachBatchResult,
} from './outreach-runner.js';
import {
  clearSiteBackoff,
  getActiveSiteBackoff,
  recordSiteBackoff,
} from './site-backoff.service.js';
import type {
  AuthUser,
  AutomationRunReport,
  AutomationTriggerType,
  CandidateProfile,
  EmailOutreachSettingsView,
  PhoneOutreachLead,
  PlatformName,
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
  minute?: number;
  scanStartHour: number;
  scanStartMinute?: number;
  scanEndHour: number;
  scanEndMinute?: number;
  lastScanDate: string;
  lastApplyDate: string;
}): 'none' | 'scan' | 'apply' {
  if (!params.enabled) return 'none';
  const clamp = (val: number, max: number) => Math.max(0, Math.min(max, Math.trunc(val)));
  const startMin = clamp(params.scanStartHour, 23) * 60 + clamp(params.scanStartMinute ?? 0, 59);
  const endMin = clamp(params.scanEndHour, 23) * 60 + clamp(params.scanEndMinute ?? 0, 59);
  const nowMin = clamp(params.hour, 23) * 60 + clamp(params.minute ?? 0, 59);

  if (startMin < endMin) {
    if (nowMin >= startMin && nowMin < endMin) {
      return params.lastScanDate !== params.dateKey ? 'scan' : 'none';
    }
    if (nowMin >= endMin) {
      return params.lastApplyDate !== params.dateKey ? 'apply' : 'none';
    }
    return 'none';
  }

  if (startMin > endMin) {
    // Overnight scan window, e.g. 22:30 -> 06:15
    if (nowMin >= startMin || nowMin < endMin) {
      return params.lastScanDate !== params.dateKey ? 'scan' : 'none';
    }
    return params.lastApplyDate !== params.dateKey ? 'apply' : 'none';
  }

  // Exact-time trigger where start === end (e.g. 20:15 -> 20:15):
  // run scan first once time is reached, then apply on the next tick.
  if (nowMin >= startMin) {
    if (params.lastScanDate !== params.dateKey) return 'scan';
    if (params.lastApplyDate !== params.dateKey) return 'apply';
  }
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

export interface SiteScanResult {
  platform: PlatformName | string;
  status: 'found' | 'nothing_suitable' | 'sign_in_needed' | 'captcha' | 'not_reachable' | 'backoff';
  detail: string;
  jobsFound: number;
  emailsFound: number;
  phoneLeadsFound: number;
}

function cleanRoleForJobSearch(rawKeyword: string, profile: CandidateProfile): string {
  const cleaned = rawKeyword
    .replace(/^\s*hiring\s+/i, '')
    .replace(/\s+email\s*$/i, '')
    .trim();
  if (cleaned) return cleaned;
  return (profile.preferredRoles ?? []).find((r) => r.trim())?.trim() || (profile.skills ?? []).slice(0, 2).join(' ').trim();
}

interface ScanPhaseInternalResult {
  dateKey: string;
  keywords: string[];
  platformsScanned: string[];
  siteResults: SiteScanResult[];
  emailsFound: number;
  draftsAdded: number;
  savedJobsCount: number;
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
  private readonly fetchFn?: typeof fetch;
  private readonly mxResolver?: MxResolver;
  private readonly nowFn: () => Date;
  readonly instanceId: string;

  private readonly sitesToSearch = new Map<string, Set<PlatformName>>();
  private readonly backgroundRuns = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    private readonly store: DataStoreService,
    private readonly agent: BrowserAgentService,
    options: {
      mailTransportFactory?: MailTransportFactory;
      imapClientFactory?: ImapClientFactory;
      fetchFn?: typeof fetch;
      mxResolver?: MxResolver;
      now?: () => Date;
    } = {},
  ) {
    this.transportFactory = options.mailTransportFactory ?? createNodemailerTransport;
    this.imapClientFactory = options.imapClientFactory;
    this.fetchFn = options.fetchFn;
    this.mxResolver = options.mxResolver;
    this.nowFn = options.now ?? (() => new Date());
    this.instanceId = `${os.hostname()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  }

  getImapClientFactory(): ImapClientFactory | undefined {
    return this.imapClientFactory;
  }

  getMailTransportFactory(): MailTransportFactory {
    return this.transportFactory;
  }

  getFetchFn(): typeof fetch | undefined {
    return this.fetchFn;
  }

  getMxResolver(): MxResolver | undefined {
    return this.mxResolver;
  }

  now(): Date {
    return this.nowFn();
  }

  start(intervalMs = 60_000): void {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
    // Check periodically for optional read-only IMAP reply sync (manual Scan / Run & Apply only).
    setTimeout(() => {
      void this.tick();
    }, 3_000).unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * The person finished a human check: search that one site again by itself. During another run it
   * waits and starts right after. False when the site was not waiting for a check.
   */
  async resumeSiteSearch(user: AuthUser, platform: PlatformName): Promise<boolean> {
    if (!(await getActiveSiteBackoff(this.store, user.id, platform, this.nowFn()))) return false;
    await clearSiteBackoff(this.store, user.id, platform);
    const waiting = this.sitesToSearch.get(user.id) ?? new Set<PlatformName>();
    waiting.add(platform);
    this.sitesToSearch.set(user.id, waiting);
    this.searchWaitingSites(user);
    return true;
  }

  private searchWaitingSites(user: AuthUser): void {
    if (this.stopped || this.inFlightUsers.has(user.id)) return;
    const waiting = this.sitesToSearch.get(user.id);
    if (!waiting?.size) return;
    this.sitesToSearch.delete(user.id);
    const run = this.runScanPhase(user, { triggerType: 'manual_scan', onlySites: [...waiting] })
      .then(() => undefined)
      .catch((err) => console.error('[ApplyPilot scheduler] search after a human check failed:', err))
      .finally(() => this.backgroundRuns.delete(run));
    this.backgroundRuns.add(run);
  }

  /** Resolves when no search started by itself is running any more. */
  async whenIdle(): Promise<void> {
    while (this.backgroundRuns.size > 0) await Promise.all(this.backgroundRuns);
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
          if (settings.imapSyncEnabled && settings.isConfigured) {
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
    onlySites?: PlatformName[],
  ): Promise<ScanPhaseInternalResult> {
    const profile = await this.store.getProfile(user);
    const keywords = buildScanKeywords(settings, profile);
    const platforms = onlySites
      ? onlySites
      : settings.automationPlatforms.length > 0
        ? settings.automationPlatforms
        : [...DEFAULT_AUTOMATION_PLATFORMS];
    const excludeEmails = [user.email, profile.email, settings.fromEmail].filter(Boolean);
    const existingApplications = await loadExistingApplications(this.store, user);
    const searchLocation = (profile.location || profile.preferredLocations?.[0] || '').trim();
    const fallbackRoles = (profile.preferredRoles ?? []).map((r) => r.trim()).filter(Boolean);

    await this.store.saveEmailOutreachSettings(
      user.id,
      {
        automationPhase: 'scanning',
        automationStatusMessage: `Scanning ${platforms.join(', ')} for jobs, hiring emails & phone numbers...`,
      },
      user.email,
    );

    const platformsScanned: string[] = [];
    const siteResults: SiteScanResult[] = [];
    const gateNotes: string[] = [];
    let emailsFound = 0;
    let draftsAdded = 0;
    let savedJobsCount = 0;
    let duplicatesSkipped = 0;
    const phoneLeadsAdded: PhoneOutreachLead[] = [];

    for (const platform of platforms) {
      platformsScanned.push(platform);

      const activeBackoff = await getActiveSiteBackoff(this.store, user.id, platform, this.nowFn());
      if (activeBackoff) {
        const untilText = new Date(activeBackoff.expiresAt).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        });
        const detail = `${platform}: Needs you — paused until ${untilText} after a verification check. Open ${platform} to finish it; never bypassed.`;
        gateNotes.push(detail);
        siteResults.push({
          platform,
          status: 'backoff',
          detail,
          jobsFound: 0,
          emailsFound: 0,
          phoneLeadsFound: 0,
        });
        continue;
      }

      if (platform === 'linkedin') {
        let siteEmails = 0;
        let sitePhones = 0;
        let siteNotFit = 0;
        let siteStatus: SiteScanResult['status'] = 'nothing_suitable';
        let siteDetail = 'No matching posts found.';

        for (const query of keywords) {
          try {
            const scanResult = await this.agent.scanOutreachEmails(user, platform, {
              mode: 'linkedin_posts',
              query,
              maxScrolls: settings.automationMaxScrolls,
              excludeEmails,
            });

            if (scanResult.gate !== 'none') {
              siteStatus = scanResult.gate === 'login' ? 'sign_in_needed' : 'captcha';
              siteDetail = scanResult.gateReason || 'sign-in or CAPTCHA required';
              if (scanResult.gate === 'captcha') {
                const entry = await recordSiteBackoff(
                  this.store,
                  user.id,
                  platform,
                  'captcha',
                  siteDetail,
                  this.nowFn(),
                  scanResult.url,
                );
                const hrs = entry.hits <= 1 ? '6 hours' : '24 hours';
                gateNotes.push(
                  `${platform}: paused at captcha gate — Needs you (${siteDetail}). Paused for ${hrs}; never bypassed.`,
                );
              } else {
                gateNotes.push(
                  `${platform}: paused at ${scanResult.gate} gate (${siteDetail}). Never bypassed.`,
                );
              }
              break;
            }

            emailsFound += scanResult.leads.length;
            siteEmails += scanResult.leads.length;
            if (scanResult.leads.length > 0) {
              const { added, skippedDuplicates, skippedNotFit } = await draftAndStoreLeads({
                store: this.store,
                user,
                leads: scanResult.leads,
                checkFit: true,
              });
              siteNotFit += skippedNotFit.length;
              draftsAdded += added.length;
              duplicatesSkipped += skippedDuplicates.length;
            }

            if (scanResult.phoneLeads.length > 0) {
              const phoneRes = await this.store.createPhoneOutreachLeads(user.id, scanResult.phoneLeads);
              phoneLeadsAdded.push(...phoneRes.added);
              sitePhones += phoneRes.added.length;
              duplicatesSkipped += phoneRes.skippedDuplicates.length;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message.slice(0, 200) : 'Scan failed.';
            console.error(`[ApplyPilot scan] platform=${platform} error:`, err);
            siteStatus = 'not_reachable';
            siteDetail = msg;
            gateNotes.push(`${platform}: not reachable — ${msg}`);
            break;
          }
        }

        if (siteStatus === 'nothing_suitable' && (siteEmails > 0 || sitePhones > 0)) {
          siteStatus = 'found';
          siteDetail = `${siteEmails} email(s), ${sitePhones} phone lead(s)${siteNotFit > 0 ? `, ${siteNotFit} did not fit you and got no email` : ''}`;
        }
        if (siteStatus === 'found' || siteStatus === 'nothing_suitable') {
          await clearSiteBackoff(this.store, user.id, platform).catch(() => undefined);
        }
        siteResults.push({
          platform,
          status: siteStatus,
          detail: siteDetail,
          jobsFound: 0,
          emailsFound: siteEmails,
          phoneLeadsFound: sitePhones,
        });
        continue;
      }

      // Non-LinkedIn sites run the real shared job search and extract only publicly shown contact info.
      const searchRole = cleanRoleForJobSearch(keywords[0] ?? '', profile);
      // Search words typed in Settings are followed, also when the profile has other job titles.
      const searchProfile = profileForSearch(profile, searchRole);
      const isOwnRole = searchProfile.preferredRoles === profile.preferredRoles;
      try {
        const searchResult = await this.agent.searchPlatformJobsForScan(user, platform, {
          query: searchRole,
          location: searchLocation,
          maxResults: 15,
          excludeEmails,
          profile: searchProfile,
          existingApplications,
          minMatchScore: isOwnRole ? settings.minMatchScore : 0,
          minExpectedInrLpa: settings.minExpectedInrLpa,
          minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
          maxJobAgeDays: settings.maxJobAgeDays,
          fallbackRoles: isOwnRole ? fallbackRoles : [],
        });

        if (searchResult.blocked === 'login') {
          gateNotes.push(
            `${platform}: paused at login gate (${searchResult.message || 'sign-in needed'}). Never bypassed.`,
          );
          siteResults.push({
            platform,
            status: 'sign_in_needed',
            detail: searchResult.message || 'Sign-in needed.',
            jobsFound: 0,
            emailsFound: 0,
            phoneLeadsFound: 0,
          });
          continue;
        }
        if (searchResult.blocked === 'captcha' || searchResult.blocked === 'blocked') {
          const entry = await recordSiteBackoff(
            this.store,
            user.id,
            platform,
            searchResult.blocked === 'blocked' ? 'blocked' : 'captcha',
            searchResult.message || 'Verification check required.',
            this.nowFn(),
            searchResult.url,
          );
          const hrs = entry.hits <= 1 ? '6 hours' : '24 hours';
          gateNotes.push(
            `${platform}: paused at captcha gate — Needs you (${searchResult.message || 'verification required'}). Paused for ${hrs}; never bypassed.`,
          );
          siteResults.push({
            platform,
            status: 'captcha',
            detail: searchResult.message || 'Verification required.',
            jobsFound: 0,
            emailsFound: 0,
            phoneLeadsFound: 0,
          });
          continue;
        }
        if (searchResult.blocked === 'redirect_error' || searchResult.blocked === 'site_changed') {
          gateNotes.push(`${platform}: not reachable — ${searchResult.message}`);
          siteResults.push({
            platform,
            status: 'not_reachable',
            detail: searchResult.message,
            jobsFound: 0,
            emailsFound: 0,
            phoneLeadsFound: 0,
          });
          continue;
        }

        let siteJobsSaved = 0;
        if (searchResult.jobs.length > 0) {
          const saved = await this.store.createJobs(
            user,
            searchResult.jobs.map((j) => ({
              platform,
              title: j.title,
              company: j.company,
              location: j.location,
              salary: j.salary,
              recruiterContact: j.recruiterContact ?? '',
              jobUrl: j.jobUrl,
              externalId: j.externalId ?? '',
              ...fitToSave(j, j.snippet),
            })),
          );
          siteJobsSaved = saved.length;
          savedJobsCount += saved.length;
        }

        const siteEmails = searchResult.leads.length;
        emailsFound += siteEmails;
        if (searchResult.leads.length > 0) {
          const { added, skippedDuplicates } = await draftAndStoreLeads({
            store: this.store,
            user,
            leads: searchResult.leads,
          });
          draftsAdded += added.length;
          duplicatesSkipped += skippedDuplicates.length;
        }

        let sitePhones = 0;
        if (searchResult.phoneLeads.length > 0) {
          const phoneRes = await this.store.createPhoneOutreachLeads(user.id, searchResult.phoneLeads);
          phoneLeadsAdded.push(...phoneRes.added);
          sitePhones = phoneRes.added.length;
          duplicatesSkipped += phoneRes.skippedDuplicates.length;
        }

        if (searchResult.humanCheck) {
          // The list was read, but a job page asked for a human check: leave the site alone for now.
          await recordSiteBackoff(
            this.store,
            user.id,
            platform,
            'captcha',
            searchResult.humanCheck.reason,
            this.nowFn(),
            searchResult.humanCheck.url,
          );
          gateNotes.push(`${platform}: Needs you (a job page asked for a human check). Never bypassed.`);
        } else {
          await clearSiteBackoff(this.store, user.id, platform).catch(() => undefined);
        }
        const foundAnything = searchResult.jobs.length > 0 || siteEmails > 0 || sitePhones > 0;
        siteResults.push({
          platform,
          status: foundAnything ? 'found' : 'nothing_suitable',
          detail: foundAnything
            ? `${searchResult.jobs.length} job(s) (${siteJobsSaved} new), ${siteEmails} email(s), ${sitePhones} phone lead(s)`
            : searchResult.message || 'Nothing suitable today.',
          jobsFound: searchResult.jobs.length,
          emailsFound: siteEmails,
          phoneLeadsFound: sitePhones,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 200) : 'Scan failed.';
        gateNotes.push(`${platform}: not reachable — ${msg}`);
        siteResults.push({
          platform,
          status: 'not_reachable',
          detail: msg,
          jobsFound: 0,
          emailsFound: 0,
          phoneLeadsFound: 0,
        });
      }
    }

    // Zero-CAPTCHA Discovery: Public ATS Boards (Greenhouse/Lever/Ashby)
    if (!onlySites && settings.atsBoardTargets.length > 0) {
      platformsScanned.push('company_ats');
      const atsRes = await crawlPublicAtsBoards({
        targets: settings.atsBoardTargets,
        profile,
        excludeEmails,
        maxJobAgeDays: settings.maxJobAgeDays,
        minExpectedInrLpa: settings.minExpectedInrLpa,
        minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
        minMatchScore: settings.minMatchScore,
        existingApplications,
        fetchFn: this.fetchFn,
      });
      if (atsRes.jobs.length > 0) {
        const savedAts = await this.store.createJobs(
          user,
          atsRes.jobs.map((j) => ({
            platform: j.platform,
            title: j.title,
            company: j.company,
            location: j.location,
            salary: j.salary,
            jobUrl: j.jobUrl,
            ...fitToSave(j, j.description),
          })),
        );
        savedJobsCount += savedAts.length;
        const atsLeads = atsRes.jobs.flatMap((j) =>
          j.emails.map((email) => ({
            recipientEmail: email,
            recipientName: '',
            company: j.company,
            role: j.title,
            location: j.location,
            contactPhone: '',
            sourceUrl: j.jobUrl,
            sourceSnippet: j.description.slice(0, 900),
            sourceType: 'page_scan' as const,
            platform: 'company_ats' as const,
          })),
        );
        if (atsLeads.length > 0) {
          emailsFound += atsLeads.length;
          const drafted = await draftAndStoreLeads({ store: this.store, user, leads: atsLeads });
          draftsAdded += drafted.added.length;
          duplicatesSkipped += drafted.skippedDuplicates.length;
        }
      }
      gateNotes.push(...atsRes.errors.slice(0, 5));
    }

    // Zero-CAPTCHA Discovery: Free Public Job Feeds
    if (!onlySites && settings.publicFeedsEnabled.length > 0) {
      const validFeeds = settings.publicFeedsEnabled.filter((f): f is 'hn_hiring' | 'arbeitnow' | 'remotive' | 'remoteok' =>
        ['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'].includes(f),
      );
      if (validFeeds.length > 0) {
        platformsScanned.push('public_feeds');
        const feedRes = await fetchPublicJobFeeds({
          feeds: validFeeds,
          profile,
          excludeEmails,
          maxJobAgeDays: settings.maxJobAgeDays,
          minExpectedInrLpa: settings.minExpectedInrLpa,
          minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
          minMatchScore: settings.minMatchScore,
          existingApplications,
          fetchFn: this.fetchFn,
        });
        if (feedRes.jobs.length > 0) {
          const savedFeed = await this.store.createJobs(
            user,
            feedRes.jobs.map((j) => ({
              platform: j.platform,
              title: j.title,
              company: j.company,
              location: j.location,
              salary: j.salary,
              jobUrl: j.jobUrl,
              ...fitToSave(j, j.description),
            })),
          );
          savedJobsCount += savedFeed.length;
        }
        if (feedRes.emailLeads.length > 0) {
          emailsFound += feedRes.emailLeads.length;
          const drafted = await draftAndStoreLeads({
            store: this.store,
            user,
            leads: feedRes.emailLeads,
          });
          draftsAdded += drafted.added.length;
          duplicatesSkipped += drafted.skippedDuplicates.length;
        }
        gateNotes.push(...feedRes.errors.slice(0, 5));
      }
    }

    // Zero-CAPTCHA Discovery: Job-Alert Email Inbox Parser (read-only IMAP)
    if (!onlySites && settings.jobAlertImapEnabled && settings.isConfigured) {
      platformsScanned.push('job_alerts_imap');
      const alertRes = await syncJobAlertEmails({
        store: this.store,
        user,
        imapClientFactory: this.imapClientFactory,
      });
      if (!alertRes.ok) {
        gateNotes.push(`job_alerts_imap: ${alertRes.message}`);
      }
      if (alertRes.jobs.length > 0) {
        const savedAlerts = await this.store.createJobs(
          user,
          alertRes.jobs.map((j) => ({
            platform: j.platform,
            title: j.title,
            company: j.company,
            location: j.location,
            salary: j.salary,
            jobUrl: j.jobUrl,
            ...fitToSave(j, j.description),
          })),
        );
        savedJobsCount += savedAlerts.length;
      }
      if (alertRes.directEmails.length > 0) {
        emailsFound += alertRes.directEmails.length;
        const drafted = await draftAndStoreLeads({
          store: this.store,
          user,
          leads: alertRes.directEmails,
        });
        draftsAdded += drafted.added.length;
        duplicatesSkipped += drafted.skippedDuplicates.length;
      }
    }

    return {
      dateKey,
      keywords,
      platformsScanned,
      siteResults,
      emailsFound,
      draftsAdded,
      savedJobsCount,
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

    const batch = await sendOutreachBatch({
      store: this.store,
      user,
      transportFactory: this.transportFactory,
      allowAutoDrafts: true,
      minMatchScore: options.minMatchScore,
      skipDelay: options.skipDelay,
      mxResolver: this.mxResolver,
      fetchFn: this.fetchFn,
      now: this.nowFn(),
    });
    const settings = await this.store.getEmailOutreachSettingsView(user.id, user.email);
    if (settings.followUpEnabled && settings.isConfigured) {
      const fuRes = await runFollowUpBatch({
        store: this.store,
        user,
        transportFactory: this.transportFactory,
        skipDelay: options.skipDelay,
        fetchFn: this.fetchFn,
        now: this.nowFn(),
      }).catch((err) => {
        console.error(`[ApplyPilot follow-up] user=${user.id} error:`, err);
        return null;
      });
      if (fuRes) {
        batch.followUpsSent = fuRes.sent;
        batch.followUpsFailed = fuRes.failed;
      }
    }
    return batch;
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

  private startLeaseRenewal(leaseKey: string): () => void {
    const timer = setInterval(() => {
      void this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900).catch(() => undefined);
    }, 60_000);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  async startRunInBackground(
    user: AuthUser,
    action: 'scan' | 'apply' | 'full',
    options: { skipDelay?: boolean; onlySites?: PlatformName[] } = {},
  ): Promise<{ busy: boolean; started: boolean }> {
    if (this.inFlightUsers.has(user.id)) {
      return { busy: true, started: false };
    }
    const leaseKey = `user:${user.id}`;
    const leased = await this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900);
    if (!leased) {
      return { busy: true, started: false };
    }
    this.inFlightUsers.add(user.id);
    await this.store
      .saveEmailOutreachSettings(
        user.id,
        {
          automationPhase: action === 'apply' ? 'applying' : 'scanning',
          automationStatusMessage:
            action === 'apply'
              ? 'Sending approved email applications in the background...'
              : action === 'scan'
                ? 'Scanning enabled job sites in the background...'
                : 'Running scan & apply in the background...',
        },
        user.email,
      )
      .catch(() => undefined);

    const stopRenew = this.startLeaseRenewal(leaseKey);
    const task = (
      action === 'scan'
        ? this.runScanPhase(user, {
            triggerType: 'manual_scan',
            onlySites: options.onlySites,
            _alreadyLeased: true,
          })
        : action === 'apply'
          ? this.runApplyPhase(user, {
              triggerType: 'manual_apply',
              skipDelay: options.skipDelay,
              _alreadyLeased: true,
            })
          : this.runFullCycleNow(user, { skipDelay: options.skipDelay, _alreadyLeased: true })
    )
      .catch(async (err) => {
        const msg = err instanceof Error ? err.message.slice(0, 240) : 'Unexpected run failure.';
        console.error(`[ApplyPilot background run] user=${user.id} action=${action} error:`, err);
        await this.store
          .saveEmailOutreachSettings(
            user.id,
            {
              automationPhase: 'paused',
              automationStatusMessage: `Run stopped: ${msg}`,
            },
            user.email,
          )
          .catch(() => undefined);
      })
      .finally(async () => {
        stopRenew();
        this.inFlightUsers.delete(user.id);
        await this.store.releaseSchedulerLease(leaseKey, this.instanceId).catch(() => undefined);
        this.searchWaitingSites(user);
      });
    void task;
    return { busy: false, started: true };
  }

  async runScanPhase(
    user: AuthUser,
    options: {
      triggerType?: AutomationTriggerType;
      dateKey?: string;
      onlySites?: PlatformName[];
      _alreadyLeased?: boolean;
    } = {},
  ): Promise<{ busy?: boolean; report: AutomationRunReport | null }> {
    const leaseKey = `user:${user.id}`;
    let stopRenew: (() => void) | null = null;
    if (!options._alreadyLeased) {
      if (this.inFlightUsers.has(user.id)) {
        return { busy: true, report: null };
      }
      const leased = await this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900);
      if (!leased) {
        return { busy: true, report: null };
      }
      this.inFlightUsers.add(user.id);
      stopRenew = this.startLeaseRenewal(leaseKey);
    }
    const startedAt = this.nowFn().toISOString();

    try {
      const settings = await this.store.getEmailOutreachSettingsView(user.id, user.email);
      const local = getLocalDateParts(this.nowFn(), settings.automationTimezone);
      const dateKey = options.dateKey ?? local.dateKey;
      const scanRes = await this.runScanInternal(user, settings, dateKey, options.onlySites);
      const finishedAt = this.nowFn().toISOString();
      const paused =
        scanRes.gateNotes.length > 0 &&
        scanRes.emailsFound === 0 &&
        scanRes.phoneLeadsAdded.length === 0 &&
        scanRes.savedJobsCount === 0;
      const phase: AutomationRunReport['phase'] = paused ? 'paused' : 'completed';

      const payload = buildAutomationRunReportPayload({
        runDate: dateKey,
        triggerType: options.triggerType ?? 'manual_scan',
        phase,
        startedAt,
        finishedAt,
        scanKeywords: scanRes.keywords,
        platformsScanned: scanRes.platformsScanned,
        siteResults: scanRes.siteResults,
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
      return { report };
    } finally {
      stopRenew?.();
      if (!options._alreadyLeased) {
        this.inFlightUsers.delete(user.id);
        await this.store.releaseSchedulerLease(leaseKey, this.instanceId).catch(() => undefined);
        this.searchWaitingSites(user);
      }
    }
  }

  async runApplyPhase(
    user: AuthUser,
    options: {
      triggerType?: AutomationTriggerType;
      dateKey?: string;
      skipDelay?: boolean;
      _alreadyLeased?: boolean;
    } = {},
  ): Promise<{ busy?: boolean; report: AutomationRunReport | null }> {
    const leaseKey = `user:${user.id}`;
    let stopRenew: (() => void) | null = null;
    if (!options._alreadyLeased) {
      if (this.inFlightUsers.has(user.id)) {
        return { busy: true, report: null };
      }
      const leased = await this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900);
      if (!leased) {
        return { busy: true, report: null };
      }
      this.inFlightUsers.add(user.id);
      stopRenew = this.startLeaseRenewal(leaseKey);
    }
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
      return { report };
    } finally {
      stopRenew?.();
      if (!options._alreadyLeased) {
        this.inFlightUsers.delete(user.id);
        await this.store.releaseSchedulerLease(leaseKey, this.instanceId).catch(() => undefined);
        this.searchWaitingSites(user);
      }
    }
  }

  async runFullCycleNow(
    user: AuthUser,
    options: { skipDelay?: boolean; _alreadyLeased?: boolean } = {},
  ): Promise<{ busy?: boolean; report: AutomationRunReport | null }> {
    const leaseKey = `user:${user.id}`;
    let stopRenew: (() => void) | null = null;
    if (!options._alreadyLeased) {
      if (this.inFlightUsers.has(user.id)) {
        return { busy: true, report: null };
      }
      const leased = await this.store.acquireSchedulerLease(leaseKey, this.instanceId, 900);
      if (!leased) {
        return { busy: true, report: null };
      }
      this.inFlightUsers.add(user.id);
      stopRenew = this.startLeaseRenewal(leaseKey);
    }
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
      const scanFailed =
        scanRes.gateNotes.length > 0 &&
        scanRes.emailsFound === 0 &&
        scanRes.phoneLeadsAdded.length === 0 &&
        scanRes.savedJobsCount === 0 &&
        batch.sent === 0;
      const phase: AutomationRunReport['phase'] = batch.error || scanFailed ? 'paused' : 'completed';

      const payload = buildAutomationRunReportPayload({
        runDate: dateKey,
        triggerType: 'manual_full',
        phase,
        startedAt,
        finishedAt,
        scanKeywords: scanRes.keywords,
        platformsScanned: scanRes.platformsScanned,
        siteResults: scanRes.siteResults,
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
      return { report };
    } finally {
      stopRenew?.();
      if (!options._alreadyLeased) {
        this.inFlightUsers.delete(user.id);
        await this.store.releaseSchedulerLease(leaseKey, this.instanceId).catch(() => undefined);
        this.searchWaitingSites(user);
      }
    }
  }
}
