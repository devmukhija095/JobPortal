import crypto from 'node:crypto';
import { env } from '../config/env.js';
import {
  PlatformSchema,
  type AgentProviderId,
  type AgentTrainedAnswer,
  type ApplyEvent,
  type ApplyRun,
  type CandidateProfile,
  type EmailOutreachItem,
  type EmailOutreachSettingsView,
  type EmailOutreachSourceType,
  type EmailOutreachStatus,
  type EmailSendMode,
  type JobOpening,
  type JobStatus,
  type PlatformName,
  type RunStatus,
} from '../types.js';

export type StorageMode = 'postgres' | 'supabase' | 'local';

export interface PortalStorageState {
  cookies: Array<Record<string, unknown>>;
  origins?: Array<{
    origin: string;
    localStorage: Array<{ name: string; value: string }>;
  }>;
}

export function normalizePlatform(value: unknown): PlatformName {
  const parsed = PlatformSchema.safeParse(value);
  return parsed.success ? parsed.data : 'linkedin';
}

export function toIsoString(value: unknown, fallback?: string): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return fallback ?? new Date().toISOString();
}

export function deriveSecretKey(): Buffer {
  return crypto.createHash('sha256').update(env.LOCAL_AUTH_SECRET || 'rolebridge-secret').digest();
}

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveSecretKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptSecret(token: string): string {
  if (!token) return '';
  const [ivB64, tagB64, encB64] = token.split('.');
  if (!ivB64 || !tagB64 || !encB64) return '';
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      deriveSecretKey(),
      Buffer.from(ivB64, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(encB64, 'base64url')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

export function maskSecret(plain: string): string {
  if (!plain) return '';
  if (plain.length <= 8) return '••••••••';
  return `${plain.slice(0, 6)}•••${plain.slice(-4)}`;
}

export function defaultProfile(userId: string, email: string): CandidateProfile {
  return {
    userId,
    fullName: '',
    email,
    phone: '',
    location: '',
    dateOfBirth: '',
    gender: '',
    nationality: '',
    languagesKnown: '',
    streetAddress: '',
    state: '',
    country: '',
    postalCode: '',
    headline: '',
    currentCompany: '',
    yearsExperience: 0,
    skills: [],
    currentCtc: '',
    expectedCtc: '',
    noticePeriod: '',
    highestDegree: '',
    fieldOfStudy: '',
    university: '',
    graduationYear: '',
    cgpaOrPercentage: '',
    workAuthorization: '',
    requiresSponsorship: false,
    willingToRelocate: true,
    workModePreference: '',
    disabilityStatus: '',
    veteranStatus: '',
    linkedinUrl: '',
    githubUrl: '',
    portfolioUrl: '',
    summary: '',
    achievements: [],
    preferredRoles: [],
    preferredLocations: [],
    resumePath: '',
    resumeFilename: '',
    resumeMime: '',
    resumeSize: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function mapProfileRow(row: Record<string, unknown>): CandidateProfile {
  return {
    userId: String(row.user_id ?? ''),
    fullName: String(row.full_name ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    location: String(row.location ?? ''),
    dateOfBirth: String(row.date_of_birth ?? ''),
    gender: String(row.gender ?? ''),
    nationality: String(row.nationality ?? ''),
    languagesKnown: String(row.languages_known ?? ''),
    streetAddress: String(row.street_address ?? ''),
    state: String(row.state ?? ''),
    country: String(row.country ?? ''),
    postalCode: String(row.postal_code ?? ''),
    headline: String(row.headline ?? ''),
    currentCompany: String(row.current_company ?? ''),
    yearsExperience: Number(row.years_experience ?? 0),
    skills: Array.isArray(row.skills) ? row.skills.map(String) : [],
    currentCtc: String(row.current_ctc ?? ''),
    expectedCtc: String(row.expected_ctc ?? ''),
    noticePeriod: String(row.notice_period ?? ''),
    highestDegree: String(row.highest_degree ?? ''),
    fieldOfStudy: String(row.field_of_study ?? ''),
    university: String(row.university ?? ''),
    graduationYear: String(row.graduation_year ?? ''),
    cgpaOrPercentage: String(row.cgpa_or_percentage ?? ''),
    workAuthorization: String(row.work_authorization ?? ''),
    requiresSponsorship: Boolean(row.requires_sponsorship ?? false),
    willingToRelocate:
      row.willing_to_relocate === undefined ? true : Boolean(row.willing_to_relocate),
    workModePreference: String(row.work_mode_preference ?? ''),
    disabilityStatus: String(row.disability_status ?? ''),
    veteranStatus: String(row.veteran_status ?? ''),
    linkedinUrl: String(row.linkedin_url ?? ''),
    githubUrl: String(row.github_url ?? ''),
    portfolioUrl: String(row.portfolio_url ?? ''),
    summary: String(row.summary ?? ''),
    achievements: Array.isArray(row.achievements) ? row.achievements.map(String) : [],
    preferredRoles: Array.isArray(row.preferred_roles) ? row.preferred_roles.map(String) : [],
    preferredLocations: Array.isArray(row.preferred_locations)
      ? row.preferred_locations.map(String)
      : [],
    resumePath: String(row.resume_path ?? ''),
    resumeFilename: String(row.resume_filename ?? ''),
    resumeMime: String(row.resume_mime ?? ''),
    resumeSize: Number(row.resume_size ?? 0),
    updatedAt: toIsoString(row.updated_at),
  };
}

export function mapJobRow(row: Record<string, unknown>): JobOpening {
  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    platform: normalizePlatform(row.platform),
    title: String(row.title ?? ''),
    company: String(row.company ?? ''),
    location: String(row.location ?? ''),
    salary: String(row.salary ?? ''),
    recruiterContact: String(row.recruiter_contact ?? ''),
    jobUrl: String(row.job_url ?? ''),
    externalId: String(row.external_id ?? ''),
    description: String(row.description ?? ''),
    status: String(row.status ?? 'queued') as JobStatus,
    notes: String(row.notes ?? ''),
    appliedAt: row.applied_at ? toIsoString(row.applied_at) : null,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

export function mapRunRow(row: Record<string, unknown>): ApplyRun {
  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    platform: normalizePlatform(row.platform),
    status: String(row.status ?? 'idle') as RunStatus,
    totalJobs: Number(row.total_jobs ?? 0),
    completedJobs: Number(row.completed_jobs ?? 0),
    appliedCount: Number(row.applied_count ?? 0),
    captchaPausedCount: Number(row.captcha_paused_count ?? 0),
    currentJobId: row.current_job_id ? String(row.current_job_id) : null,
    startedAt: toIsoString(row.started_at),
    finishedAt: row.finished_at ? toIsoString(row.finished_at) : null,
  };
}

export function mapEventRow(row: Record<string, unknown>): ApplyEvent {
  return {
    id: String(row.id ?? ''),
    runId: String(row.run_id ?? ''),
    jobId: row.job_id ? String(row.job_id) : null,
    userId: String(row.user_id ?? ''),
    level: (row.level as ApplyEvent['level']) ?? 'info',
    eventType: String(row.event_type ?? ''),
    message: String(row.message ?? ''),
    createdAt: toIsoString(row.created_at),
  };
}

export function mapTrainedAnswerRow(row: Record<string, unknown>): AgentTrainedAnswer {
  const scopeRaw = String(row.platform_scope ?? 'global');
  const parsedScope = scopeRaw === 'global' ? 'global' : PlatformSchema.safeParse(scopeRaw);
  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    questionPattern: String(row.question_pattern ?? ''),
    answer: String(row.answer ?? ''),
    category: String(row.category ?? 'custom'),
    matchMode: row.match_mode === 'exact' ? 'exact' : 'contains',
    platformScope:
      parsedScope === 'global' ? 'global' : parsedScope.success ? parsedScope.data : 'global',
    confidence: typeof row.confidence === 'number' ? row.confidence : Number(row.confidence ?? 0.7),
    hitCount: Number(row.hit_count ?? 0),
    updatedAt: toIsoString(row.updated_at),
  };
}

export function normalizeAgentProvider(value: unknown): AgentProviderId {
  const allowed: readonly AgentProviderId[] = [
    'builtin',
    'claude',
    'antigravity',
    'openai',
    'cursor',
    'custom',
  ];
  return allowed.includes(value as AgentProviderId) ? (value as AgentProviderId) : 'builtin';
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const target = Buffer.from(hash, 'hex');
  return derived.length === target.length && crypto.timingSafeEqual(derived, target);
}

export function signAuthToken(userId: string, email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', env.LOCAL_AUTH_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAuthToken(token: string): { id: string; email: string } | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac('sha256', env.LOCAL_AUTH_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      email?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.email || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return { id: parsed.sub, email: parsed.email };
  } catch {
    return null;
  }
}

export const DEFAULT_OUTREACH_SUBJECT = 'Application for {{role}}{{atCompany}} — {{candidateName}}';

export const DEFAULT_OUTREACH_BODY = [
  '{{greeting}}',
  '',
  'I came across your post hiring for {{role}}{{atCompany}} and would love to be considered.',
  '',
  'I bring {{experience}} of experience with {{skills}}. I have attached my resume for your review.',
  '',
  '{{linksLine}}',
  'Happy to share more details or connect at your convenience.',
  '',
  'Best regards,',
  '{{candidateName}}',
  '{{contactLine}}',
].join('\n');

export function normalizeEmailSendMode(value: unknown): EmailSendMode {
  return value === 'auto' ? 'auto' : 'review';
}

export function normalizeEmailOutreachStatus(value: unknown): EmailOutreachStatus {
  const allowed: readonly EmailOutreachStatus[] = [
    'draft',
    'approved',
    'sending',
    'sent',
    'failed',
    'skipped',
  ];
  return allowed.includes(value as EmailOutreachStatus) ? (value as EmailOutreachStatus) : 'draft';
}

export function normalizeEmailOutreachSourceType(value: unknown): EmailOutreachSourceType {
  const allowed: readonly EmailOutreachSourceType[] = [
    'linkedin_post',
    'page_scan',
    'paste',
    'csv',
    'manual',
  ];
  return allowed.includes(value as EmailOutreachSourceType)
    ? (value as EmailOutreachSourceType)
    : 'paste';
}

export function defaultEmailOutreachSettingsView(fallbackEmail = ''): EmailOutreachSettingsView {
  return {
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    smtpUser: fallbackEmail,
    hasSmtpPassword: false,
    smtpPasswordPreview: '',
    fromName: '',
    fromEmail: fallbackEmail,
    templateSubject: DEFAULT_OUTREACH_SUBJECT,
    templateBody: DEFAULT_OUTREACH_BODY,
    sendMode: 'review',
    dailyLimit: 20,
    minDelaySeconds: 15,
    useLlmPersonalize: true,
    attachResume: true,
    isConfigured: false,
    updatedAt: new Date().toISOString(),
  };
}

export function mapEmailOutreachSettingsView(
  row: Record<string, unknown>,
): EmailOutreachSettingsView {
  const smtpHost = String(row.smtp_host ?? '').trim();
  const smtpUser = String(row.smtp_user ?? '').trim();
  const plainPass = decryptSecret(String(row.encrypted_smtp_pass ?? ''));
  const fromEmail = String(row.from_email ?? '').trim() || smtpUser;
  return {
    smtpHost,
    smtpPort: Number(row.smtp_port ?? 465) || 465,
    smtpSecure: row.smtp_secure !== undefined ? Boolean(row.smtp_secure) : true,
    smtpUser,
    hasSmtpPassword: Boolean(plainPass),
    smtpPasswordPreview: maskSecret(plainPass),
    fromName: String(row.from_name ?? ''),
    fromEmail,
    templateSubject: String(row.template_subject ?? '') || DEFAULT_OUTREACH_SUBJECT,
    templateBody: String(row.template_body ?? '') || DEFAULT_OUTREACH_BODY,
    sendMode: normalizeEmailSendMode(row.send_mode),
    dailyLimit: Math.max(1, Math.min(200, Number(row.daily_limit ?? 20) || 20)),
    minDelaySeconds: Math.max(0, Math.min(300, Number(row.min_delay_seconds ?? 15))),
    useLlmPersonalize: row.use_llm_personalize !== undefined ? Boolean(row.use_llm_personalize) : true,
    attachResume: row.attach_resume !== undefined ? Boolean(row.attach_resume) : true,
    isConfigured: Boolean(smtpHost && smtpUser && plainPass && fromEmail),
    updatedAt: toIsoString(row.updated_at),
  };
}

export function mapEmailOutreachItemRow(row: Record<string, unknown>): EmailOutreachItem {
  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    platform: normalizePlatform(row.platform),
    sourceType: normalizeEmailOutreachSourceType(row.source_type),
    sourceUrl: String(row.source_url ?? ''),
    sourceSnippet: String(row.source_snippet ?? ''),
    recipientEmail: String(row.recipient_email ?? ''),
    recipientName: String(row.recipient_name ?? ''),
    company: String(row.company ?? ''),
    role: String(row.role ?? ''),
    subject: String(row.subject ?? ''),
    body: String(row.body ?? ''),
    status: normalizeEmailOutreachStatus(row.status),
    usedLlm: Boolean(row.used_llm),
    attachedResumeName: String(row.attached_resume_name ?? ''),
    errorMessage: String(row.error_message ?? ''),
    sentAt: row.sent_at ? toIsoString(row.sent_at) : null,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}
