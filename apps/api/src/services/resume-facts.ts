/**
 * Reads single facts from the text of a resume, for every kind of job and layout.
 * A fact that is not clear stays empty: an empty box is better than a wrong answer on a job form.
 */

export const TITLE_NOUNS =
  'engineer|developer|programmer|architect|designer|analyst|scientist|administrator|specialist|consultant|manager|executive|officer|coordinator|co-ordinator|supervisor|director|head|lead|assistant|associate|representative|accountant|auditor|cashier|clerk|teacher|lecturer|professor|tutor|trainer|counsell?or|nurse|doctor|physician|pharmacist|therapist|technician|mechanic|electrician|operator|driver|chef|cook|steward|receptionist|secretary|recruiter|marketer|writer|editor|journalist|photographer|animator|lawyer|advocate|paralegal|planner|buyer|merchandiser|surveyor|inspector|tester|sde|sdet|intern|trainee|apprentice|agent|banker|librarian|researcher|strategist|producer|stylist|beautician|captain|warden|guard|welder|fitter';
const TITLE_RE = new RegExp(`\\b(?:${TITLE_NOUNS})s?\\b`, 'i');
const TITLE_AT_END_RE = new RegExp(`\\b(?:${TITLE_NOUNS})(?:\\s*(?:I{1,3}|[123]|\\([^)]{2,25}\\)))?$`, 'i');
const COMPANY_WORD_RE =
  /\b(?:pvt|private|ltd|limited|llp|llc|inc|corp|corporation|company|co\.|technologies|technology|solutions|systems|labs?|services|group|industries|enterprises|traders|sons|hospital|clinic|school|college|university|institute|bank|media|studios?|agency|foundation|hotels?|motors|foods|software|consultancy)\b/i;
const INTERN_RE = /\b(?:intern|interns|internship|apprentice(?:ship)?)\b/i;
const NOT_A_NAME_RE =
  /\b(?:resume|curriculum|vitae|cv|contact|profile|summary|objective|skills?|experience|education|address|phone|mobile|email|india|university|college|school|institute|board|languages?|references?|declaration|personal|details|projects?|page|of|the|and|for|with|in)\b/i;

const MONTH_NAMES = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const POINT = `(?:(?:${MONTH_NAMES})\\.?[\\s,'’-]*(?:19|20)?\\d{2}(?!\\d)|(?:0?[1-9]|1[0-2])\\s*[/.-]\\s*(?:19|20)\\d{2}|(?:19|20)\\d{2})`;
const NOW_WORDS = 'present|current(?:ly)?|now|ongoing|(?:till|to|until)\\s*(?:date|now|present)|date|today';
const RANGE_RE = new RegExp(`(${POINT})\\s*(?:[-–—]+|\\bto\\b|\\btill\\b|\\buntil\\b)\\s*(?:to\\s+)?(${POINT}|${NOW_WORDS})`, 'gi');

const MONTH_INDEX = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function toMonth(raw: string, isEnd: boolean, now: Date): { month: number; exact: boolean } | null {
  const s = raw.trim().toLowerCase();
  const nowMonth = now.getFullYear() * 12 + now.getMonth();
  if (new RegExp(`^(?:${NOW_WORDS})$`, 'i').test(s)) return { month: nowMonth, exact: true };
  const yearRaw = s.match(/(\d{4}|\d{2})$/)?.[1];
  if (!yearRaw) return null;
  const year = yearRaw.length === 4 ? Number(yearRaw) : 2000 + Number(yearRaw);
  if (year < 1960 || year > now.getFullYear() + 1) return null;
  const named = MONTH_INDEX.indexOf(s.slice(0, 3));
  if (named >= 0) return { month: year * 12 + named, exact: true };
  const numbered = s.match(/^(\d{1,2})\s*[/.-]/);
  if (numbered) return { month: year * 12 + Number(numbered[1]) - 1, exact: true };
  // Only a year: "2017 - 2019" is taken as January to January, about two years.
  return { month: isEnd && year === now.getFullYear() ? nowMonth : year * 12, exact: false };
}

export interface WorkPeriod {
  from: number;
  to: number;
  exact: boolean;
  isNow: boolean;
  internship: boolean;
  /** Line where the dates stand. */
  line: number;
}

export function readWorkPeriods(lines: string[], now = new Date()): WorkPeriod[] {
  const periods: WorkPeriod[] = [];
  let previousLine = -1;
  lines.forEach((line, i) => {
    for (const m of line.matchAll(RANGE_RE)) {
      const from = toMonth(m[1]!, false, now);
      const to = toMonth(m[2]!, true, now);
      if (!from || !to || to.month < from.month) continue;
      // What belongs to this job: the lines since the last dates (at most 3), and a title right after.
      const entry = lines.slice(Math.max(previousLine + 1, i - 3), i + 1).join(' ');
      const next = lines[i + 1] ?? '';
      periods.push({
        from: from.month,
        to: to.month,
        exact: from.exact && to.exact,
        isNow: !/\d/.test(m[2]!),
        internship: INTERN_RE.test(entry) || (!TITLE_RE.test(entry) && next.length < 60 && INTERN_RE.test(next)),
        line: i,
      });
    }
    if (periods.at(-1)?.line === i) previousLine = i;
  });
  return periods;
}

/** Full years of real work. Internships do not count, and overlapping jobs count once. */
export function sumWorkYears(periods: WorkPeriod[]): number {
  const jobs = periods.filter((p) => !p.internship).sort((a, b) => a.from - b.from);
  let months = 0;
  let coveredTo = -Infinity;
  for (const job of jobs) {
    // Both named months were worked, so "Jan 2021 - Dec 2021" is a full year.
    const end = job.to + (job.exact ? 1 : 0);
    const start = Math.max(job.from, coveredTo);
    if (end > start) months += end - start;
    coveredTo = Math.max(coveredTo, end);
  }
  return Math.floor(months / 12);
}

function toTitleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_m, before: string, letter: string) => before + letter.toUpperCase());
}

export function looksLikeJobTitle(raw: string): boolean {
  const s = raw.trim();
  return s.length >= 3 && s.length <= 60 && s.split(/\s+/).length <= 7 && TITLE_AT_END_RE.test(s) && !/[.@:]\s*$/.test(s);
}

export function readName(
  lines: string[],
  email: string,
  isHeading: (line: string) => boolean,
  isListed: (line: string) => boolean,
): string | undefined {
  const labelled = lines
    .map((l) => l.match(/^(?:full\s+)?name\s*[:\-–]\s*([A-Za-z][A-Za-z.'\s-]{2,45})$/i)?.[1])
    .find(Boolean);
  if (labelled) return tidyName(labelled);

  const mailbox = (email.split('@')[0] ?? '').toLowerCase();
  const inMailbox = (word: string) => word.length >= 3 && mailbox.includes(word.toLowerCase());
  let best: { name: string; score: number } | null = null;
  lines.forEach((line, i) => {
    const cleaned = line
      .replace(/\s+\S+@\S+.*$/, '')
      .replace(/[|•·].*$/, '')
      .replace(/\s+[+\d(].*$/, '')
      .replace(/^(?:mr|mrs|ms|dr)\.?\s+/i, '')
      .trim();
    const isWordLine = (s: string) => /^[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3}$/.test(s) && s.length <= 45;
    const usable = (s: string) => isWordLine(s) && !isHeading(s) && !NOT_A_NAME_RE.test(s) && !TITLE_RE.test(s);
    if (!usable(cleaned)) return;
    let name = cleaned;
    if (!/\s/.test(name)) {
      // A big name is often printed on two lines: "Arjun" and "Mehta".
      const next = (lines[i + 1] ?? '').trim();
      if (/\s/.test(next) || !usable(next)) {
        if (!inMailbox(name) || i > 3) return;
      } else if (i <= 1 || (inMailbox(name) && inMailbox(next))) {
        name = `${name} ${next}`;
      } else return;
    }
    const words = name.split(/\s+/);
    if (!words.every((w) => /^[A-Z]/.test(w))) return;
    const matches = words.filter(inMailbox).length;
    if (matches === 0 && (isListed(line) || COMPANY_WORD_RE.test(name) || i > 9)) return;
    const score = matches * 4 + (i < 6 ? 3 - i * 0.3 : 0) + (words.length >= 2 ? 1 : 0);
    if (score > 0 && (!best || score > best.score)) best = { name, score };
  });
  return best ? tidyName((best as { name: string }).name) : undefined;
}

function tidyName(raw: string): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  return s === s.toUpperCase() || s === s.toLowerCase() ? toTitleCase(s) : s;
}

/** The job of the person: printed under the name, else the newest job, else what they are looking for. */
export function readHeadline(params: {
  header: string[];
  name?: string;
  experience: string[];
  objective: string[];
}): string | undefined {
  const tidy = (raw: string) => {
    const s = raw.replace(/\s+/g, ' ').trim();
    return s === s.toLowerCase() || (s === s.toUpperCase() && s.length > 5) ? toTitleCase(s) : s;
  };
  for (const line of params.header.slice(0, 40)) {
    if (params.name && line.toLowerCase() === params.name.toLowerCase()) continue;
    const part = line.split(/\s*[|•·]\s*/).find((p) => looksLikeJobTitle(p));
    if (part) return tidy(part);
  }
  const wanted = params.objective
    .join(' ')
    .match(
      new RegExp(
        `\\b(?:looking\\s+for|seeking|to\\s+work\\s+as|to\\s+obtain|position\\s+(?:as|of)|role\\s+(?:as|of)|aspiring|career\\s+as)\\s+(?:an?\\s+)?((?:[A-Za-z/+.#-]+\\s+){0,4}?(?:${TITLE_NOUNS}))\\b`,
        'i',
      ),
    )?.[1];
  const jobTitle = params.experience
    .slice(0, 5)
    .flatMap((l) => l.split(/\s*[|•·,(]\s*|\s+[-–—]\s+|\s+at\s+/i))
    .find((p) => looksLikeJobTitle(p));
  if (jobTitle && !INTERN_RE.test(jobTitle)) return tidy(jobTitle);
  if (wanted) return tidy(wanted);
  return jobTitle ? tidy(jobTitle) : undefined;
}

export function readCompany(experience: string[], isPlace: (s: string) => boolean): string | undefined {
  const firstDate = readWorkPeriods(experience)[0]?.line ?? -1;
  // Title and company stand before the dates, or right after them when the dates come first.
  const entry = firstDate <= 0 ? experience.slice(0, 3) : experience.slice(Math.max(0, firstDate - 3), firstDate + 1);
  const parts = entry
    .filter((l) => l.length <= 110 && !/^[•●▪*]/.test(l))
    .map((l) => l.replace(RANGE_RE, ' ').replace(/\(\s*\)/g, ' ').replace(/\b(?:from|since)\s.{0,20}$/i, ' '))
    .flatMap((l) => l.split(/\s*[|•·,]\s*|\s+[-–—]\s+|\s+at\s+/i))
    .map((p) => p.replace(/^[\s(–—-]+|[\s().,–—-]+$/g, '').trim())
    .filter((p) => p.length >= 2 && p.length <= 60 && /^[A-Z0-9]/.test(p) && p.split(/\s+/).length <= 7);
  const usable = parts.filter((p) => !isPlace(p) && !/^\d+$/.test(p));
  return usable.find((p) => COMPANY_WORD_RE.test(p)) ?? usable.find((p) => !TITLE_RE.test(p));
}

const DEGREES: Array<{ re: RegExp; rank: number }> = [
  { re: /\bPh\.?\s?D\b\.?|\bDoctor(?:ate)?\s+of\s+[A-Z][a-z]+/, rank: 5 },
  {
    re: /\bM\.?\s?Tech\b\.?|\bM\.?\s?Sc\b\.?|\bM\.?\s?Com\b\.?|\bM\.?\s?Ed\b\.?|\bM\.?\s?Pharm(?:a|acy)?\b\.?|\bM\.?\s?Phil\b\.?|\bM\.?\s?Des\b\.?|\bMCA\b|\bMBA\b|\bPGDM\b|\bLL\.?M\b\.?|\bMSW\b|\bMDS\b|\b[Mm]aster(?:'?s)?(?:\s+(?:of|in)\s+[A-Za-z]+)?(?:\s+Administration|\s+Applications?)?|(?<![A-Za-z.])M\.?[AES]\.(?![A-Za-z])|(?<![A-Za-z.])M[AES](?![A-Za-z.])/i,
    rank: 4,
  },
  {
    re: /\bB\.?\s?Tech\b\.?|\bB\.?\s?Sc\b\.?|\bB\.?\s?Com\b\.?|\bB\.?\s?Ed\b\.?|\bB\.?\s?Pharm(?:a|acy)?\b\.?|\bB\.?\s?Arch\b\.?|\bB\.?\s?Des\b\.?|\bBCA\b|\bBBA\b|\bBMS\b|\bBHM\b|\bBDS\b|\bMBBS\b|\bBAMS\b|\bBHMS\b|\bLL\.?B\b\.?|\bBSW\b|\bBFA\b|\b[Bb]achelor(?:'?s)?(?:\s+(?:of|in)\s+[A-Za-z]+)?(?:\s+Administration|\s+Applications?)?|(?<![A-Za-z.])B\.?[AES]\.(?![A-Za-z])|(?<![A-Za-z.])B[AES](?![A-Za-z.])/i,
    rank: 3,
  },
  { re: /\b(?:post\s*graduate\s+|advanced\s+)?diploma\b|\bGNM\b|\bANM\b|\bITI\b/i, rank: 2 },
];

export function readDegree(education: string[]): { degree?: string; field?: string; line?: string } {
  let best: { degree: string; field?: string; line: string; rank: number } | null = null;
  for (const line of education) {
    for (const { re, rank } of DEGREES) {
      const m = line.match(re);
      // The short ones ("BE", "MA", "ITI") must be capitals: "me" and "be" are ordinary words.
      if (!m || (m[0].replace(/\W/g, '').length <= 3 && m[0] !== m[0].toUpperCase() && !/^[BM]\.?\s?(?:Ed|Sc)\b|^Ph/.test(m[0]))) continue;
      if (best && best.rank >= rank) break;
      const after = line.slice(m.index! + m[0].length);
      const field = after
        .replace(/^[\s,:.(–—-]*(?:in|of)?\s+|^[\s,:(–—-]+/i, '')
        .split(/\s*[,|()–—]\s*|\s+-\s+|\s+from\s+|\s+at\s+|\s*\d/i)[0]!
        .replace(/[.)\s]+$/, '')
        .trim();
      const isField =
        field.length >= 3 &&
        field.split(/\s+/).length <= 6 &&
        /^[A-Z]/.test(field) &&
        !/\b(?:university|college|institute|school|board|IIT|NIT|IIIT|BITS|percentage|cgpa|year)\b/i.test(field);
      best = { degree: m[0].replace(/\s+/g, ' ').trim(), field: isField ? field : undefined, line, rank };
      break;
    }
  }
  return best ? { degree: (best as { degree: string }).degree, field: (best as { field?: string }).field, line: (best as { line: string }).line } : {};
}

const STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

/** "Nagpur, Maharashtra" for every Indian city, also one that is not in the list of big cities. */
export function readIndianPlace(text: string): { city: string; state: string } | null {
  const m = text.match(new RegExp(`\\b([A-Z][a-z]+(?:\\s[A-Z][a-z]+)?),?\\s+(${STATES.join('|')})\\b`));
  return m ? { city: m[1]!, state: m[2]! } : null;
}
