import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import { buildMorningDigestEmail } from '../services/digest-alert.service.js';
import { renderOutreachTemplate, type MailTransportFactory, type OutreachMailMessage } from '../services/email-outreach.service.js';
import {
  classifyIncomingMessage,
  inferImapFromSmtpHost,
  type ImapClientFactory,
  type ImapFetchedMessage,
} from '../services/imap-sync.service.js';
import { computeJobMatchScore, orderTailoredSkills } from '../services/match-score.service.js';
import type { EmailOutreachItem } from '../types.js';

test('computeJobMatchScore and orderTailoredSkills score whole tokens and prioritize matched skills', () => {
  const profile = {
    ...defaultProfile('u1', 'dev@example.com'),
    fullName: 'Dev Kumar',
    headline: 'Senior Full Stack Engineer',
    location: 'Bengaluru',
    preferredRoles: ['Full Stack Engineer', 'React Developer'],
    preferredLocations: ['Bengaluru', 'Remote'],
    skills: ['Java', 'Docker', 'TypeScript', 'React', 'Node.js', 'Go'],
  };

  const strong = computeJobMatchScore({
    profile,
    role: 'Senior Full Stack Engineer',
    company: 'Acme',
    location: 'Remote',
    snippet: 'We build great products with React, TypeScript, and Node.js. It is a good place to grow.',
  });
  assert.ok(strong.score >= 80, `expected strong score >= 80, got ${strong.score}`);
  assert.deepEqual(
    [...strong.matchedSkills].sort(),
    ['Node.js', 'React', 'TypeScript'],
  );
  // "Go" must NOT match "good"
  assert.ok(!strong.matchedSkills.includes('Go'));
  assert.equal(strong.matchedRole, true);
  assert.equal(strong.matchedLocation, true);

  const weak = computeJobMatchScore({
    profile,
    role: 'Sales Account Executive',
    company: 'SalesCo',
    location: 'Delhi',
    snippet: 'Cold calling, Salesforce CRM, quota carrying enterprise sales with Python reporting.',
  });
  assert.ok(weak.score < 35, `expected weak score < 35, got ${weak.score}`);
  assert.ok(weak.missingSkills.includes('python'));

  const ordered = orderTailoredSkills(profile.skills, strong.matchedSkills, 4);
  assert.deepEqual(ordered.slice(0, 3), ['TypeScript', 'React', 'Node.js']);

  const rendered = renderOutreachTemplate({
    profile,
    role: 'Full Stack Engineer',
    company: 'Acme',
    location: 'Remote',
    recipientName: 'Priya',
    sourceSnippet: 'Hiring React, TypeScript, Node.js engineer.',
    templateBody: 'Matched: {{matchedSkills}} | Score: {{matchScore}} | Skills: {{skills}}',
  });
  assert.ok(rendered.body.includes('TypeScript, React, Node.js'));
  assert.equal(rendered.matchScore, strong.score);
});

test('inferImapFromSmtpHost, classifyIncomingMessage, and buildMorningDigestEmail work accurately', () => {
  assert.equal(inferImapFromSmtpHost('smtp.gmail.com').host, 'imap.gmail.com');
  assert.equal(inferImapFromSmtpHost('smtp.office365.com').host, 'outlook.office365.com');
  assert.equal(inferImapFromSmtpHost('smtp.zoho.com').host, 'imap.zoho.com');
  assert.equal(inferImapFromSmtpHost('smtp.mail.yahoo.com').host, 'imap.mail.yahoo.com');
  assert.equal(inferImapFromSmtpHost('smtp.example.org').host, 'imap.example.org');

  const sentItems: EmailOutreachItem[] = [
    {
      id: 'item-1',
      userId: 'u1',
      platform: 'linkedin',
      sourceType: 'linkedin_post',
      sourceUrl: '',
      sourceSnippet: '',
      recipientEmail: 'hr@acme.io',
      recipientName: 'Priya',
      company: 'Acme',
      role: 'React Engineer',
      location: 'Remote',
      contactPhone: '',
      subject: 'Application',
      body: 'Hello',
      status: 'sent',
      usedLlm: false,
      attachedResumeName: 'cv.pdf',
      errorMessage: '',
      messageId: '<msg-101@gmail.com>',
      replyStatus: 'none',
      replySnippet: '',
      repliedAt: null,
      matchScore: 86,
      matchReasons: [],
      sentAt: '2026-12-23T02:00:00.000Z',
      createdAt: '2026-12-23T01:00:00.000Z',
      updatedAt: '2026-12-23T02:00:00.000Z',
    },
    {
      id: 'item-2',
      userId: 'u1',
      platform: 'linkedin',
      sourceType: 'linkedin_post',
      sourceUrl: '',
      sourceSnippet: '',
      recipientEmail: 'bad@nope.io',
      recipientName: '',
      company: 'Nope',
      role: 'Engineer',
      location: '',
      contactPhone: '',
      subject: 'Application',
      body: 'Hello',
      status: 'sent',
      usedLlm: false,
      attachedResumeName: 'cv.pdf',
      errorMessage: '',
      messageId: '<msg-102@gmail.com>',
      replyStatus: 'none',
      replySnippet: '',
      repliedAt: null,
      matchScore: 60,
      matchReasons: [],
      sentAt: '2026-12-23T02:05:00.000Z',
      createdAt: '2026-12-23T01:00:00.000Z',
      updatedAt: '2026-12-23T02:05:00.000Z',
    },
  ];

  // Thread reply matched by In-Reply-To even from different recruiter email
  const replyOutcome = classifyIncomingMessage({
    message: {
      uid: 1,
      from: 'director@acme.io',
      subject: 'Re: Application',
      date: new Date('2026-12-23T05:00:00.000Z'),
      inReplyTo: '<msg-101@gmail.com>',
      references: [],
      textPreview: 'Thanks for applying! Can we schedule a call tomorrow?',
    },
    sentItems,
    selfEmail: 'me@gmail.com',
  });
  assert.equal(replyOutcome?.kind, 'replied');
  assert.equal(replyOutcome?.item.id, 'item-1');

  // Self-sent digest ignored
  const selfOutcome = classifyIncomingMessage({
    message: {
      uid: 2,
      from: 'me@gmail.com',
      subject: 'ApplyPilot Digest',
      date: new Date('2026-12-23T05:10:00.000Z'),
      inReplyTo: '',
      references: [],
      textPreview: 'hr@acme.io',
    },
    sentItems,
    selfEmail: 'me@gmail.com',
  });
  assert.equal(selfOutcome, null);

  // Bounce matched by mailer-daemon + recipient email
  const bounceOutcome = classifyIncomingMessage({
    message: {
      uid: 3,
      from: 'mailer-daemon@googlemail.com',
      subject: 'Delivery Status Notification (Failure)',
      date: new Date('2026-12-23T02:06:00.000Z'),
      inReplyTo: '',
      references: [],
      textPreview: 'Address not found: Your message was not delivered to bad@nope.io.',
    },
    sentItems,
    selfEmail: 'me@gmail.com',
  });
  assert.equal(bounceOutcome?.kind, 'bounced');
  assert.equal(bounceOutcome?.item.id, 'item-2');

  const digest = buildMorningDigestEmail({
    timeZone: 'Asia/Kolkata',
    report: {
      id: 'r1',
      userId: 'u1',
      runDate: '2026-12-23',
      triggerType: 'scheduled',
      phase: 'paused',
      startedAt: '2026-12-23T01:30:00.000Z',
      finishedAt: '2026-12-23T01:35:00.000Z',
      scanKeywords: ['hiring react'],
      platformsScanned: ['linkedin'],
      emailsFound: 3,
      draftsAdded: 2,
      phoneLeadsSaved: 1,
      duplicatesSkipped: 0,
      appliedCount: 1,
      failedCount: 0,
      skippedCount: 1,
      dailyCapHit: false,
      appliedCompanies: [
        {
          email: 'hr@acme.io',
          company: 'Acme',
          role: 'React Engineer',
          location: 'Remote',
          platform: 'linkedin',
          sourceUrl: '',
          sentAt: '2026-12-23T01:31:00.000Z',
          resumeName: 'cv.pdf',
        },
      ],
      notAppliedItems: [
        {
          company: 'SalesCo',
          role: 'Sales Rep',
          location: 'Delhi',
          email: 'sales@salesco.io',
          phone: '',
          status: 'low_match',
          reason: 'Skipped by min match filter (18% < 50%).',
        },
      ],
      gateNotes: ['linkedin: paused at login gate (cookies expired).'],
      summary: 'Applied 1, skipped 1 low-match.',
    },
  });
  assert.ok(digest.subject.includes('[Action Needed]'));
  assert.ok(digest.text.includes('cookies expired'));
  assert.ok(digest.text.includes('Acme'));
  assert.ok(digest.text.includes('SalesCo'));
  assert.ok(digest.text.includes('low_match'));
});

test('end-to-end upgrades: minMatchScore filter, morning digest alert, IMAP reply/bounce sync, and lease locks', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-upgrades-'));
  const sentMessages: OutreachMailMessage[] = [];
  let msgSeq = 1;
  const transportFactory: MailTransportFactory = () => ({
    async verify() {
      return true;
    },
    async sendMail(message) {
      sentMessages.push(message);
      const id = `<ap-msg-${msgSeq++}@applypilot.test>`;
      return { messageId: id };
    },
    close() {},
  });

  const inboxMessages: ImapFetchedMessage[] = [];
  const imapClientFactory: ImapClientFactory = () => ({
    async fetchRecentMessages() {
      return inboxMessages;
    },
    async close() {},
  });

  const { app, store, agent } = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: transportFactory,
    imapClientFactory,
    mxResolver: async () => [{ exchange: 'mx.mock.local', priority: 10 }],
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'upgrades@example.com', password: 'password123' },
    });
    const token = signup.json().user.accessToken as string;
    const headers = { authorization: `Bearer ${token}` };

    // Configure profile skills/roles for match scoring
    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers,
      payload: {
        fullName: 'Dev Kumar',
        email: 'upgrades@example.com',
        location: 'Bengaluru',
        headline: 'React & TypeScript Engineer',
        skills: ['React', 'TypeScript', 'Node.js', 'PostgreSQL'],
        preferredRoles: ['React Developer', 'Full Stack Engineer'],
        preferredLocations: ['Bengaluru', 'Remote'],
      },
    });

    // Save SMTP + enable digest + set minMatchScore = 50
    await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'upgrades@example.com',
        smtpPass: 'app-pass-xyz',
        fromName: 'Dev Kumar',
        fromEmail: 'upgrades@example.com',
        dailyLimit: 10,
        minDelaySeconds: 0,
        useLlmPersonalize: false,
        attachResume: false,
        digestEmailEnabled: true,
        digestRecipientEmail: 'alerts@example.com',
        imapSyncEnabled: true,
        minMatchScore: 50,
      },
    });

    // Stub scanner: 1 high-match React/TS lead + 1 low-match Sales lead
    agent.scanOutreachEmails = async () => ({
      url: 'https://linkedin.com/search/results/content/',
      gate: 'none',
      gateReason: '',
      leads: [
        {
          recipientEmail: 'hiring@reactshop.io',
          recipientName: 'Neha',
          company: 'ReactShop',
          role: 'React Developer',
          location: 'Remote',
          contactPhone: '',
          sourceUrl: 'https://linkedin.com/posts/1',
          sourceSnippet: 'Hiring React Developer with TypeScript, Node.js, PostgreSQL (Remote).',
          sourceType: 'linkedin_post',
          platform: 'linkedin',
        },
        {
          recipientEmail: 'sales@coldcall.io',
          recipientName: 'Bob',
          company: 'ColdCall',
          role: 'Field Sales Executive',
          location: 'Jaipur',
          contactPhone: '',
          sourceUrl: 'https://linkedin.com/posts/2',
          sourceSnippet: 'Field sales target role requiring Salesforce and door-to-door selling.',
          sourceType: 'linkedin_post',
          platform: 'linkedin',
        },
      ],
      phoneLeads: [],
    });

    // Run full cycle -> should send ReactShop, skip ColdCall (low_match), AND send morning digest!
    const runRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'full', skipDelay: true },
    });
    assert.equal(runRes.statusCode, 200);
    const { report } = runRes.json();
    assert.equal(report.appliedCount, 1);
    assert.equal(report.skippedCount, 1);
    assert.ok(report.notAppliedItems.some((x: { status: string }) => x.status === 'low_match'));

    // Expect 2 SMTP emails: 1 to hiring@reactshop.io + 1 digest to alerts@example.com
    assert.equal(sentMessages.length, 2);
    assert.equal(sentMessages[0]!.to, 'hiring@reactshop.io');
    assert.equal(sentMessages[1]!.to, 'alerts@example.com');
    assert.ok(sentMessages[1]!.subject.includes('ApplyPilot Digest'));

    // Simulate a recruiter reply threaded by Message-ID
    inboxMessages.push({
      uid: 42,
      from: 'interview-team@reactshop.io',
      subject: 'Re: Application for React Developer',
      date: new Date(Date.now() + 5_000),
      inReplyTo: '<ap-msg-1@applypilot.test>',
      references: [],
      textPreview: 'Love your React and TypeScript background — free Thursday at 3 PM?',
    });

    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/sync-replies',
      headers,
    });
    assert.equal(syncRes.statusCode, 200);
    assert.equal(syncRes.json().ok, true);
    assert.equal(syncRes.json().replied, 1);

    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/dashboard/summary',
      headers,
    });
    assert.equal(dashRes.statusCode, 200);
    assert.equal(dashRes.json().kpis.repliedCount, 1);
    assert.ok(dashRes.json().kpis.avgMatchScore >= 50);

    // Distributed lease lock contention check
    const lockA = await store.acquireSchedulerLease('user:test-1', 'replica-a', 120);
    const lockB = await store.acquireSchedulerLease('user:test-1', 'replica-b', 120);
    assert.equal(lockA, true);
    assert.equal(lockB, false);
    await store.releaseSchedulerLease('user:test-1', 'replica-a');
    const lockB2 = await store.acquireSchedulerLease('user:test-1', 'replica-b', 120);
    assert.equal(lockB2, true);
    await store.releaseSchedulerLease('user:test-1', 'replica-b');

    // Test digest endpoint works
    const testDigestRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/digest/test',
      headers,
    });
    assert.equal(testDigestRes.statusCode, 200);
    assert.equal(testDigestRes.json().sent, true);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Postgres storage mode supports scheduler lease locks and 0008 fields', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-upgrades-pg-'));
  const locks = new Map<string, { lock_key: string; owner_id: string; expires_at: string }>();
  const appUsers = new Map<string, Record<string, unknown>>();
  const settings = new Map<string, Record<string, unknown>>();

  const pgPool = {
    async query<R extends Record<string, unknown>>(text: string, values: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (/^CREATE TABLE IF NOT EXISTS|^CREATE (?:UNIQUE )?INDEX|^ALTER TABLE /i.test(sql)) {
        return { rows: [] as R[], rowCount: 0 };
      }
      if (sql.startsWith('INSERT INTO public.automation_scheduler_locks')) {
        const key = String(values[0]);
        const owner = String(values[1]);
        const expiresAt = String(values[2]);
        const nowIso = String(values[3]);
        const existing = locks.get(key);
        if (!existing || existing.owner_id === owner || existing.expires_at < nowIso) {
          locks.set(key, { lock_key: key, owner_id: owner, expires_at: expiresAt });
          return { rows: [{ lock_key: key }] as unknown as R[], rowCount: 1 };
        }
        return { rows: [] as R[], rowCount: 0 };
      }
      if (sql.startsWith('DELETE FROM public.automation_scheduler_locks')) {
        const key = String(values[0]);
        const owner = String(values[1]);
        const existing = locks.get(key);
        if (existing && existing.owner_id === owner) {
          locks.delete(key);
          return { rows: [] as R[], rowCount: 1 };
        }
        return { rows: [] as R[], rowCount: 0 };
      }
      if (sql.startsWith('SELECT id FROM public.app_users WHERE email')) {
        const hit = [...appUsers.values()].find((u) => u.email === values[0]);
        return { rows: (hit ? [{ id: hit.id }] : []) as unknown as R[], rowCount: hit ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO public.app_users')) {
        const row = { id: values[0], email: values[1], password_hash: values[2], created_at: values[3] };
        appUsers.set(String(values[0]), row);
        return { rows: [row] as unknown as R[], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO public.profiles (user_id, email')) {
        return { rows: [] as R[], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM public.email_outreach_settings WHERE user_id')) {
        const row = settings.get(String(values[0]));
        return { rows: (row ? [row] : []) as unknown as R[], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO public.email_outreach_settings')) {
        const cols = [
          'user_id', 'smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'encrypted_smtp_pass',
          'from_name', 'from_email', 'template_subject', 'template_body', 'send_mode',
          'daily_limit', 'min_delay_seconds', 'use_llm_personalize', 'attach_resume',
          'automation_enabled', 'automation_timezone', 'scan_start_hour', 'scan_end_hour',
          'automation_platforms', 'automation_keywords', 'automation_max_scrolls',
          'last_scan_date', 'last_apply_date', 'automation_phase', 'automation_status_message',
          'digest_email_enabled', 'digest_recipient_email', 'imap_sync_enabled', 'imap_host',
          'imap_port', 'imap_secure', 'last_imap_sync_at', 'min_match_score', 'updated_at',
        ];
        const row: Record<string, unknown> = {};
        cols.forEach((c, i) => { row[c] = values[i]; });
        settings.set(String(values[0]), row);
        return { rows: [row] as unknown as R[], rowCount: 1 };
      }
      throw new Error(`Unhandled PG upgrade SQL: ${sql}`);
    },
    async end() {},
  };

  const { app, store } = await buildApp({ logger: false, dataDir, pgPool });
  try {
    const { user } = await store.signUp('pglock@example.com', 'password123');
    assert.ok(user);

    const saved = await store.saveEmailOutreachSettings(
      user.id,
      {
        digestEmailEnabled: true,
        digestRecipientEmail: 'digest@example.com',
        imapSyncEnabled: true,
        imapHost: 'imap.gmail.com',
        imapPort: 993,
        minMatchScore: 60,
      },
      user.email,
    );
    assert.equal(saved.digestEmailEnabled, true);
    assert.equal(saved.imapSyncEnabled, true);
    assert.equal(saved.imapHost, 'imap.gmail.com');
    assert.equal(saved.minMatchScore, 60);

    assert.equal(await store.acquireSchedulerLease(`user:${user.id}`, 'pod-1', 120), true);
    assert.equal(await store.acquireSchedulerLease(`user:${user.id}`, 'pod-2', 120), false);
    await store.releaseSchedulerLease(`user:${user.id}`, 'pod-1');
    assert.equal(await store.acquireSchedulerLease(`user:${user.id}`, 'pod-2', 120), true);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
