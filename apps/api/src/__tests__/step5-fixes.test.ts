import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultProfile } from '../services/data-store.helpers.js';
import {
  checkJobLinkHealth,
  fetchPublicJobFeeds,
  safeFetchPublicUrl,
} from '../services/discovery.service.js';
import { parseResumeDeterministically as extractResumeFieldsDeterministic } from '../services/resume-parser.service.js';

test('Step 5.1: resume parser extracts current company across 10 common layouts', () => {
  const layouts: Array<{ resume: string; expectedCompany: string }> = [
    {
      resume: 'Asha Verma\nExperience\nFull Stack Developer, Acme Labs, Bengaluru\nJan 2024 - Present',
      expectedCompany: 'Acme Labs',
    },
    {
      resume: 'Asha Verma\nWork Experience\nSoftware Engineer | Orbit Systems | Pune\n2023 - Present',
      expectedCompany: 'Orbit Systems',
    },
    {
      resume: 'Asha Verma\nExperience\nFrontend Engineer - Northwind Tech, Mumbai\nMar 2022 - Present',
      expectedCompany: 'Northwind Tech',
    },
    {
      resume: 'Asha Verma\nExperience\nSoftware Engineer at Zeta Corp\n2023 - Present',
      expectedCompany: 'Zeta Corp',
    },
    {
      resume: 'Asha Verma\nCurrent Company: Nimbus AI\nSkills: React, TypeScript',
      expectedCompany: 'Nimbus AI',
    },
    {
      resume: 'Asha Verma\nExperience\nPixel Studio   Jan 2023 - Present\nBuilt React dashboards',
      expectedCompany: 'Pixel Studio',
    },
    {
      resume: 'Asha Verma\nExperience\nSenior Developer @ CloudBridge\n2021 - Present',
      expectedCompany: 'CloudBridge',
    },
    {
      resume: 'Asha Verma\nProfessional Experience\nBackend Engineer, DataFlow Inc., Hyderabad\n2022 - Present',
      expectedCompany: 'DataFlow Inc.',
    },
    {
      resume: 'Asha Verma\nEmployment History\nReact Developer — BrightSoft Solutions — Remote\n2024 - Present',
      expectedCompany: 'BrightSoft Solutions',
    },
    {
      resume: 'Asha Verma\nExperience\nEmployer: Horizon FinTech\nRole: Software Engineer',
      expectedCompany: 'Horizon FinTech',
    },
  ];

  for (const [i, tc] of layouts.entries()) {
    const parsed = extractResumeFieldsDeterministic(tc.resume);
    assert.equal(
      parsed.currentCompany,
      tc.expectedCompany,
      `layout #${i + 1}: expected "${tc.expectedCompany}", got "${parsed.currentCompany ?? ''}"`,
    );
  }
});

test('Step 5.2: resume parser captures bare portfolio links in header lines', () => {
  const txt = `Dev Mukhija
dev@example.com | +91 9876543210 | devmukhija.dev | linkedin.com/in/devmukhija | github.com/devmukhija
Full Stack Developer
Skills: React, TypeScript, Node.js`;
  const parsed = extractResumeFieldsDeterministic(txt);
  assert.equal(parsed.portfolioUrl, 'https://devmukhija.dev');
  assert.equal(parsed.linkedinUrl, 'https://linkedin.com/in/devmukhija');
  assert.equal(parsed.githubUrl, 'https://github.com/devmukhija');

  // Degree abbreviations like B.Tech must never be mistaken for a .tech portfolio URL.
  const noPortfolio = extractResumeFieldsDeterministic(
    'Asha Verma\nB.Tech Computer Science\nasha@example.com | +91 9876543210\nM.Tech Data Science',
  );
  assert.equal(noPortfolio.portfolioUrl, undefined);
});

test('Step 5.3: fetchPublicJobFeeds filters out unrelated non-tech roles for a Frontend Developer profile', async () => {
  const profile = {
    ...defaultProfile('u1', 'dev@example.com'),
    headline: 'Frontend Developer',
    preferredRoles: ['Frontend Developer'],
    skills: ['React', 'TypeScript', 'CSS'],
  };
  const freshIso = new Date().toISOString();
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('remotive.com')) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              title: 'Frontend React Developer',
              company_name: 'GoodWeb',
              candidate_required_location: 'Remote',
              url: 'https://remotive.com/jobs/10',
              description: 'React TypeScript CSS UI engineering',
              publication_date: freshIso,
            },
            {
              title: 'Mechanical Engineer',
              company_name: 'SteelWorks',
              candidate_required_location: 'Remote',
              url: 'https://remotive.com/jobs/11',
              description: 'CAD SolidWorks hydraulics and thermodynamics',
              publication_date: freshIso,
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  const res = await fetchPublicJobFeeds({
    feeds: ['remotive'],
    profile,
    fetchFn: mockFetch,
  });
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0]?.title, 'Frontend React Developer');
});

test('Step 5.4: link health follows up to 5 redirects, catches careers-root redirect, and marks errors uncertain', async () => {
  let hopCount = 0;
  const fiveHopFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith('https://jobs.example/hop/')) {
      hopCount += 1;
      const n = Number(url.split('/').pop());
      if (n < 5) {
        return new Response(null, {
          status: 302,
          headers: { location: `https://jobs.example/hop/${n + 1}` },
        });
      }
      return new Response('<html><body>Active role applying now</body></html>', { status: 200 });
    }
    if (url === 'https://stripe.example/jobs/listing/role/12345') {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://stripe.example/jobs' },
      });
    }
    if (url === 'https://stripe.example/jobs') {
      return new Response('<html><body>Explore all open positions at Stripe.</body></html>', { status: 200 });
    }
    if (url === 'https://loop.example/a') {
      return new Response(null, { status: 302, headers: { location: 'https://loop.example/b' } });
    }
    if (url === 'https://loop.example/b') {
      return new Response(null, { status: 302, headers: { location: 'https://loop.example/a' } });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  // 5 redirects allowed by default
  const okRes = await safeFetchPublicUrl('https://jobs.example/hop/1', {}, { fetchFn: fiveHopFetch });
  assert.equal(okRes.status, 200);
  assert.ok(hopCount >= 5);

  // Redirect from specific job listing to generic /jobs root => closed
  const deadStripe = await checkJobLinkHealth({
    url: 'https://stripe.example/jobs/listing/role/12345',
    fetchFn: fiveHopFetch,
  });
  assert.equal(deadStripe.alive, false);
  assert.match(deadStripe.reason, /careers|jobs|closed|redirected/i);

  // Redirect loop => not sure (never falsely "OK")
  const loopHealth = await checkJobLinkHealth({
    url: 'https://loop.example/a',
    fetchFn: fiveHopFetch,
  });
  assert.equal(loopHealth.uncertain, true);
  assert.match(loopHealth.reason, /not sure/i);
});
