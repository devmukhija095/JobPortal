import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import {
  env,
  getChromiumLaunchArgs,
  hasDesktopDisplay,
  resolveChromiumChannels,
} from '../config/env.js';
import type {
  AuthUser,
  PlatformName,
} from '../types.js';
import type { DataStoreService, PortalStorageState } from './data-store.service.js';
import { loadExistingApplications } from './found-jobs.js';
import type { JobFitVerdict } from './job-fit.service.js';
import {
  profileForSearch, executeSharedPortalSearch, type SearchBlockReason } from './job-search.service.js';
import { getPlatformAdapter } from './platform-registry.js';

interface LoginBrowserSession {
  platform: PlatformName;
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

export interface SearchJobsResult {
  blocked: SearchBlockReason;
  message: string;
  droppedCount?: number;
  jobs: Array<{
    platform: PlatformName;
    title: string;
    company: string;
    location: string;
    salary: string;
    recruiterContact: string;
    jobUrl: string;
    externalId: string;
    snippet?: string;
    fitVerdict?: JobFitVerdict;
    fitReason?: string;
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

/**
 * Portal sign-in windows and job search. Applying to jobs is done by BrowserAgentService
 * for both the Agent page and the queue page; the older run engine that lived here is gone.
 */
export class PlaywrightRunnerService {
  private readonly loginSessions = new Map<string, LoginBrowserSession>();

  constructor(private readonly store: DataStoreService) {}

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
    const state = (await context.storageState()) as unknown as PortalStorageState;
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
      const [profile, settings, existingApplications] = await Promise.all([
        this.store.getProfile(user),
        this.store.getEmailOutreachSettingsView(user.id, user.email),
        loadExistingApplications(this.store, user),
      ]);
      const result = await executeSharedPortalSearch({
        page,
        adapter,
        query,
        location,
        maxResults,
        // Typed by the person: checked against what they typed, and no minimum score.
        profile: profileForSearch(profile, query, location),
        existingApplications,
        minMatchScore: 0,
        minExpectedInrLpa: settings.minExpectedInrLpa,
        minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
        maxJobAgeDays: settings.maxJobAgeDays,
      });

      if (!result.blocked || result.blocked === 'no_jobs') {
        await this.saveContextStorageState(context, user, platform).catch(() => undefined);
      }

      return {
        blocked: result.blocked,
        message: result.message,
        droppedCount: result.droppedCount,
        jobs: result.jobs.map((item) => ({
          platform,
          title: item.title,
          company: item.company,
          location: item.location,
          salary: item.salary,
          recruiterContact: item.recruiterContact ?? '',
          jobUrl: item.jobUrl,
          externalId: item.externalId ?? '',
          snippet: item.snippet,
          fitVerdict: item.fitVerdict,
          fitReason: item.fitReason,
        })),
      };
    } finally {
      await browser.close().catch(() => undefined);
    }
  }

  async closeAll(): Promise<void> {
    for (const session of this.loginSessions.values()) {
      await session.browser.close().catch(() => undefined);
    }
    this.loginSessions.clear();
  }
}
