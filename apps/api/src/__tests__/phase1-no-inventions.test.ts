import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveLocalAuthSecret } from '../config/env.js';
import {
  AGENT_PROVIDER_CATALOG,
  answerFormFieldsWithExternalAgent,
  testAgentProviderConnection,
} from '../services/agent-llm.service.js';
import {
  deriveLocationParts,
  hasApplicationConfirmationText,
  isFinalSubmitControl,
  isFinalSubmitKeyPress,
  matchBestSelectOption,
  resolveLegacyCheckboxAction,
  resolveLegacyFieldValue,
  resolveLegacyRadioDefault,
  type AgentDomControl,
  type AgentRequirements,
} from '../services/browser-agent.service.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import { JobStatusSchema } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const EMPTY_REQ: AgentRequirements = {
  targetRole: '',
  location: '',
  minSalary: '',
  noticePeriod: '',
  workMode: '',
  autoFillProfile: true,
  pauseOnCaptcha: true,
  pauseBeforeSubmit: true,
  maxJobsPerBatch: 1,
  customNotes: '',
};

function makeControl(overrides: Partial<AgentDomControl>): AgentDomControl {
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
    box: { x: 10, y: 10, width: 120, height: 32 },
    ...overrides,
  };
}

function startHttpServer(handler: http.RequestListener): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeHttpServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

test('1.1 empty profile never invents location, postcode, street, or personal facts', () => {
  const empty = defaultProfile('u1', '');

  const geo = deriveLocationParts('', '', empty);
  assert.deepEqual(geo, {
    city: '',
    state: '',
    country: '',
    postalCode: '',
    streetAddress: '',
  });

  const geoCityOnly = deriveLocationParts('Jaipur', '', empty);
  assert.equal(geoCityOnly.city, 'Jaipur');
  assert.equal(geoCityOnly.state, '');
  assert.equal(geoCityOnly.country, '');
  assert.equal(geoCityOnly.postalCode, '');
  assert.equal(geoCityOnly.streetAddress, '');

  const inventedCases: Array<{ name: string; control: Partial<AgentDomControl> }> = [
    { name: 'street address', control: { label: 'Street Address', autocomplete: 'street-address' } },
    { name: 'postal code', control: { label: 'Postal Code', autocomplete: 'postal-code' } },
    { name: 'state', control: { label: 'State', autocomplete: 'address-level1' } },
    { name: 'country', control: { label: 'Country', autocomplete: 'country' } },
    { name: 'city/location', control: { label: 'City', autocomplete: 'address-level2' } },
    { name: 'languages', control: { label: 'Languages Known' } },
    { name: 'linkedin', control: { label: 'LinkedIn Profile URL', type: 'url' } },
    { name: 'github', control: { label: 'GitHub URL', type: 'url' } },
    { name: 'expected ctc', control: { label: 'Expected CTC' } },
    { name: 'expected ctc numeric', control: { label: 'Expected Salary', type: 'number' } },
    { name: 'notice period', control: { label: 'Notice Period' } },
    { name: 'notice period days', control: { label: 'Notice period in days', type: 'number' } },
    { name: 'years experience', control: { label: 'Years of experience', type: 'number' } },
    { name: 'current employer', control: { label: 'Current Company' } },
    { name: 'field of study', control: { label: 'Field of Study' } },
    { name: 'highest degree', control: { label: 'Highest Degree' } },
    { name: 'university', control: { label: 'University / College' } },
    { name: 'graduation year', control: { label: 'Graduation Year' } },
    { name: 'cgpa', control: { label: 'CGPA / Percentage' } },
    { name: 'cgpa numeric', control: { label: 'GPA', type: 'number' } },
    { name: 'source', control: { label: 'How did you hear about us?' } },
    { name: 'availability date', control: { label: 'Start Date', type: 'date' } },
    { name: 'cover note textarea', control: { tag: 'textarea', label: 'Why should we hire you?' } },
    { name: 'rating numeric', control: { label: 'Rate your proficiency (1-5)', type: 'number' } },
    { name: 'generic url', control: { label: 'Reference URL', type: 'url' } },
    { name: 'generic custom text', control: { label: 'Favorite book about systems?' } },
    { name: 'generic role headline', control: { label: 'Current Job Title' } },
    { name: 'work mode', control: { label: 'Work Mode Preference' } },
    { name: 'nationality', control: { label: 'Nationality' } },
    { name: 'gender', control: { label: 'Gender' } },
    { name: 'disability', control: { label: 'Disability Status' } },
    { name: 'veteran', control: { label: 'Veteran Status' } },
  ];

  for (const tc of inventedCases) {
    const got = resolveLegacyFieldValue(makeControl(tc.control), empty, EMPTY_REQ, [], 'company_ats');
    assert.equal(got, null, `Expected null for "${tc.name}", got ${JSON.stringify(got)}`);
  }
});

test('1.1 saved profile values still populate accurately', () => {
  const profile = {
    ...defaultProfile('u1', 'dev@example.com'),
    fullName: 'Asha Verma',
    city: '',
    location: 'Bengaluru, Karnataka',
    streetAddress: '10 MG Road',
    state: 'Karnataka',
    country: 'India',
    postalCode: '560001',
    yearsExperience: 4,
    linkedinUrl: 'https://linkedin.com/in/asha',
    githubUrl: 'https://github.com/asha',
    expectedCtc: '18 LPA',
    noticePeriod: '15 days',
    languagesKnown: 'English, Kannada',
  };
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Postal Code' }), profile, EMPTY_REQ)?.value, '560001');
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'GitHub URL', type: 'url' }), profile, EMPTY_REQ)?.value, 'https://github.com/asha');
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Years of experience', type: 'number' }), profile, EMPTY_REQ)?.value, '4');
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Languages Known' }), profile, EMPTY_REQ)?.value, 'English, Kannada');
});

test('1.2 matchBestSelectOption uses whole words, numeric ranges, and returns null on no match', () => {
  const genderSelect = makeControl({
    tag: 'select',
    label: 'Gender',
    options: [
      { value: '', text: 'Select...' },
      { value: 'f', text: 'Female (F)' },
      { value: 'm', text: 'Male (M)' },
    ],
  });
  assert.equal(matchBestSelectOption(genderSelect, 'Male', 'gender')?.value, 'm');
  assert.equal(matchBestSelectOption(genderSelect, 'Non-binary', 'gender'), null);
  assert.equal(matchBestSelectOption(genderSelect, undefined, 'gender'), null);

  const expSelect = makeControl({
    tag: 'select',
    label: 'Years of Experience',
    options: [
      { value: '', text: 'Choose' },
      { value: '10', text: '10 years' },
      { value: '1', text: '1 year' },
    ],
  });
  assert.equal(matchBestSelectOption(expSelect, '1', 'experience')?.value, '1');
  assert.equal(matchBestSelectOption(expSelect, '2', 'experience'), null);

  const rangeSelect = makeControl({
    tag: 'select',
    label: 'Years of Experience',
    options: [
      { value: 'u1', text: 'Less than 1 year' },
      { value: '1-3', text: '1-3 years' },
      { value: '5+', text: '5+ years' },
    ],
  });
  assert.equal(matchBestSelectOption(rangeSelect, '0.5', 'experience')?.value, 'u1');
  assert.equal(matchBestSelectOption(rangeSelect, '2', 'experience')?.value, '1-3');
  assert.equal(matchBestSelectOption(rangeSelect, '7', 'experience')?.value, '5+');
  assert.equal(matchBestSelectOption(rangeSelect, '4', 'experience'), null);
});

test('1.3 sensitive, legal, eligibility, and consent questions require saved answer or trained rule', () => {
  const empty = defaultProfile('u1', '');

  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Do you have a criminal record?' }), empty, EMPTY_REQ), null);
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Have you previously worked at Acme?' }), empty, EMPTY_REQ), null);
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Are you legally authorized to work?' }), empty, EMPTY_REQ), null);
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Why should we sponsor your UK relocation?', name: 'relocation_reason' }), empty, EMPTY_REQ), null);
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'Confirm you are 18+ years old' }), empty, EMPTY_REQ), null);
  assert.equal(resolveLegacyFieldValue(makeControl({ label: 'I accept the terms', role: 'combobox', customCombobox: true }), empty, EMPTY_REQ), null);

  const criminalRadio = [
    makeControl({ type: 'radio', name: 'crim', groupLabel: 'Criminal conviction?', text: 'Yes' }),
    makeControl({ type: 'radio', name: 'crim', groupLabel: 'Criminal conviction?', text: 'No' }),
  ];
  assert.equal(resolveLegacyRadioDefault(criminalRadio, 'criminal conviction', empty, EMPTY_REQ, []), null);

  const consentCheckbox = makeControl({
    type: 'checkbox',
    required: true,
    label: 'I consent to background verification and privacy policy',
  });
  assert.equal(resolveLegacyCheckboxAction(consentCheckbox, []), null);

  const trained = [
    {
      id: 'r1',
      userId: 'u1',
      questionPattern: 'criminal conviction',
      answer: 'No',
      category: 'custom',
      matchMode: 'contains' as const,
      platformScope: 'global' as const,
      confidence: 0.9,
      hitCount: 1,
      updatedAt: '2026-12-25T00:00:00.000Z',
    },
  ];
  assert.equal(resolveLegacyRadioDefault(criminalRadio, 'criminal conviction', empty, EMPTY_REQ, trained)?.desiredAnswer, 'No');
});

test('1.4 AI batch form-filling prompt forbids guessing and drops unknown values', async () => {
  let capturedSystem = '';
  const srv = await startHttpServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw) as { system?: Array<{ text?: string }> | string };
      capturedSystem = Array.isArray(body.system)
        ? body.system.map((s) => s.text || '').join('\n')
        : String(body.system || '');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                answers: [
                  { ref: 'e0', value: 'Asha Verma', fieldLabel: 'Name' },
                  { ref: 'e1', value: 'unknown', fieldLabel: 'Notice' },
                  { ref: 'e2', value: 'N/A', fieldLabel: 'CGPA' },
                ],
              }),
            },
          ],
        }),
      );
    });
  });

  try {
    const out = await answerFormFieldsWithExternalAgent({
      provider: 'claude',
      model: 'claude-sonnet-5-6',
      baseUrl: srv.url,
      apiKey: 'sk-ant-test',
      currentUrl: 'https://example.com/apply',
      pageTitle: 'Apply',
      requirements: {},
      profile: { ...defaultProfile('u1', 'asha@example.com'), fullName: 'Asha Verma' },
      trainedRules: [],
      fields: [
        { ref: 'e0', tag: 'input', type: 'text', label: 'Full Name' },
        { ref: 'e1', tag: 'input', type: 'text', label: 'Notice Period' },
        { ref: 'e2', tag: 'input', type: 'text', label: 'CGPA' },
      ],
    });
    assert.match(capturedSystem, /unknown/i);
    assert.doesNotMatch(capturedSystem, /appropriate answer for EVERY requested field/i);
    assert.doesNotMatch(capturedSystem, /use 30 days/i);
    assert.deepEqual(
      out.map((a) => ({ ref: a.ref, value: a.value })),
      [{ ref: 'e0', value: 'Asha Verma' }],
    );
  } finally {
    await closeHttpServer(srv.server);
  }
});

test('1.5 needs_confirmation status, confirmation proof detector, and migration 0011', async () => {
  assert.equal(JobStatusSchema.safeParse('needs_confirmation').success, true);
  assert.equal(hasApplicationConfirmationText('Application submitted successfully! We will contact you.'), true);
  assert.equal(hasApplicationConfirmationText('Thank you for applying to Acme Corp.'), true);
  assert.equal(hasApplicationConfirmationText('Already applied to this position'), true);
  assert.equal(hasApplicationConfirmationText('Save your progress and continue later.'), false);
  assert.equal(hasApplicationConfirmationText('Software Engineer - Full Time'), false);

  const migPath = path.join(REPO_ROOT, 'supabase', 'migrations', '0011_needs_confirmation.sql');
  const sql = await fs.readFile(migPath, 'utf8');
  assert.match(sql, /needs_confirmation/);
});

test('1.6 shared final submit detector covers submit wordings and Enter inside forms', () => {
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Submit' })), true);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Send application' })), true);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Finish' })), true);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Finish application' })), true);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Apply now' })), true);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Complete application' })), true);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'input', type: 'submit', label: 'Confirm' })), true);

  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Continue' })), false);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Next' })), false);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Save draft' })), false);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Search jobs', type: 'submit' })), false);
  assert.equal(isFinalSubmitControl(makeControl({ tag: 'button', text: 'Submit', inSearchOrNavChrome: true })), false);

  assert.equal(isFinalSubmitKeyPress('Enter', true), true);
  assert.equal(isFinalSubmitKeyPress('Enter', false), false);
  assert.equal(isFinalSubmitKeyPress('Tab', true), false);
});

test('1.7 Claude default model updated and max_tokens raised for thinking models', async () => {
  const claudeMeta = AGENT_PROVIDER_CATALOG.find((p) => p.id === 'claude');
  assert.ok(claudeMeta);
  assert.equal(claudeMeta.defaultModel, 'claude-sonnet-5-6');

  let maxTokensSeen = 0;
  const srv = await startHttpServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw) as { max_tokens?: number };
      maxTokensSeen = body.max_tokens ?? 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ content: [{ type: 'text', text: '{"ok":true}' }] }));
    });
  });

  try {
    const res = await testAgentProviderConnection({
      provider: 'claude',
      model: 'claude-sonnet-5-6',
      baseUrl: srv.url,
      apiKey: 'sk-ant-test',
    });
    assert.equal(res.ok, true);
    assert.ok(maxTokensSeen >= 256, `Expected ping max_tokens >= 256, got ${maxTokensSeen}`);
  } finally {
    await closeHttpServer(srv.server);
  }
});

test('1.8 inspectControls clears stale data-ap-ref attributes before each scan', async () => {
  const src = await fs.readFile(
    path.join(REPO_ROOT, 'apps', 'api', 'src', 'services', 'browser-agent.service.ts'),
    'utf8',
  );
  assert.match(
    src,
    /document\.querySelectorAll\('\[data-ap-ref\]'\)\.forEach\(\(el\)\s*=>\s*el\.removeAttribute\('data-ap-ref'\)\)/,
  );
});

test('1.9 resolveLocalAuthSecret refuses missing secret in production', () => {
  assert.throws(() => resolveLocalAuthSecret('production', ''), /LOCAL_AUTH_SECRET/);
  assert.throws(() => resolveLocalAuthSecret('production', '   '), /LOCAL_AUTH_SECRET/);
  assert.equal(resolveLocalAuthSecret('production', 'my-strong-secret'), 'my-strong-secret');
  assert.equal(resolveLocalAuthSecret('development', ''), 'jobportal-local-dev-secret-2026');
});
