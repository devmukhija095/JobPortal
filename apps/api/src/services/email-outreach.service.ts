import nodemailer from 'nodemailer';
import type {
  AgentProviderId,
  CandidateProfile,
  DecryptedEmailOutreachSettings,
  EmailOutreachSourceType,
  PlatformName,
  SmtpPreset,
} from '../types.js';
import { personalizeOutreachEmailWithExternalAgent } from './agent-llm.service.js';
import { DEFAULT_OUTREACH_BODY, DEFAULT_OUTREACH_SUBJECT } from './data-store.helpers.js';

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

export function createNodemailerTransport(settings: {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
}): MailTransport {
  const transporter = nodemailer.createTransport({
    host: settings.smtpHost,
    port: settings.smtpPort,
    secure: settings.smtpSecure,
    auth: {
      user: settings.smtpUser,
      pass: settings.smtpPass,
    },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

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

export function inferRoleFromText(text: string): string {
  const compact = text.replace(/\r/g, '\n');
  const patterns: RegExp[] = [
    /(?:^|\n)\s*(?:role|position|job\s*title|opening)\s*[:\-]\s*([^\n,|.;]{3,70})/i,
    /\b(?:we\s*(?:'re|are)\s*)?hiring\s+(?:for\s+)?(?:a|an|the)?\s*([A-Za-z][A-Za-z0-9+/&.\- ]{2,55}?)(?=\s+(?:at|in|for|with|@|—|-|\||location|exp|experience|remote|hybrid|onsite|full[- ]?time)\b|[,.;!\n]|$)/i,
    /\blooking\s+for\s+(?:a|an|the)?\s*([A-Za-z][A-Za-z0-9+/&.\- ]{2,55}?)(?=\s+(?:at|in|for|with|who|to\s+join|@|remote|hybrid)\b|[,.;!\n]|$)/i,
    /\b((?:senior|sr\.?|junior|jr\.?|lead|staff|principal|associate)?\s*(?:full[- ]?stack|front[- ]?end|back[- ]?end|software|sde(?:\s*[123i]+)?|react(?:\.js)?|node(?:\.js)?|angular|typescript|javascript|python|java|data|devops|cloud|qa|product|ui\/ux|mobile|android|ios|flutter)\s*(?:engineer|developer|architect|analyst|designer|manager|intern))\b/i,
  ];

  for (const re of patterns) {
    const m = compact.match(re);
    const cleaned = m?.[1] ? cleanCapturedPhrase(m[1], 75) : '';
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
  ];

  for (const re of patterns) {
    const m = text.match(re);
    const cleaned = m?.[1] ? cleanCapturedPhrase(m[1], 60) : '';
    if (
      cleaned.length >= 2 &&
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

  // Otherwise split on double blank lines when multiple blocks contain emails
  const blocks = normalized
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  if (blocks.length <= 1) return [normalized];
  const blocksWithEmail = blocks.filter((b) => extractEmailsFromText(b).length > 0);
  if (blocksWithEmail.length >= 2) {
    return blocksWithEmail;
  }
  return [normalized];
}

export function extractOutreachLeadsFromPosts(params: {
  posts: Array<{
    text: string;
    authorName?: string;
    url?: string;
    mailtoLinks?: string[];
  }>;
  platform: PlatformName;
  sourceType: EmailOutreachSourceType;
  defaultRole?: string;
  defaultCompany?: string;
  excludeEmails?: Iterable<string>;
}): ExtractedOutreachLead[] {
  const seen = new Set<string>();
  const excluded = new Set(
    Array.from(params.excludeEmails ?? [])
      .map((e) => normalizeEmailAddress(e))
      .filter(Boolean),
  );
  const leads: ExtractedOutreachLead[] = [];

  for (const post of params.posts) {
    const text = (post.text ?? '').trim();
    if (!text && !(post.mailtoLinks && post.mailtoLinks.length)) continue;
    const emails = extractEmailsFromText(text, {
      mailtoLinks: post.mailtoLinks,
      excludeEmails: excluded,
    });
    for (const email of emails) {
      if (seen.has(email)) continue;
      seen.add(email);
      leads.push({
        recipientEmail: email,
        recipientName:
          cleanCapturedPhrase(post.authorName ?? '', 80) || inferRecipientNameFromText(text),
        company: cleanCapturedPhrase(params.defaultCompany ?? '', 80) || inferCompanyFromText(text, email),
        role: cleanCapturedPhrase(params.defaultRole ?? '', 80) || inferRoleFromText(text),
        sourceUrl: (post.url ?? '').trim().slice(0, 1000),
        sourceSnippet: text.replace(/\s+/g, ' ').trim().slice(0, 1000),
        sourceType: params.sourceType,
        platform: params.platform,
      });
    }
  }

  return leads;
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
    leads.push({
      recipientEmail: email,
      recipientName: explicitName.slice(0, 80),
      company: company.slice(0, 80),
      role: role.slice(0, 80),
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
  recipientName: string;
  sourceSnippet?: string;
}): { subject: string; body: string } {
  const role = params.role.trim() || 'this opportunity';
  const company = params.company.trim();
  const atCompany = company ? ` at ${company}` : '';
  const firstName = params.recipientName.trim().split(/\s+/)[0] ?? '';
  const greeting = firstName ? `Hi ${firstName},` : 'Hi Hiring Team,';
  const candidateName = params.profile.fullName.trim() || 'Candidate';
  const experience =
    params.profile.yearsExperience > 0 ? `${params.profile.yearsExperience}+ years` : 'hands-on';
  const skills =
    params.profile.skills.slice(0, 6).join(', ') || 'relevant software engineering technologies';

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
    location: params.profile.location.trim(),
    noticePeriod: params.profile.noticePeriod.trim(),
    phone: params.profile.phone.trim(),
    email: params.profile.email.trim(),
    linkedinUrl: params.profile.linkedinUrl.trim(),
    githubUrl: params.profile.githubUrl.trim(),
    portfolioUrl: params.profile.portfolioUrl.trim(),
    linksLine,
    contactLine,
    postSnippet: (params.sourceSnippet ?? '').trim().slice(0, 300),
  };

  const apply = (tpl: string) =>
    tpl.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_full, key: string) => replacements[key] ?? '');

  const subject = sanitizeHeaderValue(
    apply(params.templateSubject?.trim() || DEFAULT_OUTREACH_SUBJECT),
    280,
  );
  const body = apply(params.templateBody?.trim() || DEFAULT_OUTREACH_BODY)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 6000);

  return { subject, body };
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
  recipientName: string;
  sourceSnippet: string;
  forceLlm?: boolean;
}): Promise<{ subject: string; body: string; usedLlm: boolean }> {
  const base = renderOutreachTemplate({
    templateSubject: params.settings.templateSubject,
    templateBody: params.settings.templateBody,
    profile: params.profile,
    role: params.role,
    company: params.company,
    recipientName: params.recipientName,
    sourceSnippet: params.sourceSnippet,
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
  return { ...tailored, usedLlm: true };
}

export async function verifySmtpSettings(
  settings: {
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
  } = {},
): Promise<{ ok: boolean; message: string }> {
  if (!settings.smtpHost.trim() || !settings.smtpUser.trim() || !settings.smtpPass.trim()) {
    return {
      ok: false,
      message: 'Enter SMTP host, username/email, and App Password first.',
    };
  }

  const factory = options.transportFactory ?? createNodemailerTransport;
  const transport = factory(settings);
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
        message: `SMTP verified and test email sent to ${targetEmail}.`,
      };
    }
    return {
      ok: true,
      message: `Connected to ${settings.smtpHost}:${settings.smtpPort} successfully.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'SMTP verification failed.',
    };
  } finally {
    transport.close?.();
  }
}

export async function sendSingleOutreachEmail(params: {
  settings: DecryptedEmailOutreachSettings;
  to: string;
  subject: string;
  body: string;
  attachment?: {
    filename: string;
    content: Buffer;
    contentType?: string;
  } | null;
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

  const attachments =
    params.attachment && params.attachment.content.length > 0
      ? [
          {
            filename: sanitizeHeaderValue(params.attachment.filename || 'resume.pdf', 180),
            content: params.attachment.content,
            contentType: params.attachment.contentType || 'application/octet-stream',
          },
        ]
      : undefined;

  return params.transport.sendMail({
    from: fromName ? `"${fromName}" <${fromEmail}>` : fromEmail,
    to,
    replyTo: fromEmail,
    subject: subject || 'Job Application',
    text: params.body,
    attachments,
  });
}

export function getStartOfUtcDayIso(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return d.toISOString();
}
