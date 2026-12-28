import type { Page, Response as PlaywrightResponse } from 'playwright';
import type { CandidateProfile, PlatformName } from '../types.js';
import { detectPortalGate, isAccessDeniedGateReason } from './captcha-detector.js';
import { evaluateJobFit, type ExistingApplicationRef } from './job-fit.service.js';
import type { PlatformAdapter } from './platform-registry.js';

export type SearchBlockReason =
  | 'captcha'
  | 'login'
  | 'blocked'
  | 'redirect_error'
  | 'site_changed'
  | 'no_jobs'
  | null;

export interface RawSearchJob {
  title: string;
  company: string;
  location: string;
  salary: string;
  recruiterContact?: string;
  jobUrl: string;
  externalId?: string;
  snippet?: string;
  fitVerdict?: 'fits' | 'not_sure' | 'does_not_fit';
  fitReason?: string;
}

export interface JobFitOptions {
  profile: CandidateProfile;
  existingApplications?: ExistingApplicationRef[];
  minMatchScore?: number;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
  maxJobAgeDays?: number;
}

/** Checks one found job and writes the answer on it. False means it does not fit and must be dropped. */
export function checkFoundJob(job: RawSearchJob, options: JobFitOptions): boolean {
  const fit = evaluateJobFit({
    ...options,
    title: job.title,
    company: job.company,
    location: job.location,
    salary: job.salary,
    description: job.snippet,
    jobUrl: job.jobUrl,
  });
  if (fit.verdict === 'does_not_fit') return false;
  job.fitVerdict = fit.verdict;
  job.fitReason = fit.reason;
  return true;
}

/**
 * The profile used to check a search. Someone who types "Data Analyst" wants data analyst jobs,
 * also when the profile says "Frontend Developer". Experience, place and pay stay as in the profile.
 */
export function profileForSearch(profile: CandidateProfile, query: string, location = ''): CandidateProfile {
  const typed = splitSearchQuery(query, location);
  const isOwnRole =
    !typed.role ||
    profile.preferredRoles.some((own) => {
      const role = splitSearchQuery(own).role;
      return scoreRoleMatch(typed.role, role) >= 4 && scoreRoleMatch(role, typed.role) >= 4;
    });
  const preferredLocations = typed.location
    ? [...(profile.preferredLocations ?? []), typed.location]
    : profile.preferredLocations;
  return isOwnRole
    ? { ...profile, preferredLocations }
    : { ...profile, preferredLocations, preferredRoles: [typed.role], headline: '' };
}

export interface SharedSearchResult {
  blocked: SearchBlockReason;
  message: string;
  jobs: RawSearchJob[];
  droppedCount: number;
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'for', 'of', 'with', 'to', 'in', 'at', 'on', 'by',
  'job', 'jobs', 'role', 'roles', 'opening', 'openings', 'position', 'positions',
  'hiring', 'urgent', 'immediate', 'looking', 'remote', 'hybrid', 'onsite', 'work',
  'from', 'home', 'full', 'time', 'part', 'contract', 'fresher', 'freshers',
]);

const CITY_NAMES: Record<string, string[]> = {
  bengaluru: ['bangalore'],
  bangalore: ['bengaluru'],
  gurugram: ['gurgaon'],
  gurgaon: ['gurugram'],
};

const GENERIC_ROLE_WORDS = new Set([
  'engineer', 'engineering', 'developer', 'dev', 'software', 'programmer', 'coder',
  'lead', 'senior', 'sr', 'junior', 'jr', 'staff', 'principal', 'associate', 'intern',
  'internship', 'trainee', 'architect', 'specialist', 'consultant', 'analyst', 'manager',
  'executive', 'member', 'technical', 'tech', 'head', 'director', 'vp',
]);

const NON_TECH_CONFLICT_RE =
  /\b(mechanical|civil|electrical|structural|chemical|petroleum|hvac|plumbing|plumber|welder|driver|delivery\s+executive|nurse|nursing|pharmacist|doctor|physician|dentist|accountant|chartered\s+accountant|telecaller|bpo|call\s+center|field\s+sales|door\s+to\s+door|real\s+estate\s+agent|chef|cook|waiter|housekeeping|security\s+guard|warehouse|storekeeper|beautician|salon|tailor|receptionist)\b/i;

const TECH_QUERY_HINT_RE =
  /\b(software|frontend|front[- ]?end|backend|back[- ]?end|full[- ]?stack|react|angular|vue|next\.?js|node\.?js|typescript|javascript|python|java|golang|rust|c\+\+|php|laravel|rails|django|fastapi|spring|devops|sre|cloud|aws|azure|gcp|kubernetes|docker|qa|tester|testing|automation|sdet|ios|android|flutter|react\s+native|mobile|data\s+engineer|data\s+scientist|ml|machine\s+learning|ai|salesforce|apex|lwc|sql|postgres|mongodb|web\s+dev)\b/i;

const MENU_TITLE_RE =
  /^(?:home|jobs?|all\s+jobs?|browse\s+jobs?|find\s+jobs?|search\s+jobs?|companies|all\s+companies|startups?|about|about\s+us|blog|faq|faqs?|pricing|plans?|careers?|contact|contact\s+us|help|support|terms|privacy|login|log\s*in|sign\s*in|sign\s*up|register|join|apply|save|report|menu|filter|filters|next|prev|previous|back|more|view\s+all|see\s+all|learn\s+more|read\s+more|post\s+a\s+job|for\s+employers|employers|recruiters|dashboard|profile|settings|notifications|messages|saved\s+jobs?)$/i;

const BAD_PATH_RE =
  /^\/(?:|jobs|job|companies|company|startups|login|signin|sign-in|signup|sign-up|register|about|about-us|blog|faq|pricing|careers|contact|help|support|terms|privacy|search|employers|post-job|dashboard|profile|settings|messages|notifications|saved)\/?$/i;

const ROLE_LIKE_RE =
  /\b(?:engineer(?:ing)?|developer|architect|designer|analyst|scientist|manager|lead|head|director|president|officer|chief|executive|consultant|specialist|associate|intern(?:ship)?|trainee|administrator|programmer|tester|testing|qa|assurance|sde|sdet|recruiter|accountant|writer|editor|sales|marketing|finance|operations|support|full[-\s]?stack|front[-\s]?end|back[-\s]?end|software|data|product|senior|junior|remote|urgent|hiring)\b/i;

/** Hirist, IIMJobs and Instahyre write "Company - Job title" in one line. */
export function splitCompanyFromTitle(raw: string): { company: string; title: string } {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  const m = clean.match(/^(.{2,60}?)\s+[-–|]\s+(.{3,})$/);
  if (!m?.[1] || !m[2] || ROLE_LIKE_RE.test(m[1])) return { company: '', title: clean };
  return { company: m[1].trim(), title: m[2].trim() };
}

/** The employer named in the job page's own structured data. */
export function companyFromJobPageHtml(html: string): string {
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const org = (m[1] || '').match(/"hiringOrganization"\s*:\s*(?:"([^"]{2,100})"|\{[^{}]*?"name"\s*:\s*"([^"]{2,100})")/);
    const name = (org?.[1] || org?.[2] || '').replace(/\\u0026/g, '&').replace(/&amp;/g, '&').trim();
    if (name && !/^(?:confidential|n\/?a|undefined|null)$/i.test(name)) return name;
  }
  return '';
}

/** Reads the employer from the job page for rows where the result list does not show it. */
async function fillMissingCompanies(page: Page, jobs: RawSearchJob[], domain: string): Promise<void> {
  const missing = jobs.filter((j) => !j.company.trim());
  const readOne = async (job: RawSearchJob) => {
    try {
      const host = new URL(job.jobUrl).hostname;
      if (host !== domain && !host.endsWith(`.${domain}`)) return;
      const res = await page.context().request.get(job.jobUrl, { timeout: 7000, maxRedirects: 3 });
      if (res.ok()) job.company = companyFromJobPageHtml(await res.text()).slice(0, 100);
    } catch {
      // The row is left without a company and is not saved.
    }
  };
  for (let i = 0; i < missing.length; i += 5) {
    await Promise.all(missing.slice(i, i + 5).map(readOne));
  }
}

function tokenize(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeWord(text: string, word: string): boolean {
  if (!word) return false;
  if (/[^a-z0-9]/i.test(word)) {
    return text.toLowerCase().includes(word.toLowerCase());
  }
  return new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i').test(text);
}

/**
 * Score how well a job listing matches the requested role (or candidate profile role).
 * Returns negative score for incompatible domains (e.g. Mechanical Engineer for a Frontend query).
 */
export function scoreRoleMatch(roleQuery: string, jobTitle: string, snippet = ''): number {
  const qClean = (roleQuery || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const tClean = (jobTitle || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!qClean) return 5;
  if (!tClean) return -10;

  // Reject clear domain mismatches (e.g. Mechanical/Civil/Nurse when searching software roles)
  if (TECH_QUERY_HINT_RE.test(qClean) && !NON_TECH_CONFLICT_RE.test(qClean) && NON_TECH_CONFLICT_RE.test(tClean)) {
    return -10;
  }

  let score = 0;
  if (tClean.includes(qClean)) score += 10;

  const qTokens = tokenize(qClean);
  const specialtyTokens = qTokens.filter((t) => !GENERIC_ROLE_WORDS.has(t));
  const genericTokens = qTokens.filter((t) => GENERIC_ROLE_WORDS.has(t));

  let matchedSpecialty = 0;
  for (const tok of specialtyTokens) {
    if (hasWholeWord(tClean, tok)) {
      score += 4;
      matchedSpecialty += 1;
    } else if (
      (tok === 'frontend' && /\bfront[-\s]?end\b|\b(?:ui|web)\s+(?:developer|engineer)\b/i.test(tClean)) ||
      (tok === 'ui' && /\bfront[-\s]?end\s+(?:developer|engineer)\b/i.test(tClean)) ||
      (tok === 'backend' && /\bback[-\s]?end\b/i.test(tClean)) ||
      (tok === 'fullstack' && /\bfull[-\s]?stack\b/i.test(tClean)) ||
      (tok === 'react' && /\breact(?:\.js|js)?\b/i.test(tClean)) ||
      (tok === 'node' && /\bnode(?:\.js|js)?\b/i.test(tClean)) ||
      (tok === 'qa' && /\b(?:quality\s+assurance|sdet|test(?:er|ing)?|automation)\b/i.test(tClean)) ||
      (tok === 'tester' && /\b(?:qa|quality\s+assurance|sdet|testing)\b/i.test(tClean)) ||
      (tok === 'js' && /\bjavascript\b/i.test(tClean)) ||
      (tok === 'ts' && /\btypescript\b/i.test(tClean))
    ) {
      score += 4;
      matchedSpecialty += 1;
    }
  }

  let matchedGeneric = 0;
  for (const tok of genericTokens) {
    if (hasWholeWord(tClean, tok)) {
      score += 1.5;
      matchedGeneric += 1;
    }
  }

  if (snippet) {
    const sLower = snippet.toLowerCase();
    let snippetHits = 0;
    for (const tok of specialtyTokens) {
      if (hasWholeWord(sLower, tok)) snippetHits += 0.75;
    }
    score += Math.min(2.25, snippetHits);
  }

  // If the user asked for a specific specialty (React, QA, Python, Frontend, etc.),
  // generic "Engineer" alone isn't enough if specialty appeared nowhere in title or snippet.
  if (specialtyTokens.length > 0 && matchedSpecialty === 0 && score < 2.25) {
    if (matchedGeneric > 0 && /\b(full[-\s]?stack|software\s+engineer)\b/i.test(tClean)) {
      // Allow broad Software/Full-Stack roles only when query is web/fullstack-adjacent
      if (/\b(react|frontend|front-end|backend|back-end|node|typescript|javascript|web)\b/i.test(qClean)) {
        return Math.max(1.5, score);
      }
    }
    return 0;
  }

  return score;
}

/** Check whether a scraped job row is a real posting (never navigation/menu links or missing URLs). */
export function isValidJobListingRow(
  job: RawSearchJob,
  platform?: PlatformName,
  options: { requireCompany?: boolean } = {},
): boolean {
  const title = (job.title || '').replace(/\s+/g, ' ').trim();
  if (title.length < 3 || title.length > 160) return false;
  if (MENU_TITLE_RE.test(title)) return false;

  const rawUrl = (job.jobUrl || '').trim();
  if (!rawUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  if (platform === 'workatastartup') {
    if (!/\/jobs\/\d+(?:[/?#]|$)/.test(`${parsed.pathname}${parsed.search}`)) {
      return false;
    }
  }
  if (BAD_PATH_RE.test(parsed.pathname) && !parsed.search.includes('jk=') && !parsed.search.includes('jobId=')) {
    return false;
  }

  if (options.requireCompany) {
    const company = (job.company || '').replace(/\s+/g, ' ').trim();
    if (!company || company.length < 2 || /^hiring\s+company$/i.test(company)) {
      return false;
    }
  }

  return true;
}

export function splitHiristTitleMeta(rawTitle: string): { title: string; location: string } {
  const clean = (rawTitle || '').replace(/\s+/g, ' ').trim();
  // e.g. "Senior React Developer - 3-6 yrs - Bengaluru" or "React Engineer (2-5 yrs) Mumbai"
  const dashParts = clean.split(/\s+[-–|]\s+/).map((p) => p.trim()).filter(Boolean);
  if (dashParts.length >= 2) {
    const filtered = dashParts.filter((p) => !/^\d+\s*[-–to]+\s*\d+\s*(?:yrs?|years?)$/i.test(p) && !/^\d+\+?\s*(?:yrs?|years?)$/i.test(p));
    const title = filtered[0] || clean;
    const locCandidate = filtered.length >= 2 ? filtered[filtered.length - 1] || '' : '';
    const looksLikeCity = locCandidate.length >= 2 && locCandidate.length <= 36 && !/\b(engineer|developer|architect|lead|manager)\b/i.test(locCandidate);
    return {
      title: title.slice(0, 120),
      location: looksLikeCity ? locCandidate : '',
    };
  }
  const parenMatch = clean.match(/^(.+?)\s*\(\s*\d+\s*[-–+]\s*\d*\s*(?:yrs?|years?)\s*\)\s*(.*)$/i);
  if (parenMatch?.[1]) {
    return {
      title: parenMatch[1].trim().slice(0, 120),
      location: (parenMatch[2] || '').replace(/^[-–,|\s]+/, '').trim().slice(0, 60),
    };
  }
  return { title: clean.slice(0, 120), location: '' };
}

export function scoreAndFilterJobResults<T extends RawSearchJob>(
  items: T[],
  roleQuery: string,
  options: { platform?: PlatformName; requireCompany?: boolean; minScore?: number; location?: string } = {},
): { kept: T[]; droppedCount: number } {
  const minScore = options.minScore ?? (roleQuery.trim() ? 1.5 : 0);
  const seenUrls = new Set<string>();
  const scored: Array<{ item: T; score: number }> = [];
  let droppedCount = 0;

  for (const item of items) {
    if (!isValidJobListingRow(item, options.platform, { requireCompany: options.requireCompany })) {
      droppedCount += 1;
      continue;
    }
    let canonical = item.jobUrl.trim();
    try {
      const u = new URL(canonical);
      u.hash = '';
      canonical = u.toString().replace(/\/+$/, '');
    } catch {
      // keep raw
    }
    if (seenUrls.has(canonical)) {
      droppedCount += 1;
      continue;
    }
    seenUrls.add(canonical);

    const score = roleQuery.trim()
      ? scoreRoleMatch(roleQuery, item.title, item.snippet)
      : 5;
    if (score < minScore) {
      droppedCount += 1;
      continue;
    }
    // Same role, but in the city that was asked for: show it first. This never lets an unrelated job in.
    const city = (options.location || '').split(',')[0]!.trim().toLowerCase();
    const cityNames = city ? [city, ...(CITY_NAMES[city] ?? [])] : [];
    const near = cityNames.some((c) => (item.location || '').toLowerCase().includes(c));
    scored.push({ item, score: near ? score + 1 : score });
  }

  scored.sort((a, b) => b.score - a.score);
  return { kept: scored.map((s) => s.item), droppedCount };
}

export function classifySearchPageError(
  err: unknown,
  adapterName: string,
): { blocked: SearchBlockReason; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (/ERR_TOO_MANY_REDIRECTS|too many redirects/i.test(raw)) {
    return {
      blocked: 'redirect_error',
      message: `${adapterName} hit a redirect loop. Open ${adapterName} in the Agent tab, sign in or clear cookies, and try again.`,
    };
  }
  if (/ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|ENOTFOUND/i.test(raw)) {
    return {
      blocked: 'blocked',
      message: `Could not reach ${adapterName}. Check your network connection or try again later.`,
    };
  }
  if (/timeout/i.test(raw)) {
    return {
      blocked: 'blocked',
      message: `${adapterName} took too long to load. Try again or search inside the Agent live browser.`,
    };
  }
  return {
    blocked: 'blocked',
    message: `Could not load ${adapterName} search results (${raw.slice(0, 120)}).`,
  };
}

export type SearchQueryLevel = 'fresher' | 'intern' | 'entry' | 'junior' | 'senior' | null;

export interface ParsedSearchQuery {
  role: string;
  level: SearchQueryLevel;
  location: string;
}

/** Splits freeform search queries (e.g. "React Developer Fresher in Pune") into clean role, level, and location. */
export function splitSearchQuery(rawQuery: string, rawLocation = ''): ParsedSearchQuery {
  let working = (rawQuery || '').replace(/\s+/g, ' ').trim();
  let location = (rawLocation || '').replace(/\s+/g, ' ').trim();
  let level: SearchQueryLevel = null;

  // Extract trailing "in <place>" when location is not already passed
  // ("Software Engineer in Test" is a job title, not a place)
  const locMatch = working.match(/\s+\bin\s+(?!(?:tests?|testing|training|charge|residence)\b)([A-Za-z][A-Za-z\s.-]{1,40})$/i);
  if (locMatch?.[1]) {
    if (!location) location = locMatch[1].trim();
    working = working.slice(0, locMatch.index).trim();
  }

  // Years: "(0-2 years)", "1 year experience", "with 5+ years of experience"
  const yearsRe =
    /\s*[([]?\s*(?:with\s+)?(\d{1,2})\s*(?:(?:[-–]|to)\s*\d{1,2}|\+)?\s*(?:yrs?|years?)\b(?:\s+(?:of\s+)?(?:exp(?:erience)?)\b)?\s*[)\]]?/i;
  const years = working.match(yearsRe);
  if (years && working.replace(yearsRe, ' ').trim()) working = working.replace(yearsRe, ' ').replace(/\s+/g, ' ').trim();

  // Detect level words
  if ((years && Number(years[1]) <= 1) || /\b(?:freshers?|trainee|graduate)\b/i.test(working)) {
    level = 'fresher';
  } else if (/\bintern(?:ship)?\b/i.test(working)) {
    level = 'intern';
  } else if (/\bentry[-\s]?level\b/i.test(working)) {
    level = 'entry';
  } else if (/\b(?:junior|jr\.?|associate(?!\s+(?:product|director|partner|professor|creative)))\b/i.test(working)) {
    level = 'junior';
  } else if (/\b(?:senior|sr\.?)\b/i.test(working)) {
    level = 'senior';
  }

  // Strip level wrappers/tokens from the role slug while keeping the word if it's the whole query (e.g. "Intern")
  const stripped = working
    .replace(/\(\s*(?:fresher|freshers|entry[-\s]?level|junior|jr\.?|intern(?:ship)?|trainee|senior|sr\.?|0\s*[-–]\s*1\s*(?:yrs?|years?))\s*\)/gi, ' ')
    .replace(/\b(?:0\s*[-–]\s*1\s*(?:yrs?|years?)|entry[-\s]?level|freshers?|trainee|graduate|junior|jr\.?|associate(?!\s+(?:product|director|partner|professor|creative))|senior|sr\.?|intern(?:ship)?)\b/gi, ' ')
    .replace(/(?:^|\s)[-–|]+\s*/g, ' ')
    .replace(/\s*[-–|]+(?:\s|$)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // "Graduate Engineer Trainee" is a job title of its own; "Engineer" alone would find everything.
  const role = !stripped || /^engineer$/i.test(stripped) ? working : stripped;
  return { role, level, location };
}

/**
 * Single shared Playwright search & extraction path used by both the Queue page
 * (`/api/platforms/:platform/search-jobs`) and the Agent page (`runSearchJobs`).
 */
export async function executeSharedPortalSearch(params: {
  page: Page;
  adapter: PlatformAdapter;
  query: string;
  location: string;
  maxResults: number;
  profile?: CandidateProfile;
  existingApplications?: ExistingApplicationRef[];
  minMatchScore?: number;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
  maxJobAgeDays?: number;
  fallbackRoles?: string[];
  _isFallbackRetry?: boolean;
}): Promise<SharedSearchResult> {
  const { page, adapter, maxResults } = params;
  const parsedQuery = splitSearchQuery(params.query, params.location);
  const query = parsedQuery.role;
  const location = parsedQuery.location;

  if (!adapter.supportsSearch) {
    return {
      blocked: null,
      message: `${adapter.name} does not have a single search directory. Use Company Job Boards (Greenhouse, Lever, Ashby) or paste a direct career URL / CSV.`,
      jobs: [],
      droppedCount: 0,
    };
  }

  // Hirist and IIMJobs leave the employer out of the list but receive it with the results.
  const companyById = new Map<string, string>();
  const onResponse = (res: PlaywrightResponse) => {
    if (!/\/job\/search\?/.test(res.url())) return;
    void res
      .json()
      .then((body: { data?: Array<{ id?: number | string; companyData?: { companyName?: string } }> }) => {
        for (const row of body?.data ?? []) {
          const name = (row.companyData?.companyName || '').trim();
          if (row.id && name) companyById.set(String(row.id), name);
        }
      })
      .catch(() => undefined);
  };
  page.on('response', onResponse);

  try {
    let response = await page.goto(adapter.buildSearchUrl(query, location), {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    for (const url of adapter.buildFallbackSearchUrls?.(query, location) ?? []) {
      if (response?.status() !== 404) break;
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    }
  } catch (err) {
    page.off('response', onResponse);
    const info = classifySearchPageError(err, adapter.name);
    return { ...info, jobs: [], droppedCount: 0 };
  }

  // Cutshort ignores the address and expects typing into its search box.
  if (query.trim() && adapter.id === 'cutshort') {
    const inputLocator = page
      .locator(
        'input[placeholder*="role" i], input[placeholder*="job" i], input[placeholder*="search" i], input[placeholder*="skill" i], input[type="search"]',
      )
      .first();
    const hasSearchBox = await inputLocator.isVisible({ timeout: 2000 }).catch(() => false);
    if (hasSearchBox) {
      await inputLocator.click({ timeout: 2000 }).catch(() => undefined);
      await inputLocator.fill(query).catch(() => undefined);
      await page.keyboard.press('Enter').catch(() => undefined);
      await page.waitForTimeout(900).catch(() => undefined);
    }
  }

  // Wait dynamically for cards, job links, or gate elements instead of a blind fixed sleep.
  const cardWaitSel = [
    ...adapter.extraction.cardSelectors,
    adapter.extraction.fallbackHrefPattern ? `a[href*="${adapter.extraction.fallbackHrefPattern}"]` : '',
  ]
    .filter(Boolean)
    .join(', ');
  if (cardWaitSel) {
    await page.locator(cardWaitSel).first().waitFor({ state: 'attached', timeout: 14_000 }).catch(() => undefined);
  }
  // The first card is often an empty frame: go on only when the list has stopped growing.
  let lastState = '';
  const settleUntil = Date.now() + 12_000;
  for (let i = 0, same = 0; cardWaitSel && Date.now() < settleUntil && same < 2; i++) {
    await page.waitForTimeout(300).catch(() => undefined);
    const state = await page
      .evaluate((sel) => {
        const found = Array.from(document.querySelectorAll(sel));
        const usable = found.some((el) => el.id || el.matches('a[href]') || el.querySelector('a[href], [id]'));
        return `${usable ? found.length : 'x'}:${found.reduce((sum, el) => sum + (el.textContent || '').trim().length, 0)}`;
      }, cardWaitSel)
      .catch(() => '');
    same = state === lastState && !/^[0x]:|:0$/.test(state) ? same + 1 : 0;
    if (/^0:/.test(state) && i > 1) break;
    lastState = state;
  }
  page.off('response', onResponse);

  const humanCheckResult = (reason: string): SharedSearchResult => {
    const denied = isAccessDeniedGateReason(reason);
    return {
      blocked: denied ? 'blocked' : 'captcha',
      message: denied
        ? `${adapter.name} blocked this browser (${reason}). A hidden/server browser is often blocked by ${adapter.name}; open it locally in a visible browser or solve it once in the Agent tab.`
        : `CAPTCHA / verification appeared on ${adapter.name}. Open the Agent tab to solve it manually, then run the search again.`,
      jobs: [],
      droppedCount: 0,
    };
  };
  const gate = await detectPortalGate(page);
  if (gate.kind === 'captcha') return humanCheckResult(gate.reason);
  // LinkedIn keeps a sign-in window in the page while its public job list is already there.
  // Only ask for sign-in when the site shows no jobs without it.
  const hasPublicJobs =
    gate.kind === 'login' && cardWaitSel
      ? !/\/(?:login|authwall|checkpoint|uas)\b/i.test(page.url()) &&
        (await page.locator(cardWaitSel).count().catch(() => 0)) > 2
      : false;
  if (gate.kind === 'login' && !hasPublicJobs) {
    return {
      blocked: 'login',
      message: `${adapter.name} requires signing in before showing job results. Sign in once in ${adapter.name} (Save login) and search again.`,
      jobs: [],
      droppedCount: 0,
    };
  }

  const pageMeta = await page
    .evaluate(() => ({
      title: document.title || '',
      bodyText: (document.body?.innerText || '').slice(0, 3500),
      linkCount: document.querySelectorAll('a[href]').length,
      status404: /\b(404|page not found|we couldn't find that page|page does not exist)\b/i.test(
        `${document.title || ''} ${(document.body?.innerText || '').slice(0, 1200)}`,
      ),
    }))
    .catch(() => ({ title: '', bodyText: '', linkCount: 0, status404: false }));

  if (pageMeta.status404) {
    return {
      blocked: 'site_changed',
      message: `${adapter.name} returned a 404 / moved search page (${page.url()}). Search URL may have changed; try opening ${adapter.name} directly in the Agent tab.`,
      jobs: [],
      droppedCount: 0,
    };
  }

  const extractedRaw = await page
    .evaluate(
      ({ cfg, limit, platformId }) => {
        const items: Array<{
          title: string;
          company: string;
          location: string;
          salary: string;
          recruiterContact: string;
          jobUrl: string;
          externalId: string;
          snippet: string;
        }> = [];
        const seen = new Set<string>();

        const cardSelector = cfg.cardSelectors.join(', ');
        const cards = cardSelector ? Array.from(document.querySelectorAll(cardSelector)) : [];

        for (const card of cards) {
          if (items.length >= limit * 2) break;
          let link: HTMLAnchorElement | null = null;
          for (const sel of cfg.linkSelectors) {
            const candidate = (card.matches(sel) ? card : card.querySelector(sel)) as HTMLAnchorElement | null;
            if (candidate?.href) {
              link = candidate;
              break;
            }
          }
          const cardId = cfg.cardIdLink ? card.querySelector(cfg.cardIdLink.selector)?.id ?? '' : '';
          const href = link?.href || (cfg.cardIdLink && /^\d{4,}$/.test(cardId) ? `${cfg.cardIdLink.urlPrefix}${cardId}` : '');
          if (!href || !href.startsWith('http') || seen.has(href)) continue;
          if (platformId === 'workatastartup' && !/\/jobs\/\d+/.test(href)) continue;
          seen.add(href);

          let title = '';
          for (const sel of cfg.titleSelectors) {
            const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
            if (txt) {
              title = txt;
              break;
            }
          }
          // A card that is one big link: the first line is the title, the rest is the description.
          title = title || (link?.innerText || '').split('\n').map((t) => t.trim()).find(Boolean) || '';
          if (!title) continue;

          let company = '';
          for (const sel of cfg.companySelectors) {
            const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
            if (txt && txt.length >= 2) {
              company = txt;
              break;
            }
          }
          if (!company && platformId === 'glassdoor') {
            const gdComp = card.querySelector('[class*="EmployerProfile"], [class*="employerName"], [class*="employer"]');
            company = gdComp?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
          }

          let loc = '';
          for (const sel of cfg.locationSelectors) {
            const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
            if (txt) {
              loc = txt;
              break;
            }
          }

          let salary = '';
          for (const sel of cfg.salarySelectors) {
            const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
            if (txt) {
              salary = txt;
              break;
            }
          }

          let recruiterContact = '';
          for (const sel of cfg.recruiterSelectors) {
            const txt = card.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
            if (txt) {
              recruiterContact = txt;
              break;
            }
          }

          const externalId =
            card.getAttribute('data-job-id') ??
            card.getAttribute('data-jk') ??
            card.getAttribute('data-occludable-job-id') ??
            card.getAttribute('data-jobid') ??
            link?.getAttribute('data-jk') ??
            '';

          items.push({
            title: title.slice(0, 140),
            company: company.slice(0, 100),
            location: loc.slice(0, 100),
            salary: salary.slice(0, 80),
            recruiterContact: recruiterContact.slice(0, 100),
            jobUrl: href,
            externalId,
            snippet: (card.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 320),
          });
        }

        // Strict fallback: scan visible anchors matching the platform's job URL pattern (outside nav/header/footer)
        if (items.length === 0 && cfg.fallbackHrefPattern) {
          const anchors = Array.from(
            document.querySelectorAll(`a[href*="${cfg.fallbackHrefPattern}"]`),
          ) as HTMLAnchorElement[];
          for (const anchor of anchors) {
            if (items.length >= limit * 2) break;
            if (anchor.closest('header, nav, footer')) continue;
            const href = anchor.href || '';
            if (!href || !href.startsWith('http') || seen.has(href)) continue;
            if (platformId === 'workatastartup' && !/\/jobs\/\d+/.test(href)) continue;
            const title = (anchor.textContent || anchor.getAttribute('aria-label') || '')
              .replace(/\s+/g, ' ')
              .trim();
            if (title.length < 4) continue;
            const container = anchor.closest('article, li, tr, [class*="card" i], [class*="job" i], [class*="row" i], div');
            let company = '';
            // Wellfound writes the company once, above all of its jobs.
            let above = anchor.parentElement;
            for (let i = 0; above && i < 8 && !company; i++, above = above.parentElement) {
              const names = Array.from(above.querySelectorAll('a[href*="/company/"], a[href*="/companies/"]'));
              if (new Set(names.map((n) => n.getAttribute('href'))).size > 1) break;
              company = names.map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim()).find((t) => t.length >= 2) ?? '';
            }
            if (container && !company) {
              for (const sel of cfg.companySelectors) {
                const txt = container.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
                if (txt && txt.length >= 2) {
                  company = txt;
                  break;
                }
              }
            }
            seen.add(href);
            items.push({
              title: title.slice(0, 140),
              company: company.slice(0, 100),
              location: '',
              salary: '',
              recruiterContact: '',
              jobUrl: href,
              externalId: '',
              snippet: (container?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 320),
            });
          }
        }

        return items;
      },
      { cfg: adapter.extraction, limit: maxResults, platformId: adapter.id },
    )
    .catch(() => [] as RawSearchJob[]);

  const normalized: RawSearchJob[] = extractedRaw.map((raw) => {
    // Glassdoor glues its star rating to the company name: "CloudEagle2.7".
    const job = { ...raw, company: raw.company.replace(/\s*\d\.\d\s*★?\s*$/, '').trim() };
    if (adapter.id !== 'hirist' && adapter.id !== 'iimjobs' && adapter.id !== 'instahyre') return job;
    if (job.company === job.title) job.company = '';
    if (!job.company) {
      const id = job.jobUrl.split(/[?#]/)[0]!.match(/-(\d{4,})(?:\.html)?\/?$/)?.[1] ?? '';
      const split = splitCompanyFromTitle(job.title);
      job.company = companyById.get(id) || split.company;
      if (split.company) job.title = split.title;
    }
    if (adapter.id === 'hirist' && !job.location) {
      const meta = splitHiristTitleMeta(job.title);
      job.title = meta.title;
      job.location = meta.location;
    }
    return job;
  });

  const { kept, droppedCount } = scoreAndFilterJobResults(normalized, query, {
    platform: adapter.id,
    minScore: query.trim() ? 1.5 : 0,
    location,
  });

  const candidates = kept.slice(0, maxResults);
  await fillMissingCompanies(page, candidates, adapter.domain);
  const validRows = candidates.filter((job) => isValidJobListingRow(job, adapter.id, { requireCompany: true }));
  const withoutCompany = candidates.length - validRows.length;
  let fitDropped = 0;
  const finalJobs = params.profile
    ? validRows.filter((job) => {
        const keep = checkFoundJob(job, { ...params, profile: params.profile! });
        if (!keep) fitDropped += 1;
        return keep;
      })
    : validRows;
  if (finalJobs.length === 0 && withoutCompany > 0 && fitDropped === 0) {
    return {
      blocked: 'site_changed',
      message: `${adapter.name} showed ${withoutCompany} matching job(s) without a company name, so none was saved. Sign in to ${adapter.name} and try again.`,
      jobs: [],
      droppedCount: droppedCount + withoutCompany,
    };
  }
  if (finalJobs.length > 0) {
    const notes = [
      droppedCount + fitDropped > 0
        ? `${droppedCount + fitDropped} unrelated, poor-fit, or menu link(s) filtered out`
        : '',
      withoutCompany > 0 ? `${withoutCompany} left out because no company was shown` : '',
    ].filter(Boolean);
    const dropNote = notes.length > 0 ? ` (${notes.join('; ')})` : '';
    return {
      blocked: null,
      message: `Found ${finalJobs.length} matching job(s) on ${adapter.name}${dropNote}.`,
      jobs: finalJobs,
      droppedCount: droppedCount + withoutCompany + fitDropped,
    };
  }

  // Honest empty-result reason
  const lowerBody = pageMeta.bodyText.toLowerCase();
  if (/sign\s*in\s+to\s+(?:view|see|continue|search)|log\s*in\s+to\s+(?:view|see|continue|search)|create\s+an?\s+account\s+to\s+view/i.test(lowerBody)) {
    return {
      blocked: 'login',
      message: `${adapter.name} requires signing in to view search results. Sign in once in ${adapter.name} (Save login) and try again.`,
      jobs: [],
      droppedCount,
    };
  }
  const maybeRetryWithNextTitle = async (emptyResult: SharedSearchResult): Promise<SharedSearchResult> => {
    if (params._isFallbackRetry || emptyResult.blocked !== 'no_jobs') return emptyResult;
    const altRoles = [
      ...(params.fallbackRoles ?? []),
      ...(params.profile?.preferredRoles ?? []),
    ]
      .map((r) => splitSearchQuery(r).role.trim())
      .filter((r) => r && r.toLowerCase() !== query.toLowerCase());
    const nextRole = altRoles[0];
    if (!nextRole) return emptyResult;
    const retried = await executeSharedPortalSearch({
      ...params,
      query: nextRole,
      location,
      fallbackRoles: [],
      _isFallbackRetry: true,
    });
    if (retried.jobs.length > 0) {
      return {
        ...retried,
        message: `${retried.message} (Tried "${nextRole}" after no suitable "${params.query}" results.)`,
      };
    }
    return {
      ...retried,
      message: `No suitable jobs today on ${adapter.name} for "${params.query}" or "${nextRole}".`,
    };
  };

  if (/no\s+(?:jobs?|results?|openings?|matches?)\s+(?:found|match|available)|0\s+(?:jobs?|results?)\s+found|we\s+couldn'?t\s+find\s+any\s+jobs/i.test(lowerBody)) {
    return maybeRetryWithNextTitle({
      blocked: 'no_jobs',
      message: `No jobs matched "${params.query}"${location ? ` in ${location}` : ''} on ${adapter.name}.`,
      jobs: [],
      droppedCount,
    });
  }
  if (normalized.length > 0 && finalJobs.length === 0) {
    return maybeRetryWithNextTitle({
      blocked: 'no_jobs',
      message: `${adapter.name} returned ${normalized.length} listing(s), but none matched "${params.query}" (${droppedCount + fitDropped} dropped).`,
      jobs: [],
      droppedCount: droppedCount + fitDropped,
    });
  }
  // A human check can appear after the first look; it must not be reported as a changed page.
  const lateGate = await detectPortalGate(page);
  if (lateGate.kind === 'captcha') return humanCheckResult(lateGate.reason);
  return {
    blocked: 'site_changed',
    message: `No job listings were extracted from ${adapter.name}. The site may require signing in or its page layout changed.`,
    jobs: [],
    droppedCount,
  };
}
