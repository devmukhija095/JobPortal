import type { Page, Route } from 'playwright';
import type { PlatformName } from '../types.js';
import { detectPortalGate } from './captcha-detector.js';
import {
  extractLeadsAndPhoneLeadsFromPosts,
  type ExtractedOutreachLead,
  type ExtractedPhoneLead,
} from './email-outreach.service.js';
import { checkFoundJob, type JobFitOptions, type RawSearchJob } from './job-search.service.js';

const DESCRIPTION_SELECTORS =
  '[class*="job-desc" i], [class*="jobdesc" i], [id*="job-desc" i], [id*="jobdesc" i], [class*="description" i], [itemprop="description"]';

/** Reads only what a visitor can see. Site menus and footers are left out. */
async function readVisibleJobText(page: Page): Promise<{ text: string; mailto: string[] }> {
  return page.evaluate((selectors) => {
    for (const el of Array.from(document.querySelectorAll('header, nav, footer, aside'))) {
      (el as HTMLElement).style.display = 'none';
    }
    // The job description first, then the main part of the page, then the whole page.
    // (No named helper functions in here: the page does not know the helpers the build adds for them.)
    let chosen: HTMLElement = document.body;
    for (const [selector, least] of [[selectors, 80], ['main, article, [role="main"]', 1]] as const) {
      let best: HTMLElement | null = null;
      for (const el of Array.from(document.querySelectorAll(selector)) as HTMLElement[]) {
        if ((el.innerText || '').trim().length > (best?.innerText || '').trim().length) best = el;
      }
      if (best && (best.innerText || '').trim().length >= least) {
        chosen = best;
        break;
      }
    }
    const mailto = (Array.from(chosen.querySelectorAll('a[href^="mailto:" i]')) as HTMLAnchorElement[])
      .filter((a) => a.getClientRects().length > 0)
      .map((a) => a.href);
    return { text: (chosen?.innerText || '').trim().slice(0, 12_000), mailto };
  }, DESCRIPTION_SELECTORS);
}

/**
 * Opens the pages of the best found jobs, one after another, to
 * 1. check the full text (the list shows only a few words), and
 * 2. save a contact that the job itself shows for applying.
 * It never presses anything, never goes past a sign-in, and stops at the first human check.
 */
export async function readJobPages(
  params: {
    page: Page;
    platform: PlatformName;
    /** Only pages of this site are opened. */
    siteDomain: string;
    jobs: RawSearchJob[];
    excludeEmails?: string[];
    maxPages?: number;
    pageTimeoutMs?: number;
    totalTimeoutMs?: number;
    isAllowedUrl?: (url: string) => boolean;
  } & Partial<JobFitOptions>,
): Promise<{
  jobs: RawSearchJob[];
  leads: ExtractedOutreachLead[];
  phoneLeads: ExtractedPhoneLead[];
  humanCheck: { url: string; reason: string } | null;
}> {
  const { page } = params;
  const pageTimeout = params.pageTimeoutMs ?? 12_000;
  const stopAt = Date.now() + (params.totalTimeoutMs ?? 60_000);
  const isSiteHost = (host: string) => host === params.siteDomain || host.endsWith(`.${params.siteDomain}`);
  const isAllowed =
    params.isAllowedUrl ??
    ((url: string) => {
      try {
        const u = new URL(url);
        return /^https?:$/.test(u.protocol) && isSiteHost(u.hostname.toLowerCase());
      } catch {
        return false;
      }
    });

  const skipHeavyFiles = (route: Route) =>
    ['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue();
  await page.route('**/*', skipHeavyFiles).catch(() => undefined);

  const order = [...params.jobs].sort(
    (a, b) => Number(b.fitVerdict === 'fits') - Number(a.fitVerdict === 'fits'),
  );
  const kept = new Set(params.jobs);
  const texts = new Map<RawSearchJob, { text: string; mailto: string[] }>();
  let humanCheck: { url: string; reason: string } | null = null;

  for (const job of order.slice(0, params.maxPages ?? 8)) {
    if (Date.now() >= stopAt || page.isClosed()) break;
    if (!isAllowed(job.jobUrl)) continue;
    try {
      await page.goto(job.jobUrl, { waitUntil: 'domcontentloaded', timeout: pageTimeout });
      let read = { text: '', mailto: [] as string[] };
      for (const until = Date.now() + 3_000; ; ) {
        read = await readVisibleJobText(page);
        if (read.text.length >= 200 || Date.now() >= until) break;
        await page.waitForTimeout(300);
      }
      const gate = await detectPortalGate(page);
      if (gate.kind === 'captcha') {
        humanCheck = { url: job.jobUrl, reason: gate.reason };
        break;
      }
      if (gate.kind === 'login') break;
      if (read.text.length < 60) continue;

      if (params.profile) {
        const full = { ...job, snippet: read.text };
        if (!checkFoundJob(full, { ...params, profile: params.profile })) {
          kept.delete(job);
          continue;
        }
        job.fitVerdict = full.fitVerdict;
        job.fitReason = full.fitReason;
      }
      job.snippet = read.text.replace(/\s+/g, ' ').slice(0, 1500);
      texts.set(job, read);
    } catch {
      // A slow or broken page: what the list showed is kept.
    }
  }
  await page.unroute('**/*', skipHeavyFiles).catch(() => undefined);

  const jobs = params.jobs.filter((j) => kept.has(j));
  const leads = new Map<string, ExtractedOutreachLead>();
  const phoneLeads = new Map<string, ExtractedPhoneLead>();
  for (const job of jobs) {
    const read = texts.get(job);
    const found = extractLeadsAndPhoneLeadsFromPosts({
      posts: [
        {
          text: [job.title, job.company, job.location, job.recruiterContact ?? '', read?.text ?? job.snippet ?? '']
            .filter(Boolean)
            .join('\n'),
          url: job.jobUrl,
          mailtoLinks: read?.mailto ?? [],
        },
      ],
      platform: params.platform,
      sourceType: 'page_scan',
      defaultRole: job.title,
      defaultCompany: job.company,
      defaultLocation: job.location,
      excludeEmails: params.excludeEmails,
    });
    for (const lead of found.emailLeads) {
      // The job site's own help address is not a hiring contact.
      if (isSiteHost(lead.recipientEmail.split('@')[1] ?? '')) continue;
      if (!leads.has(lead.recipientEmail)) leads.set(lead.recipientEmail, lead);
    }
    for (const lead of found.phoneLeads) {
      if (!phoneLeads.has(lead.normalizedPhone)) phoneLeads.set(lead.normalizedPhone, lead);
    }
  }
  return { jobs, leads: [...leads.values()], phoneLeads: [...phoneLeads.values()], humanCheck };
}
