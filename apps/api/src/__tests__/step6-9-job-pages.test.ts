import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { buildApp } from '../app.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import { readJobPages } from '../services/job-page-reader.js';
import { executeSharedPortalSearch, type RawSearchJob } from '../services/job-search.service.js';
import { getPlatformAdapter } from '../services/platform-registry.js';
import { getActiveSiteBackoff, recordSiteBackoff } from '../services/site-backoff.service.js';

const PAGES: Record<string, string> = {
  '/email': `<header>help@jobsite.test</header><main><h1>Frontend Developer</h1><div class="job-description">
    We need a React developer in Pune. Send your resume to careers@alphaweb.in or call +91 98765 43210.
    <span style="display:none">hidden@alphaweb.in</span><button>Show contact details</button></div></main>
    <footer>Contact support@jobsite.test</footer>`,
  '/none': `<main><h1>React Developer</h1><p>Nice React job in Pune for freshers. ${'Good team. '.repeat(20)}</p></main>`,
  '/senior': `<main><h1>React Developer</h1><p>${'Good team. '.repeat(40)} Minimum 6 years of experience in React is needed. jobs@senior.in</p></main>`,
  '/check': `<title>Just a moment...</title><h1>Verify you are human</h1><div class="cf-turnstile"></div>
    <iframe src="about:blank" title="Widget containing a Cloudflare security challenge" width="300" height="65"></iframe>`,
};

test('Step 6: public contact details are read from the job page itself, and a human check stops the reading', async () => {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url ?? '');
    if (req.url === '/slow') return; // never answers
    res.setHeader('content-type', 'text/html');
    res.end(PAGES[req.url ?? ''] ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
  try {
    const profile = defaultProfile('u', 'me@example.com');
    profile.preferredRoles = ['React Developer', 'Frontend Developer'];
    profile.skills = ['React'];
    profile.location = 'Pune, India';
    profile.country = 'India';
    const job = (page: string, title = 'React Developer'): RawSearchJob => ({
      title,
      company: 'Alpha Web',
      location: 'Pune, India',
      salary: '',
      jobUrl: `${base}${page}`,
      snippet: 'card text',
      fitVerdict: 'fits',
    });
    const page = await browser.newPage();
    const result = await readJobPages({
      page,
      platform: 'naukri',
      siteDomain: 'jobsite.test',
      jobs: [job('/email', 'Frontend Developer'), job('/slow'), job('/none'), job('/senior'), job('/check'), job('/none?after')],
      profile,
      pageTimeoutMs: 1500,
      isAllowedUrl: () => true,
    });
    assert.deepEqual(result.leads.map((l) => l.recipientEmail), ['careers@alphaweb.in']);
    assert.equal(result.leads[0]!.company, 'Alpha Web');
    assert.equal(result.leads[0]!.role, 'Frontend Developer');
    assert.equal(result.leads[0]!.contactPhone.replace(/\D/g, '').slice(-10), '9876543210');
    assert.ok(!result.jobs.some((j) => j.jobUrl.endsWith('/senior')), 'The full text asks for 6 years');
    assert.ok(result.jobs.some((j) => j.jobUrl.endsWith('/slow')), 'A slow page keeps what the list showed');
    assert.ok(result.jobs.some((j) => j.jobUrl.endsWith('/none?after')), 'Unread jobs are kept too');
    assert.equal(result.humanCheck?.url, `${base}/check`);
    assert.ok(!seen.includes('/none?after'), 'Nothing more is opened after a human check');
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});

test('Step 9: after you finish the human check, that site is searched again by itself', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step9-resume-'));
  const { app, store, agent, scheduler } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('resume@example.com', 'password123');
    assert.ok(user);
    await store.saveEmailOutreachSettings(
      user.id,
      { automationPlatforms: ['indeed', 'naukri'], automationKeywords: ['React Developer'], publicFeedsEnabled: [] },
      user.email,
    );
    const calls: string[] = [];
    let release = () => undefined as void;
    let hold: Promise<void> = Promise.resolve();
    agent.searchPlatformJobsForScan = async (_u, platform) => {
      calls.push(platform);
      await hold;
      return { url: '', blocked: 'no_jobs', message: 'none', droppedCount: 0, jobs: [], leads: [], phoneLeads: [] };
    };
    const headers = { authorization: `Bearer ${user.accessToken}` };
    const saved = await recordSiteBackoff(store, user.id, 'indeed', 'captcha', 'Check: needed', new Date(), 'https://in.indeed.com/jobs?q=a:b');
    assert.equal(saved.url, 'https://in.indeed.com/jobs?q=a:b');
    assert.deepEqual((await getActiveSiteBackoff(store, user.id, 'indeed')), saved);

    const resume = async () =>
      (await app.inject({ method: 'POST', url: '/api/platforms/indeed/resume-search', headers })).json();
    assert.equal((await resume()).resumed, true);
    await scheduler.whenIdle();
    assert.deepEqual(calls, ['indeed'], 'Only the site that waited is searched');
    assert.equal(await getActiveSiteBackoff(store, user.id, 'indeed'), null);

    // While another run is busy, the site is searched right after it.
    calls.length = 0;
    await recordSiteBackoff(store, user.id, 'indeed', 'captcha', 'Check needed');
    hold = new Promise<void>((resolve) => { release = resolve; });
    const run = scheduler.runScanPhase(user, { triggerType: 'manual_scan' });
    while (!calls.includes('naukri')) await new Promise((r) => setTimeout(r, 10));
    assert.equal((await resume()).resumed, true);
    release();
    await run;
    await scheduler.whenIdle();
    assert.deepEqual(calls, ['naukri', 'indeed']);

    // The Continue button on the Agent page does the same.
    calls.length = 0;
    await recordSiteBackoff(store, user.id, 'indeed', 'captcha', 'Check needed');
    await agent.onHumanCheckDone?.(user, 'indeed');
    await scheduler.whenIdle();
    assert.deepEqual(calls, ['indeed']);
    calls.length = 0;
    await agent.onHumanCheckDone?.(user, 'indeed');
    await scheduler.whenIdle();
    assert.deepEqual(calls, [], 'Nothing was waiting, so nothing is searched');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Step 9: a human check that appears late is reported as a human check, not as a changed page', async () => {
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    // Empty at first; the check is drawn only after the page was already looked at once.
    res.end(`<title>Loading</title><body><script>
      let looks = 0;
      const real = Document.prototype.querySelectorAll;
      Document.prototype.querySelectorAll = function (s) {
        if (s === 'a[href]' && ++looks === 1) setTimeout(() => {
          document.title = 'Just a moment...';
          document.body.innerHTML = '<h1>Verify you are human</h1>${'<p>Performing security verification</p>'}';
        }, 0);
        return real.call(this, s);
      };
    </script></body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const adapter = { ...getPlatformAdapter('instahyre'), buildSearchUrl: () => url, buildFallbackSearchUrls: undefined };
    const res = await executeSharedPortalSearch({
      page: await browser.newPage(),
      adapter,
      query: 'React Developer',
      location: '',
      maxResults: 5,
    });
    assert.equal(res.blocked, 'captcha', res.message);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});
