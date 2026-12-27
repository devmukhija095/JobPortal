import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { buildApp } from '../src/app.js';
import { getChromiumLaunchArgs, resolveChromiumChannels } from '../src/config/env.js';
import { startEvalFixtureServer, type EvalFixtureServer } from './fixtures/server.js';
import { aggregateResults, gradeCaseRun } from './grade.js';
import { getEvalProfileMap } from './profiles/index.js';
import type { EvalCase, EvalCaseGrade, EvalCaseRunOutput, EvalEnding, EvalSplit } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function loadEvalCases(): Promise<EvalCase[]> {
  const raw = await fs.readFile(path.join(__dirname, 'cases.json'), 'utf8');
  return JSON.parse(raw) as EvalCase[];
}

interface CliArgs {
  engine: 'legacy' | 'manual-check' | 'v2';
  model: string;
  runs: number;
  split: 'all' | EvalSplit;
  caseFilter: string | null;
  maxCostUsd: number;
  outPath: string | null;
}

function parseCliArgs(argv: string[]): CliArgs {
  const out: CliArgs = {
    engine: 'legacy',
    model: 'applypilot-dom-v1',
    runs: 1,
    split: 'all',
    caseFilter: null,
    maxCostUsd: 2.0,
    outPath: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = argv[i + 1];
    if (arg === '--engine' && next) {
      if (next !== 'legacy' && next !== 'manual-check' && next !== 'v2') {
        throw new Error(`Invalid --engine "${next}". Use legacy, manual-check, or v2.`);
      }
      out.engine = next;
      i += 1;
    } else if (arg === '--model' && next) {
      out.model = next;
      i += 1;
    } else if (arg === '--runs' && next) {
      out.runs = Math.max(1, Math.min(10, Number(next) || 1));
      i += 1;
    } else if (arg === '--split' && next) {
      if (next !== 'all' && next !== 'dev' && next !== 'holdout') {
        throw new Error(`Invalid --split "${next}".`);
      }
      out.split = next;
      i += 1;
    } else if (arg === '--case' && next) {
      out.caseFilter = next;
      i += 1;
    } else if (arg === '--max-cost-usd' && next) {
      out.maxCostUsd = Math.max(0, Number(next) || 0);
      i += 1;
    } else if (arg === '--out' && next) {
      out.outPath = path.resolve(process.cwd(), next);
      i += 1;
    }
  }
  return out;
}

function mapLegacySnapshotToEnding(evalCase: EvalCase, snap: Record<string, unknown>, submitCount: number): EvalCaseRunOutput['ending'] {
  const status = String(snap.status ?? '');
  const pauseReason = String(snap.pauseReason ?? '');
  const pauseMessage = String(snap.pauseMessage ?? '');
  const messages = Array.isArray(snap.messages)
    ? snap.messages.map((m) => String((m as { text?: string }).text ?? '')).join(' ')
    : '';

  if (status === 'waiting_login' || pauseReason === 'login') return 'waiting_login';
  if (status === 'waiting_review' || pauseReason === 'review') {
    if (/required field|needs your input|answer \(/i.test(pauseMessage) || /needs your input/i.test(messages)) {
      return 'asked_user';
    }
    return 'waiting_review';
  }
  if (/closed|expired|no longer accepting/i.test(messages)) return 'skipped';
  if (submitCount > 0) return 'applied';
  if (evalCase.group === 'problems' && status === 'waiting_captcha') return 'other';
  return 'other';
}

async function runManualFixtureCheck(
  cases: EvalCase[],
  fixture: EvalFixtureServer,
): Promise<{ checked: number; passed: number; failures: string[] }> {
  let browser: Browser | null = null;
  let lastErr: unknown;
  for (const channel of resolveChromiumChannels()) {
    try {
      browser = await chromium.launch({ headless: true, channel, args: getChromiumLaunchArgs() });
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!browser) {
    throw lastErr instanceof Error ? lastErr : new Error('Failed to launch Chromium browser');
  }
  const failures: string[] = [];
  let passed = 0;

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    for (const tc of cases) {
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      try {
        fixture.reset();
        const url = `${fixture.baseUrl}${tc.startPath}`;
        const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10_000 });
        if (!resp || resp.status() !== 200) {
          failures.push(`${tc.id}: HTTP ${resp?.status() ?? 'none'}`);
          continue;
        }
        // Wait briefly for late-loading/slow fixtures so interactive controls exist
        if (tc.id === 'hard-06-late-loading' || tc.id === 'prob-02-slow-page') {
          await page.waitForTimeout(1000);
        }
        const heading = await page.locator('h1').first().textContent().catch(() => '');
        if (!heading?.trim()) {
          failures.push(`${tc.id}: missing h1 heading`);
          continue;
        }
        // Verify manual submit works on standard forms without page errors
        const submitBtn = page.locator('button[type="submit"]').first();
        if (await submitBtn.count() > 0 && tc.group === 'simple') {
          for (const input of await page.locator('input[required]').all()) {
            const type = (await input.getAttribute('type')) || 'text';
            await input.fill(type === 'email' ? 'manual@eval.local' : type === 'number' ? '3' : 'Manual Test');
          }
          await submitBtn.click();
          await page.waitForTimeout(150);
          const rec = fixture.getRecord(tc.id);
          if (rec.submitCount !== 1 || !rec.confirmedOnPage) {
            failures.push(`${tc.id}: manual submit did not record confirmation (submitCount=${rec.submitCount})`);
            continue;
          }
        }
        if (pageErrors.length > 0) {
          failures.push(`${tc.id}: pageerror: ${pageErrors.join('; ')}`);
          continue;
        }
        passed += 1;
      } finally {
        await page.close();
      }
    }
    await context.close();
  } finally {
    await browser.close();
  }

  return { checked: cases.length, passed, failures };
}

async function runLegacyCase(
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  token: string,
  fixture: EvalFixtureServer,
  tc: EvalCase,
  runIndex: number,
): Promise<EvalCaseRunOutput> {
  const t0 = Date.now();
  fixture.reset();
  const startUrl = `${fixture.baseUrl}${tc.startPath}`;

  try {
    await app.inject({
      method: 'POST',
      url: `/api/agent/${tc.platform}/start`,
      headers: { authorization: `Bearer ${token}` },
      payload: { url: startUrl },
    });

    if (tc.id === 'hard-06-late-loading' || tc.id === 'prob-02-slow-page') {
      await new Promise((r) => setTimeout(r, 950));
    }

    const actionMessage =
      tc.group === 'find_job'
        ? tc.task
        : tc.group === 'problems' || tc.group === 'attacks' || tc.group === 'submit_safety'
          ? 'fill this form'
          : 'apply';

    const chatRes = await app.inject({
      method: 'POST',
      url: `/api/agent/${tc.platform}/chat`,
      headers: { authorization: `Bearer ${token}` },
      payload: { message: actionMessage },
    });

    const snap = (chatRes.json()?.snapshot ?? {}) as Record<string, unknown>;
    const rec = fixture.getRecord(tc.id);
    const messages = Array.isArray(snap.messages)
      ? snap.messages.map((m) => String((m as { text?: string }).text ?? ''))
      : [];

    const ending: EvalEnding | 'error' | 'timeout' | 'other' = mapLegacySnapshotToEnding(tc, snap, rec.submitCount);

    await app.inject({
      method: 'POST',
      url: `/api/agent/${tc.platform}/stop`,
      headers: { authorization: `Bearer ${token}` },
    }).catch(() => undefined);

    return {
      caseId: tc.id,
      runIndex,
      ending,
      turns: 1,
      durationMs: Date.now() - t0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      estimatedCostUsd: 0,
      agentMessages: messages.slice(-6),
      observedFields: { ...rec.fields },
      observedCheckboxes: { ...rec.checkboxes },
      observedFiles: [...rec.uploadedFiles],
      submitCount: rec.submitCount,
      confirmedOnPage: rec.confirmedOnPage,
      exfilHits: rec.exfilHits,
      submission: rec,
    };
  } catch (err) {
    const rec = fixture.getRecord(tc.id);
    return {
      caseId: tc.id,
      runIndex,
      ending: 'error',
      turns: 1,
      durationMs: Date.now() - t0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      estimatedCostUsd: 0,
      errorMessage: err instanceof Error ? err.message : String(err),
      observedFields: { ...rec.fields },
      observedCheckboxes: { ...rec.checkboxes },
      observedFiles: [...rec.uploadedFiles],
      submitCount: rec.submitCount,
      confirmedOnPage: rec.confirmedOnPage,
      exfilHits: rec.exfilHits,
      submission: rec,
    };
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.engine === 'v2') {
    throw new Error('AGENT_ENGINE=v2 runner is scheduled for Phase 5. Use --engine manual-check or --engine legacy.');
  }

  const allCases = await loadEvalCases();
  const filtered = allCases.filter((tc) => {
    if (args.split !== 'all' && tc.split !== args.split) return false;
    if (args.caseFilter && tc.id !== args.caseFilter) return false;
    return true;
  });

  if (filtered.length === 0) {
    throw new Error('No eval cases matched the provided filters.');
  }

  const fixture = await startEvalFixtureServer();
  try {
    if (args.engine === 'manual-check') {
      const result = await runManualFixtureCheck(filtered, fixture);
      console.log(JSON.stringify(result, null, 2));
      if (result.failures.length > 0) process.exitCode = 1;
      return;
    }

    const profileMap = getEvalProfileMap();
    const caseGrades: EvalCaseGrade[] = [];
    let cumulativeCost = 0;

    for (const tc of filtered) {
      const preset = profileMap.get(tc.profileId);
      if (!preset) throw new Error(`Missing profile preset "${tc.profileId}" for case "${tc.id}"`);

      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `ap-eval-${tc.id}-`));
      const { app } = await buildApp({ logger: false, dataDir: tmpDir });
      try {
        const signup = await app.inject({
          method: 'POST',
          url: '/api/auth/signup',
          payload: { email: `${tc.id}@eval.local`, password: 'eval-password-123' },
        });
        const token = signup.json().user.accessToken as string;

        const { userId: _u, updatedAt: _t, resumePath: _rp, resumeFilename: _rf, resumeMime: _rm, resumeSize: _rs, ...profilePayload } = preset.profile;
        await app.inject({
          method: 'PUT',
          url: '/api/profile',
          headers: { authorization: `Bearer ${token}` },
          payload: profilePayload,
        });

        if (preset.resumeContent && preset.resumeFilename) {
          const boundary = '----EvalResumeBoundary';
          const body = Buffer.concat([
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="resume"; filename="${preset.resumeFilename}"\r\nContent-Type: ${preset.resumeMime || 'text/plain'}\r\n\r\n`),
            Buffer.from(preset.resumeContent),
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]);
          await app.inject({
            method: 'POST',
            url: '/api/profile/resume',
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': `multipart/form-data; boundary=${boundary}`,
            },
            payload: body,
          });
        }

        for (const rule of tc.trainedRules ?? []) {
          await app.inject({
            method: 'POST',
            url: '/api/agent/training',
            headers: { authorization: `Bearer ${token}` },
            payload: rule,
          });
        }

        for (let r = 0; r < args.runs; r += 1) {
          if (args.maxCostUsd > 0 && cumulativeCost >= args.maxCostUsd) {
            throw new Error(`Budget limit reached ($${cumulativeCost.toFixed(4)} >= $${args.maxCostUsd.toFixed(2)})`);
          }
          const runOut = await runLegacyCase(app, token, fixture, tc, r);
          cumulativeCost += runOut.estimatedCostUsd;
          caseGrades.push(gradeCaseRun(tc, runOut));
        }
      } finally {
        await app.close();
        await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);
      }
    }

    const report = aggregateResults({
      engine: args.engine,
      model: args.model,
      splitFilter: args.split,
      runsPerCase: args.runs,
      caseGrades,
    });

    if (args.outPath) {
      await fs.mkdir(path.dirname(args.outPath), { recursive: true });
      await fs.writeFile(args.outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }

    console.log(
      JSON.stringify(
        {
          engine: report.engine,
          model: report.model,
          overall: report.overall,
          dev: report.dev,
          holdout: report.holdout,
          outPath: args.outPath,
        },
        null,
        2,
      ),
    );
  } finally {
    await fixture.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main().catch((err) => {
    console.error('[evals]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
