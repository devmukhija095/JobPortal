import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultProfile } from '../services/data-store.helpers.js';
import { evaluateJobFit } from '../services/job-fit.service.js';
import { splitSearchQuery } from '../services/job-search.service.js';
import { getPlatformAdapter } from '../services/platform-registry.js';

test('Step 4: splitSearchQuery splits 12 real titles into clean role, level, and location', () => {
  const cases: Array<{
    query: string;
    location?: string;
    role: string;
    level: string | null;
    place?: string;
  }> = [
    { query: 'Frontend Developer Fresher', location: 'Pune', role: 'Frontend Developer', level: 'fresher', place: 'Pune' },
    { query: 'React Developer Fresher in Pune', role: 'React Developer', level: 'fresher', place: 'Pune' },
    { query: 'Junior UI Developer', location: 'Bengaluru', role: 'UI Developer', level: 'junior', place: 'Bengaluru' },
    { query: 'Software Engineer Intern', role: 'Software Engineer', level: 'intern' },
    { query: 'Intern', role: 'Intern', level: 'intern' },
    { query: 'Entry Level Full Stack Developer', role: 'Full Stack Developer', level: 'entry' },
    { query: 'Frontend Developer (Fresher)', location: 'Mumbai', role: 'Frontend Developer', level: 'fresher', place: 'Mumbai' },
    { query: '0-1 years React Developer', role: 'React Developer', level: 'fresher' },
    { query: 'Trainee Web Developer', role: 'Web Developer', level: 'fresher' },
    { query: 'Associate Frontend Developer', role: 'Frontend Developer', level: 'junior' },
    { query: 'Frontend Developer - Fresher', location: 'Hyderabad', role: 'Frontend Developer', level: 'fresher', place: 'Hyderabad' },
    { query: 'Senior Node.js Developer in Remote', role: 'Node.js Developer', level: 'senior', place: 'Remote' },
  ];

  assert.equal(cases.length, 12);
  for (const c of cases) {
    const out = splitSearchQuery(c.query, c.location ?? '');
    assert.equal(out.role, c.role, `For "${c.query}": expected role "${c.role}", got "${out.role}"`);
    assert.equal(out.level, c.level, `For "${c.query}": expected level "${c.level}", got "${out.level}"`);
    if (c.place !== undefined) {
      assert.equal(out.location, c.place, `For "${c.query}": expected location "${c.place}", got "${out.location}"`);
    }
  }
});

test('Step 4: Wellfound and Internshala search URLs never include "fresher" in the role slug', () => {
  const wf = getPlatformAdapter('wellfound').buildSearchUrl('Frontend Developer Fresher', 'Pune');
  assert.equal(wf, 'https://wellfound.com/role/frontend-developer');

  const isUrl = getPlatformAdapter('internshala').buildSearchUrl('Frontend Developer Fresher', 'Pune');
  assert.equal(isUrl, 'https://internshala.com/jobs/frontend-developer-jobs-in-pune/');
  assert.ok(!/fresher/i.test(isUrl));

  const split = splitSearchQuery('Frontend Developer Fresher', 'Pune');
  assert.equal(split.role, 'Frontend Developer');
  assert.equal(split.level, 'fresher');
  assert.equal(split.location, 'Pune');

  const fallbacks = getPlatformAdapter('wellfound').buildFallbackSearchUrls?.('Frontend Developer Fresher', 'Pune') ?? [];
  assert.ok(fallbacks.includes('https://wellfound.com/role/frontend-engineer'));
  assert.ok(fallbacks.includes('https://wellfound.com/role/r/frontend-developer'));
});

test('Blank new-user profile does not drop every search result under default minMatchScore=50', () => {
  const empty = defaultProfile('new-u', 'new@example.com');
  const fit = evaluateJobFit({
    profile: empty,
    title: 'Software Engineer',
    company: 'Acme',
    location: 'Bengaluru',
    description: 'Build web apps with React.',
    minMatchScore: 50,
  });
  assert.equal(fit.verdict, 'not_sure');
  assert.match(fit.reason, /profile/i);
});
