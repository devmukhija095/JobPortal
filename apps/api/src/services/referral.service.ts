import type { CandidateProfile, LinkedInConnection } from '../types.js';

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function normalizeCompanyKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(pvt|private|ltd|limited|inc|llc|corp|corporation|technologies|tech|labs|solutions)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseLinkedInConnectionsCsv(csv: string): Array<Omit<LinkedInConnection, 'id' | 'userId' | 'createdAt'>> {
  const lines = csv.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  // LinkedIn Connections.csv often includes 2-3 preamble Note lines before header row
  const headerIdx = lines.findIndex((l) => /first\s*name/i.test(l) && /company/i.test(l));
  if (headerIdx < 0) return [];

  const headers = parseCsvRow(lines[headerIdx]!).map((h) => h.toLowerCase());
  const col = (names: string[]) => headers.findIndex((h) => names.some((n) => h.includes(n)));

  const firstIdx = col(['first name']);
  const lastIdx = col(['last name']);
  const urlIdx = col(['url', 'profile']);
  const emailIdx = col(['email']);
  const companyIdx = col(['company']);
  const posIdx = col(['position', 'title']);
  const connectedIdx = col(['connected on']);

  const parsed: Array<Omit<LinkedInConnection, 'id' | 'userId' | 'createdAt'>> = [];
  const seen = new Set<string>();

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cells = parseCsvRow(lines[i]!);
    const fullName = [cells[firstIdx] ?? '', cells[lastIdx] ?? ''].filter(Boolean).join(' ').trim();
    const company = (cells[companyIdx] ?? '').trim();
    if (!fullName || !company) continue;
    const dedupeKey = `${fullName.toLowerCase()}::${normalizeCompanyKey(company)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    parsed.push({
      fullName: fullName.slice(0, 120),
      company: company.slice(0, 160),
      companyNormalized: normalizeCompanyKey(company),
      position: posIdx >= 0 ? (cells[posIdx] ?? '').slice(0, 160) : '',
      email: emailIdx >= 0 ? (cells[emailIdx] ?? '').toLowerCase().slice(0, 200) : '',
      profileUrl: urlIdx >= 0 ? (cells[urlIdx] ?? '').slice(0, 500) : '',
      connectedOn: connectedIdx >= 0 ? (cells[connectedIdx] ?? '').slice(0, 60) : '',
    });
  }

  return parsed;
}

export function findReferralMatches(params: {
  connections: LinkedInConnection[];
  company: string;
}): LinkedInConnection[] {
  const target = normalizeCompanyKey(params.company);
  if (!target || target.length < 2) return [];
  return params.connections.filter((c) => {
    const norm = c.companyNormalized || normalizeCompanyKey(c.company);
    if (!norm) return false;
    return norm === target || norm.includes(target) || target.includes(norm);
  });
}

export function buildReferralDmDraft(params: {
  connection: LinkedInConnection;
  company: string;
  role?: string;
  jobUrl?: string;
  profile: CandidateProfile;
}): string {
  const first = params.connection.fullName.trim().split(/\s+/)[0] || 'there';
  const rolePart = params.role?.trim() || 'an engineering role';
  const exp = params.profile.yearsExperience > 0 ? `${params.profile.yearsExperience}+ yrs` : 'hands-on exp';
  const skills = params.profile.skills.slice(0, 3).join(', ');
  const line2 = skills
    ? `I have ${exp} in ${skills} and think I'd be a strong fit${params.jobUrl ? ` (${params.jobUrl})` : ''}.`
    : `I think my background aligns well${params.jobUrl ? ` (${params.jobUrl})` : ''}.`;
  return `Hi ${first}, hope you're doing well! I noticed an opening for ${rolePart} at ${params.company} where you work.\n${line2}\nWould you be open to referring me or pointing me to the hiring manager? Happy to send my resume right over. Thanks!`;
}
