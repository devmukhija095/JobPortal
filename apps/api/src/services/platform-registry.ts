import type { PlatformName } from '../types.js';

export type PlatformCategory = 'recruiter_outreach' | 'job_board' | 'company_ats';

export interface PlatformExtractionConfig {
  cardSelectors: string[];
  /** For cards without a link: the id inside the card gives the job address. */
  cardIdLink?: { selector: string; urlPrefix: string };
  linkSelectors: string[];
  titleSelectors: string[];
  companySelectors: string[];
  locationSelectors: string[];
  salarySelectors: string[];
  recruiterSelectors: string[];
  fallbackHrefPattern: string;
}

export interface PlatformAdapter {
  id: PlatformName;
  name: string;
  domain: string;
  category: PlatformCategory;
  categoryLabel: string;
  tagline: string;
  outreachNote: string;
  baseUrl: string;
  loginUrl: string;
  /** Where a signed-in user edits their profile, for the sites where this address is known. */
  profileUrl?: string;
  sampleJobUrl: string;
  supportsSearch: boolean;
  supportsLogin: boolean;
  buildSearchUrl: (query: string, location: string) => string;
  /** Tried in order when the first search address answers "page not found". */
  buildFallbackSearchUrls?: (query: string, location: string) => string[];
  extraction: PlatformExtractionConfig;
  applyButtonSelectors: string[];
}

function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Strips seniority/level words so role-slug portals (Wellfound, Internshala, Hirist) never 404 or return garbage. */
function stripRoleLevel(input: string): string {
  const cleaned = input
    .replace(/\(\s*(?:fresher|freshers|entry[-\s]?level|junior|jr\.?|intern(?:ship)?|trainee|senior|sr\.?|lead|0\s*[-–]\s*1\s*(?:yrs?|years?))\s*\)/gi, ' ')
    .replace(/\b(?:0\s*[-–]\s*1\s*(?:yrs?|years?)|entry[-\s]?level|freshers?|fresher|trainee|graduate|junior|jr\.?|associate|senior|sr\.?)\b/gi, ' ')
    .replace(/^[-–,|\s]+|[-–,|\s]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || input.trim();
}

/** Some sites only know the older city name in their addresses. */
function olderCityName(location: string): string {
  const city = location.trim();
  if (/^bengaluru$/i.test(city)) return 'Bangalore';
  if (/^gurugram$/i.test(city)) return 'Gurgaon';
  return city;
}

export const PLATFORM_REGISTRY: Record<PlatformName, PlatformAdapter> = {
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    domain: 'linkedin.com',
    category: 'recruiter_outreach',
    categoryLabel: 'Direct Recruiter & Employee Outreach',
    tagline: 'Direct hiring-team profiles, recruiter InMail, and Easy Apply listings.',
    outreachNote: 'Shows hiring managers & employees who posted the role so you can connect directly.',
    baseUrl: 'https://www.linkedin.com/jobs',
    loginUrl: 'https://www.linkedin.com/login',
    profileUrl: 'https://www.linkedin.com/in/me/',
    sampleJobUrl: 'https://www.linkedin.com/jobs/view/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams({ keywords: query });
      if (location.trim()) params.set('location', location.trim());
      return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
    },
    extraction: {
      cardSelectors: [
        '.jobs-search-results__list-item',
        '.job-card-container',
        '.base-card',
        '[data-occludable-job-id]',
      ],
      linkSelectors: [
        'a.job-card-list__title',
        'a.job-card-container__link',
        'a.base-card__full-link',
        'a[href*="/jobs/view/"]',
      ],
      titleSelectors: [
        'a.job-card-list__title',
        '.job-card-list__title--link',
        '.base-search-card__title',
        'h3',
      ],
      companySelectors: [
        '.job-card-container__primary-description',
        '.artdeco-entity-lockup__subtitle',
        '.base-search-card__subtitle',
      ],
      locationSelectors: [
        '.job-card-container__metadata-wrapper li',
        '.job-search-card__location',
      ],
      salarySelectors: ['.job-card-container__metadata-item--salary'],
      recruiterSelectors: [
        '.hirer-card__hirer-information',
        '.jobs-poster__name',
        '.job-card-container__footer-item',
      ],
      fallbackHrefPattern: '/jobs/view/',
    },
    applyButtonSelectors: [
      'button.jobs-apply-button',
      'button:has-text("Easy Apply")',
      'button:has-text("Apply")',
    ],
  },

  instahyre: {
    id: 'instahyre',
    name: 'Instahyre',
    domain: 'instahyre.com',
    category: 'recruiter_outreach',
    categoryLabel: 'Direct Recruiter & Employee Outreach',
    tagline: 'Curated product & tech hiring where recruiters invite candidates directly.',
    outreachNote: 'Verified company HR & engineering recruiters review profiles and send direct invites.',
    baseUrl: 'https://www.instahyre.com',
    loginUrl: 'https://www.instahyre.com/login/',
    sampleJobUrl: 'https://www.instahyre.com/job-example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const slug = slugify(stripRoleLevel(query));
      const loc = slugify(olderCityName(location));
      if (slug && loc) return `https://www.instahyre.com/${slug}-jobs-in-${loc}/`;
      if (slug) return `https://www.instahyre.com/${slug}-jobs/`;
      return 'https://www.instahyre.com/search-jobs/';
    },
    buildFallbackSearchUrls: (query) => {
      const slug = slugify(stripRoleLevel(query));
      return slug ? [`https://www.instahyre.com/${slug}-jobs/`] : [];
    },
    extraction: {
      cardSelectors: [
        '.employer-block',
        '.opportunity-row',
        '[ng-repeat*="opportunity"]',
        'a[href*="/job-"]',
        '.job-card',
      ],
      linkSelectors: [
        'a.employer-job-link',
        'a[href*="/job-"]',
        'a[href*="/opportunity/"]',
        'a',
      ],
      titleSelectors: ['.job-title', '.employer-job-name', 'h4', 'h3'],
      companySelectors: ['.company-name', '.employer-name'],
      locationSelectors: ['.job-locations', '.location-text'],
      salarySelectors: ['.salary-range', '.compensation'],
      recruiterSelectors: ['.recruiter-name', '.hr-contact'],
      fallbackHrefPattern: '/job-',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'button:has-text("Show Interest")',
      'a:has-text("Apply")',
    ],
  },

  wellfound: {
    id: 'wellfound',
    name: 'Wellfound',
    domain: 'wellfound.com',
    category: 'recruiter_outreach',
    categoryLabel: 'Direct Recruiter & Employee Outreach',
    tagline: 'Startup roles where founders & hiring managers message directly.',
    outreachNote: 'Connects you straight to startup founders, CTOs, and early team leads.',
    baseUrl: 'https://wellfound.com/jobs',
    loginUrl: 'https://wellfound.com/login',
    sampleJobUrl: 'https://wellfound.com/jobs/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query) => {
      const slug = slugify(stripRoleLevel(query));
      return slug ? `https://wellfound.com/role/${slug}` : 'https://wellfound.com/jobs';
    },
    buildFallbackSearchUrls: (query) => {
      const slug = slugify(stripRoleLevel(query));
      if (!slug) return ['https://wellfound.com/jobs'];
      const urls: string[] = [];
      if (slug.endsWith('-developer')) {
        const eng = slug.replace(/-developer$/, '-engineer');
        urls.push(`https://wellfound.com/role/${eng}`);
        urls.push(`https://wellfound.com/role/r/${eng}`);
      }
      urls.push(`https://wellfound.com/role/r/${slug}`);
      urls.push('https://wellfound.com/jobs');
      return urls;
    },
    extraction: {
      cardSelectors: [
        '[data-test="StartupResult"]',
        '[data-test="JobListing"]',
        'div[class*="JobListing"]',
      ],
      linkSelectors: ['a[href*="/jobs/"]', 'a[href*="/l/"]'],
      titleSelectors: ['a[href*="/jobs/"]', 'h2', 'h3'],
      companySelectors: ['h2[class*="name"]', '[data-test="StartupName"]', 'a[href*="/company/"]'],
      locationSelectors: ['span[class*="location"]', '[data-test="JobLocation"]'],
      salarySelectors: ['span[class*="compensation"]', '[data-test="JobSalary"]'],
      recruiterSelectors: ['[data-test="HiringManager"]', '.founder-info'],
      fallbackHrefPattern: '/jobs/',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'button:has-text("Learn more")',
      'a:has-text("Apply")',
    ],
  },

  cutshort: {
    id: 'cutshort',
    name: 'Cutshort',
    domain: 'cutshort.io',
    category: 'recruiter_outreach',
    categoryLabel: 'Direct Recruiter & Employee Outreach',
    tagline: 'Direct chat with verified hiring managers & tech recruiters in India.',
    outreachNote: 'Built around direct candidate-to-recruiter/hiring-manager chat threads.',
    baseUrl: 'https://cutshort.io',
    loginUrl: 'https://cutshort.io/',
    sampleJobUrl: 'https://cutshort.io/job/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const slug = slugify(stripRoleLevel(query));
      const loc = slugify(location);
      if (slug && loc) return `https://cutshort.io/jobs/${slug}-jobs-in-${loc}`;
      if (slug) return `https://cutshort.io/jobs/${slug}-jobs`;
      return 'https://cutshort.io/profile/recommended-jobs';
    },
    extraction: {
      cardSelectors: ['[data-testid="job-card"]', '.job-card', 'div[class*="JobCard"]'],
      linkSelectors: ['a[href*="/job/"]', 'a[href*="/jobs/"]'],
      titleSelectors: ['h2', 'h3', 'a[href*="/job/"]'],
      companySelectors: ['.company-name', '[data-testid="company-name"]'],
      locationSelectors: ['.location', '[data-testid="location"]'],
      salarySelectors: ['.salary', '[data-testid="salary"]'],
      recruiterSelectors: ['.recruiter-info', '.hiring-manager'],
      fallbackHrefPattern: '/job/',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'button:has-text("Connect")',
      'button:has-text("Message")',
    ],
  },

  naukri: {
    id: 'naukri',
    name: 'Naukri',
    domain: 'naukri.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'India’s largest corporate HR & recruiter portal with direct recruiter calls/messages.',
    outreachNote: 'Verified corporate HR teams & placement recruiters actively message matching profiles.',
    baseUrl: 'https://www.naukri.com',
    loginUrl: 'https://www.naukri.com/nlogin/login',
    profileUrl: 'https://www.naukri.com/mnjuser/profile',
    sampleJobUrl: 'https://www.naukri.com/job-listings-example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const slug = slugify(stripRoleLevel(query)) || 'software';
      const loc = slugify(location);
      return `https://www.naukri.com/${encodeURIComponent(slug)}-jobs${loc ? `-in-${encodeURIComponent(loc)}` : ''}`;
    },
    extraction: {
      cardSelectors: ['.srp-jobtuple-wrapper', 'article.jobTuple', '[data-job-id]'],
      linkSelectors: ['a.title', 'a[href*="job-listings"]'],
      titleSelectors: ['a.title', 'a[href*="job-listings"]'],
      companySelectors: ['a.comp-name', '.companyInfo a'],
      locationSelectors: ['.locWdth', '.loc-wrap', '.location span'],
      salarySelectors: ['.sal-wrap span', '.salary span'],
      recruiterSelectors: ['.recruiter-name', '.posted-by'],
      fallbackHrefPattern: 'job-listings',
    },
    applyButtonSelectors: [
      '#apply-button',
      'button:has-text("Apply")',
      'button:has-text("Apply on company site")',
    ],
  },

  indeed: {
    id: 'indeed',
    name: 'Indeed',
    domain: 'in.indeed.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Verified company job listings with Indeed Apply and employer messaging.',
    outreachNote: 'Employers review applications directly inside Indeed Employer Dashboard and message candidates.',
    baseUrl: 'https://in.indeed.com',
    loginUrl: 'https://secure.indeed.com/auth',
    profileUrl: 'https://profile.indeed.com/',
    sampleJobUrl: 'https://in.indeed.com/viewjob?jk=example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams({ q: query });
      if (location.trim()) params.set('l', location.trim());
      return `https://in.indeed.com/jobs?${params.toString()}`;
    },
    extraction: {
      cardSelectors: [
        '.job_seen_beacon',
        '[data-jk]',
        '.slider_item',
        '.tapItem',
        '.resultContent',
        'li[class*="css-"]',
      ],
      linkSelectors: [
        'h2.jobTitle a',
        'a[data-jk]',
        'a.jcs-JobTitle',
        'a[href*="/viewjob"]',
        'a[href*="jk="]',
        'a[href*="/rc/clk"]',
      ],
      titleSelectors: [
        'h2.jobTitle span[title]',
        'h2.jobTitle a',
        'a.jcs-JobTitle',
        'h2.jobTitle span',
        'h2',
      ],
      companySelectors: ['[data-testid="company-name"]', '.companyName'],
      locationSelectors: ['[data-testid="text-location"]', '.companyLocation'],
      salarySelectors: ['[data-testid="attribute_snippet_testid"]', '.salary-snippet-container'],
      recruiterSelectors: ['.hiring-insights'],
      fallbackHrefPattern: 'jk=',
    },
    applyButtonSelectors: [
      '#indeedApplyButton',
      '[data-testid="indeedApplyButton"]',
      '[data-testid="viewjob-indeed-apply"]',
      'a[data-testid*="indeed-apply" i]',
      'a:has-text("Apply with Indeed")',
      'button:has-text("Apply with Indeed")',
      'button:has-text("Apply now")',
      'button:has-text("Easy Apply")',
      'a:has-text("Apply now")',
    ],
  },

  foundit: {
    id: 'foundit',
    name: 'Foundit',
    domain: 'foundit.in',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Formerly Monster India — verified employer jobs & recruiter outreach.',
    outreachNote: 'Established enterprise HR teams actively search candidate resumes and send interview invites.',
    baseUrl: 'https://www.foundit.in',
    loginUrl: 'https://www.foundit.in/rio/login',
    sampleJobUrl: 'https://www.foundit.in/job/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams({ query });
      if (location.trim()) params.set('locations', location.trim());
      return `https://www.foundit.in/srp/results?${params.toString()}`;
    },
    extraction: {
      cardSelectors: ['.srpResultCardContainer', '.card-apply-content', '[data-job-id]'],
      cardIdLink: { selector: '.cardContainer[id]', urlPrefix: 'https://www.foundit.in/job/' },
      linkSelectors: ['a[href*="/job/"]', '.jobTitle a'],
      titleSelectors: ['.jobTitle a', '.jobTitle', 'h3'],
      companySelectors: ['.companyName a', '.companyName'],
      locationSelectors: ['.details.location', '.location'],
      salarySelectors: ['.package', '.salary'],
      recruiterSelectors: ['.postedBy', '.recruiterName'],
      fallbackHrefPattern: '/job/',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'button:has-text("Quick Apply")',
      'a:has-text("Apply")',
    ],
  },

  hirist: {
    id: 'hirist',
    name: 'Hirist',
    domain: 'hirist.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Focused tech & engineering portal (InfoEdge) with direct recruiter shortlisting.',
    outreachNote: 'Tech recruiters post verified engineering roles and track application status transparently.',
    baseUrl: 'https://www.hirist.com',
    loginUrl: 'https://www.hirist.com/',
    sampleJobUrl: 'https://www.hirist.com/j/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query) => {
      const slug = slugify(stripRoleLevel(query));
      return slug ? `https://www.hirist.com/search/${slug}` : 'https://www.hirist.com/';
    },
    extraction: {
      cardSelectors: ['.joblist-card-v2', '.job-card', '[data-job-id]'],
      linkSelectors: ['a[href*="/j/"]'],
      titleSelectors: ['[data-testid="job_title"]', '.job-title', 'h3'],
      companySelectors: ['.company-name', '.org-name'],
      locationSelectors: ['[data-testid="job_location"]', '.job-location', '.location'],
      salarySelectors: ['.salary'],
      recruiterSelectors: ['.recruiter-name', '.posted-by'],
      fallbackHrefPattern: '/j/',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'a:has-text("Apply")',
    ],
  },

  glassdoor: {
    id: 'glassdoor',
    name: 'Glassdoor',
    domain: 'glassdoor.co.in',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Company-verified job listings backed by real employee reviews & salary data.',
    outreachNote: 'Helps verify real company legitimacy & employee feedback before applying.',
    baseUrl: 'https://www.glassdoor.co.in/Job/index.htm',
    loginUrl: 'https://www.glassdoor.co.in/profile/login_input.htm',
    sampleJobUrl: 'https://www.glassdoor.co.in/job-listing/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams({ 'sc.keyword': query });
      if (location.trim()) params.set('locKeyword', location.trim());
      return `https://www.glassdoor.co.in/Job/jobs.htm?${params.toString()}`;
    },
    extraction: {
      cardSelectors: ['li[data-test="jobListing"]', '.JobsList_jobListItem__wjTHv', '[data-jobid]'],
      linkSelectors: ['a[data-test="job-link"]', 'a[href*="/job-listing/"]'],
      titleSelectors: ['a[data-test="job-link"]', '[data-test="job-title"]'],
      companySelectors: [
        '.EmployerProfile_compactEmployerName__LE242',
        '[class*="EmployerProfile"]',
        '[class*="employerName"]',
        '[class*="employer"]',
        '[data-test="employer-short-name"]',
      ],
      locationSelectors: ['[data-test="emp-location"]', '.JobCard_location__rCz3x'],
      salarySelectors: ['[data-test="detailSalary"]', '.JobCard_salaryEstimate__arV5J'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/job-listing/',
    },
    applyButtonSelectors: [
      'button[data-test="easy-apply-button"]',
      'button:has-text("Easy Apply")',
      'button:has-text("Apply")',
    ],
  },

  workatastartup: {
    id: 'workatastartup',
    name: 'YC Work at a Startup',
    domain: 'workatastartup.com',
    category: 'recruiter_outreach',
    categoryLabel: 'Direct Recruiter & Employee Outreach',
    tagline: 'Apply directly to Y Combinator startups — reviewed straight by founders & eng leads.',
    outreachNote: 'Founders & early engineers personally review profiles and message candidates.',
    baseUrl: 'https://www.workatastartup.com/jobs',
    loginUrl: 'https://www.workatastartup.com/',
    sampleJobUrl: 'https://www.workatastartup.com/jobs/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query) => {
      const clean = query.trim();
      if (!clean) return 'https://www.workatastartup.com/jobs';
      return `https://www.workatastartup.com/jobs?query=${encodeURIComponent(clean)}`;
    },
    extraction: {
      cardSelectors: ['.directory-list .job-listing', '.jobs-list > div', '[data-job-id]', 'a[href*="/jobs/"]:has(h3)'],
      linkSelectors: ['a[href*="/jobs/"]'],
      titleSelectors: ['h3', '.job-name', 'a[href*="/jobs/"]'],
      companySelectors: ['.company-name', 'a[href*="/companies/"]', 'p'],
      locationSelectors: ['.job-details', '.location'],
      salarySelectors: ['.salary'],
      recruiterSelectors: ['.founder-name', '.hiring-contact'],
      fallbackHrefPattern: '/jobs/',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'a:has-text("Apply")',
    ],
  },

  weekday: {
    id: 'weekday',
    name: 'Weekday',
    domain: 'weekday.works',
    category: 'recruiter_outreach',
    categoryLabel: 'Direct Recruiter & Employee Outreach',
    tagline: 'Direct referrals, hiring-manager outreach, and startup roles across India & remote.',
    outreachNote: 'Built around direct hiring-manager outreach and verified employee referrals.',
    baseUrl: 'https://jobs.weekday.works',
    loginUrl: 'https://jobs.weekday.works/',
    sampleJobUrl: 'https://jobs.weekday.works/job-example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query) =>
      query.trim()
        ? `https://jobs.weekday.works/?filters=${encodeURIComponent(
            JSON.stringify({ locations: ['India'], standardizedRole: [query.trim()] }),
          )}`
        : 'https://jobs.weekday.works/',
    extraction: {
      cardSelectors: ['.MuiCard-root', '[data-testid="job-card"]', 'article', '.job-card'],
      linkSelectors: ['h3 a[href]', 'a[href*="jobs.weekday.works/"]'],
      titleSelectors: ['h3', 'h2'],
      companySelectors: ['.company-name', 'strong'],
      locationSelectors: ['.location'],
      salarySelectors: ['.salary'],
      recruiterSelectors: ['.recruiter', '.referral'],
      fallbackHrefPattern: '',
    },
    applyButtonSelectors: [
      'button:has-text("Easy Apply")',
      'button:has-text("Apply")',
      'a:has-text("Apply")',
    ],
  },

  iimjobs: {
    id: 'iimjobs',
    name: 'IIMJobs',
    domain: 'iimjobs.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Premier Indian portal for Product, Management, Consulting, Finance & Leadership roles.',
    outreachNote: 'Senior corporate HR & hiring managers post verified non-tech & product leadership openings.',
    baseUrl: 'https://www.iimjobs.com',
    loginUrl: 'https://www.iimjobs.com/',
    sampleJobUrl: 'https://www.iimjobs.com/j/example.html',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query) => {
      const slug = slugify(stripRoleLevel(query));
      if (!slug) return 'https://www.iimjobs.com/';
      return `https://www.iimjobs.com/search/${slug}`;
    },
    extraction: {
      cardSelectors: ['a[href*="/j/"]:has([data-testid="job_title"])', '.jobRow', '.job-card', '[data-job-id]'],
      linkSelectors: ['a[href*="/j/"]'],
      titleSelectors: ['[data-testid="job_title"]', '.job-title', 'h3'],
      companySelectors: ['.company-name', '.org-name'],
      locationSelectors: ['[data-testid="job_location"]', '.loc', '.location'],
      salarySelectors: ['.sal', '.salary'],
      recruiterSelectors: ['.recruiter-name', '.posted-by'],
      fallbackHrefPattern: '/j/',
    },
    applyButtonSelectors: [
      '#apply-button',
      'button:has-text("Apply")',
      'a:has-text("Apply")',
    ],
  },

  internshala: {
    id: 'internshala',
    name: 'Internshala',
    domain: 'internshala.com',
    category: 'recruiter_outreach',
    categoryLabel: 'Direct Recruiter & Employee Outreach',
    tagline: 'Fresher jobs & internships with direct in-app HR/hiring-manager chat.',
    outreachNote: 'Verified employers directly shortlist and chat with applicants inside Internshala.',
    baseUrl: 'https://internshala.com/jobs',
    loginUrl: 'https://internshala.com/login/user',
    sampleJobUrl: 'https://internshala.com/job/detail/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const slug = slugify(stripRoleLevel(query));
      const loc = slugify(location);
      if (slug && loc) return `https://internshala.com/jobs/${slug}-jobs-in-${loc}/`;
      if (slug) return `https://internshala.com/jobs/${slug}-jobs/`;
      if (loc) return `https://internshala.com/jobs/job-in-${loc}/`;
      return 'https://internshala.com/jobs/';
    },
    extraction: {
      cardSelectors: ['.individual_internship', '.internship_meta', '[internshipid]'],
      linkSelectors: ['a.job-title-href', 'a.view_detail_button', 'a[href*="/job/detail/"]', 'a[href*="/internship/detail/"]'],
      titleSelectors: ['.job-internship-name', '.profile a', 'h3'],
      companySelectors: ['.company-name', '.company_name a'],
      locationSelectors: ['.locations span', '#location_names a'],
      salarySelectors: ['.stipend', '.salary'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/detail/',
    },
    applyButtonSelectors: [
      '#continue_button',
      'button:has-text("Apply now")',
      'a:has-text("Apply now")',
      'button:has-text("Apply")',
    ],
  },

  company_ats: {
    id: 'company_ats',
    name: 'Company Career ATS',
    domain: 'greenhouse / lever / ashby / workday',
    category: 'company_ats',
    categoryLabel: 'Direct Company Career ATS',
    tagline: 'Apply straight on official company ATS portals (Greenhouse, Lever, Ashby, Workday).',
    outreachNote: 'Zero third-party middlemen — applications go directly into the company internal recruiting team’s queue.',
    baseUrl: 'https://boards.greenhouse.io',
    loginUrl: 'https://boards.greenhouse.io',
    sampleJobUrl: 'https://boards.greenhouse.io/company/jobs/123456',
    supportsSearch: false,
    supportsLogin: false,
    buildSearchUrl: () => 'https://boards.greenhouse.io',
    extraction: {
      cardSelectors: [],
      linkSelectors: [],
      titleSelectors: [],
      companySelectors: [],
      locationSelectors: [],
      salarySelectors: [],
      recruiterSelectors: [],
      fallbackHrefPattern: '',
    },
    applyButtonSelectors: [
      '#apply_button',
      'a[href*="/apply"]',
      'button:has-text("Apply for this job")',
      'button:has-text("Apply")',
    ],
  },

  simplyhired: {
    id: 'simplyhired',
    name: 'SimplyHired',
    domain: 'simplyhired.co.in',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Wide job aggregator across India & global employers with fast direct/Quick Apply links.',
    outreachNote: 'Aggregates company career pages and direct employer postings in one searchable feed.',
    baseUrl: 'https://www.simplyhired.co.in',
    loginUrl: 'https://www.simplyhired.co.in',
    sampleJobUrl: 'https://www.simplyhired.co.in/job/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (location.trim()) params.set('l', location.trim());
      const qs = params.toString();
      return qs ? `https://www.simplyhired.co.in/search?${qs}` : 'https://www.simplyhired.co.in/';
    },
    buildFallbackSearchUrls: (query, location) => {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (location.trim()) params.set('l', location.trim());
      const qs = params.toString();
      return [qs ? `https://www.simplyhired.com/search?${qs}` : 'https://www.simplyhired.com/'];
    },
    extraction: {
      cardSelectors: ['[data-testid="searchSerpJob"]', 'li:has(a[data-testid="searchSerpJobTitle"])', 'article'],
      linkSelectors: ['a[data-testid="searchSerpJobTitle"]', 'a[href*="/job/"]'],
      titleSelectors: ['a[data-testid="searchSerpJobTitle"]', 'h2', 'h3'],
      companySelectors: ['span[data-testid="companyName"]', '[data-testid="companyName"]'],
      locationSelectors: ['span[data-testid="searchSerpJobLocation"]', '[data-testid="searchSerpJobLocation"]'],
      salarySelectors: ['p[data-testid="searchSerpJobSalaryConfirmed"]', '[data-testid="searchSerpJobSalary"]'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/job/',
    },
    applyButtonSelectors: [
      'a[data-testid="viewJobApplyButton"]',
      'button[data-testid="viewJobApplyButton"]',
      'button:has-text("Quick Apply")',
      'a:has-text("Apply Now")',
      'button:has-text("Apply")',
    ],
  },

  shine: {
    id: 'shine',
    name: 'Shine',
    domain: 'shine.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Major Indian job portal covering IT, engineering, product, and corporate roles.',
    outreachNote: 'Large Indian recruiter database with direct one-click apply once signed in.',
    baseUrl: 'https://www.shine.com/job-search/',
    loginUrl: 'https://www.shine.com/myshine/login/',
    sampleJobUrl: 'https://www.shine.com/jobs/example/12345',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const slug = slugify(stripRoleLevel(query));
      const loc = slugify(location);
      if (slug && loc) return `https://www.shine.com/job-search/${slug}-jobs-in-${loc}`;
      if (slug) return `https://www.shine.com/job-search/${slug}-jobs`;
      if (loc) return `https://www.shine.com/job-search/jobs-in-${loc}`;
      return 'https://www.shine.com/job-search/';
    },
    extraction: {
      cardSelectors: ['div.jobCard', '[itemtype*="JobPosting"]', '.jobCard_jobCard__jjUmu', 'article'],
      linkSelectors: ['h2 a[href]', 'a[href*="/jobs/"]'],
      titleSelectors: ['h2 a', 'h2', 'strong a'],
      companySelectors: ['.jobCard_jobCard_cName__mYnow', '[class*="cName" i]', '.recruiter-name'],
      locationSelectors: ['.jobCard_locationIcon__zrWt2', '[class*="location" i]'],
      salarySelectors: ['[class*="salary" i]'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/jobs/',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'a:has-text("Apply")',
    ],
  },

  timesjobs: {
    id: 'timesjobs',
    name: 'TimesJobs',
    domain: 'timesjobs.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Established Indian job board with corporate, fintech, and software openings.',
    outreachNote: 'Wide coverage of mid-size and enterprise Indian hiring teams.',
    baseUrl: 'https://www.timesjobs.com/job-search',
    loginUrl: 'https://www.timesjobs.com/candidate/login.html',
    sampleJobUrl: 'https://www.timesjobs.com/job-detail/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams({
        searchType: 'personalizedSearch',
        from: 'submit',
        txtKeywords: query.trim(),
        txtLocation: location.trim(),
      });
      return `https://www.timesjobs.com/job-search?${params.toString()}`;
    },
    extraction: {
      cardSelectors: ['li.clearfix.job-bx', '.job-bx', 'article'],
      linkSelectors: ['h2 a[href]', 'a[href*="/job-detail/"]'],
      titleSelectors: ['h2 a', 'h2', 'h3'],
      companySelectors: ['h3.joblist-comp-name', '.joblist-comp-name'],
      locationSelectors: ['ul.top-jd-dtl li span', '.srp-loc'],
      salarySelectors: ['.srp-sal'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/job-detail/',
    },
    applyButtonSelectors: [
      'button:has-text("Apply")',
      'a:has-text("Apply")',
    ],
  },

  dice: {
    id: 'dice',
    name: 'Dice',
    domain: 'dice.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Dedicated software, cloud, and tech engineering board with Easy Apply roles.',
    outreachNote: 'Focuses strictly on technology hiring with salary ranges and remote filters.',
    baseUrl: 'https://www.dice.com/jobs',
    loginUrl: 'https://www.dice.com/dashboard/login',
    sampleJobUrl: 'https://www.dice.com/job-detail/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (location.trim()) params.set('location', location.trim());
      const qs = params.toString();
      return qs ? `https://www.dice.com/jobs?${qs}` : 'https://www.dice.com/jobs';
    },
    extraction: {
      cardSelectors: ['[data-testid="job-card"]', '[data-id]:has(a[href*="/job-detail/"])', 'article'],
      linkSelectors: ['a[data-testid="job-search-job-card-link"]', 'a[data-testid="job-search-job-detail-link"]', 'a[href*="/job-detail/"]'],
      titleSelectors: ['a[data-testid="job-search-job-detail-link"]', 'h3', 'h2'],
      companySelectors: ['a[href*="/company-profile/"]', '[data-testid="company-name"]', '.company'],
      locationSelectors: ['[data-testid="search-result-location"]', '[class*="location" i]'],
      salarySelectors: ['[data-testid="salary"]', '[class*="salary" i]'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/job-detail/',
    },
    applyButtonSelectors: [
      'apply-button-wc',
      'button:has-text("Easy Apply")',
      'button:has-text("Apply Now")',
      'a:has-text("Apply Now")',
    ],
  },

  builtin: {
    id: 'builtin',
    name: 'Built In',
    domain: 'builtin.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Curated tech startups and product companies with direct company apply links.',
    outreachNote: 'Links directly to verified engineering teams across global & remote tech hubs.',
    baseUrl: 'https://builtin.com/jobs',
    loginUrl: 'https://builtin.com/auth/login',
    sampleJobUrl: 'https://builtin.com/job/example/12345',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams();
      if (query.trim()) params.set('search', query.trim());
      const loc = location.trim();
      if (/^remote$/i.test(loc)) {
        const qs = params.toString();
        return qs ? `https://builtin.com/jobs/remote?${qs}` : 'https://builtin.com/jobs/remote';
      }
      if (loc) params.set('city', loc);
      const qs = params.toString();
      return qs ? `https://builtin.com/jobs?${qs}` : 'https://builtin.com/jobs';
    },
    extraction: {
      cardSelectors: ['[data-id="job-card"]', '.job-bounded-responsive', 'article'],
      linkSelectors: ['a[data-id="job-card-title"]', 'a[href*="/job/"]'],
      titleSelectors: ['a[data-id="job-card-title"]', 'h2', 'h3'],
      companySelectors: ['[data-id="company-title"]', 'a[href*="/company/"]'],
      locationSelectors: ['.job-bounded-responsive span', '[class*="location" i]'],
      salarySelectors: ['[class*="salary" i]', '[class*="compensation" i]'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/job/',
    },
    applyButtonSelectors: [
      'a:has-text("Apply Now")',
      'button:has-text("Apply Now")',
      'a:has-text("Apply")',
    ],
  },

  ziprecruiter: {
    id: 'ziprecruiter',
    name: 'ZipRecruiter',
    domain: 'ziprecruiter.com',
    category: 'job_board',
    categoryLabel: 'Verified Job Portal',
    tagline: 'Large US & remote job board featuring 1-Click Apply listings.',
    outreachNote: 'Matches active roles quickly with direct employer application flows.',
    baseUrl: 'https://www.ziprecruiter.com/jobs-search',
    loginUrl: 'https://www.ziprecruiter.com/authn/login',
    sampleJobUrl: 'https://www.ziprecruiter.com/jobs/example',
    supportsSearch: true,
    supportsLogin: true,
    buildSearchUrl: (query, location) => {
      const params = new URLSearchParams();
      if (query.trim()) params.set('search', query.trim());
      if (location.trim()) params.set('location', location.trim());
      const qs = params.toString();
      return qs ? `https://www.ziprecruiter.com/jobs-search?${qs}` : 'https://www.ziprecruiter.com/jobs-search';
    },
    extraction: {
      cardSelectors: ['article.job_result', '[data-testid="job-card"]', 'article'],
      linkSelectors: ['a.job_link', 'a[data-testid="job-title-link"]', 'a[href*="/jobs/"]'],
      titleSelectors: ['h2', 'a.job_link', 'a[data-testid="job-title-link"]'],
      companySelectors: ['[data-testid="job-card-company"]', 'a.company_name'],
      locationSelectors: ['[data-testid="job-card-location"]', 'a.company_location'],
      salarySelectors: ['[data-testid="job-card-salary"]'],
      recruiterSelectors: [],
      fallbackHrefPattern: '/jobs/',
    },
    applyButtonSelectors: [
      'button:has-text("1-Click Apply")',
      'button:has-text("Quick Apply")',
      'a:has-text("Apply Now")',
      'button:has-text("Apply")',
    ],
  },
};

export const ALL_PLATFORM_ADAPTERS: PlatformAdapter[] = Object.values(PLATFORM_REGISTRY);

export function getPlatformAdapter(platform: PlatformName): PlatformAdapter {
  return PLATFORM_REGISTRY[platform];
}
