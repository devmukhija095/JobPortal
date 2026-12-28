import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import type { MailTransportFactory, OutreachMailMessage } from '../services/email-outreach.service.js';
import { buildAutomationRunReportPayload, sendOutreachBatch } from '../services/outreach-runner.js';

function createMockTransport() {
  const sent: OutreachMailMessage[] = [];
  let seq = 0;
  const factory: MailTransportFactory = () => ({
    async verify() {
      return true;
    },
    async sendMail(msg) {
      seq++;
      sent.push(msg);
      return { messageId: `<s1-${seq}@applypilot.test>` };
    },
    close() {},
  });
  return { sent, factory };
}

test('Step 1: review-first sends ONLY approved emails via Run and apply, never drafts or failed', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step1-review-'));
  const mail = createMockTransport();
  const { app, agent, store } = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: mail.factory,
    mxResolver: async () => [{ exchange: 'mx.valid.local', priority: 10 }],
    enableScheduler: false,
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'step1-review@example.com', password: 'Password123!' },
    });
    const token = signup.json().user.accessToken as string;
    const headers = { authorization: `Bearer ${token}` };

    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers,
      payload: {
        fullName: 'Tester',
        email: 'step1-review@example.com',
        location: 'Pune',
        country: 'India',
        yearsExperience: 2,
        preferredRoles: ['Software Developer', 'Dev'],
        preferredLocations: ['Pune', 'Remote'],
        skills: ['React', 'TypeScript', 'Node.js'],
      },
    });

    await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'me@gmail.com',
        smtpPass: 'app-pass',
        fromEmail: 'me@gmail.com',
        fromName: 'Tester',
        sendMode: 'review',
        dailyLimit: 10,
        minDelaySeconds: 0,
      },
    });

    // Seed 1 approved, 2 drafts, and 1 previously failed email
    const approvedRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'approved@ok.io', company: 'OkCo', role: 'Software Developer', location: 'Pune', approveNow: true },
    });
    const draft1Res = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'draft1@wait.io', company: 'Wait1', role: 'Software Developer', location: 'Pune', approveNow: false },
    });
    const draft2Res = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'draft2@wait.io', company: 'Wait2', role: 'Software Developer', location: 'Pune', approveNow: false },
    });
    const failedRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'failed@retry.io', company: 'FailCo', role: 'Software Developer', location: 'Pune', approveNow: false },
    });
    const user = (await store.verifyToken(token))!;
    await store.updateEmailOutreachItem(user.id, failedRes.json().item.id, {
      status: 'failed',
      errorMessage: 'Temporary SMTP error',
    });

    agent.scanOutreachEmails = async () => ({
      url: 'https://www.linkedin.com/feed/',
      gate: 'none',
      gateReason: '',
      leads: [],
      phoneLeads: [],
    });

    // Dashboard KPIs expose exact approved vs draft counts
    const dashBefore = await app.inject({ method: 'GET', url: '/api/dashboard/summary', headers });
    assert.equal(dashBefore.statusCode, 200);
    assert.equal(dashBefore.json().kpis.emailApproved, 1);
    assert.equal(dashBefore.json().kpis.emailDraft, 2);
    assert.equal(dashBefore.json().automation.sendMode, 'review');

    // Run and apply must send ONLY approved@ok.io
    const runRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'full', skipDelay: true },
    });
    assert.equal(runRes.statusCode, 200);
    assert.equal(mail.sent.length, 1, `Expected only 1 sent email, got ${mail.sent.map((m) => m.to).join(', ')}`);
    assert.equal(mail.sent[0]!.to, 'approved@ok.io');

    const report = runRes.json().report;
    assert.match(report.summary, /2 waiting for your approval/i, `Got summary: ${report.summary}`);

    const afterItems = await store.listEmailOutreachItems(user.id);
    const byId = new Map(afterItems.map((i) => [i.id, i]));
    assert.equal(byId.get(approvedRes.json().item.id)?.status, 'sent');
    assert.equal(byId.get(draft1Res.json().item.id)?.status, 'draft');
    assert.equal(byId.get(draft2Res.json().item.id)?.status, 'draft');
    assert.equal(byId.get(failedRes.json().item.id)?.status, 'failed');

    // Direct batch send without itemIds or force option must also leave drafts alone
    const directRes = await sendOutreachBatch({
      store,
      user,
      transportFactory: mail.factory,
      allowAutoDrafts: true,
      skipDelay: true,
      mxResolver: async () => [{ exchange: 'mx.valid.local', priority: 10 }],
    });
    assert.equal(directRes.sent, 0);
    assert.equal(directRes.awaitingApproval, 2);
    assert.equal(mail.sent.length, 1);

    // Report helper includes waiting-for-approval wording
    const builtReport = buildAutomationRunReportPayload({
      runDate: '2026-12-28',
      triggerType: 'manual_apply',
      phase: 'completed',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      scanKeywords: [],
      platformsScanned: [],
      emailsFound: 0,
      draftsAdded: 0,
      phoneLeads: [],
      duplicatesSkipped: 0,
      batch: directRes,
      gateNotes: [],
    });
    assert.match(builtReport.summary, /2 waiting for your approval/i);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Step 1: auto mode sends approved + drafts up to daily limit, never failed items', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step1-auto-'));
  const mail = createMockTransport();
  const { app, agent, store } = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: mail.factory,
    mxResolver: async () => [{ exchange: 'mx.valid.local', priority: 10 }],
    enableScheduler: false,
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'step1-auto@example.com', password: 'Password123!' },
    });
    const token = signup.json().user.accessToken as string;
    const headers = { authorization: `Bearer ${token}` };

    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers,
      payload: {
        fullName: 'Tester',
        email: 'step1-auto@example.com',
        location: 'Pune',
        country: 'India',
        yearsExperience: 2,
        preferredRoles: ['Software Developer', 'Dev'],
        preferredLocations: ['Pune', 'Remote'],
        skills: ['React', 'TypeScript', 'Node.js'],
      },
    });

    await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'me@gmail.com',
        smtpPass: 'app-pass',
        fromEmail: 'me@gmail.com',
        fromName: 'Tester',
        sendMode: 'auto',
        dailyLimit: 3,
        minDelaySeconds: 0,
      },
    });

    await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'a@ok.io', company: 'A', role: 'Software Developer', location: 'Pune', approveNow: true },
    });
    await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'd1@ok.io', company: 'D1', role: 'Software Developer', location: 'Pune', approveNow: false },
    });
    await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'd2@ok.io', company: 'D2', role: 'Software Developer', location: 'Pune', approveNow: false },
    });
    const failedRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'f@nope.io', company: 'F', role: 'Software Developer', location: 'Pune', approveNow: false },
    });
    const user = (await store.verifyToken(token))!;
    await store.updateEmailOutreachItem(user.id, failedRes.json().item.id, {
      status: 'failed',
      errorMessage: 'Previous failure',
    });

    agent.scanOutreachEmails = async () => ({
      url: 'https://www.linkedin.com/feed/',
      gate: 'none',
      gateReason: '',
      leads: [],
      phoneLeads: [],
    });

    const runRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'full', skipDelay: true },
    });
    assert.equal(runRes.statusCode, 200);
    const recipients = mail.sent.map((m) => m.to).sort();
    assert.deepEqual(recipients, ['a@ok.io', 'd1@ok.io', 'd2@ok.io']);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

async function setUpSender(name: string, sendMode: 'review' | 'auto') {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), `applypilot-step1-${name}-`));
  const mail = createMockTransport();
  const built = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: mail.factory,
    mxResolver: async () => [{ exchange: 'mx.valid.local', priority: 10 }],
    enableScheduler: false,
  });
  const { app, store, agent } = built;
  const signup = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email: `step1-${name}@example.com`, password: 'Password123!' },
  });
  const token = signup.json().user.accessToken as string;
  const headers = { authorization: `Bearer ${token}` };
  await app.inject({
    method: 'PUT',
    url: '/api/profile',
    headers,
    payload: {
      fullName: 'Tester',
      email: `step1-${name}@example.com`,
      location: 'Pune',
      country: 'India',
      yearsExperience: 0,
      preferredRoles: ['Frontend Developer'],
      preferredLocations: ['Pune'],
      skills: ['React', 'JavaScript'],
    },
  });
  await app.inject({
    method: 'PUT',
    url: '/api/outreach/settings',
    headers,
    payload: {
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: 'me@gmail.com',
      smtpPass: 'app-pass',
      fromEmail: 'me@gmail.com',
      fromName: 'Tester',
      sendMode,
      dailyLimit: 20,
      minDelaySeconds: 0,
      minExpectedInrLpa: 6,
    },
  });
  const user = (await store.verifyToken(token))!;
  const add = async (
    recipientEmail: string,
    role: string,
    location: string,
    approveNow: boolean,
    notes = '',
  ): Promise<string> => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail, company: recipientEmail, role, location, approveNow, sourceSnippet: notes },
    });
    assert.ok(res.statusCode < 300, res.body);
    return res.json().item.id as string;
  };
  const close = async () => {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  };
  return { app, store, agent, mail, headers, user, add, close };
}

for (const way of ['Send Approved button', 'Run and apply'] as const) {
  test(`Step 1: every approved email is sent by "${way}", even without a location, role or good match`, async () => {
    const s = await setUpSender(way === 'Run and apply' ? 'run' : 'button', 'review');
    try {
      s.agent.scanOutreachEmails = async () => ({
        url: '',
        gate: 'none',
        gateReason: '',
        leads: [],
        phoneLeads: [],
      });
      s.agent.searchPlatformJobsForScan = async () => ({
        url: '',
        blocked: 'no_jobs',
        message: '',
        droppedCount: 0,
        jobs: [],
        leads: [],
        phoneLeads: [],
      });
      await s.add('no-location@a.io', 'Frontend Developer', '', true);
      await s.add('no-role@b.io', '', 'Pune', true);
      await s.add('other-field@c.io', 'Web Designer', 'Pune', true);
      await s.add('senior@d.io', 'Senior Frontend Developer', 'Berlin, Germany', true);
      const draftId = await s.add('draft@e.io', 'Frontend Developer', 'Pune', false);

      const res =
        way === 'Run and apply'
          ? await s.app.inject({
              method: 'POST',
              url: '/api/automation/run',
              headers: s.headers,
              payload: { action: 'full', skipDelay: true },
            })
          : await s.app.inject({
              method: 'POST',
              url: '/api/outreach/send',
              headers: s.headers,
              payload: { skipDelay: true },
            });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(s.mail.sent.map((m) => m.to).sort(), [
        'no-location@a.io',
        'no-role@b.io',
        'other-field@c.io',
        'senior@d.io',
      ]);
      const items = await s.store.listEmailOutreachItems(s.user.id);
      assert.equal(items.find((i) => i.id === draftId)?.status, 'draft');
    } finally {
      await s.close();
    }
  });
}

test('Step 1: "send for me" sends only drafts that fit; unsure ones wait and are counted', async () => {
  const s = await setUpSender('auto-fit', 'auto');
  try {
    await s.add('fits@a.io', 'Frontend Developer', 'Pune', false);
    const unsure = await s.add('unsure@b.io', 'Frontend Developer', '', false);
    const wrong = await s.add('wrong@c.io', 'Senior Java Developer', 'Berlin, Germany', false);
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/outreach/send',
      headers: s.headers,
      payload: { allowAutoDrafts: true, skipDelay: true },
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(s.mail.sent.map((m) => m.to), ['fits@a.io']);
    assert.equal(res.json().awaitingApproval, 1);
    const byId = new Map((await s.store.listEmailOutreachItems(s.user.id)).map((i) => [i.id, i.status]));
    assert.equal(byId.get(unsure), 'draft');
    assert.equal(byId.get(wrong), 'skipped');
  } finally {
    await s.close();
  }
});

test('Step 1: automatic sending right after a scan also checks that the job fits', async () => {
  const s = await setUpSender('scan-send', 'auto');
  try {
    const lead = (recipientEmail: string, role: string, location: string) => ({
      recipientEmail,
      recipientName: '',
      company: recipientEmail,
      role,
      location,
      contactPhone: '',
      sourceUrl: '',
      sourceSnippet: role,
      sourceType: 'linkedin_post' as const,
      platform: 'linkedin' as const,
    });
    s.agent.scanOutreachEmails = async () => ({
      url: '',
      gate: 'none',
      gateReason: '',
      leads: [
        lead('fits@a.io', 'Frontend Developer', 'Pune'),
        lead('senior@b.io', 'Senior Java Architect', 'Berlin, Germany'),
        lead('unsure@c.io', 'Frontend Developer', ''),
      ],
      phoneLeads: [],
    });
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/outreach/scan',
      headers: s.headers,
      payload: { platform: 'linkedin', mode: 'linkedin_posts', query: 'Frontend', autoSend: true },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(s.mail.sent.map((m) => m.to), ['fits@a.io']);
  } finally {
    await s.close();
  }
});
