import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { sendWebhookAlert } from '../services/alert-notifier.service.js';
import { buildWeeklyAnalytics } from '../services/analytics.service.js';
import { buildCoverLetterText, generateSimplePdfBuffer } from '../services/cover-letter-pdf.service.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import {
  checkJobLinkHealth,
  crawlPublicAtsBoards,
  fetchPublicJobFeeds,
  findCompanyPublicHiringEmails,
  isSafePublicHttpUrl,
  parseJobAlertEmails,
  safeFetchPublicUrl,
} from '../services/discovery.service.js';
import type { MailTransport, MailTransportFactory, OutreachMailMessage } from '../services/email-outreach.service.js';
import {
  checkSalaryGuardrail,
  clearMxCache,
  computeEffectiveDailyCap,
  detectEmailTypo,
  isInsidePreferredSendWindow,
  parseSalaryEstimate,
  verifyEmailPreflight,
} from '../services/email-safety.service.js';
import type { ImapClientFactory, ImapFetchedMessage } from '../services/imap-sync.service.js';
import { buildAutomationRunReportPayload, runFollowUpBatch } from '../services/outreach-runner.js';
import { generateUniversalQaAndPitches } from '../services/qa-pitch.service.js';
import {
  buildReferralDmDraft,
  findReferralMatches,
  parseLinkedInConnectionsCsv,
} from '../services/referral.service.js';
import {
  buildInterviewCalendarIcs,
  buildInterviewPrepSheet,
  classifyReplyAndSuggest,
} from '../services/reply-intelligence.service.js';
import {
  buildPrefilledWhatsAppUrl,
  formatProjectsLine,
  pickRelevantProjects,
} from '../services/whatsapp-projects.service.js';

function createMockMailTransport() {
  const sent: OutreachMailMessage[] = [];
  let seq = 0;
  const transport: MailTransport = {
    async verify() {
      return true;
    },
    async sendMail(msg) {
      seq++;
      sent.push(msg);
      return { messageId: `<power-${seq}@applypilot.test>` };
    },
    close() {},
  };
  const factory: MailTransportFactory = () => transport;
  return { sent, factory };
}

test('Email safety: typo catcher, MX preflight cache/fail-closed/fail-open, warm-up ramp, send window, salary guardrail', async () => {
  clearMxCache();

  const typo = detectEmailTypo('hr@gmial.com');
  assert.equal(typo.hasTypo, true);
  assert.equal(typo.suggestion, 'hr@gmail.com');

  const blockedTypo = await verifyEmailPreflight('hr@gmial.com', { checkMx: true });
  assert.equal(blockedTypo.ok, false);
  assert.equal(blockedTypo.suggestion, 'hr@gmail.com');

  let calls = 0;
  const okRes1 = await verifyEmailPreflight('jobs@validco.io', {
    mxResolver: async () => {
      calls++;
      return [{ exchange: 'mx.validco.io', priority: 10 }];
    },
  });
  const okRes2 = await verifyEmailPreflight('careers@validco.io', {
    mxResolver: async () => {
      calls++;
      return [{ exchange: 'mx.validco.io', priority: 10 }];
    },
  });
  assert.equal(okRes1.ok, true);
  assert.equal(okRes2.ok, true);
  assert.equal(calls, 1);

  const nxRes = await verifyEmailPreflight('hr@nonexistent-domain.invalid', {
    mxResolver: async () => {
      const err = new Error('not found') as NodeJS.ErrnoException;
      err.code = 'ENOTFOUND';
      throw err;
    },
  });
  assert.equal(nxRes.ok, false);

  const timeoutRes = await verifyEmailPreflight('hr@slowdns.example', {
    mxResolver: async () => {
      throw new Error('temporary network issue');
    },
  });
  assert.equal(timeoutRes.ok, true);
  assert.equal(timeoutRes.mxChecked, false);

  const day1 = computeEffectiveDailyCap({
    dailyLimit: 20,
    warmupEnabled: true,
    warmupStartCap: 5,
    warmupStepPerDay: 3,
    firstSentAtIso: null,
  });
  assert.equal(day1.effectiveCap, 5);
  assert.equal(day1.ramping, true);

  const day4 = computeEffectiveDailyCap({
    dailyLimit: 20,
    warmupEnabled: true,
    warmupStartCap: 5,
    warmupStepPerDay: 3,
    firstSentAtIso: '2026-12-01T00:00:00.000Z',
    now: new Date('2026-12-04T01:00:00.000Z'),
  });
  assert.equal(day4.effectiveCap, 14);

  assert.equal(isInsidePreferredSendWindow({ enabled: true, currentHour: 10, startHour: 9, endHour: 12 }), true);
  assert.equal(isInsidePreferredSendWindow({ enabled: true, currentHour: 15, startHour: 9, endHour: 12 }), false);
  assert.equal(isInsidePreferredSendWindow({ enabled: false, currentHour: 2, startHour: 9, endHour: 12 }), true);

  assert.equal(parseSalaryEstimate('CTC 12-18 LPA')?.currency, 'INR');
  assert.equal(parseSalaryEstimate('Compensation: $50-$65/hr')?.minAnnual, 104000);
  const lowInr = checkSalaryGuardrail({ text: 'Offering 6-8 LPA', minExpectedInrLpa: 12 });
  assert.equal(lowInr.allowed, false);
  const okUsd = checkSalaryGuardrail({ text: '$110k - $135k', minExpectedUsdAnnual: 100000 });
  assert.equal(okUsd.allowed, true);
});

test('WhatsApp pre-filled URL, dynamic project proof picker, and zero-dep cover letter PDF', () => {
  const profile = defaultProfile('u1', 'dev@example.com');
  profile.fullName = 'Dev Mukhija';
  profile.skills = ['React', 'TypeScript', 'Node.js'];
  profile.yearsExperience = 3;
  profile.noticePeriod = '15 days';

  const wa = buildPrefilledWhatsAppUrl({
    phone: '+91 98765 43210',
    lead: {
      contactName: 'Ananya Verma',
      company: 'Acme Labs',
      role: 'Senior React Developer',
      location: 'Bengaluru',
    },
    profile,
  });
  assert.ok(wa.startsWith('https://wa.me/919876543210?text='));
  assert.ok(decodeURIComponent(wa).includes('Senior React Developer at Acme Labs'));

  const projects = [
    {
      id: 'p1',
      userId: 'u1',
      name: 'Rust Ledger',
      url: 'https://github.com/u/rust-ledger',
      description: 'Low-latency engine',
      tags: ['rust', 'grpc'],
      createdAt: '',
    },
    {
      id: 'p2',
      userId: 'u1',
      name: 'ApplyPilot',
      url: 'https://github.com/u/applypilot',
      description: 'React & Node automation dashboard',
      tags: ['react', 'typescript', 'node.js'],
      createdAt: '',
    },
  ];
  const picked = pickRelevantProjects({
    projects,
    jobText: 'Hiring React TypeScript Developer',
    limit: 1,
  });
  assert.equal(picked[0]!.name, 'ApplyPilot');
  assert.ok(formatProjectsLine(picked).includes('ApplyPilot'));

  const cl = buildCoverLetterText({
    profile,
    company: 'Acme Labs',
    role: 'Frontend Engineer',
    recipientName: 'Priya',
    matchedSkills: ['React', 'TypeScript'],
    projects: picked,
  });
  const pdfBuf = generateSimplePdfBuffer({ title: cl.title, body: cl.body });
  const pdfStr = pdfBuf.toString('utf8');
  assert.ok(pdfStr.startsWith('%PDF-1.4'));
  assert.ok(pdfStr.includes('%%EOF'));
  assert.ok(pdfStr.includes('Frontend Engineer'));
});

test('Reply classifier, .ics invite, prep sheet, Q&A pitch generator, and LinkedIn referral CSV parser', () => {
  const profile = defaultProfile('u1', 'dev@example.com');
  profile.fullName = 'Dev Mukhija';
  profile.skills = ['React', 'Node.js', 'PostgreSQL'];
  profile.noticePeriod = '15 days';
  profile.expectedCtc = '22 LPA';

  const interview = classifyReplyAndSuggest({
    subject: 'Interview invite - Senior Engineer',
    snippet: 'Let us meet on 2026-12-28 14:30 via https://meet.google.com/abc-defg-hij',
    item: { company: 'Acme', role: 'Senior Engineer', recipientName: 'Priya Sharma' },
    profile,
  });
  assert.equal(interview.category, 'interview_invite');
  assert.equal(interview.meetingUrl, 'https://meet.google.com/abc-defg-hij');
  assert.equal(interview.interviewAt, '2026-12-28T14:30:00.000Z');
  assert.ok(interview.suggestedReply.includes('Hi Priya'));

  const assessment = classifyReplyAndSuggest({
    subject: 'Coding Test Link',
    snippet: 'Please complete the HackerRank take-home assignment within 48 hours.',
    item: { company: 'Acme', role: 'SDE', recipientName: '' },
    profile,
  });
  assert.equal(assessment.category, 'assessment');

  const question = classifyReplyAndSuggest({
    subject: 'Re: Application',
    snippet: 'Could you confirm your notice period and expected CTC?',
    item: { company: 'Acme', role: 'SDE', recipientName: 'Rahul' },
    profile,
  });
  assert.equal(question.category, 'question');
  assert.ok(question.suggestedReply.includes('15 days'));

  const rej = classifyReplyAndSuggest({
    subject: 'Update',
    snippet: 'Unfortunately we decided to proceed with other candidates.',
    item: { company: 'Acme', role: 'SDE', recipientName: '' },
    profile,
  });
  assert.equal(rej.category, 'rejection');

  const ooo = classifyReplyAndSuggest({
    subject: 'Automatic reply: Out of office',
    snippet: 'I am on vacation with limited access to email.',
    item: { company: 'Acme', role: 'SDE', recipientName: '' },
    profile,
  });
  assert.equal(ooo.category, 'ooo');

  const bounce = classifyReplyAndSuggest({
    subject: 'Undeliverable',
    snippet: 'Recipient rejected',
    isBounce: true,
    item: { company: 'Acme', role: 'SDE', recipientName: '' },
    profile,
  });
  assert.equal(bounce.category, 'bounced');

  const ics = buildInterviewCalendarIcs({
    id: 'itm-1',
    company: 'Acme',
    role: 'SDE',
    recruiterEmail: 'hr@acme.io',
    startIso: interview.interviewAt,
    meetingUrl: interview.meetingUrl,
  });
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('DTSTART:20261228T143000Z'));
  assert.ok(ics.includes('meet.google.com/abc-defg-hij'));

  const prep = buildInterviewPrepSheet({
    item: {
      id: 'itm-1',
      userId: 'u1',
      platform: 'linkedin',
      sourceType: 'paste',
      sourceUrl: '',
      sourceSnippet: '',
      recipientEmail: 'hr@acme.io',
      recipientName: 'Priya',
      company: 'Acme',
      role: 'SDE',
      location: 'Remote',
      contactPhone: '',
      subject: '',
      body: '',
      status: 'sent',
      usedLlm: false,
      attachedResumeName: 'dev_react.pdf',
      errorMessage: '',
      messageId: '<m1>',
      replyStatus: 'replied',
      replyCategory: 'interview_invite',
      replySnippet: '',
      suggestedReply: '',
      meetingUrl: interview.meetingUrl,
      interviewAt: interview.interviewAt,
      repliedAt: null,
      matchScore: 88,
      matchReasons: ['Skills matched: React, Node.js'],
      sentAt: null,
      createdAt: '',
      updatedAt: '',
    },
    profile,
  });
  assert.equal(prep.resumeUsed, 'dev_react.pdf');
  assert.deepEqual(prep.keyTopics, ['React', 'Node.js']);

  const qa = generateUniversalQaAndPitches({
    profile,
    projects: [
      {
        id: 'p1',
        userId: 'u1',
        name: 'FlowQueue',
        url: 'https://github.com/dev/flowqueue',
        description: 'Built resilient worker queues in Node.js',
        tags: ['node.js', 'postgresql'],
        createdAt: '',
      },
    ],
    company: 'Stripe',
    role: 'Backend Engineer',
  });
  assert.ok(qa.some((q) => q.questionPattern === 'project pitch' && q.answer.includes('FlowQueue')));

  const connectionsCsv = [
    'Notes:',
    'When exporting your connection data, you may notice some missing email addresses.',
    '',
    'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
    'Riya,Patel,https://linkedin.com/in/riyapatel,riya@stripe.com,Stripe Inc.,Senior Engineer,01 Oct 2025',
    'Karan,Shah,https://linkedin.com/in/karanshah,,Razorpay Technologies,Staff SWE,05 Nov 2025',
  ].join('\n');
  const parsedRows = parseLinkedInConnectionsCsv(connectionsCsv);
  assert.equal(parsedRows.length, 2);
  const fullConns = parsedRows.map((r, i) => ({ ...r, id: `c${i}`, userId: 'u1', createdAt: '' }));
  const matches = findReferralMatches({ connections: fullConns, company: 'Stripe' });
  assert.equal(matches.length, 1);
  assert.equal(matches[0]!.fullName, 'Riya Patel');
  const dm = buildReferralDmDraft({
    connection: matches[0]!,
    company: 'Stripe',
    role: 'Backend Engineer',
    profile,
  });
  assert.ok(dm.includes('Hi Riya'));
});

test('Discovery: SSRF guard, ATS crawlers (Greenhouse/Lever/Ashby), public feeds, company email finder, ghost-link check, job-alert parser', async () => {
  assert.equal(isSafePublicHttpUrl('http://127.0.0.1:8080/admin'), false);
  assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafePublicHttpUrl('https://10.0.0.5/internal'), false);
  assert.equal(isSafePublicHttpUrl('https://stripe.com/careers'), true);

  const profile = defaultProfile('u1', 'dev@example.com');
  profile.skills = ['TypeScript', 'React'];
  const freshIso = new Date().toISOString();

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('boards-api.greenhouse.io')) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              title: 'React Engineer',
              location: { name: 'Remote' },
              absolute_url: 'https://boards.greenhouse.io/acme/jobs/101',
              content: '<p>TypeScript React role. Email talent@acme.io</p>',
              updated_at: freshIso,
            },
            {
              title: 'Ghost Old Job',
              location: { name: 'Remote' },
              absolute_url: 'https://boards.greenhouse.io/acme/jobs/102',
              content: '<p>Old posting</p>',
              updated_at: '2020-01-01T00:00:00.000Z',
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('api.lever.co')) {
      return new Response(
        JSON.stringify([
          {
            text: 'Full Stack Developer',
            hostedUrl: 'https://jobs.lever.co/beta/1',
            descriptionPlain: 'TypeScript role',
            categories: { location: 'Bengaluru' },
            createdAt: Date.now(),
          },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('api.ashbyhq.com')) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              title: 'Frontend Engineer',
              location: 'Remote',
              jobUrl: 'https://jobs.ashbyhq.com/gamma/1',
              descriptionPlain: 'React specialist',
              publishedAt: freshIso,
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('hn.algolia.com/api/v1/search_by_date')) {
      return new Response(
        JSON.stringify({ hits: [{ objectID: '999', title: 'Ask HN: Who is hiring? (Dec 2026)' }] }),
        { status: 200 },
      );
    }
    if (url.includes('hn.algolia.com/api/v1/items/999')) {
      return new Response(
        JSON.stringify({
          children: [
            {
              id: 1001,
              text: 'Nova | Senior React Engineer | Remote | Email founders@nova.dev to apply. TypeScript stack.',
              created_at: freshIso,
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('arbeitnow.com')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              title: 'TypeScript Dev',
              company_name: 'ArbCo',
              location: 'Berlin',
              remote: true,
              url: 'https://arbeitnow.com/jobs/1',
              description: 'React and TypeScript',
              created_at: Math.floor(Date.now() / 1000),
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('remotive.com')) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              title: 'Remote React Engineer',
              company_name: 'RemCo',
              candidate_required_location: 'Worldwide',
              salary: '$120k',
              url: 'https://remotive.com/jobs/1',
              description: 'React TypeScript',
              publication_date: freshIso,
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('remoteok.com')) {
      return new Response(
        JSON.stringify([
          { legal: 'notice' },
          {
            position: 'Node Engineer',
            company: 'RokCo',
            location: 'Remote',
            salary_min: 95000,
            salary_max: 130000,
            url: 'https://remoteok.com/jobs/1',
            description: 'TypeScript backend',
            date: freshIso,
          },
        ]),
        { status: 200 },
      );
    }
    if (url === 'https://acme-careers.example/careers') {
      return new Response(
        '<html><body><a href="mailto:careers@acme-careers.example">Apply</a> info@acme-careers.example</body></html>',
        { status: 200 },
      );
    }
    if (url === 'https://jobs.example/closed') {
      return new Response('<html><body>This job is no longer accepting applications.</body></html>', {
        status: 200,
      });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  const ats = await crawlPublicAtsBoards({
    targets: ['greenhouse:acme', 'lever:beta', 'ashby:gamma'],
    profile,
    maxJobAgeDays: 30,
    fetchFn: mockFetch,
  });
  assert.equal(ats.jobs.length, 3);
  assert.equal(ats.errors.length, 0);
  assert.equal(ats.jobs.find((j) => j.sourceName === 'greenhouse')?.emails[0], 'talent@acme.io');

  const feeds = await fetchPublicJobFeeds({
    feeds: ['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'],
    profile,
    fetchFn: mockFetch,
  });
  assert.equal(feeds.jobs.length, 4);
  assert.equal(feeds.emailLeads[0]?.recipientEmail, 'founders@nova.dev');

  const blockedFinder = await findCompanyPublicHiringEmails({
    domainOrUrl: 'http://169.254.169.254',
    fetchFn: mockFetch,
  });
  assert.deepEqual(blockedFinder.emails, []);

  const finder = await findCompanyPublicHiringEmails({
    domainOrUrl: 'acme-careers.example',
    fetchFn: mockFetch,
  });
  assert.equal(finder.emails[0], 'careers@acme-careers.example');

  const dead = await checkJobLinkHealth({ url: 'https://jobs.example/closed', fetchFn: mockFetch });
  assert.equal(dead.alive, false);

  const alerts = parseJobAlertEmails({
    messages: [
      {
        from: 'jobs-noreply@linkedin.com',
        subject: 'Job Alert: Senior React Developer at Zeta',
        textPreview: 'Check https://www.linkedin.com/jobs/view/1234567890 or email hiring@zeta.io',
        date: new Date(),
      },
    ],
    profile,
  });
  assert.equal(alerts.jobs.length, 1);
  assert.equal(alerts.directEmails[0]?.recipientEmail, 'hiring@zeta.io');
});

test('End-to-end power routes: resumes, projects, auto-pick, cover letter PDF, follow-up thread, call recall, IMAP classifier, referrals, action sheet, alerts', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-power-'));
  const mockMail = createMockMailTransport();
  const webhookCalls: Array<{ url: string; body: string }> = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('api.telegram.org')) {
      webhookCalls.push({ url, body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.includes('hooks.example.com')) {
      webhookCalls.push({ url, body: String(init?.body ?? '') });
      return new Response('ok', { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  const imapMessages: ImapFetchedMessage[] = [];
  const imapClientFactory: ImapClientFactory = () => ({
    async fetchRecentMessages() {
      return imapMessages;
    },
    async close() {},
  });

  const { app, store } = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: mockMail.factory,
    imapClientFactory,
    fetchFn: mockFetch,
    mxResolver: async () => [{ exchange: 'mx.valid.local', priority: 10 }],
    enableScheduler: false,
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'power@example.com', password: 'Password123!' },
    });
    assert.equal(signup.statusCode, 201);
    const token = signup.json().user.accessToken as string;
    const auth = { authorization: `Bearer ${token}` };

    // CORS allows chrome-extension:// origin for companion extension
    const corsCheck = await app.inject({
      method: 'OPTIONS',
      url: '/api/outreach/items',
      headers: {
        origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
        'access-control-request-method': 'GET',
      },
    });
    assert.equal(
      corsCheck.headers['access-control-allow-origin'],
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
    );

    // Save profile + SMTP + power settings (Telegram token must NEVER leak in view)
    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers: auth,
      payload: {
        fullName: 'Dev Mukhija',
        email: 'power@example.com',
        phone: '+91 9876543210',
        location: 'Bengaluru',
        yearsExperience: 4,
        noticePeriod: '15 days',
        skills: ['React', 'TypeScript', 'Node.js', 'PostgreSQL'],
      },
    });

    const settingsRes = await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers: auth,
      payload: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'power@gmail.com',
        smtpPass: 'app-pass-1234',
        fromEmail: 'power@gmail.com',
        fromName: 'Dev Mukhija',
        autoPickResume: true,
        autoAttachCoverLetter: true,
        followUpEnabled: true,
        followUpDays: 3,
        maxFollowUps: 2,
        minExpectedInrLpa: 12,
        preflightMxEnabled: true,
        telegramBotToken: '123456:secret-bot-token',
        telegramChatId: '998877',
        alertWebhookUrl: 'https://hooks.example.com/notify',
      },
    });
    assert.equal(settingsRes.statusCode, 200);
    const view = settingsRes.json().settings;
    assert.equal(view.hasTelegramBotToken, true);
    assert.equal('telegramBotToken' in view, false);

    // Upload React & Node resume variants
    const boundary = '----PowerResumeBoundary';
    const makeMultipart = (label: string, targetRole: string, skills: string, filename: string, content: string) =>
      Buffer.from(
        [
          `--${boundary}`,
          'Content-Disposition: form-data; name="label"',
          '',
          label,
          `--${boundary}`,
          'Content-Disposition: form-data; name="targetRole"',
          '',
          targetRole,
          `--${boundary}`,
          'Content-Disposition: form-data; name="skills"',
          '',
          skills,
          `--${boundary}`,
          `Content-Disposition: form-data; name="file"; filename="${filename}"`,
          'Content-Type: text/plain',
          '',
          content,
          `--${boundary}--`,
          '',
        ].join('\r\n'),
      );

    const r1 = await app.inject({
      method: 'POST',
      url: '/api/resumes',
      headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: makeMultipart('Frontend CV', 'Frontend React Engineer', 'React, Next.js, Tailwind', 'dev_frontend.txt', 'Frontend Resume'),
    });
    assert.equal(r1.statusCode, 201);

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/resumes',
      headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: makeMultipart('Backend CV', 'Backend Node Engineer', 'Node.js, PostgreSQL, Redis', 'dev_backend.txt', 'Backend Resume'),
    });
    assert.equal(r2.statusCode, 201);

    // Add project for dynamic proof
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: auth,
      payload: {
        name: 'ScaleChat',
        url: 'https://github.com/dev/scalechat',
        description: 'Realtime React WebSocket app',
        tags: ['react', 'typescript', 'websocket'],
      },
    });
    assert.equal(projRes.statusCode, 201);

    // Draft valid React lead, typo lead, and low-salary lead
    const goodLead = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers: auth,
      payload: {
        recipientEmail: 'hr@goodco.io',
        recipientName: 'Priya',
        company: 'GoodCo',
        role: 'Senior React Developer',
        location: 'Bengaluru',
        sourceSnippet: 'React TypeScript 20-30 LPA role at GoodCo',
        approveNow: true,
      },
    });
    assert.equal(goodLead.statusCode, 200);
    const goodItem = goodLead.json().item;
    assert.ok(goodItem.body.includes('ScaleChat'));

    await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers: auth,
      payload: {
        recipientEmail: 'hr@gmial.com',
        company: 'TypoCo',
        role: 'React Developer',
        approveNow: true,
      },
    });

    await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers: auth,
      payload: {
        recipientEmail: 'hr@lowpay.io',
        company: 'LowPayCo',
        role: 'React Developer',
        sourceSnippet: 'Salary 5-7 LPA',
        approveNow: true,
      },
    });

    // Send batch: should send GoodCo (with Backend vs Frontend auto-pick -> dev_frontend.txt + Cover Letter PDF),
    // skip TypoCo (typo caught), and skip LowPayCo (salary guardrail)
    const sendRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/send',
      headers: auth,
      payload: { skipDelay: true },
    });
    assert.equal(sendRes.statusCode, 200);
    assert.equal(sendRes.json().sent, 1);
    assert.equal(sendRes.json().skipped, 2);
    assert.equal(mockMail.sent.length, 1);
    const attachments = mockMail.sent[0]!.attachments ?? [];
    assert.equal(attachments.length, 2);
    assert.equal(attachments[0]!.filename, 'dev_frontend.txt');
    assert.ok(attachments[1]!.filename.endsWith('.pdf'));
    assert.ok(attachments[1]!.content.toString('utf8').startsWith('%PDF-1.4'));

    // Cover letter PDF endpoint
    const clRes = await app.inject({
      method: 'POST',
      url: `/api/outreach/items/${goodItem.id}/cover-letter`,
      headers: auth,
    });
    assert.equal(clRes.statusCode, 200);
    assert.ok(String(clRes.headers['content-type']).includes('application/pdf'));
    assert.ok(clRes.rawPayload.toString('utf8').startsWith('%PDF-1.4'));

    // Call Recall snapshot auto-saved & searchable
    const recallRes = await app.inject({
      method: 'GET',
      url: '/api/recall?q=GoodCo',
      headers: auth,
    });
    assert.equal(recallRes.statusCode, 200);
    assert.equal(recallRes.json().snapshots.length, 1);
    assert.equal(recallRes.json().snapshots[0].resumeUsed, 'dev_frontend.txt');

    // Follow-up sequence in same email thread (fast-forwarded 5 days)
    const user = (await store.verifyToken(token))!;
    const followUp = await runFollowUpBatch({
      store,
      user,
      transportFactory: mockMail.factory,
      skipDelay: true,
      now: new Date(Date.now() + 5 * 86_400_000),
    });
    assert.equal(followUp.sent, 1);
    assert.equal(mockMail.sent.length, 2);
    assert.equal(mockMail.sent[1]!.inReplyTo, '<power-1@applypilot.test>');
    assert.equal(mockMail.sent[1]!.references, '<power-1@applypilot.test>');
    assert.ok(mockMail.sent[1]!.subject.startsWith('Re: '));

    // IMAP reply sync classifies interview invite + creates .ics & prep sheet
    imapMessages.push({
      uid: 42,
      from: 'hr@goodco.io',
      subject: 'Interview invite for Senior React Developer',
      date: new Date(Date.now() + 86_400_000),
      inReplyTo: '<power-1@applypilot.test>',
      references: ['<power-1@applypilot.test>'],
      textPreview: 'Can we talk on 2026-12-30 11:00 via https://meet.google.com/xyz-uvwx-rst ?',
    });
    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/sync-replies',
      headers: auth,
    });
    assert.equal(syncRes.statusCode, 200);
    assert.equal(syncRes.json().replied, 1);

    const icsRes = await app.inject({
      method: 'GET',
      url: `/api/interviews/${goodItem.id}/calendar.ics`,
      headers: auth,
    });
    assert.equal(icsRes.statusCode, 200);
    assert.ok(String(icsRes.headers['content-type']).includes('text/calendar'));
    assert.ok(icsRes.body.includes('DTSTART:20261230T110000Z'));

    const prepRes = await app.inject({
      method: 'GET',
      url: `/api/interviews/${goodItem.id}/prep`,
      headers: auth,
    });
    assert.equal(prepRes.statusCode, 200);
    assert.equal(prepRes.json().prep.company, 'GoodCo');

    // Phone lead returns pre-filled WhatsApp URL
    await app.inject({
      method: 'POST',
      url: '/api/outreach/phone-leads/manual',
      headers: auth,
      payload: {
        phoneNumber: '+91 98111 22334',
        company: 'GoodCo',
        role: 'React Lead',
      },
    });
    const phoneRes = await app.inject({
      method: 'GET',
      url: '/api/outreach/phone-leads',
      headers: auth,
    });
    assert.equal(phoneRes.statusCode, 200);
    assert.ok(phoneRes.json().leads[0].whatsappUrl.startsWith('https://wa.me/919811122334?text='));

    // Referrals import & match
    const refImport = await app.inject({
      method: 'POST',
      url: '/api/referrals/import',
      headers: auth,
      payload: {
        csv: 'First Name,Last Name,URL,Email Address,Company,Position,Connected On\nAarav,Mehta,https://linkedin.com/in/aarav,,GoodCo,Staff Engineer,01 Jan 2026',
      },
    });
    assert.equal(refImport.statusCode, 200);
    assert.equal(refImport.json().importedCount, 1);

    const refMatch = await app.inject({
      method: 'GET',
      url: '/api/referrals/match?company=GoodCo&role=Senior+React+Developer',
      headers: auth,
    });
    assert.equal(refMatch.statusCode, 200);
    assert.equal(refMatch.json().matches[0].connection.fullName, 'Aarav Mehta');

    // Universal Q&A memory generation + saveToMemory
    const qaRes = await app.inject({
      method: 'POST',
      url: '/api/qa/generate',
      headers: auth,
      payload: { company: 'GoodCo', role: 'Senior React Developer', saveToMemory: true },
    });
    assert.equal(qaRes.statusCode, 200);
    assert.ok(qaRes.json().savedCount >= 7);

    // Weekly Analytics + 5-min Action Sheet
    const analyticsRes = await app.inject({
      method: 'GET',
      url: '/api/analytics/weekly?days=7',
      headers: auth,
    });
    assert.equal(analyticsRes.statusCode, 200);
    assert.equal(analyticsRes.json().totals.sent, 1);
    assert.equal(analyticsRes.json().totals.interviews, 1);

    const actionSheetRes = await app.inject({
      method: 'GET',
      url: '/api/action-sheet',
      headers: auth,
    });
    assert.equal(actionSheetRes.statusCode, 200);
    assert.equal(actionSheetRes.json().repliesToHandle.length, 1);
    assert.equal(actionSheetRes.json().whatsappLeadsToPing.length, 1);
    assert.equal(actionSheetRes.json().referralOpportunities.length, 1);

    // Instant Push Alerts (Telegram + Webhook)
    const alertRes = await app.inject({
      method: 'POST',
      url: '/api/alerts/test',
      headers: auth,
    });
    assert.equal(alertRes.statusCode, 200);
    assert.equal(alertRes.json().results.telegram, true);
    assert.equal(alertRes.json().results.webhook, true);
    assert.equal(webhookCalls.length, 2);

    // Standalone analytics sanity check
    const standalone = buildWeeklyAnalytics({ items: [] });
    assert.equal(standalone.totals.sent, 0);

    // Dashboard summary exposes 0009 fields & effectiveDailyLimit
    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/dashboard/summary',
      headers: auth,
    });
    assert.equal(dashRes.statusCode, 200);
    const dash = dashRes.json();
    assert.equal(dash.automation.followUpEnabled, true);
    assert.equal(dash.automation.hasTelegramBotToken, true);
    assert.equal(typeof dash.automation.effectiveDailyLimit, 'number');
    const sentApp = dash.byDate.flatMap((d: { applications: Array<Record<string, unknown>> }) => d.applications).find((a: Record<string, unknown>) => a.id === goodItem.id);
    assert.equal(sentApp.replyCategory, 'interview_invite');
    assert.equal(sentApp.coverLetterAttached, true);
    assert.equal(sentApp.followUpCount, 1);

    // Settings & automation routes reject unsafe internal webhook URLs
    const badOutreachHook = await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers: auth,
      payload: { alertWebhookUrl: 'http://127.0.0.1:8080/internal' },
    });
    assert.equal(badOutreachHook.statusCode, 400);

    const badAutoHook = await app.inject({
      method: 'PUT',
      url: '/api/automation/config',
      headers: auth,
      payload: { automationEnabled: false, alertWebhookUrl: 'http://169.254.169.254/latest/meta-data/' },
    });
    assert.equal(badAutoHook.statusCode, 400);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('Gap fixes: SSRF redirect block, webhook private-IP block, job-alert salary/age filters, OOO analytics exclusion, and follow-up report summary', async () => {
  // Redirect-to-metadata SSRF blocked
  const redirectFetch = (async () =>
    new Response(null, {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    })) as typeof fetch;
  await assert.rejects(() => safeFetchPublicUrl('https://evil.example/start', {}, { fetchFn: redirectFetch }));

  // Webhook SSRF blocks loopback & private RFC1918
  const hookLocal = await sendWebhookAlert({
    webhookUrl: 'http://127.0.0.1:9000/hook',
    title: 't',
    text: 'x',
    fetchFn: redirectFetch,
  });
  assert.equal(hookLocal.ok, false);
  const hookRfc = await sendWebhookAlert({
    webhookUrl: 'http://10.0.0.5/hook',
    title: 't',
    text: 'x',
    fetchFn: redirectFetch,
  });
  assert.equal(hookRfc.ok, false);

  // Job-alert parser enforces salary & maxJobAgeDays filters
  const profile = defaultProfile('u1', 'dev@example.com');
  const filtered = parseJobAlertEmails({
    messages: [
      {
        from: 'jobs-noreply@linkedin.com',
        subject: 'Job Alert: React Dev',
        textPreview: '6-8 LPA https://www.linkedin.com/jobs/view/1111111111',
        date: new Date(),
      },
      {
        from: 'jobs-noreply@linkedin.com',
        subject: 'Job Alert: Old React Dev',
        textPreview: '20-30 LPA https://www.linkedin.com/jobs/view/2222222222',
        date: new Date(Date.now() - 45 * 86_400_000),
      },
      {
        from: 'jobs-noreply@linkedin.com',
        subject: 'Job Alert: Senior React Dev',
        textPreview: '20-30 LPA https://www.linkedin.com/jobs/view/3333333333',
        date: new Date(),
      },
    ],
    profile,
    maxJobAgeDays: 14,
    minExpectedInrLpa: 12,
  });
  assert.equal(filtered.jobs.length, 1);
  assert.ok(filtered.jobs[0]!.jobUrl.includes('3333333333'));

  // Weekly analytics excludes OOO auto-replies from genuine replies & replyRatePct
  const nowIso = new Date().toISOString();
  const baseItem = {
    userId: 'u1',
    platform: 'linkedin' as const,
    sourceType: 'paste' as const,
    sourceUrl: '',
    sourceSnippet: '',
    recipientName: '',
    company: 'Acme',
    role: 'SWE',
    location: '',
    contactPhone: '',
    subject: '',
    body: '',
    status: 'sent' as const,
    usedLlm: false,
    attachedResumeName: '',
    errorMessage: '',
    messageId: '<m>',
    replySnippet: '',
    repliedAt: nowIso,
    matchScore: 80,
    matchReasons: [],
    sentAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const analytics = buildWeeklyAnalytics({
    items: [
      { ...baseItem, id: '1', recipientEmail: 'a@x.io', replyStatus: 'replied', replyCategory: 'ooo' },
      { ...baseItem, id: '2', recipientEmail: 'b@x.io', replyStatus: 'replied', replyCategory: 'question' },
    ],
  });
  assert.equal(analytics.totals.sent, 2);
  assert.equal(analytics.totals.replied, 1);
  assert.equal(analytics.totals.ooo, 1);
  assert.equal(analytics.totals.replyRatePct, 50);

  // Follow-up stats surfaced in automation report summary
  const report = buildAutomationRunReportPayload({
    runDate: '2026-12-23',
    triggerType: 'scheduled',
    phase: 'completed',
    startedAt: nowIso,
    finishedAt: nowIso,
    scanKeywords: [],
    platformsScanned: [],
    emailsFound: 0,
    draftsAdded: 0,
    phoneLeads: [],
    duplicatesSkipped: 0,
    batch: {
      sent: 1,
      failed: 0,
      skipped: 0,
      limitReached: false,
      sentToday: 1,
      dailyLimit: 20,
      items: [],
      appliedCompanies: [],
      notAppliedItems: [],
      followUpsSent: 2,
      followUpsFailed: 0,
    },
    gateNotes: [],
  });
  assert.ok(report.summary.includes('Follow-ups: 2 sent, 0 failed.'));
});
