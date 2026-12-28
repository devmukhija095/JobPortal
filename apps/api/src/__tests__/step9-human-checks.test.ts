import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { defaultEmailOutreachSettingsView, defaultProfile } from '../services/data-store.helpers.js';
import {
  clearSiteBackoff,
  computeBackoffMs,
  getActiveSiteBackoff,
  listActiveSiteBackoffs,
  recordSiteBackoff,
} from '../services/site-backoff.service.js';

test('Step 9: Indeed is OFF by default and backoff escalates 6 hours -> 24 hours', () => {
  const defaults = defaultEmailOutreachSettingsView('newuser@example.com');
  assert.ok(!defaults.automationPlatforms.includes('indeed'), 'Indeed must be off for new accounts');
  assert.equal(computeBackoffMs(1), 6 * 3600_000);
  assert.equal(computeBackoffMs(2), 24 * 3600_000);
  assert.equal(computeBackoffMs(5), 24 * 3600_000);
});

test('Step 9: Indeed human check never blocks other sites, backs off 6h then 24h, and clears on manual resume or success', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step9-'));
  let nowMs = new Date('2026-12-28T08:00:00.000Z').getTime();
  const { app, store, agent, scheduler } = await buildApp({
    logger: false,
    dataDir,
    now: () => new Date(nowMs),
  });
  try {
    const { user } = await store.signUp('step9@example.com', 'password123');
    assert.ok(user);
    const accessToken = user.accessToken;

    const profile = defaultProfile(user.id, user.email);
    profile.fullName = 'Riya Verma';
    profile.preferredRoles = ['Frontend Developer'];
    profile.skills = ['React', 'TypeScript'];
    profile.yearsExperience = 1;
    profile.location = 'Pune, India';
    profile.country = 'India';
    await store.upsertProfile(user, profile);

    // User explicitly opts into Indeed alongside Naukri
    await store.saveEmailOutreachSettings(
      user.id,
      {
        automationPlatforms: ['indeed', 'naukri'],
        automationKeywords: ['Frontend Developer'],
      },
      user.email,
    );

    const calls: string[] = [];
    let indeedMode: 'captcha' | 'ok' = 'captcha';
    agent.searchPlatformJobsForScan = async (_u, platform) => {
      calls.push(platform);
      if (platform === 'indeed') {
        if (indeedMode === 'captcha') {
          return {
            url: 'https://in.indeed.com/jobs',
            blocked: 'captcha',
            message: 'Indeed asked to prove you are human.',
            droppedCount: 0,
            jobs: [],
            leads: [],
            phoneLeads: [],
          };
        }
        return {
          url: 'https://in.indeed.com/jobs',
          blocked: null,
          message: 'Found 1 matching job(s) on Indeed.',
          droppedCount: 0,
          jobs: [
            {
              title: 'Frontend Developer',
              company: 'OkCo',
              location: 'Pune, India',
              salary: '',
              jobUrl: 'https://in.indeed.com/viewjob?jk=ok123',
              snippet: 'React role in Pune.',
              fitVerdict: 'fits',
              fitReason: 'Matches target role',
            },
          ],
          leads: [],
          phoneLeads: [],
        };
      }
      return {
        url: 'https://www.naukri.com/frontend-developer-jobs',
        blocked: null,
        message: 'Found 1 matching job(s) on Naukri.',
        droppedCount: 0,
        jobs: [
          {
            title: 'Frontend Developer',
            company: 'NaukriCo',
            location: 'Pune, India',
            salary: '',
            jobUrl: 'https://www.naukri.com/job-listings-nc1',
            snippet: 'React role in Pune.',
            fitVerdict: 'fits',
            fitReason: 'Matches target role',
          },
        ],
        leads: [],
        phoneLeads: [],
      };
    };

    // Run 1: Indeed hits human check -> 6h backoff, Naukri STILL succeeds!
    const run1 = await scheduler.runScanPhase(user, { triggerType: 'manual_scan' });
    assert.deepEqual(calls, ['indeed', 'naukri']);
    const b1 = await getActiveSiteBackoff(store, user.id, 'indeed', new Date(nowMs));
    assert.ok(b1, 'Indeed must be in active backoff after captcha');
    assert.equal(b1.hits, 1);
    assert.equal(new Date(b1.expiresAt).getTime(), nowMs + 6 * 3600_000);
    assert.match(run1.report?.gateNotes.join(' ') ?? '', /indeed.*6\s*hour/i);

    const savedAfterRun1 = await store.listJobs(user);
    assert.ok(savedAfterRun1.some((j) => j.company === 'NaukriCo'));

    // Dashboard & platforms API expose the active backoff cleanly
    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/dashboard/summary',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(dashRes.statusCode, 200);
    const dashJson = dashRes.json();
    assert.equal(dashJson.automation.siteBackoffs.length, 1);
    assert.equal(dashJson.automation.siteBackoffs[0].platform, 'indeed');

    const platRes = await app.inject({
      method: 'GET',
      url: '/api/platforms',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(platRes.statusCode, 200);
    const indeedSummary = platRes.json().platforms.find((p: { platform: string }) => p.platform === 'indeed');
    assert.equal(indeedSummary.backoff.platform, 'indeed');

    // Run 2 (1 hour later): Indeed is SKIPPED (not called), Naukri still runs!
    nowMs += 3600_000;
    calls.length = 0;
    const run2 = await scheduler.runScanPhase(user, { triggerType: 'manual_scan' });
    assert.deepEqual(calls, ['naukri']);
    assert.match(run2.report?.gateNotes.join(' ') ?? '', /indeed.*needs you/i);

    // Run 3 (6 hours later -> total 7h): 6h backoff expired; Indeed tried again -> 2nd hit = 24h backoff!
    nowMs += 6 * 3600_000;
    calls.length = 0;
    const run3 = await scheduler.runScanPhase(user, { triggerType: 'manual_scan' });
    assert.deepEqual(calls, ['indeed', 'naukri']);
    const b2 = await getActiveSiteBackoff(store, user.id, 'indeed', new Date(nowMs));
    assert.ok(b2);
    assert.equal(b2.hits, 2);
    assert.equal(new Date(b2.expiresAt).getTime(), nowMs + 24 * 3600_000);
    assert.match(run3.report?.gateNotes.join(' ') ?? '', /indeed.*24\s*hour/i);

    // User clicks clear-backoff after solving check -> active backoff cleared immediately!
    const clearRes = await app.inject({
      method: 'POST',
      url: '/api/platforms/indeed/clear-backoff',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(clearRes.statusCode, 200);
    assert.equal((await listActiveSiteBackoffs(store, user.id, new Date(nowMs))).length, 0);

    // Run 4: Indeed succeeds -> no backoff recorded!
    indeedMode = 'ok';
    calls.length = 0;
    await scheduler.runScanPhase(user, { triggerType: 'manual_scan' });
    assert.deepEqual(calls, ['indeed', 'naukri']);
    assert.equal(await getActiveSiteBackoff(store, user.id, 'indeed', new Date(nowMs)), null);

    // Direct helper check: record -> clear
    const rec = await recordSiteBackoff(store, user.id, 'glassdoor', 'blocked', 'Access denied', new Date(nowMs));
    assert.equal(rec.hits, 1);
    await clearSiteBackoff(store, user.id, 'glassdoor');
    assert.equal(await getActiveSiteBackoff(store, user.id, 'glassdoor', new Date(nowMs)), null);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Step 9: site backoff works in PostgreSQL storage mode via automation_scheduler_locks', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step9-pg-'));
  const rows = new Map<string, { lock_key: string; owner_id: string; expires_at: string }>();
  const pgPool = {
    async query<R extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
      if (/CREATE TABLE|ALTER TABLE|CREATE INDEX|DO \$/i.test(sql)) {
        return { rows: [] as R[], rowCount: 0 };
      }
      if (/SELECT lock_key, owner_id, expires_at FROM public\.automation_scheduler_locks WHERE lock_key = \$1/i.test(sql)) {
        const found = rows.get(String(values[0]));
        return { rows: (found ? [found] : []) as unknown as R[], rowCount: found ? 1 : 0 };
      }
      if (/INSERT INTO public\.automation_scheduler_locks/i.test(sql)) {
        const entry = {
          lock_key: String(values[0]),
          owner_id: String(values[1]),
          expires_at: String(values[2]),
        };
        rows.set(entry.lock_key, entry);
        return { rows: [{ lock_key: entry.lock_key }] as unknown as R[], rowCount: 1 };
      }
      if (/DELETE FROM public\.automation_scheduler_locks WHERE lock_key = \$1/i.test(sql)) {
        rows.delete(String(values[0]));
        return { rows: [] as R[], rowCount: 1 };
      }
      if (/SELECT lock_key, owner_id, expires_at FROM public\.automation_scheduler_locks WHERE lock_key LIKE \$1/i.test(sql)) {
        const prefix = String(values[0]).replace(/%$/, '');
        const matched = Array.from(rows.values()).filter((r) => r.lock_key.startsWith(prefix));
        return { rows: matched as unknown as R[], rowCount: matched.length };
      }
      return { rows: [] as R[], rowCount: 0 };
    },
    async end() {},
  };

  const { app, store } = await buildApp({ logger: false, dataDir, pgPool });
  try {
    const t0 = new Date('2026-12-28T08:00:00.000Z');
    const b1 = await recordSiteBackoff(store, 'pg-user', 'indeed', 'captcha', 'Check required', t0);
    assert.equal(b1.hits, 1);
    const list = await listActiveSiteBackoffs(store, 'pg-user', t0);
    assert.equal(list.length, 1);
    assert.equal(list[0]!.platform, 'indeed');

    const t7h = new Date(t0.getTime() + 7 * 3600_000);
    const b2 = await recordSiteBackoff(store, 'pg-user', 'indeed', 'captcha', 'Check again', t7h);
    assert.equal(b2.hits, 2);
    assert.equal(new Date(b2.expiresAt).getTime(), t7h.getTime() + 24 * 3600_000);

    await clearSiteBackoff(store, 'pg-user', 'indeed');
    assert.equal(await getActiveSiteBackoff(store, 'pg-user', 'indeed', t7h), null);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
