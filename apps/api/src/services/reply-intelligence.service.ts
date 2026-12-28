import type { CandidateProfile, EmailOutreachItem, EmailReplyCategory } from '../types.js';

export interface ReplyClassification {
  category: EmailReplyCategory;
  suggestedReply: string;
  meetingUrl: string;
  interviewAt: string | null;
  interviewTimeSure: boolean;
  interviewTimeMatchedText: string;
}

export interface ExtractedInterviewTime {
  iso: string | null;
  sure: boolean;
  matchedText: string;
  timeZoneUsed: string;
}

const INTERVIEW_RE =
  /\b(interview|quick call|intro(?:ductory)? call|phone screen|technical round|schedule a (?:call|chat|meeting)|availability|slot|zoom|google meet|meet\.google|teams\.microsoft|calendly)\b/i;
const ASSESSMENT_RE =
  /\b(assessment|coding test|assignment|take[- ]?home|hackerrank|codility|leetcode|technical task|challenge link)\b/i;
const REJECTION_RE =
  /\b(unfortunately|regret to inform|not moving forward|decided to proceed with other|other candidates|position has been filled|not a fit|unable to proceed)\b/i;
const OOO_RE =
  /\b(out of office|auto[- ]?reply|automatic reply|on vacation|away from (?:my )?(?:desk|email)|limited access to email)\b/i;
const QUESTION_RE =
  /\b(notice period|expected ctc|current ctc|salary expectation|relocat|earliest start|years of experience|share your|could you confirm|\?)/i;

const MEETING_URL_RE =
  /https?:\/\/(?:meet\.google\.com\/[a-z0-9-]+|[\w.-]*zoom\.us\/j\/\d+[^\s<>")']*|(?:teams\.microsoft\.com|calendly\.com)\/[^\s<>")']+)/i;

export function extractMeetingUrl(text: string): string {
  const m = text.match(MEETING_URL_RE);
  return m?.[0]?.trim().replace(/[.,;)]$/, '') ?? '';
}

const MONTHS_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const WEEKDAYS_MAP: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const TZ_SPEC_MAP: Record<string, { offsetMinutes?: number; iana?: string }> = {
  UTC: { offsetMinutes: 0 },
  GMT: { offsetMinutes: 0 },
  Z: { offsetMinutes: 0 },
  IST: { offsetMinutes: 330 },
  BST: { offsetMinutes: 60 },
  CET: { offsetMinutes: 60 },
  CEST: { offsetMinutes: 120 },
  EST: { offsetMinutes: -300 },
  EDT: { offsetMinutes: -240 },
  ET: { iana: 'America/New_York' },
  CST: { offsetMinutes: -360 },
  CDT: { offsetMinutes: -300 },
  CT: { iana: 'America/Chicago' },
  MST: { offsetMinutes: -420 },
  MDT: { offsetMinutes: -360 },
  MT: { iana: 'America/Denver' },
  PST: { offsetMinutes: -480 },
  PDT: { offsetMinutes: -420 },
  PT: { iana: 'America/Los_Angeles' },
};

const TZ_TOKEN_PATTERN = '(?:IST|UTC|GMT|BST|CEST|CET|EDT|EST|ET|CDT|CST|CT|MDT|MST|MT|PDT|PST|PT|Z|[+-]\\d{2}:?\\d{2})';

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function getLocalWallParts(date: Date, timeZone: string): {
  year: number;
  month: number; // 0..11
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0=Sun..6=Sat
} {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const rawHour = Number(pick('hour') || '0');
  const wdStr = pick('weekday').toLowerCase().slice(0, 3);
  return {
    year: Number(pick('year') || date.getUTCFullYear()),
    month: Math.max(0, Math.min(11, Number(pick('month') || '1') - 1)),
    day: Number(pick('day') || date.getUTCDate()),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(pick('minute') || '0'),
    weekday: WEEKDAYS_MAP[wdStr] ?? date.getUTCDay(),
  };
}

function isValidCalendarDate(year: number, monthIdx: number, day: number): boolean {
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, monthIdx, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === monthIdx &&
    check.getUTCDate() === day
  );
}

function resolveZoneSpec(rawTz: string | undefined, defaultTimeZone: string): {
  offsetMinutes?: number;
  iana: string;
  label: string;
} {
  const token = (rawTz ?? '').trim().toUpperCase();
  if (token) {
    if (TZ_SPEC_MAP[token]) {
      const spec = TZ_SPEC_MAP[token]!;
      return {
        offsetMinutes: spec.offsetMinutes,
        iana: spec.iana ?? (token === 'IST' ? 'Asia/Kolkata' : 'UTC'),
        label: token,
      };
    }
    const offsetMatch = token.match(/^([+-])(\d{2}):?(\d{2})$/);
    if (offsetMatch?.[1] && offsetMatch[2] && offsetMatch[3]) {
      const sign = offsetMatch[1] === '-' ? -1 : 1;
      const mins = sign * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]));
      return { offsetMinutes: mins, iana: 'UTC', label: token };
    }
  }
  const safeDefault = isValidTimeZone(defaultTimeZone) ? defaultTimeZone : 'UTC';
  return { iana: safeDefault, label: safeDefault };
}

function zonedWallTimeToUtc(
  year: number,
  monthIdx: number,
  day: number,
  hour: number,
  minute: number,
  zone: { offsetMinutes?: number; iana: string },
): Date | null {
  if (!isValidCalendarDate(year, monthIdx, day) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  const wallAsUtcMs = Date.UTC(year, monthIdx, day, hour, minute, 0);
  if (zone.offsetMinutes !== undefined) {
    return new Date(wallAsUtcMs - zone.offsetMinutes * 60_000);
  }
  // DST-accurate two-pass wall-time -> UTC resolution using Intl.DateTimeFormat
  let guess = wallAsUtcMs;
  for (let i = 0; i < 2; i++) {
    const parts = getLocalWallParts(new Date(guess), zone.iana);
    const localAsUtcMs = Date.UTC(parts.year, parts.month, parts.day, parts.hour, parts.minute, 0);
    const offsetMs = localAsUtcMs - guess;
    guess = wallAsUtcMs - offsetMs;
  }
  return new Date(guess);
}

function parseClockTime(raw: string): { hour: number; minute: number; tz?: string; matched: string } | null {
  const m = raw.match(
    new RegExp(`\\b(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?(?:\\s+(${TZ_TOKEN_PATTERN}))?\\b`, 'i'),
  );
  if (!m?.[1]) return null;
  const hasColon = m[2] !== undefined;
  const hasAmPm = Boolean(m[3]);
  // Avoid mistaking standalone bare numbers (e.g. "2027" or "15") for hours
  if (!hasColon && !hasAmPm) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && hour < 12) hour += 12;
  if (ap === 'am' && hour === 12) hour = 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute, tz: m[4], matched: m[0] };
}

function parseTrailingTime(after: string): { hour: number; minute: number; tz?: string; hasTime: boolean } {
  const trimmed = after.slice(0, 48);
  const direct = trimmed.match(
    new RegExp(`^\\s*(?:,\\s*|at\\s+|@\\s+|T)?(\\d{1,2})(?::(\\d{2}))?(?::\\d{2})?\\s*(am|pm)?(?:\\s*(${TZ_TOKEN_PATTERN}))?`, 'i'),
  );
  if (direct?.[1]) {
    const hasColon = direct[2] !== undefined;
    const hasAmPm = Boolean(direct[3]);
    if (hasColon || hasAmPm) {
      let hour = Number(direct[1]);
      const minute = direct[2] ? Number(direct[2]) : 0;
      const ap = direct[3]?.toLowerCase();
      if (ap === 'pm' && hour < 12) hour += 12;
      if (ap === 'am' && hour === 12) hour = 0;
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return { hour, minute, tz: direct[4], hasTime: true };
      }
    }
  }
  return { hour: 10, minute: 0, hasTime: false };
}

export function extractInterviewTime(
  text: string,
  fallbackDate = new Date(),
  defaultTimeZone = 'UTC',
): ExtractedInterviewTime {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  const safeDefaultTz = isValidTimeZone(defaultTimeZone) ? defaultTimeZone : 'UTC';
  if (!clean) {
    return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
  }

  const refWall = getLocalWallParts(fallbackDate, safeDefaultTz);

  // 1. Explicit ISO date (YYYY-MM-DD[T ]HH:mm[:ss][Z|TZ])
  const isoMatch = clean.match(/\b(\d{4})-(\d{2})-(\d{2})(?=[\sT,.;:!?)]|$)/);
  if (isoMatch?.[1] && isoMatch[2] && isoMatch[3]) {
    const year = Number(isoMatch[1]);
    const mIdx = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const after = clean.slice((isoMatch.index ?? 0) + isoMatch[0].length);
    const t = parseTrailingTime(after);
    const zone = resolveZoneSpec(t.tz, safeDefaultTz);
    const utc = zonedWallTimeToUtc(year, mIdx, day, t.hour, t.minute, zone);
    if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
    return { iso: utc.toISOString(), sure: t.hasTime, matchedText: isoMatch[0], timeZoneUsed: zone.label };
  }

  // 2. Month-first date ("January 15", "Jan 15th, 2027 at 11:00 AM IST")
  const monthFirstRe = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?(?=[\s,.;:!?)]|$)/i;
  const mf = clean.match(monthFirstRe);
  if (mf?.[1] && mf[2]) {
    const mIdx = MONTHS_MAP[mf[1].slice(0, 3).toLowerCase()];
    if (mIdx !== undefined) {
      const day = Number(mf[2]);
      const explicitYear = mf[3] ? Number(mf[3]) : null;
      const after = clean.slice((mf.index ?? 0) + mf[0].length);
      const t = parseTrailingTime(after);
      const zone = resolveZoneSpec(t.tz, safeDefaultTz);
      let year = explicitYear ?? refWall.year;
      let utc = zonedWallTimeToUtc(year, mIdx, day, t.hour, t.minute, zone);
      if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
      if (explicitYear === null && utc.getTime() < fallbackDate.getTime()) {
        year += 1;
        utc = zonedWallTimeToUtc(year, mIdx, day, t.hour, t.minute, zone);
        if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
      }
      return { iso: utc.toISOString(), sure: t.hasTime, matchedText: mf[0], timeZoneUsed: zone.label };
    }
  }

  // 3. Day-first date ("15 January", "3rd Jan 2027 at 12:00 PM IST")
  const dayFirstRe = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*(\d{4}))?(?=[\s,.;:!?)]|$)/i;
  const df = clean.match(dayFirstRe);
  if (df?.[1] && df[2]) {
    const mIdx = MONTHS_MAP[df[2].slice(0, 3).toLowerCase()];
    if (mIdx !== undefined) {
      const day = Number(df[1]);
      const explicitYear = df[3] ? Number(df[3]) : null;
      const after = clean.slice((df.index ?? 0) + df[0].length);
      const t = parseTrailingTime(after);
      const zone = resolveZoneSpec(t.tz, safeDefaultTz);
      let year = explicitYear ?? refWall.year;
      let utc = zonedWallTimeToUtc(year, mIdx, day, t.hour, t.minute, zone);
      if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
      if (explicitYear === null && utc.getTime() < fallbackDate.getTime()) {
        year += 1;
        utc = zonedWallTimeToUtc(year, mIdx, day, t.hour, t.minute, zone);
        if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
      }
      return { iso: utc.toISOString(), sure: t.hasTime, matchedText: df[0], timeZoneUsed: zone.label };
    }
  }

  // 4. Numeric day-first date ("15/01/2027 at 11 am", "20-01-2027 14:30 IST")
  const numDate = clean.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?=[\s,.;:!?)]|$)/);
  if (numDate?.[1] && numDate[2] && numDate[3]) {
    const d = Number(numDate[1]);
    const m = Number(numDate[2]);
    const year = Number(numDate[3]);
    const after = clean.slice((numDate.index ?? 0) + numDate[0].length);
    const t = parseTrailingTime(after);
    const zone = resolveZoneSpec(t.tz, safeDefaultTz);
    const ambiguous = d <= 12 && m <= 12 && d !== m;
    const utc = zonedWallTimeToUtc(year, m - 1, d, t.hour, t.minute, zone);
    if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
    return {
      iso: utc.toISOString(),
      sure: t.hasTime && !ambiguous,
      matchedText: numDate[0],
      timeZoneUsed: zone.label,
    };
  }

  // 5. Relative "today" / "tomorrow"
  const rel = clean.match(/\b(today|tomorrow)\b/i);
  if (rel?.[1]) {
    const isTomorrow = rel[1].toLowerCase() === 'tomorrow';
    const baseUtc = new Date(Date.UTC(refWall.year, refWall.month, refWall.day + (isTomorrow ? 1 : 0)));
    const after = clean.slice((rel.index ?? 0) + rel[0].length);
    const clock = parseTrailingTime(after).hasTime
      ? parseTrailingTime(after)
      : (() => {
          const anywhere = parseClockTime(clean);
          return anywhere
            ? { hour: anywhere.hour, minute: anywhere.minute, tz: anywhere.tz, hasTime: true }
            : { hour: 10, minute: 0, hasTime: false };
        })();
    const zone = resolveZoneSpec(clock.tz, safeDefaultTz);
    const utc = zonedWallTimeToUtc(
      baseUtc.getUTCFullYear(),
      baseUtc.getUTCMonth(),
      baseUtc.getUTCDate(),
      clock.hour,
      clock.minute,
      zone,
    );
    if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
    return {
      iso: utc.toISOString(),
      sure: clock.hasTime,
      matchedText: rel[0],
      timeZoneUsed: zone.label,
    };
  }

  // 6. Weekday ("Tuesday at 11:00 AM", "Friday at 2:30 PM") — always marked sure: false ("please check")
  const wd = clean.match(/\b(monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|saturday|sat|sunday|sun)\b/i);
  if (wd?.[1]) {
    const targetDay = WEEKDAYS_MAP[wd[1].toLowerCase()];
    if (targetDay !== undefined) {
      let daysAhead = (targetDay - refWall.weekday + 7) % 7;
      if (daysAhead === 0) daysAhead = 7;
      const targetUtcDate = new Date(Date.UTC(refWall.year, refWall.month, refWall.day + daysAhead));
      const after = clean.slice((wd.index ?? 0) + wd[0].length);
      const t = parseTrailingTime(after);
      const zone = resolveZoneSpec(t.tz, safeDefaultTz);
      const utc = zonedWallTimeToUtc(
        targetUtcDate.getUTCFullYear(),
        targetUtcDate.getUTCMonth(),
        targetUtcDate.getUTCDate(),
        t.hour,
        t.minute,
        zone,
      );
      if (!utc) return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
      return { iso: utc.toISOString(), sure: false, matchedText: wd[0], timeZoneUsed: zone.label };
    }
  }

  return { iso: null, sure: false, matchedText: '', timeZoneUsed: safeDefaultTz };
}

export function extractInterviewTimestamp(
  text: string,
  fallbackDate = new Date(),
  defaultTimeZone = 'UTC',
): string | null {
  return extractInterviewTime(text, fallbackDate, defaultTimeZone).iso;
}

export function recomputeSavedInterviewTime(params: {
  replySnippet: string;
  existingInterviewAt: string | null;
  manualOverride?: boolean;
  referenceDate: Date;
  timeZone: string;
}): { interviewAt: string | null; sure: boolean; matchedText: string } {
  if (params.manualOverride) {
    return { interviewAt: params.existingInterviewAt, sure: true, matchedText: '' };
  }
  const parsed = extractInterviewTime(params.replySnippet, params.referenceDate, params.timeZone);
  return {
    interviewAt: parsed.iso,
    sure: parsed.sure,
    matchedText: parsed.matchedText,
  };
}

export function classifyReplyAndSuggest(params: {
  subject: string;
  snippet: string;
  isBounce?: boolean;
  item: Pick<EmailOutreachItem, 'company' | 'role' | 'recipientName'>;
  profile?: CandidateProfile | null;
  referenceDate?: Date;
  timeZone?: string;
}): ReplyClassification {
  const combined = `${params.subject}\n${params.snippet}`;
  const meetingUrl = extractMeetingUrl(combined);
  const parsedTime = extractInterviewTime(
    combined,
    params.referenceDate ?? new Date(),
    params.timeZone ?? 'UTC',
  );
  const interviewAt = parsedTime.iso;
  const interviewTimeSure = parsedTime.sure;
  const interviewTimeMatchedText = parsedTime.matchedText;
  const firstName = params.item.recipientName.trim().split(/\s+/)[0] || '';
  const greeting = firstName ? `Hi ${firstName},` : 'Hi,';
  const sender = params.profile?.fullName?.trim() || 'Candidate';
  const phone = params.profile?.phone?.trim() ? ` You can also reach me at ${params.profile.phone.trim()}.` : '';
  const notice = params.profile?.noticePeriod?.trim() || 'Available to discuss';
  const ctc = params.profile?.expectedCtc?.trim() ? ` Expected CTC: ${params.profile.expectedCtc.trim()}.` : '';

  if (params.isBounce) {
    return {
      category: 'bounced',
      suggestedReply: '',
      meetingUrl: '',
      interviewAt: null,
      interviewTimeSure: false,
      interviewTimeMatchedText: '',
    };
  }
  if (OOO_RE.test(combined)) {
    return {
      category: 'ooo',
      suggestedReply: '',
      meetingUrl: '',
      interviewAt: null,
      interviewTimeSure: false,
      interviewTimeMatchedText: '',
    };
  }
  if (REJECTION_RE.test(combined)) {
    return {
      category: 'rejection',
      suggestedReply: `${greeting}\n\nThank you for letting me know and for considering my application for the ${params.item.role || 'role'} at ${params.item.company || 'your team'}. Please keep me in mind for future openings.\n\nBest regards,\n${sender}`,
      meetingUrl: '',
      interviewAt: null,
      interviewTimeSure: false,
      interviewTimeMatchedText: '',
    };
  }
  if (INTERVIEW_RE.test(combined) || Boolean(meetingUrl)) {
    return {
      category: 'interview_invite',
      suggestedReply: `${greeting}\n\nThank you for getting back to me! I would be glad to speak about the ${params.item.role || 'role'} at ${params.item.company || 'your team'}. ${
        meetingUrl ? 'I will confirm a slot using the link shared.' : 'I am available tomorrow or the next working day between 11:00 AM and 6:00 PM.'
      }${phone}\n\nBest regards,\n${sender}`,
      meetingUrl,
      interviewAt,
      interviewTimeSure,
      interviewTimeMatchedText,
    };
  }
  if (ASSESSMENT_RE.test(combined)) {
    return {
      category: 'assessment',
      suggestedReply: `${greeting}\n\nThank you for sharing the assessment details for ${params.item.role || 'the role'}. I have received it and will complete and submit it promptly.\n\nBest regards,\n${sender}`,
      meetingUrl,
      interviewAt,
      interviewTimeSure,
      interviewTimeMatchedText,
    };
  }
  if (QUESTION_RE.test(combined)) {
    return {
      category: 'question',
      suggestedReply: `${greeting}\n\nThanks for reaching out! Here are my details:\n- Notice Period: ${notice}${ctc ? `\n-${ctc}` : ''}${
        params.profile?.location ? `\n- Location: ${params.profile.location}` : ''
      }\n\nHappy to share anything else you need.${phone}\n\nBest regards,\n${sender}`,
      meetingUrl,
      interviewAt,
      interviewTimeSure,
      interviewTimeMatchedText,
    };
  }

  return {
    category: 'replied',
    suggestedReply: `${greeting}\n\nThank you for your reply regarding the ${params.item.role || 'role'} at ${params.item.company || 'your team'}. I would be happy to share more details or connect whenever convenient.${phone}\n\nBest regards,\n${sender}`,
    meetingUrl,
    interviewAt,
    interviewTimeSure,
    interviewTimeMatchedText,
  };
}

function escapeIcs(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function toIcsUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function buildInterviewCalendarIcs(params: {
  id: string;
  company: string;
  role: string;
  recruiterEmail: string;
  startIso?: string | null;
  durationMinutes?: number;
  meetingUrl?: string;
  notes?: string;
}): string {
  const rawStart = params.startIso ? new Date(params.startIso) : null;
  if (!rawStart || Number.isNaN(rawStart.getTime())) {
    throw new Error('Interview date is not clear. Please type the date and time before exporting a calendar invite.');
  }
  const start = rawStart;
  const end = new Date(start.getTime() + Math.max(15, params.durationMinutes ?? 45) * 60_000);
  const summary = `Interview: ${params.role || 'Opportunity'} — ${params.company || 'Company'}`;
  const descriptionParts = [
    `Recruiter: ${params.recruiterEmail}`,
    params.meetingUrl ? `Join link: ${params.meetingUrl}` : '',
    params.notes ? `Notes: ${params.notes}` : '',
  ].filter(Boolean);

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ApplyPilot//Interview Autopilot//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:applypilot-${params.id}@applypilot.local`,
    `DTSTAMP:${toIcsUtcStamp(new Date())}`,
    `DTSTART:${toIcsUtcStamp(start)}`,
    `DTEND:${toIcsUtcStamp(end)}`,
    `SUMMARY:${escapeIcs(summary)}`,
    params.meetingUrl ? `LOCATION:${escapeIcs(params.meetingUrl)}` : '',
    `DESCRIPTION:${escapeIcs(descriptionParts.join('\n'))}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n');
}

export interface InterviewPrepSheet {
  company: string;
  role: string;
  recruiterEmail: string;
  meetingUrl: string;
  interviewAt: string | null;
  keyTopics: string[];
  talkingPoints: string[];
  likelyQuestions: string[];
  questionsToAsk: string[];
  resumeUsed: string;
}

export function buildInterviewPrepSheet(params: {
  item: EmailOutreachItem;
  profile: CandidateProfile;
}): InterviewPrepSheet {
  const company = params.item.company || 'the company';
  const role = params.item.role || 'this role';
  const skillsMatched = params.item.matchReasons
    .find((r) => r.startsWith('Skills matched:'))
    ?.replace('Skills matched:', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean) ?? [];
  const keyTopics =
    skillsMatched.length > 0 ? skillsMatched : params.profile.skills.slice(0, 5);

  const talkingPoints = [
    `Position yourself as a ${params.profile.headline || role} with ${
      params.profile.yearsExperience > 0 ? `${params.profile.yearsExperience}+ years` : 'strong hands-on'
    } experience.`,
    keyTopics.length > 0
      ? `Lead with concrete production outcomes using ${keyTopics.slice(0, 4).join(', ')}.`
      : 'Highlight 1–2 shipped projects with clear business or performance metrics.',
    ...(params.profile.achievements ?? []).slice(0, 3),
  ];

  const likelyQuestions = [
    `Walk me through your most impactful project relevant to ${role}.`,
    keyTopics.length > 0
      ? `Deep dive on ${keyTopics.slice(0, 3).join(', ')} — architecture trade-offs and debugging stories.`
      : `How do you design, test, and debug features end to end?`,
    `Why are you interested in joining ${company}?`,
    `What is your notice period (${params.profile.noticePeriod || 'confirm'}) and compensation expectation?`,
  ];

  const questionsToAsk = [
    `What are the top 2 deliverables for the ${role} in the first 90 days?`,
    `How is the engineering team structured and how do code reviews/deployments work?`,
    `What technical challenge is currently top of mind for ${company}?`,
  ];

  return {
    company,
    role,
    recruiterEmail: params.item.recipientEmail,
    meetingUrl: params.item.meetingUrl ?? '',
    interviewAt: params.item.interviewAt ?? null,
    keyTopics,
    talkingPoints,
    likelyQuestions,
    questionsToAsk,
    resumeUsed: params.item.attachedResumeName || params.profile.resumeFilename,
  };
}
