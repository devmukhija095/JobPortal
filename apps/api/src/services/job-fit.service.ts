import type { CandidateProfile } from '../types.js';
import { checkSalaryGuardrail } from './email-safety.service.js';
import { extractMinRequiredYears } from './job-experience.js';
import { checkPlace } from './job-place.js';
import { scoreRoleMatch } from './job-search.service.js';
import { computeJobMatchScore } from './match-score.service.js';

export { extractMinRequiredYears };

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

/** Level words in a title, and the fewest years of experience each one needs. */
const TITLE_LEVELS: Array<{ word: string; re: RegExp; minYears: number }> = [
  { word: 'senior', re: /\b(?:senior|sr\.?)(?![\w])/i, minYears: 3 },
  { word: 'lead', re: /\b(?:tech\s+|team\s+)?lead\b(?!\s+gen)/i, minYears: 3 },
  { word: 'manager', re: /\bmanager\b/i, minYears: 3 },
  { word: 'architect', re: /\barchitect\b/i, minYears: 3 },
  { word: 'staff', re: /\bstaff\b/i, minYears: 5 },
  { word: 'principal', re: /\bprincipal\b/i, minYears: 5 },
  { word: 'head', re: /\bhead\s+of\b/i, minYears: 5 },
  { word: 'director', re: /\b(?:director|vp|vice\s+president|chief|cto|founding\s+engineer)\b/i, minYears: 5 },
  { word: 'II', re: /\b(?:engineer|developer|sde|swe|analyst|programmer|tester)[\s-]*(?:II|2)\b/i, minYears: 2 },
  { word: 'III', re: /\b(?:engineer|developer|sde|swe|analyst|programmer|tester)[\s-]*(?:III|3)\b/i, minYears: 4 },
  { word: 'IV', re: /\b(?:engineer|developer|sde|swe|analyst|programmer|tester)[\s-]*(?:IV|V|4|5)\b/i, minYears: 6 },
];

const BEGINNER_TITLE_RE = /\b(?:intern(?:ship)?|trainee|apprentice|freshers?)\b/i;

/** Kinds of work that differ from each other even though each title says "developer" or "engineer". */
const SPECIALTIES: Array<{ name: string; re: RegExp }> = [
  { name: 'java', re: /\bjava\b(?!\s*script)/i },
  { name: 'python', re: /\b(?:python|django)\b/i },
  { name: 'php', re: /\b(?:php|laravel|wordpress|magento)\b/i },
  { name: '.net', re: /(?:\.net\b|\bdotnet\b|\bc#)/i },
  { name: 'go', re: /\bgolang\b/i },
  { name: 'ruby', re: /\b(?:ruby|rails)\b/i },
  { name: 'c++', re: /\bc\+\+/i },
  { name: 'node', re: /\bnode(?:\.?js)?\b/i },
  { name: 'angular', re: /\bangular\b/i },
  { name: 'vue', re: /\bvue\b/i },
  { name: 'android', re: /\b(?:android|kotlin)\b/i },
  { name: 'ios', re: /\b(?:ios|swift)\b/i },
  { name: 'flutter', re: /\bflutter\b/i },
  { name: 'react native', re: /\breact[\s-]native\b/i },
  { name: 'salesforce', re: /\bsalesforce\b/i },
  { name: 'sap', re: /\bsap\b/i },
  { name: 'devops', re: /\b(?:devops|devsecops|sre|site\s+reliability|cloud|infrastructure)\b/i },
  { name: 'data', re: /\b(?:data|analytics|etl|bi)\b/i },
  { name: 'machine learning', re: /\b(?:machine\s+learning|ml|deep\s+learning|ai)\b/i },
  { name: 'testing', re: /\b(?:qa|sdet|tester|testing|test|quality\s+assurance)\b/i },
  { name: 'security', re: /\b(?:security|penetration)\b/i },
  { name: 'embedded', re: /\b(?:embedded|firmware|hardware|vlsi)\b/i },
  { name: 'blockchain', re: /\b(?:blockchain|solidity|web3)\b/i },
  { name: 'games', re: /\b(?:game|unity|unreal)\b/i },
  { name: 'network', re: /\bnetwork\b/i },
  { name: 'design', re: /\bdesigner\b/i },
];

const SOFTWARE_TARGET_RE = /\b(?:software|developer|dev|programmer|sde|swe)\b/i;
const SOFTWARE_TITLE_RE =
  /\b(?:software|sde|swe|programmer|developer|full[\s-]?stack|front[\s-]?end|back[\s-]?end|web|mobile|application|react|angular|vue|node(?:\.?js)?|javascript|typescript|python|java|golang|php|android|ios|flutter)\b/i;
const NOT_SOFTWARE_RE = /\b(?:business|sales|land|real\s+estate|curriculum|content|partner(?:ship)?)\s+develop(?:er|ment)\b|\bdeveloper\s+(?:advocate|evangelist|relations|marketing)\b/i;

/** Tools that name a kind of work: a "React Developer" is a frontend developer. */
const AREA_TOOLS: Array<{ target: RegExp; tools: RegExp[] }> = [
  {
    target: /\b(?:front[\s-]?end|full[\s-]?stack|ui|web)\b/i,
    tools: [/\breact(?:\.?js)?\b(?![\s-]*native)/i, /\bnext\.?js\b/i, /\bangular(?:\.?js)?\b/i, /\bvue(?:\.?js)?\b/i, /\bsvelte\b/i, /\bjavascript\b/i, /\btypescript\b/i],
  },
  {
    target: /\b(?:back[\s-]?end|full[\s-]?stack)\b/i,
    tools: [/\bnode(?:\.?js)?\b/i, /\bjava\b(?!\s*script)/i, /\bspring\b/i, /\bpython\b/i, /\bdjango\b/i, /\bphp\b/i, /\blaravel\b/i, /\.net\b/i, /\bgolang\b/i, /\bruby\b/i],
  },
];

/** The title names a tool of the person's own field, and the person knows that tool. */
function namesOwnTool(target: string, skills: string, title: string): boolean {
  if (!SOFTWARE_TITLE_RE.test(title) || NOT_SOFTWARE_RE.test(title)) return false;
  return AREA_TOOLS.some((area) => area.target.test(target) && area.tools.some((tool) => tool.test(title) && tool.test(skills)));
}

/**
 * Is this title the kind of work the person wants? The title decides. The job text is only
 * used when the title itself names no speciality ("Developer").
 */
export function roleFits(targetRoles: string[], skills: string[], title: string, description: string): boolean {
  const wanted = [...targetRoles, ...skills].join(' | ');
  const otherSpecialty = SPECIALTIES.find((s) => s.re.test(title) && !s.re.test(wanted));

  for (const target of targetRoles) {
    const byTitle = scoreRoleMatch(target, title);
    // The title names the person's own speciality or their whole job title.
    if (byTitle >= 4) return true;
    if (otherSpecialty) continue;
    if (namesOwnTool(target, skills.join(' | '), title)) return true;

    const isBroadSoftwareRole =
      SOFTWARE_TARGET_RE.test(target) &&
      /^(?:(?:software|application|web|computer|engineer(?:ing)?|developer|development|dev|programmer|sde|swe|associate|junior|jr|senior|sr|trainee|intern|fresher|graduate|i{1,3}|[1-3])[\s./-]*)+$/i.test(target);
    if (isBroadSoftwareRole) {
      if (SOFTWARE_TITLE_RE.test(title) && !NOT_SOFTWARE_RE.test(title)) return true;
      continue;
    }
    if (scoreRoleMatch(target, title, description) >= 1.5) return true;
  }
  return false;
}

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
    const skills = (input.profile.skills ?? []).map((s) => s.trim()).filter(Boolean);
    if (!roleFits(targetRoles, skills, title, description)) {
      return {
        verdict: 'does_not_fit',
        reason: `"${title}" is not the kind of job you want (${targetRoles.slice(0, 2).join(', ')}).`,
        score,
        reasons: match.reasons,
      };
    }
  }

  // 2. Experience level check (title seniority + explicit year range)
  const years = Number(input.profile.yearsExperience ?? 0) || 0;
  // A level the person asked for in their own job titles is never held against them.
  const ownTitles = (input.profile.preferredRoles ?? []).join(' | ');
  const tooHigh = TITLE_LEVELS.find((l) => years < l.minYears && l.re.test(title) && !l.re.test(ownTitles));
  if (tooHigh) {
    return {
      verdict: 'does_not_fit',
      reason: `"${title}" is a more senior job than your experience (${years} years).`,
      score,
      reasons: match.reasons,
    };
  }
  if (years >= 3 && BEGINNER_TITLE_RE.test(title) && !BEGINNER_TITLE_RE.test(ownTitles)) {
    return {
      verdict: 'does_not_fit',
      reason: `"${title}" is for beginners; you have ${years} years of experience.`,
      score,
      reasons: match.reasons,
    };
  }
  const minReqYears = extractMinRequiredYears(`${title} ${description}`);
  if (minReqYears !== null && minReqYears > years) {
    return {
      verdict: 'does_not_fit',
      reason: `Asks for ${minReqYears}+ years of experience; you have ${years}.`,
      score,
      reasons: match.reasons,
    };
  }

  // 3. Place (country + remote eligibility)
  const place = checkPlace(input.profile, location, description, title);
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
