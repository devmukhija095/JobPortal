import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { classifyQuestion } from '../agent/question-match.js';
import { buildApp } from '../app.js';
import {
  findMatchingTrainedRule,
  isFinalSubmitControl,
  isResumeUpload,
  pickChoiceOption,
  type AgentDomControl,
} from '../services/browser-agent.service.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import { checkJobLinkHealth, fetchPublicJobFeeds } from '../services/discovery.service.js';
import { companyFromJobPageHtml, splitCompanyFromTitle } from '../services/job-search.service.js';
import { getPlatformAdapter } from '../services/platform-registry.js';
import type { AgentTrainedAnswer } from '../types.js';

/** Cases found by filling the real forms of nine companies (Greenhouse, Lever, Ashby) without sending them. */

function fieldOf(label: string, extra: Record<string, unknown> = {}): string | null {
  const result = classifyQuestion({ tag: 'input', type: 'text', label, ...extra } as Parameters<typeof classifyQuestion>[0]);
  return result.kind === 'field' ? result.field : null;
}

test('Questions about another person never get the candidate own details', () => {
  assert.equal(fieldOf("Manager's email", { autocomplete: 'email', type: 'email' }), null);
  assert.equal(fieldOf('Emergency contact phone', { autocomplete: 'tel', type: 'tel' }), null);
  assert.equal(fieldOf('Reference email', { type: 'email' }), null);
  assert.equal(fieldOf('Pronouns'), null);
  assert.equal(fieldOf('Experience', { tag: 'textarea', type: '' }), null);
  assert.equal(fieldOf('Email', { autocomplete: 'email', type: 'email' }), 'email');
  assert.equal(fieldOf('What is your current country of residence?'), 'country');
});

test('A choice is picked only when it means the same as the answer', () => {
  const options = (texts: string[]) => texts.map((text) => ({ text, label: '' }));
  assert.equal(pickChoiceOption(options(['Female', 'Male']), 'Male')?.text, 'Male');
  assert.equal(pickChoiceOption(options(['Female', 'Other']), 'Male'), null);
  assert.equal(pickChoiceOption(options(['Not sure', 'Yes']), 'No'), null);
  assert.equal(pickChoiceOption(options(['No, I do not', 'Yes, I do']), 'No')?.text, 'No, I do not');
  assert.equal(pickChoiceOption(options(['India (north)', 'India (south)']), 'India'), null);
});

test('Saved answers match whole words only', () => {
  const rule = (questionPattern: string): AgentTrainedAnswer =>
    ({ id: questionPattern, questionPattern, answer: 'x', matchMode: 'contains', platformScope: 'global', confidence: 0.9 }) as unknown as AgentTrainedAnswer;
  assert.equal(findMatchingTrainedRule('Do you live in Essex?', [rule('sex')]), null);
  assert.equal(findMatchingTrainedRule('Sex / gender', [rule('sex')])?.id, 'sex');
});

test('The resume goes only into the resume upload', () => {
  const file = (label: string) =>
    ({ tag: 'input', type: 'file', label, name: '', id: label, dataTestId: '', placeholder: '', text: '' }) as unknown as AgentDomControl;
  const resume = file('Resume/CV');
  const cover = file('Cover letter');
  const photo = file('Photo');
  const plain = file('Upload file');
  assert.equal(isResumeUpload(resume, [resume, cover]), true);
  assert.equal(isResumeUpload(cover, [resume, cover]), false);
  assert.equal(isResumeUpload(photo, [photo]), false);
  assert.equal(isResumeUpload(plain, [plain]), true);
  assert.equal(isResumeUpload(plain, [plain, resume]), false);
});

test('An "Upload file" button is not the send button', () => {
  const button = (text: string) => ({ tag: 'button', type: 'submit', text, label: '', role: '', inSearchOrNavChrome: false });
  assert.equal(isFinalSubmitControl(button('Upload file')), false);
  assert.equal(isFinalSubmitControl(button('Attach')), false);
  assert.equal(isFinalSubmitControl(button('Upload and submit application')), true);
  assert.equal(isFinalSubmitControl(button('Go')), true, 'an unclear submit button still counts as sending');
});

test('A job feed is searched to the end, not only its first rows', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    title: i === 55 ? 'React Developer' : 'Dental Nurse',
    company_name: 'Acme',
    location: 'Berlin',
    url: `https://example.com/jobs/${i}`,
    description: 'React and TypeScript',
  }));
  const result = await fetchPublicJobFeeds({
    profile: { ...defaultProfile('u', 'a@example.com'), skills: ['React'], preferredRoles: ['React Developer'] },
    feeds: ['arbeitnow'],
    maxPerFeed: 10,
    fetchFn: (async () => new Response(JSON.stringify({ data: rows }), { status: 200 })) as typeof fetch,
  });
  assert.deepEqual(result.jobs.map((j) => j.title), ['React Developer']);
});

test('Search rows get the real company name', () => {
  assert.deepEqual(splitCompanyFromTitle('Swiggy - React Developer'), { company: 'Swiggy', title: 'React Developer' });
  assert.deepEqual(splitCompanyFromTitle('Senior Engineer - Payments'), { company: '', title: 'Senior Engineer - Payments' });
  assert.equal(
    companyFromJobPageHtml(
      '<script type="application/ld+json">{"@type":"JobPosting","hiringOrganization":{"@type":"Organization","name":"Smith &amp; Co"}}</script>',
    ),
    'Smith & Co',
  );
  assert.equal(companyFromJobPageHtml('<script type="application/ld+json">{"@type":"JobPosting"}</script>'), '');
});

test('Search addresses point at pages that list jobs', () => {
  const url = (id: Parameters<typeof getPlatformAdapter>[0]) => getPlatformAdapter(id).buildSearchUrl('React Developer', 'Bengaluru');
  assert.equal(url('hirist'), 'https://www.hirist.com/search/react-developer');
  assert.equal(url('iimjobs'), 'https://www.iimjobs.com/search/react-developer');
  assert.equal(url('instahyre'), 'https://www.instahyre.com/react-developer-jobs-in-bangalore/');
  assert.match(decodeURIComponent(url('weekday')), /"standardizedRole":\["React Developer"\]/);
});

test('A job link that ends on a careers search page is closed; a blocked check is "not sure"', async () => {
  const redirected = await checkJobLinkHealth({
    url: 'https://boards.greenhouse.io/acme/jobs/1',
    fetchFn: (async (url: string | URL | Request) =>
      String(url).includes('greenhouse')
        ? new Response(null, { status: 302, headers: { location: 'https://acme.com/careers/search' } })
        : new Response('<h1>All open roles</h1>', { status: 200 })) as typeof fetch,
  });
  assert.equal(redirected.alive, false);
  assert.match(redirected.reason, /careers page/i);

  const blocked = await checkJobLinkHealth({
    url: 'https://jobs.example.com/openings/42',
    fetchFn: (async () => new Response('Forbidden', { status: 403 })) as typeof fetch,
  });
  assert.equal(blocked.alive, false);
  assert.equal(blocked.uncertain, true);
});

const REPORT_SCRIPT = `
  const fd = {};
  const send = () => fetch(location.pathname + '/state', { method: 'POST', body: JSON.stringify(fd) });
  document.addEventListener('input', (e) => { const n = e.target.name; if (n) { fd[n] = e.target.value; send(); } });
  document.addEventListener('submit', (e) => { e.preventDefault(); fd.__sent = 'yes'; send(); });`;

/** A search-as-you-type dropdown like the ones on Greenhouse: the real input is 2 px wide. */
const comboScript = (name: string, options: string[]) => `
  (() => {
    const box = document.getElementById('${name}-box'), input = document.getElementById('${name}'), list = document.getElementById('${name}-list');
    const all = ${JSON.stringify(options)};
    const draw = () => {
      const q = input.value.toLowerCase();
      list.innerHTML = '';
      for (const o of all.filter((x) => x.toLowerCase().includes(q))) {
        const el = document.createElement('div');
        el.setAttribute('role', 'option'); el.textContent = o;
        el.onmousedown = (e) => { e.preventDefault(); document.getElementById('${name}-value').textContent = o; input.value = ''; list.innerHTML = ''; fd['${name}'] = o; send(); };
        list.append(el);
      }
    };
    box.addEventListener('mousedown', () => setTimeout(() => { input.focus(); draw(); }));
    input.addEventListener('input', () => setTimeout(draw, 150));
    input.addEventListener('blur', () => setTimeout(() => { list.innerHTML = ''; }, 200));
  })();`;
const comboHtml = (name: string, label: string) => `
  <div><label id="${name}-label" for="${name}">${label} *</label>
  <div id="${name}-box" class="select__control" style="border:1px solid #888;height:36px;width:320px">
    <div id="${name}-value" class="select__single-value"></div>
    <input id="${name}" class="select__input" role="combobox" aria-haspopup="true" aria-autocomplete="list" aria-required="true"
      aria-labelledby="${name}-label" style="width:2px;border:0;padding:0" autocomplete="off"></div>
  <div id="${name}-list" role="listbox"></div></div>`;

const PAGES: Record<string, string> = {
  'late-form': `<h1>Engineer</h1><div id="root">Loading</div><script>${REPORT_SCRIPT}
    setTimeout(() => { document.getElementById('root').innerHTML = '<form><label>Full name <input name="full_name" required></label><label>Email <input name="email" type="email" required></label><button type="submit">Submit application</button></form>'; }, 4000);</script>`,
  dropdowns: `<h1>Engineer</h1><form><label>Full name <input name="full_name" required></label>
    ${comboHtml('country', 'Country')}${comboHtml('team', 'Which of our teams interests you most?')}
    <button type="submit">Submit application</button></form>
    <script>${REPORT_SCRIPT}${comboScript('country', ['Indonesia', 'British Indian Ocean Territory', 'India', 'Ireland'])}${comboScript('team', ['Platform', 'Growth'])}</script>`,
  'long-form': `<h1>Engineer</h1><form><label>Full name <input name="full_name" required></label>
    <div style="height:6500px">About the role</div>
    <label>What is your favourite compiler? <input name="compiler" required></label>
    <button type="submit">Submit application</button></form><script>${REPORT_SCRIPT}</script>`,
  'plain-labels': `<h1>Engineer</h1><form>
    <div class="application-question"><div class="application-label">Full name<span>✱</span></div><div><input name="full_name" required></div></div>
    <div class="application-question"><div class="application-label">Current company</div><div><input name="org"></div></div>
    <div class="application-question"><div class="application-label">Which languages do you speak?<span>✱</span></div>
      <label><input type="checkbox" name="lang" value="a" required>English (ENG)</label><label><input type="checkbox" name="lang" value="b" required>French (FRA)</label><label><input type="checkbox" name="lang" value="c" required>German (GER)</label></div>
    <button type="submit">Submit application</button></form><script>${REPORT_SCRIPT}</script>`,
};

test('Forms built like Greenhouse, Lever and Ashby are filled, and open questions are asked', async () => {
  const seen = new Map<string, Record<string, string>>();
  const server = http.createServer((req, res) => {
    const parts = (req.url ?? '/').split('?')[0]!.split('/');
    const id = parts[1] ?? '';
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        seen.set(id, JSON.parse(body) as Record<string, string>);
        res.writeHead(204).end();
      });
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>Apply at Acme</title><style>label,input{display:block;margin:6px}</style>${PAGES[id] ?? ''}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-real-forms-'));
  const { app } = await buildApp({ logger: false, dataDir });
  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'forms@example.com', password: 'password123', fullName: 'Asha Verma' },
    });
    const headers = { authorization: `Bearer ${signup.json().user.accessToken as string}` };
    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers,
      payload: {
        fullName: 'Asha Verma',
        email: 'forms@example.com',
        phone: '+91 9876543210',
        location: 'Bengaluru, Karnataka',
        country: 'India',
        currentCompany: 'Northwind Tech',
        yearsExperience: 3,
        headline: 'Engineer',
        skills: ['React'],
      },
    });
    const fill = async (id: string) => {
      await app.inject({ method: 'POST', url: '/api/agent/company_ats/start', headers, payload: { url: `${base}/${id}/application` } });
      const res = await app.inject({ method: 'POST', url: '/api/agent/company_ats/chat', headers, payload: { message: 'fill this form' } });
      const snapshot = res.json().snapshot as { status: string; pauseMessage: string | null };
      await new Promise((resolve) => setTimeout(resolve, 200));
      const stop = await app.inject({ method: 'POST', url: '/api/agent/company_ats/stop', headers });
      return { ...snapshot, stopped: stop.json().snapshot as { status: string }, fields: seen.get(id) ?? {} };
    };

    const late = await fill('late-form');
    assert.equal(late.fields.full_name, 'Asha Verma', 'a form that appears after 4 seconds is filled');
    assert.equal(late.fields.email, 'forms@example.com');
    assert.equal(late.status, 'waiting_review');
    assert.equal(late.stopped.status, 'ready', 'Stop ends the wait for the user');

    const dropdowns = await fill('dropdowns');
    assert.equal(dropdowns.fields.country, 'India');
    assert.equal(dropdowns.fields.team, undefined, 'an unknown dropdown is never guessed');
    assert.match(dropdowns.pauseMessage ?? '', /which of our teams/i);

    const long = await fill('long-form');
    assert.equal(long.fields.full_name, 'Asha Verma');
    assert.match(long.pauseMessage ?? '', /favourite compiler/i, 'a required question far down the page is asked');

    const plain = await fill('plain-labels');
    assert.equal(plain.fields.full_name, 'Asha Verma');
    assert.equal(plain.fields.org, 'Northwind Tech');
    assert.match(plain.pauseMessage ?? '', /which languages do you speak/i);
    assert.doesNotMatch(plain.pauseMessage ?? '', /french|german/i, 'a list of checkboxes is one question');

    for (const [id, fields] of seen) assert.equal(fields.__sent, undefined, `${id} was sent`);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);
  }
});
