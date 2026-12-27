import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveLegacyFieldValue,
  type AgentDomControl,
  type AgentRequirements,
} from '../services/browser-agent.service.js';
import { defaultProfile } from '../services/data-store.helpers.js';

const RICH_PROFILE = {
  ...defaultProfile('u1', 'asha@example.com'),
  fullName: 'Asha Verma',
  phone: '+91 9876543210',
  location: 'Bengaluru, Karnataka',
  streetAddress: '10 MG Road',
  state: 'Karnataka',
  country: 'India',
  postalCode: '560001',
  headline: 'Full Stack Engineer',
  currentCompany: 'Northwind Tech',
  yearsExperience: 3,
  skills: ['React', 'TypeScript', 'Node.js'],
  currentCtc: '12 LPA',
  expectedCtc: '18 LPA',
  noticePeriod: '14 days',
  highestDegree: 'B.Tech',
  fieldOfStudy: 'Computer Science',
  university: 'NIT Surathkal',
  graduationYear: '2022',
  cgpaOrPercentage: '8.4',
  workAuthorization: 'Yes',
  languagesKnown: 'English, Hindi',
  linkedinUrl: 'https://linkedin.com/in/asha',
  githubUrl: 'https://github.com/asha',
  portfolioUrl: 'https://asha.dev',
  summary: 'Full Stack Engineer with 3 years building TypeScript and React apps.',
  preferredRoles: ['Full Stack Engineer'],
  preferredLocations: ['Bengaluru'],
};

const SEARCH_REQ: AgentRequirements = {
  targetRole: 'React Developer',
  location: 'Mumbai',
  minSalary: '25 LPA',
  noticePeriod: '14 days',
  workMode: 'Remote',
  autoFillProfile: true,
  pauseOnCaptcha: true,
  pauseBeforeSubmit: true,
  maxJobsPerBatch: 5,
  customNotes: '',
};

function ctrl(overrides: Partial<AgentDomControl>): AgentDomControl {
  return {
    index: 0,
    ref: 'e0',
    tag: 'input',
    type: 'text',
    role: '',
    label: '',
    name: '',
    id: '',
    placeholder: '',
    autocomplete: '',
    dataTestId: '',
    required: false,
    valuePreview: '',
    text: '',
    box: { x: 10, y: 10, width: 200, height: 32 },
    ...overrides,
  };
}

test('Step 1.1-1.3: Ramp and GitLab tricky company questions return null (ask user)', () => {
  const trickyQuestions: Array<{ note: string; control: Partial<AgentDomControl> }> = [
    {
      note: 'Ramp bot check mentioning role',
      control: {
        tag: 'input',
        label: 'Please confirm you are not a bot auto-applying to the role by typing the word apple.',
        name: 'custom_bot_check',
      },
    },
    {
      note: 'GitLab prior employment yes/no mentioning GitLab',
      control: {
        tag: 'input',
        label: 'Have you previously worked at or consulted for GitLab?',
        name: 'gitlab_prev_emp',
      },
    },
    {
      note: 'GitLab accessible experience prompt',
      control: {
        tag: 'textarea',
        label: 'Tell us how you create an accessible experience for users.',
        name: 'accessible_exp',
      },
    },
    {
      note: 'Elaborate on experience prompt',
      control: {
        tag: 'textarea',
        label: 'Please elaborate on your experience building distributed systems at scale.',
        name: 'elaborate_exp',
      },
    },
    {
      note: 'Arbitrary large textarea',
      control: {
        tag: 'textarea',
        label: 'Share a link or short description of your proudest project.',
        name: 'project_note',
      },
    },
    {
      note: 'Long yes/no question mentioning location and role',
      control: {
        tag: 'input',
        label: 'Do you understand that this role requires occasional travel to our office location?',
      },
    },
    {
      note: 'Why do you want to join mentioning company/role',
      control: {
        tag: 'textarea',
        label: 'Why do you want to join Acme as a Senior Engineer?',
      },
    },
    {
      note: 'Describe your role',
      control: {
        tag: 'input',
        label: 'Describe your day-to-day role in your last team',
      },
    },
  ];

  for (const tc of trickyQuestions) {
    const got = resolveLegacyFieldValue(ctrl(tc.control), RICH_PROFILE, SEARCH_REQ, [], 'company_ats');
    assert.equal(got, null, `Expected null for ${tc.note}, got ${JSON.stringify(got)}`);
  }
});

test('Step 1.4: Skill-specific years of experience returns null (ask user)', () => {
  assert.equal(
    resolveLegacyFieldValue(ctrl({ label: 'Years of experience with Python', type: 'number' }), RICH_PROFILE, SEARCH_REQ),
    null,
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ label: 'How many years of React experience do you have?', type: 'number' }), RICH_PROFILE, SEARCH_REQ),
    null,
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ label: 'Experience in Kubernetes (years)', type: 'number' }), RICH_PROFILE, SEARCH_REQ),
    null,
  );
  // Total / general experience still fills correctly
  assert.equal(
    resolveLegacyFieldValue(ctrl({ label: 'How many years of experience do you have?', type: 'number' }), RICH_PROFILE, SEARCH_REQ)?.value,
    '3',
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ label: 'Total years of experience', type: 'number' }), RICH_PROFILE, SEARCH_REQ)?.value,
    '3',
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ label: 'Years of Experience' }), RICH_PROFILE, SEARCH_REQ)?.value,
    '3',
  );
});

test('Step 1.5: Profile summary fills only Summary / About you / Bio / Cover letter boxes', () => {
  assert.equal(
    resolveLegacyFieldValue(ctrl({ tag: 'textarea', label: 'Summary' }), RICH_PROFILE, SEARCH_REQ)?.value,
    RICH_PROFILE.summary,
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ tag: 'textarea', label: 'About you' }), RICH_PROFILE, SEARCH_REQ)?.value,
    RICH_PROFILE.summary,
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ tag: 'textarea', label: 'Cover letter' }), RICH_PROFILE, SEARCH_REQ)?.value,
    RICH_PROFILE.summary,
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ tag: 'textarea', label: 'Describe a bug you fixed' }), RICH_PROFILE, SEARCH_REQ),
    null,
  );
  assert.equal(
    resolveLegacyFieldValue(ctrl({ tag: 'textarea', label: 'Notes for the hiring team' }), RICH_PROFILE, SEARCH_REQ),
    null,
  );
});

test('Step 1.6: Current location uses profile location, NOT search city from req.location', () => {
  const loc = resolveLegacyFieldValue(ctrl({ label: 'Current location' }), RICH_PROFILE, SEARCH_REQ);
  assert.ok(loc);
  assert.match(loc.value, /Bengaluru/i);
  assert.doesNotMatch(loc.value, /Mumbai/i);

  const city = resolveLegacyFieldValue(ctrl({ label: 'City', autocomplete: 'address-level2' }), RICH_PROFILE, SEARCH_REQ);
  assert.ok(city);
  assert.match(city.value, /Bengaluru/i);
  assert.doesNotMatch(city.value, /Mumbai/i);

  const state = resolveLegacyFieldValue(ctrl({ label: 'State', autocomplete: 'address-level1' }), RICH_PROFILE, SEARCH_REQ);
  assert.equal(state?.value, 'Karnataka');
});

test('Step 1.2: Standard whole-label details still match accurately', () => {
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'Notice period *' }), RICH_PROFILE, SEARCH_REQ)?.value, '14 days');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'What is your notice period?' }), RICH_PROFILE, SEARCH_REQ)?.value, '14 days');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'Full name *' }), RICH_PROFILE, SEARCH_REQ)?.value, 'Asha Verma');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'Email address *', type: 'email' }), RICH_PROFILE, SEARCH_REQ)?.value, 'asha@example.com');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'Phone number', type: 'tel' }), RICH_PROFILE, SEARCH_REQ)?.value, '+91 9876543210');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'GitHub URL', type: 'url' }), RICH_PROFILE, SEARCH_REQ)?.value, 'https://github.com/asha');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'LinkedIn Profile', type: 'url' }), RICH_PROFILE, SEARCH_REQ)?.value, 'https://linkedin.com/in/asha');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'Current company' }), RICH_PROFILE, SEARCH_REQ)?.value, 'Northwind Tech');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'Expected CTC' }), RICH_PROFILE, SEARCH_REQ)?.value, '25 LPA');
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'Current title' }), RICH_PROFILE, SEARCH_REQ)?.value, 'Full Stack Engineer');
  // Lever asterisk ✱ stripped cleanly
  assert.equal(resolveLegacyFieldValue(ctrl({ label: 'First name ✱' }), RICH_PROFILE, SEARCH_REQ)?.value, 'Asha');
});
