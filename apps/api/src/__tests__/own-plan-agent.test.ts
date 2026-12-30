import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findClaudeCode } from '../agent/claude-code-loop.js';
import { claimClaudePlan, isFromThisComputer, releaseClaudePlan } from '../agent/claude-plan-owner.js';
import { buildApp } from '../app.js';
import { elementNumber, fakeClaude, lastText, listen, say, until, use, type Reply } from './helpers/fake-claude.js';

const PROFILE_PAGE = `<!doctype html><title>My profile</title><h1>My profile</h1>
<form action="/saved" method="get">
<label>Headline <input name="headline" value="Old headline"></label>
<label>Location <input name="city"></label>
<button type="submit">Save changes</button></form>`;

/** A job site with a profile page. Counts what really reaches it. */
async function profileSite() {
  const saved: URLSearchParams[] = [];
  const site = await listen((req, res) => {
    const url = new URL(req.url!, 'http://site');
    res.setHeader('content-type', 'text/html');
    if (url.pathname === '/saved') {
      saved.push(url.searchParams);
      res.end('<title>My profile</title><h1>My profile</h1><p>Your details were updated.</p>');
    } else if (url.pathname === '/login') {
      res.end('<title>Sign in</title><h1>Sign in</h1><form><input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form>');
    } else res.end(PROFILE_PAGE);
  });
  return { ...site, saved };
}

async function startApp(prefix: string) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const { app } = await buildApp({ logger: false, dataDir });
  const signUp = async (email: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email, password: 'password123' } });
    return { authorization: `Bearer ${res.json().user.accessToken}` };
  };
  const headers = await signUp('asha@example.com');
  const call = async (method: 'POST' | 'PUT' | 'GET', url: string, payload?: object) => {
    const res = await app.inject({ method, url: `/api${url}`, headers, ...(payload ? { payload } : {}) });
    assert.ok(res.statusCode < 300, `${url}: ${res.statusCode} ${res.body.slice(0, 300)}`);
    return res.json();
  };
  await call('PUT', '/profile', {
    fullName: 'Asha Verma', email: 'asha@example.com', phone: '9876543210', location: 'Jaipur', headline: 'React developer', skills: ['React'],
  });
  return {
    app, dataDir, signUp, call,
    snapshot: async (site = 'company_ats') => (await call('POST', `/agent/${site}/start`, {})).snapshot,
    close: async () => {
      await app.close();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

test('saving a site profile waits for a yes, and the yes counts only for exactly these values', async () => {
  const site = await profileSite();
  const click = (seen: string): Reply => ({ content: [use('click', { element: elementNumber(seen, /Save changes/), why: 'Save' })] });
  const fill = (seen: string, name: RegExp, value: string): Reply => ({ content: [use('fill_fields', { fields: [{ element: elementNumber(seen, name), value }] })] });
  const claude = await fakeClaude((request, i) => {
    const seen = lastText(request);
    switch (i) {
      case 0: return fill(seen, /Headline/, 'React developer');
      case 1: return click(seen);
      // After a "no" it tries anyway: the app asks again.
      case 2: return click(seen);
      // After the yes it changes another field first: the app asks again.
      case 3: return fill(seen, /Location/, 'Jaipur');
      case 4: return click(seen);
      case 5: return click(seen);
      default: return { content: [say('The site shows the new headline.')] };
    }
  });
  const t = await startApp('save-yes-');
  try {
    await t.call('PUT', '/agent/config', { provider: 'claude', baseUrl: claude.url, apiKey: 'sk-ant-x' });
    await t.call('POST', '/agent/company_ats/start', { url: `${site.url}/profile` });
    const chat = (message: string) => t.call('POST', '/agent/company_ats/chat', { message });
    const waits = (n: number) => until(t.snapshot, (s) => s.awaitingSave === true && claude.requests.length === n, `question ${n}`);

    await chat('Update my headline');
    const first = await waits(2);
    assert.equal(first.status, 'waiting_review');
    assert.match(first.filledReview[0].value, /Old headline.*React developer/);
    assert.equal(first.filledReview.length, 1, 'only what changes is shown');

    await t.call('POST', '/agent/company_ats/continue', {});
    assert.equal((await t.snapshot()).awaitingSave, true, '"Continue" is not a yes');

    await chat('no');
    await waits(3);
    assert.match(lastText(claude.requests[2]!), /does not want these changes saved/);
    await chat('yes');
    const third = await waits(5);
    assert.equal(third.filledReview.length, 2);
    assert.equal(site.saved.length, 0, 'nothing was saved so far');

    await chat('yes');
    await until(t.snapshot, (s) => s.status === 'ready' && claude.requests.length === 7, 'the end');
    assert.equal(site.saved.length, 1);
    assert.equal(site.saved[0]!.get('headline'), 'React developer');
  } finally {
    await t.close();
    await claude.close();
    await site.close();
  }
});

test('one message works on two sites, each with its own yes', async () => {
  const site = await profileSite();
  const main: string[] = [];
  const claude = await fakeClaude((request) => {
    const seen = lastText(request);
    const opening = JSON.stringify(request.messages[0]);
    if (opening.includes('HELPER TASK')) {
      if (request.messages.length === 1) return { content: [use('go_to', { url: `${site.url}/profile` })] };
      if (request.messages.length === 3) return { content: [use('start_on_site', { site: 'indeed', task: 'more' })] };
      if (request.messages.length === 5) return { content: [use('read_page', {})] };
      if (request.messages.length === 7) return { content: [use('click', { element: elementNumber(seen, /Save changes/), why: 'Save' })] };
      return { content: [say('Saved on the second site.')] };
    }
    main.push(seen);
    if (main.length === 1) return { content: [use('list_sites', {})] };
    if (main.length === 2) return { content: [use('start_on_site', { site: 'naukri', task: 'HELPER TASK: fill the profile' })] };
    if (!/waits for the user/.test(seen) && main.length < 12) return { content: [use('check_sites', { wait_seconds: 10 })] };
    return { content: [use('finish', { outcome: 'done', summary: 'Naukri waits for your yes.' })] };
  });
  const t = await startApp('two-sites-');
  try {
    await t.call('PUT', '/agent/config', { provider: 'claude', baseUrl: claude.url, apiKey: 'sk-ant-x' });
    await t.call('POST', '/agent/company_ats/start', { url: `${site.url}/profile` });
    await t.call('POST', '/agent/naukri/start', { url: `${site.url}/login` });
    await t.call('POST', '/agent/company_ats/chat', { message: 'Fill my profile on all my sites' });
    await until(t.snapshot, (s) => s.status === 'ready' && s.messages.some((m: { text: string }) => /Naukri waits/.test(m.text)), 'the report', 40_000);
    assert.match(main[1]!, /naukri: Naukri/);
    assert.match(main.at(-1)!, /naukri: waits for the user on that site: May I press/);
    const helper = await t.snapshot('naukri');
    assert.equal(helper.awaitingSave, true);
    assert.equal(site.saved.length, 0);
    const helperRequests = claude.requests.filter((r) => JSON.stringify(r.messages[0]).includes('HELPER TASK'));
    assert.match(lastText(helperRequests[2]!), /only be started from the main chat/);

    await t.call('POST', '/agent/naukri/chat', { message: 'yes' });
    await until(() => t.snapshot('naukri'), () => claude.requests.some((r) => /said yes/.test(lastText(r))), 'the yes');
  } finally {
    await t.close();
    await claude.close();
    await site.close();
  }
});

test('the Claude plan of a computer belongs to one account and works only from this computer', async () => {
  const req = (remoteAddress: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress }, headers });
  assert.equal(isFromThisComputer(req('127.0.0.1', { origin: 'http://localhost:5173' })), true);
  assert.equal(isFromThisComputer(req('::1')), true);
  assert.equal(isFromThisComputer(req('192.168.1.20')), false);
  assert.equal(isFromThisComputer(req('127.0.0.1', { origin: 'http://192.168.1.5:5173' })), false);
  assert.equal(isFromThisComputer(req('127.0.0.1', { 'x-forwarded-for': '8.8.8.8' })), false);

  const t = await startApp('plan-owner-');
  try {
    await t.call('PUT', '/agent/config', { provider: 'claude', apiKey: 'sk-ant-old' });
    await t.call('PUT', '/agent/config', { provider: 'claude_code', model: 'opus' });
    const second = await t.signUp('second@example.com');
    const put = (provider: string) => t.app.inject({ method: 'PUT', url: '/api/agent/config', headers: second, payload: { provider } });
    assert.equal((await put('claude_code')).statusCode, 403);
    const seen = await t.app.inject({ method: 'GET', url: '/api/agent/config', headers: second });
    assert.deepEqual(seen.json().claudePlan, { available: false, installed: false, signedIn: false, usesKey: false });
    await t.call('PUT', '/agent/config', { provider: 'builtin' });
    assert.equal((await put('claude_code')).statusCode, 200, 'free again after the owner turned it off');
    assert.equal(await claimClaudePlan(t.dataDir, 'someone'), false);
    await releaseClaudePlan(t.dataDir, 'someone');
    assert.equal(await claimClaudePlan(t.dataDir, 'someone'), false, 'only the owner gives it back');
  } finally {
    await t.close();
  }
});

test('on a server only the named owner can use the Claude plan, whoever signs up', async () => {
  const old = { token: process.env.CLAUDE_CODE_OAUTH_TOKEN, email: process.env.CLAUDE_PLAN_OWNER_EMAIL };
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'server-token-for-test';
  delete process.env.CLAUDE_PLAN_OWNER_EMAIL;
  const t = await startApp('server-plan-');
  try {
    const second = await t.signUp('second@example.com');
    const owner = await t.signUp('boss@example.com');
    const far = { remoteAddress: '100.64.0.3' };
    const put = (headers: Record<string, string>) =>
      t.app.inject({ method: 'PUT', url: '/api/agent/config', ...far, headers: { ...headers, 'x-forwarded-for': '8.8.8.8' }, payload: { provider: 'claude_code' } });
    assert.equal((await put(owner)).statusCode, 403, 'without a named owner nobody can use it');
    process.env.CLAUDE_PLAN_OWNER_EMAIL = 'Boss@example.com';
    assert.equal((await put(second)).statusCode, 403);
    assert.equal((await put(owner)).statusCode, 200);
    const seen = await t.app.inject({ method: 'GET', url: '/api/agent/config', ...far, headers: second });
    assert.equal(seen.json().claudePlan.available, false);
    const test = await t.app.inject({ method: 'POST', url: '/api/agent/config/test', ...far, headers: owner, payload: { provider: 'claude_code' } });
    assert.ok(!test.body.includes('server-token-for-test') && !seen.body.includes('server-token-for-test'));

    // A copied setting is not enough: every task checks the owner again.
    process.env.CLAUDE_PLAN_OWNER_EMAIL = 'someone-else@example.com';
    const site = await profileSite();
    try {
      const call = (url: string, payload: object) => t.app.inject({ method: 'POST', url: `/api/agent/company_ats/${url}`, headers: owner, payload });
      await call('start', { url: `${site.url}/profile` });
      await call('chat', { message: 'Update my headline' });
      await until(async () => (await call('start', {})).json().snapshot, (s) => s.messages.some((m: { text: string }) => /may not use the Claude plan/.test(m.text)), 'the refusal');
    } finally {
      await site.close();
    }
  } finally {
    await t.close();
    for (const [key, value] of [['CLAUDE_CODE_OAUTH_TOKEN', old.token], ['CLAUDE_PLAN_OWNER_EMAIL', old.email]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('when Claude fails in the queue, the job waits for the user instead of going on with simple rules', async () => {
  const site = await listen((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<h1>Apply</h1><form><label>Full name <input name="full_name" required></label><label>Email <input name="email" type="email" required></label><button>Submit application</button></form>');
  });
  let broken = true;
  const claude = await fakeClaude(() => (broken ? { content: [], status: 401 } : { content: [use('ask_user', { question: 'Which start date?' })] }));
  const t = await startApp('queue-fails-');
  try {
    await t.call('PUT', '/agent/config', { provider: 'claude', baseUrl: claude.url, apiKey: 'sk-ant-x' });
    const { job } = await t.call('POST', '/jobs', { platform: 'company_ats', title: 'Engineer', company: 'Acme', location: 'Jaipur', jobUrl: `${site.url}/form` });
    await t.call('POST', '/agent/company_ats/start', {});
    await t.call('POST', '/agent/company_ats/apply-jobs', { jobIds: [job.id], pauseBeforeSubmit: true });
    const failed = await until(t.snapshot, (s) => s.status === 'waiting_review' && /could not finish/.test(s.pauseMessage ?? ''), 'the honest stop');
    assert.ok(!failed.messages.some((m: { text: string }) => /^Filled|built-in steps/i.test(m.text)));
    broken = false;
    await t.call('POST', '/agent/company_ats/continue', {});
    await until(t.snapshot, (s) => s.pauseMessage === 'Which start date?', 'the second try');
  } finally {
    await t.close();
    await claude.close();
    await site.close();
  }
});

const program = await findClaudeCode();

test('the agent works through the real Claude Code program without a key in ApplyPilot', { skip: program ? false : 'Claude Code is not installed here' }, async () => {
  const site = await profileSite();
  let tokenWorks = true;
  const named = (name: string, input: unknown) => use(`mcp__applypilot__${name}`, input);
  const claude = await fakeClaude((request, i) => {
    if (JSON.stringify(request.system).includes('connection check')) return tokenWorks ? { content: [say('ok')] } : { content: [], status: 401 };
    const seen = JSON.stringify(request.messages).replaceAll('\\\\n', '\n').replaceAll('\\n', '\n').replaceAll('\\\\\\"', '"').replaceAll('\\"', '"');
    const recent = seen.slice(seen.lastIndexOf('Kind of page'));
    switch (i) {
      case 0: return { content: [say('I look at your profile.'), named('fill_fields', { fields: [{ element: elementNumber(recent, /Headline/), value: 'React developer' }] })] };
      case 1: return { content: [named('click', { element: elementNumber(recent, /Save changes/), why: 'Save' })] };
      case 2: return { content: [say('waiting')] };
      case 3: return { content: [named('click', { element: elementNumber(recent, /Save changes/), why: 'Save' })] };
      case 4: return { content: [say('Your headline is saved.')] };
      default: return { content: [], hang: true };
    }
  });
  const old = { ...process.env };
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-home-'));
  for (const key of Object.keys(process.env)) if (/^(?:CLAUDE|ANTHROPIC)/.test(key)) delete process.env[key];
  Object.assign(process.env, {
    CLAUDE_CODE_PATH: program!, CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: claude.url, ANTHROPIC_API_KEY: 'sk-ant-program', LOCAL_TEST_SECRET: 'not-for-claude',
  });
  const t = await startApp('own-plan-');
  try {
    await t.call('PUT', '/agent/config', { provider: 'claude_code', model: 'opus' });
    await t.call('POST', '/agent/company_ats/start', { url: `${site.url}/profile` });
    const chat = (message: string) => t.call('POST', '/agent/company_ats/chat', { message });
    await chat('Update my headline');
    await until(t.snapshot, (s) => s.awaitingSave === true, 'the question', 30_000);
    assert.equal(site.saved.length, 0);
    await chat('yes');
    const end = await until(t.snapshot, (s) => s.status === 'ready' && s.messages.some((m: { text: string }) => /headline is saved/.test(m.text)), 'the end', 30_000);
    assert.equal(site.saved.length, 1);
    assert.ok(!end.messages.some((m: { text: string }) => m.text === 'waiting'), 'nothing is shown after the turn was handed over');

    const tools = (claude.requests[0]!.tools as Array<{ name: string }>).map((x) => x.name);
    assert.ok(tools.length > 10 && tools.every((name) => name.startsWith('mcp__applypilot__')), 'no file, command or web tools');
    assert.match(JSON.stringify(claude.requests[3]!.messages), /Update my headline/, 'it remembers the conversation');

    await chat('Do something long');
    await until(async () => claude.requests.length, (n) => n >= 6, 'the long request', 20_000);
    const t0 = Date.now();
    await t.call('POST', '/agent/company_ats/stop', {});
    await until(t.snapshot, (s) => s.status !== 'working', 'stopped');
    assert.ok(Date.now() - t0 < 4000);

    const check = () => t.call('POST', '/agent/config/test', { provider: 'claude_code' });
    assert.equal((await check()).ok, true);
    tokenWorks = false;
    const t1 = Date.now();
    const refused = await check();
    assert.ok(Date.now() - t1 < 25_000, 'a refused sign-in is not retried for minutes');
    assert.equal(refused.ok, false, refused.message);
    assert.match(refused.message, /not signed in/);
  } finally {
    await t.close();
    await claude.close();
    await site.close();
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
    await fs.rm(home, { recursive: true, force: true }).catch(() => undefined);
  }
});
