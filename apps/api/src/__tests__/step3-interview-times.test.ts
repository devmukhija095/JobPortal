import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import type { ImapClientFactory } from '../services/imap-sync.service.js';
import {
  buildInterviewCalendarIcs,
  extractInterviewTime,
  extractInterviewTimestamp,
  recomputeSavedInterviewTime,
} from '../services/reply-intelligence.service.js';

// Reference: Monday 28 December 2026, 09:00 AM IST (= 03:30 UTC)
const REF_DEC28 = new Date('2026-12-28T03:30:00.000Z');
// Reference: Tuesday 14 July 2026, 10:00 UTC (US EDT active, -04:00)
const REF_JULY = new Date('2026-07-14T10:00:00.000Z');

test('Step 3: 25 real-style sentences parse accurately or return not clear (never wrong)', () => {
  const cases: Array<{
    text: string;
    ref?: Date;
    tz?: string;
    expectedIso: string | null;
    expectedSure?: boolean;
  }> = [
    // Exact examples from correction plan
    { text: 'Can we meet on January 15 at 11:00 AM IST?', expectedIso: '2027-01-15T05:30:00.000Z', expectedSure: true },
    { text: 'Interview scheduled for 15 January at 11:00 AM', expectedIso: '2027-01-15T05:30:00.000Z', expectedSure: true },
    { text: 'Let us speak on 15/01/2027 at 11 am', expectedIso: '2027-01-15T05:30:00.000Z', expectedSure: true },
    { text: 'Are you free Tuesday at 11:00 AM?', expectedIso: '2026-12-29T05:30:00.000Z', expectedSure: false },
    { text: 'Quick call tomorrow at 4 pm', expectedIso: '2026-12-29T10:30:00.000Z', expectedSure: true },
    { text: 'Let us catch up next week some time.', expectedIso: null },

    // Turn of the year & year inference (never in the past)
    { text: 'Round 1 on Jan 2 at 10:30 AM IST', expectedIso: '2027-01-02T05:00:00.000Z', expectedSure: true },
    { text: 'On 5 Feb at 3:15 PM IST', expectedIso: '2027-02-05T09:45:00.000Z', expectedSure: true },
    { text: 'December 30, 2026 at 2:00 PM IST', expectedIso: '2026-12-30T08:30:00.000Z', expectedSure: true },
    { text: '31 Dec at 9 am IST', expectedIso: '2026-12-31T03:30:00.000Z', expectedSure: true },
    { text: '2027-01-10 15:00 IST', expectedIso: '2027-01-10T09:30:00.000Z', expectedSure: true },
    { text: '2027-01-10T15:00:00Z', expectedIso: '2027-01-10T15:00:00.000Z', expectedSure: true },

    // Day-first numeric & ordinal variations
    { text: 'Slot: 20-01-2027 14:30 IST', expectedIso: '2027-01-20T09:00:00.000Z', expectedSure: true },
    { text: '3rd January at 12:00 PM IST', expectedIso: '2027-01-03T06:30:00.000Z', expectedSure: true },
    { text: 'Feb 12th, 2027 at 12:15 AM IST', expectedIso: '2027-02-11T18:45:00.000Z', expectedSure: true },

    // Time zones: GMT, UTC, US EST (winter) & US EDT/ET/PT (summer DST!)
    { text: 'January 15 at 11:00 AM GMT', expectedIso: '2027-01-15T11:00:00.000Z', expectedSure: true },
    { text: 'January 15 at 11:00 AM UTC', expectedIso: '2027-01-15T11:00:00.000Z', expectedSure: true },
    { text: 'January 15 at 10:00 AM EST', expectedIso: '2027-01-15T15:00:00.000Z', expectedSure: true },
    { text: 'January 15 at 10:00 AM ET', expectedIso: '2027-01-15T15:00:00.000Z', expectedSure: true },
    { text: 'July 20 at 10:00 AM ET', ref: REF_JULY, expectedIso: '2026-07-20T14:00:00.000Z', expectedSure: true },
    { text: 'July 20 at 10:00 AM PT', ref: REF_JULY, expectedIso: '2026-07-20T17:00:00.000Z', expectedSure: true },
    { text: 'January 15 at 10:00 AM PST', expectedIso: '2027-01-15T18:00:00.000Z', expectedSure: true },

    // Today & weekdays without clear exact dates -> please check
    { text: 'Can we talk today at 6 pm?', expectedIso: '2026-12-28T12:30:00.000Z', expectedSure: true },
    { text: 'How about Friday at 2:30 PM?', expectedIso: '2027-01-01T09:00:00.000Z', expectedSure: false },

    // Vague / invalid dates -> never invent a time
    { text: 'We will share a slot sometime early next month.', expectedIso: null },
  ];

  assert.equal(cases.length, 25);
  for (const c of cases) {
    const parsed = extractInterviewTime(c.text, c.ref ?? REF_DEC28, c.tz ?? 'Asia/Kolkata');
    assert.equal(
      parsed.iso,
      c.expectedIso,
      `For "${c.text}": expected ${c.expectedIso}, got ${parsed.iso}`,
    );
    if (c.expectedSure !== undefined && c.expectedIso !== null) {
      assert.equal(
        parsed.sure,
        c.expectedSure,
        `For "${c.text}": expected sure=${c.expectedSure}, got ${parsed.sure}`,
      );
    }
  }

  // Invalid calendar date rejected cleanly
  assert.equal(extractInterviewTimestamp('2027-02-30 at 11:00 AM IST', REF_DEC28, 'Asia/Kolkata'), null);
});

test('Step 3: buildInterviewCalendarIcs refuses to invent a date when startIso is missing', () => {
  assert.throws(
    () =>
      buildInterviewCalendarIcs({
        id: 'itm-missing',
        company: 'Acme',
        role: 'Dev',
        recruiterEmail: 'hr@acme.io',
        startIso: null,
      }),
    /date/i,
  );
});

test('Step 3: recomputeSavedInterviewTime updates auto-parsed timestamps but preserves user-typed ones', () => {
  const autoRecomputed = recomputeSavedInterviewTime({
    replySnippet: 'Interview on January 15 at 11:00 AM IST',
    existingInterviewAt: '2026-01-15T11:00:00.000Z',
    manualOverride: false,
    referenceDate: REF_DEC28,
    timeZone: 'Asia/Kolkata',
  });
  assert.equal(autoRecomputed.interviewAt, '2027-01-15T05:30:00.000Z');
  assert.equal(autoRecomputed.sure, true);

  const manualPreserved = recomputeSavedInterviewTime({
    replySnippet: 'Interview on January 15 at 11:00 AM IST',
    existingInterviewAt: '2027-01-18T10:00:00.000Z',
    manualOverride: true,
    referenceDate: REF_DEC28,
    timeZone: 'Asia/Kolkata',
  });
  assert.equal(manualPreserved.interviewAt, '2027-01-18T10:00:00.000Z');
});

test('Step 3: imap-sync passes automationTimezone when parsing interview invite replies', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step3-imap-'));
  const imapClientFactory: ImapClientFactory = () => ({
    async fetchRecentMessages() {
      return [
        {
          uid: 1,
          from: 'hr@acmecorp.io',
          subject: 'Interview invite',
          date: REF_DEC28,
          inReplyTo: '<orig-1@test>',
          references: ['<orig-1@test>'],
          textPreview: 'Can we meet on 15 January at 11:00 AM?',
        },
      ];
    },
    async close() {},
  });

  const { app, store } = await buildApp({
    logger: false,
    dataDir,
    imapClientFactory,
    enableScheduler: false,
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'step3@example.com', password: 'Password123!' },
    });
    const token = signup.json().user.accessToken as string;
    const headers = { authorization: `Bearer ${token}` };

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
        imapSyncEnabled: true,
        automationTimezone: 'Asia/Kolkata',
      },
    });

    const user = (await store.verifyToken(token))!;
    const created = await store.createEmailOutreachItems(user.id, [
      {
        platform: 'linkedin',
        sourceType: 'manual',
        sourceUrl: '',
        sourceSnippet: 'Hiring',
        recipientEmail: 'hr@acmecorp.io',
        recipientName: 'Priya',
        company: 'Acme',
        role: 'React Dev',
        location: 'Pune',
        contactPhone: '',
        subject: 'Hi',
        body: 'Body',
        status: 'sent',
        usedLlm: false,
        matchScore: 80,
        matchReasons: [],
      },
    ]);
    await store.updateEmailOutreachItem(user.id, created.added[0]!.id, {
      status: 'sent',
      messageId: '<orig-1@test>',
      sentAt: REF_DEC28.toISOString(),
    });

    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/sync-replies',
      headers,
    });
    assert.equal(syncRes.statusCode, 200);
    assert.equal(syncRes.json().replied, 1);

    const updated = (await store.listEmailOutreachItems(user.id))[0]!;
    // 15 January at 11:00 AM IST = 2027-01-15T05:30:00.000Z
    assert.equal(updated.interviewAt, '2027-01-15T05:30:00.000Z');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
