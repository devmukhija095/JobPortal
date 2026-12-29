import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import {
  evaluateScheduleAction,
  getLocalDateParts,
} from '../services/automation-scheduler.service.js';
import {
  extractLeadsAndPhoneLeadsFromPosts,
  extractPhoneNumbersFromText,
  inferLocationFromText,
  type MailTransportFactory,
  type OutreachMailMessage,
} from '../services/email-outreach.service.js';
import { isInsidePreferredSendWindow } from '../services/email-safety.service.js';

test('extractPhoneNumbersFromText parses valid numbers and skips noise', () => {
  const sample = [
    'Call HR at +91 98765 43210 or 09811122334.',
    'US recruiter: +1 (415) 555-0199',
    'Local WhatsApp: 9123456789',
    'CTC 1800000 INR / 18-24 LPA',
    'Fake: 9999999999 and 0000000000',
    'Job link: https://www.linkedin.com/jobs/view/3987654321/',
  ].join('\n');

  const phones = extractPhoneNumbersFromText(sample, { telLinks: ['tel:+919876500000'] });
  const norms = phones.map((p) => p.normalized);

  assert.ok(norms.includes('+919876543210'), `missing +91 mobile: ${norms}`);
  assert.ok(norms.includes('+919811122334'), `missing 0-prefixed mobile: ${norms}`);
  assert.ok(norms.includes('+14155550199'), `missing US number: ${norms}`);
  assert.ok(norms.includes('+919123456789'), `missing bare Indian mobile: ${norms}`);
  assert.ok(norms.includes('+919876500000'), `missing tel: link number: ${norms}`);
  assert.ok(!norms.some((n) => n.includes('9999999999')), `should skip dummy 9s: ${norms}`);
  assert.ok(!norms.some((n) => n.includes('3987654321')), `should skip URL job ID: ${norms}`);
});

test('inferLocationFromText and extractLeadsAndPhoneLeadsFromPosts split email vs phone-only', () => {
  assert.equal(inferLocationFromText('Hiring SDE\nLocation: Bengaluru\nApply now'), 'Bengaluru');
  assert.equal(inferLocationFromText('We need a Remote React engineer immediately.'), 'Remote');

  const res = extractLeadsAndPhoneLeadsFromPosts({
    posts: [
      {
        text: 'Hiring Backend Engineer at Acme Corp\nLocation: Hyderabad\nSend CV to hr@acmecorp.io or call +91 98765 43210',
        url: 'https://linkedin.com/posts/1',
      },
      {
        text: 'Urgent hiring for Frontend Developer at BrightPixel!\nLocation: Pune\nDM / WhatsApp Priya Sharma at +91 91234 56780',
        url: 'https://linkedin.com/posts/2',
      },
    ],
    platform: 'linkedin',
    sourceType: 'linkedin_post',
  });

  assert.equal(res.emailLeads.length, 1);
  assert.equal(res.emailLeads[0]!.recipientEmail, 'hr@acmecorp.io');
  assert.equal(res.emailLeads[0]!.location, 'Hyderabad');
  assert.ok(res.emailLeads[0]!.contactPhone.includes('98765'));

  assert.equal(res.phoneLeads.length, 1);
  assert.equal(res.phoneLeads[0]!.location, 'Pune');
  assert.ok(res.phoneLeads[0]!.phoneNumber.includes('91234'));
  assert.match(res.phoneLeads[0]!.role, /Frontend Developer/i);
  assert.equal(res.phoneLeads[0]!.company, 'BrightPixel');
});

test('getLocalDateParts and evaluateScheduleAction handle 4 AM-7 AM IST and overnight windows', () => {
  // 2026-12-22 23:00 UTC === 2026-12-23 04:30 IST
  const istScanTime = getLocalDateParts(new Date('2026-12-22T23:00:00Z'), 'Asia/Kolkata');
  assert.equal(istScanTime.dateKey, '2026-12-23');
  assert.equal(istScanTime.hour, 4);
  assert.equal(istScanTime.minute, 30);

  // Invalid timezone falls back gracefully to Asia/Kolkata
  const fallback = getLocalDateParts(new Date('2026-12-22T23:00:00Z'), 'Invalid/Zone');
  assert.equal(fallback.dateKey, '2026-12-23');

  // Disabled toggle never runs
  assert.equal(
    evaluateScheduleAction({
      enabled: false,
      dateKey: '2026-12-23',
      hour: 5,
      scanStartHour: 4,
      scanEndHour: 7,
      lastScanDate: '',
      lastApplyDate: '',
    }),
    'none',
  );

  // 4 AM-7 AM window triggers scan once per day
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 5,
      scanStartHour: 4,
      scanEndHour: 7,
      lastScanDate: '2026-12-22',
      lastApplyDate: '2026-12-22',
    }),
    'scan',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 6,
      scanStartHour: 4,
      scanEndHour: 7,
      lastScanDate: '2026-12-23',
      lastApplyDate: '2026-12-22',
    }),
    'none',
  );

  // After 7 AM triggers apply once per day
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 7,
      scanStartHour: 4,
      scanEndHour: 7,
      lastScanDate: '2026-12-23',
      lastApplyDate: '2026-12-22',
    }),
    'apply',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 9,
      scanStartHour: 4,
      scanEndHour: 7,
      lastScanDate: '2026-12-23',
      lastApplyDate: '2026-12-23',
    }),
    'none',
  );

  // Overnight window 22:00 -> 06:00
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 23,
      scanStartHour: 22,
      scanEndHour: 6,
      lastScanDate: '',
      lastApplyDate: '',
    }),
    'scan',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 8,
      scanStartHour: 22,
      scanEndHour: 6,
      lastScanDate: '2026-12-23',
      lastApplyDate: '',
    }),
    'apply',
  );
});

test('evaluateScheduleAction and isInsidePreferredSendWindow support exact minute-level HH:MM scheduling', () => {
  // Exact-time trigger 20:15 -> 20:15
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 20,
      minute: 14,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 15,
      lastScanDate: '',
      lastApplyDate: '',
    }),
    'none',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 20,
      minute: 15,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 15,
      lastScanDate: '',
      lastApplyDate: '',
    }),
    'scan',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 20,
      minute: 15,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 15,
      lastScanDate: '2026-12-23',
      lastApplyDate: '',
    }),
    'apply',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 21,
      minute: 0,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 15,
      lastScanDate: '2026-12-23',
      lastApplyDate: '2026-12-23',
    }),
    'none',
  );

  // Same-day window 20:15 -> 20:30
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 20,
      minute: 14,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 30,
      lastScanDate: '',
      lastApplyDate: '',
    }),
    'none',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 20,
      minute: 15,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 30,
      lastScanDate: '',
      lastApplyDate: '',
    }),
    'scan',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 20,
      minute: 29,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 30,
      lastScanDate: '2026-12-23',
      lastApplyDate: '',
    }),
    'none',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 20,
      minute: 30,
      scanStartHour: 20,
      scanStartMinute: 15,
      scanEndHour: 20,
      scanEndMinute: 30,
      lastScanDate: '2026-12-23',
      lastApplyDate: '',
    }),
    'apply',
  );

  // Overnight window 22:30 -> 06:15
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 22,
      minute: 29,
      scanStartHour: 22,
      scanStartMinute: 30,
      scanEndHour: 6,
      scanEndMinute: 15,
      lastScanDate: '2026-12-23',
      lastApplyDate: '',
    }),
    'apply',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 22,
      minute: 30,
      scanStartHour: 22,
      scanStartMinute: 30,
      scanEndHour: 6,
      scanEndMinute: 15,
      lastScanDate: '',
      lastApplyDate: '',
    }),
    'scan',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 6,
      minute: 14,
      scanStartHour: 22,
      scanStartMinute: 30,
      scanEndHour: 6,
      scanEndMinute: 15,
      lastScanDate: '2026-12-23',
      lastApplyDate: '',
    }),
    'none',
  );
  assert.equal(
    evaluateScheduleAction({
      enabled: true,
      dateKey: '2026-12-23',
      hour: 6,
      minute: 15,
      scanStartHour: 22,
      scanStartMinute: 30,
      scanEndHour: 6,
      scanEndMinute: 15,
      lastScanDate: '2026-12-23',
      lastApplyDate: '',
    }),
    'apply',
  );

  // Preferred send window minute boundaries
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 20,
      currentMinute: 14,
      startHour: 20,
      startMinute: 15,
      endHour: 21,
      endMinute: 45,
    }),
    false,
  );
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 20,
      currentMinute: 15,
      startHour: 20,
      startMinute: 15,
      endHour: 21,
      endMinute: 45,
    }),
    true,
  );
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 21,
      currentMinute: 44,
      startHour: 20,
      startMinute: 15,
      endHour: 21,
      endMinute: 45,
    }),
    true,
  );
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 21,
      currentMinute: 45,
      startHour: 20,
      startMinute: 15,
      endHour: 21,
      endMinute: 45,
    }),
    false,
  );
  // Overnight send window 22:30 -> 06:15
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 22,
      currentMinute: 29,
      startHour: 22,
      startMinute: 30,
      endHour: 6,
      endMinute: 15,
    }),
    false,
  );
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 22,
      currentMinute: 30,
      startHour: 22,
      startMinute: 30,
      endHour: 6,
      endMinute: 15,
    }),
    true,
  );
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 6,
      currentMinute: 14,
      startHour: 22,
      startMinute: 30,
      endHour: 6,
      endMinute: 15,
    }),
    true,
  );
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 6,
      currentMinute: 15,
      startHour: 22,
      startMinute: 30,
      endHour: 6,
      endMinute: 15,
    }),
    false,
  );
  // Equal send window means all day
  assert.equal(
    isInsidePreferredSendWindow({
      enabled: true,
      currentHour: 3,
      currentMinute: 17,
      startHour: 19,
      startMinute: 30,
      endHour: 19,
      endMinute: 30,
    }),
    true,
  );
});

test('dashboard, 4 AM automation toggle, run reports, and phone-only leads work end to end', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-dashboard-'));
  const sentMessages: OutreachMailMessage[] = [];
  const transportFactory: MailTransportFactory = () => ({
    async verify() {
      return true;
    },
    async sendMail(message) {
      if (message.to.includes('bounce@')) {
        throw new Error('Mailbox unavailable');
      }
      sentMessages.push(message);
      return { messageId: `mock-${sentMessages.length}` };
    },
    close() {},
  });

  const { app, agent, scheduler } = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: transportFactory,
    mxResolver: async () => [{ exchange: 'mx.mock.local', priority: 10 }],
    enableScheduler: false,
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'auto@example.com', password: 'password123' },
    });
    assert.equal(signup.statusCode, 201);
    const token = signup.json().user.accessToken as string;
    const headers = { authorization: `Bearer ${token}` };

    // Upload resume so auto-apply attaches it
    const boundary = '----DashResumeBoundary';
    const resumeBody = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="Alex_Resume.txt"\r\nContent-Type: text/plain\r\n\r\nAlex Kumar\nReact TypeScript Node.js\r\n--${boundary}--\r\n`,
    );
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/profile/resume',
      headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: resumeBody,
    });
    assert.equal(uploadRes.statusCode, 200, `upload failed: ${uploadRes.body}`);

    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers,
      payload: {
        fullName: 'Alex Kumar',
        email: 'auto@example.com',
        location: 'Bengaluru',
        country: 'India',
        yearsExperience: 4,
        preferredRoles: ['React Developer', 'Node.js Engineer'],
        preferredLocations: ['Bengaluru', 'Remote'],
        skills: ['React', 'TypeScript', 'Node.js'],
      },
    });

    // Save SMTP settings (default automationEnabled must stay false)
    const smtpRes = await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'auto@example.com',
        smtpPass: 'app-password-1234',
        fromName: 'Alex Kumar',
        fromEmail: 'auto@example.com',
        sendMode: 'review',
        dailyLimit: 10,
        minDelaySeconds: 0,
        attachResume: true,
        useLlmPersonalize: false,
      },
    });
    assert.equal(smtpRes.statusCode, 200);
    assert.equal(smtpRes.json().settings.automationEnabled, false);

    // Stub scanner to return 1 valid email, 1 failing email, and 1 phone-only lead
    let scanCalls = 0;
    agent.scanOutreachEmails = async () => {
      scanCalls++;
      return {
        url: 'https://www.linkedin.com/search/results/content/',
        gate: 'none',
        gateReason: '',
        leads: [
          {
            recipientEmail: 'jobs@orbitlabs.io',
            recipientName: 'Neha',
            company: 'OrbitLabs',
            role: 'Senior React Developer',
            location: 'Bengaluru',
            contactPhone: '+91 98765 01010',
            sourceUrl: 'https://linkedin.com/posts/orbit-1',
            sourceSnippet: 'Hiring Senior React Developer at OrbitLabs in Bengaluru.',
            sourceType: 'linkedin_post',
            platform: 'linkedin',
          },
          {
            recipientEmail: 'bounce@failcorp.io',
            recipientName: 'Recruiter',
            company: 'FailCorp',
            role: 'Node.js Engineer',
            location: 'Remote, India',
            contactPhone: '',
            sourceUrl: 'https://linkedin.com/posts/fail-2',
            sourceSnippet: 'Hiring Node.js Engineer at FailCorp (Remote).',
            sourceType: 'linkedin_post',
            platform: 'linkedin',
          },
        ],
        phoneLeads: [
          {
            phoneNumber: '+91 91234 56789',
            normalizedPhone: '+919123456789',
            contactName: 'Priya HR',
            company: 'PhoneOnlyTech',
            role: 'Full Stack Developer',
            location: 'Mumbai',
            sourceUrl: 'https://linkedin.com/posts/phone-3',
            sourceSnippet: 'Urgent hiring Full Stack Developer at PhoneOnlyTech Mumbai. WhatsApp +91 91234 56789',
            sourceType: 'linkedin_post',
            platform: 'linkedin',
          },
        ],
      };
    };

    // With toggle OFF, scheduler tick must NOT run anything
    await scheduler.tick();
    assert.equal(scanCalls, 0);

    // Enable automation via API toggle
    const toggleRes = await app.inject({
      method: 'PUT',
      url: '/api/automation/config',
      headers,
      payload: {
        automationEnabled: true,
        automationTimezone: 'Asia/Kolkata',
        scanStartHour: 4,
        scanEndHour: 7,
        automationPlatforms: ['linkedin'],
        automationKeywords: ['hiring react developer email'],
        automationMaxScrolls: 1,
        dailyLimit: 10,
        minDelaySeconds: 0,
      },
    });
    assert.equal(toggleRes.statusCode, 200);
    assert.equal(toggleRes.json().automation.automationEnabled, true);

    // Even if automationEnabled is toggled ON in DB, scheduler.tick() no longer auto-triggers scans on a timer
    await scheduler.tick();
    assert.equal(scanCalls, 0);

    // Scan first, then explicitly approve drafted emails (review-first never sends unapproved drafts)
    const scanOnlyRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'scan', skipDelay: true },
    });
    assert.equal(scanOnlyRes.statusCode, 200);
    assert.equal(scanCalls, 1);
    assert.equal(sentMessages.length, 0);

    const itemsRes = await app.inject({ method: 'GET', url: '/api/outreach/items', headers });
    assert.equal(itemsRes.statusCode, 200);
    for (const draft of itemsRes.json().items as Array<{ id: string }>) {
      const approveRes = await app.inject({
        method: 'PATCH',
        url: `/api/outreach/items/${draft.id}`,
        headers,
        payload: { status: 'approved' },
      });
      assert.equal(approveRes.statusCode, 200);
    }

    // Now apply approved items
    const runRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'apply', skipDelay: true },
    });
    assert.equal(runRes.statusCode, 200);
    const { report, summary } = runRes.json();
    report.phoneLeadsSaved = scanOnlyRes.json().report.phoneLeadsSaved;

    assert.equal(scanCalls, 1);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0]!.to, 'jobs@orbitlabs.io');
    assert.equal(sentMessages[0]!.attachments?.[0]?.filename, 'Alex_Resume.txt');

    assert.equal(report.appliedCount, 1);
    assert.equal(report.failedCount, 1);
    assert.equal(report.phoneLeadsSaved, 1);
    assert.equal(report.appliedCompanies[0].company, 'OrbitLabs');
    assert.equal(report.appliedCompanies[0].location, 'Bengaluru');
    assert.ok(report.notAppliedItems.some((x: { status: string; email: string }) => x.status === 'failed' && x.email === 'bounce@failcorp.io'));
    assert.ok(report.notAppliedItems.some((x: { status: string; phone: string }) => x.status === 'phone_only' && x.phone.includes('91234')));

    // Verify dashboard summary date-wise grouping & full details
    assert.equal(summary.kpis.totalApplied, 1);
    assert.equal(summary.kpis.emailSent, 1);
    assert.equal(summary.kpis.emailFailed, 1);
    assert.equal(summary.kpis.phoneLeadsCount, 1);
    assert.equal(summary.byDate.length, 1);
    const todayApps = summary.byDate[0].applications;
    const sentApp = todayApps.find((a: { recipientEmail: string }) => a.recipientEmail === 'jobs@orbitlabs.io');
    assert.ok(sentApp);
    assert.equal(sentApp.company, 'OrbitLabs');
    assert.equal(sentApp.location, 'Bengaluru');
    assert.equal(sentApp.contactPhone, '+91 98765 01010');
    assert.equal(sentApp.attachedResumeName, 'Alex_Resume.txt');

    // Verify mixed paste import also saves phone-only leads
    const pasteRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/import-text',
      headers,
      payload: {
        text: 'Hiring QA at CheckLabs\nLocation: Noida\nCall +91 99887 76655',
        platform: 'linkedin',
      },
    });
    assert.equal(pasteRes.statusCode, 200);
    assert.equal(pasteRes.json().foundCount, 0);
    assert.equal(pasteRes.json().phoneLeadsAddedCount, 1);

    // Phone lead CRUD + duplicate guard
    const manualRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/phone-leads/manual',
      headers,
      payload: {
        phoneNumber: '+91 99887 76655',
        company: 'DupCorp',
      },
    });
    assert.equal(manualRes.statusCode, 409);

    const createdLeadId = pasteRes.json().phoneLeadsAdded[0].id as string;
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/outreach/phone-leads/${createdLeadId}`,
      headers,
      payload: { status: 'contacted', notes: 'Sent WhatsApp with resume' },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().lead.status, 'contacted');
    assert.equal(patchRes.json().lead.notes, 'Sent WhatsApp with resume');

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/outreach/phone-leads/${createdLeadId}`,
      headers,
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json().deleted, true);

    // Verify scan crash marks report paused and reports scan error (not CAPTCHA/sign-in gate)
    agent.scanOutreachEmails = async () => {
      throw new Error('page.waitForTimeout: Page crashed');
    };
    const crashRes = await app.inject({
      method: 'POST',
      url: '/api/automation/run',
      headers,
      payload: { action: 'full', skipDelay: true },
    });
    assert.equal(crashRes.statusCode, 200);
    const crashReport = crashRes.json().report;
    assert.equal(crashReport.phase, 'paused');
    assert.match(crashReport.summary, /scan error/i);
    assert.doesNotMatch(crashReport.summary, /sign-in\/CAPTCHA/i);

    // Invalid timezone rejected
    const badTz = await app.inject({
      method: 'PUT',
      url: '/api/automation/config',
      headers,
      payload: { automationEnabled: true, automationTimezone: 'Not/A_Zone' },
    });
    assert.equal(badTz.statusCode, 400);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Postgres storage mode persists automation config, phone leads, reports, and enabled users', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-dash-pg-'));
  const appUsers = new Map<string, Record<string, unknown>>();
  const settings = new Map<string, Record<string, unknown>>();
  const phoneLeads = new Map<string, Record<string, unknown>>();
  const reports = new Map<string, Record<string, unknown>>();
  const schedulerLocks = new Map<string, { lock_key: string; owner_id: string; expires_at: string }>();

  const pgPool = {
    async query<R extends Record<string, unknown>>(text: string, values: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (/^CREATE TABLE IF NOT EXISTS|^CREATE (?:UNIQUE )?INDEX|^ALTER TABLE /i.test(sql)) {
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
      if (sql.includes('FROM public.email_outreach_settings s JOIN public.app_users u')) {
        const rows = [...settings.values()]
          .filter((s) => Boolean(s.automation_enabled))
          .map((s) => ({
            user_id: s.user_id,
            email: appUsers.get(String(s.user_id))?.email ?? '',
          }));
        return { rows: rows as unknown as R[], rowCount: rows.length };
      }
      if (sql.startsWith('SELECT normalized_phone FROM public.phone_outreach_leads WHERE user_id')) {
        const rows = [...phoneLeads.values()]
          .filter((l) => l.user_id === values[0])
          .map((l) => ({ normalized_phone: l.normalized_phone }));
        return { rows: rows as unknown as R[], rowCount: rows.length };
      }
      if (sql.startsWith('INSERT INTO public.phone_outreach_leads')) {
        const row = {
          id: values[0], user_id: values[1], platform: values[2], source_type: values[3],
          source_url: values[4], source_snippet: values[5], phone_number: values[6],
          normalized_phone: values[7], contact_name: values[8], company: values[9],
          role: values[10], location: values[11], status: 'new', notes: values[12],
          created_at: values[13], updated_at: values[13],
        };
        phoneLeads.set(String(values[0]), row);
        return { rows: [row] as unknown as R[], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM public.phone_outreach_leads WHERE user_id')) {
        const rows = [...phoneLeads.values()].filter((l) => l.user_id === values[0]);
        return { rows: rows as unknown as R[], rowCount: rows.length };
      }
      if (sql.startsWith('INSERT INTO public.automation_run_reports')) {
        const row = {
          id: values[0], user_id: values[1], run_date: values[2], trigger_type: values[3],
          phase: values[4], started_at: values[5], finished_at: values[6],
          scan_keywords: values[7], platforms_scanned: values[8], emails_found: values[9],
          drafts_added: values[10], phone_leads_saved: values[11], duplicates_skipped: values[12],
          applied_count: values[13], failed_count: values[14], skipped_count: values[15],
          daily_cap_hit: values[16], applied_companies: JSON.parse(String(values[17])),
          not_applied_items: JSON.parse(String(values[18])), gate_notes: JSON.parse(String(values[19])),
          summary: values[20],
        };
        reports.set(String(values[0]), row);
        return { rows: [row] as unknown as R[], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM public.automation_run_reports WHERE user_id')) {
        const rows = [...reports.values()].filter((r) => r.user_id === values[0]);
        return { rows: rows as unknown as R[], rowCount: rows.length };
      }
      if (sql.startsWith('SELECT lock_key, owner_id, expires_at FROM public.automation_scheduler_locks')) {
        const row = schedulerLocks.get(String(values[0]));
        return { rows: (row ? [row] : []) as unknown as R[], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO public.automation_scheduler_locks')) {
        const key = String(values[0]);
        const row = { lock_key: key, owner_id: String(values[1]), expires_at: String(values[2]) };
        schedulerLocks.set(key, row);
        return { rows: [row] as unknown as R[], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM public.automation_scheduler_locks')) {
        schedulerLocks.delete(String(values[0]));
        return { rows: [] as R[], rowCount: 1 };
      }
      throw new Error(`Unhandled dashboard PG SQL: ${sql}`);
    },
    async end() {},
  };

  const { app, store } = await buildApp({ logger: false, dataDir, pgPool });
  try {
    const { user } = await store.signUp('pg-auto@example.com', 'password123');
    assert.ok(user);

    await store.saveEmailOutreachSettings(
      user.id,
      {
        automationEnabled: true,
        automationTimezone: 'Asia/Kolkata',
        scanStartHour: 4,
        scanEndHour: 7,
        automationPlatforms: ['linkedin', 'naukri'],
        automationKeywords: ['hiring node email'],
      },
      user.email,
    );

    const enabled = await store.listEnabledAutomationUsers();
    assert.deepEqual(enabled, [{ id: user.id, email: 'pg-auto@example.com' }]);

    const added1 = await store.createPhoneOutreachLeads(user.id, [
      {
        platform: 'linkedin',
        sourceType: 'linkedin_post',
        sourceUrl: 'https://linkedin.com/posts/pg1',
        sourceSnippet: 'Call +91 98765 43210',
        phoneNumber: '+91 98765 43210',
        normalizedPhone: '+919876543210',
        contactName: 'Riya',
        company: 'PgCorp',
        role: 'Backend Engineer',
        location: 'Bengaluru',
      },
    ]);
    assert.equal(added1.added.length, 1);

    const added2 = await store.createPhoneOutreachLeads(user.id, [
      {
        platform: 'linkedin',
        sourceType: 'linkedin_post',
        sourceUrl: 'https://linkedin.com/posts/pg2',
        sourceSnippet: 'Call +91 98765 43210',
        phoneNumber: '+91 98765 43210',
        normalizedPhone: '+919876543210',
        contactName: 'Riya',
        company: 'PgCorp',
        role: 'Backend Engineer',
        location: 'Bengaluru',
      },
    ]);
    assert.equal(added2.added.length, 0);
    assert.equal(added2.skippedDuplicates.length, 1);

    const createdReport = await store.createAutomationRunReport(user.id, {
      runDate: '2026-12-23',
      triggerType: 'scheduled',
      phase: 'completed',
      startedAt: '2026-12-22T22:30:00.000Z',
      finishedAt: '2026-12-23T01:40:00.000Z',
      scanKeywords: ['hiring node email'],
      platformsScanned: ['linkedin'],
      emailsFound: 2,
      draftsAdded: 2,
      phoneLeadsSaved: 1,
      duplicatesSkipped: 0,
      appliedCount: 1,
      failedCount: 0,
      skippedCount: 0,
      dailyCapHit: false,
      appliedCompanies: [
        {
          email: 'hr@pgcorp.io',
          company: 'PgCorp',
          role: 'Backend Engineer',
          location: 'Bengaluru',
          platform: 'linkedin',
          sourceUrl: 'https://linkedin.com/posts/pg1',
          sentAt: '2026-12-23T01:35:00.000Z',
          resumeName: 'resume.pdf',
        },
      ],
      notAppliedItems: [
        {
          company: 'PgCorp',
          role: 'Backend Engineer',
          location: 'Bengaluru',
          email: '',
          phone: '+91 98765 43210',
          status: 'phone_only',
          reason: 'Saved for manual message.',
        },
      ],
      gateNotes: [],
      summary: 'Applied to 1 company(ies), saved 1 phone-only lead(s).',
    });
    assert.equal(createdReport.appliedCompanies.length, 1);
    assert.equal(createdReport.notAppliedItems.length, 1);

    const listedReports = await store.listAutomationRunReports(user.id, 10);
    assert.equal(listedReports.length, 1);
    assert.equal(listedReports[0]!.runDate, '2026-12-23');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
