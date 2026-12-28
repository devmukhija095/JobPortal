import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import { crawlPublicAtsBoards, parseJobAlertEmails } from '../services/discovery.service.js';
import { evaluateJobFit } from '../services/job-fit.service.js';
import { profileForSearch, splitSearchQuery } from '../services/job-search.service.js';
import type { CandidateProfile } from '../types.js';

function puneFresher(): CandidateProfile {
  const p = defaultProfile('u1', 'me@example.com');
  p.preferredRoles = ['Frontend Developer', 'React Developer'];
  p.skills = ['React', 'TypeScript', 'JavaScript', 'CSS'];
  p.yearsExperience = 0;
  p.location = 'Pune, India';
  p.country = 'India';
  return p;
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

test('Step 4: titles with years, "in Test" and "Associate" are split correctly', () => {
  const cases: Array<[string, string, string | null, string]> = [
    ['Software Engineer in Test', 'Software Engineer in Test', null, ''],
    ['Software Engineer in Test in Pune', 'Software Engineer in Test', null, 'Pune'],
    ['Frontend Developer (0-2 years)', 'Frontend Developer', 'fresher', ''],
    ['React Developer 1 year experience', 'React Developer', 'fresher', ''],
    ['React Developer with 5+ years of experience in Pune', 'React Developer', null, 'Pune'],
    ['Associate Product Manager', 'Associate Product Manager', null, ''],
    ['Associate Software Engineer', 'Software Engineer', 'junior', ''],
    ['Graduate Engineer Trainee', 'Graduate Engineer Trainee', 'fresher', ''],
    ['Frontend Developer Fresher in Pune', 'Frontend Developer', 'fresher', 'Pune'],
  ];
  for (const [text, role, level, location] of cases) {
    assert.deepEqual(splitSearchQuery(text), { role, level, location }, text);
  }
});

test('Step 4: a search you typed is checked against what you typed, not against your profile titles', () => {
  const profile = puneFresher();
  const fit = (query: string, place: string, title: string, location: string) =>
    evaluateJobFit({
      profile: profileForSearch(profile, query, place),
      title,
      company: 'Acme',
      location,
      minMatchScore: 0,
    }).verdict;
  assert.equal(fit('Data Analyst', 'Pune', 'Data Analyst', 'Pune, India'), 'fits');
  assert.equal(fit('Data Analyst', 'Pune', 'Senior Data Analyst', 'Pune, India'), 'does_not_fit');
  assert.equal(fit('Data Analyst', 'Pune', 'Frontend Developer', 'Pune, India'), 'does_not_fit');
  assert.equal(fit('Frontend Developer', 'London', 'Frontend Developer', 'London, UK'), 'fits');
  assert.equal(fit('Frontend Developer', '', 'Frontend Developer', 'London, UK'), 'does_not_fit');
  // Your own title keeps your other titles too.
  assert.deepEqual(profileForSearch(profile, 'React Developer', '').preferredRoles, profile.preferredRoles);
  assert.deepEqual(profileForSearch(profile, 'Data Analyst', '').preferredRoles, ['Data Analyst']);
});

test('Step 5: the whole job text on a company board is checked, also when the years are at the end', async () => {
  const filler = 'We build nice products for shops and people. '.repeat(60);
  const { jobs } = await crawlPublicAtsBoards({
    targets: ['greenhouse:acme'],
    profile: puneFresher(),
    fetchFn: (async () =>
      json({
        jobs: [
          { title: 'Frontend Developer', location: { name: 'Pune, India' }, absolute_url: 'https://x.io/1', content: `${filler} Minimum 5 years of experience with React.` },
          { title: 'Frontend Developer', location: { name: 'Pune, India' }, absolute_url: 'https://x.io/2', content: `${filler} Freshers can apply. React.` },
        ],
      })) as typeof fetch,
  });
  assert.deepEqual(jobs.map((j) => j.jobUrl), ['https://x.io/2']);
  assert.ok(jobs[0]!.description.length <= 1500);
});

test('Step 5: every link in a job alert email gets its own title and is checked', () => {
  const profile = puneFresher();
  const alert = {
    from: 'jobalerts-noreply@linkedin.com',
    subject: 'Your job alert for frontend developer',
    date: new Date(),
    textPreview: [
      'Your job alert for frontend developer in Pune',
      '',
      'Frontend Developer',
      'Alpha Web',
      'Pune, Maharashtra, India',
      'View job: https://www.linkedin.com/comm/jobs/view/111/?trk=a',
      '',
      '---------------------------------------------------------',
      '',
      'Senior Java Developer',
      'Beta Soft',
      'Pune, Maharashtra, India',
      'View job: https://www.linkedin.com/comm/jobs/view/222/?trk=b',
      '',
      'React Developer',
      'Gamma Apps',
      'Dublin, Ireland',
      'View job: https://www.linkedin.com/comm/jobs/view/333/?trk=c',
      '',
      'React Developer',
      'Delta',
      'Pune, India',
      'View job: https://www.linkedin.com/comm/jobs/view/444/?trk=d',
    ].join('\n'),
  };
  const { jobs } = parseJobAlertEmails({
    messages: [alert],
    profile,
    existingApplications: [{ company: 'Delta', title: 'React Developer' }],
  });
  assert.deepEqual(
    jobs.map((j) => [j.title, j.company, j.location, j.fitVerdict]),
    [['Frontend Developer', 'Alpha Web', 'Pune, Maharashtra, India', 'fits']],
  );
  const unnamed = parseJobAlertEmails({
    messages: [
      {
        ...alert,
        textPreview: 'New jobs https://www.linkedin.com/comm/jobs/view/555/ https://www.linkedin.com/comm/jobs/view/666/',
      },
    ],
    profile,
  });
  assert.deepEqual(unnamed.jobs.map((j) => j.fitVerdict), ['not_sure', 'not_sure']);
});

test('Step 5: unclear jobs wait with their reason, and a job you applied to is not saved again', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step5-save-'));
  const board = {
    jobs: [
      { title: 'Frontend Developer', location: { name: 'Pune, India' }, absolute_url: 'https://boards.greenhouse.io/acme/jobs/1', content: 'React and TypeScript. Freshers can apply.' },
      { title: 'Frontend Engineer', location: { name: 'Remote' }, absolute_url: 'https://boards.greenhouse.io/acme/jobs/2', content: 'React and TypeScript.' },
      { title: 'React Developer', location: { name: 'Pune, India' }, absolute_url: 'https://boards.greenhouse.io/acme/jobs/3?gh_src=abc', content: 'React and TypeScript.' },
    ],
  };
  const { app, store, scheduler } = await buildApp({
    logger: false,
    dataDir,
    enableScheduler: false,
    fetchFn: (async () => json(board)) as typeof fetch,
  });
  try {
    const { user } = await store.signUp('save@example.com', 'password123');
    assert.ok(user);
    await store.upsertProfile(user, { ...puneFresher(), email: user.email });
    const [old] = await store.createJobs(user, [
      { platform: 'company_ats', title: 'React Developer', company: 'acme', location: 'Pune', jobUrl: 'https://boards.greenhouse.io/acme/jobs/3' },
    ]);
    await store.updateJob(user, old!.id, { status: 'applied' });

    const view = async () =>
      (await store.listJobs(user))
        .filter((j) => j.status !== 'applied')
        .map((j) => [j.jobUrl.split('/').pop(), j.status])
        .sort();
    const headers = { authorization: `Bearer ${user.accessToken}` };
    const res = await app.inject({
      method: 'POST',
      url: '/api/discovery/ats',
      headers,
      payload: { targets: ['greenhouse:acme'], saveJobs: true, draftEmails: false },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(await view(), [['1', 'queued'], ['2', 'saved']]);
    const waiting = (await store.listJobs(user)).find((j) => j.status === 'saved')!;
    assert.match(waiting.description, /^Please check: Remote job does not say/);

    // The automatic run follows the same rules.
    for (const j of await store.listJobs(user)) if (j.status !== 'applied') await store.deleteJob(user, j.id);
    await store.saveEmailOutreachSettings(
      user.id,
      { automationPlatforms: ['linkedin'], atsBoardTargets: ['greenhouse:acme'], publicFeedsEnabled: [] },
      user.email,
    );
    const agent = (scheduler as unknown as { agent: { scanOutreachEmails: unknown } }).agent;
    agent.scanOutreachEmails = async () => ({ url: '', gate: 'none', gateReason: '', leads: [], phoneLeads: [] });
    await scheduler.runScanPhase(user, { triggerType: 'manual_scan' });
    assert.deepEqual(await view(), [['1', 'queued'], ['2', 'saved']]);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
