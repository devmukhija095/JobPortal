/**
 * ATS & Portal Playbooks + Universal Menu Interaction Strategy.
 *
 * Adapted cleanly from the MIT-licensed AIHawk project
 * (https://github.com/feder-cr/Jobs_Applier_AI_Agent, Copyright (c) 2026 feder-cr)
 * for ApplyPilot's TypeScript + Playwright split-screen browser agent.
 */

export interface AtsPlaybook {
  id: string;
  name: string;
  hosts: string[];
  uploadResumeFirst: boolean;
  resumeButtonSelectors: string[];
  fileInputSelectors: string[];
  nextStepSelectors: string[];
  submitSelectors: string[];
  closedPostingPatterns: RegExp[];
  errorBannerSelectors: string[];
  instructions: string;
}

/** Universal 5-type menu interaction & form discipline guidance (adapted from AIHawk menus.md + apply.py). */
export const UNIVERSAL_FORM_AND_MENU_PLAYBOOK = [
  'MENU & DROPDOWN STRATEGY (tell apart by what receives focus):',
  '1) Native <select>: select by option value or label directly (a plain click wastes a step).',
  '2) Custom listbox (button/div with "--" or "Select One", aria-haspopup="listbox", aria-controls, aria-owns, or <id>__listbox): click to open, inspect listbox options, click the matching row.',
  '3) Typeahead / autocomplete input: type filter words, wait briefly for suggestion rows, click the matching row (even rows labeled Create "<text>").',
  '4) Custom radio/checkbox group with hidden native input: click the visible wrapper label or div[role="radio"]/div[role="checkbox"].',
  '5) Tag field: type one value at a time and press Enter.',
  'KEYBOARD FALLBACK: If a dropdown click does not open or is intercepted, open the list, use ArrowDown to advance highlight (check aria-activedescendant), and press Enter.',
  'RESUME & TRAP DISCIPLINE:',
  '- Upload resume FIRST when both file input and text fields appear on initial screen (ATSs like iCIMS/Workday/Lever re-parse or clear inputs on resume upload).',
  '- NEVER type into hidden/robot honeypot fields (e.g. "for robots only", "leave this field blank", beecatcher, nickname_hpcsaf).',
  '- Decline optional demographic questions (gender, ethnicity, disability, veteran) with "Prefer not to say" / "I do not wish to answer" unless profile explicitly provides them.',
  '- NEVER fabricate IDs/passport/tax numbers, third-party references, or unowned licenses/clearances — call pause_for_human if required and missing.',
  '- Abandon a stubborn optional field after 3 failed attempts; call pause_for_human if required.',
].join('\n');

export const ATS_PLAYBOOKS: AtsPlaybook[] = [
  {
    id: 'workday',
    name: 'Workday',
    hosts: ['myworkdayjobs.com', 'myworkdaysite.com'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ['[data-automation-id="select-files"]', '[data-automation-id="file-upload-input-ref"]'],
    fileInputSelectors: ['[data-automation-id="file-upload-input-ref"]', 'input[type="file"]'],
    nextStepSelectors: ['[data-automation-id="bottom-navigation-next-button"]', '[data-automation-id="pageFooterNextButton"]'],
    submitSelectors: ['[data-automation-id="bottom-navigation-next-button"]', '[data-automation-id="pageFooterNextButton"]'],
    closedPostingPatterns: [/\b(job\s+(?:is\s+no\s+longer\s+available|has\s+been\s+filled|is\s+closed)|page\s+you\s+requested\s+cannot\s+be\s+found)\b/i],
    errorBannerSelectors: ['[data-automation-id="errorBanner"]', '[role="alert"]'],
    instructions: [
      'Workday uses stable data-automation-id attributes (`legalNameSection_firstName`, `legalNameSection_lastName`, `addressSection_addressLine1`, `addressSection_city`, `addressSection_postalCode`, `phone-number`, `bottom-navigation-next-button`).',
      'On Start Your Application choose `applyManually` rather than LinkedIn/Autofill overlays.',
      'NEVER fill `beecatcher` / `website` ("This input is for robots only").',
      'On Review step, Wait for Submit/Save & Continue (`bottom-navigation-next-button`) and read top red error banners if validation prevents advancing.',
    ].join('\n'),
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    hosts: ['greenhouse.io', 'boards.greenhouse.io', 'job-boards.greenhouse.io'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ["[aria-labelledby='upload-label-resume'] button", 'button[data-source="attach"]'],
    fileInputSelectors: ['#resume', 'input[type="file"]'],
    nextStepSelectors: [],
    submitSelectors: ["button[type='submit']", '#submit_app'],
    closedPostingPatterns: [/\b(?:no\s+longer\s+(?:open|accepting)|sorry,\s*the\s*job\s*you(?:'re|\s+are)\s*looking\s*for\s*is\s*no\s*longer\s*available)\b/i],
    errorBannerSelectors: ['[id$="-error"]', '.field-error', '[role="alert"]'],
    instructions: [
      'Greenhouse renders the application directly below the JD (`#first_name`, `#last_name`, `#email`, `#phone`, `#country`, `#candidate-location`).',
      'Skip "Autofill my application", Dropbox, or Google Drive buttons.',
      'If `#resume` is hidden and rejects upload, trigger `[aria-labelledby="upload-label-resume"] button`.',
      'Many selectors like `#country`, `#gender`, `#veteran_status`, `#hispanic_ethnicity` are `role="combobox"` with a Toggle flyout button — pick from visible listbox options.',
      'Read `<field>-error` via `aria-describedby` if submit shows validation errors.',
    ].join('\n'),
  },
  {
    id: 'lever',
    name: 'Lever',
    hosts: ['jobs.lever.co', 'jobs.eu.lever.co'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ['.resume-upload-btn', '[data-qa="btn-upload-resume"]'],
    fileInputSelectors: ['input[name="resume"]', 'input[type="file"]'],
    nextStepSelectors: [],
    submitSelectors: ['#btn-submit', 'button[type="submit"]'],
    closedPostingPatterns: [/\b(?:sorry,\s*we\s*couldn['’]t\s*find\s*anything\s*here|posting\s*(?:is|has)\s*closed)\b/i],
    errorBannerSelectors: ['.error-message', '[role="alert"]'],
    instructions: [
      'Lever is a single-page application under "Submit your application".',
      'Upload the CV FIRST (`input[name="resume"]`), because Lever parses the PDF and auto-populates fields right after upload (which would overwrite earlier typed inputs).',
      'Check if URL ends with `/apply` — navigate or click Apply for this job to open the form.',
    ].join('\n'),
  },
  {
    id: 'ashby',
    name: 'Ashby',
    hosts: ['jobs.ashbyhq.com', 'ashbyhq.com'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ['[class*="upload" i] button'],
    fileInputSelectors: ['input[type="file"]'],
    nextStepSelectors: [],
    submitSelectors: ['button[type="submit"]'],
    closedPostingPatterns: [/\b(?:job\s*(?:not\s*found|is\s*closed)|no\s*longer\s*accepting\s*applications)\b/i],
    errorBannerSelectors: ['[role="alert"]', '[class*="error" i]'],
    instructions: [
      'Ashby uses clean React inputs (`_systemfield_name`, `_systemfield_email`, `_systemfield_resume`).',
      'Note: Yes/No questions often render as toggle buttons inside a question container rather than native radio inputs.',
    ].join('\n'),
  },
  {
    id: 'smartrecruiters',
    name: 'SmartRecruiters',
    hosts: ['jobs.smartrecruiters.com', 'smartrecruiters.com'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ['[data-test="resume-upload-btn"]'],
    fileInputSelectors: ['input[type="file"]'],
    nextStepSelectors: ['[data-test="footer-next"]', 'button[type="submit"]'],
    submitSelectors: ["[data-test='footer-submit']"],
    closedPostingPatterns: [/\b(?:this\s+job\s+is\s+no\s+longer\s+available|position\s+has\s+been\s+filled)\b/i],
    errorBannerSelectors: ['[role="alert"]', '.c-error-message'],
    instructions: [
      'SmartRecruiters splits Personal Info and Questions across steps.',
      'For custom questions whose wrapper and input share `question_<uuid>`, target `input#question_<uuid>` or `textarea#question_<uuid>`.',
      'Final submit is `[data-test="footer-submit"]`.',
    ].join('\n'),
  },
  {
    id: 'workable',
    name: 'Workable',
    hosts: ['apply.workable.com', 'workable.com'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ['[data-ui="resume"] button'],
    fileInputSelectors: ['input[type="file"]'],
    nextStepSelectors: ['button[data-ui="continue-button"]'],
    submitSelectors: ['button[data-ui="submit-application"]', 'button[type="submit"]'],
    closedPostingPatterns: [/\b(?:this\s+job\s+is\s+no\s+longer\s+available|job\s+closed)\b/i],
    errorBannerSelectors: ['[role="alert"]', '[data-ui="field-error"]'],
    instructions: [
      'Workable autofills from uploaded resume first — upload CV before filling Personal Information.',
      'Country/phone uses searchable listbox widgets (`aria-haspopup="listbox"`).',
    ].join('\n'),
  },
  {
    id: 'bamboohr',
    name: 'BambooHR',
    hosts: ['bamboohr.com'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ['button:has-text("Choose File")'],
    fileInputSelectors: ['input[type="file"]'],
    nextStepSelectors: [],
    submitSelectors: ['button[type="submit"]'],
    closedPostingPatterns: [/\b(?:this\s+job\s+is\s+no\s+longer\s+open|position\s+closed)\b/i],
    errorBannerSelectors: ['[role="alert"]', '.form-error'],
    instructions: [
      'BambooHR uses stable `#firstName`, `#lastName`, `#email`, `#phone`, `#desiredPay`, `#websiteUrl`, `#linkedinUrl`, while custom fields use dynamic Fabric ids — match by label/legend.',
      'Leave `#nickname_hpcsaf` ("Please leave this field blank") strictly untouched.',
      'Leave reCAPTCHA untouched (`pause_for_human` if image puzzle triggers).',
    ].join('\n'),
  },
  {
    id: 'icims',
    name: 'iCIMS',
    hosts: ['icims.com'],
    uploadResumeFirst: true,
    resumeButtonSelectors: ['#PortalProfileFields\\.Resume_File', 'button:has-text("My Computer")'],
    fileInputSelectors: ['#PortalProfileFields\\.Resume_File', 'input[type="file"]'],
    nextStepSelectors: ['#cp_form_submit_i'],
    submitSelectors: ['#quesp_form_submit_i', '#cp_form_submit_i'],
    closedPostingPatterns: [/\b(?:this\s+job\s+is\s+no\s+longer\s+available|posting\s+has\s+expired)\b/i],
    errorBannerSelectors: ['.iCIMS_ErrorMsg', '[role="alert"]'],
    instructions: [
      'iCIMS pages rarely reach networkidle — rely strictly on DOM readiness.',
      'Upload CV FIRST (`#PortalProfileFields.Resume_File`), because uploading refreshes/submits the page and wipes typed fields if done afterward.',
      'iCIMS dropdowns use hidden `<select>` paired with `#<id>_icimsDropdown` and `input[aria-controls="<id>_dropdown-results"]` + `li[id^="result-selectable_"]`.',
    ].join('\n'),
  },
  {
    id: 'naukri',
    name: 'Naukri',
    hosts: ['naukri.com'],
    uploadResumeFirst: false,
    resumeButtonSelectors: ['input[type="file"]', '.uploadBtn'],
    fileInputSelectors: ['input[type="file"]'],
    nextStepSelectors: ['button:has-text("Next")', 'button:has-text("Continue")'],
    submitSelectors: ['button.apply-button', 'button:has-text("Apply")', 'button:has-text("Submit")'],
    closedPostingPatterns: [/\b(?:job\s+you\s+are\s+looking\s+for\s+is\s+expired|no\s+longer\s+accepting\s+applications|this\s+job\s+has\s+expired)\b/i],
    errorBannerSelectors: ['.error-msg', '[role="alert"]'],
    instructions: [
      'Naukri may open an inline chatbot drawer asking CTC, notice period, current location, or skills verification after clicking Apply.',
      'Fill numeric CTC/experience cleanly in LPA/years as requested and submit only when user permits or review completes.',
    ].join('\n'),
  },
  {
    id: 'indeed',
    name: 'Indeed',
    hosts: ['indeed.com'],
    uploadResumeFirst: false,
    resumeButtonSelectors: ['[data-testid="FileResumeCard-button"]', 'button:has-text("Upload resume")'],
    fileInputSelectors: ['input[type="file"]'],
    nextStepSelectors: ['button:has-text("Continue")', '[data-testid="continue-button"]'],
    submitSelectors: ['button:has-text("Submit your application")', 'button:has-text("Submit application")'],
    closedPostingPatterns: [/\b(?:this\s+job\s+has\s+expired\s+on\s+indeed|no\s+longer\s+accepting\s+applications)\b/i],
    errorBannerSelectors: ['[role="alert"]', '[id*="error" i]'],
    instructions: [
      'Indeed Apply steps move through Resume selection (radio card or upload), Location (preserve prefilled locality if present, add postal/street if blank), Past Experience, and Employer Questions inside main document or child iframe.',
      'Click "Continue" between intermediate steps and pause cleanly before "Submit your application" when pauseBeforeSubmit is enabled.',
    ].join('\n'),
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    hosts: ['linkedin.com'],
    uploadResumeFirst: false,
    resumeButtonSelectors: ['label[for*="jobs-document-upload"]', 'button:has-text("Upload resume")'],
    fileInputSelectors: ['input[type="file"]'],
    nextStepSelectors: ['button[aria-label*="Continue to next step"]', 'button:has-text("Next")', 'button:has-text("Review")'],
    submitSelectors: ['button[aria-label*="Submit application"]', 'button:has-text("Submit application")'],
    closedPostingPatterns: [/\b(?:no\s+longer\s+accepting\s+applications|this\s+job\s+is\s+closed)\b/i],
    errorBannerSelectors: ['.artdeco-inline-feedback--error', '[role="alert"]'],
    instructions: [
      'LinkedIn Easy Apply opens a modal dialog (`div[role="dialog"]`).',
      'Advance through Next -> Review -> Submit application, reading `.artdeco-inline-feedback--error` after any step that refuses to advance.',
    ].join('\n'),
  },
];

export const HONEYPOT_FIELD_PATTERN =
  /\b(beecatcher|nickname_hpcsaf|honeypot|robots?\s*only|leave\s*(?:this\s*)?(?:field\s*)?blank|do\s*not\s*fill\s*(?:this|in)|spam\s*trap)\b/i;

export function isHoneypotControl(meta: {
  id?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  ariaLabel?: string;
}): boolean {
  const combined = `${meta.id || ''} ${meta.name || ''} ${meta.label || ''} ${meta.placeholder || ''} ${meta.ariaLabel || ''}`;
  return HONEYPOT_FIELD_PATTERN.test(combined);
}

export function matchAtsPlaybook(rawUrl: string): AtsPlaybook | null {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      ATS_PLAYBOOKS.find((pb) =>
        pb.hosts.some((h) => host === h || host.endsWith(`.${h}`)),
      ) ?? null
    );
  } catch {
    return null;
  }
}

export function detectClosedPostingText(rawUrl: string, bodyText: string): string | null {
  const normalized = (bodyText || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  const pb = matchAtsPlaybook(rawUrl);
  if (pb) {
    for (const rx of pb.closedPostingPatterns) {
      const m = normalized.match(rx);
      if (m) return `${pb.name} indicates this posting is closed (${m[0]}).`;
    }
  }
  const generic = normalized.match(
    /\b(?:sorry,\s*this\s+job\s+is\s+(?:no\s+longer\s+(?:available|open|active)|closed)|this\s+job\s+posting\s+(?:is|has)\s+closed|job\s+posting\s+(?:is|has)\s+closed|this\s+(?:position|role|job)\s+(?:has\s+been|is)\s+(?:filled|closed|no\s+longer\s+(?:open|active|available))|no\s+longer\s+accepting\s+applications|not\s+accepting\s+applications|applications\s+are\s+closed\s+for\s+this\s+role)\b/i,
  );
  if (generic) {
    return `This posting appears to be closed (${generic[0]}).`;
  }
  return null;
}

export function buildAtsPromptPlaybook(rawUrl: string): string {
  const pb = matchAtsPlaybook(rawUrl);
  if (!pb) return UNIVERSAL_FORM_AND_MENU_PLAYBOOK;
  return `${UNIVERSAL_FORM_AND_MENU_PLAYBOOK}\n\nSITE PLAYBOOK (${pb.name}):\n${pb.instructions}`;
}
