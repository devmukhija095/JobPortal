import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeSearchResult,
  describeSendResult,
  jobCheckReason,
  toLocalDateTimeValue,
} from '../lib/ui-format.js';
import type { EmailOutreachSendSummary } from '../types.js';

test('an interview time is shown in the box at your own time zone', () => {
  assert.equal(toLocalDateTimeValue('2027-01-15T05:30:00.000Z', 'Asia/Kolkata'), '2027-01-15T11:00');
  assert.equal(toLocalDateTimeValue('2027-01-14T20:00:00.000Z', 'Asia/Kolkata'), '2027-01-15T01:30');
  assert.equal(toLocalDateTimeValue(null, 'Asia/Kolkata'), '');
});

test('a search says how many jobs are ready and how many need a check', () => {
  const found = 'Found 3 matching job(s) on Naukri.';
  assert.equal(
    describeSearchResult({ message: found, importedCount: 3, toCheckCount: 1 }),
    `${found} 2 added to your queue. 1 marked "Check first", because the app is not sure it fits you.`,
  );
  assert.equal(describeSearchResult({ message: found, importedCount: 3 }), `${found} 3 added to your queue.`);
  assert.match(describeSearchResult({ message: found, importedCount: 0 }), /in your list already/);
  assert.equal(jobCheckReason('Please check: Location is not listed.\nBuild React apps'), 'Location is not listed.');
  assert.equal(jobCheckReason('Build React apps'), '');
});

test('after sending, the message names what was not sent', () => {
  const text = describeSendResult({
    sent: 1,
    failed: 0,
    skipped: 0,
    awaitingApproval: 1,
    limitReached: false,
    notAppliedItems: [
      { id: '1', email: 'hr@acme.io', company: 'Acme', role: 'Developer', reason: 'Location is not listed.', status: 'needs_review' },
    ] as unknown as EmailOutreachSendSummary['notAppliedItems'],
  });
  assert.equal(text, '1 sent, 1 waiting for your approval. Acme: Location is not listed.');
});
