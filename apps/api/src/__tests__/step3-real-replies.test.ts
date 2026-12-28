import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import {
  parseEmailBody,
  type ImapClientFactory,
  type ImapFetchedMessage,
} from '../services/imap-sync.service.js';
import { extractInterviewTime } from '../services/interview-time.js';

// Monday 28 December 2026, 9:00 in India.
const NOW = new Date('2026-12-28T03:30:00.000Z');
const inIndia = (iso: string | null) =>
  iso
    ? new Date(iso)
        .toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' })
        .replace(',', '')
    : null;

type Case = [text: string, want: string | null, sure?: boolean];

function check(cases: Case[]): void {
  const wrong = cases
    .map(([text, want, sure]) => {
      const r = extractInterviewTime(text, NOW, 'Asia/Kolkata');
      return { text, want, sure, got: inIndia(r.iso), gotSure: r.sure };
    })
    .filter((c) => c.got !== c.want || (c.sure !== undefined && c.gotSure !== c.sure));
  assert.deepEqual(wrong, []);
}

test('Step 3: every common way of writing a time is read', () => {
  check([
    ['Interview on 15 January at 11 a.m.', '2027-01-15 11:00', true],
    ['Interview on 15 January at 3 p.m. IST', '2027-01-15 15:00', true],
    ['Interview at 3 pm on 15 January', '2027-01-15 15:00', true],
    ['Your interview is on Friday, 15 January 2027, 11:00 AM - 11:30 AM IST', '2027-01-15 11:00', true],
    ['15th Jan (Friday) at 4:30 PM', '2027-01-15 16:30', true],
    ['15 January from 2 pm to 3 pm', '2027-01-15 14:00', true],
    ['15 January, 3-4 pm', '2027-01-15 15:00', true],
    ['15 January, 11 am - 1 pm', '2027-01-15 11:00', true],
    ['15 January, 11-1 pm', '2027-01-15 11:00', true],
    ['15 January at 11.30 am', '2027-01-15 11:30', true],
    ['15 January 2027, 1500 hrs', '2027-01-15 15:00', true],
    ['15 Jan 2027 15:00 hrs IST', '2027-01-15 15:00', true],
    ['15/1/27 at 11 am', '2027-01-15 11:00', true],
    ['15.01.2027 at 11 am', '2027-01-15 11:00', true],
    ['01/15/2027 at 11 am', '2027-01-15 11:00', true],
    ['Interview on 15 January at 12 noon', '2027-01-15 12:00', true],
    ['Day after tomorrow at 4 pm', '2026-12-30 16:00', true],
    ['Interview: Wednesday at 11 a.m. IST', '2026-12-30 11:00', false],
    ['Date: 15 January 2027 Time: 11:00 AM Venue: Pune', '2027-01-15 11:00', true],
  ]);
});

test('Step 3: time zones with hours are not read as plain GMT', () => {
  check([
    ['15 January at 11:00 AM GMT+5:30', '2027-01-15 11:00', true],
    ['15 January at 11:00 AM UTC+05:30', '2027-01-15 11:00', true],
    ['15 January at 11:00 AM (GMT +5:30)', '2027-01-15 11:00', true],
    ['15 January at 11:00 AM GMT', '2027-01-15 16:30', true],
    ['15 January, 10:00 AM - 10:30 AM EST', '2027-01-15 20:30', true],
    ['15 January at 10 am Eastern Time', '2027-01-15 20:30', true],
    ['15 January at 10 am Singapore time', '2027-01-15 07:30', true],
  ]);
});

test('Step 3: other dates in the reply are not taken for the interview', () => {
  check([
    ['Thank you for applying on 20 December. Interview on 5 January at 3 pm.', '2027-01-05 15:00', true],
    ['On 24 December 2026 you applied. We would like to talk on 6 January 2027 at 2 pm', '2027-01-06 14:00', true],
    ['Your interview on 5 January is cancelled. New date 8 January at 3 pm', '2027-01-08 15:00', true],
    ['Joining date 1 March 2027. Interview tomorrow at 4 pm', '2026-12-29 16:00', true],
    ['We received your mail today at 8 am. Can we talk tomorrow at 4 pm?', '2026-12-29 16:00', true],
    ['Please send your documents by 2 January at 5 pm. The interview is on 4 January at 10 am.', '2027-01-04 10:00', true],
    ['We received your CV on 12 May 2026. No interview date yet', null],
    ['Your interview on 5 January at 3 pm is cancelled.', null],
    ['Have a great Monday!', null],
    ['Interview on the 15th at 11 am', null],
  ]);
});

test('Step 3: the older email under a reply is never read', () => {
  const old = 'Hi, I am applying. I am free on 30 December at 9 am.';
  check([
    [`Let's have a quick call on Friday at 3 pm. On Mon, Dec 28, 2026 at 9:00 AM Test User <me@gmail.com> wrote: > ${old}`, '2027-01-01 15:00', false],
    [`Can we do an interview tomorrow at 4 pm? On Mon, 28 Dec 2026 at 09:00, Test User wrote: ${old}`, '2026-12-29 16:00', true],
    [`Interview on 6 January at 2 pm. From: Test User Sent: 30 December 2026 09:00 To: HR Subject: Hi ${old}`, '2027-01-06 14:00', true],
    [`Thanks, we will come back to you. -----Original Message----- ${old}`, null],
    [`Noted.\n\n> ${old}`, null],
    [`On Mon, 28 Dec 2026 at 09:00, Test User wrote:\n> ${old}\n\nCan we meet tomorrow at 4 pm?`, '2026-12-29 16:00', true],
  ]);
});

test('Step 3: a date without a time, or a choice of times, is never presented as certain', () => {
  const dateOnly = extractInterviewTime('Interview is on 15 January', NOW, 'Asia/Kolkata');
  assert.equal(dateOnly.iso, null, 'No time was given, so no time may be invented');
  assert.equal(dateOnly.dateOnly, '2027-01-15');
  assert.equal(dateOnly.sure, false);
  check([
    ['15 January at 11 am or 16 January at 2 pm, please choose', '2027-01-15 11:00', false],
    ['15 January at 3:00', '2027-01-15 15:00', false],
    ['Friday, 14 January 2027 at 3 pm', '2027-01-14 15:00', false],
    ['05/01/2027 at 3 pm', '2027-01-05 15:00', false],
  ]);
});

test('Step 3: encoded emails are turned into readable text', () => {
  const text = 'Hello – your interview is on 15 January at 11 a.m.';
  const base64 = [
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text, 'utf8').toString('base64'),
    '--b1',
    'Content-Type: text/html; charset="UTF-8"',
    '',
    '<p>ignored</p>',
    '--b1--',
  ].join('\r\n');
  assert.equal(parseEmailBody(base64), text);
  const quoted = [
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hello =E2=80=93 your interview is on 15 Janu=',
    'ary at 11 a.m.',
  ].join('\r\n');
  assert.equal(parseEmailBody(quoted), text);
  const html = ['Content-Type: text/html; charset=utf-8', '', '<style>p{}</style><p>Hello &ndash; tea &amp; talk</p>'].join('\r\n');
  assert.equal(parseEmailBody(html), 'Hello – tea & talk');
});

test('Step 3: a later reply updates the time, a thank-you keeps it, and your own time always stays', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step3-replies-'));
  const inbox: ImapFetchedMessage[] = [];
  const say = (textPreview: string, date: string) =>
    inbox.push({
      uid: inbox.length + 1,
      from: 'hr@acme.io',
      subject: 'Re: Application',
      date: new Date(date),
      inReplyTo: '<m1@test>',
      references: ['<m1@test>'],
      textPreview,
    });
  const imapClientFactory: ImapClientFactory = () => ({
    async fetchRecentMessages() {
      return inbox;
    },
    async close() {},
  });
  const { app, store } = await buildApp({ logger: false, dataDir, imapClientFactory, enableScheduler: false });
  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'replies@example.com', password: 'Password123!' },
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
        automationTimezone: 'Asia/Kolkata',
      },
    });
    const user = (await store.verifyToken(token))!;
    const added = await app.inject({
      method: 'POST',
      url: '/api/outreach/items/manual',
      headers,
      payload: { recipientEmail: 'hr@acme.io', company: 'Acme', role: 'Developer', location: 'Pune' },
    });
    const id = added.json().item.id as string;
    await store.updateEmailOutreachItem(user.id, id, {
      status: 'sent',
      messageId: '<m1@test>',
      sentAt: '2026-12-26T04:00:00.000Z',
    });
    const sync = async () => {
      const res = await app.inject({ method: 'POST', url: '/api/outreach/sync-replies', headers });
      assert.equal(res.json().ok, true, res.body);
      return res.json().replied as number;
    };
    const shown = async () => {
      const res = await app.inject({ method: 'GET', url: '/api/dashboard/summary', headers });
      const entry = res
        .json()
        .byDate.flatMap((b: { applications: Array<Record<string, unknown>> }) => b.applications)
        .find((a: { id: string }) => a.id === id);
      return { at: inIndia(entry.interviewAt), sure: entry.interviewTimeSure, by: entry.interviewSource };
    };

    say('Thanks for your mail. We will come back to you.', '2026-12-28T03:30:00.000Z');
    assert.equal(await sync(), 1);
    assert.equal((await shown()).at, null);

    say('Can we have an interview on 15 January at 11 a.m.?', '2026-12-28T05:30:00.000Z');
    assert.equal(await sync(), 1, 'The second reply must be read too');
    assert.deepEqual(await shown(), { at: '2027-01-15 11:00', sure: true, by: 'auto' });
    assert.equal(await sync(), 0, 'Nothing new');

    say('Great, thank you!', '2026-12-28T06:30:00.000Z');
    await sync();
    assert.equal((await shown()).at, '2027-01-15 11:00', 'A thank-you must not remove the interview');

    const typed = await app.inject({
      method: 'PUT',
      url: `/api/outreach/items/${id}/interview`,
      headers,
      payload: { localTime: '2027-01-18T16:30' },
    });
    assert.equal(typed.statusCode, 200, typed.body);
    assert.deepEqual(await shown(), { at: '2027-01-18 16:30', sure: true, by: 'user' });

    say('Reminder: interview on 15 January at 11 a.m.', '2026-12-28T07:30:00.000Z');
    await sync();
    assert.equal((await shown()).at, '2027-01-18 16:30', 'A time you typed is never changed');

    const cleared = await app.inject({
      method: 'PUT',
      url: `/api/outreach/items/${id}/interview`,
      headers,
      payload: { localTime: '' },
    });
    assert.equal(cleared.statusCode, 200);
    assert.equal((await shown()).at, null);

    const bad = await app.inject({
      method: 'PUT',
      url: `/api/outreach/items/${id}/interview`,
      headers,
      payload: { localTime: '2027-02-30T10:00' },
    });
    assert.equal(bad.statusCode, 400);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
