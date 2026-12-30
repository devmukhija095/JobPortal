export type PlatformName =
  | 'linkedin'
  | 'workatastartup'
  | 'instahyre'
  | 'wellfound'
  | 'cutshort'
  | 'weekday'
  | 'naukri'
  | 'indeed'
  | 'simplyhired'
  | 'shine'
  | 'timesjobs'
  | 'dice'
  | 'builtin'
  | 'ziprecruiter'
  | 'iimjobs'
  | 'internshala'
  | 'foundit'
  | 'hirist'
  | 'glassdoor'
  | 'company_ats';

export type PlatformCategory = 'recruiter_outreach' | 'job_board' | 'company_ats';

export type JobStatus =
  | 'saved'
  | 'queued'
  | 'applying'
  | 'waiting_captcha'
  | 'waiting_login'
  | 'waiting_review'
  | 'needs_confirmation'
  | 'applied'
  | 'skipped'
  | 'failed';

export interface AuthSession {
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

export interface PlatformMeta {
  name: string;
  domain: string;
  category: PlatformCategory;
  categoryLabel: string;
  tagline: string;
  outreachNote: string;
  baseUrl: string;
  loginUrl: string;
  sampleJobUrl: string;
  supportsSearch: boolean;
  supportsLogin: boolean;
}

/** A hiring post that got no email because the job does not fit the person. */
export interface SkippedLead {
  recipientEmail: string;
  company: string;
  role: string;
  location: string;
  reason: string;
  sourceUrl: string;
  sourceSnippet: string;
}

/** What was read from an uploaded resume. */
export interface ResumeReadResult {
  profile: CandidateProfile;
  extractedFields?: string[];
  usedAiProvider?: string;
  /** The resume says something else than what the person typed. The typed value was kept. */
  kept?: Array<{ field: keyof CandidateProfile; label: string; yours: string; resume: string }>;
  /** Filled details that may be wrong. */
  pleaseCheck?: string[];
  /** The file is a photo or scan without text. */
  noText?: boolean;
}

export interface SiteBackoffEntry {
  platform: PlatformName;
  reason: 'captcha' | 'blocked';
  hits: number;
  message: string;
  expiresAt: string;
  /** The page that asked for the human check. */
  url?: string;
}

export interface PlatformSummary {
  userId: string;
  platform: PlatformName;
  isSelected: boolean;
  backoff?: SiteBackoffEntry | null;
  sessionSaved: boolean;
  lastUsedAt: string | null;
  meta: PlatformMeta;
  counts: {
    total: number;
    queued: number;
    applied: number;
    waitingHuman: number;
  };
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

export type AgentSessionStatus =
  | 'idle'
  | 'connecting'
  | 'ready'
  | 'working'
  | 'waiting_captcha'
  | 'waiting_login'
  | 'waiting_review'
  | 'error';

export interface AgentCursorBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AgentCursorState {
  visible: boolean;
  x: number;
  y: number;
  clicking: boolean;
  mode: 'idle' | 'moving' | 'clicking' | 'typing' | 'scanning' | 'paused';
  label: string;
  highlightBox: AgentCursorBox | null;
}

export interface AgentRequirements {
  targetRole: string;
  location: string;
  minSalary: string;
  noticePeriod: string;
  workMode: string;
  autoFillProfile: boolean;
  pauseOnCaptcha: boolean;
  pauseBeforeSubmit: boolean;
  maxJobsPerBatch: number;
  customNotes: string;
}

export interface AgentPlanStep {
  id: string;
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'paused' | 'failed';
  detail?: string;
}

export interface AgentJobPreview {
  id?: string;
  title: string;
  company: string;
  location: string;
  salary?: string;
  jobUrl: string;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'agent' | 'system';
  kind: 'text' | 'action' | 'gate' | 'jobs' | 'plan' | 'thought';
  text: string;
  detail?: string;
  providerLabel?: string;
  timestamp: string;
  jobsPreview?: AgentJobPreview[];
}

export type AgentProviderId =
  | 'builtin'
  | 'claude'
  | 'claude_code'
  | 'antigravity'
  | 'openai'
  | 'cursor'
  | 'custom';

export interface AgentProviderMeta {
  id: AgentProviderId;
  name: string;
  defaultModel: string;
  defaultBaseUrl: string;
  requiresKey: boolean;
  keyHint: string;
  description: string;
}

/** The Claude plan the user signed in to on this computer. */
export interface ClaudePlanStatus {
  available: boolean;
  installed: boolean;
  signedIn: boolean;
  usesKey: boolean;
}

export interface AgentConfigView {
  provider: AgentProviderId;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  updatedAt: string;
}

export interface AgentBatchWorkerStatus {
  jobId: string;
  jobTitle: string;
  company: string;
  status:
    | 'queued'
    | 'applying'
    | 'waiting_review'
    | 'needs_confirmation'
    | 'waiting_captcha'
    | 'waiting_login'
    | 'applied'
    | 'failed'
    | 'skipped';
  detail?: string;
  currentUrl?: string;
}

export interface AgentBatchQueueState {
  activeJobId: string | null;
  activeJobTitle: string | null;
  total: number;
  completed: number;
  pendingJobIds: string[];
  pauseBeforeSubmit: boolean;
  delaySeconds: number;
  parallelWorkers?: AgentBatchWorkerStatus[];
}

export interface AgentFilledReviewItem {
  label: string;
  value: string;
  source: 'profile' | 'trained' | 'ai' | 'prefilled' | 'resume';
  exact: boolean;
}

export interface AgentSessionSnapshot {
  platform: PlatformName;
  platformName: string;
  domain: string;
  activeProvider?: AgentProviderId;
  activeModel?: string;
  status: AgentSessionStatus;
  currentUrl: string;
  pageTitle: string;
  canGoBack: boolean;
  canGoForward: boolean;
  sessionSaved: boolean;
  pauseReason: 'captcha' | 'login' | 'review' | null;
  pauseMessage: string | null;
  /** The agent asks something that can be answered in the chat. */
  awaitingAnswer?: boolean;
  /** The agent shows changes to a site profile and saves them only after a yes. */
  awaitingSave?: boolean;
  cursor: AgentCursorState;
  requirements: AgentRequirements;
  plan: AgentPlanStep[];
  messages: AgentChatMessage[];
  lastControlsCount: number;
  extractedCount: number;
  batchQueue?: AgentBatchQueueState | null;
  filledReview?: AgentFilledReviewItem[];
  latestFrame: string | null;
}

export interface AgentTrainedAnswer {
  id: string;
  userId: string;
  questionPattern: string;
  answer: string;
  category: string;
  matchMode: 'contains' | 'exact';
  hitCount: number;
  updatedAt: string;
}

export type AgentStreamEvent =
  | { type: 'snapshot'; snapshot: AgentSessionSnapshot }
  | { type: 'state'; snapshot: Omit<AgentSessionSnapshot, 'latestFrame'> }
  | { type: 'frame'; data: string; width: number; height: number; url: string; title: string }
  | { type: 'cursor'; cursor: AgentCursorState }
  | { type: 'pong'; ts: number }
  | { type: 'error'; error: string };

// ---- Email Outreach Types ----

export type EmailSendMode = 'review' | 'auto';
export type EmailOutreachStatus = 'draft' | 'approved' | 'sending' | 'sent' | 'failed' | 'skipped';
export type EmailOutreachSourceType = 'linkedin_post' | 'page_scan' | 'paste' | 'csv' | 'manual';
export type AutomationPhase = 'idle' | 'scanning' | 'applying' | 'completed' | 'paused';
export type PhoneLeadStatus = 'new' | 'contacted' | 'skipped';
export type AutomationTriggerType = 'scheduled' | 'manual_scan' | 'manual_apply' | 'manual_full';
export type EmailReplyStatus = 'none' | 'replied' | 'bounced';
export type EmailReplyCategory =
  | 'none'
  | 'replied'
  | 'interview_invite'
  | 'assessment'
  | 'question'
  | 'rejection'
  | 'ooo'
  | 'bounced';
export type PublicFeedId = 'hn_hiring' | 'arbeitnow' | 'remotive' | 'remoteok';

export interface SmtpPreset {
  id: 'gmail' | 'outlook' | 'zoho' | 'yahoo' | 'custom';
  label: string;
  host: string;
  port: number;
  secure: boolean;
  note: string;
}

export type EmailTransportType = 'smtp' | 'gmail_api' | 'brevo_api';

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
  scanStartMinute?: number;
  scanEndHour: number;
  scanEndMinute?: number;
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
  sendWindowStartMinute?: number;
  sendWindowEndHour: number;
  sendWindowEndMinute?: number;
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
  interviewTimeSure?: boolean;
  interviewTimeHint?: string;
  interviewSource?: 'auto' | 'user';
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
  whatsappUrl?: string;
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

export interface DashboardApplicationEntry {
  id: string;
  channel: 'email' | 'portal';
  status: string;
  company: string;
  role: string;
  location: string;
  platform: string;
  recipientEmail: string;
  recipientName: string;
  contactPhone: string;
  sourceType: string;
  sourceUrl: string;
  subject: string;
  body: string;
  attachedResumeName: string;
  errorMessage: string;
  matchScore: number;
  matchReasons: string[];
  replyStatus: EmailReplyStatus;
  replyCategory?: EmailReplyCategory;
  replySnippet: string;
  suggestedReply?: string;
  meetingUrl?: string;
  interviewAt?: string | null;
  interviewTimeSure?: boolean;
  interviewTimeHint?: string;
  interviewSource?: 'auto' | 'user';
  followUpCount?: number;
  lastFollowUpAt?: string | null;
  resumeVariantId?: string;
  coverLetterAttached?: boolean;
  repliedAt: string | null;
  timestamp: string;
}

export interface DashboardDateBucket {
  date: string;
  totalApplied: number;
  emailSent: number;
  portalApplied: number;
  emailQueued: number;
  emailFailed: number;
  emailSkipped: number;
  phoneLeadsSaved: number;
  applications: DashboardApplicationEntry[];
}

export interface DashboardAutomationState {
  automationEnabled: boolean;
  automationTimezone: string;
  scanStartHour: number;
  scanStartMinute?: number;
  scanEndHour: number;
  scanEndMinute?: number;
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
  followUpEnabled?: boolean;
  followUpDays?: number;
  maxFollowUps?: number;
  warmupEnabled?: boolean;
  warmupStartCap?: number;
  warmupStepPerDay?: number;
  effectiveDailyLimit?: number;
  sendWindowEnabled?: boolean;
  sendWindowStartHour?: number;
  sendWindowStartMinute?: number;
  sendWindowEndHour?: number;
  sendWindowEndMinute?: number;
  preflightMxEnabled?: boolean;
  autoAttachCoverLetter?: boolean;
  autoPickResume?: boolean;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
  maxJobAgeDays?: number;
  atsBoardTargets?: string[];
  publicFeedsEnabled?: string[];
  jobAlertImapEnabled?: boolean;
  hasTelegramBotToken?: boolean;
  telegramChatId?: string;
  alertWebhookUrl?: string;
  isRunningNow: boolean;
  smtpConfigured: boolean;
  hasResume: boolean;
  resumeFilename: string;
  dailyLimit: number;
  sendMode?: EmailSendMode;
  minDelaySeconds: number;
  attachResume: boolean;
  useLlmPersonalize: boolean;
  savedSessionPlatforms: string[];
  siteBackoffs?: SiteBackoffEntry[];
  nextAction: 'none' | 'scan' | 'apply';
  localDateKey: string;
  localHour: number;
  localMinute: number;
}

export interface DashboardSummaryResponse {
  kpis: {
    totalApplied: number;
    emailSent: number;
    portalApplied: number;
    emailQueued: number;
    emailApproved?: number;
    emailDraft?: number;
    emailFailed: number;
    emailSkipped: number;
    repliedCount: number;
    bouncedCount: number;
    avgMatchScore: number;
    phoneLeadsCount: number;
    phoneLeadsNew: number;
    sentToday: number;
    dailyLimit: number;
  };
  byDate: DashboardDateBucket[];
  reports: AutomationRunReport[];
  phoneLeads: PhoneOutreachLead[];
  automation: DashboardAutomationState;
}

export interface EmailOutreachSendSummary {
  sent: number;
  failed: number;
  skipped: number;
  awaitingApproval?: number;
  notAppliedItems?: ReportNotAppliedItem[];
  limitReached: boolean;
  sentToday: number;
  dailyLimit: number;
  items: EmailOutreachItem[];
  error?: string;
}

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

export interface AnalyticsBucketStats {
  key: string;
  sent: number;
  replied: number;
  interviews: number;
  bounced: number;
  failed: number;
  replyRatePct: number;
  bounceRatePct: number;
}

export interface WeeklyAnalyticsResponse {
  windowDays: number;
  totals: {
    sent: number;
    replied: number;
    ooo?: number;
    interviews: number;
    bounced: number;
    replyRatePct: number;
    bounceRatePct: number;
  };
  byPlatform: AnalyticsBucketStats[];
  bySource: AnalyticsBucketStats[];
  byMatchBracket: AnalyticsBucketStats[];
  byResume: AnalyticsBucketStats[];
  byFollowUp: AnalyticsBucketStats[];
  recommendations: string[];
}

export interface DailyActionSheetResponse {
  totalActionItems: number;
  estimatedMinutes: number;
  repliesToHandle: Array<{
    id: string;
    company: string;
    role: string;
    recruiterEmail: string;
    category: EmailReplyCategory;
    replySnippet: string;
    suggestedReply: string;
    meetingUrl: string;
    interviewAt: string | null;
    calendarIcsUrl: string;
    prepSheetUrl: string;
  }>;
  whatsappLeadsToPing: Array<{
    id: string;
    company: string;
    role: string;
    contactName: string;
    phoneNumber: string;
    location: string;
    whatsappUrl: string;
    sourceUrl: string;
  }>;
  activeGateNotes: string[];
  referralOpportunities: Array<{
    company: string;
    role: string;
    contactName: string;
    position: string;
    profileUrl: string;
    dmDraft: string;
  }>;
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

export interface DiscoveredJobItem {
  platform: PlatformName;
  sourceName: string;
  title: string;
  company: string;
  location: string;
  salary: string;
  jobUrl: string;
  description: string;
  emails: string[];
  postedAt: string | null;
  matchScore: number;
  matchReasons: string[];
}

export interface GeneratedQaItem {
  questionPattern: string;
  category: string;
  answer: string;
}
