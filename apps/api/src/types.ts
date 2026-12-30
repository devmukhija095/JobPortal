import { z } from 'zod';

export const PLATFORM_IDS = [
  'linkedin',
  'workatastartup',
  'instahyre',
  'wellfound',
  'cutshort',
  'weekday',
  'naukri',
  'indeed',
  'simplyhired',
  'shine',
  'timesjobs',
  'dice',
  'builtin',
  'ziprecruiter',
  'iimjobs',
  'internshala',
  'foundit',
  'hirist',
  'glassdoor',
  'company_ats',
] as const;

export const PlatformSchema = z.enum(PLATFORM_IDS);
export type PlatformName = z.infer<typeof PlatformSchema>;

export const JobStatusSchema = z.enum([
  'saved',
  'queued',
  'applying',
  'waiting_captcha',
  'waiting_login',
  'waiting_review',
  'needs_confirmation',
  'applied',
  'skipped',
  'failed',
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const RunStatusSchema = z.enum([
  'idle',
  'running',
  'waiting_captcha',
  'waiting_login',
  'waiting_review',
  'completed',
  'stopped',
  'error',
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export interface AuthUser {
  id: string;
  email: string;
  accessToken: string;
}

export interface CandidateProfile {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  location: string;
  dateOfBirth: string;
  gender: string;
  nationality: string;
  languagesKnown: string;
  streetAddress: string;
  state: string;
  country: string;
  postalCode: string;
  headline: string;
  currentCompany: string;
  yearsExperience: number;
  skills: string[];
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  highestDegree: string;
  fieldOfStudy: string;
  university: string;
  graduationYear: string;
  cgpaOrPercentage: string;
  workAuthorization: string;
  requiresSponsorship: boolean;
  willingToRelocate: boolean;
  workModePreference: string;
  disabilityStatus: string;
  veteranStatus: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  summary: string;
  achievements: string[];
  preferredRoles: string[];
  preferredLocations: string[];
  resumePath: string;
  resumeFilename: string;
  resumeMime: string;
  resumeSize: number;
  updatedAt: string;
}

export const ProfileUpdateSchema = z.object({
  fullName: z.string().trim().max(150).default(''),
  email: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(40).default(''),
  location: z.string().trim().max(150).default(''),
  dateOfBirth: z.string().trim().max(40).default(''),
  gender: z.string().trim().max(60).default(''),
  nationality: z.string().trim().max(80).default(''),
  languagesKnown: z.string().trim().max(200).default(''),
  streetAddress: z.string().trim().max(250).default(''),
  state: z.string().trim().max(100).default(''),
  country: z.string().trim().max(100).default(''),
  postalCode: z.string().trim().max(30).default(''),
  headline: z.string().trim().max(200).default(''),
  currentCompany: z.string().trim().max(160).default(''),
  yearsExperience: z.coerce.number().min(0).max(60).default(0),
  skills: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
  currentCtc: z.string().trim().max(80).default(''),
  expectedCtc: z.string().trim().max(80).default(''),
  noticePeriod: z.string().trim().max(80).default(''),
  highestDegree: z.string().trim().max(120).default(''),
  fieldOfStudy: z.string().trim().max(120).default(''),
  university: z.string().trim().max(200).default(''),
  graduationYear: z.string().trim().max(20).default(''),
  cgpaOrPercentage: z.string().trim().max(40).default(''),
  workAuthorization: z.string().trim().max(120).default(''),
  requiresSponsorship: z.boolean().default(false),
  willingToRelocate: z.boolean().default(true),
  workModePreference: z.string().trim().max(60).default(''),
  disabilityStatus: z.string().trim().max(80).default(''),
  veteranStatus: z.string().trim().max(80).default(''),
  linkedinUrl: z.string().trim().max(300).default(''),
  githubUrl: z.string().trim().max(300).default(''),
  portfolioUrl: z.string().trim().max(300).default(''),
  summary: z.string().trim().max(4000).default(''),
  achievements: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  preferredRoles: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  preferredLocations: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
});

export interface PlatformConnection {
  userId: string;
  platform: PlatformName;
  isSelected: boolean;
  sessionSaved: boolean;
  lastUsedAt: string | null;
}

export interface JobOpening {
  id: string;
  userId: string;
  platform: PlatformName;
  title: string;
  company: string;
  location: string;
  salary: string;
  recruiterContact: string;
  jobUrl: string;
  externalId: string;
  description: string;
  status: JobStatus;
  notes: string;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const CreateJobSchema = z.object({
  platform: PlatformSchema,
  title: z.string().trim().min(1).max(200),
  company: z.string().trim().max(200).default(''),
  location: z.string().trim().max(200).default(''),
  salary: z.string().trim().max(120).default(''),
  recruiterContact: z.string().trim().max(200).default(''),
  jobUrl: z.string().trim().url(),
  externalId: z.string().trim().max(200).default(''),
  description: z.string().trim().max(5000).default(''),
  status: JobStatusSchema.default('queued'),
  notes: z.string().trim().max(1000).default(''),
});

export const UpdateJobSchema = z.object({
  status: JobStatusSchema.optional(),
  notes: z.string().trim().max(1000).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  company: z.string().trim().max(200).optional(),
  location: z.string().trim().max(200).optional(),
  recruiterContact: z.string().trim().max(200).optional(),
});

export interface ApplyRun {
  id: string;
  userId: string;
  platform: PlatformName;
  status: RunStatus;
  totalJobs: number;
  completedJobs: number;
  appliedCount: number;
  captchaPausedCount: number;
  currentJobId: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface ApplyEvent {
  id: string;
  runId: string;
  jobId: string | null;
  userId: string;
  level: 'info' | 'warn' | 'error' | 'success';
  eventType: string;
  message: string;
  createdAt: string;
}

export const AGENT_PROVIDER_IDS = [
  'builtin',
  'claude',
  'claude_code',
  'antigravity',
  'openai',
  'cursor',
  'custom',
] as const;

export type AgentProviderId = (typeof AGENT_PROVIDER_IDS)[number];

export const AgentProviderSchema = z.enum(AGENT_PROVIDER_IDS);

export interface AgentProviderMeta {
  id: AgentProviderId;
  name: string;
  defaultModel: string;
  defaultBaseUrl: string;
  requiresKey: boolean;
  keyHint: string;
  description: string;
}

export interface AgentUserConfigStored {
  userId: string;
  provider: AgentProviderId;
  model: string;
  baseUrl: string;
  encryptedApiKey: string;
  updatedAt: string;
}

export interface AgentConfigView {
  provider: AgentProviderId;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  updatedAt: string;
}

export const UpdateAgentConfigSchema = z.object({
  provider: AgentProviderSchema,
  model: z.string().trim().max(160).optional().default(''),
  baseUrl: z.string().trim().max(400).optional().default(''),
  apiKey: z.string().trim().max(500).optional(),
  clearKey: z.boolean().optional(),
});

export interface AgentTrainedAnswer {
  id: string;
  userId: string;
  questionPattern: string;
  answer: string;
  category: string;
  matchMode: 'contains' | 'exact';
  platformScope?: PlatformName | 'global';
  confidence?: number;
  hitCount: number;
  updatedAt: string;
}

export const CreateTrainedAnswerSchema = z.object({
  questionPattern: z.string().trim().min(2).max(240),
  answer: z.string().trim().min(1).max(2000),
  category: z.string().trim().max(60).optional().default('custom'),
  matchMode: z.enum(['contains', 'exact']).optional().default('contains'),
  platformScope: z.union([PlatformSchema, z.literal('global')]).optional().default('global'),
});

// ---- Email Outreach Types & Schemas ----

export const EmailSendModeSchema = z.enum(['review', 'auto']);
export type EmailSendMode = z.infer<typeof EmailSendModeSchema>;

export const EmailOutreachStatusSchema = z.enum([
  'draft',
  'approved',
  'sending',
  'sent',
  'failed',
  'skipped',
]);
export type EmailOutreachStatus = z.infer<typeof EmailOutreachStatusSchema>;

export const EmailOutreachSourceTypeSchema = z.enum([
  'linkedin_post',
  'page_scan',
  'paste',
  'csv',
  'manual',
]);
export type EmailOutreachSourceType = z.infer<typeof EmailOutreachSourceTypeSchema>;

export interface SmtpPreset {
  id: 'gmail' | 'outlook' | 'zoho' | 'yahoo' | 'custom';
  label: string;
  host: string;
  port: number;
  secure: boolean;
  note: string;
}

export interface EmailOutreachSettingsStored {
  userId: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  encryptedSmtpPass: string;
  fromName: string;
  fromEmail: string;
  templateSubject: string;
  templateBody: string;
  sendMode: EmailSendMode;
  dailyLimit: number;
  minDelaySeconds: number;
  useLlmPersonalize: boolean;
  attachResume: boolean;
  automationEnabled: boolean;
  automationTimezone: string;
  scanStartHour: number;
  scanStartMinute: number;
  scanEndHour: number;
  scanEndMinute: number;
  automationPlatforms: PlatformName[];
  automationKeywords: string[];
  automationMaxScrolls: number;
  lastScanDate: string;
  lastApplyDate: string;
  automationPhase: AutomationPhase;
  automationStatusMessage: string;
  digestEmailEnabled: boolean;
  digestRecipientEmail: string;
  imapSyncEnabled: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  lastImapSyncAt: string | null;
  minMatchScore: number;
  followUpEnabled: boolean;
  followUpDays: number;
  maxFollowUps: number;
  followUpTemplate: string;
  warmupEnabled: boolean;
  warmupStartCap: number;
  warmupStepPerDay: number;
  sendWindowEnabled: boolean;
  sendWindowStartHour: number;
  sendWindowStartMinute: number;
  sendWindowEndHour: number;
  sendWindowEndMinute: number;
  preflightMxEnabled: boolean;
  autoAttachCoverLetter: boolean;
  autoPickResume: boolean;
  minExpectedInrLpa: number;
  minExpectedUsdAnnual: number;
  maxJobAgeDays: number;
  atsBoardTargets: string[];
  publicFeedsEnabled: string[];
  jobAlertImapEnabled: boolean;
  encryptedTelegramBotToken: string;
  telegramChatId: string;
  alertWebhookUrl: string;
  updatedAt: string;
}

export type AutomationPhase = 'idle' | 'scanning' | 'applying' | 'completed' | 'paused';
export type PhoneLeadStatus = 'new' | 'contacted' | 'skipped';
export type AutomationTriggerType = 'scheduled' | 'manual_scan' | 'manual_apply' | 'manual_full';
export type EmailReplyStatus = 'none' | 'replied' | 'bounced';
/** '' = saved before this was tracked; 'user' = typed by the person and never changed by the app. */
export type InterviewTimeSource = '' | 'auto' | 'auto_unsure' | 'user';
export type EmailReplyCategory =
  | 'none'
  | 'replied'
  | 'interview_invite'
  | 'assessment'
  | 'question'
  | 'rejection'
  | 'ooo'
  | 'bounced';

export interface ResumeVariant {
  id: string;
  userId: string;
  label: string;
  targetRole: string;
  skills: string[];
  filename: string;
  mimeType: string;
  sizeBytes: number;
  isDefault: boolean;
  createdAt: string;
}

export interface CandidateProject {
  id: string;
  userId: string;
  name: string;
  url: string;
  description: string;
  tags: string[];
  createdAt: string;
}

export interface LinkedInConnection {
  id: string;
  userId: string;
  fullName: string;
  company: string;
  companyNormalized: string;
  position: string;
  email: string;
  profileUrl: string;
  connectedOn: string;
  createdAt: string;
}

export interface CallRecallSnapshot {
  id: string;
  userId: string;
  outreachItemId: string;
  company: string;
  role: string;
  location: string;
  salaryText: string;
  recruiterEmail: string;
  contactPhone: string;
  sourceUrl: string;
  resumeUsed: string;
  emailSubject: string;
  emailBody: string;
  jdSnapshot: string;
  appliedAt: string;
}

export type EmailTransportType = 'smtp' | 'gmail_api' | 'brevo_api';
export const EmailTransportSchema = z.enum(['smtp', 'gmail_api', 'brevo_api']);

export interface EmailOutreachSettingsView {
  emailTransport?: EmailTransportType;
  gmailClientId?: string;
  hasGmailClientSecret?: boolean;
  hasGmailRefreshToken?: boolean;
  gmailRefreshTokenPreview?: string;
  gmailOAuthReady?: boolean;
  hasBrevoApiKey?: boolean;
  brevoApiKeyPreview?: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  hasSmtpPassword: boolean;
  smtpPasswordPreview: string;
  fromName: string;
  fromEmail: string;
  templateSubject: string;
  templateBody: string;
  sendMode: EmailSendMode;
  dailyLimit: number;
  minDelaySeconds: number;
  useLlmPersonalize: boolean;
  attachResume: boolean;
  automationEnabled: boolean;
  automationTimezone: string;
  scanStartHour: number;
  scanStartMinute: number;
  scanEndHour: number;
  scanEndMinute: number;
  automationPlatforms: PlatformName[];
  automationKeywords: string[];
  automationMaxScrolls: number;
  lastScanDate: string;
  lastApplyDate: string;
  automationPhase: AutomationPhase;
  automationStatusMessage: string;
  digestEmailEnabled: boolean;
  digestRecipientEmail: string;
  imapSyncEnabled: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  lastImapSyncAt: string | null;
  minMatchScore: number;
  followUpEnabled: boolean;
  followUpDays: number;
  maxFollowUps: number;
  followUpTemplate: string;
  warmupEnabled: boolean;
  warmupStartCap: number;
  warmupStepPerDay: number;
  sendWindowEnabled: boolean;
  sendWindowStartHour: number;
  sendWindowStartMinute: number;
  sendWindowEndHour: number;
  sendWindowEndMinute: number;
  preflightMxEnabled: boolean;
  autoAttachCoverLetter: boolean;
  autoPickResume: boolean;
  minExpectedInrLpa: number;
  minExpectedUsdAnnual: number;
  maxJobAgeDays: number;
  atsBoardTargets: string[];
  publicFeedsEnabled: string[];
  jobAlertImapEnabled: boolean;
  hasTelegramBotToken: boolean;
  telegramChatId: string;
  alertWebhookUrl: string;
  isConfigured: boolean;
  updatedAt: string;
}

export interface DecryptedEmailOutreachSettings extends EmailOutreachSettingsView {
  smtpPass: string;
  telegramBotToken: string;
  gmailClientSecret?: string;
  gmailRefreshToken?: string;
  brevoApiKey?: string;
}

export interface EmailOutreachItem {
  id: string;
  userId: string;
  platform: PlatformName;
  sourceType: EmailOutreachSourceType;
  sourceUrl: string;
  sourceSnippet: string;
  recipientEmail: string;
  recipientName: string;
  company: string;
  role: string;
  location: string;
  contactPhone: string;
  subject: string;
  body: string;
  status: EmailOutreachStatus;
  usedLlm: boolean;
  attachedResumeName: string;
  errorMessage: string;
  messageId: string;
  replyStatus: EmailReplyStatus;
  replyCategory?: EmailReplyCategory;
  replySnippet: string;
  suggestedReply?: string;
  meetingUrl?: string;
  interviewAt?: string | null;
  interviewSource?: InterviewTimeSource;
  followUpCount?: number;
  lastFollowUpAt?: string | null;
  resumeVariantId?: string;
  coverLetterAttached?: boolean;
  repliedAt: string | null;
  matchScore: number;
  matchReasons: string[];
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhoneOutreachLead {
  id: string;
  userId: string;
  platform: PlatformName;
  sourceType: EmailOutreachSourceType;
  sourceUrl: string;
  sourceSnippet: string;
  phoneNumber: string;
  normalizedPhone: string;
  contactName: string;
  company: string;
  role: string;
  location: string;
  status: PhoneLeadStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReportAppliedCompany {
  email: string;
  company: string;
  role: string;
  location: string;
  platform: string;
  sourceUrl: string;
  sentAt: string;
  resumeName: string;
}

export interface ReportNotAppliedItem {
  company: string;
  role: string;
  location: string;
  email: string;
  phone: string;
  status: string;
  reason: string;
}

export interface AutomationRunReport {
  id: string;
  userId: string;
  runDate: string;
  triggerType: AutomationTriggerType;
  phase: 'scanning' | 'applying' | 'completed' | 'paused' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  scanKeywords: string[];
  platformsScanned: string[];
  emailsFound: number;
  draftsAdded: number;
  phoneLeadsSaved: number;
  duplicatesSkipped: number;
  appliedCount: number;
  failedCount: number;
  skippedCount: number;
  dailyCapHit: boolean;
  appliedCompanies: ReportAppliedCompany[];
  notAppliedItems: ReportNotAppliedItem[];
  gateNotes: string[];
  summary: string;
}

export const UpdateEmailOutreachSettingsSchema = z.object({
  emailTransport: EmailTransportSchema.optional(),
  gmailClientId: z.string().trim().max(300).optional(),
  gmailClientSecret: z.string().max(300).optional(),
  gmailRefreshToken: z.string().max(1000).optional(),
  clearGmailCredentials: z.boolean().optional(),
  brevoApiKey: z.string().max(400).optional(),
  clearBrevoApiKey: z.boolean().optional(),
  smtpHost: z.string().trim().max(200).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().trim().max(200).optional(),
  smtpPass: z.string().max(400).optional(),
  clearPassword: z.boolean().optional(),
  fromName: z.string().trim().max(120).optional(),
  fromEmail: z.string().trim().max(200).optional(),
  templateSubject: z.string().trim().max(300).optional(),
  templateBody: z.string().max(6000).optional(),
  sendMode: EmailSendModeSchema.optional(),
  dailyLimit: z.coerce.number().int().min(1).max(200).optional(),
  minDelaySeconds: z.coerce.number().int().min(0).max(300).optional(),
  useLlmPersonalize: z.boolean().optional(),
  attachResume: z.boolean().optional(),
  automationEnabled: z.boolean().optional(),
  automationTimezone: z.string().trim().min(2).max(64).optional(),
  scanStartHour: z.coerce.number().int().min(0).max(23).optional(),
  scanStartMinute: z.coerce.number().int().min(0).max(59).optional(),
  scanEndHour: z.coerce.number().int().min(0).max(23).optional(),
  scanEndMinute: z.coerce.number().int().min(0).max(59).optional(),
  automationPlatforms: z.array(PlatformSchema).min(1).max(14).optional(),
  automationKeywords: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
  automationMaxScrolls: z.coerce.number().int().min(0).max(6).optional(),
  digestEmailEnabled: z.boolean().optional(),
  digestRecipientEmail: z.string().trim().max(200).optional(),
  imapSyncEnabled: z.boolean().optional(),
  imapHost: z.string().trim().max(200).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapSecure: z.boolean().optional(),
  minMatchScore: z.coerce.number().int().min(0).max(100).optional(),
  followUpEnabled: z.boolean().optional(),
  followUpDays: z.coerce.number().int().min(1).max(30).optional(),
  maxFollowUps: z.coerce.number().int().min(1).max(3).optional(),
  followUpTemplate: z.string().max(4000).optional(),
  warmupEnabled: z.boolean().optional(),
  warmupStartCap: z.coerce.number().int().min(1).max(100).optional(),
  warmupStepPerDay: z.coerce.number().int().min(1).max(50).optional(),
  sendWindowEnabled: z.boolean().optional(),
  sendWindowStartHour: z.coerce.number().int().min(0).max(23).optional(),
  sendWindowStartMinute: z.coerce.number().int().min(0).max(59).optional(),
  sendWindowEndHour: z.coerce.number().int().min(0).max(23).optional(),
  sendWindowEndMinute: z.coerce.number().int().min(0).max(59).optional(),
  preflightMxEnabled: z.boolean().optional(),
  autoAttachCoverLetter: z.boolean().optional(),
  autoPickResume: z.boolean().optional(),
  minExpectedInrLpa: z.coerce.number().int().min(0).max(200).optional(),
  minExpectedUsdAnnual: z.coerce.number().int().min(0).max(1000000).optional(),
  maxJobAgeDays: z.coerce.number().int().min(1).max(180).optional(),
  atsBoardTargets: z.array(z.string().trim().min(2).max(200)).max(30).optional(),
  publicFeedsEnabled: z.array(z.enum(['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'])).max(4).optional(),
  jobAlertImapEnabled: z.boolean().optional(),
  telegramBotToken: z.string().max(240).optional(),
  clearTelegramToken: z.boolean().optional(),
  telegramChatId: z.string().trim().max(80).optional(),
  alertWebhookUrl: z.string().trim().max(500).optional(),
});

export const UpdateAutomationConfigSchema = z.object({
  automationEnabled: z.boolean(),
  automationTimezone: z.string().trim().min(2).max(64).optional(),
  scanStartHour: z.coerce.number().int().min(0).max(23).optional(),
  scanStartMinute: z.coerce.number().int().min(0).max(59).optional(),
  scanEndHour: z.coerce.number().int().min(0).max(23).optional(),
  scanEndMinute: z.coerce.number().int().min(0).max(59).optional(),
  automationPlatforms: z.array(PlatformSchema).min(1).max(14).optional(),
  automationKeywords: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
  automationMaxScrolls: z.coerce.number().int().min(0).max(6).optional(),
  dailyLimit: z.coerce.number().int().min(1).max(200).optional(),
  minDelaySeconds: z.coerce.number().int().min(0).max(300).optional(),
  attachResume: z.boolean().optional(),
  useLlmPersonalize: z.boolean().optional(),
  digestEmailEnabled: z.boolean().optional(),
  digestRecipientEmail: z.string().trim().max(200).optional(),
  imapSyncEnabled: z.boolean().optional(),
  imapHost: z.string().trim().max(200).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapSecure: z.boolean().optional(),
  minMatchScore: z.coerce.number().int().min(0).max(100).optional(),
  followUpEnabled: z.boolean().optional(),
  followUpDays: z.coerce.number().int().min(1).max(30).optional(),
  maxFollowUps: z.coerce.number().int().min(1).max(3).optional(),
  followUpTemplate: z.string().max(4000).optional(),
  warmupEnabled: z.boolean().optional(),
  warmupStartCap: z.coerce.number().int().min(1).max(100).optional(),
  warmupStepPerDay: z.coerce.number().int().min(1).max(50).optional(),
  sendWindowEnabled: z.boolean().optional(),
  sendWindowStartHour: z.coerce.number().int().min(0).max(23).optional(),
  sendWindowStartMinute: z.coerce.number().int().min(0).max(59).optional(),
  sendWindowEndHour: z.coerce.number().int().min(0).max(23).optional(),
  sendWindowEndMinute: z.coerce.number().int().min(0).max(59).optional(),
  preflightMxEnabled: z.boolean().optional(),
  autoAttachCoverLetter: z.boolean().optional(),
  autoPickResume: z.boolean().optional(),
  minExpectedInrLpa: z.coerce.number().int().min(0).max(200).optional(),
  minExpectedUsdAnnual: z.coerce.number().int().min(0).max(1000000).optional(),
  maxJobAgeDays: z.coerce.number().int().min(1).max(180).optional(),
  atsBoardTargets: z.array(z.string().trim().min(2).max(200)).max(30).optional(),
  publicFeedsEnabled: z.array(z.enum(['hn_hiring', 'arbeitnow', 'remotive', 'remoteok'])).max(4).optional(),
  jobAlertImapEnabled: z.boolean().optional(),
  telegramBotToken: z.string().max(240).optional(),
  clearTelegramToken: z.boolean().optional(),
  telegramChatId: z.string().trim().max(80).optional(),
  alertWebhookUrl: z.string().trim().max(500).optional(),
});

export const RunAutomationSchema = z.object({
  action: z.enum(['scan', 'apply', 'full']).optional().default('full'),
  skipDelay: z.boolean().optional().default(false),
  async: z.boolean().optional().default(false),
});

export const CreateManualPhoneLeadSchema = z.object({
  phoneNumber: z.string().trim().min(7).max(40),
  contactName: z.string().trim().max(120).optional().default(''),
  company: z.string().trim().max(160).optional().default(''),
  role: z.string().trim().max(160).optional().default(''),
  location: z.string().trim().max(160).optional().default(''),
  platform: PlatformSchema.optional().default('linkedin'),
  sourceUrl: z.string().trim().max(1000).optional().default(''),
  sourceSnippet: z.string().trim().max(4000).optional().default(''),
  notes: z.string().trim().max(1000).optional().default(''),
});

export const UpdatePhoneLeadSchema = z.object({
  contactName: z.string().trim().max(120).optional(),
  company: z.string().trim().max(160).optional(),
  role: z.string().trim().max(160).optional(),
  location: z.string().trim().max(160).optional(),
  status: z.enum(['new', 'contacted', 'skipped']).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const TestEmailOutreachSettingsSchema = UpdateEmailOutreachSettingsSchema.extend({
  sendSample: z.boolean().optional().default(false),
});

export const CreateManualOutreachSchema = z.object({
  recipientEmail: z.string().trim().email().max(200),
  recipientName: z.string().trim().max(120).optional().default(''),
  company: z.string().trim().max(160).optional().default(''),
  role: z.string().trim().max(160).optional().default(''),
  location: z.string().trim().max(160).optional().default(''),
  contactPhone: z.string().trim().max(40).optional().default(''),
  platform: PlatformSchema.optional().default('linkedin'),
  sourceUrl: z.string().trim().max(1000).optional().default(''),
  sourceSnippet: z.string().trim().max(4000).optional().default(''),
  useLlm: z.boolean().optional(),
  approveNow: z.boolean().optional().default(false),
});

export const ImportOutreachTextSchema = z.object({
  text: z.string().min(3).max(60000),
  platform: PlatformSchema.optional().default('linkedin'),
  sourceUrl: z.string().trim().max(1000).optional().default(''),
  defaultRole: z.string().trim().max(160).optional().default(''),
  defaultCompany: z.string().trim().max(160).optional().default(''),
  useLlm: z.boolean().optional(),
});

export const ImportOutreachCsvSchema = z.object({
  csv: z.string().min(3).max(120000),
  platform: PlatformSchema.optional().default('linkedin'),
  useLlm: z.boolean().optional(),
});

export const ScanOutreachSchema = z.object({
  platform: PlatformSchema.optional().default('linkedin'),
  mode: z.enum(['current_page', 'linkedin_posts']).optional().default('current_page'),
  query: z.string().trim().max(200).optional().default(''),
  maxScrolls: z.coerce.number().int().min(0).max(5).optional().default(2),
  useLlm: z.boolean().optional(),
  autoSend: z.boolean().optional().default(false),
});

export const UpdateOutreachItemSchema = z.object({
  recipientName: z.string().trim().max(120).optional(),
  company: z.string().trim().max(160).optional(),
  role: z.string().trim().max(160).optional(),
  location: z.string().trim().max(160).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  subject: z.string().trim().max(300).optional(),
  body: z.string().max(8000).optional(),
  status: z.enum(['draft', 'approved', 'skipped']).optional(),
});

export const SetInterviewTimeSchema = z.object({
  /** Value of a date-and-time box, at the person's own time zone. Empty means there is no interview. */
  localTime: z.string().trim().max(25),
});

export const SendOutreachBatchSchema = z.object({
  itemIds: z.array(z.string().min(1)).max(100).optional(),
  allowAutoDrafts: z.boolean().optional().default(false),
  skipDelay: z.boolean().optional().default(false),
});
