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

export interface RunnerStateSnapshot {
  run: ApplyRun | null;
  currentJob: JobOpening | null;
  pauseReason: 'captcha' | 'login' | 'review' | null;
  pauseMessage: string | null;
  events: ApplyEvent[];
}

export const AGENT_PROVIDER_IDS = [
  'builtin',
  'claude',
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
