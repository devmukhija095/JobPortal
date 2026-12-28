import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultProfile } from '../services/data-store.helpers.js';
import { evaluateJobFit, extractMinRequiredYears, type JobFitVerdict } from '../services/job-fit.service.js';
import type { CandidateProfile } from '../types.js';

function person(years: number, over: Partial<CandidateProfile> = {}): CandidateProfile {
  return {
    ...defaultProfile('u', 'u@example.com'),
    headline: 'Frontend Developer',
    location: 'Pune',
    country: 'India',
    preferredRoles: ['Frontend Developer', 'React Developer'],
    preferredLocations: ['Pune'],
    yearsExperience: years,
    skills: ['React', 'JavaScript', 'HTML', 'CSS'],
    ...over,
  };
}

function verdict(
  profile: CandidateProfile,
  job: { title?: string; location?: string; description?: string },
): { verdict: JobFitVerdict; reason: string } {
  return evaluateJobFit({
    profile,
    title: job.title ?? 'Frontend Developer',
    company: 'Acme',
    location: job.location ?? 'Pune',
    description: job.description ?? 'React, JavaScript',
    minMatchScore: 50,
  });
}

function check(
  profile: CandidateProfile,
  cases: Array<[JobFitVerdict, { title?: string; location?: string; description?: string }]>,
): void {
  const wrong = cases
    .map(([want, job]) => ({ want, job, got: verdict(profile, job) }))
    .filter((c) => c.got.verdict !== c.want)
    .map((c) => `${JSON.stringify(c.job)}\n   want ${c.want}, got ${c.got.verdict}: ${c.got.reason}`);
  assert.deepEqual(wrong, [], wrong.join('\n'));
}

test('Step 2: years the company talks about are not years you need', () => {
  const cases: Array<[string, number | null]> = [
    ['We have 10+ years of experience serving clients. Freshers can apply.', 0],
    ['With 15 years in business, we build apps.', null],
    ['Our company has over 20 years of experience in banking software.', null],
    ['Founded 12 years ago, a team of 40.', null],
    ['Our founders have 25+ years of combined experience.', null],
    ['A 2 years service bond applies.', null],
    ['Needs a 4 year degree in computer science.', null],
    ['Applicants must be at least 18 years old.', null],
    ['You have 3 years of experience in React.', 3],
    ['Experience: 4 years', 4],
    ['Experience Required - 2 Years', 2],
    ['At least three years experience with React', 3],
    ['We are looking for someone with 5 years of experience', 5],
    ['We need 3 years of experience', 3],
    ['3+ years with React', 3],
    ['3 plus years of React', 3],
    ['Acme 2-5 Yrs Not disclosed Pune', 2],
    ['3 to 6 years', 3],
    ['0-2 Yrs React', 0],
    ['0 to 1 year', 0],
    ['Up to 2 years of experience', 0],
    ['Less than 1 year experience', 0],
    ['Freshers welcome', 0],
    ['Not for freshers. Minimum 2 years experience', 2],
    ['3+ years of experience, including 1+ years with TypeScript', 3],
    ['1 year of experience. 5 years with Java is a plus.', 1],
    ['React, JavaScript', null],
  ];
  const wrong = cases
    .map(([text, want]) => ({ text, want, got: extractMinRequiredYears(text) }))
    .filter((c) => c.got !== c.want);
  assert.deepEqual(wrong, []);
});

test('Step 2: experience decides for a fresher', () => {
  check(person(0), [
    ['fits', { description: 'We have 10+ years of experience serving clients. React, JavaScript.' }],
    ['fits', { description: 'With 15 years in business, we build apps. React HTML CSS' }],
    ['does_not_fit', { description: 'You have 3 years of experience in React and JavaScript' }],
    ['does_not_fit', { description: 'Experience: 4 years. React, JavaScript' }],
    ['does_not_fit', { title: 'Frontend Engineer III', location: 'Bengaluru' }],
    ['does_not_fit', { title: 'Frontend Developer II' }],
    ['fits', { title: 'Frontend Developer I' }],
  ]);
  check(person(8), [['does_not_fit', { title: 'Frontend Developer Intern' }]]);
});

test('Step 2: "global" or "Asia" in the text never makes a foreign job fit', () => {
  check(person(0), [
    ['does_not_fit', { location: 'US - Remote', description: 'React. We are a global company.' }],
    ['does_not_fit', { location: 'US - Remote', description: 'React.' }],
    ['does_not_fit', { location: 'Toronto, Canada-Remote', description: 'Serving customers globally. React' }],
    ['does_not_fit', { location: 'Remote - Germany', description: 'React for the Asia team' }],
    ['does_not_fit', { location: 'London (Hybrid / Remote)', description: 'A global leader. React' }],
    ['does_not_fit', { location: 'San Francisco, New York City, US-Remote', description: 'Global payments. React' }],
    ...['Berlin', 'Paris', 'Moscow', 'Hanoi', 'London', 'Tokyo', 'Dubai', 'Sydney', 'Toronto', 'Zurich', 'Madrid'].map(
      (location): ['does_not_fit', { location: string }] => ['does_not_fit', { location }],
    ),
    ['does_not_fit', { title: 'Frontend Developer (France)', location: 'Remote' }],
    ['fits', { title: 'Frontend Developer (India, Bangalore)', location: 'Remote' }],
    ['does_not_fit', { location: 'Krakow' }],
    ['does_not_fit', { location: 'Lisbon, Portugal' }],
    ['does_not_fit', { location: 'Tel Aviv, Israel' }],
    ['does_not_fit', { location: 'Bucharest' }],
    ['does_not_fit', { location: 'Taipei,Taiwan' }],
    ['does_not_fit', { location: 'Austin, TX' }],
    ['does_not_fit', { location: 'Remote (EMEA)' }],
    ['does_not_fit', { location: 'Remote', description: 'React. You must be based in the United States.' }],
    ['does_not_fit', { location: 'Remote', description: 'React. US citizens only.' }],
    ['not_sure', { location: 'Remote', description: 'React. We are a global company.' }],
    ['not_sure', { location: 'Full-time' }],
    ['not_sure', { location: '' }],
    ['fits', { location: 'Remote (Worldwide)' }],
    ['fits', { location: 'Remote - APAC' }],
    ['fits', { location: 'Anywhere' }],
    ['fits', { location: 'Bengaluru, IN' }],
    ['fits', { location: 'London or Pune' }],
    ['fits', { location: 'Nashik' }],
    ['fits', { location: 'Gurugram, Haryana' }],
    ['fits', { location: 'US - Remote', description: 'React. Open to candidates in India.' }],
    ['fits', { location: 'Remote', description: 'React. Work from anywhere in the world.' }],
  ]);
});

test('Step 2: your country is worked out from your city, and places you asked for are allowed', () => {
  check(person(0, { country: '', location: 'Nashik', preferredLocations: ['Nashik'] }), [
    ['does_not_fit', { location: 'Berlin, Germany' }],
    ['fits', { location: 'Pune' }],
  ]);
  check(person(0, { preferredLocations: ['Pune', 'Dubai'] }), [
    ['fits', { location: 'Dubai, UAE' }],
    ['does_not_fit', { location: 'Berlin, Germany' }],
  ]);
  check(person(4, { country: 'United States', location: 'Austin, TX', preferredLocations: ['Austin'] }), [
    ['fits', { location: 'US - Remote' }],
    ['fits', { location: 'Atlanta, Georgia' }],
    ['does_not_fit', { location: 'Berlin, Germany' }],
    ['does_not_fit', { location: 'Pune, India' }],
  ]);
});

test('Step 2: the job title decides the field, not a word in the text', () => {
  check(person(0), [
    ['fits', { title: 'UI Engineer' }],
    ['fits', { title: 'Web Developer (React)' }],
    ['fits', { title: 'Front End Developer' }],
    ['fits', { title: 'Full Stack Java and React Developer' }],
    ['does_not_fit', { title: 'Java Developer', description: 'Work with the frontend and React team' }],
    ['does_not_fit', { title: 'Android Developer', description: 'You talk to our frontend developers' }],
    ['does_not_fit', { title: 'UI Designer', description: 'Work with React developers' }],
  ]);
  check(person(0, { preferredRoles: ['Software Engineer'], headline: '' }), [
    ['fits', { title: 'Software Engineer, Payments' }],
    ['fits', { title: 'Frontend Developer' }],
    ['does_not_fit', { title: 'Tier III Service Desk Engineer' }],
    ['does_not_fit', { title: 'Integration Engineer' }],
    ['does_not_fit', { title: 'Offensive Security Engineer' }],
    ['does_not_fit', { title: 'Data Analytics Engineer (m/w/d)' }],
    ['does_not_fit', { title: 'Solutions Engineer' }],
  ]);
  check(person(1, { preferredRoles: ['Social Media Manager'], headline: '', skills: ['Instagram'] }), [
    ['fits', { title: 'Social Media Manager', description: 'Instagram' }],
    ['does_not_fit', { title: 'Senior Social Media Manager', description: 'Instagram' }],
  ]);
});
