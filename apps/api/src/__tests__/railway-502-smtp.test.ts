import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import {
  formatSmtpErrorMessage,
  getAlternateSmtpEndpoint,
  isSmtpConnectionTimeoutOrBlockError,
  verifySmtpSettings,
  type MailTransportFactory,
} from '../services/email-outreach.service.js';

test('SMTP helpers detect connection timeouts, pick alternate 465/587 port, and explain Railway port blocking', () => {
  const timeoutErr = Object.assign(new Error('Connection timeout'), {
    code: 'ETIMEDOUT',
    command: 'CONN',
  });
  assert.equal(isSmtpConnectionTimeoutOrBlockError(timeoutErr), true);
  assert.equal(isSmtpConnectionTimeoutOrBlockError(new Error('Invalid login: 535 BadCredentials')), false);

  assert.deepEqual(
    getAlternateSmtpEndpoint({ smtpHost: 'smtp.gmail.com', smtpPort: 465, smtpSecure: true }),
    { smtpPort: 587, smtpSecure: false },
  );
  assert.deepEqual(
    getAlternateSmtpEndpoint({ smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpSecure: false }),
    { smtpPort: 465, smtpSecure: true },
  );
  assert.equal(
    getAlternateSmtpEndpoint({ smtpHost: 'smtp.office365.com', smtpPort: 587, smtpSecure: false }),
    null,
  );

  const msg = formatSmtpErrorMessage(timeoutErr, { smtpHost: 'smtp.gmail.com', smtpPort: 465 }, true);
  assert.match(msg, /465/);
  assert.match(msg, /587/);
  assert.match(msg, /Railway/i);
});

test('verifySmtpSettings falls back from port 465 to 587 on connection timeout', async () => {
  const triedPorts: Array<{ port: number; secure: boolean }> = [];
  const transportFactory: MailTransportFactory = (settings) => {
    triedPorts.push({ port: settings.smtpPort, secure: settings.smtpSecure });
    return {
      async verify() {
        if (settings.smtpPort === 465) {
          throw Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT', command: 'CONN' });
        }
        return true;
      },
      async sendMail() {
        return { messageId: '<ok@test>' };
      },
      close() {},
    };
  };

  const res = await verifySmtpSettings(
    {
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: 'dev@gmail.com',
      smtpPass: 'abcd efgh ijkl mnop',
    },
    { transportFactory },
  );

  assert.equal(res.ok, true);
  assert.deepEqual(triedPorts, [
    { port: 465, secure: true },
    { port: 587, secure: false },
  ]);
  assert.match(res.message, /587/);
});

test('POST /api/outreach/send retries on fallback port and fails fast with actionable error when both time out', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-smtp-timeout-'));
  const attempted: Array<{ port: number; to: string }> = [];
  const transportFactory: MailTransportFactory = (settings) => ({
    async verify() {
      return true;
    },
    async sendMail(msg) {
      attempted.push({ port: settings.smtpPort, to: msg.to });
      throw Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT', command: 'CONN' });
    },
    close() {},
  });

  const { app, store } = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: transportFactory,
    mxResolver: async () => [{ exchange: 'mx.gmail.com', priority: 10 }],
  });

  try {
    const { user } = await store.signUp('smtp-fail@example.com', 'password123');
    assert.ok(user);
    const headers = { Authorization: `Bearer ${user.accessToken}` };

    const profile = defaultProfile(user.id, user.email);
    profile.fullName = 'Dev Mukhija';
    profile.preferredRoles = ['Full Stack Developer'];
    profile.skills = ['React', 'Node.js'];
    profile.yearsExperience = 1;
    profile.location = 'Pune, India';
    profile.country = 'India';
    await store.upsertProfile(user, profile);

    await store.saveEmailOutreachSettings(
      user.id,
      {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'dev@gmail.com',
        smtpPass: 'test-app-password',
        fromEmail: 'dev@gmail.com',
        attachResume: false,
        preflightMxEnabled: false,
      },
      user.email,
    );

    const created = await store.createEmailOutreachItems(user.id, [
      {
        platform: 'linkedin',
        sourceType: 'linkedin_post',
        sourceUrl: 'https://linkedin.com/posts/1',
        sourceSnippet: 'Hiring Full Stack Developer',
        recipientEmail: 'recruiter1@example.com',
        recipientName: '',
        company: 'FirstCo',
        role: 'Full Stack Developer',
        location: 'Pune',
        contactPhone: '',
        subject: 'App 1',
        body: 'Hi',
        usedLlm: false,
        matchScore: 89,
        matchReasons: ['Matches role'],
        status: 'approved',
      },
      {
        platform: 'linkedin',
        sourceType: 'linkedin_post',
        sourceUrl: 'https://linkedin.com/posts/2',
        sourceSnippet: 'Hiring Full Stack Developer',
        recipientEmail: 'recruiter2@example.com',
        recipientName: '',
        company: 'SecondCo',
        role: 'Full Stack Developer',
        location: 'Pune',
        contactPhone: '',
        subject: 'App 2',
        body: 'Hi',
        usedLlm: false,
        matchScore: 88,
        matchReasons: ['Matches role'],
        status: 'approved',
      },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/api/outreach/send',
      headers,
      payload: { skipDelay: true },
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.sent, 0);
    assert.equal(body.failed, 1);
    assert.deepEqual(attempted, [
      { port: 465, to: 'recruiter1@example.com' },
      { port: 587, to: 'recruiter1@example.com' },
    ]);

    const first = body.items.find((i: { id: string }) => i.id === created.added[0]!.id);
    const second = body.items.find((i: { id: string }) => i.id === created.added[1]!.id);
    assert.equal(first.status, 'failed');
    assert.match(first.errorMessage, /Railway/i);
    assert.match(first.errorMessage, /465/);
    assert.match(first.errorMessage, /587/);
    // Second item must remain approved (fail-fast: never burn N x 20s into a 502)
    assert.equal(second.status, 'approved');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('POST /api/automation/run with async=true returns 202 immediately and GET /api/automation/run/status reports completion', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-async-run-'));
  const { app, store, agent } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('async-run@example.com', 'password123');
    assert.ok(user);
    const headers = { Authorization: `Bearer ${user.accessToken}` };

    await store.saveEmailOutreachSettings(
      user.id,
      {
        automationPlatforms: ['linkedin'],
        automationKeywords: ['React Developer'],
      },
      user.email,
    );

    let releaseScan!: () => void;
    const scanGate = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });
    agent.scanOutreachEmails = async () => {
      await scanGate;
      return {
        url: 'https://www.linkedin.com/search/results/content/',
        gate: 'none',
        gateReason: '',
        leads: [],
        phoneLeads: [],
      };
    };

    const t0 = Date.now();
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'full', async: true, skipDelay: true },
    });
    const elapsedMs = Date.now() - t0;

    assert.equal(startRes.statusCode, 202);
    assert.ok(elapsedMs < 2000, `Expected immediate 202 response, took ${elapsedMs}ms`);
    assert.equal(startRes.json().isRunningNow, true);

    // Concurrent second run must return 409 immediately
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'full', async: true, skipDelay: true },
    });
    assert.equal(dupRes.statusCode, 409);

    // Status while running
    const midRes = await app.inject({
      method: 'GET',
      url: '/api/automation/run/status',
      headers,
    });
    assert.equal(midRes.statusCode, 200);
    assert.equal(midRes.json().isRunningNow, true);

    // Let background run finish
    releaseScan();
    let finalJson: { isRunningNow: boolean; latestReport: { summary: string } | null } | null = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const poll = await app.inject({
        method: 'GET',
        url: '/api/automation/run/status',
        headers,
      });
      const json = poll.json();
      if (!json.isRunningNow) {
        finalJson = json;
        break;
      }
    }
    assert.ok(finalJson, 'Background run did not complete in time');
    assert.equal(finalJson.isRunningNow, false);
    assert.ok(finalJson.latestReport, 'Expected latestReport once background run finished');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
