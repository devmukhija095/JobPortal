import type { CandidateProfile, JobOpening, PlatformName } from '../types.js';
import {
  extractEmailsFromText,
  inferCompanyFromEmail,
  inferCompanyFromText,
  inferLocationFromText,
  inferRoleFromText,
  type ExtractedOutreachLead,
} from './email-outreach.service.js';
import { checkSalaryGuardrail } from './email-safety.service.js';
import { evaluateJobFit, type ExistingApplicationRef, type JobFitVerdict } from './job-fit.service.js';
import { scoreRoleMatch } from './job-search.service.js';
import { computeJobMatchScore } from './match-score.service.js';

export type FetchLike = typeof fetch;

const BLOCKED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.azure.internal',
]);

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (!host || BLOCKED_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^127\./.test(host)) {
      return false;
    }
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
    if (host.startsWith('[') && (host.includes('::1') || /^\[f[cd]/i.test(host))) return false;
    return true;
  } catch {
    return false;
  }
}

export async function safeFetchPublicUrlWithFinalUrl(
  rawUrl: string,
  init: RequestInit = {},
  options: { fetchFn?: FetchLike; timeoutMs?: number; maxRedirects?: number } = {},
): Promise<{ response: Response; finalUrl: string }> {
  const fetchFn = options.fetchFn ?? fetch;
  const maxRedirects = Math.max(0, Math.min(6, options.maxRedirects ?? 5));
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafePublicHttpUrl(currentUrl)) {
      throw new Error(`Blocked unsafe URL destination: ${currentUrl}`);
    }
    const res = await fetchFn(currentUrl, {
      ...init,
      redirect: 'manual',
      signal: options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : init.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return { response: res, finalUrl: currentUrl };
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isSafePublicHttpUrl(nextUrl)) {
        throw new Error(`Blocked unsafe redirect destination: ${nextUrl}`);
      }
      currentUrl = nextUrl;
      continue;
    }
    return { response: res, finalUrl: currentUrl };
  }
  throw new Error('Too many redirects.');
}

export async function safeFetchPublicUrl(
  rawUrl: string,
  init: RequestInit = {},
  options: { fetchFn?: FetchLike; timeoutMs?: number; maxRedirects?: number } = {},
): Promise<Response> {
  const { response } = await safeFetchPublicUrlWithFinalUrl(rawUrl, init, options);
  return response;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&#x2F;|&#47;/gi, '/')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface DiscoveredJobItem {
  platform: PlatformName;
  sourceName: 'greenhouse' | 'lever' | 'ashby' | 'hn_hiring' | 'arbeitnow' | 'remotive' | 'remoteok' | 'job_alert_email';
  title: string;
  company: string;
  location: string;
  salary: string;
  jobUrl: string;
  description: string;
  emails: string[];
  postedAt: string | null;
  matchScore: number;
  matchReasons: string[];
  fitVerdict?: JobFitVerdict;
  fitReason?: string;
}

export interface AtsTargetBoard {
  provider: 'greenhouse' | 'lever' | 'ashby';
  slug: string;
}

export function parseAtsTargetInput(raw: string): AtsTargetBoard | null {
  const s = raw.trim();
  if (!s) return null;

  // Support "greenhouse:stripe", "lever:netflix", "ashby:linear", or full board URLs
  const prefixMatch = s.match(/^(greenhouse|lever|ashby)\s*:\s*([a-z0-9._-]+)$/i);
  if (prefixMatch?.[1] && prefixMatch[2]) {
    return {
      provider: prefixMatch[1].toLowerCase() as AtsTargetBoard['provider'],
      slug: prefixMatch[2].toLowerCase(),
    };
  }

  try {
    const u = new URL(s);
    const parts = u.pathname.split('/').filter(Boolean);
    const host = u.hostname.toLowerCase();
    if (host.includes('greenhouse.io') && parts[0]) {
      return { provider: 'greenhouse', slug: parts[0].toLowerCase() };
    }
    if (host.includes('lever.co') && parts[0]) {
      return { provider: 'lever', slug: parts[0].toLowerCase() };
    }
    if (host.includes('ashbyhq.com') && parts[0]) {
      return { provider: 'ashby', slug: parts[0].toLowerCase() };
    }
  } catch {
    // ignore non-URL
  }
  return null;
}

function scoreAndBuildJob(
  base: Omit<DiscoveredJobItem, 'matchScore' | 'matchReasons' | 'fitVerdict' | 'fitReason'>,
  profile: CandidateProfile,
  options: {
    maxJobAgeDays?: number;
    minExpectedInrLpa?: number;
    minExpectedUsdAnnual?: number;
    minMatchScore?: number;
    existingApplications?: ExistingApplicationRef[];
    now?: Date;
    enforceRoleMatch?: boolean;
  } = {},
): DiscoveredJobItem | null {
  const fit = evaluateJobFit({
    profile,
    title: base.title,
    company: base.company,
    location: base.location,
    salary: base.salary,
    description: base.description,
    jobUrl: base.jobUrl,
    postedAt: base.postedAt,
    existingApplications: options.existingApplications,
    maxJobAgeDays: options.maxJobAgeDays,
    minExpectedInrLpa: options.minExpectedInrLpa,
    minExpectedUsdAnnual: options.minExpectedUsdAnnual,
    minMatchScore: options.minMatchScore,
    now: options.now,
  });
  if (fit.verdict === 'does_not_fit') {
    return null;
  }
  const salCheck = checkSalaryGuardrail({
    text: `${base.salary} ${base.description}`,
    minExpectedInrLpa: options.minExpectedInrLpa,
    minExpectedUsdAnnual: options.minExpectedUsdAnnual,
  });
  return {
    ...base,
    description: base.description.slice(0, 1500),
    salary: base.salary || salCheck.salary?.raw || '',
    matchScore: fit.score,
    matchReasons: fit.reasons,
    fitVerdict: fit.verdict,
    fitReason: fit.reason,
  };
}

// ---- Public ATS Crawlers (CAPTCHA-free, no cookies!) ----

export async function resolveAtsTargetByCompanyOrUrl(
  raw: string,
  options: { fetchFn?: FetchLike; timeoutMs?: number } = {},
): Promise<AtsTargetBoard | null> {
  const direct = parseAtsTargetInput(raw);
  if (direct) return direct;

  const trimmed = raw.trim();
  if (!trimmed) return null;

  const slugCandidates: string[] = [];
  const pushSlug = (candidate: string) => {
    const clean = candidate.trim().toLowerCase().replace(/^-+|-+$/g, '');
    if (clean && clean.length >= 2 && clean.length <= 80 && /^[a-z0-9][a-z0-9._-]*$/.test(clean)) {
      if (!slugCandidates.includes(clean)) slugCandidates.push(clean);
    }
  };

  if (/^https?:\/\//i.test(trimmed) || /^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(trimmed)) {
    try {
      const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      const host = u.hostname.toLowerCase().replace(/^(?:www|careers|jobs|apply|join)\./, '');
      const firstLabel = host.split('.')[0] ?? '';
      pushSlug(firstLabel);
      const pathPart = u.pathname.split('/').filter(Boolean)[0] ?? '';
      if (pathPart && !/^(?:careers|jobs|openings|en|en-us|about|company|teams|join|work-with-us)$/i.test(pathPart)) {
        pushSlug(pathPart);
      }
    } catch {
      return null;
    }
  } else {
    const hyphenated = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const compact = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '');
    pushSlug(compact);
    pushSlug(hyphenated);
  }

  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8_000;

  for (const slug of slugCandidates) {
    const probes: Array<{
      provider: AtsTargetBoard['provider'];
      url: string;
      valid: (data: unknown) => boolean;
    }> = [
      {
        provider: 'greenhouse',
        url: `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`,
        valid: (data) => Boolean(data && typeof data === 'object' && Array.isArray((data as { jobs?: unknown }).jobs)),
      },
      {
        provider: 'lever',
        url: `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
        valid: (data) => Array.isArray(data),
      },
      {
        provider: 'ashby',
        url: `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`,
        valid: (data) => Boolean(data && typeof data === 'object' && Array.isArray((data as { jobs?: unknown }).jobs)),
      },
    ];
    for (const probe of probes) {
      try {
        const res = await fetchFn(probe.url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) continue;
        const json = await res.json();
        if (probe.valid(json)) {
          return { provider: probe.provider, slug };
        }
      } catch {
        // try next provider/slug
      }
    }
  }

  return null;
}

export async function crawlPublicAtsBoards(params: {
  targets: string[];
  profile: CandidateProfile;
  excludeEmails?: string[];
  maxJobAgeDays?: number;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
  minMatchScore?: number;
  existingApplications?: ExistingApplicationRef[];
  limitPerBoard?: number;
  fetchFn?: FetchLike;
}): Promise<{ jobs: DiscoveredJobItem[]; errors: string[] }> {
  const fetchFn = params.fetchFn ?? fetch;
  const jobs: DiscoveredJobItem[] = [];
  const errors: string[] = [];
  const limit = Math.max(1, Math.min(50, params.limitPerBoard ?? 20));

  for (const rawTarget of params.targets.slice(0, 20)) {
    const board =
      parseAtsTargetInput(rawTarget) ??
      (await resolveAtsTargetByCompanyOrUrl(rawTarget, { fetchFn }));
    if (!board) {
      errors.push(
        `Could not find a public Greenhouse, Lever, or Ashby board for "${rawTarget}".`,
      );
      continue;
    }

    const boardJobs: DiscoveredJobItem[] = [];
    try {
      if (board.provider === 'greenhouse') {
        const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.slug)}/jobs?content=true`;
        const res = await fetchFn(url, { signal: AbortSignal.timeout(25_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          jobs?: Array<{
            title?: string;
            location?: { name?: string };
            absolute_url?: string;
            content?: string;
            updated_at?: string;
          }>;
        };
        for (const item of data.jobs ?? []) {
          const title = String(item.title ?? '').trim();
          const jobUrl = String(item.absolute_url ?? '').trim();
          if (!title || !jobUrl) continue;
          const desc = stripHtml(stripHtml(String(item.content ?? ''))).slice(0, 12_000);
          const emails = extractEmailsFromText(desc, { excludeEmails: params.excludeEmails });
          const built = scoreAndBuildJob(
            {
              platform: 'company_ats',
              sourceName: 'greenhouse',
              title,
              company: board.slug,
              location: String(item.location?.name ?? '').trim(),
              salary: '',
              jobUrl,
              description: desc,
              emails,
              postedAt: item.updated_at ? new Date(item.updated_at).toISOString() : null,
            },
            params.profile,
            params,
          );
          if (built) boardJobs.push(built);
        }
      } else if (board.provider === 'lever') {
        const url = `https://api.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`;
        const res = await fetchFn(url, { signal: AbortSignal.timeout(25_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as Array<{
          text?: string;
          hostedUrl?: string;
          descriptionPlain?: string;
          categories?: { location?: string };
          salaryRange?: { min?: number; max?: number; currency?: string };
          createdAt?: number;
        }>;
        for (const item of Array.isArray(data) ? data : []) {
          const title = String(item.text ?? '').trim();
          const jobUrl = String(item.hostedUrl ?? '').trim();
          if (!title || !jobUrl) continue;
          const desc = String(item.descriptionPlain ?? '').slice(0, 12_000);
          const emails = extractEmailsFromText(desc, { excludeEmails: params.excludeEmails });
          const sal =
            item.salaryRange?.min || item.salaryRange?.max
              ? `${item.salaryRange.currency ?? ''} ${item.salaryRange.min ?? ''}-${item.salaryRange.max ?? ''}`.trim()
              : '';
          const built = scoreAndBuildJob(
            {
              platform: 'company_ats',
              sourceName: 'lever',
              title,
              company: board.slug,
              location: String(item.categories?.location ?? '').trim(),
              salary: sal,
              jobUrl,
              description: desc,
              emails,
              postedAt: item.createdAt ? new Date(item.createdAt).toISOString() : null,
            },
            params.profile,
            params,
          );
          if (built) boardJobs.push(built);
        }
      } else if (board.provider === 'ashby') {
        const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.slug)}`;
        const res = await fetchFn(url, { signal: AbortSignal.timeout(25_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          jobs?: Array<{
            title?: string;
            location?: string;
            jobUrl?: string;
            descriptionPlain?: string;
            publishedAt?: string;
          }>;
        };
        for (const item of data.jobs ?? []) {
          const title = String(item.title ?? '').trim();
          const jobUrl = String(item.jobUrl ?? '').trim();
          if (!title || !jobUrl) continue;
          const desc = String(item.descriptionPlain ?? '').slice(0, 12_000);
          const emails = extractEmailsFromText(desc, { excludeEmails: params.excludeEmails });
          const built = scoreAndBuildJob(
            {
              platform: 'company_ats',
              sourceName: 'ashby',
              title,
              company: board.slug,
              location: String(item.location ?? '').trim(),
              salary: '',
              jobUrl,
              description: desc,
              emails,
              postedAt: item.publishedAt ? new Date(item.publishedAt).toISOString() : null,
            },
            params.profile,
            params,
          );
          if (built) boardJobs.push(built);
        }
      }
      jobs.push(...boardJobs.sort((a, b) => b.matchScore - a.matchScore).slice(0, limit));
    } catch (err) {
      errors.push(`${board.provider}:${board.slug} — ${err instanceof Error ? err.message : 'fetch failed'}`);
    }
  }

  return { jobs: jobs.sort((a, b) => b.matchScore - a.matchScore), errors };
}

// ---- Free Public Job Feeds (HN Who is Hiring, Arbeitnow, Remotive, RemoteOK) ----

export async function fetchPublicJobFeeds(params: {
  feeds?: Array<'hn_hiring' | 'arbeitnow' | 'remotive' | 'remoteok'>;
  profile: CandidateProfile;
  excludeEmails?: string[];
  maxPerFeed?: number;
  maxJobAgeDays?: number;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
  minMatchScore?: number;
  existingApplications?: ExistingApplicationRef[];
  fetchFn?: FetchLike;
}): Promise<{ jobs: DiscoveredJobItem[]; emailLeads: ExtractedOutreachLead[]; errors: string[] }> {
  const fetchFn = params.fetchFn ?? fetch;
  const feeds = params.feeds ?? ['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'];
  const maxPerFeed = Math.max(1, Math.min(40, params.maxPerFeed ?? 20));
  const jobs: DiscoveredJobItem[] = [];
  const emailLeads: ExtractedOutreachLead[] = [];
  const seenEmails = new Set<string>();
  const errors: string[] = [];

  const pushEmails = (job: DiscoveredJobItem) => {
    for (const email of job.emails) {
      if (seenEmails.has(email)) continue;
      seenEmails.add(email);
      emailLeads.push({
        recipientEmail: email,
        recipientName: '',
        company: job.company || inferCompanyFromEmail(email),
        role: job.title,
        location: job.location,
        contactPhone: '',
        sourceUrl: job.jobUrl,
        sourceSnippet: job.description.slice(0, 900),
        sourceType: 'page_scan',
        platform: 'company_ats',
      });
    }
  };

  for (const feed of feeds) {
    try {
      if (feed === 'hn_hiring') {
        const searchRes = await fetchFn(
          'https://hn.algolia.com/api/v1/search_by_date?query=%22Ask%20HN%3A%20Who%20is%20hiring%22&tags=story&hitsPerPage=3',
          { signal: AbortSignal.timeout(10_000) },
        );
        if (!searchRes.ok) throw new Error(`HN story HTTP ${searchRes.status}`);
        const searchJson = (await searchRes.json()) as {
          hits?: Array<{ objectID?: string; title?: string }>;
        };
        const thread = (searchJson.hits ?? []).find((h) => /who is hiring/i.test(h.title ?? ''));
        if (!thread?.objectID) continue;

        const itemRes = await fetchFn(
          `https://hn.algolia.com/api/v1/items/${encodeURIComponent(thread.objectID)}`,
          { signal: AbortSignal.timeout(25_000) },
        );
        if (!itemRes.ok) throw new Error(`HN thread HTTP ${itemRes.status}`);
        const threadJson = (await itemRes.json()) as {
          children?: Array<{ id?: number; text?: string; created_at?: string }>;
        };
        for (const comment of threadJson.children ?? []) {
          if (jobs.length >= maxPerFeed) break;
          const clean = stripHtml(String(comment.text ?? ''));
          if (clean.length < 40) continue;
          const headerLine = clean.split('|').slice(0, 3);
          const company = (headerLine[0] ?? '').trim().slice(0, 80);
          const role = (headerLine[1] ?? inferRoleFromText(clean)).trim().slice(0, 120);
          const location = (headerLine[2] ?? inferLocationFromText(clean)).trim().slice(0, 80);
          const emails = extractEmailsFromText(clean, { excludeEmails: params.excludeEmails });
          const built = scoreAndBuildJob(
            {
              platform: 'company_ats',
              sourceName: 'hn_hiring',
              title: role || 'Software Engineer',
              company: company || inferCompanyFromText(clean, emails[0] ?? ''),
              location,
              salary: '',
              jobUrl: `https://news.ycombinator.com/item?id=${comment.id ?? thread.objectID}`,
              description: clean.slice(0, 12_000),
              emails,
              postedAt: comment.created_at ? new Date(comment.created_at).toISOString() : null,
            },
            params.profile,
            { ...params, maxJobAgeDays: params.maxJobAgeDays ?? 45, enforceRoleMatch: true },
          );
          if (built) {
            jobs.push(built);
            pushEmails(built);
          }
        }
      } else if (feed === 'arbeitnow') {
        const res = await fetchFn('https://www.arbeitnow.com/api/job-board-api', {
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as {
          data?: Array<{
            title?: string;
            company_name?: string;
            location?: string;
            remote?: boolean;
            url?: string;
            description?: string;
            created_at?: number;
          }>;
        };
        let added = 0;
        for (const item of (json.data ?? [])) {
          if (added >= maxPerFeed) break;
          const desc = stripHtml(String(item.description ?? '')).slice(0, 12_000);
          const built = scoreAndBuildJob(
            {
              platform: 'company_ats',
              sourceName: 'arbeitnow',
              title: String(item.title ?? '').trim(),
              company: String(item.company_name ?? '').trim(),
              location: item.remote ? `Remote · ${item.location ?? ''}`.trim() : String(item.location ?? '').trim(),
              salary: '',
              jobUrl: String(item.url ?? '').trim(),
              description: desc,
              emails: extractEmailsFromText(desc, { excludeEmails: params.excludeEmails }),
              postedAt: item.created_at ? new Date(item.created_at * 1000).toISOString() : null,
            },
            params.profile,
            { ...params, enforceRoleMatch: true },
          );
          if (built && built.title && built.jobUrl) {
            added += 1;
            jobs.push(built);
            pushEmails(built);
          }
        }
      } else if (feed === 'remotive') {
        const q = params.profile.preferredRoles[0] || params.profile.skills[0] || 'software';
        const res = await fetchFn(
          `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q)}&limit=${maxPerFeed}`,
          { signal: AbortSignal.timeout(10_000) },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as {
          jobs?: Array<{
            title?: string;
            company_name?: string;
            candidate_required_location?: string;
            salary?: string;
            url?: string;
            description?: string;
            publication_date?: string;
          }>;
        };
        let added = 0;
        for (const item of (json.jobs ?? [])) {
          if (added >= maxPerFeed) break;
          const desc = stripHtml(String(item.description ?? '')).slice(0, 12_000);
          const built = scoreAndBuildJob(
            {
              platform: 'company_ats',
              sourceName: 'remotive',
              title: String(item.title ?? '').trim(),
              company: String(item.company_name ?? '').trim(),
              location: `Remote (${item.candidate_required_location || 'Global'})`,
              salary: String(item.salary ?? '').trim(),
              jobUrl: String(item.url ?? '').trim(),
              description: desc,
              emails: extractEmailsFromText(desc, { excludeEmails: params.excludeEmails }),
              postedAt: item.publication_date ? new Date(item.publication_date).toISOString() : null,
            },
            params.profile,
            { ...params, enforceRoleMatch: true },
          );
          if (built && built.title && built.jobUrl) {
            added += 1;
            jobs.push(built);
            pushEmails(built);
          }
        }
      } else if (feed === 'remoteok') {
        const res = await fetchFn('https://remoteok.com/api', {
          headers: { 'User-Agent': 'ApplyPilot/1.0' },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as Array<{
          position?: string;
          company?: string;
          location?: string;
          salary_min?: number;
          salary_max?: number;
          url?: string;
          description?: string;
          date?: string;
        }>;
        let added = 0;
        for (const item of (Array.isArray(json) ? json : []).slice(1)) {
          if (added >= maxPerFeed) break;
          const desc = stripHtml(String(item.description ?? '')).slice(0, 12_000);
          const sal =
            item.salary_min || item.salary_max
              ? `$${item.salary_min ?? ''}-$${item.salary_max ?? ''}`
              : '';
          const built = scoreAndBuildJob(
            {
              platform: 'company_ats',
              sourceName: 'remoteok',
              title: String(item.position ?? '').trim(),
              company: String(item.company ?? '').trim(),
              location: item.location ? `Remote (${item.location})` : 'Remote',
              salary: sal,
              jobUrl: String(item.url ?? '').trim(),
              description: desc,
              emails: extractEmailsFromText(desc, { excludeEmails: params.excludeEmails }),
              postedAt: item.date ? new Date(item.date).toISOString() : null,
            },
            params.profile,
            { ...params, enforceRoleMatch: true },
          );
          if (built && built.title && built.jobUrl) {
            added += 1;
            jobs.push(built);
            pushEmails(built);
          }
        }
      }
    } catch (err) {
      errors.push(`${feed}: ${err instanceof Error ? err.message : 'feed failed'}`);
    }
  }

  return {
    jobs: jobs.sort((a, b) => b.matchScore - a.matchScore),
    emailLeads,
    errors,
  };
}

// ---- Company Domain -> Public Hiring Email Finder (SSRF-safe) ----

export async function findCompanyPublicHiringEmails(params: {
  domainOrUrl: string;
  excludeEmails?: string[];
  fetchFn?: FetchLike;
}): Promise<{ domain: string; emails: string[]; checkedUrls: string[]; note?: string }> {
  const raw = params.domainOrUrl.trim();
  const baseUrl = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (!isSafePublicHttpUrl(baseUrl)) {
    return { domain: '', emails: [], checkedUrls: [] };
  }
  const parsed = new URL(baseUrl);
  const origin = parsed.origin;
  const domain = parsed.hostname.replace(/^www\./, '');
  const paths = ['/careers', '/jobs', '/contact', '/about', '/'];
  const fetchFn = params.fetchFn ?? fetch;

  const found = new Set<string>();
  const checkedUrls: string[] = [];

  for (const p of paths) {
    const target = `${origin}${p}`;
    checkedUrls.push(target);
    try {
      const res = await safeFetchPublicUrl(
        target,
        { headers: { 'User-Agent': 'ApplyPilot/1.0' } },
        { fetchFn, timeoutMs: 6_000, maxRedirects: 3 },
      );
      if (!res.ok) continue;
      const html = (await res.text()).slice(0, 120_000);
      const mailtos = Array.from(html.matchAll(/href=["'](mailto:[^"']+)["']/gi)).map((m) => m[1]!);
      const text = stripHtml(html);
      for (const email of extractEmailsFromText(text, {
        mailtoLinks: mailtos,
        excludeEmails: params.excludeEmails,
      })) {
        found.add(email);
      }
      if (found.size >= 5) break;
    } catch {
      // ignore unreachable sub-path
    }
  }

  // Sort preferred hiring prefixes first
  const priority = /^(careers|jobs|hr|talent|hiring|recruit|recruiting|people|founders?)@/i;
  const emails = Array.from(found).sort((a, b) => Number(priority.test(b)) - Number(priority.test(a)));
  return emails.length === 0
    ? { domain, emails, checkedUrls, note: 'Most large companies do not show one.' }
    : { domain, emails, checkedUrls };
}

// ---- Ghost-Job & Dead-Link Filter ----

const CLOSED_MARKERS_RE =
  /\b(no longer accepting applications|job is no longer available|this position has been filled|job closed|listing has expired|page not found|404 not found|posting has been removed)\b/i;

const GENERIC_CAREERS_ROOT_RE =
  /^\/(?:(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:jobs|careers|openings|positions|opportunities|join-us|work-with-us)(?:\/(?:search|jobs|all|all-jobs|results|openings|open-positions|open-roles|positions|listing))?)?\/?$/i;

function isGenericCareersRootRedirect(originalUrl: string, finalUrl: string): boolean {
  try {
    const orig = new URL(originalUrl);
    const fin = new URL(finalUrl);
    if (orig.pathname === fin.pathname && orig.search === fin.search) return false;
    const origLooksSpecific =
      orig.pathname.split('/').filter(Boolean).length >= 2 ||
      /\d{3,}|\/(?:job|posting|listing|viewjob|positions?)\//i.test(`${orig.pathname}${orig.search}`);
    return origLooksSpecific && GENERIC_CAREERS_ROOT_RE.test(fin.pathname);
  } catch {
    return false;
  }
}

export async function checkJobLinkHealth(params: {
  url: string;
  fetchFn?: FetchLike;
}): Promise<{ alive: boolean; uncertain?: boolean; status: number; reason: string }> {
  if (!isSafePublicHttpUrl(params.url)) {
    return { alive: false, status: 0, reason: 'Invalid or blocked URL.' };
  }
  const fetchFn = params.fetchFn ?? fetch;
  try {
    const { response: res, finalUrl } = await safeFetchPublicUrlWithFinalUrl(
      params.url,
      { headers: { 'User-Agent': 'ApplyPilot/1.0' } },
      { fetchFn, timeoutMs: 6_000, maxRedirects: 5 },
    );
    if (isGenericCareersRootRedirect(params.url, finalUrl)) {
      return {
        alive: false,
        status: res.status,
        reason: `Redirected to general careers page (${finalUrl}) — job posting is likely closed.`,
      };
    }
    if (res.status === 404 || res.status === 410) {
      return { alive: false, status: res.status, reason: `Job posting removed (HTTP ${res.status}).` };
    }
    if (res.ok) {
      const snippet = stripHtml((await res.text()).slice(0, 60_000));
      const closed = snippet.match(CLOSED_MARKERS_RE);
      if (closed) {
        return { alive: false, status: res.status, reason: `Closed posting detected ("${closed[0]}").` };
      }
    }
    if (!res.ok) {
      return {
        alive: false,
        uncertain: true,
        status: res.status,
        reason: `Not sure if link is live: the site answered with HTTP ${res.status}.`,
      };
    }
    return { alive: true, status: res.status, reason: 'OK' };
  } catch (err) {
    return {
      alive: false,
      uncertain: true,
      status: 0,
      reason: `Not sure if link is live: ${err instanceof Error ? err.message.slice(0, 80) : 'timeout'}`,
    };
  }
}

// ---- Job-Alert Email Inbox Parser (zero cookies/CAPTCHAs!) ----

const JOB_ALERT_SENDER_RE =
  /(linkedin|naukri|indeed|wellfound|angel\.co|instahyre|cutshort|glassdoor|foundit|internshala|hirist|weekday|workatastartup|greenhouse|lever|ashby)/i;
const JOB_ALERT_URL_RE =
  /https?:\/\/(?:www\.)?(?:linkedin\.com\/(?:comm\/)?jobs\/view\/\d+[^\s"'<>]*|naukri\.com\/job-listings-[^\s"'<>]+|in\.indeed\.com\/viewjob\?[^\s"'<>]+|wellfound\.com\/jobs\/[^\s"'<>]+|instahyre\.com\/job-[^\s"'<>]+|cutshort\.io\/job\/[^\s"'<>]+|boards\.greenhouse\.io\/[^\s"'<>]+\/jobs\/\d+[^\s"'<>]*|jobs\.lever\.co\/[^\s"'<>]+|jobs\.ashbyhq\.com\/[^\s"'<>]+)/gi;

/**
 * Alert emails list each job as a few lines (title, company, place) followed by its link.
 * Without this, every link in the email would get the title of the first job.
 */
function readAlertRows(text: string): Map<string, { title: string; company: string; location: string }> {
  const rows = new Map<string, { title: string; company: string; location: string }>();
  let block: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const urls = Array.from(line.matchAll(JOB_ALERT_URL_RE)).map((m) => m[0].replace(/[),.;]+$/, ''));
    if (urls.length === 0) {
      if (!line || /^[-=_*\s]{5,}$/.test(line)) block = [];
      else if (!/https?:\/\//i.test(line)) block.push(line);
      continue;
    }
    const [title, company, location] = block.map((l) => l.replace(/\s*[·|]\s*$/, ''));
    if (title && company && title.length <= 120 && company.length <= 100) {
      for (const url of urls) rows.set(url, { title, company, location: (location ?? '').slice(0, 100) });
    }
    block = [];
  }
  return rows;
}

export function parseJobAlertEmails(params: {
  messages: Array<{ from: string; subject: string; textPreview: string; date: Date }>;
  profile: CandidateProfile;
  excludeEmails?: string[];
  maxJobAgeDays?: number;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
  minMatchScore?: number;
  existingApplications?: ExistingApplicationRef[];
}): { jobs: DiscoveredJobItem[]; directEmails: ExtractedOutreachLead[] } {
  const seenUrls = new Set<string>();
  const jobs: DiscoveredJobItem[] = [];
  const directEmails: ExtractedOutreachLead[] = [];
  const seenEmails = new Set<string>();

  for (const msg of params.messages) {
    const looksLikeAlert =
      JOB_ALERT_SENDER_RE.test(msg.from) ||
      /\b(job alert|new jobs?|matching jobs?|hiring for|recommended jobs?)\b/i.test(msg.subject);
    if (!looksLikeAlert) continue;

    const combined = `${msg.subject}\n${msg.textPreview}`;
    const urls = Array.from(combined.matchAll(JOB_ALERT_URL_RE)).map((m) =>
      m[0].replace(/[),.;]+$/, ''),
    );
    const extractedEmails = extractEmailsFromText(combined, {
      excludeEmails: params.excludeEmails,
    });

    for (const email of extractedEmails) {
      if (JOB_ALERT_SENDER_RE.test(email)) continue;
      if (seenEmails.has(email)) continue;
      seenEmails.add(email);
      directEmails.push({
        recipientEmail: email,
        recipientName: '',
        company: inferCompanyFromEmail(email),
        role: inferRoleFromText(combined),
        location: inferLocationFromText(combined),
        contactPhone: '',
        sourceUrl: urls[0] ?? '',
        sourceSnippet: msg.textPreview.slice(0, 700),
        sourceType: 'page_scan',
        platform: msg.from.includes('linkedin')
          ? 'linkedin'
          : msg.from.includes('naukri')
            ? 'naukri'
            : msg.from.includes('indeed')
              ? 'indeed'
              : 'company_ats',
      });
    }

    const named = readAlertRows(msg.textPreview);
    for (const url of urls) {
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);
      const platform: PlatformName = url.includes('linkedin')
        ? 'linkedin'
        : url.includes('naukri')
          ? 'naukri'
          : url.includes('indeed')
            ? 'indeed'
            : url.includes('wellfound')
              ? 'wellfound'
              : url.includes('instahyre')
                ? 'instahyre'
                : url.includes('cutshort')
                  ? 'cutshort'
                  : 'company_ats';
      const row = named.get(url);
      const title =
        row?.title || inferRoleFromText(combined) || msg.subject.replace(/^job alert:\s*/i, '').slice(0, 100);
      const company = row ? row.company : inferCompanyFromText(combined, '');
      const built = scoreAndBuildJob(
        {
          platform,
          sourceName: 'job_alert_email',
          title: title || 'New Job Opening',
          company,
          location: row ? row.location : inferLocationFromText(combined),
          salary: '',
          jobUrl: url,
          description: row ? '' : msg.textPreview.slice(0, 900),
          emails: [],
          postedAt: Number.isNaN(msg.date.getTime()) ? null : msg.date.toISOString(),
        },
        params.profile,
        {
          maxJobAgeDays: params.maxJobAgeDays,
          minExpectedInrLpa: params.minExpectedInrLpa,
          minExpectedUsdAnnual: params.minExpectedUsdAnnual,
          minMatchScore: params.minMatchScore,
          existingApplications: params.existingApplications,
        },
      );
      if (!built) continue;
      if (!row && urls.length > 1) {
        built.fitVerdict = 'not_sure';
        built.fitReason = 'The alert email does not say which job this link is. Open it to see.';
      }
      jobs.push(built);
    }
  }

  return { jobs: jobs.sort((a, b) => b.matchScore - a.matchScore), directEmails };
}

export function existingJobUrlsSet(existingJobs: JobOpening[]): Set<string> {
  return new Set(existingJobs.map((j) => j.jobUrl.trim().toLowerCase()).filter(Boolean));
}
