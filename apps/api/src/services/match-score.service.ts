import type { CandidateProfile } from '../types.js';

export interface JobMatchResult {
  score: number;
  matchedSkills: string[];
  missingSkills: string[];
  matchedRole: boolean;
  matchedLocation: boolean;
  reasons: string[];
}

const COMMON_SKILL_TERMS = [
  'react',
  'next.js',
  'nextjs',
  'vue',
  'angular',
  'typescript',
  'javascript',
  'node.js',
  'nodejs',
  'express',
  'fastify',
  'nestjs',
  'python',
  'django',
  'flask',
  'fastapi',
  'java',
  'spring',
  'spring boot',
  'kotlin',
  'golang',
  'rust',
  'c++',
  'c#',
  '.net',
  'php',
  'laravel',
  'ruby',
  'rails',
  'sql',
  'postgresql',
  'postgres',
  'mysql',
  'mongodb',
  'redis',
  'graphql',
  'rest api',
  'aws',
  'azure',
  'gcp',
  'docker',
  'kubernetes',
  'terraform',
  'git',
  'tailwind',
  'html',
  'css',
  'flutter',
  'react native',
  'swift',
  'android',
  'ios',
  'machine learning',
  'ai',
  'llm',
  'data engineering',
  'spark',
  'kafka',
  'playwright',
  'cypress',
  'selenium',
  'jest',
];

const ROLE_STOP_WORDS = new Set([
  'senior',
  'junior',
  'lead',
  'staff',
  'principal',
  'intern',
  'trainee',
  'associate',
  'sr',
  'jr',
  'sde',
  'ii',
  'iii',
  'iv',
  'and',
  'the',
  'for',
  'with',
  'at',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTerm(haystack: string, rawTerm: string): boolean {
  const term = rawTerm.trim().toLowerCase();
  if (!term) return false;
  // Support punctuation-heavy skills like C++, C#, .NET, Node.js cleanly
  const escaped = escapeRegex(term);
  const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
  return re.test(haystack);
}

function tokenizeRole(role: string): string[] {
  return role
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !ROLE_STOP_WORDS.has(t));
}

function normalizeCityToken(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (!lower) return '';
  if (lower.includes('bangalore') || lower.includes('bengaluru')) return 'bengaluru';
  if (lower.includes('gurgaon') || lower.includes('gurugram')) return 'gurugram';
  if (lower.includes('wfh') || lower.includes('work from home') || lower.includes('remote')) {
    return 'remote';
  }
  return lower.split(/[,\s/]+/)[0] ?? lower;
}

export function computeJobMatchScore(params: {
  profile: CandidateProfile;
  role: string;
  company?: string;
  location?: string;
  snippet?: string;
}): JobMatchResult {
  const haystack = [params.role, params.company ?? '', params.location ?? '', params.snippet ?? '']
    .join(' ')
    .toLowerCase();

  const profileSkills = (params.profile.skills ?? [])
    .map((s) => s.trim())
    .filter(Boolean);
  const matchedSkills: string[] = [];
  const seenSkillKeys = new Set<string>();

  for (const skill of profileSkills) {
    const key = skill.toLowerCase();
    if (seenSkillKeys.has(key)) continue;
    if (containsWholeTerm(haystack, skill)) {
      seenSkillKeys.add(key);
      matchedSkills.push(skill);
    }
  }

  // Track common skills mentioned in the post that are missing from the candidate's profile
  const missingSkills: string[] = [];
  for (const term of COMMON_SKILL_TERMS) {
    if (missingSkills.length >= 5) break;
    if (seenSkillKeys.has(term)) continue;
    if (containsWholeTerm(haystack, term)) {
      const alreadyHas = profileSkills.some((s) => containsWholeTerm(s.toLowerCase(), term));
      if (!alreadyHas) missingSkills.push(term);
    }
  }

  // Role alignment (0..35)
  const targetRoles = [
    ...(params.profile.preferredRoles ?? []),
    params.profile.headline ?? '',
  ]
    .map((r) => r.trim())
    .filter(Boolean);
  const jobRoleTokens = new Set(tokenizeRole(params.role + ' ' + (params.snippet ?? '').slice(0, 120)));
  let matchedRole = false;
  let roleScore = 0;

  if (targetRoles.length > 0 && params.role.trim()) {
    let bestOverlap = 0;
    for (const target of targetRoles) {
      const targetTokens = tokenizeRole(target);
      if (targetTokens.length === 0) continue;
      let hits = 0;
      for (const tok of targetTokens) {
        if (jobRoleTokens.has(tok) || containsWholeTerm(params.role.toLowerCase(), tok)) {
          hits++;
        }
      }
      const ratio = hits / targetTokens.length;
      if (ratio > bestOverlap) bestOverlap = ratio;
    }
    roleScore = Math.round(bestOverlap * 35);
    matchedRole = bestOverlap >= 0.5;
  } else if (params.role.trim()) {
    roleScore = 15;
  }

  // Skill overlap (0..45)
  let skillScore = 0;
  const totalMentionedSkills = matchedSkills.length + missingSkills.length;
  if (matchedSkills.length > 0) {
    const postCoverage =
      totalMentionedSkills > 0 ? matchedSkills.length / totalMentionedSkills : 1;
    const rawCountBoost = Math.min(1, matchedSkills.length / 3);
    skillScore = Math.round((postCoverage * 0.55 + rawCountBoost * 0.45) * 45);
  } else if (totalMentionedSkills === 0 && profileSkills.length > 0) {
    // Post doesn't list explicit tech stack — neutral partial credit instead of harsh 0
    skillScore = 18;
  }

  // Location / Remote preference (0..20)
  const jobLocNorm = normalizeCityToken(params.location ?? '');
  const prefLocs = [
    ...(params.profile.preferredLocations ?? []),
    params.profile.location ?? '',
  ]
    .map((l) => normalizeCityToken(l))
    .filter(Boolean);
  let matchedLocation = false;
  let locScore = 0;

  if (jobLocNorm === 'remote' || containsWholeTerm(haystack, 'remote')) {
    matchedLocation = true;
    locScore = 20;
  } else if (jobLocNorm && prefLocs.includes(jobLocNorm)) {
    matchedLocation = true;
    locScore = 20;
  } else if (!jobLocNorm) {
    locScore = 12;
  } else if (prefLocs.length === 0) {
    locScore = 10;
  }

  const score = Math.max(0, Math.min(100, roleScore + skillScore + locScore));

  const reasons: string[] = [];
  if (matchedSkills.length > 0) {
    reasons.push(`Skills matched: ${matchedSkills.slice(0, 5).join(', ')}`);
  }
  if (matchedRole) {
    reasons.push(`Matches target role`);
  }
  if (matchedLocation) {
    reasons.push(
      jobLocNorm === 'remote' || containsWholeTerm(haystack, 'remote')
        ? 'Remote-friendly role'
        : `Preferred location (${params.location})`,
    );
  }
  if (missingSkills.length > 0 && matchedSkills.length === 0) {
    reasons.push(`Post mentions: ${missingSkills.slice(0, 3).join(', ')}`);
  }
  if (reasons.length === 0) {
    reasons.push('Baseline profile match');
  }

  return {
    score,
    matchedSkills,
    missingSkills,
    matchedRole,
    matchedLocation,
    reasons,
  };
}

export function orderTailoredSkills(
  profileSkills: string[],
  matchedSkills: string[],
  limit = 6,
): string[] {
  const matchedSet = new Set(matchedSkills.map((s) => s.toLowerCase()));
  const prioritized: string[] = [];
  const rest: string[] = [];
  const seen = new Set<string>();

  for (const s of matchedSkills) {
    const clean = s.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    prioritized.push(clean);
  }

  for (const s of profileSkills) {
    const clean = s.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    if (matchedSet.has(key)) prioritized.push(clean);
    else rest.push(clean);
  }

  return [...prioritized, ...rest].slice(0, limit);
}
