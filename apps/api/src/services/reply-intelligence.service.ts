import type { CandidateProfile, EmailOutreachItem, EmailReplyCategory } from '../types.js';

export interface ReplyClassification {
  category: EmailReplyCategory;
  suggestedReply: string;
  meetingUrl: string;
  interviewAt: string | null;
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

export function extractInterviewTimestamp(text: string, fallbackDate = new Date()): string | null {
  // Explicit ISO date/time or Month DD + time
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})(?:[T\s]+(\d{1,2}:\d{2}))?/);
  if (iso?.[1]) {
    const dt = new Date(`${iso[1]}T${iso[2] ?? '10:00'}:00Z`);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }

  const monthDate = text.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?/i,
  );
  if (monthDate?.[1] && monthDate[2]) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const mIdx = months.indexOf(monthDate[1].slice(0, 3).toLowerCase());
    if (mIdx >= 0) {
      const year = monthDate[3] ? Number(monthDate[3]) : fallbackDate.getUTCFullYear();
      const day = Number(monthDate[2]);
      let hour = monthDate[4] ? Number(monthDate[4]) : 10;
      const min = monthDate[5] ? Number(monthDate[5]) : 0;
      const ap = monthDate[6]?.toLowerCase();
      if (ap === 'pm' && hour < 12) hour += 12;
      if (ap === 'am' && hour === 12) hour = 0;
      const dt = new Date(Date.UTC(year, mIdx, day, hour, min, 0));
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  if (/\btomorrow\b/i.test(text)) {
    const dt = new Date(fallbackDate.getTime() + 86_400_000);
    const timeMatch = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (timeMatch?.[1]) {
      let h = Number(timeMatch[1]);
      const min = timeMatch[2] ? Number(timeMatch[2]) : 0;
      if (timeMatch[3]?.toLowerCase() === 'pm' && h < 12) h += 12;
      if (timeMatch[3]?.toLowerCase() === 'am' && h === 12) h = 0;
      dt.setUTCHours(h, min, 0, 0);
    }
    return dt.toISOString();
  }

  return null;
}

export function classifyReplyAndSuggest(params: {
  subject: string;
  snippet: string;
  isBounce?: boolean;
  item: Pick<EmailOutreachItem, 'company' | 'role' | 'recipientName'>;
  profile?: CandidateProfile | null;
  referenceDate?: Date;
}): ReplyClassification {
  const combined = `${params.subject}\n${params.snippet}`;
  const meetingUrl = extractMeetingUrl(combined);
  const interviewAt = extractInterviewTimestamp(combined, params.referenceDate ?? new Date());
  const firstName = params.item.recipientName.trim().split(/\s+/)[0] || '';
  const greeting = firstName ? `Hi ${firstName},` : 'Hi,';
  const sender = params.profile?.fullName?.trim() || 'Candidate';
  const phone = params.profile?.phone?.trim() ? ` You can also reach me at ${params.profile.phone.trim()}.` : '';
  const notice = params.profile?.noticePeriod?.trim() || 'Available to discuss';
  const ctc = params.profile?.expectedCtc?.trim() ? ` Expected CTC: ${params.profile.expectedCtc.trim()}.` : '';

  if (params.isBounce) {
    return { category: 'bounced', suggestedReply: '', meetingUrl: '', interviewAt: null };
  }
  if (OOO_RE.test(combined)) {
    return {
      category: 'ooo',
      suggestedReply: '',
      meetingUrl: '',
      interviewAt: null,
    };
  }
  if (REJECTION_RE.test(combined)) {
    return {
      category: 'rejection',
      suggestedReply: `${greeting}\n\nThank you for letting me know and for considering my application for the ${params.item.role || 'role'} at ${params.item.company || 'your team'}. Please keep me in mind for future openings.\n\nBest regards,\n${sender}`,
      meetingUrl: '',
      interviewAt: null,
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
    };
  }
  if (ASSESSMENT_RE.test(combined)) {
    return {
      category: 'assessment',
      suggestedReply: `${greeting}\n\nThank you for sharing the assessment details for ${params.item.role || 'the role'}. I have received it and will complete and submit it promptly.\n\nBest regards,\n${sender}`,
      meetingUrl,
      interviewAt,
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
    };
  }

  return {
    category: 'replied',
    suggestedReply: `${greeting}\n\nThank you for your reply regarding the ${params.item.role || 'role'} at ${params.item.company || 'your team'}. I would be happy to share more details or connect whenever convenient.${phone}\n\nBest regards,\n${sender}`,
    meetingUrl,
    interviewAt,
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
  const start =
    params.startIso && !Number.isNaN(new Date(params.startIso).getTime())
      ? new Date(params.startIso)
      : new Date(Date.now() + 86_400_000);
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
