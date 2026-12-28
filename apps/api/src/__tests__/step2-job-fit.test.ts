import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import type { MailTransportFactory, OutreachMailMessage } from '../services/email-outreach.service.js';
import { evaluateJobFit } from '../services/job-fit.service.js';
import { sendOutreachBatch } from '../services/outreach-runner.js';
import type { CandidateProfile } from '../types.js';

interface LabeledSample {
  id: string;
  profile: 'fresher' | 'mid' | 'senior';
  expected: 'good' | 'bad';
  title: string;
  company: string;
  location: string;
  salary?: string;
  description?: string;
  jobUrl?: string;
  postedAt?: string;
}

const NOW = new Date('2026-12-28T10:00:00.000Z');
const FRESH = new Date('2026-12-25T10:00:00.000Z').toISOString();
const STALE = new Date('2026-10-01T10:00:00.000Z').toISOString();

function makeProfiles(): Record<'fresher' | 'mid' | 'senior', CandidateProfile> {
  const fresher: CandidateProfile = {
    ...defaultProfile('u-fresher', 'fresher@example.com'),
    fullName: 'Asha Fresher',
    headline: 'Frontend Developer',
    location: 'Pune',
    country: 'India',
    preferredRoles: ['Frontend Developer', 'React Developer'],
    preferredLocations: ['Pune', 'Remote'],
    yearsExperience: 0,
    skills: ['React', 'JavaScript', 'TypeScript', 'HTML', 'CSS', 'Tailwind'],
  };
  const mid: CandidateProfile = {
    ...defaultProfile('u-mid', 'mid@example.com'),
    fullName: 'Rohan Mid',
    headline: 'Full Stack Developer',
    location: 'Bengaluru',
    country: 'India',
    preferredRoles: ['Full Stack Developer', 'React Developer', 'Node.js Developer'],
    preferredLocations: ['Bengaluru', 'Remote'],
    yearsExperience: 3,
    skills: ['React', 'TypeScript', 'Node.js', 'PostgreSQL', 'Express', 'REST API'],
  };
  const senior: CandidateProfile = {
    ...defaultProfile('u-senior', 'senior@example.com'),
    fullName: 'Meera Senior',
    headline: 'Senior Backend Engineer',
    location: 'Hyderabad',
    country: 'India',
    preferredRoles: ['Senior Backend Engineer', 'Staff Backend Engineer', 'Node.js Engineer'],
    preferredLocations: ['Hyderabad', 'Bengaluru', 'Remote'],
    yearsExperience: 8,
    skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'Docker', 'Kubernetes', 'AWS'],
  };
  return { fresher, mid, senior };
}

// 60 hand-labeled jobs (20 per profile: 10 good, 10 bad)
const SAMPLES: LabeledSample[] = [
  // ---- FRESHER (0 yrs, Pune, Frontend/React) — 10 GOOD ----
  { id: 'f-g1', profile: 'fresher', expected: 'good', title: 'Frontend Developer Intern', company: 'PixelCraft', location: 'Pune, India', salary: '4-6 LPA', description: 'React, JavaScript, HTML, CSS, 0-1 years experience.', postedAt: FRESH },
  { id: 'f-g2', profile: 'fresher', expected: 'good', title: 'Junior React Developer', company: 'BrightApps', location: 'Pune', description: 'Freshers welcome! Build UIs with React and TypeScript.', postedAt: FRESH },
  { id: 'f-g3', profile: 'fresher', expected: 'good', title: 'Frontend Developer - Fresher', company: 'WebNest', location: 'Remote, India', description: '0 years required. React, Tailwind CSS, JavaScript.', postedAt: FRESH },
  { id: 'f-g4', profile: 'fresher', expected: 'good', title: 'React.js Trainee Engineer', company: 'CloudMint', location: 'Bengaluru, India', description: 'Graduate trainee program. HTML, CSS, React, JavaScript.', postedAt: FRESH },
  { id: 'f-g5', profile: 'fresher', expected: 'good', title: 'Associate Frontend Engineer', company: 'FinSpark', location: 'Pune, Maharashtra', description: 'Entry level React & TypeScript developer role.', postedAt: FRESH },
  { id: 'f-g6', profile: 'fresher', expected: 'good', title: 'UI Developer (Fresher)', company: 'ZetaByte', location: 'Remote - Worldwide', description: 'React, CSS, JavaScript. Open to candidates anywhere.', postedAt: FRESH },
  { id: 'f-g7', profile: 'fresher', expected: 'good', title: 'React Developer', company: 'KiteLabs', location: 'Hyderabad, India', description: 'Building web apps using React and TypeScript.', postedAt: FRESH },
  { id: 'f-g8', profile: 'fresher', expected: 'good', title: 'Junior Frontend Engineer', company: 'NovaUI', location: 'Remote (India)', description: 'TypeScript, React, Tailwind CSS. No prior experience required.', postedAt: FRESH },
  { id: 'f-g9', profile: 'fresher', expected: 'good', title: 'Frontend Engineer', company: 'PulseHQ', location: 'Mumbai, India', description: 'React, JavaScript, responsive CSS interfaces.', postedAt: FRESH },
  { id: 'f-g10', profile: 'fresher', expected: 'good', title: 'React.js Developer Intern', company: 'OrbitSoft', location: 'Pune', description: 'Internship for final year or fresh grads. React, JS, HTML.', postedAt: FRESH },

  // ---- FRESHER — 10 BAD ----
  { id: 'f-b1', profile: 'fresher', expected: 'bad', title: 'Senior Java Developer', company: 'AlpenTech', location: 'Hamburg, Germany', description: 'Java, Spring Boot, microservices, 5+ years experience.', postedAt: FRESH },
  { id: 'f-b2', profile: 'fresher', expected: 'bad', title: 'Senior Frontend Developer', company: 'ScaleUp', location: 'Pune, India', description: 'React, TypeScript, leading frontend architecture.', postedAt: FRESH },
  { id: 'f-b3', profile: 'fresher', expected: 'bad', title: 'Frontend Developer', company: 'RangeCorp', location: 'Pune, India', description: 'React, TypeScript. Must have 3 to 6 years of experience.', postedAt: FRESH },
  { id: 'f-b4', profile: 'fresher', expected: 'bad', title: 'Lead React Engineer', company: 'TopWeb', location: 'Bengaluru, India', description: 'React and TypeScript team leadership.', postedAt: FRESH },
  { id: 'f-b5', profile: 'fresher', expected: 'bad', title: 'Account Executive', company: 'SaaSify', location: 'Dublin, Ireland', description: 'Enterprise sales and quota attainment.', postedAt: FRESH },
  { id: 'f-b6', profile: 'fresher', expected: 'bad', title: 'Principal Frontend Architect', company: 'MegaSoft', location: 'Pune, India', description: 'React, TypeScript architecture.', postedAt: FRESH },
  { id: 'f-b7', profile: 'fresher', expected: 'bad', title: 'React Developer', company: 'USOnlyCo', location: 'Remote - US only', description: 'React, TypeScript. Must be located in the United States.', postedAt: FRESH },
  { id: 'f-b8', profile: 'fresher', expected: 'bad', title: 'Engineering Manager', company: 'MgrLabs', location: 'Pune, India', description: 'Managing React and Node teams.', postedAt: FRESH },
  { id: 'f-b9', profile: 'fresher', expected: 'bad', title: 'Mechanical Engineer', company: 'AutoWorks', location: 'Pune, India', description: 'CAD design and manufacturing.', postedAt: FRESH },
  { id: 'f-b10', profile: 'fresher', expected: 'bad', title: 'Frontend Developer', company: 'OldPostCo', location: 'Pune, India', description: 'React, TypeScript, 0-1 years.', postedAt: STALE },

  // ---- MID (3 yrs, Bengaluru, Full Stack / React / Node.js) — 10 GOOD ----
  { id: 'm-g1', profile: 'mid', expected: 'good', title: 'Full Stack Developer', company: 'BuildFlow', location: 'Bengaluru, India', salary: '16-22 LPA', description: '2-4 years experience in React, Node.js, PostgreSQL.', postedAt: FRESH },
  { id: 'm-g2', profile: 'mid', expected: 'good', title: 'React Developer', company: 'DashPro', location: 'Remote, India', description: '3+ years with React, TypeScript, REST APIs.', postedAt: FRESH },
  { id: 'm-g3', profile: 'mid', expected: 'good', title: 'Node.js Developer', company: 'ApiForge', location: 'Bengaluru', description: 'Express, Node.js, PostgreSQL. 2-5 years experience.', postedAt: FRESH },
  { id: 'm-g4', profile: 'mid', expected: 'good', title: 'Software Engineer - Full Stack', company: 'ShipFast', location: 'Hyderabad, India', description: 'React, TypeScript, Node.js, PostgreSQL.', postedAt: FRESH },
  { id: 'm-g5', profile: 'mid', expected: 'good', title: 'Full Stack Engineer', company: 'GlobalDev', location: 'Remote - Worldwide', description: 'React, Node.js, TypeScript. Open globally.', postedAt: FRESH },
  { id: 'm-g6', profile: 'mid', expected: 'good', title: 'React & Node.js Developer', company: 'CraftIO', location: 'Pune, India', description: '3-5 years building REST APIs and React SPAs.', postedAt: FRESH },
  { id: 'm-g7', profile: 'mid', expected: 'good', title: 'Frontend & API Developer', company: 'RelayHQ', location: 'Remote (APAC)', description: 'React, TypeScript, Express, PostgreSQL.', postedAt: FRESH },
  { id: 'm-g8', profile: 'mid', expected: 'good', title: 'Full Stack Developer', company: 'ClearPay', location: 'Bengaluru, Karnataka', description: 'React, Node.js, TypeScript, PostgreSQL.', postedAt: FRESH },
  { id: 'm-g9', profile: 'mid', expected: 'good', title: 'Node.js Backend Developer', company: 'ByteStream', location: 'Mumbai, India', description: '2-4 years Express, Node.js, PostgreSQL, REST API.', postedAt: FRESH },
  { id: 'm-g10', profile: 'mid', expected: 'good', title: 'React Developer', company: 'UIWave', location: 'Remote, India', description: 'TypeScript, React, REST API integration.', postedAt: FRESH },

  // ---- MID — 10 BAD ----
  { id: 'm-b1', profile: 'mid', expected: 'bad', title: 'Staff Full Stack Engineer', company: 'BigTech', location: 'Bengaluru, India', description: 'React, Node.js, TypeScript, 8+ years experience.', postedAt: FRESH },
  { id: 'm-b2', profile: 'mid', expected: 'bad', title: 'Full Stack Developer', company: 'EuroShop', location: 'Berlin, Germany', description: 'React, Node.js, TypeScript.', postedAt: FRESH },
  { id: 'm-b3', profile: 'mid', expected: 'bad', title: 'Full Stack Developer', company: 'ExpCorp', location: 'Bengaluru, India', description: 'React, Node.js. Requires 6 to 10 years of experience.', postedAt: FRESH },
  { id: 'm-b4', profile: 'mid', expected: 'bad', title: 'Principal Engineer', company: 'ArchCo', location: 'Bengaluru, India', description: 'Node.js, React, distributed systems.', postedAt: FRESH },
  { id: 'm-b5', profile: 'mid', expected: 'bad', title: 'Full Stack Developer', company: 'LowPay', location: 'Bengaluru, India', salary: '4-6 LPA', description: 'React, Node.js, TypeScript.', postedAt: FRESH },
  { id: 'm-b6', profile: 'mid', expected: 'bad', title: 'Registered Nurse', company: 'CarePlus', location: 'Bengaluru, India', description: 'Hospital patient care.', postedAt: FRESH },
  { id: 'm-b7', profile: 'mid', expected: 'bad', title: 'Full Stack Developer', company: 'UKOnly', location: 'Remote - UK only', description: 'Must reside in the United Kingdom. React, Node.js.', postedAt: FRESH },
  { id: 'm-b8', profile: 'mid', expected: 'bad', title: 'Digital Marketing Manager', company: 'AdBuzz', location: 'Bengaluru, India', description: 'SEO, SEM, paid social.', postedAt: FRESH },
  { id: 'm-b9', profile: 'mid', expected: 'bad', title: 'Full Stack Developer', company: 'DupCo', location: 'Bengaluru, India', description: 'React, Node.js, TypeScript.', jobUrl: 'https://jobs.example/dup-1', postedAt: FRESH },
  { id: 'm-b10', profile: 'mid', expected: 'bad', title: 'Director of Engineering', company: 'ScaleNow', location: 'Bengaluru, India', description: 'Leading 50+ engineers building React and Node apps.', postedAt: FRESH },

  // ---- SENIOR (8 yrs, Hyderabad/Remote, Senior/Staff Backend Node.js) — 10 GOOD ----
  { id: 's-g1', profile: 'senior', expected: 'good', title: 'Senior Backend Engineer', company: 'CloudScale', location: 'Hyderabad, India', salary: '45-60 LPA', description: '6-10 years Node.js, TypeScript, PostgreSQL, Redis, AWS.', postedAt: FRESH },
  { id: 's-g2', profile: 'senior', expected: 'good', title: 'Staff Backend Engineer', company: 'EdgeCore', location: 'Bengaluru, India', description: '8+ years Node.js, Kubernetes, Docker, AWS, PostgreSQL.', postedAt: FRESH },
  { id: 's-g3', profile: 'senior', expected: 'good', title: 'Senior Node.js Engineer', company: 'PayGrid', location: 'Remote, India', description: 'TypeScript, Node.js, Redis, PostgreSQL, Docker.', postedAt: FRESH },
  { id: 's-g4', profile: 'senior', expected: 'good', title: 'Lead Backend Engineer', company: 'MeshNet', location: 'Hyderabad', description: 'Node.js, AWS, Kubernetes, PostgreSQL. 7+ years.', postedAt: FRESH },
  { id: 's-g5', profile: 'senior', expected: 'good', title: 'Principal Backend Engineer', company: 'FinCore', location: 'Remote - Worldwide', description: 'Global remote. Node.js, TypeScript, AWS, Redis.', postedAt: FRESH },
  { id: 's-g6', profile: 'senior', expected: 'good', title: 'Backend Engineer', company: 'DataPipe', location: 'Hyderabad, Telangana', description: 'Node.js, PostgreSQL, Docker, Kubernetes, AWS.', postedAt: FRESH },
  { id: 's-g7', profile: 'senior', expected: 'good', title: 'Senior Backend Developer', company: 'StreamOps', location: 'Remote (India)', description: '5-9 years Node.js, TypeScript, Redis, AWS.', postedAt: FRESH },
  { id: 's-g8', profile: 'senior', expected: 'good', title: 'Node.js Engineer', company: 'ServerlessCo', location: 'Bengaluru, India', description: 'Node.js, TypeScript, AWS, Docker, PostgreSQL.', postedAt: FRESH },
  { id: 's-g9', profile: 'senior', expected: 'good', title: 'Senior Backend Engineer - Platform', company: 'CoreStack', location: 'Pune, India', description: 'Kubernetes, Docker, AWS, Node.js, TypeScript.', postedAt: FRESH },
  { id: 's-g10', profile: 'senior', expected: 'good', title: 'Staff Software Engineer (Backend)', company: 'HyperDB', location: 'Remote, Anywhere', description: 'PostgreSQL, Redis, Node.js, Kubernetes, AWS.', postedAt: FRESH },

  // ---- SENIOR — 10 BAD ----
  { id: 's-b1', profile: 'senior', expected: 'bad', title: 'Senior Backend Engineer', company: 'USFinTech', location: 'New York, USA', description: 'Node.js, TypeScript, AWS, PostgreSQL.', postedAt: FRESH },
  { id: 's-b2', profile: 'senior', expected: 'bad', title: 'Senior Backend Engineer', company: 'EUCloud', location: 'Remote - EU only', description: 'Node.js, TypeScript, AWS. EU residents only.', postedAt: FRESH },
  { id: 's-b3', profile: 'senior', expected: 'bad', title: 'Civil Engineer', company: 'BridgeWorks', location: 'Hyderabad, India', description: 'Structural steel and concrete.', postedAt: FRESH },
  { id: 's-b4', profile: 'senior', expected: 'bad', title: 'Senior Backend Engineer', company: 'GhostCo', location: 'Hyderabad, India', description: 'Node.js, TypeScript, AWS.', postedAt: STALE },
  { id: 's-b5', profile: 'senior', expected: 'bad', title: 'Sales Representative', company: 'ColdCall', location: 'Hyderabad, India', description: 'B2B outbound sales.', postedAt: FRESH },
  { id: 's-b6', profile: 'senior', expected: 'bad', title: 'Senior Backend Engineer', company: 'TenPlus', location: 'Hyderabad, India', description: 'Node.js, AWS. Requires 12+ years of experience.', postedAt: FRESH },
  { id: 's-b7', profile: 'senior', expected: 'bad', title: 'Backend Engineer', company: 'UnderPay', location: 'Hyderabad, India', salary: '8-10 LPA', description: 'Node.js, AWS, PostgreSQL.', postedAt: FRESH },
  { id: 's-b8', profile: 'senior', expected: 'bad', title: 'Graphic Designer', company: 'ArtBox', location: 'Hyderabad, India', description: 'Figma, Photoshop, Illustrator.', postedAt: FRESH },
  { id: 's-b9', profile: 'senior', expected: 'bad', title: 'Senior Backend Engineer', company: 'LondonPay', location: 'London, UK', description: 'Node.js, TypeScript, Redis, AWS.', postedAt: FRESH },
  { id: 's-b10', profile: 'senior', expected: 'bad', title: 'Chartered Accountant', company: 'TaxDesk', location: 'Hyderabad, India', description: 'GST, auditing, compliance.', postedAt: FRESH },
];

test('Step 2: 60-sample job-fit evaluation rejects all bad jobs and keeps >= 90% of good jobs', () => {
  const profiles = makeProfiles();
  let goodKept = 0;
  let goodTotal = 0;
  const badAccepted: string[] = [];
  const goodRejected: string[] = [];

  for (const s of SAMPLES) {
    const profile = profiles[s.profile];
    const minInr = s.profile === 'mid' ? 12 : s.profile === 'senior' ? 30 : 0;
    const res = evaluateJobFit({
      profile,
      title: s.title,
      company: s.company,
      location: s.location,
      salary: s.salary,
      description: s.description,
      jobUrl: s.jobUrl,
      postedAt: s.postedAt,
      maxJobAgeDays: 30,
      minExpectedInrLpa: minInr,
      minMatchScore: 50,
      existingApplications: [
        { jobUrl: 'https://jobs.example/dup-1', company: 'DupCo', title: 'Full Stack Developer' },
      ],
      now: NOW,
    });

    if (s.expected === 'good') {
      goodTotal++;
      if (res.verdict === 'fits') goodKept++;
      else goodRejected.push(`${s.id}: ${res.verdict} (${res.score}%) — ${res.reason}`);
    } else {
      if (res.verdict === 'fits') {
        badAccepted.push(`${s.id}: ${res.verdict} (${res.score}%) — ${res.reason}`);
      }
    }
  }

  assert.deepEqual(badAccepted, [], `Bad jobs falsely accepted:\n${badAccepted.join('\n')}`);
  assert.ok(
    goodKept / goodTotal >= 0.9,
    `Expected >= 90% good jobs kept, got ${goodKept}/${goodTotal}.\nMissed:\n${goodRejected.join('\n')}`,
  );
});

test('Step 2: missing role/location becomes not_sure, new account defaults minMatchScore=50, unscored email waits', async () => {
  const profiles = makeProfiles();

  const missingLoc = evaluateJobFit({
    profile: profiles.fresher,
    title: 'React Developer',
    company: 'NoLocCo',
    location: '',
    description: 'React, JavaScript, TypeScript.',
    minMatchScore: 50,
    now: NOW,
  });
  assert.equal(missingLoc.verdict, 'not_sure');

  const plainRemote = evaluateJobFit({
    profile: profiles.fresher,
    title: 'React Developer',
    company: 'RemoteCo',
    location: 'Remote',
    description: 'React, JavaScript, TypeScript.',
    minMatchScore: 50,
    now: NOW,
  });
  assert.equal(plainRemote.verdict, 'not_sure');

  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-step2-'));
  const sent: OutreachMailMessage[] = [];
  const transportFactory: MailTransportFactory = () => ({
    async verify() {
      return true;
    },
    async sendMail(msg) {
      sent.push(msg);
      return { messageId: '<s2@test>' };
    },
    close() {},
  });
  const { app, store } = await buildApp({
    logger: false,
    dataDir,
    mailTransportFactory: transportFactory,
    mxResolver: async () => [{ exchange: 'mx.valid.local', priority: 10 }],
    enableScheduler: false,
  });

  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'step2@example.com', password: 'Password123!' },
    });
    const token = signup.json().user.accessToken as string;
    const headers = { authorization: `Bearer ${token}` };

    const settingsRes = await app.inject({ method: 'GET', url: '/api/outreach/settings', headers });
    assert.equal(settingsRes.json().settings.minMatchScore, 50, 'New accounts must default minMatchScore to 50');

    // Configure SMTP with sendMode=auto; unscored email must still wait for user!
    await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'me@gmail.com',
        smtpPass: 'app-pass',
        fromEmail: 'me@gmail.com',
        fromName: 'Tester',
        sendMode: 'auto',
        minDelaySeconds: 0,
      },
    });
    const user = (await store.verifyToken(token))!;
    const created = await store.createEmailOutreachItems(user.id, [
      {
        platform: 'linkedin',
        sourceType: 'manual',
        sourceUrl: '',
        sourceSnippet: 'Hiring developer',
        recipientEmail: 'unscored@co.io',
        recipientName: '',
        company: 'UnscoredCo',
        role: 'Developer',
        location: '',
        contactPhone: '',
        subject: 'Hi',
        body: 'Body',
        status: 'approved',
        usedLlm: false,
        matchScore: 0,
        matchReasons: [],
      },
    ]);

    const res = await sendOutreachBatch({
      store,
      user,
      transportFactory,
      allowAutoDrafts: true,
      minMatchScore: 50,
      skipDelay: true,
      mxResolver: async () => [{ exchange: 'mx.valid.local', priority: 10 }],
    });
    assert.equal(res.sent, 0, 'Email with no score (0) must count as not_sure and wait');
    assert.equal(sent.length, 0);
    const itemsAfter = await store.listEmailOutreachItems(user.id);
    const unscored = itemsAfter.find((i) => i.id === created.added[0]!.id)!;
    assert.notEqual(unscored.status, 'sent');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
