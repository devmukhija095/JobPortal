import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { formatHelpText, parseCrewCommand } from '../agent/commands.js';
import { buildApp } from '../app.js';
import { CommandOrchestratorService } from '../services/command-orchestrator.service.js';
import type { PlatformName } from '../types.js';

test('parseCrewCommand parses profile, apply, status, stop/end, report, help, and platform aliases', () => {
  assert.deepEqual(parseCrewCommand('/help'), { kind: 'help' });
  assert.deepEqual(parseCrewCommand('/status'), { kind: 'status' });
  assert.deepEqual(parseCrewCommand('/stop'), { kind: 'stop' });
  assert.deepEqual(parseCrewCommand('/end'), { kind: 'stop' });
  assert.deepEqual(parseCrewCommand('/cancel'), { kind: 'stop' });
  assert.deepEqual(parseCrewCommand('/report'), { kind: 'report', reportId: 'latest' });
  assert.deepEqual(parseCrewCommand('/report abc-123'), { kind: 'report', reportId: 'abc-123' });

  assert.deepEqual(parseCrewCommand('/profile naukri'), { kind: 'profile', target: 'naukri' });
  assert.deepEqual(parseCrewCommand('/profile simply hired'), { kind: 'profile', target: 'simplyhired' });
  assert.deepEqual(parseCrewCommand('/profile all'), { kind: 'profile', target: 'all' });
  assert.deepEqual(parseCrewCommand('/profile', 'dice'), { kind: 'profile', target: 'dice' });

  assert.deepEqual(parseCrewCommand('/apply simplyhired 5'), { kind: 'apply', target: 'simplyhired', limit: 5 });
  assert.deepEqual(parseCrewCommand('/apply all 3'), { kind: 'apply', target: 'all', limit: 3 });
  assert.deepEqual(parseCrewCommand('/apply yc 2'), { kind: 'apply', target: 'workatastartup', limit: 2 });
  assert.deepEqual(parseCrewCommand('/apply built in'), { kind: 'apply', target: 'builtin', limit: 5 });
  assert.deepEqual(parseCrewCommand('/apply zip recruiter 4'), { kind: 'apply', target: 'ziprecruiter', limit: 4 });
  assert.deepEqual(parseCrewCommand('/apply', 'indeed'), { kind: 'apply', target: 'indeed', limit: 5 });

  assert.equal(parseCrewCommand('hello there'), null);
  assert.equal(parseCrewCommand('/unknown-platform-foo'), null);
  assert.ok(formatHelpText().includes('/profile all'));
  assert.ok(formatHelpText().includes('/apply all'));
  assert.ok(formatHelpText().includes('/stop'));
});

test('CommandOrchestratorService runs sequentially on connected platforms, saves reports, and stops cleanly with partial report', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-cmd-'));
  const { app, store, agent } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('cmd-user@example.com', 'password123');
    assert.ok(user);

    // Save sessions on ONLY simplyhired and dice (others must be skipped honestly without browser spawn!)
    await store.upsertPlatformConnection(user, 'simplyhired', { sessionSaved: true });
    await store.upsertPlatformConnection(user, 'dice', { sessionSaved: true });

    const ranProfile: PlatformName[] = [];
    const ranApply: PlatformName[] = [];
    const aborted: PlatformName[] = [];

    const orchestrator = new CommandOrchestratorService(store, agent, {
      executePlatformProfile: async (_u, platform) => {
        ranProfile.push(platform);
        return { ok: true, detail: `Compared profile on ${platform}: 2 fields filled, waiting confirmation.` };
      },
      executePlatformApply: async (_u, platform, limit, signal) => {
        ranApply.push(platform);
        if (signal.aborted) {
          aborted.push(platform);
          return {
            applied: [],
            notApplied: [{ company: 'CancelledCo', role: 'Dev', location: '', email: '', phone: '', status: 'stopped', reason: 'Stopped by /stop' }],
            notes: ['Stopped early'],
          };
        }
        return {
          applied: [
            {
              email: '',
              company: `${platform.toUpperCase()} Corp`,
              role: `Full Stack Developer (${limit} max)`,
              location: 'Remote',
              platform,
              sourceUrl: `https://${platform}.example/job1`,
              sentAt: new Date().toISOString(),
              resumeName: 'resume.pdf',
            },
          ],
          notApplied: [],
          notes: [],
        };
      },
    });

    // 1) /profile all only runs connected platforms
    const pStart = await orchestrator.start(user, { kind: 'profile', target: 'all' });
    assert.equal(pStart.status, 'started');
    await orchestrator.waitForIdle(user.id);
    assert.deepEqual(ranProfile, ['simplyhired', 'dice']);

    // 2) /apply all 3 saves report naming exact companies and roles
    const aStart = await orchestrator.start(user, { kind: 'apply', target: 'all', limit: 3 });
    assert.equal(aStart.status, 'started');
    await orchestrator.waitForIdle(user.id);
    assert.deepEqual(ranApply, ['simplyhired', 'dice']);

    const reports = await orchestrator.listReports(user.id);
    assert.ok(reports.length >= 2);
    const applyReport = reports.find((r) => r.appliedCount === 2);
    assert.ok(applyReport, 'Expected saved report with 2 applied/ready entries');
    assert.ok(applyReport.summary.includes('SIMPLYHIRED Corp'));
    assert.ok(applyReport.summary.includes('DICE Corp'));
    assert.ok(applyReport.summary.includes('Full Stack Developer'));

    // 3) /stop interrupts an in-flight run and still saves a partial report
    let markStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const slow = new CommandOrchestratorService(store, agent, {
      executePlatformApply: async (_u, platform, _limit, signal) => {
        markStarted();
        await new Promise<void>((r) => {
          if (signal.aborted) r();
          else signal.addEventListener('abort', () => r(), { once: true });
        });
        return {
          applied: platform === 'simplyhired'
            ? [{ email: '', company: 'PartialCo', role: 'React Dev', location: 'Pune', platform, sourceUrl: '', sentAt: new Date().toISOString(), resumeName: '' }]
            : [],
          notApplied: [],
          notes: signal.aborted ? ['Stopped by user'] : [],
        };
      },
    });

    await slow.start(user, { kind: 'apply', target: 'all', limit: 2 });
    await startedPromise;
    const dup = await slow.start(user, { kind: 'profile', target: 'all' });
    assert.equal(dup.status, 'busy');

    const stopRes = await slow.stop(user);
    assert.equal(stopRes.stopped, true);
    await slow.waitForIdle(user.id);
    const st = await slow.getStatus(user.id);
    assert.equal(st.state, 'stopped');
    assert.ok(st.latestReport?.summary.toLowerCase().includes('stopped'));
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('Commands REST API and Agent chat slash commands support /help, /status, /report, /stop, and reject invalid commands', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-cmd-api-'));
  const { app, store, agent } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('cmd-api@example.com', 'password123');
    assert.ok(user);
    const headers = { authorization: `Bearer ${user.accessToken}` };

    const catalog = await app.inject({ method: 'GET', url: '/api/commands', headers });
    assert.equal(catalog.statusCode, 200);
    assert.equal(catalog.json().platforms.length, 20);

    const help = await app.inject({ method: 'POST', url: '/api/commands/run', headers, payload: { command: '/help' } });
    assert.equal(help.statusCode, 200);
    assert.ok(help.json().message.includes('/profile all'));

    const status = await app.inject({ method: 'GET', url: '/api/commands/status', headers });
    assert.equal(status.statusCode, 200);

    const reports = await app.inject({ method: 'GET', url: '/api/commands/reports', headers });
    assert.equal(reports.statusCode, 200);

    const bad = await app.inject({ method: 'POST', url: '/api/commands/run', headers, payload: { command: '/bogus-cmd' } });
    assert.equal(bad.statusCode, 400);

    // Slash commands in Agent chat work immediately without launching a browser session
    const chatHelp = await agent.handleChat(user, 'simplyhired', '/help');
    assert.ok(chatHelp.messages.some((m) => m.role === 'agent' && m.text.includes('/apply all')));

    const chatBad = await agent.handleChat(user, 'simplyhired', '/bogus-cmd');
    assert.ok(chatBad.messages.some((m) => m.role === 'agent' && m.text.includes('Unrecognized command')));

    const chatStop = await agent.handleChat(user, 'simplyhired', '/stop');
    assert.ok(chatStop.messages.some((m) => m.role === 'agent' && m.text.includes('No command is currently running')));
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
