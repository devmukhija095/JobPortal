import path from 'node:path';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import type { AuthUser, CandidateProfile } from '../types.js';
import { parseResumeJsonWithExternalAgent } from './agent-llm.service.js';
import type { DataStoreService } from './data-store.service.js';

export interface ParsedResumeData {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  dateOfBirth?: string;
  gender?: string;
  nationality?: string;
  languagesKnown?: string;
  streetAddress?: string;
  state?: string;
  country?: string;
  postalCode?: string;
  headline?: string;
  currentCompany?: string;
  yearsExperience?: number;
  skills: string[];
  currentCtc?: string;
  expectedCtc?: string;
  noticePeriod?: string;
  highestDegree?: string;
  fieldOfStudy?: string;
  university?: string;
  graduationYear?: string;
  cgpaOrPercentage?: string;
  workAuthorization?: string;
  requiresSponsorship?: boolean;
  willingToRelocate?: boolean;
  workModePreference?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  summary?: string;
  achievements: string[];
  preferredRoles: string[];
  preferredLocations: string[];
}

const CITY_STATE_LOOKUP: Array<{ pattern: RegExp; city: string; state: string; country: string }> = [
  { pattern: /\b(jaipur)\b/i, city: 'Jaipur', state: 'Rajasthan', country: 'India' },
  { pattern: /\b(bengaluru|bangalore)\b/i, city: 'Bengaluru', state: 'Karnataka', country: 'India' },
  { pattern: /\b(mumbai|navi mumbai|thane)\b/i, city: 'Mumbai', state: 'Maharashtra', country: 'India' },
  { pattern: /\b(pune)\b/i, city: 'Pune', state: 'Maharashtra', country: 'India' },
  { pattern: /\b(hyderabad)\b/i, city: 'Hyderabad', state: 'Telangana', country: 'India' },
  { pattern: /\b(chennai)\b/i, city: 'Chennai', state: 'Tamil Nadu', country: 'India' },
  { pattern: /\b(new delhi|delhi)\b/i, city: 'New Delhi', state: 'Delhi', country: 'India' },
  { pattern: /\b(noida|greater noida)\b/i, city: 'Noida', state: 'Uttar Pradesh', country: 'India' },
  { pattern: /\b(gurugram|gurgaon)\b/i, city: 'Gurugram', state: 'Haryana', country: 'India' },
  { pattern: /\b(kolkata)\b/i, city: 'Kolkata', state: 'West Bengal', country: 'India' },
  { pattern: /\b(ahmedabad|gandhinagar)\b/i, city: 'Ahmedabad', state: 'Gujarat', country: 'India' },
  { pattern: /\b(chandigarh|mohali)\b/i, city: 'Chandigarh', state: 'Chandigarh', country: 'India' },
  { pattern: /\b(indore)\b/i, city: 'Indore', state: 'Madhya Pradesh', country: 'India' },
  { pattern: /\b(kochi|ernakulam)\b/i, city: 'Kochi', state: 'Kerala', country: 'India' },
  { pattern: /\b(udaipur)\b/i, city: 'Udaipur', state: 'Rajasthan', country: 'India' },
  { pattern: /\b(jodhpur)\b/i, city: 'Jodhpur', state: 'Rajasthan', country: 'India' },
  { pattern: /\b(kota)\b/i, city: 'Kota', state: 'Rajasthan', country: 'India' },
];

const CANONICAL_SKILLS: Array<[RegExp, string]> = [
  [/\breact(?:\.js|js)?\b/i, 'React'],
  [/\bnext(?:\.js|js)?\b/i, 'Next.js'],
  [/\bangular\b/i, 'Angular'],
  [/\bvue(?:\.js|js)?\b/i, 'Vue.js'],
  [/\btypescript\b/i, 'TypeScript'],
  [/\bjavascript\b/i, 'JavaScript'],
  [/\bnode(?:\.js|js)?\b/i, 'Node.js'],
  [/\bexpress(?:\.js|js)?\b/i, 'Express'],
  [/\bfastify\b/i, 'Fastify'],
  [/\bnestjs\b/i, 'NestJS'],
  [/\bpython\b/i, 'Python'],
  [/\bdjango\b/i, 'Django'],
  [/\bfastapi\b/i, 'FastAPI'],
  [/\bflask\b/i, 'Flask'],
  [/\bjava\b/i, 'Java'],
  [/\bspring\s*boot\b/i, 'Spring Boot'],
  [/\bgolang\b|\bgo\s+lang\b/i, 'Go'],
  [/\bc\+\+\b/i, 'C++'],
  [/\bhtml5?\b/i, 'HTML'],
  [/\bcss3?\b/i, 'CSS'],
  [/\btailwind(?:\s*css)?\b/i, 'Tailwind CSS'],
  [/\bredux\b/i, 'Redux'],
  [/\bgraphql\b/i, 'GraphQL'],
  [/\brest\s*api(?:s)?\b/i, 'REST APIs'],
  [/\bpostgresql\b|\bpostgres\b/i, 'PostgreSQL'],
  [/\bmysql\b/i, 'MySQL'],
  [/\bmongodb\b/i, 'MongoDB'],
  [/\bredis\b/i, 'Redis'],
  [/\bsql\b/i, 'SQL'],
  [/\bprisma\b/i, 'Prisma'],
  [/\bsupabase\b/i, 'Supabase'],
  [/\bfirebase\b/i, 'Firebase'],
  [/\bdocker\b/i, 'Docker'],
  [/\bkubernetes\b|\bk8s\b/i, 'Kubernetes'],
  [/\baws\b|\bamazon web services\b/i, 'AWS'],
  [/\bazure\b/i, 'Azure'],
  [/\bgcp\b|\bgoogle cloud\b/i, 'GCP'],
  [/\bgit\b/i, 'Git'],
  [/\bgithub actions\b|\bci\/cd\b/i, 'CI/CD'],
  [/\bplaywright\b/i, 'Playwright'],
  [/\bcypress\b/i, 'Cypress'],
  [/\bjest\b/i, 'Jest'],
  [/\bmachine learning\b/i, 'Machine Learning'],
  [/\bdeep learning\b/i, 'Deep Learning'],
  [/\bgenerative ai\b|\bllm(?:s)?\b|\blangchain\b/i, 'Generative AI / LLMs'],
  [/\btensorflow\b/i, 'TensorFlow'],
  [/\bpytorch\b/i, 'PyTorch'],
  [/\bpandas\b/i, 'Pandas'],
  [/\bfigma\b/i, 'Figma'],
  [/\bmicroservices\b/i, 'Microservices'],
];

const MONTHS: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const SECTION_HEADINGS: Array<{ key: string; re: RegExp }> = [
  { key: 'summary', re: /^(?:professional\s+summary|career\s+summary|summary|profile|career\s+objective|objective|about\s*me)\b[:\s-]*$/i },
  { key: 'skills', re: /^(?:technical\s+skills|core\s+skills|skills(?:\s*&\s*tools)?|key\s+skills|core\s+competencies|tech\s+stack|technologies)\b[:\s-]*$/i },
  { key: 'experience', re: /^(?:work\s+experience|professional\s+experience|experience|employment(?:\s+history)?|internships?)\b[:\s-]*$/i },
  { key: 'education', re: /^(?:education(?:al)?(?:\s+background|\s+qualifications?)?|academic(?:\s+details|\s+qualifications?)?)\b[:\s-]*$/i },
  { key: 'achievements', re: /^(?:achievements?|awards?|honors?|accomplishments?|certifications?|certificates?|highlights|extracurricular(?:\s+activities)?)(?:\s*(?:&|and|\/)\s*(?:achievements?|awards?|honors?|accomplishments?|certifications?|certificates?|highlights))?[:\s-]*$/i },
  { key: 'projects', re: /^(?:projects?|key\s+projects?|personal\s+projects?)\b[:\s-]*$/i },
  { key: 'links', re: /^(?:links?|social\s+links?|online\s+profiles?|profiles?|connect)\b[:\s-]*$/i },
  { key: 'languages', re: /^(?:languages?(?:\s+known)?)\b[:\s-]*$/i },
  { key: 'references', re: /^(?:references?|declaration)\b[:\s-]*$/i },
  { key: 'personal', re: /^(?:personal\s+details|personal\s+information|additional\s+information)\b[:\s-]*$/i },
];

function cleanLine(raw: string): string {
  return raw
    .replace(/\u00a0/g, ' ')
    .replace(/^[\s•●▪◦▸‣\-–—*]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/[),.;]+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function normalizeDob(raw: string): string {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    return `${iso[1]}-${iso[2]!.padStart(2, '0')}-${iso[3]!.padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    // Treat DD/MM/YYYY as default unless second > 12 (US MM/DD/YYYY)
    const day = second > 12 ? second : first;
    const month = second > 12 ? first : second;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${dmy[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const textMonth = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)[,\s]+(\d{4})$/i);
  if (textMonth) {
    const month = MONTHS[textMonth[2]!.toLowerCase()];
    if (month) {
      return `${textMonth[3]}-${month}-${textMonth[1]!.padStart(2, '0')}`;
    }
  }
  const monthFirst = s.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?[,\s]+(\d{4})$/i);
  if (monthFirst) {
    const month = MONTHS[monthFirst[1]!.toLowerCase()];
    if (month) {
      return `${monthFirst[3]}-${month}-${monthFirst[2]!.padStart(2, '0')}`;
    }
  }
  return '';
}

function dedupeStrings(items: string[], maxCount: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const cleaned = cleanLine(raw);
    if (!cleaned || cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxCount) break;
  }
  return out;
}

function splitResumeSections(lines: string[]): Record<string, string[]> {
  const sections: Record<string, string[]> = { header: [] };
  let current = 'header';
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line || /^--\s*\d+\s+of\s+\d+\s*--$/i.test(line)) continue;
    const matchedHeading = SECTION_HEADINGS.find((h) => h.re.test(line));
    if (matchedHeading) {
      current = matchedHeading.key;
      if (!sections[current]) sections[current] = [];
      continue;
    }
    if (!sections[current]) sections[current] = [];
    sections[current]!.push(line);
  }
  return sections;
}

export async function extractResumeTextAndLinks(
  buffer: Buffer,
  filename: string,
  _mimeType?: string,
): Promise<{ text: string; links: string[] }> {
  const ext = path.extname(filename || '').toLowerCase();
  const links: string[] = [];

  if (ext === '.txt') {
    return {
      text: buffer.toString('utf8').replace(/\0/g, ' '),
      links,
    };
  }

  if (ext === '.docx') {
    try {
      const [rawRes, htmlRes] = await Promise.all([
        mammoth.extractRawText({ buffer }),
        mammoth.convertToHtml({ buffer }).catch(() => ({ value: '' })),
      ]);
      const hrefMatches = htmlRes.value.matchAll(/href=["']([^"']+)["']/gi);
      for (const m of hrefMatches) {
        if (m[1]) links.push(m[1]);
      }
      return {
        text: (rawRes.value || '').replace(/\0/g, ' '),
        links: dedupeStrings(links, 40),
      };
    } catch {
      return { text: '', links };
    }
  }

  if (ext === '.pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const textRes = await parser.getText();
      const infoRes = await parser.getInfo({ parsePageInfo: true }).catch(() => null);
      if (infoRes?.pages) {
        for (const p of infoRes.pages) {
          for (const link of p.links || []) {
            if (link?.url) links.push(link.url);
          }
        }
      }
      return {
        text: (textRes.text || '').replace(/\0/g, ' '),
        links: dedupeStrings(links, 40),
      };
    } catch {
      return { text: '', links };
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }

  // Fallback for legacy .doc files
  const ascii = buffer.toString('utf8').replace(/[^\x20-\x7E\r\n]/g, ' ');
  return { text: ascii, links };
}

export function parseResumeDeterministically(
  rawText: string,
  links: string[] = [],
): ParsedResumeData {
  const normalizedText = rawText.replace(/\r/g, '');
  const lines = normalizedText
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0 && !/^--\s*\d+\s+of\s+\d+\s*--$/i.test(l));

  const sections = splitResumeSections(lines);
  const fullJoined = `${normalizedText}\n${links.join('\n')}`;
  const out: ParsedResumeData = {
    skills: [],
    achievements: [],
    preferredRoles: [],
    preferredLocations: [],
  };

  // 1. Contact & Links (scan text + PDF/DOCX embedded hyperlinks)
  const emailMatch = fullJoined.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch?.[0]) out.email = emailMatch[0].toLowerCase();

  const phoneMatch = normalizedText.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,6}/);
  if (phoneMatch?.[0]) {
    const digits = phoneMatch[0].replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 13) {
      out.phone = phoneMatch[0].trim();
    }
  }

  const linkedinMatch = fullJoined.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);
  if (linkedinMatch?.[0]) out.linkedinUrl = normalizeUrl(linkedinMatch[0]);

  const githubMatch = fullJoined.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9_-]+/i);
  if (githubMatch?.[0]) out.githubUrl = normalizeUrl(githubMatch[0]);

  const genericUrls = Array.from(fullJoined.matchAll(/https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s)\]]*)?/gi))
    .map((m) => normalizeUrl(m[0]))
    .filter((u) => !/(linkedin\.com|github\.com|mailto:|w3\.org|schemas\.)/i.test(u));
  if (genericUrls[0]) {
    out.portfolioUrl = genericUrls[0];
  } else {
    const headerLines = lines.slice(0, 8).join('\n');
    const bareCandidates = Array.from(
      headerLines.matchAll(
        /(?<![@\w.-])(?:www\.)?[a-z0-9][a-z0-9-]{2,}(?:\.[a-z0-9-]+)*\.(?:dev|io|me|app|site|xyz|tech|studio|design|ai|co|com|in|org|net)(?:\/[^\s|,)]*)?(?!\w|@)/g,
      ),
    );
    for (const m of bareCandidates) {
      const raw = (m[0] || '').trim().replace(/[.,;]+$/, '');
      if (!raw) continue;
      if (
        /(linkedin\.com|github\.com|gmail\.com|yahoo\.com|outlook\.com|hotmail\.com|icloud\.com|proton\.me|example\.com|w3\.org|schemas\.|node\.js|next\.js|react\.js|vue\.js|express\.js|^(?:b|m)\.tech$|^(?:b|m)\.com$|^(?:b|m)\.sc$)/i.test(
          raw,
        )
      ) {
        continue;
      }
      out.portfolioUrl = normalizeUrl(raw);
      break;
    }
  }

  // 2. Candidate Name (handles either standalone header or "Full Name  email@domain.com | +91...")
  for (const line of lines.slice(0, 6)) {
    const prefix = line
      .replace(/\s+\S+@\S+.*$/, '')
      .replace(/[|•·].*$/, '')
      .replace(/\s+[+\d(].*$/, '');
    const cleaned = cleanLine(prefix);
    if (
      cleaned.length >= 3 &&
      cleaned.length <= 45 &&
      !/(@|\d{4,}|resume|curriculum|vitae|http|linkedin|github|portfolio|summary|skills|experience)/i.test(cleaned) &&
      /^[A-Za-z][A-Za-z\s.'-]{1,40}$/.test(cleaned) &&
      cleaned.split(/\s+/).length >= 2 &&
      cleaned.split(/\s+/).length <= 4
    ) {
      out.fullName = cleaned;
      break;
    }
  }

  // 3. Personal Details (DOB, Gender, Nationality, Languages)
  const dobMatch = normalizedText.match(
    /(?:date\s*of\s*birth|d\.?\s*o\.?\s*b\.?|birth\s*date|birthday)\s*[:\-–]?\s*([0-9]{1,4}[/-][0-9]{1,2}[/-][0-9]{2,4}|[0-9]{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}[,\s]+\d{4}|[a-z]{3,9}\s+\d{1,2}[,\s]+\d{4})/i,
  );
  if (dobMatch?.[1]) {
    const norm = normalizeDob(dobMatch[1]);
    if (norm) out.dateOfBirth = norm;
  }

  const genderMatch = normalizedText.match(/\b(?:gender|sex)\s*[:\-–]\s*(male|female|non[-\s]?binary|prefer not to say)\b/i);
  if (genderMatch?.[1]) {
    const g = genderMatch[1].toLowerCase();
    out.gender = g.startsWith('m')
      ? 'Male'
      : g.startsWith('f')
        ? 'Female'
        : g.startsWith('non')
          ? 'Non-binary'
          : 'Prefer not to say';
  }

  const natMatch = normalizedText.match(/\bnationality\s*[:\-–]\s*([A-Za-z\s]{3,30})/i);
  if (natMatch?.[1]) {
    out.nationality = cleanLine(natMatch[1].split(/[|\n,;]/)[0] || '');
  }

  const langMatch = normalizedText.match(/\blanguages?(?:\s+known)?\s*[:\-–]\s*([^\n]{3,80})/i);
  if (langMatch?.[1] && !/programming|python|java|javascript/i.test(langMatch[1])) {
    out.languagesKnown = cleanLine(langMatch[1]);
  }

  // 4. Address & Location (Street, City, State, Country, PIN/ZIP)
  const pinMatch =
    normalizedText.match(/(?:pin(?:\s*code)?|postal(?:\s*code)?|zip(?:\s*code)?)\s*[:\-–]?\s*(\d{5,6})/i) ??
    normalizedText.match(/,\s*[A-Za-z\s]+[-,\s]+(\d{6})\b/);
  if (pinMatch?.[1]) out.postalCode = pinMatch[1].trim();

  const addrLineMatch = normalizedText.match(/\b(?:street\s*)?address\s*[:\-–]\s*([^\n]{6,140})/i);
  if (addrLineMatch?.[1]) {
    out.streetAddress = cleanLine(addrLineMatch[1]);
  }

  const headerAndPersonal = [...(sections.header ?? []), ...(sections.personal ?? [])].join(' ');
  const cityHit =
    CITY_STATE_LOOKUP.find((c) => c.pattern.test(headerAndPersonal)) ??
    CITY_STATE_LOOKUP.find((c) => c.pattern.test(normalizedText));
  if (cityHit) {
    out.location = cityHit.city;
    out.state = cityHit.state;
    out.country = cityHit.country;
    out.preferredLocations = [cityHit.city];
  } else {
    const locMatch = normalizedText.match(/\blocation\s*[:\-–]\s*([A-Za-z\s,]{3,60})/i);
    if (locMatch?.[1]) {
      const firstCity = cleanLine(locMatch[1].split(',')[0] || '');
      if (firstCity) {
        out.location = firstCity;
        out.preferredLocations = [firstCity];
      }
    }
  }

  // 5. Role Headline & Experience
  const ROLE_RE = /\b((?:senior|sr\.?|lead|junior|jr\.?|associate|staff)?\s*(?:full\s*stack|front[-\s]*end|back[-\s]*end|software|react|node(?:\.js)?|mern|web|mobile|flutter|python|java|devops|data|ai|ml|product|qa|test)\s*(?:engineer|developer|architect|designer|analyst|specialist|intern))\b/i;
  for (const line of lines.slice(0, 10)) {
    if (out.fullName && line.toLowerCase() === out.fullName.toLowerCase()) continue;
    const roleHit = line.match(ROLE_RE);
    if (roleHit?.[1]) {
      out.headline = cleanLine(roleHit[1]);
      break;
    }
  }
  if (!out.headline) {
    const roleAny = normalizedText.match(ROLE_RE);
    if (roleAny?.[1]) out.headline = cleanLine(roleAny[1]);
  }
  if (out.headline) {
    out.preferredRoles = [out.headline];
  }

  const expYearsMatch = normalizedText.match(/(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s*(?:of\s*)?(?:experience|exp\b)/i);
  if (expYearsMatch?.[1]) {
    out.yearsExperience = Number(expYearsMatch[1]);
  } else {
    const expBlock = (sections.experience ?? []).join(' ');
    const startYears = Array.from(expBlock.matchAll(/\b(20\d{2})\b/g)).map((m) => Number(m[1]));
    if (startYears.length > 0) {
      const minYear = Math.min(...startYears);
      const nowYear = new Date().getFullYear();
      const span = Math.max(0, Math.min(25, nowYear - minYear));
      if (span > 0) out.yearsExperience = span;
    }
  }

  const companyLineMatch = normalizedText.match(/\b(?:current\s+company|company|employer)\s*[:\-–]\s*([^\n]{2,80})/i);
  if (companyLineMatch?.[1]) {
    out.currentCompany = cleanLine(companyLineMatch[1]);
  } else if (sections.experience && sections.experience.length > 0) {
    const firstExpLine = cleanLine(sections.experience[0] || '');
    const expFirstFew = sections.experience.slice(0, 4).join(' | ');
    const isLikelyRole = (s: string) =>
      /\b(engineer|developer|architect|designer|analyst|specialist|intern|manager|lead|consultant|programmer|sde|sdet|qa|tester)\b/i.test(s);
    const isDateLike = (s: string) =>
      /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|20\d{2}|19\d{2}|present|current)\b/i.test(s.trim());
    const cleanCompanyPart = (s: string) =>
      cleanLine(
        s
          .replace(/\s*\(?\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b.*$/i, '')
          .replace(/\s*\(?\b20\d{2}\s*[-–].*$/i, '')
          .trim(),
      );

    // Layout A: "Job Title, Company, City" / "Job Title | Company | City" / "Job Title - Company - City"
    const delimParts = firstExpLine
      .split(/\s*(?:[|•·]|\s+[-–—]\s+|,)\s*/)
      .map((p) => cleanCompanyPart(p))
      .filter((p) => p.length >= 2 && !isDateLike(p));
    const atMatch = expFirstFew.match(/(?:^|\s)(?:at\s+|@\s*)([A-Z][A-Za-z0-9&.,\s]{2,40})/);
    const dateSpanMatch = firstExpLine.match(
      /^(.+?)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|20\d{2})\b/i,
    );

    if (atMatch?.[1]) {
      out.currentCompany = cleanLine(atMatch[1].split(/[|(•·\-\d]/)[0] || '');
    } else if (delimParts.length >= 2 && isLikelyRole(delimParts[0]!) && !isLikelyRole(delimParts[1]!)) {
      out.currentCompany = cleanLine(delimParts[1]!);
    } else if (dateSpanMatch?.[1] && !/\b(at|@)\b/i.test(dateSpanMatch[1]) && dateSpanMatch[1].length <= 50) {
      out.currentCompany = cleanLine(dateSpanMatch[1]);
    }
  }

  const noticeMatch = normalizedText.match(/\bnotice\s*period\s*[:\-–]\s*([^\n,;]{2,40})/i);
  if (noticeMatch?.[1]) out.noticePeriod = cleanLine(noticeMatch[1]);

  const currentCtcMatch = normalizedText.match(/\bcurrent\s*(?:ctc|salary|package)\s*[:\-–]\s*([^\n,;]{2,35})/i);
  if (currentCtcMatch?.[1]) out.currentCtc = cleanLine(currentCtcMatch[1]);

  const expectedCtcMatch = normalizedText.match(/\bexpected\s*(?:ctc|salary|package)\s*[:\-–]\s*([^\n,;]{2,35})/i);
  if (expectedCtcMatch?.[1]) out.expectedCtc = cleanLine(expectedCtcMatch[1]);

  const workAuthMatch = normalizedText.match(/\bwork\s*authorization\s*[:\-–]\s*([^\n,;]{3,60})/i);
  if (workAuthMatch?.[1]) out.workAuthorization = cleanLine(workAuthMatch[1]);

  if (/\b(?:remote|work\s*from\s*home)\b/i.test(headerAndPersonal)) out.workModePreference = 'Remote';
  else if (/\bhybrid\b/i.test(headerAndPersonal)) out.workModePreference = 'Hybrid';

  // 6. Education Section
  const eduLines = sections.education && sections.education.length > 0 ? sections.education : lines;
  const eduJoined = eduLines.join('\n');

  const degreeMatch = eduJoined.match(
    /\b(B\.?\s*Tech|B\.?\s*E\.?|M\.?\s*Tech|M\.?\s*E\.?|MCA|BCA|MBA|B\.?\s*Sc|M\.?\s*Sc|B\.?\s*Com|Bachelor(?:'s)?(?:\s+of\s+[A-Za-z]+)?|Master(?:'s)?(?:\s+of\s+[A-Za-z]+)?|Ph\.?\s*D)\b/i,
  );
  if (degreeMatch?.[1]) out.highestDegree = cleanLine(degreeMatch[1]);

  const fieldMatch = eduJoined.match(
    /\b(?:in\s+)?(Computer Science(?:\s*&\s*Engineering)?|Artificial Intelligence(?:\s*(?:&|and)\s*Data Science)?|Information Technology|Data Science|Software Engineering|Electronics(?:\s*(?:&|and)\s*Communication)?|Mechanical Engineering|Computer Applications?)\b/i,
  );
  if (fieldMatch?.[1]) out.fieldOfStudy = cleanLine(fieldMatch[1]);

  const univLine = eduLines.find((l) =>
    /\b(University|Institute\s+of|College|IIT|NIT|IIIT|BITS|VIT|SRM|School\s+of)\b/i.test(l),
  );
  if (univLine) {
    const baseClean = cleanLine(
      univLine
        .replace(/\(?\b(?:19|20)\d{2}\s*[-–]\s*(?:(?:19|20)\d{2}|Present)\)?/gi, '')
        .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
        .replace(/[—–\-|,]\s*(?:CGPA|GPA|Percentage).*$/i, '')
        .trim(),
    );
    const segments = baseClean
      .split(/\s*[—–|,]\s*|\s+from\s+|\s+at\s+/i)
      .map((seg) => cleanLine(seg))
      .filter(Boolean);
    const bestSegment =
      segments.find((seg) =>
        /\b(University|Institute\s+of|College|IIT|NIT|IIIT|BITS|VIT|SRM|School\s+of)\b/i.test(seg),
      ) ?? baseClean;
    if (bestSegment.length >= 4 && bestSegment.length <= 120) {
      out.university = bestSegment;
    }
  }

  const gradYears = Array.from(eduJoined.matchAll(/\b(20[0-2]\d)\b/g)).map((m) => Number(m[1]));
  if (gradYears.length > 0) {
    out.graduationYear = String(Math.max(...gradYears));
  }

  const cgpaMatch =
    eduJoined.match(/\b(?:CGPA|GPA)\s*[:\-–]?\s*(\d+(?:\.\d{1,2})?(?:\s*\/\s*(?:10|4))?)/i) ??
    eduJoined.match(/\b(\d+(?:\.\d{1,2})?)\s*CGPA\b/i) ??
    eduJoined.match(/\b(\d{2}(?:\.\d{1,2})?\s*%)/);
  if (cgpaMatch?.[1]) {
    const val = cleanLine(cgpaMatch[1]);
    out.cgpaOrPercentage = /\d$/.test(val) && /cgpa/i.test(eduJoined) && !val.includes('%') ? `${val} CGPA` : val;
  }

  // 7. Skills (canonical matches + Skills section tokens)
  const detectedSkills: string[] = [];
  for (const [re, label] of CANONICAL_SKILLS) {
    if (re.test(normalizedText)) detectedSkills.push(label);
  }
  if (sections.skills && sections.skills.length > 0) {
    const tokens = sections.skills
      .join(', ')
      .replace(/\b(?:languages|frameworks|databases|tools|cloud|frontend|backend|other)\s*:/gi, ',')
      .split(/[,|•·/;\n]+/)
      .map((t) => cleanLine(t))
      .filter((t) => t.length >= 2 && t.length <= 32 && !/\d{4}/.test(t));
    detectedSkills.push(...tokens);
  }
  out.skills = dedupeStrings(detectedSkills, 25);

  // 8. Achievements, Awards & Certifications
  const isLinkOrContactLine = (text: string) =>
    /^(?:linkedin|github|portfolio|website|twitter|x|email|phone|mobile)\s*:/i.test(text) ||
    /^https?:\/\/\S+$/i.test(text);
  const achCandidates: string[] = [];
  if (sections.achievements && sections.achievements.length > 0) {
    for (const l of sections.achievements) {
      const cleaned = cleanLine(l);
      if (cleaned.length >= 8 && cleaned.length <= 240 && !isLinkOrContactLine(cleaned)) {
        achCandidates.push(cleaned);
      }
    }
  }
  if (achCandidates.length === 0) {
    for (const l of lines) {
      if (
        /\b(winner|finalist|hackathon|certified|certification|rank\s*#?\d+|1st\s+place|2nd\s+place|scholarship|awarded|top\s+\d+%|published|gold\s*medal)\b/i.test(
          l,
        )
      ) {
        const cleaned = cleanLine(l);
        if (cleaned.length >= 8 && cleaned.length <= 220 && !isLinkOrContactLine(cleaned)) {
          achCandidates.push(cleaned);
        }
      }
    }
  }
  out.achievements = dedupeStrings(achCandidates, 15);

  // 9. Summary / Pitch
  if (sections.summary && sections.summary.length > 0) {
    out.summary = cleanLine(sections.summary.slice(0, 6).join(' ')).slice(0, 1200);
  } else if (out.headline || out.skills.length > 0) {
    const yrsText = out.yearsExperience ? `${out.yearsExperience}+ years of experience ` : '';
    out.summary = `${out.headline || 'Software Engineer'} with ${yrsText}skilled in ${out.skills.slice(0, 8).join(', ') || 'full-stack software development'}.`;
  }

  return out;
}

function asNonEmptyString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function asStringArray(val: unknown): string[] {
  return Array.isArray(val) ? val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
}

function mergeParsedWithLlm(det: ParsedResumeData, llm: Record<string, unknown> | null): ParsedResumeData {
  if (!llm) return det;
  const years =
    typeof llm.yearsExperience === 'number' && Number.isFinite(llm.yearsExperience) && llm.yearsExperience > 0
      ? llm.yearsExperience
      : det.yearsExperience;
  const rawDob = asNonEmptyString(llm.dateOfBirth);
  const normLlmDob = rawDob ? normalizeDob(rawDob) || rawDob : undefined;

  return {
    fullName: asNonEmptyString(llm.fullName) ?? det.fullName,
    email: asNonEmptyString(llm.email) ?? det.email,
    phone: asNonEmptyString(llm.phone) ?? det.phone,
    location: asNonEmptyString(llm.location) ?? det.location,
    dateOfBirth: normLlmDob ?? det.dateOfBirth,
    gender: asNonEmptyString(llm.gender) ?? det.gender,
    nationality: asNonEmptyString(llm.nationality) ?? det.nationality,
    languagesKnown: asNonEmptyString(llm.languagesKnown) ?? det.languagesKnown,
    streetAddress: asNonEmptyString(llm.streetAddress) ?? det.streetAddress,
    state: asNonEmptyString(llm.state) ?? det.state,
    country: asNonEmptyString(llm.country) ?? det.country,
    postalCode: asNonEmptyString(llm.postalCode) ?? det.postalCode,
    headline: asNonEmptyString(llm.headline) ?? det.headline,
    currentCompany: asNonEmptyString(llm.currentCompany) ?? det.currentCompany,
    yearsExperience: years,
    skills: dedupeStrings([...asStringArray(llm.skills), ...det.skills], 25),
    currentCtc: asNonEmptyString(llm.currentCtc) ?? det.currentCtc,
    expectedCtc: asNonEmptyString(llm.expectedCtc) ?? det.expectedCtc,
    noticePeriod: asNonEmptyString(llm.noticePeriod) ?? det.noticePeriod,
    highestDegree: asNonEmptyString(llm.highestDegree) ?? det.highestDegree,
    fieldOfStudy: asNonEmptyString(llm.fieldOfStudy) ?? det.fieldOfStudy,
    university: asNonEmptyString(llm.university) ?? det.university,
    graduationYear: asNonEmptyString(llm.graduationYear) ?? det.graduationYear,
    cgpaOrPercentage: asNonEmptyString(llm.cgpaOrPercentage) ?? det.cgpaOrPercentage,
    workAuthorization: asNonEmptyString(llm.workAuthorization) ?? det.workAuthorization,
    requiresSponsorship:
      typeof llm.requiresSponsorship === 'boolean' ? llm.requiresSponsorship : det.requiresSponsorship,
    willingToRelocate:
      typeof llm.willingToRelocate === 'boolean' ? llm.willingToRelocate : det.willingToRelocate,
    workModePreference: asNonEmptyString(llm.workModePreference) ?? det.workModePreference,
    linkedinUrl: asNonEmptyString(llm.linkedinUrl) ?? det.linkedinUrl,
    githubUrl: asNonEmptyString(llm.githubUrl) ?? det.githubUrl,
    portfolioUrl: asNonEmptyString(llm.portfolioUrl) ?? det.portfolioUrl,
    summary: asNonEmptyString(llm.summary) ?? det.summary,
    achievements: dedupeStrings([...asStringArray(llm.achievements), ...det.achievements], 15),
    preferredRoles: dedupeStrings([...asStringArray(llm.preferredRoles), ...det.preferredRoles], 10),
    preferredLocations: dedupeStrings(
      [...asStringArray(llm.preferredLocations), ...det.preferredLocations],
      10,
    ),
  };
}

export function computeResumeExtractionConfidence(det: ParsedResumeData): {
  confidence: number;
  lowConfidenceClusters: string[];
} {
  let score = 0;
  const lowConfidenceClusters: string[] = [];

  if (det.fullName && det.email && det.phone) score += 0.3;
  else lowConfidenceClusters.push('identity_contact');

  if (det.skills.length >= 3) score += 0.2;
  else lowConfidenceClusters.push('skills');

  if (det.highestDegree || det.university) score += 0.18;
  else lowConfidenceClusters.push('education');

  if (det.headline || (typeof det.yearsExperience === 'number' && det.yearsExperience > 0)) {
    score += 0.15;
  } else {
    lowConfidenceClusters.push('experience_headline');
  }

  if (det.location) score += 0.09;
  else lowConfidenceClusters.push('location');

  if (det.achievements.length > 0 || det.summary || det.linkedinUrl) score += 0.08;
  else lowConfidenceClusters.push('links_achievements');

  return {
    confidence: Number(Math.min(1, score).toFixed(2)),
    lowConfidenceClusters,
  };
}

export async function analyzeAndApplyResume(params: {
  store: DataStoreService;
  user: AuthUser;
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<{
  profile: CandidateProfile;
  extractedFields: string[];
  usedAiProvider?: string;
  extractionConfidence?: number;
  lowConfidenceClusters?: string[];
}> {
  const [{ text, links }, currentProfile, agentCfg] = await Promise.all([
    extractResumeTextAndLinks(params.buffer, params.filename, params.mimeType),
    params.store.getProfile(params.user),
    params.store.getDecryptedAgentConfig(params.user.id),
  ]);

  if (!text.trim() && links.length === 0) {
    return { profile: currentProfile, extractedFields: [], extractionConfidence: 0 };
  }

  const det = parseResumeDeterministically(text, links);
  const { confidence, lowConfidenceClusters } = computeResumeExtractionConfidence(det);
  let llmJson: Record<string, unknown> | null = null;
  let usedAiProvider: string | undefined;

  // ECC regex-vs-llm hybrid pattern: skip external LLM call if deterministic parser already achieved >=0.95 confidence
  if (confidence < 0.95 && agentCfg.provider !== 'builtin' && agentCfg.apiKey && text.trim()) {
    llmJson = await parseResumeJsonWithExternalAgent({
      provider: agentCfg.provider,
      model: agentCfg.model,
      baseUrl: agentCfg.baseUrl,
      apiKey: agentCfg.apiKey,
      resumeText: text,
      links,
    });
    if (llmJson) usedAiProvider = agentCfg.provider;
  }

  const parsed = mergeParsedWithLlm(det, llmJson);
  const patch: Partial<Omit<CandidateProfile, 'userId' | 'updatedAt'>> = {};
  const extractedFields: string[] = [];

  const applyStr = (key: keyof CandidateProfile, val: string | undefined, label: string) => {
    if (val && val.trim()) {
      (patch as Record<string, unknown>)[key] = val.trim();
      extractedFields.push(label);
    }
  };

  applyStr('fullName', parsed.fullName, 'Full Name');
  applyStr('email', parsed.email, 'Email');
  applyStr('phone', parsed.phone, 'Phone');
  applyStr('dateOfBirth', parsed.dateOfBirth, 'Date of Birth');
  applyStr('gender', parsed.gender, 'Gender');
  applyStr('nationality', parsed.nationality, 'Nationality');
  applyStr('languagesKnown', parsed.languagesKnown, 'Languages');
  applyStr('streetAddress', parsed.streetAddress, 'Street Address');
  applyStr('location', parsed.location, 'City');
  applyStr('state', parsed.state, 'State');
  applyStr('country', parsed.country, 'Country');
  applyStr('postalCode', parsed.postalCode, 'PIN Code');
  applyStr('headline', parsed.headline, 'Headline');
  applyStr('currentCompany', parsed.currentCompany, 'Current Company');
  applyStr('currentCtc', parsed.currentCtc, 'Current CTC');
  applyStr('expectedCtc', parsed.expectedCtc, 'Expected CTC');
  applyStr('noticePeriod', parsed.noticePeriod, 'Notice Period');
  applyStr('highestDegree', parsed.highestDegree, 'Degree');
  applyStr('fieldOfStudy', parsed.fieldOfStudy, 'Field of Study');
  applyStr('university', parsed.university, 'University');
  applyStr('graduationYear', parsed.graduationYear, 'Graduation Year');
  applyStr('cgpaOrPercentage', parsed.cgpaOrPercentage, 'CGPA');
  applyStr('workAuthorization', parsed.workAuthorization, 'Work Authorization');
  applyStr('workModePreference', parsed.workModePreference, 'Work Mode');
  applyStr('linkedinUrl', parsed.linkedinUrl, 'LinkedIn');
  applyStr('githubUrl', parsed.githubUrl, 'GitHub');
  applyStr('portfolioUrl', parsed.portfolioUrl, 'Portfolio');
  applyStr('summary', parsed.summary, 'Summary');

  if (typeof parsed.yearsExperience === 'number' && parsed.yearsExperience > 0) {
    patch.yearsExperience = parsed.yearsExperience;
    extractedFields.push('Experience Years');
  }
  if (typeof parsed.requiresSponsorship === 'boolean') {
    patch.requiresSponsorship = parsed.requiresSponsorship;
  }
  if (typeof parsed.willingToRelocate === 'boolean') {
    patch.willingToRelocate = parsed.willingToRelocate;
  }
  if (parsed.skills.length > 0) {
    patch.skills = parsed.skills;
    extractedFields.push(`Skills (${parsed.skills.length})`);
  }
  if (parsed.achievements.length > 0) {
    patch.achievements = parsed.achievements;
    extractedFields.push(`Achievements (${parsed.achievements.length})`);
  }
  if (parsed.preferredRoles.length > 0) {
    patch.preferredRoles = parsed.preferredRoles;
    extractedFields.push('Target Roles');
  }
  if (parsed.preferredLocations.length > 0) {
    patch.preferredLocations = parsed.preferredLocations;
    extractedFields.push('Preferred Locations');
  }

  if (Object.keys(patch).length === 0) {
    return {
      profile: currentProfile,
      extractedFields: [],
      extractionConfidence: confidence,
      lowConfidenceClusters,
    };
  }

  const updated = await params.store.upsertProfile(params.user, patch);
  return {
    profile: updated,
    extractedFields,
    usedAiProvider,
    extractionConfidence: confidence,
    lowConfidenceClusters,
  };
}
