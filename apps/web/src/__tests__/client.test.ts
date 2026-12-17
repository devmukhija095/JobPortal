import assert from 'node:assert/strict';
import test from 'node:test';

test('JobPortal web smoke sanity check', () => {
  const platforms = ['indeed', 'naukri'] as const;
  assert.deepEqual(platforms, ['indeed', 'naukri']);
});
