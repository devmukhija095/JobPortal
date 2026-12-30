import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decodeLiveFrame } from '../lib/live-frame.js';
import type { JobStatus, PlatformName } from '../types.js';

const SUPPORTED_PLATFORMS: PlatformName[] = [
  'linkedin',
  'workatastartup',
  'instahyre',
  'wellfound',
  'cutshort',
  'weekday',
  'naukri',
  'indeed',
  'simplyhired',
  'shine',
  'timesjobs',
  'dice',
  'builtin',
  'ziprecruiter',
  'iimjobs',
  'internshala',
  'foundit',
  'hirist',
  'glassdoor',
  'company_ats',
];
const HUMAN_PAUSE_STATUSES: JobStatus[] = ['waiting_captcha', 'waiting_login', 'waiting_review'];

test('supported platforms, human pause statuses, and ApplyPilot UI components exist', () => {
  assert.equal(SUPPORTED_PLATFORMS.length, 20);
  assert.equal(HUMAN_PAUSE_STATUSES.includes('waiting_captcha'), true);

  const srcRoot = path.resolve(import.meta.dirname, '..');
  for (const rel of [
    'components/SplashScreen.tsx',
    'components/BrandMark.tsx',
    'components/AgentConfigModal.tsx',
    'components/PlatformBadge.tsx',
    'components/StepHeader.tsx',
    'components/SetupChecklistBanner.tsx',
    'components/ApplicationDetailDrawer.tsx',
    'pages/LoginPage.tsx',
    'pages/ProfilePage.tsx',
    'pages/PlatformSelectPage.tsx',
    'pages/PlatformAgentStudioPage.tsx',
    'pages/DashboardPage.tsx',
    'pages/SettingsPage.tsx',
    'pages/EmailOutreachPage.tsx',
    'pages/WorkspacePage.tsx',
  ]) {
    assert.ok(fs.existsSync(path.join(srcRoot, rel)), `Missing ${rel}`);
  }
});

test('PlatformAgentStudioPage binds viewport wheel listener with passive: false', () => {
  const studioPath = path.resolve(import.meta.dirname, '..', 'pages', 'PlatformAgentStudioPage.tsx');
  const source = fs.readFileSync(studioPath, 'utf8');
  assert.doesNotMatch(source, /onWheel=\{handleViewportWheel\}/);
  assert.match(source, /addEventListener\(\s*'wheel'[\s\S]{0,160}passive:\s*false/);
});

test('a live picture message is read as details and JPEG, and broken ones are ignored', () => {
  const meta = new TextEncoder().encode(JSON.stringify({ url: 'https://jobs.example/é' }));
  const message = new Uint8Array(4 + meta.length + 3);
  new DataView(message.buffer).setUint32(0, meta.length);
  message.set(meta, 4);
  message.set([0xff, 0xd8, 7], 4 + meta.length);
  const frame = decodeLiveFrame(message.buffer);
  assert.equal(frame?.url, 'https://jobs.example/é');
  assert.deepEqual([...frame!.jpeg], [0xff, 0xd8, 7]);
  assert.equal(decodeLiveFrame(new ArrayBuffer(2)), null);
  assert.equal(decodeLiveFrame(new Uint8Array([0, 0, 0, 99, 1]).buffer), null);
});
