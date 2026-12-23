import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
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
  'iimjobs',
  'internshala',
  'foundit',
  'hirist',
  'glassdoor',
  'company_ats',
];
const HUMAN_PAUSE_STATUSES: JobStatus[] = ['waiting_captcha', 'waiting_login', 'waiting_review'];

test('supported platforms, human pause statuses, and ApplyPilot UI components exist', () => {
  assert.equal(SUPPORTED_PLATFORMS.length, 14);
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
