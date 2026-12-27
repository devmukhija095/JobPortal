import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyAgentIntent,
  parseRequirementsFromMessage,
  type AgentRequirements,
} from '../services/browser-agent.service.js';
import {
  classifySearchPageError,
  isValidJobListingRow,
  scoreAndFilterJobResults,
  splitHiristTitleMeta,
  type RawSearchJob,
} from '../services/job-search.service.js';
import { getPlatformAdapter } from '../services/platform-registry.js';

const BASE_REQ: AgentRequirements = {
  targetRole: '',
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

test('Step 4A: parseRequirementsFromMessage extracts role, city, and work mode from natural commands', () => {
  const cases: Array<{
    msg: string;
    role: string;
    location: string;
    workMode?: string;
    intent: string;
  }> = [
    {
      msg: 'search React Developer in Bengaluru',
      role: 'React Developer',
      location: 'Bengaluru',
      intent: 'search_jobs',
    },
    {
      msg: 'search QA Tester in Delhi',
      role: 'QA Tester',
      location: 'Delhi',
      intent: 'search_jobs',
    },
    {
      msg: 'apply to frontend developer jobs in Mumbai',
      role: 'frontend developer',
      location: 'Mumbai',
      intent: 'apply_jobs',
    },
    {
      msg: 'Find me remote product manager jobs',
      role: 'product manager',
      location: 'remote',
      workMode: 'remote',
      intent: 'search_jobs',
    },
    {
      msg: 'search jobs',
      role: '',
      location: '',
      intent: 'search_jobs',
    },
  ];

  for (const tc of cases) {
    const { updated } = parseRequirementsFromMessage(tc.msg, BASE_REQ);
    assert.equal(updated.targetRole.toLowerCase(), tc.role.toLowerCase(), `role for "${tc.msg}"`);
    if (tc.location) {
      assert.equal(updated.location.toLowerCase(), tc.location.toLowerCase(), `location for "${tc.msg}"`);
    }
    if (tc.workMode) {
      assert.equal(updated.workMode.toLowerCase(), tc.workMode.toLowerCase(), `workMode for "${tc.msg}"`);
    }
    assert.equal(classifyAgentIntent(tc.msg).kind, tc.intent, `intent for "${tc.msg}"`);
  }
});

test('Step 4B: updated search URLs avoid known 404 / redirect-loop paths', () => {
  const hiristUrl = getPlatformAdapter('hirist').buildSearchUrl('React Developer', 'Bengaluru');
  assert.match(hiristUrl, /hirist\.tech\/k\/react-developer-jobs-in-bengaluru/i);

  const iimUrl = getPlatformAdapter('iimjobs').buildSearchUrl('Product Manager', '');
  assert.doesNotMatch(iimUrl, /\/candidate\/job-search/i);

  const wellfoundUrl = getPlatformAdapter('wellfound').buildSearchUrl('Software Engineer', '');
  assert.doesNotMatch(wellfoundUrl, /\/role\/l\//i);

  const founditUrl = getPlatformAdapter('foundit').buildSearchUrl('React Developer', 'Bengaluru');
  assert.match(founditUrl, /foundit\.in\/srp\/results\?/i);
});

test('Step 4C: shared relevance filter drops unrelated rows, menu links, and non-job YC paths', () => {
  const mixed: RawSearchJob[] = [
    {
      title: 'Senior React Developer',
      company: 'Acme Tech',
      location: 'Bengaluru',
      salary: '25 LPA',
      jobUrl: 'https://www.workatastartup.com/jobs/12345',
    },
    {
      title: 'Companies',
      company: '',
      location: '',
      salary: '',
      jobUrl: 'https://www.workatastartup.com/companies',
    },
    {
      title: 'Browse Jobs',
      company: '',
      location: '',
      salary: '',
      jobUrl: 'https://www.workatastartup.com/jobs',
    },
    {
      title: 'Mechanical Design Engineer',
      company: 'HeavyCorp',
      location: 'Pune',
      salary: '',
      jobUrl: 'https://www.workatastartup.com/jobs/99999',
    },
    {
      title: 'Frontend Engineer (React / TS)',
      company: 'Beta Labs',
      location: 'Remote',
      salary: '',
      jobUrl: 'https://www.workatastartup.com/jobs/67890',
    },
  ];

  const yc = scoreAndFilterJobResults(mixed, 'React Developer', { platform: 'workatastartup' });
  assert.equal(yc.kept.length, 2);
  assert.equal(yc.droppedCount, 3);
  assert.equal(isValidJobListingRow(mixed[1]!, 'workatastartup'), false);
  assert.equal(isValidJobListingRow(mixed[2]!, 'workatastartup'), false);
  assert.equal(isValidJobListingRow(mixed[0]!, 'workatastartup'), true);

  const split = splitHiristTitleMeta('Senior React Developer - 3-6 yrs - Bengaluru');
  assert.equal(split.title, 'Senior React Developer');
  assert.equal(split.location, 'Bengaluru');

  const redirectErr = classifySearchPageError(
    new Error('page.goto: net::ERR_TOO_MANY_REDIRECTS at https://www.foundit.in/...'),
    'Foundit',
  );
  assert.equal(redirectErr.blocked, 'redirect_error');
  assert.match(redirectErr.message, /redirect loop/i);
});
