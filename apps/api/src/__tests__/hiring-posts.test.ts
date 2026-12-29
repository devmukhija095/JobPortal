import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import {
  inferCompanyFromText,
  inferRoleFromText,
  isJobSeekerPost,
  renderOutreachTemplate,
  splitTextAroundEmails,
} from '../services/email-outreach.service.js';
import { roleFits } from '../services/job-fit.service.js';
import { defaultProfile } from '../services/data-store.helpers.js';

test('job title and company are read from hiring posts of all kinds', () => {
  const read = (t: string) => [inferRoleFromText(t), inferCompanyFromText(t, 'x@gmail.com')];
  assert.deepEqual(read('#hiring React Developer fresher in Mumbai for Lumen Apps. Send your CV'), ['React Developer', 'Lumen Apps']);
  assert.deepEqual(read('We are hiring! Digital Marketing Executive at BrightLeaf Media, Kochi.'), ['Digital Marketing Executive', 'BrightLeaf Media']);
  assert.equal(inferRoleFromText('Urgent opening: Senior Java Architect, 12+ years'), 'Senior Java Architect');
  assert.equal(inferRoleFromText('We are looking for an experienced Accountant for our Lucknow office'), 'Accountant');
  assert.equal(inferRoleFromText('We need a Store Manager. Walk in today.'), 'Store Manager');
  assert.equal(inferRoleFromText('Hello everyone, happy Monday'), '');
});

test('a job that names your own tool fits: React for a frontend developer who knows React', () => {
  const fits = (title: string, skills: string[]) => roleFits(['Frontend Developer'], skills, title, '');
  assert.equal(fits('React Developer', ['React']), true);
  assert.equal(fits('React.js Engineer', ['React', 'TypeScript']), true);
  assert.equal(fits('Angular Developer', ['React']), false);
  assert.equal(fits('React Native Developer', ['React']), false);
  assert.equal(fits('Java Developer', ['Java']), false, 'a frontend developer does not ask for backend work');
  assert.equal(roleFits(['Backend Developer'], ['Java'], 'Java Developer', ''), true);
});

test('a person who looks for a job is not a recruiter', () => {
  for (const t of [
    'I am looking for a job as frontend developer. Please contact me at neha.k@personal.example',
    "I'm actively seeking new opportunities in marketing. Reach me at a@b.example",
    '#OpenToWork I was laid off last week. a@b.example',
  ]) assert.equal(isJobSeekerPost(t), true, t);
  for (const t of [
    'I am looking for a React developer for my team. Send your CV to a@b.example',
    'I am hiring for a frontend role. a@b.example',
    'If you are open to work, share your resume at a@b.example',
    'We are looking for candidates for the role of analyst. a@b.example',
  ]) assert.equal(isJobSeekerPost(t), false, t);
});

test('text without structure is split at each email, and a fresher gets a correct sentence', () => {
  assert.deepEqual(splitTextAroundEmails('A role\nmail a@x.example\nB role\nmail b@y.example\n'), ['A role\nmail a@x.example', 'B role\nmail b@y.example']);
  assert.equal(splitTextAroundEmails('one\na@x.example').length, 1);
  const { body } = renderOutreachTemplate({
    profile: { ...defaultProfile('u', 'a@b.example'), fullName: 'Test', skills: ['React'] },
    role: 'React Developer', company: 'Lumen', recipientName: '',
  });
  assert.match(body, /I bring hands-on experience with React/);
});

const POSTS: Array<[string, string]> = [
  ['Asha Rao', 'We are hiring! Frontend Developer (React) at BlueKite Technologies, Pune. 0-1 years. Share your resume at careers@bluekite.example'],
  ['Vikram Shah', 'Urgent opening: Senior Java Architect, 12+ years, Hyderabad at OakStone Systems. Email cv to jobs@oakstone.example'],
  ['Meera Iyer', '#hiring React Developer fresher in Mumbai for Lumen Apps. Send your CV: hr [at] lumenapps [dot] example'],
  ['Neha K', 'I am looking for a job as frontend developer. Please contact me at neha.k@personal.example'],
  ['John Miller', 'Hiring Frontend Engineer, New York onsite, US citizens only, Harbor Inc. resume@harbor.example'],
];
const LAYOUTS: Record<string, string> = {
  known: POSTS.map(([a, t], i) => `<div class="feed-shared-update-v2" data-urn="urn:li:activity:${i}"><span class="update-components-actor__name">${a}</span><p>${t}</p></div>`).join(''),
  comments: POSTS.map(([a, t]) => `<div class="x1"><div><p>${a}</p><p>${t}</p></div><div><button>Like</button><button>Comment</button></div></div>`).join(''),
  list: POSTS.map(([a, t]) => `<div role="listitem" class="_a1"><p>${a}</p><p>${t}</p></div>`).join(''),
  unknown: POSTS.map(([a, t]) => `<div class="q"><div><p>${a}</p></div><div><p>${t}</p></div></div>`).join(''),
  behindMore: POSTS.map(([a, t], i) => `<div class="x1"><p>${a}</p><p id="p${i}">Hiring news</p><button onclick="document.getElementById('p${i}').textContent=${JSON.stringify(t).replace(/"/g, '&quot;')};this.remove()">…more</button><button>Comment</button></div>`).join(''),
};

test('every page layout gives the same two emails; wrong jobs and job seekers get none', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-posts-'));
  const { app, store, agent } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('someone@example.com', 'Practice-1234');
    assert.ok(user);
    await store.upsertProfile(user, {
      fullName: 'Test Person', location: 'Pune', country: 'India', headline: 'Frontend Developer',
      preferredRoles: ['Frontend Developer'], skills: ['React', 'TypeScript'], yearsExperience: 0,
    });
    const session = await (agent as unknown as { getActivePage: (u: unknown, p: string) => Promise<{ page: import('playwright').Page }> }).getActivePage(user, 'linkedin');
    // Nobody watches the live view, so the scan uses the main tab. Every address there shows the practice posts.
    const page = session.page;
    let html = '';
    await page.unroute('**/*');
    await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body><nav><button>Home</button></nav><main>${html}</main></body>` }));
    page.route = async () => undefined as never;
    page.unroute = async () => undefined;
    for (const [name, body] of Object.entries(LAYOUTS)) {
      html = body;
      for (const old of await store.listEmailOutreachItems(user.id)) await store.deleteEmailOutreachItem(user.id, old.id);
      const res: import('fastify').LightMyRequestResponse = await app.inject({
        method: 'POST', url: '/api/outreach/scan', headers: { authorization: `Bearer ${user.accessToken}` },
        payload: { platform: 'linkedin', mode: 'linkedin_posts', maxScrolls: 0, query: `hiring frontend ${name}` },
      });
      const out: Record<string, never[]> & { jobSeekersSkipped: number } = res.json();
      assert.deepEqual(
        out.added.map((a: Record<string, string>) => [a.recipientEmail, a.recipientName, a.role, a.company]).sort(),
        [
          ['careers@bluekite.example', 'Asha Rao', 'Frontend Developer', 'BlueKite Technologies'],
          ['hr@lumenapps.example', 'Meera Iyer', 'React Developer', 'Lumen Apps'],
        ],
        name,
      );
      assert.deepEqual(out.skippedNotFit.map((s: { recipientEmail: string }) => s.recipientEmail).sort(), ['jobs@oakstone.example', 'resume@harbor.example'], name);
      assert.ok(out.skippedNotFit.every((s: { reason: string }) => s.reason.length > 10), name);
      assert.equal(out.jobSeekersSkipped, 1, name);
    }

    // The same search again, while its page is still open, must show the posts of now.
    const again = async (body: string) => {
      html = body;
      const res = await app.inject({
        method: 'POST', url: '/api/outreach/scan', headers: { authorization: `Bearer ${user.accessToken}` },
        payload: { platform: 'linkedin', mode: 'linkedin_posts', maxScrolls: 0, query: 'hiring frontend again' },
      });
      return (res.json().added as Array<{ recipientEmail: string }>).map((a) => a.recipientEmail);
    };
    await again(LAYOUTS.comments!);
    const fresh = '<div><p>Ravi Das</p><p>We are hiring! Frontend Developer (React) at NewLeaf Labs, Pune. 0-1 years. Share your resume at jobs@newleaf.example</p><button>Comment</button></div>';
    assert.deepEqual(await again(fresh), ['jobs@newleaf.example'], 'a repeated search loads the page again');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
