import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import {
  extractEmailsFromText,
  extractOutreachLeadsFromPosts,
  parseOutreachCsv,
  renderOutreachTemplate,
  sanitizeHeaderValue,
  splitPostsText,
  type MailTransport,
  type OutreachMailMessage,
} from '../services/email-outreach.service.js';
import type { PgPoolLike } from '../services/postgres-store.service.js';
import type { CandidateProfile } from '../types.js';

function makeTestProfile(): CandidateProfile {
  return {
    userId: 'u1',
    fullName: 'Dev Mukhija',
    email: 'dev@example.net',
    phone: '+91 9876543210',
    location: 'Bengaluru',
    dateOfBirth: '',
    gender: '',
    nationality: '',
    languagesKnown: '',
    streetAddress: '',
    state: '',
    country: 'India',
    postalCode: '',
    headline: 'Full Stack Engineer',
    currentCompany: 'Kugelblitz',
    yearsExperience: 3,
    skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
    currentCtc: '',
    expectedCtc: '',
    noticePeriod: '30 days',
    highestDegree: '',
    fieldOfStudy: '',
    university: '',
    graduationYear: '',
    cgpaOrPercentage: '',
    workAuthorization: '',
    requiresSponsorship: false,
    willingToRelocate: true,
    workModePreference: 'Hybrid',
    disabilityStatus: '',
    veteranStatus: '',
    linkedinUrl: 'https://linkedin.com/in/devmukhija',
    githubUrl: 'https://github.com/devmukhija095',
    portfolioUrl: '',
    summary: '',
    achievements: [],
    preferredRoles: ['Full Stack Engineer'],
    preferredLocations: ['Bengaluru'],
    resumePath: '',
    resumeFilename: 'dev_resume.pdf',
    resumeMime: 'application/pdf',
    resumeSize: 1200,
    updatedAt: new Date().toISOString(),
  };
}

function createMockTransport(sent: OutreachMailMessage[]): {
  transport: MailTransport;
  verifyCalls: () => number;
} {
  let verifies = 0;
  return {
    verifyCalls: () => verifies,
    transport: {
      async verify() {
        verifies++;
        return true;
      },
      async sendMail(msg) {
        sent.push(msg);
        return { messageId: `<mock-${sent.length}@applypilot.test>` };
      },
      close() {
        // no-op
      },
    },
  };
}

function createInMemoryOutreachPgPool(): PgPoolLike {
  const users = new Map<string, Record<string, unknown>>();
  const settings = new Map<string, Record<string, unknown>>();
  const items = new Map<string, Record<string, unknown>>();

  return {
    async query(text: string, values: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (sql.startsWith('CREATE ') || sql.startsWith('ALTER ')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('SELECT * FROM public.app_users WHERE email = $1')) {
        const email = String(values[0]);
        for (const u of users.values()) {
          if (u.email === email) return { rows: [u] as never[], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('INSERT INTO public.app_users')) {
        const row = { id: values[0], email: values[1], password_hash: values[2], created_at: new Date().toISOString() };
        users.set(String(values[0]), row);
        return { rows: [row] as never[], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM public.email_outreach_settings WHERE user_id = $1')) {
        const row = settings.get(String(values[0]));
        return { rows: row ? ([row] as never[]) : [], rowCount: row ? 1 : 0 };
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
        return { rows: [row] as never[], rowCount: 1 };
      }
      if (sql.startsWith('SELECT recipient_email FROM public.email_outreach_items WHERE user_id = $1')) {
        const uid = String(values[0]);
        const rows = Array.from(items.values())
          .filter((r) => r.user_id === uid)
          .map((r) => ({ recipient_email: r.recipient_email }));
        return { rows: rows as never[], rowCount: rows.length };
      }
      if (sql.startsWith('INSERT INTO public.email_outreach_items')) {
        const uid = String(values[1]);
        const email = String(values[6]).toLowerCase();
        for (const existing of items.values()) {
          if (existing.user_id === uid && String(existing.recipient_email).toLowerCase() === email) {
            return { rows: [], rowCount: 0 };
          }
        }
        const row = {
          id: values[0],
          user_id: uid,
          platform: values[2],
          source_type: values[3],
          source_url: values[4],
          source_snippet: values[5],
          recipient_email: email,
          recipient_name: values[7],
          company: values[8],
          role: values[9],
          location: values[10],
          contact_phone: values[11],
          subject: values[12],
          body: values[13],
          status: values[14],
          used_llm: values[15],
          attached_resume_name: '',
          error_message: '',
          message_id: '',
          reply_status: 'none',
          reply_snippet: '',
          replied_at: null,
          match_score: values[16],
          match_reasons: values[17],
          sent_at: null,
          created_at: values[18],
          updated_at: values[18],
        };
        items.set(String(values[0]), row);
        return { rows: [row] as never[], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM public.email_outreach_items WHERE user_id = $1')) {
        const uid = String(values[0]);
        const status = values[1] ? String(values[1]) : null;
        const rows = Array.from(items.values())
          .filter((r) => r.user_id === uid && (!status || r.status === status))
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return { rows: rows as never[], rowCount: rows.length };
      }
      if (sql.startsWith('UPDATE public.email_outreach_items SET')) {
        const uid = String(values[0]);
        const id = String(values[1]);
        const row = items.get(id);
        if (!row || row.user_id !== uid) return { rows: [], rowCount: 0 };
        const setClause = sql.slice(sql.indexOf('SET ') + 4, sql.indexOf(' WHERE '));
        for (const part of setClause.split(',')) {
          const [col, param] = part.trim().split('=').map((x) => x.trim());
          const idx = Number((param ?? '').replace('$', '')) - 1;
          if (col && Number.isInteger(idx) && idx >= 0) {
            row[col] = values[idx];
          }
        }
        return { rows: [row] as never[], rowCount: 1 };
      }
      if (sql.startsWith('SELECT COUNT(*)::int AS count FROM public.email_outreach_items')) {
        const uid = String(values[0]);
        const since = String(values[1]);
        const count = Array.from(items.values()).filter(
          (r) => r.user_id === uid && r.status === 'sent' && r.sent_at && String(r.sent_at) >= since,
        ).length;
        return { rows: [{ count }] as never[], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM public.email_outreach_items')) {
        const uid = String(values[0]);
        const id = String(values[1]);
        const row = items.get(id);
        if (row && row.user_id === uid) {
          items.delete(id);
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    async end() {
      // no-op
    },
  };
}

test('extractEmailsFromText handles normal, obfuscated, mailto, junk, and prose safely', () => {
  const text = [
    'We are hiring a Senior React Engineer at Acme Labs.',
    'Apply at acme-labs.com or email hr@acme-labs.io.',
    'Backup: talent [at] betalabs [dot] in or hiring at gamma dot com.',
    'Do NOT email noreply@acme-labs.io, support@acme-labs.io, logo@2x.png, or self@me.com.',
    'Privacy: privacy@acme-labs.io',
  ].join('\n');

  const emails = extractEmailsFromText(text, {
    mailtoLinks: ['mailto:recruiter@delta.dev?subject=Job'],
    excludeEmails: ['self@me.com'],
  });

  assert.deepEqual(emails, [
    'recruiter@delta.dev',
    'hr@acme-labs.io',
    'talent@betalabs.in',
    'hiring@gamma.com',
  ]);
});

test('splitPostsText, extractOutreachLeadsFromPosts, parseOutreachCsv, and template rendering work cleanly', () => {
  const raw = [
    'Hiring for Full Stack Developer at Acme Labs. Contact Priya Sharma at priya@acme.io',
    '---',
    'Looking for a Backend Engineer at Zeta Systems. Mail jobs [at] zetasystems [dot] co',
  ].join('\n');

  const chunks = splitPostsText(raw);
  assert.equal(chunks.length, 2);

  const leads = extractOutreachLeadsFromPosts({
    posts: chunks.map((text) => ({ text })),
    platform: 'linkedin',
    sourceType: 'paste',
  });
  assert.equal(leads.length, 2);
  assert.equal(leads[0]!.recipientEmail, 'priya@acme.io');
  assert.equal(leads[0]!.role, 'Full Stack Developer');
  assert.equal(leads[0]!.company, 'Acme Labs');
  assert.equal(leads[0]!.recipientName, 'Priya Sharma');
  assert.equal(leads[1]!.recipientEmail, 'jobs@zetasystems.co');
  assert.equal(leads[1]!.company, 'Zeta Systems');

  const csvLeads = parseOutreachCsv(
    'email,role,company,name,snippet\n"hr@orbit.io","Frontend Engineer","Orbit, Inc.","Ananya","Urgent opening"',
    'indeed',
  );
  assert.equal(csvLeads.length, 1);
  assert.equal(csvLeads[0]!.company, 'Orbit, Inc.');
  assert.equal(csvLeads[0]!.recipientName, 'Ananya');
  assert.equal(csvLeads[0]!.platform, 'indeed');

  const rendered = renderOutreachTemplate({
    profile: makeTestProfile(),
    role: 'Senior React Developer\r\nBcc: evil@attacker.com',
    company: 'Acme Labs',
    recipientName: 'Priya Sharma',
  });
  assert.ok(!rendered.subject.includes('\n') && !rendered.subject.includes('\r'));
  assert.equal(sanitizeHeaderValue('Hello\r\nInjected: yes'), 'Hello Injected: yes');
  assert.ok(rendered.body.includes('Hi Priya,'));
  // Tailored skill ordering puts the JD-matching skill ("React") first.
  assert.ok(rendered.body.includes('React, TypeScript, Node.js, PostgreSQL'));
});

test('Email outreach API flow: encrypted SMTP, import, dedupe, resume attachment, daily cap, and auto-send', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-outreach-'));
  const sentMessages: OutreachMailMessage[] = [];
  const mock = createMockTransport(sentMessages);

  const { app } = await buildApp({
    logger: false,
    dataDir: tmpDir,
    mailTransportFactory: () => mock.transport,
    mxResolver: async () => [{ exchange: 'mx.mock.local', priority: 10 }],
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'candidate@applypilot.dev', password: 'Password123!' },
    });
    assert.equal(signup.statusCode, 201);
    const token = signup.json().user.accessToken as string;
    const headers = { authorization: `Bearer ${token}` };

    // Upload a resume so attachment verification works
    const boundary = '----ApplyPilotOutreachBoundary';
    const pdfPayload = Buffer.from('%PDF-1.4 mock resume content');
    const bodyBuf = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="candidate_resume.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
      ),
      pdfPayload,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/profile/resume',
      headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: bodyBuf,
    });
    assert.equal(uploadRes.statusCode, 200);

    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers,
      payload: {
        fullName: 'Candidate User',
        email: 'candidate@gmail.com',
        location: 'Bengaluru',
        country: 'India',
        yearsExperience: 3,
        preferredRoles: ['Frontend Engineer', 'Backend Engineer', 'Full Stack Engineer'],
        preferredLocations: ['Bengaluru', 'Remote'],
        skills: ['React', 'TypeScript', 'Node.js'],
      },
    });

    // Save SMTP settings & verify password is encrypted and never returned
    const saveRes = await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'candidate@gmail.com',
        smtpPass: 'super-secret-app-pw',
        fromName: 'Candidate User',
        fromEmail: 'candidate@gmail.com',
        templateSubject: 'Applying for {{role}}{{atCompany}} - {{candidateName}}',
        templateBody: '{{greeting}}\nInterested in {{role}}{{atCompany}}.\nResume attached.',
        sendMode: 'review',
        dailyLimit: 2,
        minDelaySeconds: 0,
        useLlmPersonalize: false,
        attachResume: true,
      },
    });
    assert.equal(saveRes.statusCode, 200);
    const savedSettings = saveRes.json().settings;
    assert.equal(savedSettings.isConfigured, true);
    assert.equal(savedSettings.hasSmtpPassword, true);
    assert.ok(!JSON.stringify(savedSettings).includes('super-secret-app-pw'));

    // Verify encrypted on disk
    const rawDisk = await fs.readFile(path.join(tmpDir, 'store.json'), 'utf8');
    assert.ok(!rawDisk.includes('super-secret-app-pw'));

    // Test SMTP connection with sample self-email
    const testRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/settings/test',
      headers,
      payload: { sendSample: true },
    });
    assert.equal(testRes.statusCode, 200);
    assert.equal(testRes.json().ok, true, `SMTP test failed: ${testRes.json().message}`);
    assert.equal(mock.verifyCalls(), 1);
    assert.equal(sentMessages.length, 1);
    sentMessages.length = 0;

    // Import 3 hiring posts + 1 duplicate + 1 noreply
    const importRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/import-text',
      headers,
      payload: {
        platform: 'linkedin',
        text: [
          'Hiring for Frontend Engineer at AlphaCorp in Bengaluru. Send CV to hr@alphacorp.io',
          '---',
          'Hiring for Backend Engineer at BetaCorp in Bengaluru. Mail jobs@betacorp.io',
          '---',
          'Looking for Full Stack Engineer at GammaCorp in Bengaluru. Mail talent@gammacorp.io',
          '---',
          'Duplicate test: hr@alphacorp.io and noreply@alphacorp.io',
        ].join('\n'),
      },
    });
    assert.equal(importRes.statusCode, 200);
    assert.equal(importRes.json().foundCount, 3);
    assert.equal(importRes.json().addedCount, 3);

    const items = importRes.json().added as Array<{ id: string; recipientEmail: string }>;
    const alpha = items.find((i) => i.recipientEmail === 'hr@alphacorp.io')!;
    const beta = items.find((i) => i.recipientEmail === 'jobs@betacorp.io')!;
    const gamma = items.find((i) => i.recipientEmail === 'talent@gammacorp.io')!;

    // Re-importing same recipient is skipped as duplicate
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'HR@ALPHACORP.IO' },
    });
    assert.equal(dupRes.statusCode, 409);

    // Edit and approve Alpha
    const editRes = await app.inject({
      method: 'PATCH',
      url: `/api/outreach/items/${alpha.id}`,
      headers,
      payload: { subject: 'Custom Alpha Subject', status: 'approved' },
    });
    assert.equal(editRes.statusCode, 200);
    assert.equal(editRes.json().item.status, 'approved');

    // In review mode, send without itemIds sends ONLY approved (Alpha), not drafts (Beta/Gamma)
    const sendApproved = await app.inject({
      method: 'POST',
      url: '/api/outreach/send',
      headers,
      payload: { allowAutoDrafts: true, skipDelay: true },
    });
    assert.equal(sendApproved.statusCode, 200);
    assert.equal(sendApproved.json().sent, 1);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0]!.to, 'hr@alphacorp.io');
    assert.equal(sentMessages[0]!.subject, 'Custom Alpha Subject');
    assert.equal(sentMessages[0]!.attachments?.[0]?.filename, 'candidate_resume.pdf');
    assert.equal(sentMessages[0]!.attachments?.[0]?.content.toString(), '%PDF-1.4 mock resume content');

    // Switch to auto-send mode: dailyLimit=2 means Beta sends and Gamma hits cap!
    await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: { sendMode: 'auto' },
    });
    const autoSendRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/send',
      headers,
      payload: { allowAutoDrafts: true, skipDelay: true },
    });
    assert.equal(autoSendRes.statusCode, 200);
    assert.equal(autoSendRes.json().sent, 1);
    assert.equal(autoSendRes.json().limitReached, true);
    assert.equal(autoSendRes.json().sentToday, 2);

    const remainingList = await app.inject({
      method: 'GET',
      url: '/api/outreach/items',
      headers,
    });
    const byId = new Map(
      (remainingList.json().items as Array<{ id: string; status: string }>).map((x) => [x.id, x.status]),
    );
    assert.equal(byId.get(alpha.id), 'sent');
    assert.ok(byId.get(beta.id) === 'sent' || byId.get(gamma.id) === 'sent');
    assert.ok(byId.get(beta.id) === 'draft' || byId.get(gamma.id) === 'draft');
  } finally {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Postgres storage mode persists email outreach settings, dedupe, updates, and daily counts', async () => {
  const pool = createInMemoryOutreachPgPool();
  const { store, app } = await buildApp({ logger: false, pgPool: pool });

  try {
    const { user } = await store.signUp('pg-outreach@example.com', 'Password123!');
    assert.ok(user);
    const saved = await store.saveEmailOutreachSettings(
      user.id,
      {
        smtpHost: 'smtp.office365.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'pg@outlook.com',
        smtpPass: 'pg-secret-pw',
        dailyLimit: 10,
        sendMode: 'review',
      },
      user.email,
    );
    assert.equal(saved.isConfigured, true);
    assert.equal(saved.hasSmtpPassword, true);
    assert.ok(!JSON.stringify(saved).includes('pg-secret-pw'));

    const created = await store.createEmailOutreachItems(user.id, [
      {
        platform: 'linkedin',
        sourceType: 'paste',
        sourceUrl: '',
        sourceSnippet: 'Hiring',
        recipientEmail: 'hr@pgcorp.io',
        recipientName: 'Neha',
        company: 'PgCorp',
        role: 'Node Engineer',
        subject: 'Subj',
        body: 'Body',
        usedLlm: false,
      },
      {
        platform: 'linkedin',
        sourceType: 'paste',
        sourceUrl: '',
        sourceSnippet: 'Duplicate',
        recipientEmail: 'HR@PGCORP.IO',
        recipientName: '',
        company: 'PgCorp',
        role: 'Node Engineer',
        subject: 'Subj',
        body: 'Body',
        usedLlm: false,
      },
    ]);
    assert.equal(created.added.length, 1);
    assert.equal(created.skippedDuplicates.length, 1);

    const id = created.added[0]!.id;
    await store.updateEmailOutreachItem(user.id, id, {
      status: 'sent',
      sentAt: new Date().toISOString(),
    });
    assert.equal(await store.countSentEmailOutreachSince(user.id, '2000-01-01T00:00:00.000Z'), 1);
    assert.equal(await store.deleteEmailOutreachItem(user.id, id), true);
  } finally {
    await app.close();
  }
});

test('Playwright scanOutreachEmails extracts emails from mock feed page and pauses on login gates', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-outreach-scan-'));
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (req.url === '/login') {
      res.end(
        '<html><head><title>Sign In</title></head><body><form action="/login"><input type="email" name="email"/><input type="password" name="password"/><button>Sign in</button></form></body></html>',
      );
      return;
    }
    res.end(`
      <html>
        <head><title>Hiring Posts</title></head>
        <body>
          <article data-urn="urn:li:activity:1">
            <strong data-author-name="1">Aarav Mehta</strong>
            <p>We are hiring a Full Stack Engineer at NovaTech. Send resume to careers@novatech.io</p>
            <a href="/posts/1">Post</a>
          </article>
          <article data-urn="urn:li:activity:2">
            <strong data-author-name="1">Rhea Kapoor</strong>
            <p>Looking for Product Engineer at PrismAI. Mail <a href="mailto:jobs@prismai.dev">jobs@prismai.dev</a> or noreply@prismai.dev</p>
          </article>
        </body>
      </html>
    `);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  const { app, agent, store } = await buildApp({ logger: false, dataDir: tmpDir });
  try {
    const { user } = await store.signUp('scanner@example.com', 'Password123!');
    assert.ok(user);
    await agent.ensureSession(user, 'linkedin', `${baseUrl}/feed`);

    const feedRes = await agent.scanOutreachEmails(user, 'linkedin', {
      mode: 'current_page',
      excludeEmails: ['scanner@example.com'],
    });
    assert.equal(feedRes.gate, 'none');
    assert.equal(feedRes.leads.length, 2);
    assert.deepEqual(
      feedRes.leads.map((l) => l.recipientEmail).sort(),
      ['careers@novatech.io', 'jobs@prismai.dev'],
    );
    const nova = feedRes.leads.find((l) => l.recipientEmail === 'careers@novatech.io')!;
    assert.equal(nova.recipientName, 'Aarav Mehta');
    assert.equal(nova.company, 'NovaTech');

    await agent.navigate(user, 'linkedin', `${baseUrl}/login`);
    const loginRes = await agent.scanOutreachEmails(user, 'linkedin', { mode: 'current_page' });
    assert.equal(loginRes.gate, 'login');
    assert.equal(loginRes.leads.length, 0);
  } finally {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
