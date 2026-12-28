import type { CandidateProfile } from '../types.js';
import { checkSalaryGuardrail } from './email-safety.service.js';
import { scoreRoleMatch } from './job-search.service.js';
import { computeJobMatchScore } from './match-score.service.js';

export type JobFitVerdict = 'fits' | 'not_sure' | 'does_not_fit';

export interface ExistingApplicationRef {
  jobUrl?: string;
  company?: string;
  title?: string;
}

export interface JobFitInput {
  profile: CandidateProfile;
  title: string;
  company?: string;
  location?: string;
  salary?: string;
  description?: string;
  jobUrl?: string;
  postedAt?: string | null;
  existingApplications?: ExistingApplicationRef[];
  maxJobAgeDays?: number;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
  minMatchScore?: number;
  /** Stored score override (e.g. from an email outreach row). `0` means unscored => `not_sure`. */
  scoreOverride?: number;
  now?: Date;
}

export interface JobFitResult {
  verdict: JobFitVerdict;
  reason: string;
  score: number;
  reasons: string[];
}

const INDIA_LOCATION_RE =
  /\b(?:india|pune|bengaluru|bangalore|mumbai|hyderabad|delhi|new\s+delhi|ncr|noida|gurugram|gurgaon|chennai|kolkata|jaipur|ahmedabad|indore|surat|kochi|cochin|chandigarh|mohali|trivandrum|thiruvananthapuram|coimbatore|nagpur|lucknow|bhopal|vadodara|visakhapatnam|bhubaneswar|maharashtra|karnataka|telangana|tamil\s+nadu|gujarat|rajasthan|haryana|kerala|uttar\s+pradesh|west\s+bengal|in\s*\(remote\))\b/i;

const GLOBAL_REMOTE_RE =
  /\b(?:anywhere|worldwide|global(?:ly)?|all\s+countries|work\s+from\s+anywhere|wfa|apac|asia|india\s+and|open\s+to\s+india|remote\s*[-–/(]\s*india|india\s*[-–/)]\s*remote)\b/i;

const REMOTE_RE = /\b(?:remote|wfh|work\s+from\s+home|distributed|telecommute|anywhere)\b/i;

const FOREIGN_ONLY_RE =
  /\b(?:us\s+only|u\.s\.\s*only|usa\s+only|united\s+states\s+only|must\s+(?:be\s+located|reside)\s+in\s+(?:the\s+)?(?:us|usa|united\s+states|uk|united\s+kingdom|eu|europe|canada|germany|australia)|us\s+residents?\s+only|eu\s+residents?\s+only|uk\s+residents?\s+only|north\s+america\s+only|emea\s+only|latam\s+only|canada\s+only|uk\s+only|eu\s+only|europe\s+only|germany\s+only|australia\s+only|us\s+citizens?\s+only|remote\s*[-–/(]\s*(?:us|usa|uk|eu|europe|emea|latam|canada|germany|north\s+america|australia)\b)/i;

const NON_INDIA_PLACE_RE =
  /\b(?:germany|hamburg|berlin|munich|frankfurt|ireland|dublin|uk|united\s+kingdom|london|manchester|edinburgh|usa|u\.s\.a\.?|united\s+states|new\s+york|san\s+francisco|seattle|austin|boston|chicago|los\s+angeles|denver|atlanta|miami|california|texas|canada|toronto|vancouver|montreal|australia|sydney|melbourne|brisbane|france|paris|netherlands|amsterdam|spain|madrid|barcelona|italy|milan|switzerland|zurich|sweden|stockholm|poland|warsaw|japan|tokyo|singapore|uae|dubai|abu\s+dhabi|mexico|brazil|sao\s+paulo|argentina|europe|emea|latam|north\s+america)\b/i;

const SENIOR_TITLE_RE =
  /\b(?:senior|sr\.?|lead|tech\s+lead|team\s+lead|staff|principal|architect|engineering\s+manager|head\s+of|director|vp|vice\s+president|chief|cto|founding\s+engineer|\bmanager\b)\b/i;

const STAFF_PLUS_TITLE_RE =
  /\b(?:staff|principal|head\s+of|director|vp|vice\s+president|chief|cto)\b/i;

const FRESHER_TITLE_RE = /\b(?:fresher|intern(?:ship)?|trainee|graduate|entry[-\s]?level|0\s*[-–]\s*1\s*(?:yr|year)s?)\b/i;

export function canonicalizeJobUrl(raw: string | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (/^(?:utm_|ref$|source$|fbclid$|gclid$)/i.test(key)) {
        u.searchParams.delete(key);
      }
    }
    return u.toString().replace(/\/+$/, '').toLowerCase();
  } catch {
    return s.replace(/\/+$/, '').toLowerCase();
  }
}

function normKey(raw: string | undefined): string {
  return (raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractMinRequiredYears(text: string): number | null {
  const s = (text || '').replace(/\s+/g, ' ');
  if (FRESHER_TITLE_RE.test(s) && /\b(?:0\s*(?:years?|yrs?)|freshers?\s+welcome|no\s+prior\s+experience)\b/i.test(s)) {
    return 0;
  }

  let found: number | null = null;
  const record = (n: number) => {
    if (!Number.isFinite(n) || n < 0 || n > 25) return;
    if (found === null || n > found) found = n;
  };

  // "3 to 6 years", "3-6 yrs", "2 - 4+ years"
  for (const m of s.matchAll(/\b(\d{1,2})\s*(?:[-–—]|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/gi)) {
    const lo = Number(m[1]);
    const hi = Number(m[2]);
    if (lo <= hi) record(lo);
  }
  // "5+ years", "minimum 4 years", "at least 3 yrs", "requires 6 years"
  for (const m of s.matchAll(
    /(?:(?:\bminimum|\bmin\.?|\bat\s+least|\brequires?(?:\s+at\s+least)?|\bwith)\s+(\d{1,2})\s*\+?\s*(?:years?|yrs?)|\b(\d{1,2})\s*\+\s*(?:years?|yrs?))/gi,
  )) {
    const val = Number(m[1] ?? m[2]);
    if (Number.isFinite(val)) record(val);
  }

  return found;
}

function inferCandidateCountry(profile: CandidateProfile): string {
  const explicit = (profile.country ?? '').trim().toLowerCase();
  if (explicit) return explicit;
  const locText = [profile.location ?? '', ...(profile.preferredLocations ?? [])].join(' ');
  if (INDIA_LOCATION_RE.test(locText)) return 'india';
  if (NON_INDIA_PLACE_RE.test(locText)) {
    const m = locText.match(NON_INDIA_PLACE_RE);
    return m ? m[0].toLowerCase() : '';
  }
  return '';
}

function checkPlaceFit(
  profile: CandidateProfile,
  location: string,
  description: string,
): { status: 'ok' | 'reject' | 'not_sure'; reason: string } {
  const locClean = (location ?? '').replace(/\s+/g, ' ').trim();
  const combined = `${locClean} ${description.slice(0, 600)}`;
  const country = inferCandidateCountry(profile);
  const isRemote = REMOTE_RE.test(locClean) || /\b(?:fully\s+remote|remote\s+role|work\s+from\s+home)\b/i.test(description.slice(0, 400));

  if (!locClean && !isRemote) {
    return { status: 'not_sure', reason: 'Location is not listed.' };
  }

  if (country === 'india') {
    if (FOREIGN_ONLY_RE.test(combined)) {
      return { status: 'reject', reason: `Restricted to another country (${locClean || 'non-India'}).` };
    }
    const mentionsIndia = INDIA_LOCATION_RE.test(locClean) || /\bopen\s+to\s+india\b|\bindia\s+residents?\b/i.test(description.slice(0, 600));
    if (mentionsIndia) {
      return { status: 'ok', reason: '' };
    }
    if (isRemote) {
      const mentionsGlobal = GLOBAL_REMOTE_RE.test(combined);
      if (mentionsGlobal && !FOREIGN_ONLY_RE.test(combined)) {
        return { status: 'ok', reason: '' };
      }
      if (NON_INDIA_PLACE_RE.test(locClean)) {
        return { status: 'reject', reason: `Located outside India (${locClean}).` };
      }
      return { status: 'not_sure', reason: 'Remote job does not state whether India is eligible.' };
    }
    if (NON_INDIA_PLACE_RE.test(locClean)) {
      return { status: 'reject', reason: `Located outside India (${locClean}).` };
    }
    return { status: 'not_sure', reason: `Could not confirm country eligibility for "${locClean}".` };
  }

  // Non-India / unspecified candidate country
  if (!country) return { status: 'ok', reason: '' };
  if (locClean.toLowerCase().includes(country) || (isRemote && GLOBAL_REMOTE_RE.test(combined))) {
    return { status: 'ok', reason: '' };
  }
  return { status: 'ok', reason: '' };
}

export function evaluateJobFit(input: JobFitInput): JobFitResult {
  const title = (input.title ?? '').replace(/\s+/g, ' ').trim();
  const company = (input.company ?? '').replace(/\s+/g, ' ').trim();
  const location = (input.location ?? '').replace(/\s+/g, ' ').trim();
  const salary = (input.salary ?? '').replace(/\s+/g, ' ').trim();
  const description = (input.description ?? '').trim();
  const nowMs = (input.now ?? new Date()).getTime();

  const match = computeJobMatchScore({
    profile: input.profile,
    role: title,
    company,
    location,
    snippet: `${salary} ${description}`,
  });
  const score = input.scoreOverride !== undefined ? input.scoreOverride : match.score;

  const targetRoles = Array.from(
    new Set(
      [...(input.profile.preferredRoles ?? []), input.profile.headline ?? '']
        .map((r) => r.trim())
        .filter(Boolean),
    ),
  );

  let notSureReason = '';

  // 1. Role check against ALL preferred roles + headline
  if (!title) {
    notSureReason = 'Job title is missing.';
  } else if (targetRoles.length === 0) {
    notSureReason = 'Add your target job titles on Profile so role fit can be checked.';
  } else {
    let bestRoleScore = -Infinity;
    for (const target of targetRoles) {
      const s = scoreRoleMatch(target, title, description);
      if (s > bestRoleScore) bestRoleScore = s;
    }
    if (bestRoleScore < 0) {
      return {
        verdict: 'does_not_fit',
        reason: `Different field from your target roles (${targetRoles.slice(0, 2).join(', ')}).`,
        score,
        reasons: match.reasons,
      };
    }
    if (bestRoleScore < 1.5) {
      return {
        verdict: 'does_not_fit',
        reason: `Title "${title}" does not match your target roles (${targetRoles.slice(0, 2).join(', ')}).`,
        score,
        reasons: match.reasons,
      };
    }
  }

  // 2. Experience level check (title seniority + explicit year range)
  const years = Number(input.profile.yearsExperience ?? 0) || 0;
  if (years < 3 && SENIOR_TITLE_RE.test(title)) {
    return {
      verdict: 'does_not_fit',
      reason: `Senior/lead/manager title "${title}" is above your experience (${years} yrs).`,
      score,
      reasons: match.reasons,
    };
  }
  if (years < 5 && STAFF_PLUS_TITLE_RE.test(title)) {
    return {
      verdict: 'does_not_fit',
      reason: `Staff/principal/director title "${title}" is above your experience (${years} yrs).`,
      score,
      reasons: match.reasons,
    };
  }
  const minReqYears = extractMinRequiredYears(`${title} ${description}`);
  if (minReqYears !== null && minReqYears > years) {
    return {
      verdict: 'does_not_fit',
      reason: `Requires ${minReqYears}+ years of experience; your profile has ${years}.`,
      score,
      reasons: match.reasons,
    };
  }

  // 3. Place (country + remote eligibility)
  const place = checkPlaceFit(input.profile, location, description);
  if (place.status === 'reject') {
    return {
      verdict: 'does_not_fit',
      reason: place.reason,
      score,
      reasons: match.reasons,
    };
  }
  if (place.status === 'not_sure' && !notSureReason) {
    notSureReason = place.reason;
  }

  // 4. Pay guardrail
  if ((input.minExpectedInrLpa ?? 0) > 0 || (input.minExpectedUsdAnnual ?? 0) > 0) {
    const salCheck = checkSalaryGuardrail({
      text: `${salary} ${description}`,
      minExpectedInrLpa: input.minExpectedInrLpa,
      minExpectedUsdAnnual: input.minExpectedUsdAnnual,
    });
    if (!salCheck.allowed) {
      return {
        verdict: 'does_not_fit',
        reason: salCheck.reason,
        score,
        reasons: match.reasons,
      };
    }
  }

  // 5. Age guardrail
  const maxAgeDays = input.maxJobAgeDays ?? 30;
  if (maxAgeDays > 0 && input.postedAt) {
    const postedMs = new Date(input.postedAt).getTime();
    if (!Number.isNaN(postedMs) && nowMs - postedMs > maxAgeDays * 86_400_000) {
      const ageDays = Math.floor((nowMs - postedMs) / 86_400_000);
      return {
        verdict: 'does_not_fit',
        reason: `Posted ${ageDays} days ago (limit is ${maxAgeDays} days).`,
        score,
        reasons: match.reasons,
      };
    }
  }

  // 6. Already applied check (canonical URL or same company + title)
  if (input.existingApplications && input.existingApplications.length > 0) {
    const urlKey = canonicalizeJobUrl(input.jobUrl);
    const compKey = normKey(company);
    const titleKey = normKey(title);
    for (const prev of input.existingApplications) {
      const prevUrl = canonicalizeJobUrl(prev.jobUrl);
      if (urlKey && prevUrl && urlKey === prevUrl) {
        return {
          verdict: 'does_not_fit',
          reason: 'Already applied to this job link.',
          score,
          reasons: match.reasons,
        };
      }
      if (compKey && titleKey && normKey(prev.company) === compKey && normKey(prev.title) === titleKey) {
        return {
          verdict: 'does_not_fit',
          reason: `Already applied to ${company} — ${title}.`,
          score,
          reasons: match.reasons,
        };
      }
    }
  }

  // 7. Score check (blank profile or unscored => not_sure; below minMatchScore => does_not_fit)
  const hasProfileSkills = (input.profile.skills ?? []).some((s) => s.trim().length > 0);
  if (targetRoles.length === 0 && !hasProfileSkills) {
    return {
      verdict: 'not_sure',
      reason: notSureReason || 'Add your target job titles and skills on Profile so match fit can be checked.',
      score: 0,
      reasons: match.reasons,
    };
  }
  if (score <= 0) {
    return {
      verdict: 'not_sure',
      reason: notSureReason || 'No match score yet — please review before sending.',
      score: 0,
      reasons: match.reasons,
    };
  }
  const minScore = input.minMatchScore ?? 0;
  if (minScore > 0 && score < minScore) {
    return {
      verdict: 'does_not_fit',
      reason: `Match score ${score}% is below your minimum (${minScore}%).`,
      score,
      reasons: match.reasons,
    };
  }

  if (notSureReason) {
    return {
      verdict: 'not_sure',
      reason: notSureReason,
      score,
      reasons: match.reasons,
    };
  }

  return {
    verdict: 'fits',
    reason: match.reasons.join(' · ') || 'Fits your profile.',
    score,
    reasons: match.reasons,
  };
}
