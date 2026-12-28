/**
 * Reads the interview date and time out of a reply.
 *
 * All dates in the text are collected first. Dates about something else (when you applied, a deadline,
 * a cancelled slot) and dates in the past are dropped. The answer is only marked `sure` when one clear
 * date with one clear time is left. A missing time is never filled in.
 */

export interface ExtractedInterviewTime {
  iso: string | null;
  sure: boolean;
  matchedText: string;
  timeZoneUsed: string;
  /** The day (YYYY-MM-DD) when the reply names a date but no time. */
  dateOnly: string | null;
}

const DAY_MS = 86_400_000;
/** "20 December" without a year, read just after 20 December, is about the past and not next year. */
const MAX_DAYS_WITHOUT_YEAR = 200;
const MAX_DAYS_WITH_YEAR = 366;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY = 'mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';

interface Zone {
  offsetMinutes?: number;
  iana: string;
  label: string;
}

const FIXED_ZONES: Record<string, number> = {
  UTC: 0, GMT: 0, Z: 0, IST: 330, BST: 60, CET: 60, CEST: 120, EST: -300, EDT: -240, CST: -360, CDT: -300,
  MST: -420, MDT: -360, PST: -480, PDT: -420, SGT: 480, GST: 240, AEST: 600, AEDT: 660, JST: 540,
};
const PLACE_ZONES: Array<[RegExp, string, string]> = [
  [/^(?:ET|US eastern|eastern(?: standard| daylight)? time)$/i, 'America/New_York', 'ET'],
  [/^(?:CT|US central|central(?: standard| daylight)? time)$/i, 'America/Chicago', 'CT'],
  [/^(?:MT|US mountain|mountain(?: standard| daylight)? time)$/i, 'America/Denver', 'MT'],
  [/^(?:PT|US pacific|pacific(?: standard| daylight)? time)$/i, 'America/Los_Angeles', 'PT'],
  [/^(?:india|indian)(?: standard)? time$/i, 'Asia/Kolkata', 'IST'],
  [/^singapore time$/i, 'Asia/Singapore', 'SGT'],
  [/^dubai time$/i, 'Asia/Dubai', 'GST'],
  [/^(?:london|uk) time$/i, 'Europe/London', 'UK'],
  [/^(?:berlin|german|paris|amsterdam) time$/i, 'Europe/Berlin', 'CET'],
  [/^sydney time$/i, 'Australia/Sydney', 'AET'],
];
const NAMED_ZONE =
  '(?:US\\s+)?(?:eastern|central|mountain|pacific)(?:\\s+(?:standard|daylight))?\\s+time|(?:indian?)(?:\\s+standard)?\\s+time|(?:singapore|dubai|london|uk|berlin|german|paris|amsterdam|sydney)\\s+time';
const ZONE_AFTER_RE = new RegExp(
  `^\\s*[(\\[]?\\s*(?:(?:GMT|UTC)\\s*([+-])\\s*(\\d{1,2})(?::?(\\d{2}))?|(\\+)\\s?(\\d{2}):?(\\d{2})\\b|(-)(\\d{2}):(\\d{2})\\b|(CEST|AEST|AEDT|UTC|GMT|IST|BST|CET|EST|EDT|CST|CDT|MST|MDT|PST|PDT|SGT|GST|JST|ET|CT|MT|PT|Z|ist|gmt|utc|est|pst)\\b|(${NAMED_ZONE})\\b)`,
);
const ZONE_AFTER_NAME_RE = new RegExp(`^\\s*[(\\[]?\\s*(${NAMED_ZONE})\\b`, 'i');
const ZONE_ANYWHERE_RE = new RegExp(`\\b(CEST|AEST|AEDT|UTC|GMT|IST|BST|CET|EST|EDT|CDT|MDT|PST|PDT|SGT|JST)\\b`, 'g');

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function wallParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    year: Number(pick('year')),
    month: Number(pick('month')) - 1,
    day: Number(pick('day')),
    hour: Number(pick('hour')),
    minute: Number(pick('minute')),
    weekday: WEEKDAYS.indexOf(pick('weekday').toLowerCase().slice(0, 3)),
  };
}

function isRealDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month && d.getUTCDate() === day;
}

/** Turns a clock time at a place into a moment, summer time included. */
export function wallTimeToDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  zone: { offsetMinutes?: number; iana: string },
): Date | null {
  if (!isRealDate(year, month, day) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const wall = Date.UTC(year, month, day, hour, minute);
  if (zone.offsetMinutes !== undefined) return new Date(wall - zone.offsetMinutes * 60_000);
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const p = wallParts(new Date(guess), zone.iana);
    guess = wall - (Date.UTC(p.year, p.month, p.day, p.hour, p.minute) - guess);
  }
  return new Date(guess);
}

/** Reads the value of a date-and-time box ("2027-01-15T11:00") at the person's own time zone. */
export function parseLocalDateTime(value: string, timeZone: string): Date | null {
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  return wallTimeToDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), {
    iana: isValidTimeZone(timeZone) ? timeZone : 'UTC',
  });
}

/** Keeps only what the sender wrote now; the older email quoted below it is left out. */
export function stripQuotedReply(raw: string): string {
  let text = (raw || '').replace(/\r\n?/g, '\n');
  const cuts = [
    /\bOn\b(?=[^\n]*\d|\s[\s\S]{0,80}\d)(?:(?!\bOn\b)[\s\S]){4,220}?\bwrote:/,
    /-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}/i,
    /(?:^|\s)From:\s[\s\S]{2,200}?\b(?:Sent|Date):\s/,
    /_{10,}/,
  ];
  for (const re of cuts) {
    const m = text.match(re);
    if (m?.index === undefined) continue;
    const below = text.slice(m.index + m[0].length);
    // The answer can be written under the quoted email; then only the quoted lines (">") are dropped.
    text = /^\s*\n\s*>/.test(below) ? `${text.slice(0, m.index)}\n${below}` : text.slice(0, m.index);
  }
  return text
    .split('\n')
    .filter((line) => !/^\s*>/.test(line))
    .join('\n')
    .trim();
}

interface FoundDate {
  kind: 'full' | 'no_year' | 'relative' | 'weekday';
  start: number;
  end: number;
  text: string;
  year: number;
  month: number;
  day: number;
  unclear: boolean;
}

interface FoundTime {
  start: number;
  end: number;
  hour: number;
  minute: number;
  zone: Zone | null;
  unclear: boolean;
}

function readZoneAfter(after: string): { zone: Zone; length: number } | null {
  const m = after.match(ZONE_AFTER_RE) ?? null;
  if (m) {
    const sign = m[1] ?? m[4] ?? m[7];
    if (sign) {
      const minutes = Number(m[2] ?? m[5] ?? m[8]) * 60 + Number(m[3] ?? m[6] ?? m[9] ?? 0);
      return {
        zone: { offsetMinutes: sign === '-' ? -minutes : minutes, iana: 'UTC', label: m[0].trim() },
        length: m[0].length,
      };
    }
    const code = (m[10] ?? '').toUpperCase();
    if (code in FIXED_ZONES) {
      return {
        zone: { offsetMinutes: FIXED_ZONES[code], iana: 'UTC', label: code },
        length: m[0].length,
      };
    }
  }
  const name = (m?.[10] ?? m?.[11] ?? after.match(ZONE_AFTER_NAME_RE)?.[1] ?? '').replace(/\s+/g, ' ');
  const place = name ? PLACE_ZONES.find(([re]) => re.test(name)) : undefined;
  if (!place) return null;
  return { zone: { iana: place[1], label: place[2] }, length: after.indexOf(name.split(' ')[0]!) + name.length };
}

function findTimes(text: string): FoundTime[] {
  const out: FoundTime[] = [];
  const AP = '([ap])\\.?\\s?m\\b\\.?';
  const push = (start: number, end: number, hour: number, minute: number, unclear: boolean) => {
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return;
    if (out.some((t) => start < t.end && end > t.start)) return;
    const z = readZoneAfter(text.slice(end, end + 45));
    out.push({ start, end: end + (z?.length ?? 0), hour, minute, zone: z?.zone ?? null, unclear });
  };

  // 1500 hrs, 15:00 hours
  for (const m of text.matchAll(/(?<![\d:./-])([01]\d|2[0-3])[:.]?([0-5]\d)\s*(?:hrs?|hours)\b/gi)) {
    push(m.index, m.index + m[0].length, Number(m[1]), Number(m[2]), false);
  }
  // 11 am, 11:30 a.m., 15:00, 3-4 pm, 11:00 AM - 12:00 PM
  const clock = new RegExp(
    `(?<![\\d:./-])(\\d{1,2})(?:([:.])(\\d{2})(?::\\d{2})?)?(?:\\s*${AP})?` +
      `(?:\\s*(?:-|–|—|to|until|till|and)\\s*(\\d{1,2})(?:[:.](\\d{2}))?(?:\\s*${AP}|(?=\\s*(?:${'IST|EST|PST|GMT|UTC'})\\b)|(?<=:\\d{2})))?`,
    'gi',
  );
  for (const m of text.matchAll(clock)) {
    const [whole, h, sep, min, ap, endHour, , endAp] = m;
    const own = ap?.toLowerCase();
    const range = endHour !== undefined;
    const half = own ?? (range ? endAp?.toLowerCase() : undefined);
    if (!half && sep !== ':') continue;
    if (sep === '.' && !half) continue;
    let hour = Number(h);
    let unclear = false;
    if (half) {
      if (hour > 12 || hour === 0) {
        if (hour > 23 || own) continue;
      } else {
        const isPm = half === 'p';
        hour = (hour % 12) + (isPm ? 12 : 0);
        // "11-1 pm" starts at 11 in the morning.
        if (!own && isPm && Number(h) % 12 > Number(endHour) % 12) hour -= 12;
      }
    } else if (hour >= 1 && hour <= 7) {
      // "at 3:00" is almost surely the afternoon, but nobody said so.
      hour += 12;
      unclear = true;
    }
    push(m.index, m.index + whole.length, hour, min ? Number(min) : 0, unclear);
  }
  for (const m of text.matchAll(/\b(?:12\s*)?(?:noon|midday)\b/gi)) {
    push(m.index, m.index + m[0].length, 12, 0, false);
  }
  return out.sort((a, b) => a.start - b.start);
}

function findDates(text: string, now: ReturnType<typeof wallParts>): FoundDate[] {
  const out: FoundDate[] = [];
  const push = (d: FoundDate) => {
    if (out.some((x) => d.start < x.end && d.end > x.start)) return;
    if (isRealDate(d.year, d.month, d.day)) out.push(d);
  };
  const addDays = (days: number) => {
    const d = new Date(Date.UTC(now.year, now.month, now.day + days));
    return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
  };
  const at = (m: RegExpMatchArray) => ({
    start: m.index!,
    end: m.index! + m[0].length,
    text: m[0].trim(),
  });
  const monthIndex = (raw: string) => MONTHS.indexOf(raw.slice(0, 3).toLowerCase());

  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) {
    push({ kind: 'full', ...at(m), year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]), unclear: false });
  }
  for (const m of text.matchAll(/(?<![\d./-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/-])/g)) {
    let day = Number(m[1]);
    let month = Number(m[3]);
    if (month > 12 && day <= 12) [day, month] = [month, day];
    push({
      kind: 'full',
      ...at(m),
      year: m[4]!.length === 2 ? 2000 + Number(m[4]) : Number(m[4]),
      month: month - 1,
      day,
      unclear: day <= 12 && month <= 12 && day !== month,
    });
  }
  const dayFirst = new RegExp(`(?<![\\d:./-])(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?[\\s-]+(${MONTH})\\b\\.?(?:[\\s,-]+(\\d{4})(?!\\d))?`, 'gi');
  for (const m of text.matchAll(dayFirst)) {
    push({
      kind: m[3] ? 'full' : 'no_year',
      ...at(m),
      year: m[3] ? Number(m[3]) : now.year,
      month: monthIndex(m[2]!),
      day: Number(m[1]),
      unclear: false,
    });
  }
  const monthFirst = new RegExp(
    `\\b(${MONTH})\\b\\.?\\s+(\\d{1,2})(?!\\d|[:.]\\d|\\s*[ap]\\.?m\\b)(?:st|nd|rd|th)?(?:[\\s,]+(\\d{4})(?!\\d|\\s*(?:hrs|hours)))?`,
    'gi',
  );
  for (const m of text.matchAll(monthFirst)) {
    push({
      kind: m[3] ? 'full' : 'no_year',
      ...at(m),
      year: m[3] ? Number(m[3]) : now.year,
      month: monthIndex(m[1]!),
      day: Number(m[2]),
      unclear: false,
    });
  }
  for (const m of text.matchAll(/\b(day\s+after\s+tomorrow|tomorrow|today|tonight)\b/gi)) {
    const word = m[1]!.toLowerCase();
    const days = word.startsWith('day') ? 2 : word === 'tomorrow' ? 1 : 0;
    push({ kind: 'relative', ...at(m), ...addDays(days), unclear: false });
  }
  for (const m of text.matchAll(new RegExp(`\\b(?:(?:next|this|coming)\\s+)?(${WEEKDAY})\\b`, 'gi'))) {
    const target = WEEKDAYS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    // A weekday written beside a date belongs to that date and is only used to double-check it.
    const partner = out.find(
      (d) =>
        (d.start >= m.index! + m[0].length && d.start - (m.index! + m[0].length) <= 9) ||
        (m.index! >= d.end && m.index! - d.end <= 4),
    );
    if (partner) {
      if (partner.kind !== 'weekday' && partner.kind !== 'no_year') {
        const real = new Date(Date.UTC(partner.year, partner.month, partner.day)).getUTCDay();
        if (real !== target) partner.unclear = true;
      }
      continue;
    }
    push({ kind: 'weekday', ...at(m), ...addDays(((target - now.weekday + 6) % 7) + 1), unclear: true });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Places where one sentence ends. The dots in "11 a.m." and "No. 4" are not ends. */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (const m of text.matchAll(/[.!?;](?=\s+[\p{L}\d("'])/gu)) {
    const before = text.slice(Math.max(0, m.index - 5), m.index + 1);
    const next = text.slice(m.index + 1).trimStart();
    if (/\b(?:[ap]\.?\s?m|no|mr|mrs|ms|dr|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.$/i.test(before)) {
      // "at 11 a.m. IST" goes on; "at 11 a.m. We will call" does not.
      if (!/^(?:We|You|Please|The|This|Your|Our|I|If|Let|Thanks?|Kindly|It|My|Do|Can|Join|New)\b/.test(next)) continue;
    }
    ends.push(m.index);
  }
  return ends;
}

const ABOUT_INTERVIEW =
  'interview|call|meet(?:ing)?|slots?|schedul\\w*|available|availability|free|talk|speak|chat|discuss(?:ion)?|round|invit\\w*|connect|zoom|teams|new\\s+(?:date|time)';
const ABOUT_INTERVIEW_RE = new RegExp(`\\b(?:${ABOUT_INTERVIEW})\\b`, 'i');
const OTHER_BEFORE_RE =
  /\b(?:applied|applying|application|received|submitted|posted|joining|start(?:ing)?\s+date|deadline|last\s+date|due|valid|dated|instead\s+of|(?:rescheduled|moved|shifted)\s+from|not\s+available|unavailable|can(?:no|')?t\s+(?:make|do)|sent)\b/gi;
const LIMIT_BEFORE_RE = /\b(?:by|before|until|till|since)\s+(?:the\s+)?$/i;
const OTHER_AFTER_RE =
  /\b(?:you\s+applied|cancel+ed|called\s+off|postponed|no\s+longer|(?:is|was|does|will)\s*(?:not|n't)\s+(?:possible|work|available|happen)|we\s+received)\b/i;

export function extractInterviewTime(
  rawText: string,
  now = new Date(),
  defaultTimeZone = 'UTC',
): ExtractedInterviewTime {
  const iana = isValidTimeZone(defaultTimeZone) ? defaultTimeZone : 'UTC';
  const none: ExtractedInterviewTime = {
    iso: null,
    sure: false,
    matchedText: '',
    timeZoneUsed: iana,
    dateOnly: null,
  };
  const text = stripQuotedReply(rawText).replace(/\s+/g, ' ').trim();
  if (!text) return none;

  const today = wallParts(now, iana);
  const todayUtc = Date.UTC(today.year, today.month, today.day);
  const dates = findDates(text, today);
  if (dates.length === 0) return none;
  const times = findTimes(text).filter((t) => !dates.some((d) => t.start < d.end && t.end > d.start));
  const ends = sentenceEnds(text);
  const endBetween = (a: number, b: number) => ends.some((e) => e >= a && e < b);
  const dateBetween = (a: number, b: number) => dates.some((d) => d.start >= a && d.end <= b);

  // "All times are in EST."
  const zonesNamed = new Set([...text.matchAll(ZONE_ANYWHERE_RE)].map((m) => m[1]!));
  const onlyZone = zonesNamed.size === 1 ? [...zonesNamed][0]! : '';

  const timeFor = (d: FoundDate): FoundTime | null => {
    const before = times
      .filter((t) => t.end <= d.start && !endBetween(t.end, d.start) && !dateBetween(t.end, d.start))
      .at(-1);
    const after = times.find(
      (t) => t.start >= d.end && !endBetween(d.end, t.start) && !dateBetween(d.end, t.start),
    );
    // "3 pm on 15 January"
    if (before && /^[\s,)]*(?:on\s+)?(?:\w+day,?\s+)?(?:the\s+)?$/i.test(text.slice(before.end, d.start))) return before;
    if (after) return after;
    if (before) return before;
    // "Date: 15 January. Time: 11 AM."
    const labelled = times.find((t) => t.start >= d.end && t.start - d.end <= 40 && !dateBetween(d.end, t.start));
    return labelled && /\btime\b/i.test(text.slice(d.end, labelled.start)) ? labelled : null;
  };

  const candidates = dates.flatMap((d, i) => {
    const from = Math.max(dates[i - 1]?.end ?? 0, ...ends.filter((e) => e < d.start).map((e) => e + 1), 0);
    const to = Math.min(dates[i + 1]?.start ?? text.length, ...ends.filter((e) => e >= d.end), text.length);
    const before = text.slice(from, d.start);
    const after = text.slice(d.end, to);
    const lastOther = [...before.matchAll(OTHER_BEFORE_RE)].at(-1);
    const aboutOther = lastOther
      ? !ABOUT_INTERVIEW_RE.test(before.slice(lastOther.index + lastOther[0].length)) ||
        /(?:not\s+available|unavailable|from|of|make|do)$/i.test(lastOther[0])
      : false;
    if (aboutOther || LIMIT_BEFORE_RE.test(before) || OTHER_AFTER_RE.test(after)) return [];

    const time = timeFor(d);
    const zone: Zone =
      time?.zone ??
      (onlyZone
        ? { offsetMinutes: FIXED_ZONES[onlyZone], iana: 'UTC', label: onlyZone }
        : { iana, label: iana });
    let year = d.year;
    const moment = () =>
      time ? wallTimeToDate(year, d.month, d.day, time.hour, time.minute, zone) : null;
    const isPast = () => {
      const m = moment();
      return m ? m.getTime() < now.getTime() : Date.UTC(year, d.month, d.day) < todayUtc;
    };
    if (d.kind === 'no_year' && isPast()) year += 1;
    if (!isRealDate(year, d.month, d.day) || isPast()) return [];
    const daysAhead = (Date.UTC(year, d.month, d.day) - todayUtc) / DAY_MS;
    if (daysAhead > (d.kind === 'full' ? MAX_DAYS_WITH_YEAR : MAX_DAYS_WITHOUT_YEAR)) return [];

    const aboutInterview = ABOUT_INTERVIEW_RE.test(before) || ABOUT_INTERVIEW_RE.test(after);
    // A day without a time only counts when the sentence is about talking to you.
    if (!time && !aboutInterview) return [];
    return [
      {
        date: d,
        time,
        at: moment(),
        day: `${year}-${String(d.month + 1).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`,
        zone,
        score: (time ? 3 : 0) + (aboutInterview ? 2 : 0) + (d.kind === 'weekday' ? 0 : 1),
      },
    ];
  });
  const best = [...candidates].sort((a, b) => b.score - a.score || a.date.start - b.date.start)[0];
  if (!best) return none;

  if (!best.at || !best.time) {
    return { ...none, matchedText: best.date.text, dateOnly: best.day };
  }
  const otherChoice = candidates.some((c) => c !== best && c.at && c.at.getTime() !== best.at!.getTime());
  const start = Math.min(best.date.start, best.time.start);
  const end = Math.max(best.date.end, best.time.end);
  return {
    iso: best.at.toISOString(),
    sure: !best.date.unclear && !best.time.unclear && !otherChoice,
    matchedText: text.slice(start, Math.min(end, start + 120)).trim(),
    timeZoneUsed: best.zone.label,
    dateOnly: null,
  };
}
