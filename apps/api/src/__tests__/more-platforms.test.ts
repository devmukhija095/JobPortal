import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPortalSignals } from '../services/captcha-detector.js';
import { getPlatformAdapter } from '../services/platform-registry.js';
import { PLATFORM_IDS } from '../types.js';

const NEW_PLATFORMS = ['simplyhired', 'shine', 'timesjobs', 'dice', 'builtin', 'ziprecruiter'] as const;

test('PLATFORM_IDS and PLATFORM_REGISTRY include SimplyHired and 5 additional genuine portals', () => {
  assert.equal(PLATFORM_IDS.length, 20);
  for (const id of NEW_PLATFORMS) {
    assert.ok(PLATFORM_IDS.includes(id), `Missing ${id} in PLATFORM_IDS`);
    const adapter = getPlatformAdapter(id);
    assert.equal(adapter.id, id);
    assert.equal(adapter.supportsSearch, true);
    assert.ok(adapter.extraction.cardSelectors.length > 0, `${id} needs cardSelectors`);
    assert.ok(adapter.extraction.linkSelectors.length > 0, `${id} needs linkSelectors`);
    assert.ok(adapter.applyButtonSelectors.length > 0, `${id} needs applyButtonSelectors`);
  }
});

test('new platform search URLs use verified current paths and encode query/location cleanly', () => {
  assert.equal(
    getPlatformAdapter('simplyhired').buildSearchUrl('React Developer', 'Pune'),
    'https://www.simplyhired.co.in/search?q=React+Developer&l=Pune',
  );
  assert.equal(
    getPlatformAdapter('simplyhired').buildFallbackSearchUrls?.('React Developer', 'Pune')[0],
    'https://www.simplyhired.com/search?q=React+Developer&l=Pune',
  );
  assert.equal(
    getPlatformAdapter('shine').buildSearchUrl('Frontend Developer Fresher', 'Pune'),
    'https://www.shine.com/job-search/frontend-developer-jobs-in-pune',
  );
  const tjUrl = getPlatformAdapter('timesjobs').buildSearchUrl('React Developer', 'Bengaluru');
  assert.match(tjUrl, /^https:\/\/www\.timesjobs\.com\/job-search\?/);
  assert.doesNotMatch(tjUrl, /\/candidate\/job-search\.html/);
  assert.equal(
    getPlatformAdapter('dice').buildSearchUrl('Node.js Developer', 'Remote'),
    'https://www.dice.com/jobs?q=Node.js+Developer&location=Remote',
  );
  assert.equal(
    getPlatformAdapter('builtin').buildSearchUrl('Full Stack Developer', 'Remote'),
    'https://builtin.com/jobs/remote?search=Full+Stack+Developer',
  );
  assert.equal(
    getPlatformAdapter('ziprecruiter').buildSearchUrl('Software Engineer', 'Remote'),
    'https://www.ziprecruiter.com/jobs-search?search=Software+Engineer&location=Remote',
  );
});

test('captcha-detector recognizes login walls on newly added job platforms', () => {
  for (const url of [
    'https://www.shine.com/myshine/login/',
    'https://www.timesjobs.com/candidate/login.html',
    'https://www.dice.com/dashboard/login',
    'https://builtin.com/auth/login',
    'https://www.ziprecruiter.com/authn/login',
  ]) {
    const gate = classifyPortalSignals({
      url,
      title: 'Sign in',
      bodyTextSample: '',
      hasVisibleCaptchaIframe: false,
      hasAnyCaptchaIframe: false,
      hasCaptchaTokenField: false,
      hasLoginForm: false,
    });
    assert.equal(gate.kind, 'login', `Expected login wall for ${url}`);
  }
});
