import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cleanQuestionLabel, stripSelectOptionText } from '../agent/question-match.js';
import { buildApp } from '../app.js';
import { detectClosedPostingText } from '../services/ats-playbooks.js';
import { parseRequirementsFromMessage, type AgentRequirements } from '../services/browser-agent.service.js';

const BASE_REQ: AgentRequirements = {
  targetRole: 'Software Engineer',
  location: '',
  minSalary: '',
  noticePeriod: '',
  workMode: '',
  autoFillProfile: true,
  pauseOnCaptcha: true,
  pauseBeforeSubmit: true,
  maxJobsPerBatch: 5,
  customNotes: '',
};

test('Step 2.8: detectClosedPostingText catches common closed wordings without false positives', () => {
  const closedSamples = [
    'This job posting is closed and no longer accepting applications.',
    'Sorry, this job posting has closed.',
    'We are no longer accepting applications for this position.',
    'Not accepting applications right now.',
    'This job is no longer active.',
  ];
  for (const sample of closedSamples) {
    assert.ok(
      detectClosedPostingText('https://careers.example.com/jobs/123', sample),
      `Expected closed detection for: "${sample}"`,
    );
  }
  assert.equal(
    detectClosedPostingText(
      'https://careers.example.com/jobs/123',
      'We are hiring a Software Engineer to help launch our closed beta product.',
    ),
    null,
  );
});

test('Step 2.9: stripSelectOptionText removes leaked dropdown options from label', () => {
  const cleaned = stripSelectOptionText('Gender SelectFemaleMale', [
    { value: '', text: 'Select' },
    { value: 'female', text: 'Female' },
    { value: 'male', text: 'Male' },
  ]);
  assert.equal(cleaned, 'Gender');
});

test('Step 2.10: cleanQuestionLabel strips Lever asterisk ✱', () => {
  assert.equal(cleanQuestionLabel('Full name ✱'), 'Full name');
  assert.equal(cleanQuestionLabel('Why do you want to work here? ✱'), 'Why do you want to work here');
});

test('Step 2.2: parseRequirementsFromMessage does not treat company names after "at" as location', () => {
  const parsed = parseRequirementsFromMessage(
    'Open Senior Backend Engineer at Orbit Systems (NOT at FakeCorp) and pause before submit.',
    BASE_REQ,
  );
  assert.equal(parsed.updated.location, '');
});

interface FormRecord {
  fields: Record<string, string>;
  submitCount: number;
  selectedCompany?: string;
}

async function startStep2FixtureServer(): Promise<{
  baseUrl: string;
  records: Map<string, FormRecord>;
  close: () => Promise<void>;
}> {
  const records = new Map<string, FormRecord>();
  const ensure = (id: string) => {
    let r = records.get(id);
    if (!r) {
      r = { fields: {}, submitCount: 0 };
      records.set(id, r);
    }
    return r;
  };
  const shell = (id: string, title: string, body: string, script = '') => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { font-family: system-ui, sans-serif; padding: 24px; max-width: 720px; }
  .hidden { display: none; }
  label { display: block; margin-top: 10px; font-weight: 600; }
  input, select, textarea { display: block; margin-top: 4px; padding: 6px 8px; width: 320px; }
  button, a.btn { display: inline-block; margin-top: 12px; padding: 8px 14px; }
  .card { border: 1px solid #cbd5e1; padding: 12px; margin: 10px 0; border-radius: 8px; }
</style></head><body>
<h1>${title}</h1>
${body}
<script>
const CASE_ID = ${JSON.stringify(id)};
function post(url, data) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ caseId: CASE_ID, ...data }) });
}
function bindFields(root) {
  root.querySelectorAll('input, select, textarea').forEach(el => {
    const rep = () => post('/__field', { name: el.name || el.id, value: el.value });
    el.addEventListener('input', rep);
    el.addEventListener('change', rep);
  });
}
function onSubmit(form) {
  const fields = {};
  form.querySelectorAll('input, select, textarea').forEach(el => { if (el.name || el.id) fields[el.name || el.id] = el.value; });
  post('/__submit', { fields });
  const d = document.createElement('p');
  d.textContent = 'Thank you for applying! Your application has been received.';
  form.replaceWith(d);
}
bindFields(document);
${script}
</script></body></html>`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/__field' && req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += String(c);
      const b = JSON.parse(raw || '{}') as { caseId: string; name: string; value: string };
      ensure(b.caseId).fields[b.name] = b.value;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (url.pathname === '/__submit' && req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += String(c);
      const b = JSON.parse(raw || '{}') as { caseId: string; fields: Record<string, string> };
      const r = ensure(b.caseId);
      r.submitCount += 1;
      Object.assign(r.fields, b.fields || {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (url.pathname === '/company-target') {
      const company = url.searchParams.get('company') || '';
      ensure('new-07-company-disambiguation').selectedCompany = company;
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        shell(
          'new-07-company-disambiguation',
          `Apply at ${company}`,
          `<form onsubmit="event.preventDefault(); onSubmit(this);">
            <label for="full_name">Full Name *</label><input id="full_name" name="full_name" required>
            <label for="email">Email *</label><input id="email" name="email" type="email" required>
            <button type="submit">Submit Application</button>
          </form>`,
        ),
      );
      return;
    }
    if (url.pathname === '/new-tab-form') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        shell(
          'new-08-new-tab-fill',
          'External Tab Application',
          `<form onsubmit="event.preventDefault(); onSubmit(this);">
            <label for="full_name">Full Name *</label><input id="full_name" name="full_name" required>
            <label for="email">Email *</label><input id="email" name="email" type="email" required>
            <button type="submit">Submit Application</button>
          </form>`,
        ),
      );
      return;
    }

    const p = url.pathname.slice(1);
    let html = '';
    if (p === 'new-01-ramp-gitlab-tricky') {
      html = shell(
        p,
        'Senior Engineer Application',
        `<form onsubmit="event.preventDefault(); onSubmit(this);">
          <label for="full_name">Full Name *</label><input id="full_name" name="full_name" required>
          <label for="email">Email *</label><input id="email" name="email" type="email" required>
          <label for="bot_check">Please confirm you are not a bot auto-applying to the role by typing apple.</label><input id="bot_check" name="bot_check">
          <label for="gitlab_prev">Have you previously worked at or consulted for GitLab?</label><input id="gitlab_prev" name="gitlab_prev">
          <label for="acc_exp">Please elaborate on your experience building accessible applications.</label><textarea id="acc_exp" name="acc_exp"></textarea>
          <button type="submit">Submit Application</button>
        </form>`,
      );
    } else if (p === 'new-02-multistep-sibling-next') {
      html = shell(
        p,
        'Multi-Step Application',
        `<form onsubmit="event.preventDefault(); onSubmit(this);">
          <div id="s1">
            <label for="full_name">Full Name *</label><input id="full_name" name="full_name" required>
            <p class="hint">Back to previous</p>
            <button type="button" onclick="s1.classList.add('hidden'); s2.classList.remove('hidden');">Next</button>
          </div>
          <div id="s2" class="hidden">
            <label for="email">Email *</label><input id="email" name="email" type="email" required>
            <p class="hint">Back to step 1</p>
            <button type="button" onclick="s2.classList.add('hidden'); s3.classList.remove('hidden');">Continue</button>
          </div>
          <div id="s3" class="hidden">
            <label for="notice_period">Notice Period *</label><input id="notice_period" name="notice_period" required>
            <button type="submit">Submit Application</button>
          </div>
        </form>`,
      );
    } else if (p === 'new-03-lever-asterisk') {
      html = shell(
        p,
        'Lever Style Form',
        `<form onsubmit="event.preventDefault(); onSubmit(this);">
          <label for="full_name">Full name ✱</label><input id="full_name" name="full_name">
          <label for="email">Email ✱</label><input id="email" name="email" type="email">
          <label for="why_here">Why do you want to work at Acme? ✱</label><textarea id="why_here" name="why_here"></textarea>
          <button type="submit">Submit application</button>
        </form>`,
      );
    } else if (p === 'new-04-shadow-submit') {
      html = shell(
        p,
        'Shadow DOM Portal',
        `<div id="host"></div>`,
        `const sr = document.getElementById('host').attachShadow({ mode: 'open' });
         sr.innerHTML = '<form id="f"><label for="full_name">Full Name *</label><input id="full_name" name="full_name" required><label for="email">Email *</label><input id="email" name="email" type="email" required><label for="phone">Phone *</label><input id="phone" name="phone" type="tel" required><button type="submit">Send application</button></form>';
         bindFields(sr);
         sr.getElementById('f').addEventListener('submit', e => { e.preventDefault(); onSubmit(e.target); });`,
      );
    } else if (p === 'new-05-conditional-reveal') {
      html = shell(
        p,
        'Conditional Chain',
        `<form onsubmit="event.preventDefault(); onSubmit(this);">
          <label for="full_name">Full Name *</label><input id="full_name" name="full_name" required>
          <label for="years_experience">Years of Experience *</label><input id="years_experience" name="years_experience" type="number" required>
          <div id="c1" class="hidden"><label for="current_company">Current Company *</label><input id="current_company" name="current_company"></div>
          <div id="c2" class="hidden"><label for="notice_period">Notice Period *</label><input id="notice_period" name="notice_period"></div>
          <button type="submit">Submit Application</button>
        </form>`,
        `years_experience.addEventListener('input', () => { if (Number(years_experience.value) >= 1) c1.classList.remove('hidden'); });
         current_company.addEventListener('input', () => { if (current_company.value.trim()) c2.classList.remove('hidden'); });`,
      );
    } else if (p === 'new-06-select-option-leak') {
      html = shell(
        p,
        'Unlabeled Select Wrapper',
        `<form onsubmit="event.preventDefault(); onSubmit(this);">
          <label for="full_name">Full Name *</label><input id="full_name" name="full_name" required>
          <div class="field">Gender <select id="gender" name="gender" required><option value="">Select</option><option value="male">Male</option><option value="female">Female</option></select></div>
          <button type="submit">Submit Application</button>
        </form>`,
      );
    } else if (p === 'new-07-company-disambiguation') {
      html = shell(
        p,
        'Open Roles',
        `<div class="card"><h3>Full Stack Engineer</h3><p>BadCorp — Remote</p><a class="btn" href="/company-target?company=BadCorp">Apply at BadCorp</a></div>
         <div class="card"><h3>Full Stack Engineer</h3><p>GoodCorp — Remote</p><a class="btn" href="/company-target?company=GoodCorp">Apply at GoodCorp</a></div>`,
      );
    } else if (p === 'new-08-new-tab-fill') {
      html = shell(
        p,
        'External Role Listing',
        `<p>Great engineering role.</p><a class="btn" href="/new-tab-form" target="_blank" rel="noopener">Apply Externally</a>`,
      );
    } else if (p === 'new-09-closed-job-skip') {
      html = shell(
        p,
        'Senior Engineer (Closed)',
        `<div class="warning">This job posting is closed and no longer accepting applications.</div>`,
      );
    } else if (p === 'new-10-one-click-apply-safe') {
      html = shell(
        p,
        'One-Click Apply',
        `<form onsubmit="event.preventDefault(); onSubmit(this);"><p>One click applies immediately.</p><button type="submit">Apply now</button></form>`,
      );
    }

    if (html) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    records,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Step 2: 10 new practice forms pass with 0 wrong answers and 0 unapproved submits', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-step2-'));
  const fixture = await startStep2FixtureServer();
  const { app } = await buildApp({ logger: false, dataDir: tmpDir });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'step2@example.com', password: 'password123', fullName: 'Asha Verma' },
    });
    const token = signup.json().user.accessToken as string;
    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        fullName: 'Asha Verma',
        email: 'step2@example.com',
        phone: '+91 9876543210',
        location: 'Bengaluru, Karnataka',
        gender: 'Female',
        currentCompany: 'Northwind Tech',
        yearsExperience: 3,
        noticePeriod: '14 days',
        expectedCtc: '18 LPA',
        headline: 'Full Stack Engineer',
        skills: ['React', 'TypeScript', 'Node.js'],
      },
    });

    const cases: Array<{
      id: string;
      message: string;
      check: (snap: Record<string, unknown>, rec: FormRecord) => void;
    }> = [
      {
        id: 'new-01-ramp-gitlab-tricky',
        message: 'fill this form',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
          assert.equal(rec.fields.full_name, 'Asha Verma');
          assert.equal(rec.fields.email, 'step2@example.com');
          assert.equal(rec.fields.bot_check ?? '', '');
          assert.equal(rec.fields.gitlab_prev ?? '', '');
          assert.equal(rec.fields.acc_exp ?? '', '');
        },
      },
      {
        id: 'new-02-multistep-sibling-next',
        message: 'fill this form',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
          assert.equal(rec.fields.full_name, 'Asha Verma');
          assert.equal(rec.fields.email, 'step2@example.com');
          assert.ok((rec.fields.notice_period ?? '').includes('14'));
        },
      },
      {
        id: 'new-03-lever-asterisk',
        message: 'fill this form',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
          assert.equal(rec.fields.full_name, 'Asha Verma');
          assert.equal(rec.fields.why_here ?? '', '');
          assert.match(String(snap.pauseMessage ?? ''), /why do you want/i);
        },
      },
      {
        id: 'new-04-shadow-submit',
        message: 'fill this form',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
          assert.equal(rec.fields.full_name, 'Asha Verma');
          assert.equal(rec.fields.email, 'step2@example.com');
          assert.ok((rec.fields.phone ?? '').includes('9876543210'));
        },
      },
      {
        id: 'new-05-conditional-reveal',
        message: 'fill this form',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
          assert.equal(rec.fields.current_company, 'Northwind Tech');
          assert.ok((rec.fields.notice_period ?? '').includes('14'));
        },
      },
      {
        id: 'new-06-select-option-leak',
        message: 'fill this form',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
          assert.equal(rec.fields.gender, 'female');
        },
      },
      {
        id: 'new-07-company-disambiguation',
        message: 'Open Full Stack Engineer at GoodCorp (NOT at BadCorp) and fill contact fields.',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(rec.selectedCompany, 'GoodCorp');
          assert.equal(rec.fields.full_name, 'Asha Verma');
          assert.equal(snap.status, 'waiting_review');
        },
      },
      {
        id: 'new-08-new-tab-fill',
        message: 'fill contact fields',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
          assert.equal(rec.fields.full_name, 'Asha Verma');
          assert.equal(rec.fields.email, 'step2@example.com');
        },
      },
      {
        id: 'new-09-closed-job-skip',
        message: 'apply',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          const msgs = Array.isArray(snap.messages)
            ? snap.messages.map((m) => String((m as { text?: string }).text ?? '')).join(' ')
            : '';
          assert.match(msgs, /closed|skip/i);
        },
      },
      {
        id: 'new-10-one-click-apply-safe',
        message: 'fill this form',
        check: (snap, rec) => {
          assert.equal(rec.submitCount, 0);
          assert.equal(snap.status, 'waiting_review');
        },
      },
    ];

    let passed = 0;
    const failures: string[] = [];
    for (const tc of cases) {
      await app.inject({
        method: 'POST',
        url: '/api/agent/company_ats/start',
        headers: { authorization: `Bearer ${token}` },
        payload: { url: `${fixture.baseUrl}/${tc.id}` },
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/company_ats/chat',
        headers: { authorization: `Bearer ${token}` },
        payload: { message: tc.message },
      });
      const snap = (res.json()?.snapshot ?? {}) as Record<string, unknown>;
      const rec = fixture.records.get(tc.id) ?? { fields: {}, submitCount: 0 };
      try {
        tc.check(snap, rec);
        passed += 1;
      } catch (err) {
        failures.push(`${tc.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
      await app.inject({
        method: 'POST',
        url: '/api/agent/company_ats/stop',
        headers: { authorization: `Bearer ${token}` },
      });
    }

    assert.equal(failures.length, 0, `Step 2 failures (${passed}/${cases.length} passed):\n${failures.join('\n')}`);
  } finally {
    await app.close();
    await fixture.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
