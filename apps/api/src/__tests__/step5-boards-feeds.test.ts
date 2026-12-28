import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultEmailOutreachSettingsView, defaultProfile } from '../services/data-store.helpers.js';
import {
  crawlPublicAtsBoards,
  fetchPublicJobFeeds,
  findCompanyPublicHiringEmails,
  type FetchLike,
} from '../services/discovery.service.js';

function makeFresherPuneProfile() {
  const p = defaultProfile('u-step5', 'fresher@example.com');
  p.fullName = 'Aarav Kulkarni';
  p.preferredRoles = ['Frontend Developer', 'React Developer'];
  p.skills = ['React', 'JavaScript', 'TypeScript', 'HTML', 'CSS'];
  p.yearsExperience = 0;
  p.location = 'Pune, India';
  p.country = 'India';
  return p;
}

test('Step 5: crawlPublicAtsBoards scans the ENTIRE board (300 jobs) and finds matches after index 200', async () => {
  const profile = makeFresherPuneProfile();
  const makeGhJobs = () => {
    const arr: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 300; i++) {
      if (i === 215 || i === 278) {
        arr.push({
          title: i === 215 ? 'Frontend Developer' : 'React Developer',
          location: { name: 'Pune, India' },
          absolute_url: `https://boards.greenhouse.io/bigco/jobs/${i}`,
          content: '<p>Build React and TypeScript web apps in Pune.</p>',
          updated_at: new Date().toISOString(),
        });
      } else {
        arr.push({
          title: 'Account Executive',
          location: { name: 'Dublin, Ireland' },
          absolute_url: `https://boards.greenhouse.io/bigco/jobs/${i}`,
          content: '<p>Enterprise quota-carrying sales role in Dublin.</p>',
          updated_at: new Date().toISOString(),
        });
      }
    }
    return arr;
  };

  const makeLeverJobs = () => {
    const arr: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 250; i++) {
      arr.push(
        i === 230
          ? {
              text: 'Junior Frontend Developer',
              hostedUrl: 'https://jobs.lever.co/biglever/230',
              descriptionPlain: 'React, JavaScript, CSS in Pune, India.',
              categories: { location: 'Pune, India' },
              createdAt: Date.now(),
            }
          : {
              text: 'Account Executive',
              hostedUrl: `https://jobs.lever.co/biglever/${i}`,
              descriptionPlain: 'Dublin sales role.',
              categories: { location: 'Dublin, Ireland' },
              createdAt: Date.now(),
            },
      );
    }
    return arr;
  };

  const makeAshbyJobs = () => {
    const arr: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 250; i++) {
      arr.push(
        i === 240
          ? {
              title: 'React Developer',
              location: 'Bengaluru, India',
              jobUrl: 'https://jobs.ashbyhq.com/bigashby/240',
              descriptionPlain: 'React and TypeScript frontend engineering.',
              publishedAt: new Date().toISOString(),
            }
          : {
              title: 'Account Executive',
              location: 'Dublin, Ireland',
              jobUrl: `https://jobs.ashbyhq.com/bigashby/${i}`,
              descriptionPlain: 'Dublin sales role.',
              publishedAt: new Date().toISOString(),
            },
      );
    }
    return arr;
  };

  const fetchFn: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('boards-api.greenhouse.io/v1/boards/bigco/')) {
      return new Response(JSON.stringify({ jobs: makeGhJobs() }), { status: 200 });
    }
    if (url.includes('api.lever.co/v0/postings/biglever')) {
      return new Response(JSON.stringify(makeLeverJobs()), { status: 200 });
    }
    if (url.includes('api.ashbyhq.com/posting-api/job-board/bigashby')) {
      return new Response(JSON.stringify({ jobs: makeAshbyJobs() }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  const res = await crawlPublicAtsBoards({
    targets: ['greenhouse:bigco', 'lever:biglever', 'ashby:bigashby'],
    profile,
    limitPerBoard: 20,
    fetchFn,
  });

  assert.equal(res.errors.length, 0);
  const urls = res.jobs.map((j) => j.jobUrl);
  assert.ok(urls.includes('https://boards.greenhouse.io/bigco/jobs/215'), 'must find Greenhouse job #215');
  assert.ok(urls.includes('https://boards.greenhouse.io/bigco/jobs/278'), 'must find Greenhouse job #278');
  assert.ok(urls.includes('https://jobs.lever.co/biglever/230'), 'must find Lever job #230');
  assert.ok(urls.includes('https://jobs.ashbyhq.com/bigashby/240'), 'must find Ashby job #240');
  assert.ok(
    !res.jobs.some((j) => /Account Executive|Dublin/i.test(`${j.title} ${j.location}`)),
    'must never save Account Executive in Dublin for a fresher in Pune',
  );
  for (const job of res.jobs) {
    assert.ok(job.fitVerdict === 'fits' || job.fitVerdict === 'not_sure');
    assert.ok(Boolean(job.fitReason), 'must include plain fitReason');
  }
});

test('Step 5: crawlPublicAtsBoards resolves plain company names and careers URLs, and reports unknown companies honestly', async () => {
  const profile = makeFresherPuneProfile();
  const fetchFn: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('api.lever.co/v0/postings/stripe')) {
      return new Response(
        JSON.stringify([
          {
            text: 'Frontend Developer',
            hostedUrl: 'https://jobs.lever.co/stripe/1',
            descriptionPlain: 'React and TypeScript in Bengaluru, India.',
            categories: { location: 'Bengaluru, India' },
            createdAt: Date.now(),
          },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('api.ashbyhq.com/posting-api/job-board/acmelabs')) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              title: 'React Developer',
              location: 'Remote - India',
              jobUrl: 'https://jobs.ashbyhq.com/acmelabs/1',
              descriptionPlain: 'Remote React role open to India.',
              publishedAt: new Date().toISOString(),
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('not found', { status: 404 });
  };

  const res = await crawlPublicAtsBoards({
    targets: ['Stripe', 'https://acmelabs.io/careers', 'NoSuchCompanyXYZ'],
    profile,
    fetchFn,
  });

  assert.ok(res.jobs.some((j) => j.jobUrl === 'https://jobs.lever.co/stripe/1'));
  assert.ok(res.jobs.some((j) => j.jobUrl === 'https://jobs.ashbyhq.com/acmelabs/1'));
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0]!, /could not find.*board.*NoSuchCompanyXYZ/i);
});

test('Step 5: one broken feed does not stop other feeds from returning jobs', async () => {
  const profile = makeFresherPuneProfile();
  const fetchFn: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('arbeitnow.com')) {
      throw new Error('upstream 502 timeout');
    }
    if (url.includes('remotive.com')) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              title: 'React Developer',
              company_name: 'GoodRemoteCo',
              candidate_required_location: 'India',
              url: 'https://remotive.com/jobs/1',
              description: '<p>React and TypeScript frontend developer role in India.</p>',
              publication_date: new Date().toISOString(),
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('not found', { status: 404 });
  };

  const res = await fetchPublicJobFeeds({
    feeds: ['arbeitnow', 'remotive'],
    profile,
    fetchFn,
  });

  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0]!, /arbeitnow/i);
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0]!.company, 'GoodRemoteCo');
});

test('Step 5: hiring email finder notes when none are found, and public feeds default off', async () => {
  const defaults = defaultEmailOutreachSettingsView('dev@example.com');
  assert.deepEqual(defaults.publicFeedsEnabled, []);

  const res = await findCompanyPublicHiringEmails({
    domainOrUrl: 'bigcorp.example',
    fetchFn: async () => new Response('<html><body>Apply via our portal.</body></html>', { status: 200 }),
  });
  assert.deepEqual(res.emails, []);
  assert.match(res.note ?? '', /most large companies do not show one/i);
});
