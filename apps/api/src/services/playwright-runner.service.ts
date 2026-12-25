import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import {
  env,
  getChromiumLaunchArgs,
  hasDesktopDisplay,
  resolveChromiumChannels,
} from '../config/env.js';
import type {
  ApplyEvent,
  ApplyRun,
  AuthUser,
  CandidateProfile,
  JobOpening,
  PlatformName,
  RunnerStateSnapshot,
} from '../types.js';
import { hasApplicationConfirmationText } from './browser-agent.service.js';
import { checkManualCaptchaCleared, detectPortalGate } from './captcha-detector.js';
import type { DataStoreService, PortalStorageState } from './data-store.service.js';
import { getPlatformAdapter } from './platform-registry.js';

interface Waiter {
  resolve: (action: 'resume' | 'skip' | 'stop') => void;
}

interface ActiveUserRunner {
  user: AuthUser;
  run: ApplyRun;
  currentJob: JobOpening | null;
  pauseReason: 'captcha' | 'login' | 'review' | null;
  pauseMessage: string | null;
  events: ApplyEvent[];
  browser: Browser | null;
  context: BrowserContext | null;
  page: Page | null;
  waiter: Waiter | null;
  stopRequested: boolean;
  pauseBeforeSubmit: boolean;
  delaySeconds: number;
}

interface LoginBrowserSession {
  platform: PlatformName;
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

export interface SearchJobsResult {
  blocked: 'captcha' | 'login' | null;
  message: string;
  jobs: Array<{
    platform: PlatformName;
    title: string;
    company: string;
    location: string;
    salary: string;
    recruiterContact: string;
    jobUrl: string;
    externalId: string;
  }>;
}

type StorageStateOption = NonNullable<Parameters<Browser['newContext']>[0]>['storageState'];

async function newConfiguredContext(
  browser: Browser,
  storageState?: StorageStateOption,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: null,
    ...(storageState ? { storageState } : {}),
  });
  await context
    .addInitScript('window.__name = window.__name || function(target) { return target; };')
    .catch(() => undefined);
  return context;
}

async function launchVisibleBrowser(): Promise<Browser> {
  const headless = env.PLAYWRIGHT_HEADLESS || !hasDesktopDisplay();
  const launchArgs = getChromiumLaunchArgs(headless ? [] : ['--start-maximized']);
  let lastError: unknown;

  for (const channel of resolveChromiumChannels()) {
    try {
      return await chromium.launch({
        headless,
        channel,
        args: launchArgs,
      });
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to launch Chromium browser');
}

async function fillFirstVisible(page: Page, selectors: string[], value: string): Promise<boolean> {
  if (!value.trim()) return false;
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    const count = await page.locator(sel).count().catch(() => 0);
    if (count === 0) continue;
    const visible = await loc.isVisible().catch(() => false);
    if (!visible) continue;
    const current = await loc.inputValue().catch(() => '');
    if (current.trim().length > 0) return false;
    await loc.fill(value).catch(() => undefined);
    return true;
  }
  return false;
}

async function prefillCandidateFields(
  page: Page,
  profile: CandidateProfile,
  resumeFilePath: string | null,
): Promise<string[]> {
  const filled: string[] = [];
  const nameParts = profile.fullName.trim().split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] ?? '';
  const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';

  if (
    await fillFirstVisible(
      page,
      [
        'input[name*="full_name" i]',
        'input[name*="fullname" i]',
        'input[name="name" i]',
        'input[autocomplete="name"]',
        'input[placeholder*="full name" i]',
        'input[aria-label*="full name" i]',
      ],
      profile.fullName,
    )
  ) {
    filled.push('fullName');
  }

  if (
    firstName &&
    (await fillFirstVisible(
      page,
      [
        '#first_name',
        'input[name*="first_name" i]',
        'input[name*="firstName" i]',
        'input[autocomplete="given-name"]',
        'input[placeholder*="first name" i]',
        'input[aria-label*="first name" i]',
      ],
      firstName,
    ))
  ) {
    filled.push('firstName');
  }

  if (
    lastName &&
    (await fillFirstVisible(
      page,
      [
        '#last_name',
        'input[name*="last_name" i]',
        'input[name*="lastName" i]',
        'input[autocomplete="family-name"]',
        'input[placeholder*="last name" i]',
        'input[aria-label*="last name" i]',
      ],
      lastName,
    ))
  ) {
    filled.push('lastName');
  }

  if (
    await fillFirstVisible(
      page,
      [
        'input[type="email"]',
        'input[name*="email" i]',
        'input[autocomplete="email"]',
        'input[placeholder*="email" i]',
      ],
      profile.email,
    )
  ) {
    filled.push('email');
  }

  if (
    await fillFirstVisible(
      page,
      [
        'input[type="tel"]',
        'input[name*="phone" i]',
        'input[name*="mobile" i]',
        'input[autocomplete="tel"]',
        'input[placeholder*="phone" i]',
        'input[placeholder*="mobile" i]',
      ],
      profile.phone,
    )
  ) {
    filled.push('phone');
  }

  if (
    await fillFirstVisible(
      page,
      [
        'input[name*="city" i]',
        'input[name*="location" i]',
        'input[placeholder*="city" i]',
        'input[placeholder*="location" i]',
      ],
      profile.location,
    )
  ) {
    filled.push('location');
  }

  if (profile.yearsExperience > 0) {
    await fillFirstVisible(
      page,
      [
        'input[name*="experience" i]',
        'input[placeholder*="experience" i]',
        'input[aria-label*="experience" i]',
      ],
      String(profile.yearsExperience),
    ).then((ok) => {
      if (ok) filled.push('experience');
    });
  }

  if (
    await fillFirstVisible(
      page,
      ['input[name*="linkedin" i]', 'input[placeholder*="linkedin" i]'],
      profile.linkedinUrl,
    )
  ) {
    filled.push('linkedinUrl');
  }

  if (
    await fillFirstVisible(
      page,
      ['input[name*="portfolio" i]', 'input[name*="website" i]', 'input[placeholder*="portfolio" i]'],
      profile.portfolioUrl,
    )
  ) {
    filled.push('portfolioUrl');
  }

  if (
    await fillFirstVisible(
      page,
      [
        'textarea[name*="cover" i]',
        'textarea[name*="summary" i]',
        'textarea[placeholder*="cover letter" i]',
      ],
      profile.summary,
    )
  ) {
    filled.push('summary');
  }

  if (resumeFilePath) {
    const fileInput = page.locator('input[type="file"]').first();
    const fileCount = await page.locator('input[type="file"]').count().catch(() => 0);
    if (fileCount > 0) {
      try {
        await fileInput.setInputFiles(resumeFilePath);
        filled.push('resume');
      } catch {
        // File input might be hidden or restricted until a step opens
      }
    }
  }

  return filled;
}

export class PlaywrightRunnerService {
  private readonly emitter = new EventEmitter();
  private readonly activeRuns = new Map<string, ActiveUserRunner>();
  private readonly loginSessions = new Map<string, LoginBrowserSession>();

  constructor(private readonly store: DataStoreService) {
    this.emitter.setMaxListeners(100);
  }

  subscribe(userId: string, listener: (snapshot: RunnerStateSnapshot) => void): () => void {
    const eventKey = `state:${userId}`;
    this.emitter.on(eventKey, listener);
    return () => {
      this.emitter.off(eventKey, listener);
    };
  }

  private emitSnapshot(userId: string): void {
    const snapshot = this.getSnapshot(userId);
    this.emitter.emit(`state:${userId}`, snapshot);
  }

  getSnapshot(userId: string): RunnerStateSnapshot {
    const active = this.activeRuns.get(userId);
    if (!active) {
      return {
        run: null,
        currentJob: null,
        pauseReason: null,
        pauseMessage: null,
        events: [],
      };
    }
    return {
      run: active.run,
      currentJob: active.currentJob,
      pauseReason: active.pauseReason,
      pauseMessage: active.pauseMessage,
      events: [...active.events],
    };
  }

  private async loadStorageStateIfExists(
    user: AuthUser,
    platform: PlatformName,
  ): Promise<StorageStateOption | undefined> {
    const dbState = await this.store.loadPortalSessionState(user, platform);
    if (dbState) return dbState as unknown as StorageStateOption;
    return undefined;
  }

  private async saveContextStorageState(
    context: BrowserContext,
    user: AuthUser,
    platform: PlatformName,
  ): Promise<void> {
    const state = (await context.storageState()) as PortalStorageState;
    await this.store.savePortalSessionState(user, platform, state);
  }

  async openPortalLogin(user: AuthUser, platform: PlatformName): Promise<{ url: string }> {
    const key = `${user.id}:${platform}`;
    const existing = this.loginSessions.get(key);
    if (existing) {
      await existing.page.bringToFront().catch(() => undefined);
      return { url: existing.page.url() };
    }

    const browser = await launchVisibleBrowser();
    const storageState = await this.loadStorageStateIfExists(user, platform);
    const context = await newConfiguredContext(browser, storageState);
    const page = await context.newPage();

    const adapter = getPlatformAdapter(platform);
    const targetUrl = storageState ? adapter.baseUrl : adapter.loginUrl;

    this.loginSessions.set(key, { platform, browser, context, page });
    browser.on('disconnected', () => {
      this.loginSessions.delete(key);
    });

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
    return { url: targetUrl };
  }

  async savePortalLoginSession(user: AuthUser, platform: PlatformName): Promise<boolean> {
    const key = `${user.id}:${platform}`;
    const session = this.loginSessions.get(key);
    if (!session) return false;

    await this.saveContextStorageState(session.context, user, platform);
    await session.browser.close().catch(() => undefined);
    this.loginSessions.delete(key);
    return true;
  }

  async searchPortalJobs(
    user: AuthUser,
    platform: PlatformName,
    params: { query: string; location?: string; maxResults?: number },
  ): Promise<SearchJobsResult> {
    const adapter = getPlatformAdapter(platform);
    if (!adapter.supportsSearch) {
      return {
        blocked: null,
        message: `${adapter.name} does not use a single search directory. Paste company career URLs (Greenhouse, Lever, Ashby, Workday) via Add URL or CSV Import.`,
        jobs: [],
      };
    }

    const query = params.query.trim();
    const location = (params.location ?? '').trim();
    const maxResults = Math.min(Math.max(params.maxResults ?? 15, 1), 30);

    const browser = await launchVisibleBrowser();
    const storageState = await this.loadStorageStateIfExists(user, platform);
    const context = await newConfiguredContext(browser, storageState);
    const page = await context.newPage();

    try {
      const searchUrl = adapter.buildSearchUrl(query, location);

      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForTimeout(2500);

      const gate = await detectPortalGate(page);
      if (gate.kind === 'captcha') {
        return {
          blocked: 'captcha',
          message:
            'CAPTCHA / verification detected on the search page. Complete it manually in the browser or import job URLs via CSV/manual add.',
          jobs: [],
        };
      }
      if (gate.kind === 'login') {
        return {
          blocked: 'login',
          message:
            `Portal requested login before showing results on ${adapter.name}. Click "Open ${adapter.name} Login" first, sign in, and save your session.`,
          jobs: [],
        };
      }

      const extracted = await page.evaluate(
        ({ cfg, limit }) => {
          const items: Array<{
            title: string;
            company: string;
            location: string;
            salary: string;
            recruiterContact: string;
            jobUrl: string;
            externalId: string;
          }> = [];
          const seen = new Set<string>();

          const cardSelector = cfg.cardSelectors.join(', ');
          const cards = cardSelector ? Array.from(document.querySelectorAll(cardSelector)) : [];

          for (const card of cards) {
            if (items.length >= limit) break;
            let link: HTMLAnchorElement | null = null;
            for (const sel of cfg.linkSelectors) {
              const candidate = card.querySelector(sel) as HTMLAnchorElement | null;
              if (candidate?.href) {
                link = candidate;
                break;
              }
            }
            const href = link?.href ?? '';
            if (!href || seen.has(href)) continue;
            seen.add(href);

            let title = '';
            for (const sel of cfg.titleSelectors) {
              const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
              if (txt) {
                title = txt;
                break;
              }
            }
            title = title || link?.textContent?.replace(/\s+/g, ' ').trim() || '';
            if (!title) continue;

            let company = '';
            for (const sel of cfg.companySelectors) {
              const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
              if (txt) {
                company = txt;
                break;
              }
            }

            let loc = '';
            for (const sel of cfg.locationSelectors) {
              const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
              if (txt) {
                loc = txt;
                break;
              }
            }

            let salary = '';
            for (const sel of cfg.salarySelectors) {
              const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
              if (txt) {
                salary = txt;
                break;
              }
            }

            let recruiterContact = '';
            for (const sel of cfg.recruiterSelectors) {
              const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
              if (txt) {
                recruiterContact = txt;
                break;
              }
            }

            const externalId =
              card.getAttribute('data-job-id') ??
              card.getAttribute('data-jk') ??
              card.getAttribute('data-occludable-job-id') ??
              card.getAttribute('data-jobid') ??
              link?.getAttribute('data-jk') ??
              '';

            items.push({
              title,
              company,
              location: loc,
              salary,
              recruiterContact,
              jobUrl: href,
              externalId,
            });
          }

          // Fallback: scan visible anchors matching the platform's job URL pattern
          if (items.length === 0 && cfg.fallbackHrefPattern) {
            const anchors = Array.from(
              document.querySelectorAll(`a[href*="${cfg.fallbackHrefPattern}"]`),
            ) as HTMLAnchorElement[];
            for (const anchor of anchors) {
              if (items.length >= limit) break;
              const href = anchor.href;
              const title = anchor.textContent?.replace(/\s+/g, ' ').trim() ?? '';
              if (!href || !title || title.length < 3 || seen.has(href)) continue;
              seen.add(href);
              items.push({
                title,
                company: '',
                location: '',
                salary: '',
                recruiterContact: '',
                jobUrl: href,
                externalId: '',
              });
            }
          }

          return items;
        },
        { cfg: adapter.extraction, limit: maxResults },
      );

      await this.saveContextStorageState(context, user, platform);

      return {
        blocked: null,
        message:
          extracted.length > 0
            ? `Found ${extracted.length} visible job openings on ${adapter.name}.`
            : `No visible job cards matched on ${adapter.name}. Try signing in via "Open ${adapter.name} Login" first, or paste job URLs / import CSV.`,
        jobs: extracted.map((item) => ({ platform, ...item })),
      };
    } finally {
      await browser.close().catch(() => undefined);
    }
  }

  private async logEvent(
    active: ActiveUserRunner,
    input: {
      jobId?: string | null;
      level: ApplyEvent['level'];
      eventType: string;
      message: string;
    },
  ): Promise<void> {
    const evt = await this.store.addRunEvent(active.user, {
      runId: active.run.id,
      jobId: input.jobId ?? null,
      level: input.level,
      eventType: input.eventType,
      message: input.message,
    });
    active.events.push(evt);
    if (active.events.length > 200) {
      active.events = active.events.slice(-200);
    }
    this.emitSnapshot(active.user.id);
  }

  private waitForUserDecision(active: ActiveUserRunner, page: Page, startUrl: string, watchCaptcha: boolean): Promise<'resume' | 'skip' | 'stop'> {
    return new Promise((resolve) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;

      const finish = (action: 'resume' | 'skip' | 'stop') => {
        if (settled) return;
        settled = true;
        if (timer) clearInterval(timer);
        active.waiter = null;
        resolve(action);
      };

      active.waiter = { resolve: finish };

      if (watchCaptcha) {
        timer = setInterval(async () => {
          if (active.stopRequested) {
            finish('stop');
            return;
          }
          const cleared = await checkManualCaptchaCleared(page, startUrl).catch(() => false);
          if (cleared) {
            finish('resume');
          }
        }, 700);
      }
    });
  }

  async startRun(
    user: AuthUser,
    options: {
      platform: PlatformName;
      jobIds: string[];
      pauseBeforeSubmit?: boolean;
      delaySeconds?: number;
    },
  ): Promise<RunnerStateSnapshot> {
    const existing = this.activeRuns.get(user.id);
    if (existing && ['running', 'waiting_captcha', 'waiting_login', 'waiting_review'].includes(existing.run.status)) {
      throw new Error('An apply run is already active. Stop or finish it first.');
    }

    const allJobs = await this.store.listJobs(user, { platform: options.platform });
    const idSet = new Set(options.jobIds);
    const jobsToRun = allJobs.filter((j) => idSet.has(j.id));
    if (jobsToRun.length === 0) {
      throw new Error('Select at least one job opening to apply.');
    }

    const profile = await this.store.getProfile(user);
    const resumeFilePath = await this.store.getLocalResumeForPlaywright(user);
    const run = await this.store.createRun(user, options.platform, jobsToRun.length);

    const active: ActiveUserRunner = {
      user,
      run,
      currentJob: null,
      pauseReason: null,
      pauseMessage: null,
      events: [],
      browser: null,
      context: null,
      page: null,
      waiter: null,
      stopRequested: false,
      pauseBeforeSubmit: options.pauseBeforeSubmit ?? true,
      delaySeconds: Math.min(Math.max(options.delaySeconds ?? env.DEFAULT_APPLY_DELAY_SECONDS, 2), 120),
    };

    this.activeRuns.set(user.id, active);
    void this.executeRunLoop(active, jobsToRun, profile, resumeFilePath);
    return this.getSnapshot(user.id);
  }

  private async handleGateIfNeeded(
    active: ActiveUserRunner,
    page: Page,
    job: JobOpening,
  ): Promise<'ok' | 'skip' | 'stop'> {
    const gate = await detectPortalGate(page);
    if (gate.kind === 'none') return 'ok';

    if (gate.kind === 'captcha') {
      active.run.status = 'waiting_captcha';
      active.run.captchaPausedCount += 1;
      active.pauseReason = 'captcha';
      active.pauseMessage = `${gate.reason} (${job.title})`;
      await this.store.updateRun(active.user, active.run.id, {
        status: 'waiting_captcha',
        captchaPausedCount: active.run.captchaPausedCount,
      });
      await this.store.updateJob(active.user, job.id, {
        status: 'waiting_captcha',
        notes: gate.reason,
      });
      await this.logEvent(active, {
        jobId: job.id,
        level: 'warn',
        eventType: 'captcha_paused',
        message: `CAPTCHA detected on "${job.title}". Complete it manually in the browser window, then click Resume.`,
      });
      await page.bringToFront().catch(() => undefined);

      const action = await this.waitForUserDecision(active, page, page.url(), true);
      active.pauseReason = null;
      active.pauseMessage = null;
      if (action !== 'resume') return action;

      active.run.status = 'running';
      await this.store.updateRun(active.user, active.run.id, { status: 'running' });
      return 'ok';
    }

    active.run.status = 'waiting_login';
    active.pauseReason = 'login';
    active.pauseMessage = `${gate.reason} (${job.title})`;
    await this.store.updateRun(active.user, active.run.id, { status: 'waiting_login' });
    await this.store.updateJob(active.user, job.id, {
      status: 'waiting_login',
      notes: gate.reason,
    });
    await this.logEvent(active, {
      jobId: job.id,
      level: 'warn',
      eventType: 'login_paused',
      message: `Portal sign-in required for "${job.title}". Sign in inside the browser window, then click Resume.`,
    });
    await page.bringToFront().catch(() => undefined);

    const action = await this.waitForUserDecision(active, page, page.url(), false);
    active.pauseReason = null;
    active.pauseMessage = null;
    if (action !== 'resume') return action;

    if (active.context) {
      await this.saveContextStorageState(active.context, active.user, active.run.platform).catch(
        () => undefined,
      );
    }
    active.run.status = 'running';
    await this.store.updateRun(active.user, active.run.id, { status: 'running' });
    return 'ok';
  }

  private async executeRunLoop(
    active: ActiveUserRunner,
    jobs: JobOpening[],
    profile: CandidateProfile,
    resumeFilePath: string | null,
  ): Promise<void> {
    try {
      await this.logEvent(active, {
        level: 'info',
        eventType: 'run_started',
        message: `Launching visible browser for ${active.run.platform} (${jobs.length} queued job${jobs.length === 1 ? '' : 's'}).`,
      });

      const browser = await launchVisibleBrowser();
      active.browser = browser;
      const storageState = await this.loadStorageStateIfExists(active.user, active.run.platform);
      const context = await newConfiguredContext(browser, storageState);
      active.context = context;
      const page = await context.newPage();
      active.page = page;

      for (const job of jobs) {
        if (active.stopRequested) break;

        active.currentJob = job;
        active.run.currentJobId = job.id;
        await this.store.updateRun(active.user, active.run.id, {
          status: 'running',
          currentJobId: job.id,
        });
        await this.store.updateJob(active.user, job.id, { status: 'applying', notes: '' });
        await this.logEvent(active, {
          jobId: job.id,
          level: 'info',
          eventType: 'job_opening',
          message: `Opening "${job.title}"${job.company ? ` at ${job.company}` : ''}...`,
        });

        try {
          await page.goto(job.jobUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
          await page.waitForTimeout(1500);

          const gate1 = await this.handleGateIfNeeded(active, page, job);
          if (gate1 === 'stop') break;
          if (gate1 === 'skip') {
            await this.store.updateJob(active.user, job.id, {
              status: 'skipped',
              notes: 'Skipped by user during verification pause.',
            });
            active.run.completedJobs += 1;
            continue;
          }

          // Click non-CAPTCHA Apply button if present on the job listing page
          const applySelectors = getPlatformAdapter(active.run.platform).applyButtonSelectors;

          for (const sel of applySelectors) {
            const loc = page.locator(sel).first();
            const exists = (await page.locator(sel).count().catch(() => 0)) > 0;
            if (!exists) continue;
            const visible = await loc.isVisible().catch(() => false);
            if (!visible) continue;
            await loc.click().catch(() => undefined);
            await page.waitForTimeout(1500);
            break;
          }

          const gate2 = await this.handleGateIfNeeded(active, page, job);
          if (gate2 === 'stop') break;
          if (gate2 === 'skip') {
            await this.store.updateJob(active.user, job.id, {
              status: 'skipped',
              notes: 'Skipped by user during verification pause.',
            });
            active.run.completedJobs += 1;
            continue;
          }

          const filledFields = await prefillCandidateFields(page, profile, resumeFilePath);
          if (filledFields.length > 0) {
            await this.logEvent(active, {
              jobId: job.id,
              level: 'info',
              eventType: 'prefilled',
              message: `Pre-filled fields: ${filledFields.join(', ')}.`,
            });
          }

          const gate3 = await this.handleGateIfNeeded(active, page, job);
          if (gate3 === 'stop') break;
          if (gate3 === 'skip') {
            await this.store.updateJob(active.user, job.id, {
              status: 'skipped',
              notes: 'Skipped by user during verification pause.',
            });
            active.run.completedJobs += 1;
            continue;
          }

          if (active.pauseBeforeSubmit) {
            active.run.status = 'waiting_review';
            active.pauseReason = 'review';
            active.pauseMessage = `Review "${job.title}" in the browser, submit your application, then click Confirm & Next.`;
            await this.store.updateRun(active.user, active.run.id, { status: 'waiting_review' });
            await this.store.updateJob(active.user, job.id, {
              status: 'waiting_review',
              notes: 'Waiting for user review & submit confirmation.',
            });
            await this.logEvent(active, {
              jobId: job.id,
              level: 'info',
              eventType: 'waiting_review',
              message: `Paused for review on "${job.title}". Submit in browser and click Resume/Confirm.`,
            });
            await page.bringToFront().catch(() => undefined);

            const action = await this.waitForUserDecision(active, page, page.url(), false);
            active.pauseReason = null;
            active.pauseMessage = null;

            if (action === 'stop') break;
            if (action === 'skip') {
              await this.store.updateJob(active.user, job.id, {
                status: 'skipped',
                notes: 'Skipped after review.',
              });
              active.run.completedJobs += 1;
              continue;
            }
          }

          const pageBodyText = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
          const confirmedApplied = hasApplicationConfirmationText(pageBodyText);
          await this.store.updateJob(active.user, job.id, {
            status: confirmedApplied ? 'applied' : 'needs_confirmation',
            notes: confirmedApplied
              ? filledFields.length > 0
                ? `Applied with confirmation (pre-filled: ${filledFields.join(', ')})`
                : 'Applied with on-page confirmation.'
              : 'Completed step without on-page submission confirmation — please confirm whether applied.',
          });
          if (confirmedApplied) {
            active.run.appliedCount += 1;
          }
          active.run.completedJobs += 1;
          await this.store.updateRun(active.user, active.run.id, {
            status: 'running',
            appliedCount: active.run.appliedCount,
            completedJobs: active.run.completedJobs,
          });
          await this.logEvent(active, {
            jobId: job.id,
            level: confirmedApplied ? 'success' : 'info',
            eventType: confirmedApplied ? 'job_applied' : 'job_needs_confirmation',
            message: confirmedApplied
              ? `Marked "${job.title}" as applied (confirmed on page).`
              : `Marked "${job.title}" as needs confirmation (no on-page confirmation found).`,
          });

          await this.saveContextStorageState(context, active.user, active.run.platform).catch(
            () => undefined,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message.slice(0, 260) : 'Unexpected browser error';
          await this.store.updateJob(active.user, job.id, {
            status: 'failed',
            notes: msg,
          });
          active.run.completedJobs += 1;
          await this.store.updateRun(active.user, active.run.id, {
            completedJobs: active.run.completedJobs,
          });
          await this.logEvent(active, {
            jobId: job.id,
            level: 'error',
            eventType: 'job_failed',
            message: `Error on "${job.title}": ${msg}`,
          });
        }

        if (!active.stopRequested && active.run.completedJobs < active.run.totalJobs) {
          await page.waitForTimeout(active.delaySeconds * 1000).catch(() => undefined);
        }
      }

      const finalStatus = active.stopRequested ? 'stopped' : 'completed';
      active.run.status = finalStatus;
      active.run.currentJobId = null;
      active.run.finishedAt = new Date().toISOString();
      active.currentJob = null;
      active.pauseReason = null;
      active.pauseMessage = null;

      await this.store.updateRun(active.user, active.run.id, {
        status: finalStatus,
        currentJobId: null,
        finishedAt: active.run.finishedAt,
        completedJobs: active.run.completedJobs,
        appliedCount: active.run.appliedCount,
      });
      await this.logEvent(active, {
        level: finalStatus === 'stopped' ? 'warn' : 'success',
        eventType: 'run_finished',
        message: `Run ${finalStatus}. Applied: ${active.run.appliedCount}/${active.run.totalJobs}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to launch browser';
      active.run.status = 'error';
      active.run.finishedAt = new Date().toISOString();
      await this.store.updateRun(active.user, active.run.id, {
        status: 'error',
        finishedAt: active.run.finishedAt,
      });
      await this.logEvent(active, {
        level: 'error',
        eventType: 'run_error',
        message: msg,
      });
    } finally {
      await active.browser?.close().catch(() => undefined);
      active.browser = null;
      active.context = null;
      active.page = null;
      this.emitSnapshot(active.user.id);
    }
  }

  resumeRun(userId: string): boolean {
    const active = this.activeRuns.get(userId);
    if (!active?.waiter) return false;
    active.waiter.resolve('resume');
    return true;
  }

  skipCurrentJob(userId: string): boolean {
    const active = this.activeRuns.get(userId);
    if (!active?.waiter) return false;
    active.waiter.resolve('skip');
    return true;
  }

  async stopRun(userId: string): Promise<boolean> {
    const active = this.activeRuns.get(userId);
    if (!active) return false;
    active.stopRequested = true;
    if (active.waiter) {
      active.waiter.resolve('stop');
    }
    await active.browser?.close().catch(() => undefined);
    return true;
  }

  async closeAll(): Promise<void> {
    for (const userId of this.activeRuns.keys()) {
      await this.stopRun(userId);
    }
    for (const session of this.loginSessions.values()) {
      await session.browser.close().catch(() => undefined);
    }
    this.loginSessions.clear();
  }
}
