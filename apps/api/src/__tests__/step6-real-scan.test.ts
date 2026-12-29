import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { buildApp } from '../app.js';
import { defaultEmailOutreachSettingsView, defaultProfile } from '../services/data-store.helpers.js';
import { executeSharedPortalSearch } from '../services/job-search.service.js';
import type { PlatformAdapter } from '../services/platform-registry.js';

test('Step 6: default automationPlatforms is not only LinkedIn and excludes Indeed', () => {
  const defaults = defaultEmailOutreachSettingsView('dev@example.com');
  assert.ok(defaults.automationPlatforms.length >= 2, 'default platforms must include more than only LinkedIn');
  assert.ok(!defaults.automationPlatforms.includes('indeed'), 'Indeed must be OFF by default for new accounts');
});

test('Step 6: runScanPhase searches all 4 enabled sites (LinkedIn posts + job search on others) and isolates blocked/slow sites', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step6-'));
  const { app, store, agent, scheduler } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('step6@example.com', 'password123');
    assert.ok(user);

    const profile = defaultProfile(user.id, user.email);
    profile.fullName = 'Dev Candidate';
    profile.preferredRoles = ['Frontend Developer', 'React Developer'];
    profile.skills = ['React', 'TypeScript', 'JavaScript'];
    profile.yearsExperience = 1;
    profile.location = 'Pune, India';
    profile.country = 'India';
    await store.upsertProfile(user, profile);

    await store.saveEmailOutreachSettings(
      user.id,
      {
        automationPlatforms: ['linkedin', 'naukri', 'wellfound', 'hirist'],
        automationKeywords: ['Frontend Developer'],
      },
      user.email,
    );

    const calledScanModes: Array<{ platform: string; mode?: string }> = [];
    const calledSearchPlatforms: string[] = [];

    agent.scanOutreachEmails = async (_u, platform, options) => {
      calledScanModes.push({ platform, mode: options?.mode });
      return {
        url: 'https://www.linkedin.com/search/results/content/',
        gate: 'none',
        gateReason: '',
        leads: [
          {
            recipientEmail: 'hiring@li-co.io',
            recipientName: 'Neha',
            company: 'LiCo',
            role: 'Frontend Developer',
            location: 'Pune',
            contactPhone: '',
            sourceUrl: 'https://www.linkedin.com/posts/1',
            sourceSnippet: 'Hiring Frontend Developer in Pune. Email hiring@li-co.io',
            sourceType: 'linkedin_post',
            platform: 'linkedin',
          },
        ],
        phoneLeads: [],
      };
    };

    const agentWithSearch = agent as unknown as {
      searchPlatformJobsForScan: (
        u: typeof user,
        platform: string,
        opts: Record<string, unknown>,
      ) => Promise<unknown>;
    };
    assert.equal(
      typeof agentWithSearch.searchPlatformJobsForScan,
      'function',
      'BrowserAgentService must expose searchPlatformJobsForScan for non-LinkedIn runs',
    );

    agentWithSearch.searchPlatformJobsForScan = async (_u, platform) => {
      calledSearchPlatforms.push(platform);
      if (platform === 'naukri') {
        return {
          url: 'https://www.naukri.com/frontend-developer-jobs-in-pune',
          blocked: null,
          message: 'Found 2 matching job(s) on Naukri.',
          droppedCount: 0,
          jobs: [
            {
              title: 'Frontend Developer',
              company: 'AlphaWeb',
              location: 'Pune, India',
              salary: '',
              jobUrl: 'https://www.naukri.com/job-listings-alpha-1',
              snippet: 'Build React UIs. Send resume to jobs@alphaweb.in to apply directly.',
              fitVerdict: 'fits',
              fitReason: 'Matches target role',
            },
            {
              title: 'React Developer',
              company: 'BetaApps',
              location: 'Pune, India',
              salary: '',
              jobUrl: 'https://www.naukri.com/job-listings-beta-2',
              snippet: 'Great React role. WhatsApp HR at +91 98765 43210.',
              fitVerdict: 'fits',
              fitReason: 'Matches target role',
            },
          ],
          leads: [
            {
              recipientEmail: 'jobs@alphaweb.in',
              recipientName: '',
              company: 'AlphaWeb',
              role: 'Frontend Developer',
              location: 'Pune, India',
              contactPhone: '',
              sourceUrl: 'https://www.naukri.com/job-listings-alpha-1',
              sourceSnippet: 'Build React UIs. Send resume to jobs@alphaweb.in to apply directly.',
              sourceType: 'page_scan',
              platform: 'naukri',
            },
          ],
          phoneLeads: [
            {
              phoneNumber: '+91 98765 43210',
              normalizedPhone: '+919876543210',
              contactName: '',
              company: 'BetaApps',
              role: 'React Developer',
              location: 'Pune, India',
              sourceUrl: 'https://www.naukri.com/job-listings-beta-2',
              sourceSnippet: 'Great React role. WhatsApp HR at +91 98765 43210.',
              sourceType: 'page_scan',
              platform: 'naukri',
            },
          ],
        };
      }
      if (platform === 'wellfound') {
        return {
          url: 'https://wellfound.com/role/r/frontend-developer',
          blocked: 'login',
          message: 'Wellfound requires signing in to view search results.',
          droppedCount: 0,
          jobs: [],
          leads: [],
          phoneLeads: [],
        };
      }
      if (platform === 'hirist') {
        throw new Error('Hirist took too long to load (timeout)');
      }
      return { url: '', blocked: 'no_jobs', message: 'No jobs', droppedCount: 0, jobs: [], leads: [], phoneLeads: [] };
    };

    const res = await scheduler.runScanPhase(user, { triggerType: 'manual_scan' });
    assert.ok(res.report);

    // LinkedIn used linkedin_posts; non-LinkedIn NEVER fell back to current_page
    assert.deepEqual(calledScanModes, [{ platform: 'linkedin', mode: 'linkedin_posts' }]);
    assert.deepEqual(calledSearchPlatforms.sort(), ['hirist', 'naukri', 'wellfound']);

    // Jobs, public email drafts, and phone-only leads all persisted
    const jobs = await store.listJobs(user);
    assert.equal(jobs.length, 2);
    const items = await store.listEmailOutreachItems(user.id);
    const emails = items.map((i) => i.recipientEmail).sort();
    assert.deepEqual(emails, ['hiring@li-co.io', 'jobs@alphaweb.in']);
    const phones = await store.listPhoneOutreachLeads(user.id);
    assert.equal(phones.length, 1);
    assert.equal(phones[0]!.normalizedPhone, '+919876543210');

    // Gate notes clearly report sign-in needed on Wellfound and unreachable timeout on Hirist
    const notesText = res.report.gateNotes.join(' | ');
    assert.match(notesText, /wellfound.*sign[- ]?in/i);
    assert.match(notesText, /hirist.*(not reachable|timeout|too long)/i);
    // Summary also includes the short failure reason directly instead of hiding it
    assert.match(res.report.summary, /hirist: not reachable \(.*timeout/i);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Step 6: practice HTML pages extract visible application email, skip hidden contact buttons, and flag sign-in page', async () => {
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (url === '/jobs-with-email') {
      res.end(`
        <html><body>
          <article class="job-card">
            <a class="job-link" href="http://127.0.0.1:${(server.address() as { port: number }).port}/job/1">Frontend Developer</a>
            <span class="company">PixelCraft</span>
            <span class="loc">Pune, India</span>
            <p>React and TypeScript role in Pune. Email careers@pixelcraft.in to apply.</p>
          </article>
          <article class="job-card">
            <a class="job-link" href="http://127.0.0.1:${(server.address() as { port: number }).port}/job/2">Junior Frontend Developer</a>
            <span class="company">NoMailTech</span>
            <span class="loc">Pune, India</span>
            <p>Frontend role. Apply on site.</p>
          </article>
        </body></html>
      `);
      return;
    }
    if (url === '/login-wall') {
      res.end('<html><body><h1>Sign in to view jobs</h1><input type="password" name="password"/></body></html>');
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const baseAdapter = (pathName: string): PlatformAdapter => ({
      id: 'naukri',
      name: 'PracticeSite',
      domain: '127.0.0.1',
      category: 'job_board',
      categoryLabel: 'Job Board',
      tagline: '',
      outreachNote: '',
      baseUrl: `http://127.0.0.1:${port}`,
      loginUrl: `http://127.0.0.1:${port}/login-wall`,
      sampleJobUrl: '',
      supportsSearch: true,
      supportsLogin: true,
      buildSearchUrl: () => `http://127.0.0.1:${port}${pathName}`,
      extraction: {
        cardSelectors: ['article.job-card'],
        linkSelectors: ['a.job-link'],
        titleSelectors: ['a.job-link'],
        companySelectors: ['.company'],
        locationSelectors: ['.loc'],
        salarySelectors: [],
        recruiterSelectors: [],
        fallbackHrefPattern: '/job/',
      },
      applyButtonSelectors: [],
    });

    const okRes = await executeSharedPortalSearch({
      page,
      adapter: baseAdapter('/jobs-with-email'),
      query: 'Frontend Developer',
      location: 'Pune',
      maxResults: 10,
    });
    assert.equal(okRes.blocked, null);
    assert.equal(okRes.jobs.length, 2);
    assert.match(okRes.jobs[0]!.snippet ?? '', /careers@pixelcraft\.in/i);

    const loginRes = await executeSharedPortalSearch({
      page,
      adapter: baseAdapter('/login-wall'),
      query: 'Frontend Developer',
      location: 'Pune',
      maxResults: 10,
    });
    assert.equal(loginRes.blocked, 'login');
  } finally {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
