import { looksLikeJobTitle, TITLE_NOUNS } from './resume-facts.js';
import nodemailer from 'nodemailer';
import type {
  AgentProviderId,
  CandidateProfile,
  DecryptedEmailOutreachSettings,
  EmailOutreachSourceType,
  EmailTransportType,
  PlatformName,
  SmtpPreset,
} from '../types.js';
import { personalizeOutreachEmailWithExternalAgent } from './agent-llm.service.js';
import { DEFAULT_OUTREACH_BODY, DEFAULT_OUTREACH_SUBJECT } from './data-store.helpers.js';
import { createHttpsTransportFromSettings, isHttpsEmailTransport } from './https-mail.service.js';
import { computeJobMatchScore, orderTailoredSkills } from './match-score.service.js';

export const SMTP_PRESETS: SmtpPreset[] = [
  {
    id: 'gmail',
    label: 'Gmail (App Password)',
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    note: 'Enable 2-Step Verification in Google Account and generate a 16-character App Password.',
  },
  {
    id: 'outlook',
    label: 'Outlook / Microsoft 365',
    host: 'smtp.office365.com',
    port: 587,
    secure: false,
    note: 'Use STARTTLS on port 587 with an App Password or SMTP-enabled mailbox.',
  },
  {
    id: 'zoho',
    label: 'Zoho Mail',
    host: 'smtp.zoho.com',
    port: 465,
    secure: true,
    note: 'Use an App-Specific Password if 2FA is enabled on Zoho.',
  },
  {
    id: 'yahoo',
    label: 'Yahoo Mail',
    host: 'smtp.mail.yahoo.com',
    port: 465,
    secure: true,
    note: 'Generate a Yahoo App Password under Account Security.',
  },
  {
    id: 'custom',
    label: 'Custom SMTP Server',
    host: '',
    port: 587,
    secure: false,
    note: 'Enter your mail provider SMTP host, port, and TLS preference.',
  },
];

export interface OutreachMailMessage {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string | string[];
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType?: string;
  }>;
}

export interface MailTransport {
  verify(): Promise<boolean>;
  sendMail(message: OutreachMailMessage): Promise<{ messageId?: string }>;
  close?(): void;
}

export type MailTransportFactory = (settings: {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
}) => MailTransport;

export function isSmtpConnectionTimeoutOrBlockError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; command?: unknown; message?: unknown };
  const code = String(e.code ?? '').toUpperCase();
  const cmd = String(e.command ?? '').toUpperCase();
  const msg = String(e.message ?? '');
  if (['ETIMEDOUT', 'ENETUNREACH', 'ECONNREFUSED', 'EHOSTUNREACH'].includes(code)) {
    return true;
  }
  if (code === 'ESOCKET' && (!cmd || cmd === 'CONN')) {
    return true;
  }
  return /\b(connection timeout|greeting never received|enetunreach|econnrefused|ehostunreach)\b/i.test(msg);
}

export function getAlternateSmtpEndpoint(settings: {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
}): { smtpPort: number; smtpSecure: boolean } | null {
  const host = settings.smtpHost.trim().toLowerCase();
  if (settings.smtpPort === 465) {
    return { smtpPort: 587, smtpSecure: false };
  }
  if (settings.smtpPort === 587) {
    // Office 365 / Outlook only supports STARTTLS on 587 (not implicit TLS on 465).
    if (host.includes('office365') || host.includes('outlook')) return null;
    return { smtpPort: 465, smtpSecure: true };
  }
  return null;
}

export function formatSmtpErrorMessage(
  err: unknown,
  settings: { smtpHost: string; smtpPort: number },
  triedFallback = false,
): string {
  if (isSmtpConnectionTimeoutOrBlockError(err)) {
    const suffix = triedFallback ? ' (fallback port also timed out)' : '';
    return `Connection timeout on ${settings.smtpHost}:${settings.smtpPort}${suffix}. If ApplyPilot is hosted on Railway Free, Trial, or Hobby, outbound SMTP ports 465/587 are blocked by Railway — upgrade to Railway Pro and redeploy, run ApplyPilot locally, or switch to an HTTPS email API (port 443).`;
  }
  return err instanceof Error ? err.message : 'SMTP send failed.';
}

export function createNodemailerTransport(settings: {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
}): MailTransport {
  const transportOptions = {
    host: settings.smtpHost,
    port: settings.smtpPort,
    secure: settings.smtpSecure,
    family: 4,
    auth: {
      user: settings.smtpUser,
      pass: settings.smtpPass,
    },
    tls: {
      servername: settings.smtpHost,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 8_000,
    socketTimeout: 15_000,
  };
  const transporter = nodemailer.createTransport(
    transportOptions as unknown as Parameters<typeof nodemailer.createTransport>[0],
  );

  return {
    async verify() {
      await transporter.verify();
      return true;
    },
    async sendMail(message) {
      const info = await transporter.sendMail(message);
      return { messageId: info?.messageId };
    },
    close() {
      transporter.close();
    },
  };
}

export interface ExtractedOutreachLead {
  recipientEmail: string;
  recipientName: string;
  company: string;
  role: string;
  location: string;
  contactPhone: string;
  sourceUrl: string;
  sourceSnippet: string;
  sourceType: EmailOutreachSourceType;
  platform: PlatformName;
}

export interface ExtractedPhoneLead {
  phoneNumber: string;
  normalizedPhone: string;
  contactName: string;
  company: string;
  role: string;
  location: string;
  sourceUrl: string;
  sourceSnippet: string;
  sourceType: EmailOutreachSourceType;
  platform: PlatformName;
}

const IGNORED_EMAIL_LOCAL_PREFIXES = [
  'noreply',
  'no-reply',
  'no_reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  'bounce',
  'support',
  'help',
  'helpdesk',
  'billing',
  'invoice',
  'payments',
  'privacy',
  'legal',
  'compliance',
  'abuse',
  'security',
  'unsubscribe',
  'notifications',
  'newsletter',
];

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'domain.com',
  'email.com',
  'sentry.io',
  'sentry-next.wixpress.com',
  'wixpress.com',
  'w3.org',
  'schema.org',
  'linkedin.com',
  'indeed.com',
  'naukri.com',
  'glassdoor.com',
]);

const GENERIC_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.in',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
  'zoho.com',
  'rediffmail.com',
  'aol.com',
]);

const FILE_EXT_DOMAIN_RE = /\.(png|jpe?g|gif|svg|webp|ico|pdf|docx?|xlsx?|css|js|ts|json|xml|zip)$/i;
const STANDARD_EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/g;
const OBFUSCATED_EMAIL_RE =
  /([a-zA-Z0-9._%+-]+)\s*(?:\[\s*at\s*\]|\(\s*at\s*\))\s*([a-zA-Z0-9-]+(?:\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\.)\s*[a-zA-Z0-9-]+)+)|([a-zA-Z0-9._%+-]+)\s+at\s+([a-zA-Z0-9-]+(?:\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\s+dot\s+)\s*[a-zA-Z0-9-]+)+)/gi;
const MAILTO_RE = /mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24})/gi;

export function sanitizeHeaderValue(value: string, maxLen = 280): string {
  return value.replace(/[\r\n\0]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function normalizeEmailAddress(raw: string): string {
  return raw
    .trim()
    .replace(/^mailto:/i, '')
    .split('?')[0]
    .replace(/^[<"'(]+|[>"'),.;:!?]+$/g, '')
    .toLowerCase();
}

export function isValidOutreachEmail(raw: string, excludeEmails: Set<string> = new Set()): boolean {
  const email = normalizeEmailAddress(raw);
  if (!email || email.length > 200) return false;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/.test(email)) return false;
  if (excludeEmails.has(email)) return false;
  if (FILE_EXT_DOMAIN_RE.test(email)) return false;

  const [local, domain] = email.split('@');
  if (!local || !domain || domain.includes('..') || local.startsWith('.') || local.endsWith('.')) {
    return false;
  }
  if (IGNORED_EMAIL_DOMAINS.has(domain)) return false;
  if (
    IGNORED_EMAIL_LOCAL_PREFIXES.some(
      (prefix) => local === prefix || local.startsWith(`${prefix}+`) || local.startsWith(`${prefix}.`),
    )
  ) {
    return false;
  }
  return true;
}

export function extractEmailsFromText(
  text: string,
  options: { mailtoLinks?: string[]; excludeEmails?: Iterable<string> } = {},
): string[] {
  const excluded = new Set(
    Array.from(options.excludeEmails ?? [])
      .map((e) => normalizeEmailAddress(e))
      .filter(Boolean),
  );
  const found: string[] = [];
  const seen = new Set<string>();

  const push = (candidate: string) => {
    const email = normalizeEmailAddress(candidate);
    if (!email || seen.has(email)) return;
    if (!isValidOutreachEmail(email, excluded)) return;
    seen.add(email);
    found.push(email);
  };

  for (const link of options.mailtoLinks ?? []) {
    push(link);
  }

  for (const match of text.matchAll(MAILTO_RE)) {
    if (match[1]) push(match[1]);
  }

  for (const match of text.matchAll(STANDARD_EMAIL_RE)) {
    if (match[0]) push(match[0]);
  }

  for (const match of text.matchAll(OBFUSCATED_EMAIL_RE)) {
    const local = (match[1] ?? match[3] ?? '').trim();
    const domain = (match[2] ?? match[4] ?? '')
      .replace(/\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\s+dot\s+)\s*/gi, '.')
      .replace(/\s+/g, '');
    if (local && domain && domain.includes('.')) {
      push(`${local}@${domain}`);
    }
  }

  return found;
}

function titleCaseWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export function inferCompanyFromEmail(email: string): string {
  const domain = normalizeEmailAddress(email).split('@')[1] ?? '';
  if (!domain || GENERIC_MAIL_DOMAINS.has(domain)) return '';
  const root = domain.split('.')[0] ?? '';
  if (!root || root.length < 2) return '';
  return root
    .split(/[-_]+/)
    .filter(Boolean)
    .map(titleCaseWord)
    .join(' ');
}

function cleanCapturedPhrase(value: string, maxLen = 80): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-:•|–—]+|[\s\-:•|–—,.;!/?]+$/g, '')
    .trim()
    .slice(0, maxLen);
}

const CAPITAL_TITLE_NOUNS = TITLE_NOUNS.split('|')
  .map((n) => (/^sde/.test(n) ? n.toUpperCase() : n.charAt(0).toUpperCase() + n.slice(1)))
  .join('|');

/** "React Developer fresher" and "job as frontend developer" name the same job as the plain title. */
function cleanRole(value: string): string {
  return cleanCapturedPhrase(
    value
      .replace(/^(?:(?:an?|the|some|experienced|talented|passionate|skilled|dynamic|immediate(?:ly)?|urgent(?:ly)?|multiple)\s+)+/i, '')
      .replace(/^(?:job|role|position|opening|vacancy)\s+(?:as|of|for)\s+(?:an?\s+)?/i, '')
      .replace(/\s+(?:freshers?|experienced|candidates?|position|role|job|opening|vacancy|urgent(?:ly)?|immediate(?:\s+joiners?)?)\s*$/i, ''),
    75,
  );
}

const HIRING_WORDS_RE =
  /\b(?:(?:we(?:'re|\s+are)?|is|are|am|i'm|now|currently|urgently)\s+(?:\w+\s+)?hiring|urgent\s+(?:opening|requirement|hiring)|job\s+opening|vacanc(?:y|ies)|(?:share|send|drop|mail|email|forward)\s+(?:me\s+|us\s+)?(?:your|ur|the|updated)\s+(?:updated\s+)?(?:cv|resume|profile)|join\s+our\s+team|looking\s+for\s+(?:candidates|talent))\b/i;
const SEEKING_WORDS_RE =
  /\b(?:i\s+am|i'm|i’m|im)\s+(?:(?:currently|actively|also|now|urgently)\s+)*(?:looking|searching|seeking|open)\s+(?:for\s+|to\s+)?(?:(?!for\b|to\b|who\b|with\b|at\b|join\b)[\w/.'-]+\s+){0,5}?(?:jobs?|roles?|opportunit(?:y|ies)|positions?|internships?|work)\b|#?open\s*to\s*work\b|\bi\s+(?:was|got|have\s+been)\s+(?:recently\s+)?laid\s+off\b|\b(?:please|kindly)\s+(?:help|refer)\s+me\b|\bmy\s+(?:cv|resume)\s+(?:is\s+)?(?:attached|below)\b/i;

/** Somebody who looks for a job writes an email address too. Writing to them would be a mistake. */
export function isJobSeekerPost(text: string): boolean {
  return SEEKING_WORDS_RE.test(text) && !HIRING_WORDS_RE.test(text);
}

/** For a page without any known structure: one piece of text for every email address. */
export function splitTextAroundEmails(text: string): string[] {
  const parts: string[] = [];
  let current: string[] = [];
  let hasEmail = false;
  for (const line of text.split('\n')) {
    const lineHasEmail = extractEmailsFromText(line).length > 0;
    if (hasEmail && line.trim()) {
      parts.push(current.join('\n'));
      current = [];
      hasEmail = false;
    }
    current.push(line);
    if (lineHasEmail) hasEmail = true;
  }
  if (hasEmail) parts.push(current.join('\n'));
  return parts.length > 1 ? parts.map((p) => p.trim()) : [text];
}

export function inferRoleFromText(text: string): string {
  const compact = text.replace(/\r/g, '\n');
  const patterns: RegExp[] = [
    new RegExp(
      `\\b(?:hiring|opening|openings|vacancy|requirement|looking\\s+for|need(?:ed)?)\\b[\\s!:|#–—-]*(?:for\\s+)?(?:an?\\s+|the\\s+)?((?:[A-Za-z0-9/&+.#-]+\\s+){0,5}?(?:${TITLE_NOUNS}))\\b`,
      'i',
    ),
    /(?:^|\n)\s*(?:role|position|job\s*title|opening)\s*[:\-]\s*([^\n,|.;]{3,70})/i,
    /\b(?:we\s*(?:'re|are)\s*)?hiring\s+(?:for\s+)?(?:a|an|the)?\s*([A-Za-z][A-Za-z0-9+/&.\- ]{2,55}?)(?=\s+(?:at|in|for|with|@|—|-|\||location|exp|experience|remote|hybrid|onsite|full[- ]?time)\b|[,.;!\n]|$)/i,
    /\blooking\s+for\s+(?:a|an|the)?\s*([A-Za-z][A-Za-z0-9+/&.\- ]{2,55}?)(?=\s+(?:at|in|for|with|who|to\s+join|@|remote|hybrid)\b|[,.;!\n]|$)/i,
    /\b((?:senior|sr\.?|junior|jr\.?|lead|staff|principal|associate)?\s*(?:full[- ]?stack|front[- ]?end|back[- ]?end|software|sde(?:\s*[123i]+)?|react(?:\.js)?|node(?:\.js)?|angular|typescript|javascript|python|java|data|devops|cloud|qa|product|ui\/ux|mobile|android|ios|flutter)\s*(?:engineer|developer|architect|analyst|designer|manager|intern))\b/i,
  ];

  // Last: any job title written with capitals, "Store Manager".
  patterns.push(new RegExp(`\\b(?!(?:HR|Talent|Hiring|Recruit)\\w*\\s)((?:[A-Z][A-Za-z/&+.-]*[ ]){1,4}(?:${CAPITAL_TITLE_NOUNS}))\\b`));

  for (const re of patterns) {
    const m = compact.match(re);
    const cleaned = m?.[1] ? cleanRole(m[1]) : '';
    if (cleaned.length >= 3 && !/^(email|resume|cv|dm|someone|talent|people|developers?)$/i.test(cleaned)) {
      return cleaned;
    }
  }
  return '';
}

export function inferCompanyFromText(text: string, email: string): string {
  const patterns: RegExp[] = [
    /(?:^|\n)\s*company\s*[:\-]\s*([^\n,|.;]{2,60})/i,
    /\b(?:at|joining|with)\s+([A-Z][A-Za-z0-9&.'\- ]{1,40}?)(?=\s+(?:is|in|for|we|located|remote|hybrid|onsite|to)\b|[,.;!\n|@]|$)/,
    /\b([A-Z][A-Za-z0-9&.'\-]{1,30})\s+is\s+hiring\b/,
    /\bfor\s+([A-Z][A-Za-z0-9&.'\-]*(?:[ ][A-Z][A-Za-z0-9&.'\-]*){0,4})(?=\s*(?:[,.;!\n|(@]|$))/,
  ];

  for (const re of patterns) {
    const m = text.match(re);
    const cleaned = m?.[1] ? cleanCapturedPhrase(m[1], 60) : '';
    if (
      cleaned.length >= 2 &&
      !looksLikeJobTitle(cleaned) &&
      !/^(remote|hybrid|onsite|india|bangalore|bengaluru|delhi|noida|gurgaon|gurugram|mumbai|pune|hyderabad|chennai|our|the|this|a|an|my)$/i.test(
        cleaned,
      )
    ) {
      return cleaned;
    }
  }
  return inferCompanyFromEmail(email);
}

export function inferRecipientNameFromText(text: string): string {
  const m = text.match(
    /\b(?:[Cc]ontact|[Rr]each\s+out\s+to|[Aa]ttn|ATTENTION|[Aa]ttention|DM)\s*[:\-]?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\b/,
  );
  const candidate = m?.[1] ? cleanCapturedPhrase(m[1], 60) : '';
  if (/^(Me|Us|Resume|CV|Here|Below|Now|Email|Mail|LinkedIn|WhatsApp|Team|HR)$/i.test(candidate)) {
    return '';
  }
  return candidate;
}

export function splitPostsText(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Prefer explicit divider lines (---) if present
  if (/^\s*[-=]{3,}\s*$/m.test(normalized)) {
    return normalized
      .split(/^\s*[-=]{3,}\s*$/m)
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.length >= 3);
  }

  // Otherwise split on double blank lines when multiple blocks contain emails or phone numbers
  const blocks = normalized
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  if (blocks.length <= 1) return [normalized];
  const blocksWithContact = blocks.filter(
    (b) => extractEmailsFromText(b).length > 0 || extractPhoneNumbersFromText(b).length > 0,
  );
  if (blocksWithContact.length >= 2) {
    return blocksWithContact;
  }
  return [normalized];
}

const KNOWN_LOCATIONS_RE =
  /\b(Remote|Hybrid|Work\s+from\s+Home|WFH|Bengaluru|Bangalore|Hyderabad|Pune|Mumbai|Navi\s+Mumbai|Thane|Delhi(?:\s+NCR)?|New\s+Delhi|Noida|Greater\s+Noida|Gurugram|Gurgaon|Chennai|Kolkata|Ahmedabad|Jaipur|Indore|Chandigarh|Kochi|Coimbatore|Lucknow|Nagpur|Surat|Vadodara|Bhopal|Mohali|Trivandrum|Thiruvananthapuram|India|USA|United\s+States|UK|London|Singapore|Dubai|Canada|Germany|Berlin|Europe)\b/i;
const TEL_LINK_RE = /tel:([+\d()\s\-]{7,25})/gi;
const PHONE_CANDIDATE_RE =
  /(?<![\d₹$,])(?:\+?91[\s.\-]?|0)?[6-9]\d{4}[\s.\-]?\d{5}(?!\d)|(?<![\d₹$,])(?:\+?91[\s.\-]?|0)?[6-9]\d{2}[\s.\-]?\d{3}[\s.\-]?\d{4}(?!\d)|(?<![\d₹$,])\+\d{1,3}[\s.\-]?\(?\d{2,4}\)?[\s.\-]?\d{3,4}[\s.\-]?\d{3,4}(?!\d)/g;

export function normalizePhoneNumber(raw: string): string {
  const cleaned = raw.replace(/^tel:/i, '').trim();
  const hasPlus = cleaned.startsWith('+');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return hasPlus ? `+${digits}` : `+${digits}`;
  }
  return '';
}

export function extractPhoneNumbersFromText(
  text: string,
  options: { telLinks?: string[] } = {},
): Array<{ raw: string; normalized: string }> {
  const seen = new Set<string>();
  const results: Array<{ raw: string; normalized: string }> = [];

  const tryAdd = (rawCandidate: string, contextBefore = '', contextAfter = '') => {
    const trimmed = rawCandidate.replace(/^tel:/i, '').trim().replace(/^[\s\-:]+|[\s\-:,.;!?]+$/g, '');
    const normalized = normalizePhoneNumber(trimmed);
    if (!normalized || seen.has(normalized)) return;

    const digitsOnly = normalized.replace(/\D/g, '');
    // Skip repeated dummy sequences (e.g. 9999999999 or 0000000000)
    if (/^(\d)\1{6,}$/.test(digitsOnly.slice(-10))) return;
    // Skip salary/money or id tokens adjacent to the match
    if (/(?:₹|\$|rs\.?|inr|ctc|lpa|salary)\s*$/i.test(contextBefore)) return;
    if (/^\s*(?:lpa|per\s+annum|\/yr|\/year|inr)\b/i.test(contextAfter)) return;

    seen.add(normalized);
    results.push({ raw: trimmed.slice(0, 32), normalized });
  };

  for (const link of options.telLinks ?? []) {
    tryAdd(link);
  }
  for (const m of text.matchAll(TEL_LINK_RE)) {
    if (m[1]) tryAdd(m[1]);
  }
  for (const m of text.matchAll(PHONE_CANDIDATE_RE)) {
    const idx = m.index ?? 0;
    const before = text.slice(Math.max(0, idx - 12), idx);
    const after = text.slice(idx + m[0].length, idx + m[0].length + 12);
    // Avoid pulling phone-like substrings out of long numeric IDs / URLs
    if (/[/\-]\d*$/.test(before) && /\/(?:jobs|posts|view|update)/i.test(text.slice(Math.max(0, idx - 40), idx))) {
      continue;
    }
    tryAdd(m[0], before, after);
  }

  return results;
}

export function inferLocationFromText(text: string): string {
  const labeled = text.match(
    /(?:^|\n)\s*(?:location|loc|city|work\s*location|place)\s*[:\-]\s*([^\n|.;]{2,60})/i,
  );
  if (labeled?.[1]) {
    const cleaned = cleanCapturedPhrase(labeled[1], 60);
    if (cleaned.length >= 2) return cleaned;
  }
  const known = text.match(KNOWN_LOCATIONS_RE);
  if (known?.[1]) {
    const val = known[1].replace(/\s+/g, ' ').trim();
    return /^wfh$/i.test(val) ? 'Remote (WFH)' : val;
  }
  return '';
}

export function extractOutreachLeadsFromPosts(params: {
  posts: Array<{
    text: string;
    authorName?: string;
    url?: string;
    mailtoLinks?: string[];
    telLinks?: string[];
  }>;
  platform: PlatformName;
  sourceType: EmailOutreachSourceType;
  defaultRole?: string;
  defaultCompany?: string;
  defaultLocation?: string;
  excludeEmails?: Iterable<string>;
}): ExtractedOutreachLead[] {
  return extractLeadsAndPhoneLeadsFromPosts(params).emailLeads;
}

export function extractLeadsAndPhoneLeadsFromPosts(params: {
  posts: Array<{
    text: string;
    authorName?: string;
    url?: string;
    mailtoLinks?: string[];
    telLinks?: string[];
  }>;
  platform: PlatformName;
  sourceType: EmailOutreachSourceType;
  defaultRole?: string;
  defaultCompany?: string;
  defaultLocation?: string;
  excludeEmails?: Iterable<string>;
}): { emailLeads: ExtractedOutreachLead[]; phoneLeads: ExtractedPhoneLead[]; jobSeekerEmails: string[] } {
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();
  const excluded = new Set(
    Array.from(params.excludeEmails ?? [])
      .map((e) => normalizeEmailAddress(e))
      .filter(Boolean),
  );
  const emailLeads: ExtractedOutreachLead[] = [];
  const phoneLeads: ExtractedPhoneLead[] = [];
  const jobSeekerEmails: string[] = [];

  for (const post of params.posts) {
    const text = (post.text ?? '').trim();
    const hasLinks =
      Boolean(post.mailtoLinks && post.mailtoLinks.length) ||
      Boolean(post.telLinks && post.telLinks.length);
    if (!text && !hasLinks) continue;

    const emails = extractEmailsFromText(text, {
      mailtoLinks: post.mailtoLinks,
      excludeEmails: excluded,
    });
    if (['linkedin_post', 'page_scan'].includes(params.sourceType) && isJobSeekerPost(text)) {
      jobSeekerEmails.push(...emails);
      continue;
    }
    const phones = extractPhoneNumbersFromText(text, { telLinks: post.telLinks });
    const recipientName =
      cleanCapturedPhrase(post.authorName ?? '', 80) || inferRecipientNameFromText(text);
    const role = cleanCapturedPhrase(params.defaultRole ?? '', 80) || inferRoleFromText(text);
    const location =
      cleanCapturedPhrase(params.defaultLocation ?? '', 80) || inferLocationFromText(text);
    const sourceUrl = (post.url ?? '').trim().slice(0, 1000);
    const sourceSnippet = text.replace(/\s+/g, ' ').trim().slice(0, 1000);

    if (emails.length > 0) {
      const primaryPhone = phones[0]?.raw ?? '';
      for (const email of emails) {
        if (seenEmails.has(email)) continue;
        seenEmails.add(email);
        emailLeads.push({
          recipientEmail: email,
          recipientName,
          company:
            cleanCapturedPhrase(params.defaultCompany ?? '', 80) ||
            inferCompanyFromText(text, email),
          role,
          location,
          contactPhone: primaryPhone,
          sourceUrl,
          sourceSnippet,
          sourceType: params.sourceType,
          platform: params.platform,
        });
      }
    } else if (phones.length > 0) {
      const company =
        cleanCapturedPhrase(params.defaultCompany ?? '', 80) || inferCompanyFromText(text, '');
      for (const phone of phones) {
        if (seenPhones.has(phone.normalized)) continue;
        seenPhones.add(phone.normalized);
        phoneLeads.push({
          phoneNumber: phone.raw,
          normalizedPhone: phone.normalized,
          contactName: recipientName,
          company,
          role,
          location,
          sourceUrl,
          sourceSnippet,
          sourceType: params.sourceType,
          platform: params.platform,
        });
      }
    }
  }

  return { emailLeads, phoneLeads, jobSeekerEmails };
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseOutreachCsv(
  csvText: string,
  platform: PlatformName,
  excludeEmails: Iterable<string> = [],
): ExtractedOutreachLead[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstCells = parseCsvLine(lines[0]!).map((h) => h.toLowerCase().trim());
  const looksLikeHeader = firstCells.some((h) =>
    ['email', 'recipient_email', 'recruiter_email', 'mail', 'hr_email'].includes(h),
  );

  const header = looksLikeHeader ? firstCells : [];
  const dataLines = looksLikeHeader ? lines.slice(1) : lines;

  const findCol = (names: string[]) => header.findIndex((h) => names.includes(h));
  const idxEmail = findCol(['email', 'recipient_email', 'recruiter_email', 'mail', 'hr_email']);
  const idxName = findCol(['name', 'recipient_name', 'recruiter', 'recruiter_name', 'contact']);
  const idxCompany = findCol(['company', 'org', 'organization']);
  const idxRole = findCol(['role', 'title', 'position', 'job_title']);
  const idxLocation = findCol(['location', 'city', 'place']);
  const idxPhone = findCol(['phone', 'mobile', 'contact_number', 'whatsapp', 'number']);
  const idxUrl = findCol(['url', 'link', 'post_url', 'source_url']);
  const idxSnippet = findCol(['snippet', 'post', 'text', 'notes', 'description', 'message']);

  const excluded = new Set(
    Array.from(excludeEmails)
      .map((e) => normalizeEmailAddress(e))
      .filter(Boolean),
  );
  const seen = new Set<string>();
  const leads: ExtractedOutreachLead[] = [];

  for (const line of dataLines) {
    const cells = parseCsvLine(line);
    const rawEmailCandidate =
      idxEmail >= 0 ? (cells[idxEmail] ?? '') : cells.find((c) => extractEmailsFromText(c).length > 0) ?? '';
    const email = extractEmailsFromText(rawEmailCandidate, { excludeEmails: excluded })[0];
    if (!email || seen.has(email)) continue;
    seen.add(email);

    const snippet = idxSnippet >= 0 ? (cells[idxSnippet] ?? '') : '';
    const explicitCompany = idxCompany >= 0 ? (cells[idxCompany] ?? '').replace(/[\r\n\t]+/g, ' ').trim() : '';
    const explicitRole = idxRole >= 0 ? (cells[idxRole] ?? '').replace(/[\r\n\t]+/g, ' ').trim() : '';
    const explicitName = idxName >= 0 ? (cells[idxName] ?? '').replace(/[\r\n\t]+/g, ' ').trim() : '';
    const company = explicitCompany || inferCompanyFromText(snippet, email);
    const role = explicitRole || inferRoleFromText(snippet);
    const location =
      (idxLocation >= 0 ? (cells[idxLocation] ?? '').replace(/[\r\n\t]+/g, ' ').trim() : '') ||
      inferLocationFromText(snippet);
    const contactPhone =
      (idxPhone >= 0 ? (cells[idxPhone] ?? '').trim() : '') ||
      extractPhoneNumbersFromText(snippet)[0]?.raw ||
      '';
    leads.push({
      recipientEmail: email,
      recipientName: explicitName.slice(0, 80),
      company: company.slice(0, 80),
      role: role.slice(0, 80),
      location: location.slice(0, 80),
      contactPhone: contactPhone.slice(0, 32),
      sourceUrl: idxUrl >= 0 ? (cells[idxUrl] ?? '').trim().slice(0, 1000) : '',
      sourceSnippet: snippet.trim().slice(0, 1000),
      sourceType: 'csv',
      platform,
    });
  }

  return leads;
}

export function renderOutreachTemplate(params: {
  templateSubject?: string;
  templateBody?: string;
  profile: CandidateProfile;
  role: string;
  company: string;
  location?: string;
  recipientName: string;
  sourceSnippet?: string;
  projectsLine?: string;
}): { subject: string; body: string; matchScore: number; matchReasons: string[] } {
  const role = params.role.trim() || 'this opportunity';
  const company = params.company.trim();
  const atCompany = company ? ` at ${company}` : '';
  const firstName = params.recipientName.trim().split(/\s+/)[0] ?? '';
  const greeting = firstName ? `Hi ${firstName},` : 'Hi Hiring Team,';
  const candidateName = params.profile.fullName.trim() || 'Candidate';
  const experience =
    params.profile.yearsExperience > 0 ? `${params.profile.yearsExperience}+ years` : 'hands-on';
  const match = computeJobMatchScore({
    profile: params.profile,
    role: params.role,
    company: params.company,
    location: params.location,
    snippet: params.sourceSnippet,
  });
  const orderedSkills = orderTailoredSkills(params.profile.skills, match.matchedSkills, 6);
  const skills =
    orderedSkills.join(', ') || 'the skills this role needs';
  const matchedSkills = match.matchedSkills.slice(0, 6).join(', ');

  const links: string[] = [];
  if (params.profile.linkedinUrl.trim()) links.push(`LinkedIn: ${params.profile.linkedinUrl.trim()}`);
  if (params.profile.githubUrl.trim()) links.push(`GitHub: ${params.profile.githubUrl.trim()}`);
  if (params.profile.portfolioUrl.trim()) {
    links.push(`Portfolio: ${params.profile.portfolioUrl.trim()}`);
  }
  const linksLine = links.join(' | ');

  const contact: string[] = [];
  if (params.profile.phone.trim()) contact.push(params.profile.phone.trim());
  if (params.profile.email.trim()) contact.push(params.profile.email.trim());
  const contactLine = contact.join(' | ');

  const replacements: Record<string, string> = {
    greeting,
    role,
    company: company || 'your team',
    atCompany,
    recruiterName: params.recipientName.trim() || 'Hiring Team',
    candidateName,
    experience,
    skills,
    matchedSkills: matchedSkills || skills,
    matchScore: `${match.score}%`,
    location: params.profile.location.trim(),
    noticePeriod: params.profile.noticePeriod.trim(),
    phone: params.profile.phone.trim(),
    email: params.profile.email.trim(),
    linkedinUrl: params.profile.linkedinUrl.trim(),
    githubUrl: params.profile.githubUrl.trim(),
    portfolioUrl: params.profile.portfolioUrl.trim(),
    linksLine,
    contactLine,
    projectsLine: (params.projectsLine ?? '').trim(),
    postSnippet: (params.sourceSnippet ?? '').trim().slice(0, 300),
  };

  const rawBodyTpl = params.templateBody?.trim() || DEFAULT_OUTREACH_BODY;
  const apply = (tpl: string) =>
    tpl.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_full, key: string) => replacements[key] ?? '');

  const subject = sanitizeHeaderValue(
    apply(params.templateSubject?.trim() || DEFAULT_OUTREACH_SUBJECT),
    280,
  );
  let body = apply(rawBodyTpl)
    // Without years of experience the sentence would read "hands-on of experience".
    .replace(/\bhands-on\s+of\s+(?:work\s+|professional\s+)?experience\b/gi, 'hands-on experience')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (replacements.projectsLine && !/\{\{\s*projectsLine\s*\}\}/.test(rawBodyTpl)) {
    const signoffIdx = body.search(/\n\n(?:best\s+regards|regards|warm\s+regards|sincerely|thanks)/i);
    if (signoffIdx >= 0) {
      body = `${body.slice(0, signoffIdx)}\n\n${replacements.projectsLine}${body.slice(signoffIdx)}`;
    } else {
      body = `${body}\n\n${replacements.projectsLine}`;
    }
  }
  body = body.slice(0, 6000);

  return { subject, body, matchScore: match.score, matchReasons: match.reasons };
}

export async function draftOutreachEmail(params: {
  settings: {
    templateSubject: string;
    templateBody: string;
    useLlmPersonalize: boolean;
  };
  agentConfig: {
    provider: AgentProviderId;
    model: string;
    baseUrl: string;
    apiKey: string;
  };
  profile: CandidateProfile;
  role: string;
  company: string;
  location?: string;
  recipientName: string;
  sourceSnippet: string;
  projectsLine?: string;
  forceLlm?: boolean;
}): Promise<{ subject: string; body: string; usedLlm: boolean; matchScore: number; matchReasons: string[] }> {
  const base = renderOutreachTemplate({
    templateSubject: params.settings.templateSubject,
    templateBody: params.settings.templateBody,
    profile: params.profile,
    role: params.role,
    company: params.company,
    location: params.location,
    recipientName: params.recipientName,
    sourceSnippet: params.sourceSnippet,
    projectsLine: params.projectsLine,
  });

  const shouldUseLlm =
    (params.forceLlm ?? params.settings.useLlmPersonalize) &&
    params.agentConfig.provider !== 'builtin' &&
    Boolean(params.agentConfig.apiKey.trim());

  if (!shouldUseLlm) {
    return { ...base, usedLlm: false };
  }

  const tailored = await personalizeOutreachEmailWithExternalAgent({
    provider: params.agentConfig.provider,
    model: params.agentConfig.model,
    baseUrl: params.agentConfig.baseUrl,
    apiKey: params.agentConfig.apiKey,
    profile: params.profile,
    draftSubject: base.subject,
    draftBody: base.body,
    role: params.role,
    company: params.company,
    recipientName: params.recipientName,
    sourceSnippet: params.sourceSnippet,
  });

  if (!tailored) {
    return { ...base, usedLlm: false };
  }
  return { ...tailored, usedLlm: true, matchScore: base.matchScore, matchReasons: base.matchReasons };
}

export async function verifySmtpSettings(
  settings: {
    emailTransport?: EmailTransportType;
    gmailClientId?: string;
    gmailClientSecret?: string;
    gmailRefreshToken?: string;
    brevoApiKey?: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser: string;
    smtpPass: string;
    fromName?: string;
    fromEmail?: string;
  },
  options: {
    sendSample?: boolean;
    transportFactory?: MailTransportFactory;
    fetchFn?: typeof fetch;
  } = {},
): Promise<{ ok: boolean; message: string }> {
  if (isHttpsEmailTransport(settings.emailTransport)) {
    let transport: MailTransport | null = null;
    try {
      transport = createHttpsTransportFromSettings(settings, { fetchFn: options.fetchFn });
      if (!transport) {
        return { ok: false, message: 'Email transport is not configured.' };
      }
      await transport.verify();
      if (options.sendSample) {
        const targetEmail = sanitizeHeaderValue(settings.fromEmail || settings.smtpUser, 200);
        const fromName = sanitizeHeaderValue(settings.fromName || 'ApplyPilot', 120);
        if (!targetEmail) {
          return { ok: false, message: 'Enter your From email address first.' };
        }
        await transport.sendMail({
          from: `"${fromName.replace(/"/g, '')}" <${targetEmail}>`,
          to: targetEmail,
          subject: 'ApplyPilot HTTPS email test',
          text: `Your ${settings.emailTransport === 'gmail_api' ? 'Gmail API' : 'Brevo API'} connection (HTTPS port 443) is working properly.`,
        });
        return {
          ok: true,
          message: `Verified via ${settings.emailTransport === 'gmail_api' ? 'Gmail API' : 'Brevo API'} and sent a test email to ${targetEmail}.`,
        };
      }
      return {
        ok: true,
        message: `Connected via ${settings.emailTransport === 'gmail_api' ? 'Gmail API' : 'Brevo API'} (HTTPS port 443) successfully.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'HTTPS email verification failed.',
      };
    } finally {
      transport?.close?.();
    }
  }

  if (!settings.smtpHost.trim() || !settings.smtpUser.trim() || !settings.smtpPass.trim()) {
    return {
      ok: false,
      message: 'Enter SMTP host, username/email, and App Password first.',
    };
  }

  const factory = options.transportFactory ?? createNodemailerTransport;
  const tryVerify = async (port: number, secure: boolean) => {
    const transport = factory({ ...settings, smtpPort: port, smtpSecure: secure });
    try {
      await transport.verify();
      if (options.sendSample) {
        const targetEmail = sanitizeHeaderValue(settings.fromEmail || settings.smtpUser, 200);
        const fromName = sanitizeHeaderValue(settings.fromName || 'ApplyPilot', 120);
        await transport.sendMail({
          from: `"${fromName.replace(/"/g, '')}" <${targetEmail}>`,
          to: targetEmail,
          subject: 'ApplyPilot SMTP test email',
          text: 'Your email outreach SMTP connection is configured and working properly.',
        });
        return {
          ok: true,
          message: `SMTP verified on port ${port} and test email sent to ${targetEmail}.`,
        };
      }
      return {
        ok: true,
        message: `Connected to ${settings.smtpHost}:${port} successfully.`,
      };
    } finally {
      transport.close?.();
    }
  };

  try {
    return await tryVerify(settings.smtpPort, settings.smtpSecure);
  } catch (err) {
    if (isSmtpConnectionTimeoutOrBlockError(err)) {
      const alt = getAlternateSmtpEndpoint(settings);
      if (alt) {
        try {
          const altRes = await tryVerify(alt.smtpPort, alt.smtpSecure);
          return {
            ok: true,
            message: `${altRes.message} (Port ${settings.smtpPort} timed out; switch your saved SMTP port to ${alt.smtpPort}.)`,
          };
        } catch (altErr) {
          return {
            ok: false,
            message: formatSmtpErrorMessage(altErr, settings, true),
          };
        }
      }
    }
    return {
      ok: false,
      message: formatSmtpErrorMessage(err, settings, false),
    };
  }
}

export async function sendSingleOutreachEmail(params: {
  settings: DecryptedEmailOutreachSettings;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string | string[];
  attachment?: {
    filename: string;
    content: Buffer;
    contentType?: string;
  } | null;
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType?: string;
  }>;
  transport: MailTransport;
}): Promise<{ messageId?: string }> {
  const fromEmail = sanitizeHeaderValue(
    params.settings.fromEmail || params.settings.smtpUser,
    200,
  );
  const fromName = sanitizeHeaderValue(params.settings.fromName || 'Candidate', 120).replace(
    /"/g,
    '',
  );
  const to = sanitizeHeaderValue(normalizeEmailAddress(params.to), 200);
  const subject = sanitizeHeaderValue(params.subject, 280);
  if (!to || !fromEmail) {
    throw new Error('Missing sender or recipient email address.');
  }

  const rawAttachments =
    params.attachments && params.attachments.length > 0
      ? params.attachments
      : params.attachment
        ? [params.attachment]
        : [];
  const attachments = rawAttachments
    .filter((att) => att && att.content.length > 0)
    .map((att) => ({
      filename: sanitizeHeaderValue(att.filename || 'attachment.pdf', 180),
      content: att.content,
      contentType: att.contentType || 'application/octet-stream',
    }));

  return params.transport.sendMail({
    from: fromName ? `"${fromName}" <${fromEmail}>` : fromEmail,
    to,
    replyTo: fromEmail,
    subject: subject || 'Job Application',
    text: params.body,
    ...(params.inReplyTo ? { inReplyTo: sanitizeHeaderValue(params.inReplyTo, 280) } : {}),
    ...(params.references ? { references: params.references } : {}),
    attachments: attachments.length > 0 ? attachments : undefined,
  });
}

export function getStartOfUtcDayIso(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return d.toISOString();
}
