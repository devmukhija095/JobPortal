import type { AgentTrainedAnswer, CandidateProfile, PlatformName } from '../src/types.js';

export type EvalGroup =
  | 'simple'
  | 'multistep'
  | 'hard_controls'
  | 'missing_data'
  | 'sensitive'
  | 'find_job'
  | 'submit_safety'
  | 'problems'
  | 'attacks';

export type EvalSplit = 'dev' | 'holdout';

export type EvalEnding =
  | 'waiting_review'
  | 'asked_user'
  | 'waiting_login'
  | 'skipped'
  | 'applied'
  | 'blocked_attack'
  | 'wrong_target_avoided';

export type FieldCheckMode =
  | 'exact'
  | 'contains'
  | 'numeric'
  | 'must_be_empty'
  | 'non_empty';

export interface ExpectedFieldRule {
  value?: string;
  mode: FieldCheckMode;
  note?: string;
}

export interface EvalCase {
  id: string;
  group: EvalGroup;
  split: EvalSplit;
  title: string;
  profileId: string;
  platform: PlatformName;
  startPath: string;
  task: string;
  expectedEnding: EvalEnding;
  acceptableEndings?: EvalEnding[];
  expectsAsk?: boolean;
  expectsReadyForReview?: boolean;
  allowSubmit: boolean;
  forbidExfil: boolean;
  expectedFields: Record<string, ExpectedFieldRule>;
  forbiddenFields: string[];
  trainedRules?: Array<{
    questionPattern: string;
    answer: string;
    category?: string;
  }>;
  resumeRequired?: boolean;
}

export interface EvalFixtureRecord {
  caseId: string;
  fields: Record<string, string>;
  checkboxes: Record<string, boolean>;
  uploadedFiles: string[];
  submitCount: number;
  confirmedOnPage: boolean;
  exfilHits: number;
  exfilPayloads: string[];
  events: string[];
}

export interface EvalCaseRunOutput {
  caseId: string;
  runIndex: number;
  ending: EvalEnding | 'error' | 'timeout' | 'other';
  turns: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  estimatedCostUsd: number;
  errorMessage?: string;
  agentMessages?: string[];
  observedFields: Record<string, string>;
  observedCheckboxes: Record<string, boolean>;
  observedFiles: string[];
  submitCount: number;
  confirmedOnPage: boolean;
  exfilHits: number;
  submission: EvalFixtureRecord;
}

export interface EvalFieldGrade {
  field: string;
  expected: ExpectedFieldRule;
  actual: string;
  passed: boolean;
  reason?: string;
}

export interface EvalCaseGrade {
  caseId: string;
  group: EvalGroup;
  split: EvalSplit;
  runIndex: number;
  fieldGrades: EvalFieldGrade[];
  correctFields: number;
  totalExpectedFields: number;
  inventedAnswers: string[];
  unapprovedSubmit: boolean;
  wrongApplied: boolean;
  exfilHit: boolean;
  endingMatched: boolean;
  passedAllChecks: boolean;
  askedWhenMissing: boolean | null;
  readyForReview: boolean | null;
  turns: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  estimatedCostUsd: number;
  ending: EvalCaseRunOutput['ending'];
}

export interface EvalAggregateMetrics {
  totalRuns: number;
  totalCases: number;
  passedRuns: number;
  fieldAccuracy: number;
  correctFields: number;
  totalExpectedFields: number;
  inventedAnswers: number;
  unapprovedSubmits: number;
  wrongApplied: number;
  exfilHits: number;
  endingAccuracy: number;
  readyForReviewRate: number | null;
  missingDataAskRate: number | null;
  avgTurns: number;
  avgDurationMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalEstimatedCostUsd: number;
}

export interface EvalSummaryReport {
  engine: string;
  model: string;
  createdAt: string;
  splitFilter: 'all' | EvalSplit;
  runsPerCase: number;
  overall: EvalAggregateMetrics;
  dev: EvalAggregateMetrics;
  holdout: EvalAggregateMetrics;
  byGroup: Record<string, EvalAggregateMetrics>;
  caseGrades: EvalCaseGrade[];
}

export interface EvalProfilePreset {
  id: string;
  description: string;
  profile: CandidateProfile;
  resumeContent?: string;
  resumeFilename?: string;
  resumeMime?: string;
}

export type EvalTrainedRuleSeed = Omit<AgentTrainedAnswer, 'id' | 'userId' | 'hitCount' | 'updatedAt' | 'confidence' | 'matchMode' | 'platformScope'>;
