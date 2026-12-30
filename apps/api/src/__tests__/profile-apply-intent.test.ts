import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { understandTask } from '../agent/built-in-brain.js';
import { buildApp } from '../app.js';
import { classifyAgentIntent, parseRequirementsFromMessage } from '../services/browser-agent.service.js';
import type { JobOpening } from '../types.js';

test('classifyAgentIntent understands English and Hinglish login + apply-for-profile prompts', () => {
  const cases: Array<[string, string, number | undefined]> = [
    ['maine tumare browser main app login krdia hai now applied for jobs related to my profile', 'find_and_apply', undefined],
    ['logged in, now apply for jobs related to my profile', 'find_and_apply', undefined],
    ['I have logged into your browser, now apply to 3 jobs matching my profile', 'find_and_apply', 3],
    ['login kar diya hai, ab mere profile se related jobs pe apply karo', 'find_and_apply', undefined],
    ['done logging in, find and apply to React jobs in Pune', 'find_and_apply', undefined],
    ['apply for jobs related to my profile', 'find_and_apply', undefined],
    // Standalone gate continuations MUST stay continue
    ['logged in', 'continue', undefined],
    ['done', 'continue', undefined],
    ['continue', 'continue', undefined],
    ['I solved the captcha', 'continue', undefined],
  ];

  for (const [msg, expectedKind, expectedMax] of cases) {
    assert.equal(understandTask(msg), null, `understandTask should let "${msg}" reach classifyAgentIntent`);
    const got = classifyAgentIntent(msg);
    assert.equal(got.kind, expectedKind, `Expected "${msg}" -> ${expectedKind}, got ${got.kind}`);
    if (expectedMax !== undefined && (got.kind === 'find_and_apply' || got.kind === 'apply_jobs')) {
      assert.equal(got.maxJobs, expectedMax, `Expected maxJobs=${expectedMax} for "${msg}"`);
    }
  }

  // Must NOT extract garbage targetRole from natural apply-for-profile phrasing
  const req = parseRequirementsFromMessage(
    'maine tumare browser main app login krdia hai now applied for jobs related to my profile',
    {
      targetRole: 'Full Stack Developer',
      location: 'Jaipur',
      minSalary: '',
      noticePeriod: '',
      workMode: '',
      autoFillProfile: true,
      pauseOnCaptcha: true,
      pauseBeforeSubmit: true,
      maxJobsPerBatch: 5,
      customNotes: '',
    },
  );
  assert.equal(req.updated.targetRole, 'Full Stack Developer');
});

test('handleChat find_and_apply dispatches batch applyQueueJobs across multiple matching jobs up to maxJobs', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-find-apply-'));
  const { app, store, agent } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('intent-test@example.com', 'password123');
    assert.ok(user);

    await store.upsertProfile(user, {
      fullName: 'Dev Mukhija',
      email: 'intent-test@example.com',
      phone: '+91 7357872939',
      location: 'Jaipur',
      preferredRoles: ['Full Stack Developer'],
      headline: 'Full Stack Developer @ Kugelblitz | Angular 17, React, Node.js, Python, Docker, AWS',
      skills: ['React', 'Angular', 'TypeScript', 'Node.js'],
    });

    const jobs: JobOpening[] = [
      {
        id: 'j1', userId: user.id, platform: 'linkedin', title: 'Full Stack Developer 1',
        company: 'Acme 1', location: 'Remote', salary: '', recruiterContact: '',
        jobUrl: 'https://example.com/j1', externalId: '1', description: '',
        status: 'queued', notes: '', appliedAt: null, createdAt: '', updatedAt: '',
      },
      {
        id: 'j2', userId: user.id, platform: 'linkedin', title: 'Full Stack Developer 2',
        company: 'Acme 2', location: 'Remote', salary: '', recruiterContact: '',
        jobUrl: 'https://example.com/j2', externalId: '2', description: '',
        status: 'queued', notes: '', appliedAt: null, createdAt: '', updatedAt: '',
      },
      {
        id: 'j3', userId: user.id, platform: 'linkedin', title: 'Full Stack Developer 3',
        company: 'Acme 3', location: 'Remote', salary: '', recruiterContact: '',
        jobUrl: 'https://example.com/j3', externalId: '3', description: '',
        status: 'queued', notes: '', appliedAt: null, createdAt: '', updatedAt: '',
      },
      {
        id: 'j4', userId: user.id, platform: 'linkedin', title: 'Full Stack Developer 4',
        company: 'Acme 4', location: 'Remote', salary: '', recruiterContact: '',
        jobUrl: 'https://example.com/j4', externalId: '4', description: '',
        status: 'queued', notes: '', appliedAt: null, createdAt: '', updatedAt: '',
      },
    ];

    const dispatched: Array<{ jobIds: string[]; pauseBeforeSubmit?: boolean }> = [];
    const anyAgent = agent as unknown as {
      getActivePage: (...args: unknown[]) => Promise<Record<string, unknown>>;
      runSearchJobs: (...args: unknown[]) => Promise<JobOpening[]>;
      applyQueueJobs: (u: unknown, p: unknown, opts: { jobIds: string[]; pauseBeforeSubmit?: boolean }) => Promise<Record<string, unknown>>;
      toSnapshot: (s: Record<string, unknown>) => Record<string, unknown>;
    };

    const fakeSession: Record<string, unknown> = {
      user,
      platform: 'linkedin',
      status: 'ready',
      pauseReason: null,
      pauseMessage: null,
      abortWork: false,
      currentUrl: 'https://www.linkedin.com/feed/',
      pageTitle: 'LinkedIn',
      historyBackStack: [],
      historyForwardStack: [],
      sessionSaved: true,
      lastControlsCount: 0,
      extractedCount: 0,
      batchQueue: null,
      latestFrame: null,
      subscribers: new Set(),
      emitter: new EventEmitter(),
      cursor: { visible: false, x: 0, y: 0, mode: 'idle', label: '', highlightBox: null },
      messages: [],
      plan: [],
      requirements: {
        targetRole: 'Full Stack Developer',
        location: 'Jaipur',
        minSalary: '',
        noticePeriod: '',
        workMode: '',
        autoFillProfile: true,
        pauseOnCaptcha: true,
        pauseBeforeSubmit: true,
        maxJobsPerBatch: 5,
        customNotes: '',
      },
      activeProvider: 'builtin',
      activeModel: 'builtin',
      page: null,
    };

    anyAgent.getActivePage = async () => fakeSession;
    anyAgent.runSearchJobs = async () => jobs;
    anyAgent.applyQueueJobs = async (_u, _p, opts) => {
      dispatched.push(opts);
      return anyAgent.toSnapshot(fakeSession);
    };

    await agent.handleChat(
      user,
      'linkedin',
      'maine tumare browser main app login krdia hai now applied for 3 jobs related to my profile',
    );

    assert.equal(dispatched.length, 1, 'Expected find_and_apply to launch applyQueueJobs batch');
    assert.deepEqual(dispatched[0]?.jobIds, ['j1', 'j2', 'j3']);
    assert.equal(dispatched[0]?.pauseBeforeSubmit, true);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
