import type { Page } from 'playwright';
import type { PlatformName } from '../types.js';
import { detectPortalGate, isAccessDeniedGateReason } from './captcha-detector.js';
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
      (tok === 'frontend' && /\bfront[-\s]?end\b/i.test(tClean)) ||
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
  options: { platform?: PlatformName; requireCompany?: boolean; minScore?: number } = {},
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
    scored.push({ item, score });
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
  allowInteractiveSearchBox?: boolean;
}): Promise<SharedSearchResult> {
  const { page, adapter, query, location, maxResults } = params;

  if (!adapter.supportsSearch) {
    return {
      blocked: null,
      message: `${adapter.name} does not have a single search directory. Use Company Job Boards (Greenhouse, Lever, Ashby) or paste a direct career URL / CSV.`,
      jobs: [],
      droppedCount: 0,
    };
  }

  const searchUrl = adapter.buildSearchUrl(query, location);
  try {
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  } catch (err) {
    const info = classifySearchPageError(err, adapter.name);
    return { ...info, jobs: [], droppedCount: 0 };
  }

  // Some sites (Weekday, Cutshort) ignore URL params and expect typing into the role box.
  if (
    query.trim() &&
    (adapter.id === 'weekday' || adapter.id === 'cutshort' || params.allowInteractiveSearchBox)
  ) {
    const inputLocator = page
      .locator(
        'input[placeholder*="role" i], input[placeholder*="job" i], input[placeholder*="search" i], input[placeholder*="skill" i], input[type="search"]',
      )
      .first();
    const hasSearchBox = await inputLocator.isVisible({ timeout: 2000 }).catch(() => false);
    if (hasSearchBox && (adapter.id === 'weekday' || adapter.id === 'cutshort')) {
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
    await page.locator(cardWaitSel).first().waitFor({ state: 'attached', timeout: 6500 }).catch(() => undefined);
  }
  await page.waitForTimeout(350).catch(() => undefined);

  const gate = await detectPortalGate(page);
  if (gate.kind === 'captcha') {
    const denied = isAccessDeniedGateReason(gate.reason);
    return {
      blocked: denied ? 'blocked' : 'captcha',
      message: denied
        ? `${adapter.name} blocked this browser (${gate.reason}). A hidden/server browser is often blocked by ${adapter.name}; open it locally in a visible browser or solve it once in the Agent tab.`
        : `CAPTCHA / verification appeared on ${adapter.name}. Open the Agent tab to solve it manually, then run the search again.`,
      jobs: [],
      droppedCount: 0,
    };
  }
  // LinkedIn public job search works signed out — only pause if LinkedIn actually blocks with authwall.
  if (gate.kind === 'login') {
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
            const candidate = card.querySelector(sel) as HTMLAnchorElement | null;
            if (candidate?.href) {
              link = candidate;
              break;
            }
          }
          const href = link?.href ?? '';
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
          title = title || link?.textContent?.replace(/\s+/g, ' ').trim() || '';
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
            if (container) {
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

  // Platform-specific cleanup (Hirist packs title + years + city into one line)
  const normalized: RawSearchJob[] = extractedRaw.map((job) => {
    if (adapter.id === 'hirist') {
      const split = splitHiristTitleMeta(job.title);
      return {
        ...job,
        title: split.title,
        location: job.location || split.location,
      };
    }
    return job;
  });

  const { kept, droppedCount } = scoreAndFilterJobResults(normalized, query, {
    platform: adapter.id,
    requireCompany: false, // keep valid links from fallback when board lacks company selector; filter menu links strictly
    minScore: query.trim() ? 1.5 : 0,
  });

  const finalJobs = kept.slice(0, maxResults);
  if (finalJobs.length > 0) {
    const dropNote = droppedCount > 0 ? ` (${droppedCount} unrelated or menu link(s) filtered out)` : '';
    return {
      blocked: null,
      message: `Found ${finalJobs.length} matching job(s) on ${adapter.name}${dropNote}.`,
      jobs: finalJobs,
      droppedCount,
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
  if (/no\s+(?:jobs?|results?|openings?|matches?)\s+(?:found|match|available)|0\s+(?:jobs?|results?)\s+found|we\s+couldn'?t\s+find\s+any\s+jobs/i.test(lowerBody)) {
    return {
      blocked: 'no_jobs',
      message: `No jobs matched "${query}"${location ? ` in ${location}` : ''} on ${adapter.name}.`,
      jobs: [],
      droppedCount,
    };
  }
  if (normalized.length > 0 && finalJobs.length === 0) {
    return {
      blocked: 'no_jobs',
      message: `${adapter.name} returned ${normalized.length} listing(s), but none matched "${query}" (${droppedCount} dropped as unrelated).`,
      jobs: [],
      droppedCount,
    };
  }
  return {
    blocked: 'site_changed',
    message: `No job listings were extracted from ${adapter.name}. The site may require signing in or its page layout changed.`,
    jobs: [],
    droppedCount,
  };
}
