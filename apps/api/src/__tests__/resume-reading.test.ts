import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { readWorkPeriods, sumWorkYears } from '../services/resume-facts.js';
import { extractResumeTextAndLinks, parseResumeDeterministically } from '../services/resume-parser.service.js';

const FRESHER = `Rohan Deshmukh
Pune, Maharashtra | +91 98765 43210 | rohan.d@example.com
Objective
Final-year student looking for a frontend developer role.
Internship
Frontend Intern - PixelCraft Labs, Pune
May 2024 - Jul 2024
Education
B.E. Computer Engineering, Savitribai Phule Pune University, 2021 - 2025, CGPA 8.4
Skills
React, JavaScript, HTML`;

// Text of a page with two columns: the left column comes first, the name comes later.
const MARKETING = `CONTACT
9812345678
priya.nair@example.com
Kochi, Kerala
SKILLS
SEO
Google Ads
Content Writing
LANGUAGES
English, Malayalam
PRIYA NAIR
Digital Marketing Executive
WORK EXPERIENCE
Digital Marketing Executive
BrightLeaf Media Pvt Ltd
June 2022 - May 2024
Marketing Trainee
Zenith Ads
Jan 2021 - May 2022
EDUCATION
BBA, Marketing
St. Teresa's College, Kochi
2017 - 2020 | 78%`;

// The dates of the jobs are printed at the right edge and come out of the file first.
const ACCOUNTANT = `04/2019 - 03/2023
2017 - 2019
Suresh Kumar Yadav
Accountant
Lucknow, Uttar Pradesh | 8765432109 | sureshyadav@example.com
Career Objective
To work as an accountant in a growing company.
Work Experience
Shree Traders, Lucknow
Senior Accountant
Gupta & Sons
Accounts Assistant
Academic Qualification
Exam Board Year Marks
B.Com University of Lucknow 2017 62%
12th UP Board 2014 71%
Computer Skills
Tally ERP 9
MS Excel`;

const NURSE = `CURRICULUM VITAE
NAME : ANJALI THOMAS
MOBILE : 9447012345
EMAIL : anjali.t@example.com
EXPERIENCE
Staff Nurse at City Care Hospital, Thrissur from March 2021 to March 2024.
EDUCATIONAL QUALIFICATION
B.Sc Nursing from Amala College of Nursing (2016-2020) with 74%
SKILLS
ICU care, Patient monitoring, First aid`;

const pick = (text: string) => {
  const r = parseResumeDeterministically(text);
  return [r.fullName, r.headline, r.yearsExperience ?? 0, r.currentCompany ?? '', r.highestDegree, r.fieldOfStudy ?? '', r.university, r.location];
};

test('resumes of very different jobs and layouts are read correctly', () => {
  assert.deepEqual(pick(FRESHER), [
    'Rohan Deshmukh', 'Frontend Developer', 0, '', 'B.E.', 'Computer Engineering', 'Savitribai Phule Pune University', 'Pune',
  ]);
  assert.deepEqual(pick(MARKETING), [
    'Priya Nair', 'Digital Marketing Executive', 3, 'BrightLeaf Media Pvt Ltd', 'BBA', 'Marketing', "St. Teresa's College", 'Kochi',
  ]);
  assert.deepEqual(pick(ACCOUNTANT), [
    'Suresh Kumar Yadav', 'Accountant', 6, 'Shree Traders', 'B.Com', '', 'University of Lucknow', 'Lucknow',
  ]);
  assert.deepEqual(pick(NURSE), [
    'Anjali Thomas', 'Staff Nurse', 3, 'City Care Hospital', 'B.Sc', 'Nursing', 'Amala College of Nursing', 'Thrissur',
  ]);
  assert.equal(parseResumeDeterministically(MARKETING).languagesKnown, 'English, Malayalam');
  assert.doesNotMatch(parseResumeDeterministically(MARKETING).summary ?? '', /software/i);
  assert.deepEqual(parseResumeDeterministically(ACCOUNTANT).unsure, ['Experience Years']);
  assert.equal(parseResumeDeterministically(ACCOUNTANT).phone, '8765432109');
});

test('years of experience count real work once and never an internship', () => {
  const years = (...lines: string[]) => sumWorkYears(readWorkPeriods(lines, new Date('2027-01-10')));
  assert.equal(years('Intern, Acme', 'Jan 2020 - Dec 2024'), 0);
  assert.equal(years('Developer, Acme', 'Jan 2020 - Dec 2021', 'Freelancer', 'Jun 2021 - Dec 2022'), 3);
  assert.equal(years('Developer', '01/2024 - Present'), 3);
  assert.equal(years('Developer', 'Jan 2024 - Jul 2024'), 0);
  assert.equal(years('Support Engineer', '2018 – 2021'), 3);
});

test('a PDF without text, such as a scan, gives no text at all', async () => {
  const parts = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>',
  ];
  let pdf = '%PDF-1.4\n';
  const at = parts.map((p, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj${p}endobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 4\n0000000000 65535 f \n${at.join('')}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  assert.equal((await extractResumeTextAndLinks(Buffer.from(pdf), 'scan.pdf')).text.trim(), '');
});

test('an upload fills empty boxes, keeps what the person typed, and says when a file is a scan', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-resume-'));
  const { app, store } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('someone@example.com', 'Practice-1234');
    assert.ok(user);
    await store.upsertProfile(user, { phone: '9000000001', location: 'pune', skills: ['Figma'] });
    const upload = async (text: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/profile/resume',
        headers: { authorization: `Bearer ${user.accessToken}`, 'content-type': 'multipart/form-data; boundary=x' },
        payload: `--x\r\nContent-Disposition: form-data; name="file"; filename="r.txt"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--x--\r\n`,
      });
      assert.equal(res.statusCode, 200);
      return res.json();
    };
    const first = await upload(FRESHER);
    assert.equal(first.profile.phone, '9000000001');
    assert.deepEqual(first.kept, [
      { field: 'phone', label: 'Phone', yours: '9000000001', resume: '+91 98765 43210' },
    ]);
    assert.equal(first.profile.fullName, 'Rohan Deshmukh');
    assert.equal(first.profile.email, 'rohan.d@example.com', 'the sign-in email is not something the person typed');
    assert.ok(first.profile.skills.includes('Figma') && first.profile.skills.includes('React'));

    const again = await upload(FRESHER);
    assert.equal(again.kept.length, 1, 'reading the same resume again finds nothing new');
    const scan = await upload('   ');
    assert.equal(scan.noText, true);
    assert.equal(scan.profile.fullName, 'Rohan Deshmukh');
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
